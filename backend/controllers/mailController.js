const mongoose = require('mongoose');
const nodemailer = require('nodemailer');
const dns = require('dns');
const User = require('../models/User');
const Contact = require('../models/Contact');
const MailLog = require('../models/MailLog');
const DeliveryLedger = require('../models/DeliveryLedger');
const Campaign = require('../models/OutreachCampaign');
const Dispatch = require('../models/OutreachDispatch');
const campaignService = require('../services/campaignService');
const { renderTemplateText } = require('../services/outreachTemplateService');

exports.previewImmediate = async (req, res) => {
  try {
    const userId = req.user._id;
    const user = await User.findById(userId);
    if (!user) return res.status(404).json({ error: 'User not found.' });

    const {
      contactIds: rawContactIds,
      useBrevoDirect,
      smtpId,
      templateId,
      subjectOverride,
      bodyOverride,
      jobLinkOverride,
      roleOverride,
      overrideSalary,
      dailyLimit,
      intervalSeconds,
      name
    } = req.body || {};

    // 1. Explicitly chosen provider must never silently fall back; Brevo API is not supported for durable worker
    if (useBrevoDirect === true || smtpId === 'brevo') {
      return res.status(400).json({
        error: 'Durable outreach requires an SMTP connection. Brevo API is not currently supported by the campaign worker.'
      });
    }

    if (!Array.isArray(rawContactIds) || rawContactIds.length === 0) {
      return res.status(400).json({ error: 'Select at least one contact to preview.' });
    }

    if(req.body.allowPreviouslyContacted!==undefined&&typeof req.body.allowPreviouslyContacted!=='boolean')throw new Error('Choose previously-contacted sending explicitly');
    if(req.body.allowUnverifiedContacts!==undefined&&typeof req.body.allowUnverifiedContacts!=='boolean')throw new Error('Choose whether to include unverified contacts explicitly');

    // 2. Resolve template defaults if overrides are not directly provided
    let defaultSubject = '';
    let defaultBody = '';
    if (templateId && Array.isArray(user.emailTemplates)) {
      const tmpl = user.emailTemplates.find(t => String(t._id) === String(templateId));
      if (tmpl) {
        defaultSubject = tmpl.subject || '';
        defaultBody = tmpl.body || '';
      }
    }
    if (!defaultSubject && user.mailTemplate) {
      defaultSubject = user.mailTemplate.subject || '';
      defaultBody = user.mailTemplate.body || '';
    }

    const rawSubject = (typeof subjectOverride === 'string' && subjectOverride.trim()) ? subjectOverride : defaultSubject;
    const rawBody = (typeof bodyOverride === 'string' && bodyOverride.trim()) ? bodyOverride : defaultBody;

    if (!rawSubject || !rawBody) {
      return res.status(400).json({ error: 'Subject and body are required.' });
    }

    // 3. Resolve sender: explicitly chosen sender or user default; never silently fallback from an explicit invalid id
    const senderIdToUse = (typeof smtpId === 'string' && smtpId.trim())
      ? smtpId.trim()
      : (user.selectedSmtpId || (user.smtpConfigs?.[0]?._id ? String(user.smtpConfigs[0]._id) : (user.smtpConfig?.user ? 'legacy-smtp' : '')));
    if (!senderIdToUse) {
      return res.status(400).json({ error: 'Choose an existing owned SMTP sender with complete credentials' });
    }

    const sender = campaignService.resolveSender(user, senderIdToUse);

    // 4. Fetch and account for every selected contact
    const validObjectIds = rawContactIds.filter(id => mongoose.isValidObjectId(id));
    const contacts = validObjectIds.length > 0
      ? await Contact.find({ _id: { $in: validObjectIds }, userId }).lean()
      : [];
    const contactMap = new Map(contacts.map(c => [String(c._id), c]));

    const processedContactIds = new Set();
    const recipients = [];
    const initialBlocked = [];

    for (const rawId of rawContactIds) {
      const idStr = String(rawId || '').trim();
      if (!idStr) continue;

      if (processedContactIds.has(idStr)) {
        initialBlocked.push({
          contactId: idStr,
          email: contactMap.get(idStr)?.email ? campaignService.normalizeEmail(contactMap.get(idStr).email) : null,
          reason: 'Duplicate recipient in selection'
        });
        continue;
      }
      processedContactIds.add(idStr);

      const c = contactMap.get(idStr);
      if (!c || String(c.userId) !== String(userId)) {
        // Report unavailable or non-owned contacts without leaking another owner's contact data
        initialBlocked.push({
          contactId: idStr,
          email: null,
          reason: 'Owned contact not found or unavailable'
        });
        continue;
      }

      const subject = renderTemplateText(rawSubject, { user, contact: c, jobLinkOverride, roleOverride }).replace(/[\r\n]+/g, ' ').trim();
      const body = renderTemplateText(rawBody, { user, contact: c, jobLinkOverride, roleOverride }).trim();
      recipients.push({
        contactId: String(c._id),
        subject,
        body,
        overrideSalary: overrideSalary === true
      });
    }

    const now = new Date();
    const sendingEnabled = process.env.OUTREACH_SENDING_ENABLED === 'true';
    const workerEnabled = process.env.OUTREACH_WORKER_ENABLED === 'true';
    const effectiveInterval = (Number.isInteger(intervalSeconds) && intervalSeconds >= 3 && intervalSeconds <= 86400) ? intervalSeconds : 3;
    const mode = req.body.mode === undefined ? 'immediate' : req.body.mode;
    if (!['immediate', 'scheduled'].includes(mode)) throw new Error('Choose immediate or scheduled delivery');
    const immediate = mode === 'immediate';
    const timezone = immediate ? 'Asia/Kolkata' : req.body.timezone;
    const localDateTime = immediate ? null : req.body.localDateTime;
    const plannedStart = immediate ? now : require('../services/campaignTimeService').localTimeToUtc(localDateTime, timezone);
    const senderPolicy=campaignService.senderPolicy(user,{senderId:sender.id,autoSwitchSenders:req.body.autoSwitchSenders,fallbackSenderIds:req.body.fallbackSenderIds});
    if (!immediate && plannedStart <= now) throw new Error('Choose a future start time');
    if (!immediate && plannedStart - now > 366 * 86400000) throw new Error('Schedule within the next year');


    if (recipients.length === 0) {
      return res.json({
        campaignId: null,
        digest: null,
        snapshot: {
          name: name || (immediate ? 'Immediate batch outreach' : 'Scheduled batch outreach'),
          senderId: sender.id,
          senderEmail: sender.email,
          senderName: sender.name,
          senderHost: sender.host,
          senderPort: sender.port,
          provider: sender.provider,
          startAtUtc: plannedStart.toISOString(),
          immediate, timezone, localDateTime,
          dailyLimit: dailyLimit || campaignService.senderCap(user)*(senderPolicy?.approvedSenders.length||1),
          ...(senderPolicy||{}),
          ...(req.body.pauseOnDailyLimit===true?{pauseOnDailyLimit:true}:{}),
          ...(req.body.allowUnverifiedContacts===true?{allowUnverifiedContacts:true}:{}),
          ...(req.body.allowPreviouslyContacted===true?{allowPreviouslyContacted:true}:{}),
          intervalSeconds: effectiveInterval,
          recipients: []
        },
        blocked: initialBlocked,
        eligibleCount: 0,
        blockedCount: initialBlocked.length,
        selectedCount: rawContactIds.length,
        sendingEnabled,
        workerEnabled,
        intervalSeconds: effectiveInterval,
        startAtUtc: plannedStart.toISOString(),
        estimatedMinutes: 0,
        minimumDays: 0
      });
    }

    const campaignInput = {
      name: name || (immediate ? 'Immediate batch outreach' : 'Scheduled batch outreach'),
      senderId: sender.id,
      immediate, timezone, localDateTime, bodyFormat:req.body.bodyFormat,
      autoSwitchSenders: req.body.autoSwitchSenders, fallbackSenderIds: req.body.fallbackSenderIds, pauseOnDailyLimit:req.body.pauseOnDailyLimit, allowUnverifiedContacts:req.body.allowUnverifiedContacts, allowPreviouslyContacted:req.body.allowPreviouslyContacted,
      dailyLimit,
      intervalSeconds: effectiveInterval,
      recipients
    };

    const preview = await campaignService.previewCampaign(userId, campaignInput, now);
    let draft = null;
    if (preview.snapshot.recipients.length > 0) {
      draft = await campaignService.saveCampaign(userId, { ...campaignInput, recipients: preview.snapshot.recipients }, null, now);
    }

    const allBlocked = [...initialBlocked, ...preview.blocked];
    const approvedSenders=preview.snapshot.approvedSenders||[{id:sender.id,email:sender.email,name:sender.name,dailyLimit:campaignService.senderCap(user)}];
    const usage=await require('../services/senderQuotaService').dailyUsage({userId,emails:approvedSenders.map(s=>s.email),now});
    const senderQuota=approvedSenders.map(s=>({...s,usedToday:usage.senders[require('../services/senderQuotaService').senderQuotaKey(s.email)]||0,remainingToday:Math.max(0,s.dailyLimit-(usage.senders[require('../services/senderQuotaService').senderQuotaKey(s.email)]||0))}));

    const snapshot=draft ? draft.snapshot : preview.snapshot;
    const {formattingRanges}=require('../services/outreachFormatting');
    const bodyFormatting=snapshot.bodyFormat ? Object.fromEntries(snapshot.recipients
      .map(row=>[row.contactId,formattingRanges(row.body)]).filter(([,ranges])=>ranges.length)) : {};
    res.json({
      bodyFormatting,
      campaignId: draft ? draft._id : null,
      digest: draft ? draft.digest : preview.digest,
      snapshot,
      blocked: allBlocked, senderQuota, globalDailyLimit:campaignService.configuredLimit('OUTREACH_GLOBAL_MAX_DAILY',450,45000),
      eligibleCount: preview.snapshot.recipients.length,
      blockedCount: allBlocked.length,
      selectedCount: rawContactIds.length,
      sendingEnabled,
      workerEnabled,
      intervalSeconds: preview.snapshot.intervalSeconds,
      startAtUtc: preview.startAtUtc,
      estimatedMinutes: preview.estimatedMinutes,
      minimumDays: preview.minimumDays
    });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
};

exports.sendBatch = async (req, res) => {
  try {
    const { campaignId, approvedDigest } = req.body || {};

    // Reject arbitrary unapproved sends
    if (!campaignId || !approvedDigest || typeof approvedDigest !== 'string') {
      if (process.env.OUTREACH_SENDING_ENABLED !== 'true') {
        return res.status(403).json({ error: 'Sending is disabled. Preview and approve an exact campaign first.', requiredStep: 'preview' });
      }
      return res.status(409).json({
        error: 'Explicit preview and approved digest required. Review the exact recipients, sender, and exclusions before approving.',
        requiredStep: 'preview',
        campaignsPath: '/campaigns'
      });
    }

    const now = new Date();
    const campaign = await campaignService.approveCampaign(req.user._id, campaignId, approvedDigest, now, {approveUnverifiedContacts:req.body.approveUnverifiedContacts===true,approvePreviouslyContacted:req.body.approvePreviouslyContacted===true});

    res.json({
      success: true,
      message: campaign.snapshot.immediate ? `Approved ${campaign.snapshot.recipients.length} messages for the next available worker cycle.` : `Scheduled ${campaign.snapshot.recipients.length} messages for ${campaign.snapshot.localDateTime} (${campaign.snapshot.timezone}).`,
      immediate: campaign.snapshot.immediate, startAtUtc: campaign.startAtUtc, timezone: campaign.snapshot.timezone,
      sendingEnabled: process.env.OUTREACH_SENDING_ENABLED === 'true', workerEnabled: process.env.OUTREACH_WORKER_ENABLED === 'true',
      campaignId: campaign._id,
      count: campaign.snapshot.recipients.length,
      status: campaign.state
    });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
};

exports.getLogs = async (req, res) => {
  try {
    const cutoff = new Date(Date.now() - 48 * 60 * 60 * 1000);
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(200, Math.max(1, parseInt(req.query.limit) || 100));
    const skip = (page - 1) * limit;

    const filter = { userId: req.user._id, sentAt: { $gte: cutoff } };
    const [totalInWindow, logs] = await Promise.all([
      MailLog.countDocuments(filter),
      MailLog.find(filter)
        .populate('contactId', 'company email hrName')
        .sort({ sentAt: -1 })
        .skip(skip)
        .limit(limit)
    ]);

    if (req.query.format === 'array') {
      return res.json(logs);
    }

    res.json({
      logs,
      totalInWindow,
      retentionHours: 48,
      page,
      limit,
      totalPages: Math.ceil(totalInWindow / limit) || 1
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

// Backward-compatible summary backed by the same durable queue as /campaigns.
exports.getQueueStatus = async (req,res) => {
  try {
    const userId=req.user._id, user=await User.findById(userId);
    if(!user)return res.status(404).json({error:'User not found'});
    const start=new Date();start.setUTCHours(0,0,0,0);
    const {senderOptions,configuredLimit}=require('../services/campaignService');
    let dailyLimit=Math.min(user.dailyEmailLimit||450,configuredLimit('OUTREACH_MAX_DAILY',450));
    const senders=senderOptions(user);
    const [campaigns,pending,sending,activeLogIds,limitFailedCount]=await Promise.all([
      Campaign.find({userId,state:{$in:['scheduled','running','paused','needs_review']}}).select('userId approvedDigest state reason snapshot pacingOverride activeSenderId activeSenderEmail nextAt').lean(),
      Dispatch.countDocuments({userId,status:'queued'}),Dispatch.countDocuments({userId,status:'sending'}),
      MailLog.distinct('_id', {userId,status:{$in:['sent','delivered']},sentAt:{$gte:start}}),
      Contact.countDocuments({userId,status:'failed'})
    ]);
    const sentTodayLogs = activeLogIds.length;
    const sentTodayLedger = await DeliveryLedger.countDocuments({
      userId,
      status: {$in:['sent','delivered']},
      sentAt: {$gte:start},
      originalMailLogId: {$nin: activeLogIds}
    });
    const isPaused=campaigns.some(c=>['paused','needs_review'].includes(c.state));
    const activeCampaign = campaigns.find(c => c.state==='running') || campaigns.find(c=>c.state==='scheduled') || campaigns[0];
    const intervalSeconds = campaignService.effectiveInterval(activeCampaign||{});
    if(activeCampaign?.snapshot?.autoSwitchSenders)dailyLimit=activeCampaign.snapshot.dailyLimit;
    const {dailyUsage,senderQuotaKey}=require('../services/senderQuotaService');
    const quotaUsage=await dailyUsage({userId,campaignId:activeCampaign?._id,emails:senders.map(s=>s.email)});
    const activeSenderId=activeCampaign?.activeSenderId||user.selectedSmtpId;
    const sentToday = sentTodayLogs + sentTodayLedger;
    const accounts=await Promise.all(senders.map(async s=>{
      const activeSenderLogIds = await MailLog.distinct('_id', {userId,senderEmail:s.email,status:{$in:['sent','delivered']},sentAt:{$gte:start}});
      const countLogs = activeSenderLogIds.length;
      const countLedger = await DeliveryLedger.countDocuments({
        userId,
        senderEmail: s.email,
        status: {$in:['sent','delivered']},
        sentAt: {$gte:start},
        originalMailLogId: {$nin: activeSenderLogIds}
      });
      const count = countLogs + countLedger;
      const accountLimit=campaignService.senderCap(user),used=quotaUsage.senders[senderQuotaKey(s.email)]||0;
      return {_id:s.id,name:s.name,user:s.email,host:s.host,port:s.port,sentToday:count,quotaUsedToday:used,dailyLimit:accountLimit,remaining:Math.max(0,accountLimit-used),isActive:s.id===activeSenderId};
    }));
    const remaining=activeCampaign?.snapshot?.autoSwitchSenders ? Math.max(0,Math.min(dailyLimit-quotaUsage.campaign,configuredLimit('OUTREACH_GLOBAL_MAX_DAILY',450,45000)-quotaUsage.global,activeCampaign.snapshot.approvedSenders.reduce((sum,s)=>sum+Math.max(0,Math.min(s.dailyLimit,campaignService.senderCap(user))-(quotaUsage.senders[senderQuotaKey(s.email)]||0)),0))) : Math.max(0,dailyLimit-quotaUsage.owner);
    res.json({
      pending:pending+sending,
      size:pending,
      isPaused,
      pauseReason:isPaused?'CAMPAIGN_REVIEW':null,
      limitType:null,
      limitMessage:activeCampaign?.reason||campaigns.find(c=>c.reason)?.reason||null,
      limitFailedCount,
      sentToday,
      dailyLimit,
      remaining,
      activeSender:activeCampaign?.activeSenderEmail||senders.find(s=>s.id===activeSenderId)?.email||senders[0]?.email||'',
      automaticSenderSwitching:activeCampaign?.snapshot?.autoSwitchSenders===true,
      globalDailyLimit:configuredLimit('OUTREACH_GLOBAL_MAX_DAILY',450,45000),
      quotaUsedToday:quotaUsage.owner,
      accounts,
      campaignsPath:'/campaigns',
      quotaDay:'UTC',
      intervalSeconds
    });
  }catch(error){res.status(500).json({error:error.message});}
};

exports.testConnection = async (req, res) => {
  let user;
  try {
    user = await User.findById(req.user._id);
    if (!user) {
      return res.status(400).json({ error: 'User not found.' });
    }

    const { smtpConfig: customConfig, smtpId } = req.body || {};

    let targetSmtp = null;
    if (customConfig && customConfig.user && customConfig.pass) {
      targetSmtp = customConfig;
    } else if (smtpId && user.smtpConfigs) {
      targetSmtp = user.smtpConfigs.find(s => s._id?.toString() === smtpId.toString());
    } else if (user.selectedSmtpId && user.smtpConfigs) {
      targetSmtp = user.smtpConfigs.find(s => s._id?.toString() === user.selectedSmtpId.toString());
    } else if (user.smtpConfigs && user.smtpConfigs.length > 0) {
      targetSmtp = user.smtpConfigs.find(s => s.isDefault) || user.smtpConfigs[0];
    } else if (user.smtpConfig && user.smtpConfig.user) {
      targetSmtp = user.smtpConfig;
    }

    // If no custom SMTP specified and Brevo API key exists, test Brevo
    if (!customConfig && !smtpId && user.brevoApiKey) {
      console.log('Starting Brevo API verify');
      const response = await fetch('https://api.brevo.com/v3/account', {
        headers: { 'api-key': user.brevoApiKey }
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data.message || `Brevo API error: ${response.status}`);
      }
      console.log('Brevo verify success');
      return res.json({ message: 'Brevo API connected successfully!' });
    }

    if (!targetSmtp || !targetSmtp.user || !targetSmtp.pass) {
      return res.status(400).json({ error: 'SMTP configuration is missing. Please save or enter your SMTP credentials first.' });
    }

    const { isPublicIP } = require('../services/safePublicFetch');
    const host = targetSmtp.host || 'smtp.gmail.com';
    const port = Number(targetSmtp.port) || 465;
    if (![465, 587].includes(port)) return res.status(400).json({ error: 'Use TLS port 465 or STARTTLS port 587.' });
    const records = await dns.promises.lookup(host, { all: true, family: 4 });
    if (!records.length || records.some(r => !isPublicIP(r.address))) return res.status(400).json({ error: 'Private or unsupported SMTP destination.' });
    const address = records[0].address;
    const transporter = nodemailer.createTransport({
      host, port, secure: port === 465, requireTLS: true,
      auth: { user: targetSmtp.user, pass: targetSmtp.pass },
      tls: { rejectUnauthorized: true, servername: host },
      lookup: (_host, options, callback) => callback(null, options?.all ? [{ address, family: 4 }] : address, options?.all ? undefined : 4),
      connectionTimeout: 5000, greetingTimeout: 5000, socketTimeout: 5000
    });

    console.log(`Starting SMTP verify for user: ${targetSmtp.user}`);
    try { await transporter.verify(); } finally { transporter.close(); }
    console.log(`SMTP verify success for: ${targetSmtp.user}`);
    res.json({ message: `SMTP connected successfully for ${targetSmtp.user}!` });
  } catch (error) {
    console.error('Connection Test Error:', error);
    let friendlyAdvice = '';
    const errMsg = (error.message || '').toLowerCase();
    
    if (error.code === 'EAUTH' || errMsg.includes('535') || errMsg.includes('username and password not accepted') || errMsg.includes('badcredentials')) {
      friendlyAdvice = '🔑 Invalid Credentials: In Gmail, you CANNOT use your regular account password. You MUST turn on 2-Step Verification and generate a 16-character Google App Password at https://myaccount.google.com/apppasswords, then paste that 16-character code here.';
    } else if (error.code === 'ENETUNREACH' || error.code === 'ETIMEDOUT' || errMsg.includes('timeout')) {
      friendlyAdvice = '🌐 Network Timeout / IPv6 Block: Free cloud platforms like Render can block direct outbound SMTP connections to Gmail. Deploying this project on AWS (EC2 / App Runner) fixes this completely with direct IPv4 network access, or you can use a free Brevo API key.';
    }

    res.status(400).json({ 
      error: friendlyAdvice || `Failed to connect: ${error.message}`,
      technicalError: error.message,
      code: error.code
    });
  }
};

exports.pauseQueue = async (req, res) => {
  try {
    const result = await Campaign.updateMany(
      { userId: req.user._id, state: { $in: ['scheduled', 'running'] } },
      {
        $set: { state: 'paused', reason: 'Owner paused from dashboard' },
        $push: { events: { $each: [{ at: new Date(), action: 'pause_dashboard' }], $slice: -200 } }
      }
    );
    res.json({
      message: 'Active campaigns paused.',
      paused: result.modifiedCount,
      isPaused: true
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

exports.resumeQueue = async (req, res) => {
  try {
    const userId = req.user._id;

    // 1. Never resume if unresolved unknown outcomes exist anywhere for this user
    const hasUnknownOutcome = await Dispatch.exists({ userId, status: 'unknown_outcome' });
    if (hasUnknownOutcome) {
      return res.status(409).json({
        error: 'Unresolved unknown delivery outcomes exist. Reconcile provider outcomes in Scheduled Campaigns before resuming.',
        requiresReconciliation: true,
        campaignsPath: '/campaigns'
      });
    }

    // 2. Find eligible owned paused/needs_review campaigns
    const pausedCampaigns = await Campaign.find({
      userId,
      state: { $in: ['paused', 'needs_review'] }
    });

    const now = new Date();
    let resumedCount = 0;

    for (const campaign of pausedCampaigns) {
      try {
        const updated = await campaignService.controlCampaign(userId, campaign._id, 'resume', now);
        if (updated) {
          resumedCount++;
        }
      } catch (err) {
        // Skipped: campaign with invalid digest, revision race, unknown outcome, or cancelled
      }
    }

    // 3. Derive actual resulting state: check if any paused / needs_review campaigns remain
    const remainingPaused = await Campaign.exists({ userId, state: { $in: ['paused', 'needs_review'] } });

    res.json({
      message: `Successfully resumed ${resumedCount} campaign(s).`,
      resumed: resumedCount,
      isPaused: Boolean(remainingPaused)
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};
exports.restoreLimitFailed = async (req, res) => {
  try {
    const userId = req.user._id;
    const failedContacts = await Contact.find({ userId, status: 'failed' }).select('_id').lean();
    const contactIds = failedContacts.map(c => c._id);

    const result = await Contact.updateMany(
      { _id: { $in: contactIds }, userId },
      { status: 'pending' }
    );

    // Clean up failure logs for auth/limit/network errors
    // Preserve historical failure/audit records when restoring pending contacts.

    res.json({
      message: `Successfully restored ${result.modifiedCount} contacts back to Pending!`,
      restoredCount: result.modifiedCount
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

exports.switchQueueAccount = async (req, res) => {
  return res.status(409).json({ error: 'Sender changes require a new exact campaign approval.', campaignsPath: '/campaigns' });
};
