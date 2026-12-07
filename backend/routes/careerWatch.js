const express=require('express'),mongoose=require('mongoose');
const router=express.Router();router.use(require('../middleware/auth'));
const Config=require('../models/CareerWatchConfig'),Task=require('../models/CareerWatchTask'),Job=require('../models/CareerWatchJob'),Notification=require('../models/CareerWatchNotification');
const service=require('../services/careerWatchService');
const applicationQueue=require('../services/applicationQueue');
const wrap=fn=>async(req,res)=>{try{await fn(req,res);}catch(error){res.status(400).json({error:error.message});}};
router.get('/status',wrap(async(req,res)=>{
 const userId=req.user._id;const [config,total,due,running,failed,unmapped,jobs,notifications,unread,next]=await Promise.all([Config.findOne({userId}).lean(),Task.countDocuments({userId}),Task.countDocuments({userId,nextScanAt:{$lte:new Date()},portalStatus:{$ne:'needs_portal_mapping'}}),Task.countDocuments({userId,state:'running'}),Task.countDocuments({userId,state:'failed'}),Task.countDocuments({userId,portalStatus:'needs_portal_mapping'}),Job.countDocuments({userId}),Notification.countDocuments({userId}),Notification.countDocuments({userId,readAt:{$exists:false}}),Task.findOne({userId,portalStatus:{$ne:'needs_portal_mapping'}}).sort({nextScanAt:1}).select('nextScanAt').lean()]);
 res.json({config:{...(config||{enabled:false,intervalHours:5,discoverContacts:true,dailyRequestLimit:20000}),indiaFocus:true},workerEnabled:process.env.CAREER_WATCH_ENABLED==='true',professionalDiscoveryEnabled:process.env.PROFESSIONAL_DISCOVERY_BACKGROUND_ENABLED==='true',stopped:process.env.RESEARCH_STOP==='true',nextScanAt:next?.nextScanAt||null,tasks:{total,due,running,failed,needsPortalMapping:unmapped},counts:{jobs,notifications,unread}});
}));
router.put('/config',wrap(async(req,res)=>{
 if(typeof req.body.enabled!=='boolean')throw Error('Choose enabled true or false');
 const set={enabled:req.body.enabled,intervalHours:5,indiaFocus:true};
 if(req.body.indiaFocus!==undefined&&typeof req.body.indiaFocus!=='boolean')throw Error('India focus must be boolean');
 if(req.body.autoImportContacts!==undefined){if(typeof req.body.autoImportContacts!=='boolean')throw Error('Choose auto-import true or false');set.autoImportContacts=req.body.autoImportContacts;}
 if(req.body.discoverContacts!==undefined){if(typeof req.body.discoverContacts!=='boolean')throw Error('Choose contact discovery explicitly');set.discoverContacts=req.body.discoverContacts;}
 if(req.body.dailyRequestLimit!==undefined){if(!Number.isInteger(req.body.dailyRequestLimit)||req.body.dailyRequestLimit<0||req.body.dailyRequestLimit>50000)throw Error('Use a free HTTP daily request budget between 0 and 50000');set.dailyRequestLimit=req.body.dailyRequestLimit;}
 res.json({config:await Config.findOneAndUpdate({userId:req.user._id},{$set:set},{upsert:true,returnDocument:'after',runValidators:true})});
}));
router.post('/enqueue',wrap(async(req,res)=>{
 const {companyIds,includeOutreach,dryRun}=req.body;
 if(includeOutreach!==undefined&&typeof includeOutreach!=='boolean'||dryRun!==undefined&&typeof dryRun!=='boolean')throw Error('Use boolean queue options');
 res.json(await service.enqueueWatchCompanies(req.user._id,{companyIds,includeOutreach,dryRun}));
}));
router.post('/run',wrap(async(req,res)=>{
 if(req.body.dryRun!==undefined&&typeof req.body.dryRun!=='boolean')throw Error('dryRun must be boolean');
 res.json(await service.runCareerWatchOnce({userId:req.user._id,dryRun:req.body.dryRun!==false,maxCompanies:req.body.maxCompanies??1,maxRequests:req.body.maxRequests??12,maxRuntimeSeconds:30}));
}));
router.get('/coverage',wrap(async(req,res)=>res.json(await require('../services/companyCoverageService').getCoverage(req.user._id))));
router.get('/coverage/research',wrap(async(req,res)=>{
 const id=req.query.companyId;
 if(typeof id!=='string'||!id||id.length>320)throw Error('Choose a company from the directory');
 const {companies}=await require('../services/companyCoverageService').getCoverage(req.user._id,new Date(),id);
 if(!companies.length)return res.status(404).json({error:'Company unavailable'});
 res.json({research:companies[0].research});
}));
router.post('/coverage/:id/contact-scan',wrap(async(req,res)=>{
 if(!mongoose.isValidObjectId(req.params.id))throw Error('Invalid portal ID');
 const { _id:userId }=req.user;
 if(!await Task.exists({_id:req.params.id,userId,portalStatus:'mapped',employerDomain:{$nin:['',null]}}))
   return res.status(404).json({error:'Mapped company portal unavailable'});
 const config=await Config.findOne({userId,enabled:true,discoverContacts:{$ne:false}}).lean();
 if(!config||process.env.CAREER_WATCH_ENABLED!=='true'||process.env.PROFESSIONAL_DISCOVERY_BACKGROUND_ENABLED!=='true')
   return res.json({status:'disabled'});
 res.json(await service.scanDueContacts(config,{taskId:req.params.id})||{status:'stopped'});
}));
router.get('/tasks',wrap(async(req,res)=>{
 const filter={userId:req.user._id};if(req.query.portalStatus==='needs_portal_mapping')filter.portalStatus='needs_portal_mapping';
 const page=Math.max(1,Math.min(10000,parseInt(req.query.page)||1)),limit=50;
 const [tasks,total]=await Promise.all([Task.find(filter).sort({regionPriority:-1,company:1}).skip((page-1)*limit).limit(limit).select('company region employerDomain careersUrl portalStatus state nextScanAt lastScannedAt lastError contactLastError').lean(),Task.countDocuments(filter)]);
 res.json({tasks,total,page,limit});
}));
const activeIndiaJobs = now => ({
 closedAt:null,
 $and:[
  {$or:[{locationRegion:'India'},{remoteEligibility:'india'}]},
  {$or:[{validThrough:null},{validThrough:{$gt:now}}]}
 ]
});
router.post('/jobs/links',wrap(async(req,res)=>{
 const result=await require('../services/savedApplicationLinks').saveApplicationLink(req.user._id,req.body||{});
 if(await Config.exists({userId:req.user._id,automaticApplicationQueue:true}))
  await applicationQueue.enqueue(req.user._id,result.job._id);
 res.status(result.alreadySaved?200:201).json(result);
}));
router.get('/application-queue',wrap(async(req,res)=>{
 const page=Math.max(1,Math.min(10000,parseInt(req.query.page)||1));
 const userId=req.user._id;
 const [queue,enabled]=await Promise.all([applicationQueue.list(userId,page),Config.exists({userId,automaticApplicationQueue:true})]);
 res.json({...queue,automaticEnabled:Boolean(enabled)});
}));
router.put('/application-queue/automatic',wrap(async(req,res)=>{
 const {enabled}=req.body||{},userId=req.user._id;
 if(typeof enabled!=='boolean')throw Error('Choose whether automatic Smart Apply is enabled');
 await Config.updateOne({userId},{$set:{automaticApplicationQueue:enabled}},{upsert:true});
 const queued=enabled?await applicationQueue.enqueueAutomaticMatches(userId):0;
 res.json({automaticEnabled:enabled,queued});
}));
router.post('/application-queue/import',wrap(async(req,res)=>res.json(await applicationQueue.importSharedLinks(req.user._id,req.body?.links))));
router.post('/application-queue/claim',wrap(async(req,res)=>{
 const {automatic}=req.body||{},userId=req.user._id;
 if(automatic!==undefined&&typeof automatic!=='boolean')throw Error('Choose a valid preparation mode');
 if(automatic&&!await Config.exists({userId,automaticApplicationQueue:true}))return res.json({job:null});
 res.json({job:await applicationQueue.claim(userId)});
}));
router.post('/application-queue/matches',wrap(async(req,res)=>{
 const ids=req.body?.ids;
 if(!Array.isArray(ids)||!ids.length||ids.length>50||ids.some(id=>typeof id!=='string'||!mongoose.isValidObjectId(id)))
   throw Error('Choose up to 50 matching jobs');
 res.json(await applicationQueue.enqueueMatches(req.user._id,ids));
}));
router.post('/application-queue/:id',wrap(async(req,res)=>{
 if(!mongoose.isValidObjectId(req.params.id)||req.body?.retry!==undefined&&typeof req.body.retry!=='boolean')throw Error('Choose a valid application');
 const result=await applicationQueue.enqueue(req.user._id,req.params.id,req.body?.retry===true);
 if(!result)return res.status(404).json({error:'Application unavailable'});
 res.json(result);
}));
router.post('/application-queue/:id/result',wrap(async(req,res)=>{
 if(!mongoose.isValidObjectId(req.params.id))throw Error('Choose a valid application');
 if(!await applicationQueue.finish(req.user._id,req.params.id,req.body||{}))
   return res.status(409).json({error:'Preparation attempt expired or changed'});
 res.json({saved:true});
}));
router.get('/jobs',wrap(async(req,res)=>{
 const userId=req.user._id,filter={userId,...activeIndiaJobs(new Date())};if(req.query.eligibility){if(!['eligible','needs_review','excluded'].includes(req.query.eligibility))throw Error('Unknown eligibility filter');filter.eligibility=req.query.eligibility;}
 if(req.query.view==='matching') Object.assign(filter,{profileMatch:true,appliedAt:null});
 if(req.query.view==='saved'){
  delete filter.closedAt;
  delete filter.$and;
  filter.manualSavedAt={$type:'date'};
  filter.appliedAt=null;
 }
 if(req.query.view==='applied'){
  delete filter.closedAt;delete filter.$and;
  filter.appliedAt={$type:'date'};
 }
 const choices={employmentType:['internship','full_time','other'],graduationFit:['fits','outside'],remoteEligibility:['india'],sponsorship:['explicit','case_by_case','unavailable'],roleFamily:['software','ai_ml','quant','product']};
 for(const [field,values] of Object.entries(choices)){
  const value=req.query[field];
  if(value===undefined)continue;
  if(value==='unknown')filter[field]={$nin:values};
  else if(values.includes(value))filter[field]=value;
  else throw Error('Unknown job filter');
 }
 const page=Math.max(1,Math.min(10000,parseInt(req.query.page)||1)),limit=50;
 const sort=req.query.view==='saved'?{manualSavedAt:-1,_id:-1}:{locationPriority:-1,firstSeenAt:-1};
 const [jobs,total]=await Promise.all([Job.find(filter).select('-contactResearch -applicationQueue.attemptId -applicationQueue.leaseUntil').sort(sort).skip((page-1)*limit).limit(limit).lean(),Job.countDocuments(filter)]);
 res.json({jobs:jobs.map(j=>({...j,eligibilityStatus:j.eligibility,reason:j.eligibilityReason,discoveredAt:j.firstSeenAt,postingStatus:j.validThrough ? (j.validThrough <= new Date() ? 'expired' : 'published_deadline_active') : 'last_observed'})),total,page,limit});
}));
router.put('/jobs/:id/applied',wrap(async(req,res)=>{
 if(!mongoose.isValidObjectId(req.params.id)||typeof req.body.applied!=='boolean')throw Error('Valid job and applied state required');
 const owner={_id:req.params.id,userId:req.user._id};
 const filter=req.body.applied?{...owner,closedAt:null,$or:[
  {...activeIndiaJobs(new Date()),profileMatch:true},
  {manualSavedAt:{$type:'date'}}
 ]}:owner;
 const update=req.body.applied?[
  {$set:{appliedAt:{$ifNull:['$appliedAt','$$NOW']}}}
 ]:{$unset:{appliedAt:1}};
 const job=await Job.findOneAndUpdate(filter,update,{returnDocument:'after',updatePipeline:req.body.applied});
 if(!job)return res.status(404).json({error:'Job unavailable'});
 res.json({appliedAt:job.appliedAt||null});
}));
router.get('/notifications',wrap(async(req,res)=>{
 const userId=new mongoose.Types.ObjectId(req.user._id);
 const [result]=await Notification.aggregate([
  {$match:{userId}},
  {$lookup:{from:Job.collection.name,localField:'jobId',foreignField:'_id',pipeline:[{$match:{userId,...activeIndiaJobs(new Date()),...(req.query.view==='matching'?{profileMatch:true,appliedAt:null}:{})}},{$project:{url:1}}],as:'current'}},
  {$unwind:'$current'},
  {$set:{url:'$current.url'}},
  {$unset:'current'},
  {$facet:{notifications:[{$sort:{createdAt:-1}},{$limit:100}],unread:[{$match:{readAt:{$exists:false}}},{$count:'count'}]}}
 ]);
 res.json({notifications:result.notifications,unread:result.unread[0]?.count||0});
}));
router.post('/notifications/:id/read',wrap(async(req,res)=>{
 if(!mongoose.isValidObjectId(req.params.id))throw Error('Invalid notification ID');
 const notification=await Notification.findOneAndUpdate({_id:req.params.id,userId:req.user._id},{$set:{readAt:new Date()}},{returnDocument:'after'});
 if(!notification)return res.status(404).json({error:'Notification not found'});res.json({notification});
}));
module.exports=router;
