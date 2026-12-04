const express=require('express'),ExcelJS=require('exceljs');
const router=express.Router();router.use(require('../middleware/auth'));
const Lead=require('../models/ProfessionalLead'),Suppression=require('../models/RecipientSuppression');
const wrap=fn=>async(req,res)=>{try{await fn(req,res);}catch(error){res.status(400).json({error:error.message});}};
const literal=value=>{const s=String(value??'');return /^\s*[=+@-]/.test(s)?"'"+s:s;};
const csvText=(columns,rows)=>[columns.join(','),...rows.map(r=>columns.map(k=>'"'+literal(r[k]).replaceAll('"','""')+'"').join(','))].join('\r\n');
async function rows(req){
  const kind=req.query.kind;if(kind&&!['recruiter','hiring_manager','role_inbox','engineer'].includes(kind))throw Error('Unknown contact section');
  const blocked=await Suppression.distinct('email',{userId:req.user._id});
  const unsafe=await require('../models/Contact').find({userId:req.user._id,$or:[{suppressedAt:{$ne:null}},{optOutAt:{$ne:null}},{deliverabilityStatus:'invalid'},{verificationStatus:'invalid'},{status:{$in:['bounced','removed','replied','reply_received','positive_response','negative_response']}}]}).select('email').lean();
  blocked.push(...unsafe.map(row=>row.email.trim().toLowerCase()));
  const owner=await require('../models/User').findById(req.user._id).select('blockedCompanies').lean();
  const companyKey=require('../services/companyIdentityService').companyKey,blockedCompanies=new Set((owner?.blockedCompanies||[]).map(companyKey));
  const found=await Lead.find({userId:req.user._id,email:{$nin:blocked},...(kind?{kind}:{}),...(req.query.notImported==='true'?{importedToContactAt:{$exists:false}}:{})}).sort({regionPriority:-1,observedAt:-1}).limit(10000).lean();
  return found.filter(row=>!blockedCompanies.has(companyKey(row.company)));
}
router.get('/leads',wrap(async(req,res)=>res.json({leads:await rows(req)})));
router.post('/people/import',wrap(async(req,res)=>res.json(await require('../services/professionalPeopleService').importPeople({
  userId:req.user._id,csv:req.body.csv,dryRun:req.body.dryRun??true
}))));
router.get('/people/targets',wrap(async(req,res)=>{
  const targets=await require('../services/professionalPeopleService').researchTargets(req.user._id);
  res.attachment('jobfinder-india-research-targets.csv');
  res.set('Content-Type','text/csv; charset=utf-8');
  return res.send(csvText(['company','employer_domain','careers_url','status','priority'],targets));
}));
router.post('/people/apollo',wrap(async(req,res)=>res.json(await require('../services/professionalPeopleService').discoverApolloPeople({
  userId:req.user._id,domain:req.body.domain
}))));
router.get('/people',wrap(async(req,res)=>{
  const owner=await require('../models/User').findById(req.user._id).select('blockedCompanies').lean();
  const {companyKey}=require('../services/companyIdentityService');
  const blocked=new Set((owner?.blockedCompanies||[]).map(companyKey));
  const domain=req.query.domain===undefined?null:require('../services/publicEmailDiscovery').normalizeDomain(req.query.domain);
  if(req.query.domain!==undefined&&!domain)throw Error('Valid employer domain required');
  const people=await require('../models/ProfessionalResearchPerson').find({userId:req.user._id,observedAt:{$gte:new Date(Date.now()-90*86400000)},...(domain?{domain}:{})})
    .select('name title company domain kind sourceUrl sourceType observedAt').sort({observedAt:-1}).limit(100).lean();
  res.json({people:people.filter(person=>!blocked.has(companyKey(person.company)))});
}));
router.get('/status',wrap(async(req,res)=>{const found=await rows(req);res.json({counts:found.reduce((out,r)=>{out[r.kind]=(out[r.kind]||0)+1;return out;},{}),total:found.length,paidProvidersEnabled:false,defaultDryRun:true});}));
router.get('/background-status',wrap(async(req,res)=>{
  const userId=req.user._id, now=new Date(), indiaOffset=330*60000;
  const startOfDay=new Date(Math.floor((+now+indiaOffset)/86400000)*86400000-indiaOffset);
  const Task=require('../models/CareerWatchTask'), Contact=require('../models/Contact');
  const [config,budget,newContacts,newPublishedLeads,checkedDomains,lastAttempt,coveredDomains,unmappedIndiaTasks]=await Promise.all([
    require('../models/CareerWatchConfig').findOne({userId}).lean(),
    require('../services/researchBudgetService').researchRequestBudget(userId,now),
    Contact.countDocuments({userId,source:'career_crawler',createdAt:{$gte:startOfDay}}),
    Lead.countDocuments({userId,inferenceFlag:{$ne:true},createdAt:{$gte:startOfDay}}),
    Task.distinct('employerDomain',{userId,$or:[{lastContactAttemptAt:{$gte:startOfDay}},{lastContactScanAt:{$gte:startOfDay}}]}),
    Task.findOne({userId,lastContactAttemptAt:{$ne:null}}).sort({lastContactAttemptAt:-1}).select('lastContactAttemptAt contactLastError').lean(),
    Task.distinct('employerDomain',{userId,region:'India',employerDomain:{$type:'string',$ne:''}}),
    Task.countDocuments({userId,region:'India',$or:[{employerDomain:null},{employerDomain:''}]})
  ]);
  const lastSuccess=lastAttempt?null:await Task.findOne({userId,lastContactScanAt:{$ne:null}})
    .sort({lastContactScanAt:-1}).select('lastContactScanAt').lean();
  const enabled=process.env.CAREER_WATCH_ENABLED==='true'&&process.env.PROFESSIONAL_DISCOVERY_BACKGROUND_ENABLED==='true'&&
    config?.enabled===true&&config?.discoverContacts!==false;
  res.json({state:!enabled?'disabled':budget.stopped?'paused':budget.remaining<2?'budget_exhausted':'enabled',
    newContacts,newPublishedLeads,checkedDomains:checkedDomains.length,
    autoImport:config?.autoImportContacts===true,lastAttemptAt:lastAttempt?.lastContactAttemptAt||lastSuccess?.lastContactScanAt||null,
    lastAttemptFailed:Boolean(lastAttempt?.contactLastError),requestLimit:budget.limit,requestsUsed:budget.used,
    indiaEmployerDomains:coveredDomains.length,unmappedIndiaTasks});
}));
router.post('/scan',wrap(async(req,res)=>res.json(await require('../services/professionalDiscoveryService').runDiscovery({userId:req.user._id,domains:req.body.domains,dryRun:req.body.dryRun===undefined?true:req.body.dryRun,maxRequests:req.body.maxRequests===undefined?25:req.body.maxRequests,saveToContacts:req.body.saveToContacts===true}))));
router.post('/company-capture/scan',wrap(async(req,res)=>{
  const result=await require('../services/professionalDiscoveryService').scanCompanyContacts({
    userId:req.user._id,domain:req.body.domain,sourceUrl:req.body.sourceUrl
  });
  res.json(result);
}));
router.post('/company-capture/import',wrap(async(req,res)=>{
  const result=await require('../services/professionalSheetService').importLeads({
    userId:req.user._id,leadIds:req.body.leadIds,companyCapture:true,allowPublicUnverified:true
  });
  res.json(result);
}));
router.post('/import',wrap(async(req,res)=>res.json(await require('../services/professionalSheetService').importLeads({userId:req.user._id,leadIds:req.body.leadIds}))));
router.post('/google-sheet',wrap(async(req,res)=>{
  const { GOOGLE_CONTACT_SHEET_OWNER, GOOGLE_CONTACT_SHEET_ID, GOOGLE_CONTACT_SHEET_TAB, GOOGLE_CONTACT_SHEET_TOKEN } = process.env;
  if (!GOOGLE_CONTACT_SHEET_OWNER || String(req.user._id) !== GOOGLE_CONTACT_SHEET_OWNER) return res.status(403).json({error:'Google Sheet is not configured for this account'});
  const { leadIds, approvedDigest, reconcile } = req.body;
  if (reconcile !== true && (!Array.isArray(leadIds) || !leadIds.length || leadIds.length > 100 || leadIds.some(id => typeof id !== 'string'))) throw Error('Choose 1 to 100 research contacts');
  const selected = new Set(leadIds);
  const {createClient,syncContacts} = require('../services/googleContactSheet');
  const leads = reconcile === true ? [] : (await rows(req)).filter(row=>selected.has(String(row._id)) && row.observedAt >= new Date(Date.now()-30*86400000));
  const destination = { spreadsheetId: GOOGLE_CONTACT_SHEET_ID, tab: GOOGLE_CONTACT_SHEET_TAB };
  const client = createClient({...destination,accessToken:GOOGLE_CONTACT_SHEET_TOKEN});
  res.json(await syncContacts({destination,client,leads,approvedDigest,reconcile:reconcile===true}));
}));
router.get('/outreach-tracker',wrap(async(req,res)=>{
  const book=await require('../services/outreachTrackerService').buildTracker(req.user._id);
  res.attachment('Outreach_Tracker.xlsx');
  res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  await book.xlsx.write(res);
  res.end();
}));
router.get('/export',wrap(async(req,res)=>{
  const found=(await rows(req)).filter(row=>!row.inferenceFlag),format=req.query.format||'csv';if(!['csv','xlsx'].includes(format))throw Error('Use CSV or XLSX');
  const columns=['company','companyRegion','domain','name','title','kind','email','sourceUrl','observedAt','verificationStatus','confidence'];
  // Keep cells literal in spreadsheet consumers; never export executable formulas.
  if(format==='csv'){res.set('Content-Type','text/csv; charset=utf-8');res.attachment('professional-contacts.csv');return res.send(csvText(columns,found));}
  const book=new ExcelJS.Workbook(),sheet=book.addWorksheet('Professional contacts');sheet.columns=columns.map(key=>({header:key,key,width:24}));for(const row of found)sheet.addRow(Object.fromEntries(columns.map(k=>[k,literal(row[k])])));
  res.attachment('professional-contacts.xlsx');res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');await book.xlsx.write(res);res.end();
}));
module.exports=router;
