const ExcelJS = require('exceljs');
const Contact = require('../models/Contact');
const User = require('../models/User');
const Suppression = require('../models/RecipientSuppression');
const { companyKey } = require('./companyIdentityService');
const { syntaxDisposition } = require('./smtpConnectivityService');

const columns = ['Company','Domain','Person name','Title','Contact type','Source URL','Source type','Email','Email basis','Verify status','Contact route','Variant','Date sent','Follow-up due','Replied?','Outcome','Opt-out / suppress','Notes'];
const normalize = value => String(value || '').trim().toLowerCase();
const FOLLOW_UP_DELAY_MS = 6 * 86400000;

function trackerRow(row, proof, now = new Date()) {
  const email = normalize(row.email), blocked = row.optOutAt || row.suppressedAt || row.deliverabilityStatus === 'invalid' || row.verificationStatus === 'invalid' || ['bounced','removed'].includes(row.status);
  const verified = syntaxDisposition(email) === 'supported' && proof?.outcome === 'valid' && new Date(proof.expiresAt) > now;
  const replied = Boolean(row.repliedAt) || ['replied','reply_received','positive_response','negative_response'].includes(row.status);
  const status = blocked ? 'suppressed' : verified ? 'valid' : row.verificationStatus === 'catch_all' ? 'catch-all' : 'unverified';
  const followUp = row.lastMailedAt && !replied && !blocked && row.status === 'sent' ? new Date(+row.lastMailedAt + FOLLOW_UP_DELAY_MS) : null;
  return [row.company, email.split('@')[1] || '', row.hrName || '', row.role || '', row.contactKind || '', row.provenance?.[0]?.url || '',
    row.source || '', blocked || row.inferenceFlag && !verified ? '' : email, verified && row.inferenceFlag ? 'pattern+verified' : row.inferenceFlag ? 'pattern' : row.verificationStatus === 'publicly_sourced' ? 'published' : 'imported/provider',
    status, verified && !blocked && !replied ? 'email review' : 'manual review', '', row.lastMailedAt || null,
    followUp, replied ? 'Yes' : 'No', blocked ? 'Suppressed' : row.status || '', blocked ? 'Yes' : 'No', row.lastDeliveryReviewCode ? 'Delivery review ' + row.lastDeliveryReviewCode : ''];
}

async function buildTracker(userId) {
  const [owner, suppressed] = await Promise.all([
    User.findById(userId).select('blockedCompanies').lean(),
    Suppression.distinct('email', { userId })
  ]);
  const blocked = new Set(suppressed.map(normalize));
  const blockedCompanies = new Set((owner?.blockedCompanies || []).map(companyKey));
  const book = new ExcelJS.Workbook(), sheet = book.addWorksheet('Outreach_Tracker');
  sheet.columns = columns.map(header => ({ header, width: header === 'Email' || header === 'Source URL' ? 36 : 22 }));
  sheet.views = [{ state: 'frozen', ySplit: 1 }];
  const cursor = Contact.find({ userId }).select('company email hrName role contactKind provenance source verificationStatus deliverabilityStatus inferenceFlag status optOutAt suppressedAt repliedAt lastMailedAt lastDeliveryReviewCode').sort({ createdAt: 1, _id: 1 }).lean().cursor();
  const rows = new Map();
  for await (const row of cursor) {
    const email = normalize(row.email);
    if (!email) continue;
    const existing = rows.get(email);
    const invalid = row.deliverabilityStatus === 'invalid' || row.verificationStatus === 'invalid' || ['bounced','removed'].includes(row.status);
    const suppressedAt = row.suppressedAt || row.optOutAt || existing?.suppressedAt ||
      (invalid || blocked.has(email) || blockedCompanies.has(companyKey(row.company)) ? new Date() : null);
    const repliedAt = row.repliedAt || existing?.repliedAt ||
      (['replied','reply_received','positive_response','negative_response'].includes(row.status) ? new Date() : null);
    const latest = !existing || (row.lastMailedAt && (!existing.lastMailedAt || row.lastMailedAt > existing.lastMailedAt)) ? row : existing;
    rows.set(email, { ...latest, suppressedAt, repliedAt });
  }
  // Batch proof reads use the same latest-evidence selector as Contacts.
  const MailboxProof = require('../models/MailboxProof');
  const proofs = await MailboxProof.find({ userId, email: { $in: [...rows.keys()] } }).sort({ checkedAt: -1, _id: -1 }).lean();
  const latest = new Map();
  for (const proof of proofs) if (!latest.has(proof.email)) latest.set(proof.email, proof);
  const totals = { valid: 0, unverified: 0, replied: 0, suppressed: 0 };
  for (const [email, row] of rows) {
    const record = trackerRow(row, latest.get(email));
    if (record[9] === 'valid') totals.valid++;
    else if (record[9] === 'suppressed') totals.suppressed++;
    else totals.unverified++;
    if (record[14] === 'Yes') totals.replied++;
    sheet.addRow(record);
  }
  const pipeline = book.addWorksheet('Pipeline');
  pipeline.columns = [{ header: 'Metric', width: 30 }, { header: 'Count', width: 14 }];
  for (const [metric, count] of Object.entries(totals)) pipeline.addRow([metric, count]);
  sheet.getColumn(13).numFmt = 'yyyy-mm-dd hh:mm';
  sheet.getColumn(14).numFmt = 'yyyy-mm-dd hh:mm';
  sheet.autoFilter = { from: 'A1', to: 'R1' };
  return book;
}

module.exports = { buildTracker, trackerRow };
