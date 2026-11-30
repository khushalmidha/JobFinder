const mongoose = require('mongoose');

const schema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, required: true },
  accountKey: { type: String, required: true },
  cursors: { type: mongoose.Schema.Types.Mixed, default: {} },
  lastReport: mongoose.Schema.Types.Mixed,
  leaseToken: String,
  leaseUntil: Date,
  nextAt: Date,
  latestSendAt: Date,
  checkedSendAt: Date
});
schema.index({ userId: 1, accountKey: 1 }, { unique: true });
schema.index({ nextAt: 1 });

module.exports = mongoose.model('MailboxScan', schema);
