const {test,before,beforeEach,after}=require('node:test');
const assert=require('node:assert/strict'),mongoose=require('mongoose'),express=require('express'),jwt=require('jsonwebtoken');
const {MongoMemoryServer}=require('mongodb-memory-server');
const Config=require('../models/CareerWatchConfig'),Task=require('../models/CareerWatchTask'),Job=require('../models/CareerWatchJob'),Notification=require('../models/CareerWatchNotification');
const service=require('../services/careerWatchService');
let mongo,server,base,owner,other;
const Company=require('../models/Company'),Prospect=require('../models/CompanyProspect');
const models=[Config,Task,Job,Notification,Company,Prospect];
const fixture=async url=>({status:200,contentType:url.endsWith('/robots.txt')?'text/plain':'text/html',text:url.endsWith('/robots.txt')?'User-agent: *\nAllow: /':`<script type="application/ld+json">${JSON.stringify({'@type':'JobPosting',title:'Software Engineer',description:'New graduate role. 0-1 years experience.',url:'https://fixture.example/jobs/swe',jobLocation:{address:{addressLocality:'Bengaluru'}}})}</script>`});
before(async()=>{process.env.JWT_SECRET='career-watch-fixture';mongo=await MongoMemoryServer.create();await mongoose.connect(mongo.getUri());await Promise.all(models.map(M=>M.init()));const app=express();app.use(express.json());app.use('/watch',require('../routes/careerWatch'));await new Promise(resolve=>server=app.listen(0,'127.0.0.1',resolve));base='http://127.0.0.1:'+server.address().port+'/watch';},{timeout:300000});
after(async()=>{if(server)await new Promise(resolve=>server.close(resolve));await mongoose.disconnect();if(mongo)await mongo.stop();});
beforeEach(async()=>{process.env.RESEARCH_STOP='false';await Promise.all(models.map(M=>M.deleteMany({})));owner=new mongoose.Types.ObjectId();other=new mongoose.Types.ObjectId();});
async function request(path,method='GET',body,userId=owner){const r=await fetch(base+path,{method,headers:{...(userId?{Authorization:'Bearer '+jwt.sign({_id:String(userId)},process.env.JWT_SECRET)}:{}),'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});return {status:r.status,data:await r.json()};}
async function seed(){await Config.create({userId:owner,enabled:true,dailyRequestLimit:100});return Task.create({userId:owner,company:'Fixture',domain:'fixture.example',careersUrl:'https://fixture.example/careers',nextScanAt:new Date(0)});}

test('application queue preserves interrupted, unsupported and closed jobs and rejects late attempts',async()=>{
 const queue=require('../services/applicationQueue');
 const now=new Date();
 const shared={url:'https://docs.google.com/forms/d/e/queue-fixture/viewform?entry.1=secret',
  company:'Synthetic Engineering',title:'Graduate Engineer'};
 const imported=await request('/application-queue/import','POST',{links:[shared,shared]});
 assert.deepEqual(imported.data,{queued:1,alreadyQueued:0});
 assert.deepEqual((await request('/application-queue/import','POST',{links:[shared]})).data,{queued:0,alreadyQueued:1});
 assert.equal((await request('/application-queue/import','POST',{links:[{...shared,url:'https://chat.whatsapp.com/invite'}]})).status,400);
 assert.equal((await request('/application-queue','GET',undefined,other)).data.total,0);
 const [a,b]=await Promise.all([queue.claim(owner,now),queue.claim(owner,now)]);
 const claimed=a||b;
 assert.equal(Boolean(a)+Boolean(b),1);
 assert.equal(claimed.url,'https://docs.google.com/forms/d/e/queue-fixture/viewform');
 const result={attemptId:claimed.attemptId,state:'manual_needed',reason:'no_fields'};
 assert.equal(await queue.finish(other,claimed.id,result,now),false);
 const later=new Date(+now+181000);
 assert.equal((await queue.list(owner,1,later)).jobs[0].queue.reason,'browser_timeout');
 assert.equal(await queue.finish(owner,claimed.id,result,later),false);
 assert.equal((await queue.enqueue(owner,claimed.id,true,later)).state,'queued');
 const next=await queue.claim(owner,later);
 assert.notEqual(next.attemptId,claimed.attemptId);
 assert.equal(await queue.finish(owner,claimed.id,result,later),false);
 assert.equal(await queue.finish(owner,next.id,{...result,attemptId:next.attemptId},later),true);
 assert.equal((await queue.list(owner,1,later)).jobs[0].queue.reason,'no_fields');
 await Job.updateOne({_id:next.id},{$set:{closedAt:later}});
 assert.equal((await queue.list(owner,1,later)).jobs[0].queue.reason,'opening_closed');
 assert.equal((await Job.findById(next.id)).appliedAt,undefined);
 const matches=await Job.create([
  {userId:owner,url:'https://fixture.example/jobs/verified',profileMatch:true},
  {userId:other,url:'https://fixture.example/jobs/private',profileMatch:true},
  {userId:owner,url:'https://fixture.example/jobs/unconfirmed',profileMatch:false}
 ]);
 const bulk=await request('/application-queue/matches','POST',{ids:matches.map(job=>String(job._id))});
 assert.deepEqual(bulk.data,{queued:1});
 assert.equal((await queue.claim(owner,later)).url,matches[0].url);
});

test('automatic preparation preference queues only open matching India jobs and respects owner and pause',async()=>{
 const root='/application-queue';
 const job={userId:owner,profileMatch:true,locationRegion:'India'};
 await Job.create([
  {...job,url:'https://fixture.example/jobs/india'},
  {...job,url:'https://fixture.example/jobs/remote',locationRegion:'unknown',remoteEligibility:'india'},
  {...job,url:'https://fixture.example/jobs/overseas',locationRegion:'foreign'},
  {...job,url:'https://fixture.example/jobs/unknown-batch',profileMatch:false},
  {...job,url:'https://fixture.example/jobs/applied',appliedAt:new Date()},
  {...job,url:'https://fixture.example/jobs/closed',closedAt:new Date()},
  {...job,url:'https://fixture.example/jobs/expired',validThrough:new Date(0)},
  {...job,url:'https://fixture.example/jobs/other-owner',userId:other}
 ]);
 assert.equal((await request(root+'/automatic','PUT',{enabled:true},null)).status,401);
 assert.equal((await request(root+'/claim','POST',{automatic:true})).data.job,null);
 assert.deepEqual((await request(root+'/automatic','PUT',{enabled:true})).data,{automaticEnabled:true,queued:2});
 assert.deepEqual((await request(root+'/automatic','PUT',{enabled:true})).data,{automaticEnabled:true,queued:0});
 assert.equal((await request(root,'GET',undefined,other)).data.automaticEnabled,false);
 await request('/jobs/links','POST',{company:'Fixture',title:'Saved role',applyUrl:'https://forms.gle/fixture'});
 assert.equal((await request(root)).data.total,3);
 assert.equal((await request(root+'/automatic','PUT',{enabled:false})).data.automaticEnabled,false);
 assert.equal((await request(root+'/claim','POST',{automatic:true})).data.job,null);
 assert.ok((await request(root+'/claim','POST',{})).data.job);
});

test('new matches enter the automatic queue on scanner ingestion',async()=>{
 await seed();
 await request('/application-queue/automatic','PUT',{enabled:true});
 const input=async url=>{
  const page=await fixture(url);
  return {...page,text:page.text.replace('New graduate role.','New graduate role. 2027 batch eligible.')};
 };
 await service.runCareerWatchOnce({userId:owner,dryRun:false,fetchPage:input});
 const {data}=await request('/application-queue');
 assert.equal(data.total,1);
 assert.equal(data.jobs[0].queue.state,'queued');
 assert.ok((await request('/application-queue/claim','POST',{automatic:true})).data.job);
});

test('WhatsApp parsing discards invitation links and chat metadata, and canonicalizes form duplicates',async()=>{
 const {extractSharedApplicationLinks}=await import('../../web/src/services/sharedApplicationLinks.js');
 const rows=extractSharedApplicationLinks(`12/08/26, 08:05 - +91 0000000000: Hiring
Company: Fixture Company
Role: SWE Intern
https://docs.google.com/forms/u/1/d/e/fixture/viewform?entry.100=private

[12/08/26, 08:06]: https://docs.google.com/forms/d/e/fixture/viewform?usp=sharing
https://chat.whatsapp.com/invite
https://www.linkedin.com/jobs/view/123
https://docs.google.com/forms/d/fixture/edit
https://board.example/careers/sample?jobId=123.`);
 assert.deepEqual(rows,[
  {url:'https://docs.google.com/forms/d/e/fixture/viewform',company:'Fixture Company',title:'SWE Intern',selected:true},
  {url:'https://board.example/careers/sample?jobId=123',company:'',title:'',selected:true}
 ]);
});

test('saving external application links deduplicates URLs and keeps unknown eligibility out of Matches',async()=>{
 const input={company:'Campus Fixture',title:'Graduate Developer',applyUrl:'https://docs.google.com/forms/d/e/fixture-form/viewform?usp=sharing&entry.123=private-prefill',
  originalPostUrl:'https://www.linkedin.com/posts/fixture-opening?utm_source=share'};
 assert.equal((await request('/jobs/links','POST',input,null)).status,401);
 const writes=await Promise.all([request('/jobs/links','POST',input),request('/jobs/links','POST',input)]);
 assert.deepEqual(writes.map(value=>value.status).sort(),[200,201]);
 const [{applyUrl,manualSourceUrl,_id}]=(await request('/jobs?view=saved')).data.jobs;
 assert.equal(applyUrl,'https://docs.google.com/forms/d/e/fixture-form/viewform');
 assert.equal(manualSourceUrl,'https://www.linkedin.com/posts/fixture-opening');
 assert.equal((await request('/jobs?view=saved')).data.total,1);
 assert.equal((await request('/jobs?view=matching')).data.total,0);
 assert.equal((await request('/jobs?view=saved','GET',undefined,other)).data.total,0);
 assert.equal((await request('/jobs/'+_id+'/applied','PUT',{applied:true},other)).status,404);
 assert.equal((await request('/jobs/'+_id+'/applied','PUT',{applied:true})).status,200);
 assert.equal((await request('/jobs?view=saved')).data.total,0);
 assert.equal((await request('/jobs?view=applied')).data.total,1);
 for(const url of ['https://www.linkedin.com/jobs/view/3','https://docs.google.com/forms/d/fixture/edit','https://127.0.0.1/form']){
  assert.equal((await request('/jobs/links','POST',{...input,applyUrl:url})).status,400);
 }
});

test('eligibility requires explicit under-one-year FTE or six-month plus conversion; senior and one-year minimums excluded',()=>{
 for(const description of ['0-1 years experience','0\u20131 years experience','0\u20141 years experience','New graduate role, no prior work experience','less than 1 year of experience'])assert.equal(service.classifyRole('Software Engineer',description).eligibility,'eligible');
 for(const description of ['1+ years','Minimum 1 year','2 years experience','1-3 years experience'])assert.equal(service.classifyRole('Software Engineer',description).eligibility,'excluded');
 assert.equal(service.classifyRole('Senior Software Engineer','0 years').eligibility,'excluded');
 assert.equal(service.classifyRole('Software Engineer','0-2 years experience').eligibility,'needs_review');
 assert.equal(service.classifyRole('Software Engineer','Competitive salary').eligibility,'needs_review');
 assert.equal(service.classifyRole('SDE Intern','6 month internship + FTE').eligibility,'eligible');
 assert.equal(service.classifyRole('AI Intern','Six months internship, PPO conversion').eligibility,'eligible');
 assert.equal(service.classifyRole('AI Intern','Six months internship').eligibility,'needs_review');
 assert.equal(service.classifyRole('Recruiting Manager','Freshers').eligibility,'excluded');
});

test('bounded official-page traversal discovers a linked ATS board with robot checks and no LinkedIn access',async()=>{
 const urls=[];const report=await service.collectCompanyJobs({domain:'fixture.example',careersUrl:'https://fixture.example/careers'},{fetchPage:async url=>{urls.push(url);if(url.endsWith('/robots.txt'))return {status:200,text:'User-agent: *\nAllow: /'};if(url.includes('boards-api.greenhouse.io'))return {status:200,text:JSON.stringify({jobs:[{title:'Software Engineer',content:'0-1 years experience',absolute_url:'https://job-boards.greenhouse.io/fixture/jobs/1'}]})};return {status:200,text:'<a href="https://job-boards.greenhouse.io/fixture">Jobs</a><a href="https://linkedin.com/company/fixture">Social</a>'};}});
 assert.equal(report.jobs.length,1);assert.equal(report.jobs[0].eligibility,'eligible');assert.ok(!urls.some(u=>u.includes('linkedin')));assert.equal(report.requestsUsed,4);
 const stopped=await service.collectCompanyJobs({careersUrl:'https://fixture.example/careers'},{fetchPage:fixture,shouldStop:()=>true});assert.equal(stopped.requestsUsed,0);
 const limited=await service.collectCompanyJobs({careersUrl:'https://fixture.example/careers'},{fetchPage:fixture,maxRequests:1});assert.equal(limited.requestsUsed,1);assert.equal(limited.jobs.length,0);
});

test('robots denial and unavailable permission do not crawl unrestricted paths or ATS APIs',async()=>{
 const denied=await service.collectCompanyJobs({careersUrl:'https://fixture.example/careers'},{fetchPage:async()=>({status:200,text:'Disallow: /careers'})});assert.equal(denied.requestsUsed,1);assert.equal(denied.jobs.length,0);
 const urls=[];await service.collectCompanyJobs({careersUrl:'https://fixture.example/careers'},{fetchPage:async url=>{urls.push(url);if(url.endsWith('/robots.txt'))return {status:503,text:''};return {status:200,text:'<a href="https://boards.greenhouse.io/fixture">Jobs</a>'};}});assert.ok(!urls.some(u=>u.includes('/v1/boards/')));
 assert.equal(service.publicUrl('https://www.linkedin.com/jobs'),null);assert.equal(service.publicUrl('http://fixture.example/jobs'),null);
 const unmapped=await service.collectCompanyJobs({portalStatus:'needs_portal_mapping',careersUrl:'https://hiretik.com/visa-sponsors'},{fetchPage:async()=>{throw Error('Must not fetch');}});assert.equal(unmapped.requestsUsed,0);
});

test('dry run performs no job/notification/task mutation; durable five-hour scans dedupe notifications and preserve owner isolation',async()=>{
 const task=await seed();let report=await service.runCareerWatchOnce({userId:owner,dryRun:true,fetchPage:fixture});assert.equal(report.jobsFound,1);assert.equal(await Job.countDocuments(),0);assert.equal((await Task.findById(task._id)).state,'queued');
 report=await service.runCareerWatchOnce({userId:owner,dryRun:false,fetchPage:fixture});assert.equal(report.newJobs,1);assert.equal(await Notification.countDocuments(),1);
 const after=await Task.findById(task._id);assert.ok(+after.nextScanAt-+after.lastScannedAt===5*3600000);assert.equal((await Job.findOne()).salaryStatus,'unverified');
 assert.equal((await service.runCareerWatchOnce({userId:owner,dryRun:false,fetchPage:fixture})).jobsFound,0);
 await Task.updateOne({_id:task._id},{$set:{nextScanAt:new Date(0)}});report=await service.runCareerWatchOnce({userId:owner,dryRun:false,fetchPage:fixture});assert.equal(report.newJobs,0);assert.equal(await Notification.countDocuments(),1);
 const foreign=await request('/jobs','GET',null,other);assert.equal(foreign.data.total,0);
 const note=await Notification.findOne();assert.equal((await request('/notifications/'+note._id+'/read','POST',{},other)).status,404);assert.equal((await request('/notifications/'+note._id+'/read','POST',{})).status,200);
 assert.equal((await request('/status','GET',null,null)).status,401);
});

test('disabled, stop and exhausted budgets cannot dispatch scans; leases prevent concurrent duplicate discoveries',async()=>{
 await seed();await Config.updateOne({userId:owner},{$set:{enabled:false}});assert.equal((await service.runCareerWatchOnce({userId:owner,dryRun:false,fetchPage:fixture})).status,'disabled');
 await Config.updateOne({userId:owner},{$set:{enabled:true,dailyRequestLimit:0}});assert.equal((await service.runCareerWatchOnce({userId:owner,dryRun:false,fetchPage:fixture})).status,'budget_exhausted');
 process.env.RESEARCH_STOP='true';assert.equal((await service.runCareerWatchOnce({userId:owner,fetchPage:fixture})).status,'stopped');process.env.RESEARCH_STOP='false';
 await Config.updateOne({userId:owner},{$set:{dailyRequestLimit:100}});
 await Promise.all([service.runCareerWatchOnce({userId:owner,dryRun:false,fetchPage:fixture}),service.runCareerWatchOnce({userId:owner,dryRun:false,fetchPage:fixture})]);assert.equal(await Job.countDocuments(),1);assert.equal(await Notification.countDocuments(),1);
});


test('unknown robots permission requires a homepage link; redirect targets and stop controls remain bounded',async()=>{
 const urls=[];const fetchPage=async url=>{urls.push(url);return url.endsWith('/robots.txt')?{status:503,text:''}:{status:200,text:url.endsWith('/')?'<a href="/careers">Careers</a>':'<script type="application/ld+json">{"@type":"JobPosting","title":"Software Engineer","description":"0-1 years experience","url":"https://fixture.example/jobs/1"}</script>'};};
 const linked=await service.collectCompanyJobs({careersUrl:'https://fixture.example/careers'},{fetchPage});assert.equal(linked.jobs.length,1);assert.ok(urls.includes('https://fixture.example/'));
 const unlinked=await service.collectCompanyJobs({careersUrl:'https://fixture.example/jobs/secret'},{fetchPage});assert.equal(unlinked.jobs.length,0);
 const redirected=await service.collectCompanyJobs({careersUrl:'https://fixture.example/careers'},{fetchPage:async url=>url.endsWith('/robots.txt')?{status:200,text:'Allow: /'}:url.endsWith('/careers')?{status:302,text:'',location:'https://www.linkedin.com/jobs'}:{status:200,text:''}});assert.equal(redirected.jobs.length,0);assert.ok(redirected.errors.some(e=>e.includes('redirect')));
 await seed();const stopped=await service.runCareerWatchOnce({userId:owner,dryRun:false,fetchPage:async url=>{await Config.updateOne({userId:owner},{$set:{enabled:false}});return fixture(url);}});assert.equal(stopped.status,'stopped');assert.equal(await Job.countDocuments(),0);
});


test('all 733 source rows are accounted for without collapsing distinct employers on shared ATS hosts',async()=>{
 const report=await service.enqueueWatchCompanies(owner);
 assert.equal(report.sourceRows,733);assert.equal(report.queued+report.duplicateSourceRows,733);
 assert.equal(await Task.countDocuments({userId:owner}),729);
 assert.equal(await Task.countDocuments({userId:owner,domain:'jobs.lever.co'}),10);
 assert.equal(await Task.countDocuments({userId:owner,domain:'boards.greenhouse.io'}),4);
 assert.equal(await Task.countDocuments({userId:owner,domain:/ycombinator|hiretik/}),0);
 assert.equal(await Task.countDocuments({userId:owner,domain:'jobs.lever.co',employerDomain:{$ne:null}}),0);
 assert.ok(report.needsPortalMapping>=400);
 const again=await service.enqueueWatchCompanies(owner);assert.equal(again.queued,0);assert.equal(await Task.countDocuments({userId:owner}),729);
});

test('company mapping resolves linked records and unambiguous names while preserving two ATS tenants',async()=>{
 const a=await Company.create({name:'Employer Alpha',domain:'alpha.example',careersUrl:'https://jobs.lever.co/alpha'});
 await Company.create({name:'Employer Beta',domain:'beta.example',careersUrl:'https://jobs.lever.co/beta'});
 const run=new mongoose.Types.ObjectId();
 await Prospect.create([
  {sourceRecordKey:'alpha',source:'fixture',companyName:'Different spreadsheet alias',companyId:a._id,regionGroup:'India',raw:{},contentHash:'a',importRunId:run},
  {sourceRecordKey:'beta',source:'fixture',companyName:'Employer Beta',regionGroup:'India',raw:{careersUrl:'https://hiretik.com/visa-sponsors'},contentHash:'b',importRunId:run},
  {sourceRecordKey:'unknown',source:'fixture',companyName:'Unmapped Employer',regionGroup:'Overseas',raw:{careersUrl:'https://www.ycombinator.com/companies/x/jobs'},contentHash:'c',importRunId:run},
  {sourceRecordKey:'conflict',source:'fixture',companyName:'Conflict Employer',identityStatus:'conflict',regionGroup:'India',raw:{careersUrl:'https://conflict.example/careers'},contentHash:'d',importRunId:run}
 ]);
 const report=await service.enqueueWatchCompanies(owner);assert.equal(report.queued,733);assert.equal(report.sourceRows,737);assert.equal(report.identityConflicts,1);
 const ats=await Task.find({userId:owner,domain:'jobs.lever.co',company:{$in:['Different spreadsheet alias','Employer Beta']}}).lean();assert.equal(ats.length,2);
 assert.deepEqual(ats.map(t=>t.employerDomain).sort(),['alpha.example','beta.example']);
 assert.equal(await Task.countDocuments({userId:owner,portalStatus:'needs_portal_mapping',company:{$in:['Unmapped Employer','Conflict Employer']}}),2);
});


test('conflicting experience statements use the strictest minimum and conversion negations fail closed',()=>{
 for(const description of ['0-1 years coding. Minimum 3 years professional experience required.','Freshers welcome, requires 2 years relevant work experience.','0-1 years experience with Java and 2-4 years experience in Python.']){
  const result=service.classifyRole('Software Engineer',description);assert.equal(result.eligibility,'excluded',description);
 }
 for(const description of ['2026 graduates; 0-1 years experience','Less than 1 year of experience','0-1 years relevant work experience'])assert.equal(service.classifyRole('Software Engineer',description).eligibility,'eligible',description);
 for(const description of ['Six month internship with no PPO or full-time conversion.','6 months internship without full-time conversion','Six months internship; PPO not available.','6 months internship, no guaranteed PPO'])assert.equal(service.classifyRole('AI Intern',description).eligibility,'needs_review',description);
 assert.equal(service.classifyRole('AI Intern','Six month internship with PPO conversion based on performance.').eligibility,'eligible');
});


test('daily research reservations cannot regress an already newer UTC day',async()=>{
 await seed();await Config.updateOne({userId:owner},{$set:{requestsDay:'2030-01-02',requestsUsed:50}});
 let report=await service.runCareerWatchOnce({userId:owner,dryRun:false,fetchPage:fixture,clock:()=>new Date('2030-01-01T23:59:59Z')});
 assert.equal(report.status,'budget_exhausted');let config=await Config.findOne({userId:owner});assert.equal(config.requestsDay,'2030-01-02');assert.equal(config.requestsUsed,50);
 report=await service.runCareerWatchOnce({userId:owner,dryRun:false,fetchPage:fixture,clock:()=>new Date('2030-01-03T00:00:00Z')});
 config=await Config.findOne({userId:owner});assert.equal(config.requestsDay,'2030-01-03');assert.equal(config.requestsUsed,report.requestsUsed);assert.equal(report.newJobs,1);
});

test('an expired contact lease leaves the refresh due for another worker',async()=>{
 const task=await seed();
 await Task.updateOne({_id:task._id},{$set:{employerDomain:'fixture.example'}});
 const config=await Config.findOne({userId:owner}).lean();
 let current=new Date('2031-01-01T00:00:00Z');
 const result=await service.scanDueContacts(config,{
  clock:()=>current,budgetFor:async()=>({remaining:8}),discover:async()=>{
   current=new Date(+current+121000);return {companies:[{status:'complete'}]};
  }
 });
 assert.equal(result.status,'lease_lost');
 assert.equal((await Task.findById(task._id)).lastContactScanAt,undefined);
 const retry=await service.scanDueContacts(config,{
  clock:()=>current,budgetFor:async()=>({remaining:8}),discover:async()=>({companies:[{status:'complete'}]})
 });
 assert.equal(retry.status,'complete');
});

test('a matching job queues one fresh contact scan, with retry and material-change dedupe',async()=>{
 const task=await seed();
 const start=new Date('2031-01-01T00:00:00Z');
 let current=start, calls=0, city='Bengaluru', copy='';
 const url='https://fixture.example/jobs/graduate';
 await Task.updateOne({_id:task._id},{$set:{employerDomain:'fixture.example',region:'India',
  lastContactScanAt:start,nextContactScanAt:new Date(+start+7*86400000)}});
 const postingTask=await Task.create({
  userId:owner,company:task.company,domain:task.domain,careersUrl:url,region:'India'
 });
 const config=await Config.findOne({userId:owner}).lean();
 const fetchPage=async address=>address.endsWith('robots.txt')?fixture(address):{
  status:200,text:'<script type="application/ld+json">'+JSON.stringify({
   '@type':'JobPosting',title:'Graduate Software Engineer',employmentType:'FULL_TIME',
   description:'2027 graduates. New graduate role, no prior work experience. '+copy,
   url,jobLocation:{address:{addressLocality:city,addressCountry:'IN'}}
  })+'</script>'
 };
 const watch=async dryRun=>{
  await Task.updateOne({_id:postingTask._id},{$set:{nextScanAt:new Date(0)}});
  await service.runCareerWatchOnce({userId:owner,taskId:postingTask._id,dryRun,fetchPage,clock:()=>current});
 };
 const scan=(outcome='complete')=>service.scanDueContacts(config,{
  taskId:task._id,clock:()=>current,budgetFor:async()=>({remaining:8}),
  discover:async args=>{
   calls++;
   assert.equal(args.companyContext.careersUrl,url);
   assert.equal(args.preferFreshSource,true);
   return {companies:[{status:outcome}]};
  }
 });
 await watch(true);
 assert.equal(await Job.countDocuments({userId:owner}),0);
 await watch(false);
 assert.ok((await Job.findOne({userId:owner})).contactResearch.pendingAt);
 assert.equal((await scan('source_unavailable')).status,'incomplete');
 assert.equal((await scan()).status,'not_due');
 current=new Date(+start+service.INTERVAL_MS);
 const outcomes=await Promise.all([scan(),scan()]);
 assert.deepEqual(outcomes.map(row=>row.status).sort(),['complete','not_due']);
 assert.equal((await Job.findOne({userId:owner})).contactResearch.pendingAt,undefined);
 assert.equal((await Task.findById(task._id)).lastContactTrigger.title,'Graduate Software Engineer');
 copy='All candidates receive the same benefits.';
 await watch(false);
 assert.equal((await scan()).status,'not_due');
 city='Hyderabad';
 await watch(false);
 assert.equal((await scan()).status,'complete');
 assert.equal(calls,3);
 assert.equal(await Job.countDocuments({userId:owner}),1);
});

test('India focus prioritizes Indian company scans and alerts only for evidenced Indian locations',async()=>{
 await seed();await Task.updateOne({userId:owner},{$set:{region:'India',regionPriority:1}});
 await Task.create({userId:owner,company:'Overseas first alphabetically',domain:'overseas.example',careersUrl:'https://overseas.example/careers',region:'Overseas',regionPriority:0,priority:100,nextScanAt:new Date(0)});
 const postings=[['India role',{address:{addressLocality:'Bengaluru',addressCountry:'IN'}}],['US role',{address:{addressLocality:'Seattle',addressCountry:'US'}}],['Unknown remote role',null]].map(([suffix,jobLocation],index)=>({'@type':'JobPosting',title:'Software Engineer '+suffix,description:'New graduate, 0-1 years experience',url:'https://fixture.example/jobs/'+index,jobLocation:jobLocation?[jobLocation]:undefined}));
 const fetchPage=async url=>url.endsWith('robots.txt')?{status:200,text:'User-agent: *\nAllow: /',contentType:'text/plain'}:{status:200,contentType:'text/html',text:'<script type="application/ld+json">'+JSON.stringify(postings)+'</script>'};
 const report=await service.runCareerWatchOnce({userId:owner,dryRun:false,fetchPage});assert.equal(report.companies[0].company,'Fixture');assert.equal(report.newJobs,1);
 assert.equal(await Job.countDocuments(),3);assert.equal((await Job.findOne({locationRegion:'India'})).location,'Bengaluru, IN');
 const response=await request('/jobs');assert.equal(response.data.total,1);assert.equal(response.data.jobs[0].locationRegion,'India');
 assert.equal(service.locationRegion('Remote worldwide'),'unknown');assert.equal(service.locationRegion('Singapore'),'overseas');
 assert.equal(service.locationRegion('Hyderabad, India'),'India');
 const bad=await request('/config','PUT',{enabled:true,indiaFocus:'false'});assert.equal(bad.status,400);
 const good=await request('/config','PUT',{enabled:true,indiaFocus:false});assert.equal(good.status,200);assert.equal(good.data.config.indiaFocus,true);assert.equal((await request('/jobs?locationRegion=overseas')).data.total,1);
});


test('careers subdomains use known employer root domains and idempotent refresh repairs metadata without resetting progress',async()=>{
 const company=await Company.create({name:'Root Employer',domain:'employer.example',careersUrl:'https://careers.employer.example/jobs',isIndia:true});
 const first=await service.enqueueWatchCompanies(owner,{companyIds:[company._id]});assert.equal(first.queued,1);
 let task=await Task.findOne({userId:owner});assert.equal(task.domain,'careers.employer.example');assert.equal(task.employerDomain,'employer.example');
 await Task.updateOne({_id:task._id},{$set:{state:'complete',employerDomain:'careers.employer.example',lastContactScanAt:new Date(),nextScanAt:new Date('2032-01-01T00:00:00Z')}});
 const second=await service.enqueueWatchCompanies(owner,{companyIds:[company._id]});assert.equal(second.queued,0);assert.equal(second.updated,1);
 task=await Task.findById(task._id);assert.equal(task.employerDomain,'employer.example');assert.equal(task.lastContactScanAt,undefined);assert.equal(task.state,'complete');assert.equal(task.nextScanAt.toISOString(),'2032-01-01T00:00:00.000Z');
 const third=await service.enqueueWatchCompanies(owner,{companyIds:[company._id]});assert.equal(third.queued,0);assert.equal(third.updated,0);
});

test('Greenhouse URL changes adopt the legacy row and retain its history across scans',async()=>{
 const task=await seed();
 await Task.updateOne({_id:task._id},{$set:{careersUrl:'https://boards.greenhouse.io/fixture'}});
 const old=await Job.create({userId:owner,url:'https://boards.greenhouse.io/fixture/jobs/42',firstSeenAt:new Date('2020-01-01')});
 await Notification.create({userId:owner,jobId:old._id,title:'Earlier notification'});
 let url='https://job-boards.greenhouse.io/fixture/jobs/42?source=career';
 const fetchPage=async address=>({status:200,text:address.endsWith('/robots.txt')?'User-agent: *\nAllow: /':address.includes('/v1/boards/')?
   JSON.stringify({jobs:[{title:'Software Engineer',content:'0-1 years experience',absolute_url:url,location:{name:'India'}}]}):''});
 for (const suffix of ['','&updated=1']) {
  url+=suffix;
  await Task.updateOne({_id:task._id},{$set:{nextScanAt:new Date(0)}});
  await service.runCareerWatchOnce({userId:owner,dryRun:false,fetchPage});
  const row=await Job.findById(old._id);
  assert.equal(row.url,url);
  assert.equal(row.requisitionKey,'greenhouse:fixture:42');
  assert.equal(row.firstSeenAt.toISOString(),'2020-01-01T00:00:00.000Z');
 }
 assert.equal(await Job.countDocuments(),1);
 assert.equal(await Notification.countDocuments(),1);
});
test('explicit source deadline can expire and reopen without changing job identity',async()=>{
 const task=await seed();
 let validThrough='2000-01-01T00:00:00Z';
 const fetchPage=async url=>({status:200,text:url.endsWith('/robots.txt')?'User-agent: *\nAllow: /':
  '<script type="application/ld+json">'+JSON.stringify({'@type':'JobPosting',title:'Backend Engineer',description:'New graduate role',
    url:'https://fixture.example/jobs/deadline',jobLocation:'India',validThrough})+'</script>'});
 await service.runCareerWatchOnce({userId:owner,dryRun:false,fetchPage});
 const first=await Job.findOne({userId:owner});
 assert.equal((await request('/jobs')).data.total,0);
 assert.equal(first.validThrough.toISOString(),'2000-01-01T00:00:00.000Z');
 assert.equal(await Notification.countDocuments(),0);
 validThrough='2099-01-01T00:00:00Z';
 await Task.updateOne({_id:task._id},{$set:{nextScanAt:new Date(0)}});
 await service.runCareerWatchOnce({userId:owner,dryRun:false,fetchPage});
 const reopened=(await request('/jobs')).data.jobs[0];
 assert.equal(reopened._id,String(first._id));
 assert.equal(reopened.postingStatus,'published_deadline_active');
 assert.equal(await Notification.countDocuments(),1);
});

test('Lever structured pay remains a sourced range and preserves currency and period',()=>{
 const url='https://jobs.eu.lever.co/fixture/12345678-1234-1234-1234-123456789abc';
 const [job]=service.parseJobs({text:JSON.stringify([{hostedUrl:url,text:'Software Engineer',salaryRange:{currency:'EUR',interval:'per year',min:60000,max:70000}}])},url,'lever');
 assert.deepEqual(job.salaryEvidence,{currency:'EUR',period:'per year',amount:undefined,min:60000,max:70000,kind:'posted_salary_range',sourceUrl:url});
});

test('two complete Greenhouse misses hide the job and a returning listing restores the same record',async()=>{
 const task=await seed();
 await Task.updateOne({_id:task._id},{$set:{careersUrl:'https://boards.greenhouse.io/fixture'}});
 let now=new Date(), payload={jobs:[],meta:{total:0}}, failed=false;
 const fetchPage=async address=>{
  if(address.endsWith('/robots.txt'))return {status:200,text:'User-agent: *\nAllow: /'};
  if(address.includes('/v1/boards/'))return {status:failed?503:200,text:JSON.stringify(payload)};
  return {status:200,text:''};
 };
 async function scan(){
  await service.runCareerWatchOnce({userId:owner,dryRun:false,fetchPage,clock:()=>now});
  now=new Date(+now+service.INTERVAL_MS);
 }
 const jobs=[{id:42,title:'Software Engineer',content:'0-1 years experience',
  absolute_url:'https://boards.greenhouse.io/fixture/jobs/42',location:{name:'India'}}];
 payload={jobs,meta:{total:1}};
 await scan();
 const saved=await Job.findOne({userId:owner});
 assert.equal((await request('/jobs')).data.total,1);
 payload={jobs:[],meta:{total:0}};
 await scan();
 assert.equal((await request('/jobs')).data.total,1);
 failed=true;
 await scan();
 failed=false;
 payload.meta.total=1;
 await scan();
 assert.equal((await request('/jobs')).data.total,1);
 payload.meta.total=0;
 await scan();
 assert.equal((await request('/jobs')).data.total,0);
 assert.equal((await request('/notifications')).data.unread,0);
 assert.ok((await Job.findById(saved._id)).closedAt);
 payload={jobs,meta:{total:1}};
 await scan();
 assert.equal((await request('/jobs')).data.jobs[0]._id,String(saved._id));
 assert.equal(await Notification.countDocuments({userId:owner}),1);
});

test('background contact discovery runs independently of job portal mapping under a durable lease',async()=>{
 const task=await seed();
 await Task.updateOne({_id:task._id},{$set:{employerDomain:'fixture.example',portalStatus:'needs_portal_mapping'}});
 const config={userId:owner,autoImportContacts:true};
 let calls=0;
 const discover=async options=>{
  calls++;assert.equal(options.allowPublicUnverified,true);assert.equal(options.saveToContacts,true);
  assert.equal(options.maxRequests,3);
  assert.deepEqual(options.domains,['fixture.example']);return {companies:[{status:'complete'}]};
 };
 const budgetFor=async()=>({remaining:3});
 await Promise.all([service.scanDueContacts(config,{discover,budgetFor}),service.scanDueContacts(config,{discover,budgetFor})]);
 assert.equal(calls,1);assert.ok((await Task.findById(task._id)).lastContactScanAt);
 assert.ok((await Task.findById(task._id)).lastContactAttemptAt);
 assert.deepEqual(await service.scanDueContacts(config,{discover,budgetFor:async()=>({remaining:1})}),{status:'budget_exhausted'});
});

test('contact scheduler gives unscanned India employers a first pass without starving overdue scans',async()=>{
 const now=new Date('2026-12-07T12:00:00Z');
 const create=(company,employerDomain,extra)=>Task.create({userId:owner,company,domain:employerDomain,employerDomain,
  careersUrl:`https://${employerDomain}/careers`,region:'India',...extra});
 await create('Due Today','today.example',{lastContactScanAt:new Date(+now-7*86400000),nextContactScanAt:new Date(+now-3600000)});
 const first=await create('First Pass','first.example',{nextContactScanAt:now});
 await create('Overdue','overdue.example',{nextContactScanAt:new Date(+now-2*86400000)});
 const calls=[];
 const options={clock:()=>now,budgetFor:async()=>({remaining:8}),discover:async({domains})=>{
  calls.push(domains[0]);
  return {companies:[{status:'complete'}],requestsUsed:3,peopleFound:2,
   leads:[{email:'jobs@first.example'},{email:'guess@first.example',inferenceFlag:true}]};
 }};
 await service.scanDueContacts({userId:owner},options);
 await service.scanDueContacts({userId:owner},options);
 assert.deepEqual(calls,['overdue.example','first.example']);
 assert.deepEqual((await Task.findById(first._id)).lastContactCoverage.toObject(),
  {status:'complete',requests:3,published:1,inferred:1,people:2,added:0});
});

test('2027 profile selection rejects unknown batches, senior roles and untargeted fields',()=>{
 const {postingEvidence}=require('../services/jobPostingEvidence');
 const match = (title,description)=>service.matchesJuly2027Profile({
  title,description,...postingEvidence({title,description}),...service.classifyRole(title,description)
 });
 assert.equal(match('Software Engineer','New graduate hire. 2027 batch eligible.'),true);
 assert.equal(match('Machine Learning Intern','Six month internship. Class of 2027.'),true);
 assert.equal(match('Software Engineer','New graduate hire.'),false);
 assert.equal(match('Senior Software Engineer','Class of 2027. Requires 3+ years.'),false);
 assert.equal(match('Domain Advisor Expert (AI Expertise)','Fresher. Class of 2027.'),false);
 assert.equal(match('Software Engineer','New graduate hire. 2027 batch not eligible.'),false);
 assert.equal(match('Software Engineer','New graduate hire. Graduating by June 2027.'),false);
 assert.equal(match('Software Engineer','New graduate hire. Graduating July 2027.'),true);
});

test('Amazon exact posting requires a live application link and uses explicit graduation evidence',()=>{
 const url='https://www.amazon.jobs/en/jobs/10508052/fixture';
 const text='<h1>SDE I Intern</h1><a id="apply-button" href="https://www.amazon.jobs/applicant/jobs/10508052/apply">Apply now</a>'+
  '<div id="job-detail-body">Software Development Engineer 6 months Internship. We hire in India. Location IND, KA, Bengaluru. Year of Graduation 2027.</div>';
 const [row]=service.parseJobs({text},url);
 assert.equal(row.location,'India');
 assert.equal(row.graduationFit,'fits');
 assert.equal(service.matchesJuly2027Profile({...row,...service.classifyRole(row.title,row.description)}),true);
 assert.deepEqual(service.parseJobs({text:text.replace('10508052/apply','99/apply')},url),[]);
});

test('reviewed employer boards use bounded Greenhouse lists and preserve employer application links',async()=>{
 const urls=[];
 const listing='https://boards-api.greenhouse.io/v1/boards/netskope/jobs';
 const apply='https://www.netskope.com/company/careers/open-positions/?gh_jid=7';
 const rows=[
  {id:7,title:'Software Engineer',absolute_url:apply,location:{name:'Bengaluru, India'}},
  {id:8,title:'Software Engineer',absolute_url:'https://job-boards.greenhouse.io/netskope/jobs/8',location:{name:'London'}},
  {id:9,title:'Senior Software Engineer',absolute_url:'https://job-boards.greenhouse.io/netskope/jobs/9',location:{name:'India'}}
 ];
 const report=await service.collectCompanyJobs({careersUrl:'https://www.netskope.com/Company/Careers',region:'India'},{fetchPage:async url=>{
  urls.push(url);
  if(url.endsWith('/robots.txt'))return {status:200,text:'User-agent: *\nAllow: /'};
  if(url===listing)return {status:200,text:JSON.stringify({jobs:rows,meta:{total:rows.length}})};
  assert.equal(url,listing+'/7');
  return {status:200,text:JSON.stringify({id:7,content:'New graduate software engineer. 2027 graduates, no prior work experience.'})};
 }});
 assert.deepEqual(urls,['https://boards-api.greenhouse.io/robots.txt',listing,listing+'/7']);
 assert.deepEqual(report.boardCoverage,{listed:3,india:2,details:1,remaining:0});
 assert.deepEqual(report.completeBoards[0].keys,['greenhouse:netskope:7','greenhouse:netskope:8','greenhouse:netskope:9']);
 assert.equal(report.jobs[0].applyUrl,apply);
 assert.equal(report.jobs[0].requisitionKey,'greenhouse:netskope:7');
 assert.equal(report.jobs[0].profileMatch,true);
});

test('partial Greenhouse scans persist their detail cursor and respect source Retry-After',async()=>{
 const task=await seed();
 const url='https://www.druva.com/why-druva/explore/careers';
 await Task.updateOne({_id:task._id},{$set:{careersUrl:url,region:'India'}});
 const listing='https://boards-api.greenhouse.io/v1/boards/druva/jobs';
 const apply=id=>'https://www.druva.com/why-druva/explore/careers/jobs/'+id+'/?gh_jid='+id;
 const existing=await Job.create({userId:owner,url:apply(41),appliedAt:new Date()});
 const rows=[41,42,43].map(id=>({id,title:'Software Engineer',absolute_url:apply(id),location:{name:'Pune'}}));
 const visited=[];
 let rateLimited=false;
 const fetchPage=async address=>{
  if(address.endsWith('/robots.txt'))return {status:200,text:'Allow: /'};
  if(address===listing)return {status:200,text:JSON.stringify({jobs:rows,meta:{total:rows.length}})};
  const id=Number(address.split('/').at(-1));visited.push(id);
  if(rateLimited)return {status:429,retryAfter:'43200',text:''};
  return {status:200,text:JSON.stringify({id,content:'0-1 years experience'})};
 };
 await service.runCareerWatchOnce({userId:owner,dryRun:false,maxRequests:3,fetchPage});
 let saved=await Task.findById(task._id);
 assert.equal(saved.lastScanStatus,'partial');
 assert.equal(saved.greenhouseDetailCursors.druva,41);
 assert.equal((await Job.findById(existing._id)).requisitionKey,'greenhouse:druva:41');
 assert.ok((await Job.findById(existing._id)).appliedAt);
 await Task.updateOne({_id:task._id},{$set:{nextScanAt:new Date(0)}});
 rateLimited=true;
 await service.runCareerWatchOnce({userId:owner,dryRun:false,maxRequests:12,fetchPage});
 saved=await Task.findById(task._id);
 assert.deepEqual(visited,[41,42]);
 assert.ok(+saved.nextScanAt-Date.now()>11*3600000);
 rateLimited=false;
 await Task.updateOne({_id:task._id},{$set:{nextScanAt:new Date(0)}});
 await service.runCareerWatchOnce({userId:owner,dryRun:false,maxRequests:12,fetchPage});
 assert.deepEqual(visited,[41,42,42,43,41]);
 assert.equal(await Job.countDocuments({userId:owner}),3);
 assert.equal((await Task.findById(task._id)).lastScanStatus,'ok');
});

test('Cisco India public listing reads only trusted external roles and skips resource links',async()=>{
 const url='https://careers.cisco.com/global/en/india';
 const workday='https://cisco.wd5.myworkdayjobs.com/Cisco_Careers/job/Bengaluru/Software-Engineer_R123';
 const job={siteType:'external',applyUrl:workday+'/apply?from=careers',title:'Software Engineer',multi_location:['Bengaluru, India'],descriptionTeaser:'Help build networking software.'};
 const paths=[];
 const result=await service.collectCompanyJobs({careersUrl:url,region:'India'},{fetchPage:async path=>{
  paths.push(path);
  if(path.endsWith('/robots.txt'))return {status:200,contentType:'text/plain',text:'User-agent: *\nAllow: /'};
  return {status:200,contentType:'text/html',text:'<link href="/career-theme.css"><!-- <a href="/jobs/fake">Ignore</a> -->'+
   '<script>phApp.ddo = '+JSON.stringify({eagerLoadRefineSearch:{data:{jobs:[job,{...job,siteType:'internal'},{...job,applyUrl:'https://untrusted.example/apply'}]}}})+'; phApp.experimentData={};</script>'};
 }});
 assert.equal(result.status,'ok');
 assert.deepEqual(paths,['https://careers.cisco.com/robots.txt',url]);
 assert.equal(result.jobs.length,1);
 assert.equal(result.jobs[0].url,workday);
 assert.equal(result.jobs[0].applyUrl,workday+'/apply');
 assert.equal(result.jobs[0].profileMatch,false);
});

test('Amazon migration follows only the same requisition and leaves a JS-only page open for review',async()=>{
 const legacy='https://www.amazon.jobs/en/jobs/10541345/intern';
 const migrated='https://atoz.amazon/en-us/jobs/job/10541345';
 const paths=[];
 const fetchPage=async url=>{
  paths.push(url);
  if(url.endsWith('/robots.txt'))return {status:200,contentType:'text/plain',text:'User-agent: *\nAllow: /\nDisallow: /apis/'};
  if(url===legacy)return {status:301,location:migrated+'#origurl=fixture'};
  return {status:200,contentType:'text/html',text:'<script src="/assets/app.js"></script><a href="/apis/jobs">Unexpected</a>'};
 };
 const result=await service.collectCompanyJobs({careersUrl:legacy},{fetchPage});
 assert.equal(result.status,'requires_rendered_page');
 assert.deepEqual(result.closedPostingUrls,[]);
 assert.deepEqual(paths,['https://www.amazon.jobs/robots.txt',legacy,'https://atoz.amazon/robots.txt',migrated]);
 const wrong=await service.collectCompanyJobs({careersUrl:legacy},{fetchPage:url=>url===legacy?{status:301,location:migrated.replace('10541345','999')}:fetchPage(url)});
 assert.equal(wrong.status,'restricted_or_error');
 assert.deepEqual(wrong.closedPostingUrls,[]);
});

test('reviewed portal repair is owner scoped and survives company re-enqueue',async()=>{
 const {refreshReviewedCareerSources}=require('../services/reviewedCareerSources');
 const company=await Company.create({name:'Cisco',domain:'cisco.com',careersUrl:'https://jobs.cisco.com/',isIndia:true});
 await service.enqueueWatchCompanies(owner,{companyIds:[company._id]});
 await service.enqueueWatchCompanies(other,{companyIds:[company._id]});
 const [preview]=await refreshReviewedCareerSources(owner);
 assert.equal(preview.candidates,1);
 assert.equal(preview.updated,0);
 const [applied]=await refreshReviewedCareerSources(owner,{dryRun:false});
 assert.equal(applied.updated,1);
 assert.deepEqual(await refreshReviewedCareerSources(owner,{dryRun:false}),[]);
 assert.equal((await service.enqueueWatchCompanies(owner,{companyIds:[company._id]})).updated,0);
 assert.equal((await Task.findOne({userId:owner})).careersUrl,'https://careers.cisco.com/global/en/india');
 assert.equal((await Task.findOne({userId:other})).careersUrl,'https://jobs.cisco.com/');
});

test('Google India relative job links use the official HTML base and read batch evidence from details',async()=>{
 const base='https://www.google.com/about/careers/applications/';
 const initial=base+'jobs/results/?location=India';
 const detail=base+'jobs/results/123-software-engineer-new-grad';
 const requested=[];
 const fetchPage=async url=>{
  requested.push(url);
  if(url.endsWith('/robots.txt'))return {status:200,contentType:'text/plain',text:'User-agent: *\nAllow: /'};
  if(url===initial)return {status:200,text:'<base href="'+base+'"><a href="jobs/results/999-senior-software-engineer">Senior</a><a href="jobs/results/123-software-engineer-new-grad?location=India">New grad</a>'};
  assert.equal(url,detail+'?location=India');
  return {status:200,text:'<h1>Job details</h1><main><h2>Software Engineer, New Grad</h2><span class="r0wTof ">Bengaluru, India</span>'+
   '<a href="./apply?jobId=fixture&amp;loc=IN" id="apply-action-button">Apply</a>'+
   '<h3>Minimum qualifications:</h3><ul><li>For the 2027 batch in Computer Science.</li><li>0 years of professional experience.</li></ul>'+
   '<h3>About the job</h3><p>Build developer products.</p></main>'};
 };
 const result=await service.collectCompanyJobs({careersUrl:initial,region:'India'},{fetchPage});
 assert.deepEqual(requested,['https://www.google.com/robots.txt',initial,detail+'?location=India']);
 assert.equal(result.status,'ok');
 assert.equal(result.jobs.length,1);
 assert.equal(result.jobs[0].url,detail);
 assert.equal(result.jobs[0].applyUrl,base+'apply?jobId=fixture&loc=IN');
 assert.equal(result.jobs[0].profileMatch,true);
 const {readGoogleCareerJob}=require('../services/googleCareerListings');
 const {text}=await fetchPage(detail+'?location=India');
 assert.equal(readGoogleCareerJob(text.replace('id="apply-action-button"','id="disabled"'),detail,{clean:String,publicUrl:service.publicUrl}),null);
});

test('Stripe legacy jobs URL uses the public board and verifies the reviewed July 2027 new-grad requisition',async()=>{
 const board='https://boards-api.greenhouse.io/v1/boards/stripe/jobs';
 const role={id:8130876,title:'Software Engineer, New Grad',absolute_url:'https://stripe.com/jobs/search?gh_jid=8130876',location:{name:'Bangalore'}};
 const content='A degree in computer science, obtained by summer 2027. Previous internships are welcome.';
 const otherRole={...role,id:123,title:'Software Engineer',absolute_url:'https://stripe.com/jobs/search?gh_jid=123'};
 const scan=async description=>service.collectCompanyJobs({careersUrl:'https://stripe.com/jobs',region:'India'},{maxRequests:3,fetchPage:async path=>{
  if(path.endsWith('/robots.txt'))return {status:200,contentType:'text/plain',text:'User-agent: *\nAllow: /'};
  if(path===board)return {status:200,text:JSON.stringify({jobs:[otherRole,role],meta:{total:2}})};
  assert.equal(path,board+'/'+role.id);
  return {status:200,text:JSON.stringify({...role,content:description})};
 }});
 const {jobs:[row]}=await scan(content);
 assert.equal(row.profileMatch,true);
 assert.equal(row.track,'fte');
 assert.equal(row.employmentType,'full_time');
 assert.equal(row.requisitionKey,'greenhouse:stripe:8130876');
 assert.equal(row.applyUrl,'https://stripe.com/careers/apply/software-engineer-new-grad/8130876');
 assert.equal((await scan(content.replace('summer 2027','summer 2028'))).jobs[0].profileMatch,false);
});
