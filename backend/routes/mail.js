const express = require('express');
const router = express.Router();
const mailController = require('../controllers/mailController');
const analyzeController = require('../controllers/analyzeController');
const bounceController = require('../controllers/bounceController');
const otpController = require('../controllers/otpController');
const auth = require('../middleware/auth');

router.post('/preview', auth, mailController.previewImmediate);
router.post('/send', auth, mailController.sendBatch);
router.get('/logs', auth, mailController.getLogs);
router.get('/queue-status', auth, mailController.getQueueStatus);
router.post('/test-connection', auth, mailController.testConnection);
router.post('/pause-queue', auth, mailController.pauseQueue);
router.post('/resume-queue', auth, mailController.resumeQueue);
router.post('/restore-limit-failed', auth, mailController.restoreLimitFailed);
router.post('/switch-queue-account', auth, mailController.switchQueueAccount);
router.get('/delivery-checks', auth, async (req, res) => {
  try {
    const rows = await require('../models/MailLog').find({userId:req.user._id,sentAt:{$gte:new Date(Date.now()-48*3600000)}})
      .select('recipientEmail sentAt status mailboxStatusAtSend replyReceivedAt autoReplyReceivedAt deliveryReviewCode')
      .sort({sentAt:-1}).limit(25).lean();
    res.json({rows});
  } catch { res.status(503).json({error:'Recent delivery checks unavailable'}); }
});
router.get('/mailbox-monitor', auth, async (req, res) => {
  try { res.json(await require('../services/mailboxMonitorService').mailboxStatus(req.user._id)); }
  catch { res.status(503).json({ error: 'Mailbox monitor status unavailable' }); }
});
router.post('/mailbox-monitor/scan', auth, async (req, res) => {
  try { res.json({ accounts: await require('../services/mailboxMonitorService').scanOwnedMailboxes(req.user._id) }); }
  catch { res.status(503).json({ error: 'Mailbox scan incomplete; retry from the saved cursor' }); }
});
router.post('/scan-bounces', auth, bounceController.scanBounces);
router.delete('/delete-bounced', auth, bounceController.deleteBounced);
router.post('/analyze-response', auth, analyzeController.analyzeResponse);
router.post('/generate-form-answers', auth, analyzeController.generateFormAnswers);
router.get('/latest-otp', auth, otpController.getLatestOtp);

module.exports = router;
