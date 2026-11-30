const { simpleParser } = require('mailparser');
const Contact = require('../models/Contact');
const Reminder = require('../models/OutreachReminder');
const MailLog = require('../models/MailLog');
const Ledger = require('../models/DeliveryLedger');
const { escape } = require('./outreachCrmService');

const normalize = value => String(value || '').trim().toLowerCase();
const exact = value => ({ $regex: '^' + escape(value) + '$', $options: 'i' });

async function inspectHeaders(headers) {
  if (!Buffer.isBuffer(headers) || headers.length > 64 * 1024) return null;
  const mail = await simpleParser(headers);
  const contentType = mail.headers.get('content-type');
  const from = mail.from?.value || [];
  if (from.length !== 1 || mail.headerLines.filter(row => row.key === 'from').length !== 1) return null;
  const address = normalize(from[0].address);
  if (contentType?.value === 'multipart/report' && contentType.params?.['report-type'] === 'delivery-status') return { kind: 'dsn' };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address) || contentType?.value === 'multipart/report' ||
      /^(?:mailer-daemon|postmaster|no[._-]?reply)@/.test(address) ||
      mail.headerLines.some(row => ['list-id', 'list-unsubscribe'].includes(row.key)) ||
      ['bulk', 'list', 'junk'].includes(normalize(mail.headers.get('precedence')))) return null;
  if (mail.headerLines.filter(row => row.key === 'in-reply-to').length !== 1) return null;
  const replyTo = String(mail.inReplyTo || '').trim();
  if (!/^<[^<>\s]{1,510}>$/.test(replyTo)) return null;
  const auto = normalize(mail.headers.get('auto-submitted'));
  if (auto && !['no', 'auto-replied'].includes(auto)) return null;
  return { kind: auto === 'auto-replied' || mail.headerLines.some(row => ['x-autoreply', 'x-autorespond'].includes(row.key)) ? 'auto_reply' : 'reply', address, replyTo };
}

async function findReplyDelivery(userId, accountEmails, message, receivedAt) {
  const filter = {
    userId, providerMessageId: message.replyTo, recipientEmail: exact(message.address),
    senderEmail: { $in: accountEmails }, sentAt: { $lte: receivedAt },
    status: { $in: ['sent', 'delivered', 'bounced'] }
  };
  const [logs, archived] = await Promise.all([
    MailLog.find(filter).select('_id contactId').limit(2).lean(),
    Ledger.find(filter).select('_id originalMailLogId contactId').limit(2).lean()
  ]);
  const matched = new Map(logs.map(log => [String(log._id), log]));
  for (const row of archived) matched.set(row.originalMailLogId ? String(row.originalMailLogId) : 'ledger:' + row._id, row);
  return matched.size === 1 ? [...matched.values()][0] : null;
}

async function recordMailboxReply(userId, accountEmails, message, receivedAt, find = findReplyDelivery) {
  if (!Number.isFinite(+receivedAt)) return 'unmatched';
  const delivery = await find(userId, accountEmails, message, receivedAt);
  if (!delivery) return 'unmatched';
  const evidenceField = message.kind === 'auto_reply' ? 'autoReplyReceivedAt' : 'replyReceivedAt';
  await MailLog.updateOne({ userId, providerMessageId: message.replyTo, recipientEmail: exact(message.address),
    _id: delivery.originalMailLogId || delivery._id }, { $max: { [evidenceField]: receivedAt } });
  const ownerAndEmail = { userId, email: exact(message.address) };
  const active = { ...ownerAndEmail, deliverabilityStatus: { $ne: 'invalid' }, verificationStatus: { $ne: 'invalid' }, suppressedAt: null, optOutAt: null };
  if (message.kind === 'auto_reply') {
    await Contact.updateMany({ ...active, repliedAt: null, status: { $in: ['pending', 'sent', 'failed', 'auto_reply'] }, $or: [{ autoReplyAt: null }, { autoReplyAt: { $lt: receivedAt } }] }, { $set: { autoReplyAt: receivedAt, status: 'auto_reply' } });
    return 'autoReplies';
  }
  await Contact.updateMany({ ...active, status: { $in: ['pending', 'sent', 'failed', 'auto_reply', 'follow_up_later', 'reply_received'] }, $or: [{ repliedAt: null }, { repliedAt: { $lt: receivedAt } }] },
    { $set: { repliedAt: receivedAt, status: 'reply_received' } });
  const ids = await Contact.distinct('_id', ownerAndEmail);
  await Reminder.updateMany({ userId, contactId: { $in: ids }, status: 'open' }, { $set: { status: 'cancelled', closedAt: new Date(), closeReason: 'Mailbox reply detected' }, $inc: { revision: 1 } });
  return 'replies';
}

module.exports = { inspectHeaders, recordMailboxReply };
