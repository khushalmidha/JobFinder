const { randomUUID } = require('node:crypto');
const Job = require('../models/CareerWatchJob');
const Config = require('../models/CareerWatchConfig');
const { saveApplicationLink, normalizeApplicationLink } = require('./savedApplicationLinks');

const leaseMs = 180000;
const allowedReasons = new Set(['review_fields', 'no_fields', 'profile_required', 'different_destination', 'unsupported_host',
  'tab_closed', 'browser_timeout', 'could_not_fill', 'sign_in_required']);
const active = now => ({closedAt:null,$or:[{validThrough:null},{validThrough:{$gt:now}}]});

function sharedJobLink(value) {
  const url = normalizeApplicationLink(value);
  const {hostname, pathname} = new URL(url);
  if (hostname === 'forms.gle' && /^\/[a-z0-9_-]+\/?$/i.test(pathname)) return `https://forms.gle${pathname}`;
  if (hostname === 'docs.google.com' && pathname.startsWith('/forms/')) return url;
  if (/(?:^|\.)(?:whatsapp\.com|wa\.me|t\.me|facebook\.com|instagram\.com)$/i.test(hostname)) return null;
  if (/(?:^|\.)(?:greenhouse\.io|lever\.co|ashbyhq\.com|myworkdayjobs\.com|workable\.com|smartrecruiters\.com)$/i.test(hostname) ||
      /\/(?:careers?|jobs?|apply|requisitions?|openings?|vacanc(?:y|ies)|positions?)(?:[/_-]|$)/i.test(pathname)) return url;
  return null;
}

async function enqueue(userId, id, retry = false, now = new Date()) {
  const scope = {userId,_id:id,appliedAt:null,$and:[active(now),{$or:[{profileMatch:true},{manualSavedAt:{$type:'date'}}]}]};
  const queueable = retry ? {$or:[
    {'applicationQueue.state':{$in:['manual_needed','ready']}},
    {'applicationQueue.state':'preparing','applicationQueue.leaseUntil':{$lte:now}}
  ]} : {'applicationQueue.state':{$exists:false}};
  const saved = await Job.findOneAndUpdate({...scope,...queueable},{$set:{applicationQueue:{state:'queued',queuedAt:now}}},
    {returnDocument:'after'}).select('applicationQueue.state').lean();
  if (saved) return {state:saved.applicationQueue.state};
  const existing = await Job.findOne(scope).select('applicationQueue.state').lean();
  if (!existing) return null;
  return {state:existing.applicationQueue?.state || '',unchanged:true};
}

async function enqueueMatches(userId, ids, now = new Date()) {
  const result=await Job.updateMany({
    _id:{$in:ids},userId,profileMatch:true,appliedAt:null,...active(now),
    'applicationQueue.state':{$exists:false}
  },{$set:{applicationQueue:{state:'queued',queuedAt:now}}});
  return {queued:result.modifiedCount};
}

async function enqueueAutomaticMatches(userId, id = null, now = new Date()) {
  if (!await Config.exists({userId,automaticApplicationQueue:true})) return 0;
  const result = await Job.updateMany({
    userId, profileMatch:true, appliedAt:null, ...active(now),
    $and:[{$or:[{locationRegion:'India'},{remoteEligibility:'india'}]}],
    ...(id ? {_id:id} : {}),
    'applicationQueue.state':{$exists:false}
  },{$set:{applicationQueue:{state:'queued',queuedAt:now}}});
  return result.modifiedCount;
}

async function list(userId, page = 1, now = new Date()) {
  const limit = 50;
  const jobs = await Job.find({userId,appliedAt:null,'applicationQueue.state':{$exists:true}})
    .select('title company url applyUrl sourceType manualSourceUrl manualSourceKind closedAt validThrough applicationQueue')
    .sort({'applicationQueue.queuedAt': 1,_id:1}).skip((page-1)*limit).limit(limit).lean();
  const total = await Job.countDocuments({userId,appliedAt:null,'applicationQueue.state':{$exists:true}});
  return {jobs:jobs.map(({applicationQueue:queue,...job})=>{
    const closed = Boolean(job.closedAt || job.validThrough && +job.validThrough <= +now);
    const expired = queue.state === 'preparing' && +queue.leaseUntil <= +now;
    return {...job,queue:{state:closed?'manual_needed':expired?'manual_needed':queue.state,
      reason:closed?'opening_closed':expired?'browser_timeout':queue.reason,
      filledCount:queue.filledCount,reviewCount:queue.reviewCount,lastAttemptAt:queue.lastAttemptAt}};
  }),total,page,limit};
}

async function claim(userId, now = new Date()) {
  const attemptId = randomUUID();
  const job = await Job.findOneAndUpdate({userId,appliedAt:null,'applicationQueue.state':'queued',...active(now)},
    {$set:{'applicationQueue.state':'preparing','applicationQueue.attemptId':attemptId,
      'applicationQueue.leaseUntil':new Date(+now+leaseMs),'applicationQueue.lastAttemptAt':now}},
    {sort:{profileMatch:-1,'applicationQueue.queuedAt':1,_id:1},returnDocument:'after'})
    .select('title company url applyUrl').lean();
  return job ? {id:String(job._id),title:job.title,url:job.applyUrl||job.url,attemptId} : null;
}

async function finish(userId,id,{attemptId,state,reason,filledCount = 0,reviewCount = 0},now = new Date()) {
  if (typeof attemptId!=='string'||!/^[-\da-f]{36}$/i.test(attemptId)||
    !['ready','manual_needed'].includes(state)||
    state==='manual_needed'&&!allowedReasons.has(reason)||
    ![filledCount,reviewCount].every(value=>Number.isInteger(value)&&value>=0&&value<=2000))
    throw Error('Invalid preparation result');
  const result = await Job.updateOne({_id:id,userId,appliedAt:null,'applicationQueue.state':'preparing',
    'applicationQueue.attemptId':attemptId,'applicationQueue.leaseUntil':{$gt:now}},
    {$set:{'applicationQueue.state':state,'applicationQueue.reason':state==='ready'?'':reason,
      'applicationQueue.filledCount':filledCount,'applicationQueue.reviewCount':reviewCount},
    $unset:{'applicationQueue.attemptId':1,'applicationQueue.leaseUntil':1}});
  return result.matchedCount === 1;
}

async function importSharedLinks(userId, values) {
  if (!Array.isArray(values)||!values.length||values.length>40) throw Error('Select 1 to 40 application links');
  const links = new Map();
  for (const value of values) {
    const url = sharedJobLink(value?.url);
    if (!url || [value.company,value.title].some(text=>typeof text!=='string'||!text.trim()||text.trim().length>160))
      throw Error('Review the employer and role for each selected application link');
    links.set(url,{applyUrl:url,company:value.company,title:value.title});
  }
  let queued = 0;
  let alreadyQueued = 0;
  for (const input of links.values()) {
    const saved = await saveApplicationLink(userId,input,new Date(),'whatsapp');
    const result = await enqueue(userId,saved.job._id);
    if (result?.state==='queued'&&!result.unchanged) queued++;
    else alreadyQueued++;
  }
  return {queued,alreadyQueued};
}

module.exports = { enqueue, enqueueMatches, enqueueAutomaticMatches, list, claim, finish, importSharedLinks };
