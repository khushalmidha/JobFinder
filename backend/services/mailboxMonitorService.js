const { randomUUID } = require('node:crypto');
const User = require('../models/User');
const Scan = require('../models/MailboxScan');
const MailLog = require('../models/MailLog');
const Ledger = require('../models/DeliveryLedger');
const { senderOptions, resolveSender } = require('./campaignService');
const { senderQuotaKey } = require('./senderQuotaService');
const { createMailbox } = require('./secureMailboxService');
const { applyProviderDsn } = require('./providerDsnService');
const { inspectHeaders, recordMailboxReply } = require('./mailboxReplyService');

const MINUTE = 60000;
const PERIOD = 15 * MINUTE;
const SEND_SETTLE_MS = 10000;
const MAILBOX_COOLDOWN_MS = 30000;
const FAST_FOLLOWUP_MS = 120000;
const MAX_DSN_SIZE = 2 * 1024 * 1024;
const HEADERS = ['From', 'In-Reply-To', 'Content-Type', 'Auto-Submitted', 'X-Autoreply', 'X-Autorespond', 'List-Id', 'List-Unsubscribe', 'Precedence'];
const FOLDERS = [['all', '\\All'], ['junk', '\\Junk'], ['trash', '\\Trash']];

function groupedSenders(user) {
  const groups = new Map();
  for (const sender of senderOptions(user)) {
    const key = senderQuotaKey(sender.email);
    if (!groups.has(key)) groups.set(key, { key, sender, emails: [] });
    groups.get(key).emails.push(sender.email);
  }
  return [...groups.values()];
}

async function scanFolder(client, cursor, kind, group, userId, report, { pageSize, historySince, applyDsn, recordReply }) {
  const validity = String(client.mailbox.uidValidity);
  const last = cursor?.validity === validity ? cursor.uid : 0;
  const high = Number(client.mailbox.uidNext) - 1;
  if (!Number.isSafeInteger(high) || high < last) throw new Error('Mailbox range unavailable');
  if (high === last) return { validity, uid: high };
  const query = { uid: (last + 1) + ':' + high };
  if (!last) query.since = historySince;
  query.or = [{ from: 'mailer-daemon' }, { from: 'postmaster' }];
  if (kind === 'all') query.or.push({ header: { 'In-Reply-To': '' } });
  const search = await client.search(query, { uid: true });
  if (!Array.isArray(search)) throw new Error('Mailbox message search incomplete');
  const ids = search.filter(id => id > last && id <= high).sort((a, b) => a - b);
  const page = ids.slice(0, pageSize);
  let items = [];
  if (page.length) items = await client.fetchAll(page, { headers: HEADERS, size: true, internalDate: true }, { uid: true });
  const deadline = Date.now() + 12000;
  let processed = last;
  for (const item of items.sort((first, second) => first.uid - second.uid)) {
    if (processed > last && Date.now() >= deadline) {
      report.hasMore = true;
      return { validity, uid: processed };
    }
    processed = item.uid;
    report.messages++;
    const message = await inspectHeaders(item.headers);
    if (message?.kind === 'dsn') {
      if (item.size > MAX_DSN_SIZE) { report.deliveryReview++; continue; }
      const full = await client.fetchOne(item.uid, { source: true }, { uid: true });
      try {
        const result = await applyDsn(userId, full?.source, { accountEmails: group.emails });
        report.hardBounced += result.confirmed.length - result.duplicates;
        report.deliveryReview += result.inconclusive + result.unmatched;
      } catch (error) {
        if (error.status !== 409) throw error;
        // Unresolved or ambiguous evidence needs operator review. Continue
        // scanning other messages even if this event cannot safely be applied.
        report.deliveryReview++;
      }
    } else if (kind === 'all' && message) {
      const outcome = await recordReply(userId, group.emails, message, new Date(item.internalDate || NaN));
      report[outcome]++;
    }
  }
  report.hasMore ||= ids.length > page.length;
  return { validity, uid: ids.length > page.length ? page.at(-1) : high };
}

async function scanAccount(user, group, { mailboxFactory = createMailbox, applyDsn = applyProviderDsn, recordReply = recordMailboxReply, pageSize = 150 } = {}) {
  const key = { userId: user._id, accountKey: group.key };
  await Scan.updateOne(key, { $setOnInsert: key }, { upsert: true }).catch(error => { if (error.code !== 11000) throw error; });
  const now = new Date(), leaseToken = randomUUID();
  const row = await Scan.findOneAndUpdate({ ...key, $or: [{ leaseUntil: null }, { leaseUntil: { $lte: now } }] }, {
    $set: { leaseToken, leaseUntil: new Date(+now + 15 * MINUTE), nextAt: now }
  }, { returnDocument: 'after' }).lean();
  const report = { senderEmail: group.sender.email, messages: 0, replies: 0, autoReplies: 0, hardBounced: 0, deliveryReview: 0, unmatched: 0, hasMore: false };
  if (!row) return { ...report, state: 'busy' };
  const cursors = { ...row.cursors };
  let client;
  try {
    client = await mailboxFactory(resolveSender(user, group.sender.id).config);
    await client.connect();
    const folders = await client.list();
    const sentQuery = { userId: user._id, senderEmail: { $in: group.emails }, status: { $in: ['sent', 'delivered', 'bounced'] } };
    const oldest = await Promise.all([MailLog, Ledger].map(model => model.findOne(sentQuery).sort({ sentAt: 1 }).select('sentAt').lean()));
    const historySince = new Date(Math.min(+now, ...oldest.filter(item => item?.sentAt).map(item => +item.sentAt)) - 86400000);
    const paths = FOLDERS.map(([kind, specialUse]) => [kind, folders.find(folder => folder.specialUse === specialUse)?.path || (kind === 'all' ? 'INBOX' : null)]);
    for (const [kind, path] of paths) {
      if (!path) continue;
      const lease = await Scan.updateOne({ ...key, leaseToken }, { $set: { leaseUntil: new Date(Date.now() + 15 * MINUTE) } });
      if (!lease.matchedCount) throw new Error('Mailbox scan lease lost');
      const lock = await client.getMailboxLock(path, { readOnly: true });
      try {
        const stamp = cursors[kind]?.path === path ? cursors[kind] : null;
        cursors[kind] = { path, ...await scanFolder(client, stamp, kind, group, user._id, report, { pageSize, historySince, applyDsn, recordReply }) };
      } finally { lock.release(); }
    }
    report.state = report.hasMore ? 'backfill' : 'complete';
  } catch {
    report.state = 'error';
  } finally {
    if (client) await client.logout().catch(() => client.close());
  }
  if (report.replies || report.autoReplies || report.hardBounced || report.deliveryReview) {
    require('../controllers/contactController').invalidateContactCache(user._id);
  }
  report.checkedAt = new Date();
  await Scan.updateOne({ ...key, leaseToken }, {
    $set: { cursors, lastReport: report,
      ...(report.state === 'complete' && row.latestSendAt && +row.latestSendAt <= +now ? { checkedSendAt: row.latestSendAt } : {}),
      nextAt: new Date(+report.checkedAt + (report.state === 'backfill' ? MINUTE : PERIOD)) },
    $unset: { leaseToken: '', leaseUntil: '' }
  });
  return report;
}

async function scanOwnedMailboxes(userId, options) {
  const user = await User.findById(userId).select('smtpConfig smtpConfigs');
  if (!user) return [];
  const reports = [];
  for (const group of groupedSenders(user)) reports.push(await scanAccount(user, group, options));
  return reports;
}

async function mailboxStatus(userId) {
  const [user, saved] = await Promise.all([
    User.findById(userId).select('smtpConfig smtpConfigs'),
    Scan.find({ userId }).select('accountKey lastReport').lean()
  ]);
  const scans = new Map(saved.map(row => [row.accountKey, row.lastReport]));
  return { automatic: process.env.MAILBOX_MONITOR_ENABLED === 'true', accounts: user ? groupedSenders(user).map(group => scans.get(group.key) || { senderEmail: group.sender.email, state: 'not_started' }) : [] };
}

async function requestDeliveryCheck(userId, senderEmail, now = new Date()) {
  if (process.env.MAILBOX_MONITOR_ENABLED !== 'true') return;
  const key = { userId, accountKey: senderQuotaKey(senderEmail) };
  const update = { $max: { latestSendAt: now } };
  try {
    await Scan.updateOne(key, { $setOnInsert: { ...key, nextAt: new Date(+now + SEND_SETTLE_MS) }, ...update }, { upsert: true });
  } catch (error) {
    if (error.code !== 11000) throw error;
    await Scan.updateOne(key, update);
  }
}

function initMailboxMonitor() {
  if (process.env.MAILBOX_MONITOR_ENABLED !== 'true') return;
  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      const now = new Date();
      const rows = await Scan.find({
        $and: [
          { $or: [{ leaseUntil: null }, { leaseUntil: { $lte: now } }] },
          { $or: [
            { nextAt: { $lte: now } },
            { 'lastReport.checkedAt': { $not: { $gt: new Date(+now - MAILBOX_COOLDOWN_MS) } },
              $or: [
                { latestSendAt: { $gt: new Date(+now - FAST_FOLLOWUP_MS) } },
                { $expr: { $gt: ['$latestSendAt', { $ifNull: ['$checkedSendAt', new Date(0)] }] } }
              ]
            }
          ] }
        ]
      }).sort({ nextAt: 1 }).limit(10).lean();
      for (const row of rows) {
        const user = await User.findById(row.userId).select('smtpConfig smtpConfigs');
        const group = user && groupedSenders(user).find(item => item.key === row.accountKey);
        if (group) await scanAccount(user, group);
        else await Scan.updateOne({ _id: row._id, nextAt: row.nextAt }, { $unset: { nextAt: '' } });
      }
    } catch { console.error('Mailbox monitor sweep incomplete'); }
    finally { running = false; }
  }, SEND_SETTLE_MS);
  timer.unref();
}

module.exports = { scanOwnedMailboxes, mailboxStatus, initMailboxMonitor, requestDeliveryCheck };
