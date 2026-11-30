const { before, after, test } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const User = require('../models/User');
const Contact = require('../models/Contact');
const Ledger = require('../models/DeliveryLedger');
const MailboxScan = require('../models/MailboxScan');
const Reminder = require('../models/OutreachReminder');
const Suppression = require('../models/RecipientSuppression');
const { applyProviderDsn } = require('../services/providerDsnService');
const { inspectHeaders } = require('../services/mailboxReplyService');
const { scanOwnedMailboxes } = require('../services/mailboxMonitorService');

let mongo;
before(async () => {
  process.env.CONTACT_ADMISSION_ENABLED = 'false';
  process.env.ENCRYPTION_KEY = 'fixture-mailbox-monitor-encryption-key';
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  await MailboxScan.init();
}, { timeout: 120000 });
after(async () => { await mongoose.disconnect(); await mongo?.stop(); });

const mailHeaders = (...parts) => Buffer.from(parts.join('\r\n') + '\r\n\r\n');

test('headers identify exact replies, auto-replies and DSNs without interpreting body text', async () => {
  const from = 'From: Recruiter <alice@employer.example>';
  const ref = 'In-Reply-To: <original@example.com>';
  assert.deepEqual(await inspectHeaders(mailHeaders(from, ref)), { kind: 'reply', address: 'alice@employer.example', replyTo: '<original@example.com>' });
  assert.equal((await inspectHeaders(mailHeaders(from, ref, 'Auto-Submitted: auto-replied'))).kind, 'auto_reply');
  assert.equal((await inspectHeaders(mailHeaders(from, 'Content-Type: multipart/report; report-type=delivery-status'))).kind, 'dsn');
  assert.equal(await inspectHeaders(mailHeaders(from, ref, 'List-Id: mailing-list')), null);
  assert.equal(await inspectHeaders(mailHeaders(from, 'Subject: Re: original')), null);
  assert.equal(await inspectHeaders(mailHeaders(from, ref, 'In-Reply-To: <forged@example.com>')), null);
});

test('resumable readonly scans correlate replies and trusted failures across connected accounts', async () => {
  const user = await User.create({ name: 'Owner', email: 'owner@example.com', passwordHash: 'fixture-hash',
    smtpConfigs: [
      { host: 'smtp.gmail.com', user: 'first@gmail.com', pass: 'synthetic' },
      { host: 'smtp.gmail.com', user: 'second@gmail.com', pass: 'synthetic' }
    ]
  });
  const [replied, invalid, temporary, other] = await Contact.create(['reply', 'bad', 'later', 'other'].map(address => ({
    userId: user._id, company: 'Employer', email: address + '@employer.example', status: 'sent'
  })));
  for (const [index, row] of [replied, invalid, temporary, other].entries()) await Ledger.create({
    userId: user._id, contactId: row._id, senderEmail: index === 0 ? 'first@gmail.com' : 'second@gmail.com',
    recipientEmail: row.email, providerMessageId: '<out-' + index + '@jobfinder.invalid>', sentAt: new Date(Date.now() - 3600000), status: 'sent'
  });
  const replyLedger = await Ledger.findOne({ contactId: replied._id });
  const log = await require('../models/MailLog').create({
    userId: user._id, contactId: replied._id, senderEmail: replyLedger.senderEmail, recipientEmail: replyLedger.recipientEmail,
    providerMessageId: replyLedger.providerMessageId, sentAt: replyLedger.sentAt, subject: 'Synthetic', body: 'Synthetic'
  });
  await Ledger.updateOne({ _id: replyLedger._id }, { $set: { originalMailLogId: log._id } });
  const reminder = await Reminder.create({ userId: user._id, contactId: replied._id, dueAt: new Date(Date.now() + 86400000), subject: 'Follow up', body: 'Example' });
  const dsn = mailHeaders('From: mailer-daemon@googlemail.com', 'Content-Type: multipart/report; report-type=delivery-status');
  const headers = [
    [mailHeaders('From: ' + replied.email, 'In-Reply-To: <out-0@jobfinder.invalid>', 'Auto-Submitted: auto-replied'), mailHeaders('From: ' + replied.email, 'In-Reply-To: <out-0@jobfinder.invalid>'), mailHeaders('From: ' + other.email, 'In-Reply-To: <out-3@jobfinder.invalid>')],
    [dsn, dsn]
  ];
  const inboxReads = [];
  const mailboxFactory = async config => {
    assert.equal(config.pass, 'synthetic');
    const list = headers[config.user === 'first@gmail.com' ? 0 : 1];
    return {
      mailbox: { uidValidity: 4n, uidNext: list.length + 1 },
      async connect() {},
      async list() { return [{ path: 'INBOX' }]; },
      async logout() {},
      async getMailboxLock(path, options) {
        assert.equal(path, 'INBOX'); assert.equal(options.readOnly, true);
        return { release() {} };
      },
      async search(query, { uid }) {
        const [low, high] = query.uid.split(':').map(Number);
        assert.equal(uid, true);
        return list.map((_, index) => index + 1).filter(id => id >= low && id <= high);
      },
      async fetchAll(ids, query) {
        assert.ok(query.headers); assert.ok(!query.source);
        inboxReads.push(...ids);
        return ids.map(uid => ({ uid, size: 420, headers: list[uid - 1], internalDate: new Date() }));
      },
      async fetchOne(uid) { return { source: Buffer.from(String(uid)) }; }
    };
  };
  const applyDsn = (owner, raw, options) => applyProviderDsn(owner, raw, { ...options, inspect: async () => {
    const hard = raw.toString() === '1';
    return { trusted: true, rawSha256: 'fixture-' + raw, reportedAt: new Date().toISOString(), signingDomain: 'googlemail.com',
      evidence: [{ action: hard ? 'failed' : 'delayed', enhancedStatus: hard ? '5.1.1' : '4.2.2',
        messageId: hard ? '<out-1@jobfinder.invalid>' : '<out-2@jobfinder.invalid>', recipientEmail: hard ? invalid.email : temporary.email }] };
  } });
  const options = { mailboxFactory, applyDsn, pageSize: 1 };
  const first = await scanOwnedMailboxes(user._id, options);
  assert.equal(first[0].autoReplies, 1);
  assert.equal(first[1].hardBounced, 1);
  assert.equal((await Contact.findById(replied._id)).status, 'auto_reply');
  assert.equal((await Reminder.findById(reminder._id)).status, 'open');
  assert.equal((await Contact.findById(invalid._id)).deliverabilityStatus, 'invalid');
  assert.ok(await Suppression.exists({ userId: user._id, email: invalid.email }));

  const second = await scanOwnedMailboxes(user._id, options);
  assert.equal(second[0].replies, 1);
  assert.equal(second[1].deliveryReview, 1);
  assert.equal((await Contact.findById(temporary._id)).lastDeliveryReviewCode, '4.2.2');
  assert.equal((await Contact.findById(temporary._id)).deliverabilityStatus, 'unverified');
  assert.ok(!await Suppression.exists({ userId: user._id, email: temporary.email }));
  assert.equal((await Contact.findById(replied._id)).status, 'reply_received');
  const accepted = await require('../models/MailLog').findById(log._id).lean();
  assert.ok(accepted.replyReceivedAt instanceof Date);
  assert.ok(accepted.autoReplyReceivedAt instanceof Date);
  assert.equal(accepted.status, 'sent');
  assert.equal((await Reminder.findById(reminder._id)).status, 'cancelled');

  const third = await scanOwnedMailboxes(user._id, options);
  assert.equal(third[0].unmatched, 1);
  assert.equal((await Contact.findById(other._id)).status, 'sent');
  await scanOwnedMailboxes(user._id, options);
  assert.deepEqual(inboxReads, [1, 1, 2, 2, 3]);
});
