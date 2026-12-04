const {test,before,after,beforeEach}=require('node:test');
const assert=require('node:assert/strict'),mongoose=require('mongoose'),express=require('express'),jwt=require('jsonwebtoken');
const {MongoMemoryServer}=require('mongodb-memory-server');
const User=require('../models/User'),Lead=require('../models/ProfessionalLead'),Suppression=require('../models/RecipientSuppression'),Contact=require('../models/Contact'),Policy=require('../models/ResearchPolicy'),Usage=require('../models/ResearchUsage');
const {fetchCompanyEmails,extractProfessionalEmails}=require('../services/publicEmailDiscovery');
const {runDiscovery,scanCompanyContacts}=require('../services/professionalDiscoveryService');
let mongo,owner,other,server,base;
before(async()=>{process.env.JWT_SECRET='professional-discovery-fixture';process.env.CONTACT_ADMISSION_ENABLED='false';mongo=await MongoMemoryServer.create();await mongoose.connect(mongo.getUri());await Promise.all([User,Lead,Suppression,Contact,Policy,Usage].map(M=>M.init()));const app=express();app.use(express.json());app.use('/discovery',require('../routes/professionalDiscovery'));server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));base='http://127.0.0.1:'+server.address().port;},{timeout:300000});
after(async()=>{if(server)await new Promise(r=>server.close(r));await mongoose.disconnect();if(mongo)await mongo.stop();});
beforeEach(async()=>{process.env.RESEARCH_STOP='false';await Promise.all([User,Lead,Suppression,Contact,Policy,Usage].map(M=>M.deleteMany({})));owner=await User.create({name:'Owner',email:'owner@example.org',passwordHash:'fixture'});other=await User.create({name:'Other',email:'other@example.org',passwordHash:'fixture'});});
const page=text=>({status:200,text,contentType:'text/html'});
test('crawler follows real careers links and sitemaps within budget; missing robots only homepage plus one linked page',async()=>{
 const calls=[];const fetchPage=async url=>{calls.push(new URL(url).pathname);if(url.endsWith('robots.txt'))throw Error('Unavailable');return url.endsWith('/')?page('<a href="/work-with-us">Careers</a><a href="https://linkedin.com/in/person">Recruiter</a>'):page('<p>jobs@employer.example</p><a href="/staff">More</a>');};
 const result=await fetchCompanyEmails('employer.example',{fetchPage,maxRequests:10});assert.deepEqual(calls,['/robots.txt','/','/work-with-us']);assert.equal(result.emails[0].email,'jobs@employer.example');assert.equal(result.limitedByRobots,true);
 const sitemapCalls=[];await fetchCompanyEmails('employer.example',{maxRequests:6,fetchPage:async url=>{const p=new URL(url).pathname;sitemapCalls.push(p);if(p==='/robots.txt')return {status:200,text:'User-agent: *',contentType:'text/plain'};if(p==='/sitemap.xml')return {status:200,text:'<urlset><loc>https://employer.example/contact-team</loc></urlset>',contentType:'application/xml'};return page('');}});assert.ok(sitemapCalls.includes('/contact-team'));assert.ok(sitemapCalls.length<=6);
});
test('named work addresses require nearby explicit role; engineer without hiring evidence and personal/unrelated mail excluded',()=>{
 const html='<p>Jane Doe - Technical Recruiter jane@employer.example</p><p>Alex Brown - Hiring Manager alex@employer.example</p><p>Sam Foo - Engineer sam@employer.example</p><p>Talent Acquisition spare@gmail.com</p>';
 const result=extractProfessionalEmails(html,'https://employer.example/careers','employer.example');assert.deepEqual(result.map(r=>[r.email,r.kind]),[['jane@employer.example','recruiter'],['alex@employer.example','hiring_manager']]);assert.equal(result[0].name,'Jane Doe');
 assert.deepEqual(extractProfessionalEmails('<p>Jane Doe Technical Recruiter jane@employer.example; Bob Smith Engineer bob@employer.example</p>','https://employer.example/careers','employer.example'),[]);
});
test('dry-run has no lead/contact writes; apply dedupes, honours owner suppression, retains unverified labels and zero credits',async()=>{
 await Suppression.create({userId:owner._id,email:'blocked@employer.example',source:'owner_block',reason:'Do not contact'});
 const discover=async()=>({requestsUsed:2,emails:[{email:'recruiting@employer.example',kind:'role_inbox',sourceUrl:'https://employer.example/careers'},{email:'blocked@employer.example',sourceUrl:'https://employer.example/careers'}]});
 const data={userId:owner._id,domains:['employer.example'],maxRequests:5,discover};
 const dry=await runDiscovery(data);assert.equal(dry.dryRun,true);assert.equal(dry.providerCreditsUsed,0);assert.equal(dry.suppressed,1);assert.equal(await Lead.countDocuments(),0);
 await runDiscovery({...data,dryRun:false});const repeated=await runDiscovery({...data,dryRun:false});assert.equal(repeated.existingLeads,1);assert.equal(await Lead.countDocuments(),1);assert.equal(await Contact.countDocuments(),0);assert.equal((await Lead.findOne()).verificationStatus,'publicly_listed_not_mailbox_verified');
 await runDiscovery({...data,userId:other._id,dryRun:false});assert.equal(await Lead.countDocuments(),3);
 await assert.rejects(runDiscovery({...data,maxRequests:500}),/budget/);
});
test('company capture stages only published recruiting evidence and imports owned, unsuppressed selections once',async()=>{
 const headers={'Content-Type':'application/json',Authorization:'Bearer '+jwt.sign({_id:String(owner._id)},process.env.JWT_SECRET)};
 const denied=await fetch(base+'/discovery/company-capture/scan',{
  method:'POST',headers,body:JSON.stringify({domain:'in.linkedin.com'})
 });
 assert.equal(denied.status,400);
 await Suppression.collection.insertOne({userId:owner._id,email:'Legacy@employer.example'});
 const sourceUrl='https://employer.example/careers';
 await assert.rejects(scanCompanyContacts({userId:owner._id,domain:'employer.example',
  sourceUrl:'https://linkedin.com/company/employer/jobs/'}),/public employer/);
 const result=await scanCompanyContacts({userId:owner._id,domain:'WWW.Employer.example',sourceUrl,scan:options=>runDiscovery({
  ...options,discover:async(_domain,{preferredUrl})=>{
   assert.equal(preferredUrl,sourceUrl);
   return {requestsUsed:2,pagesRead:1,emails:[
   {email:'jobs@employer.example',sourceUrl,kind:'role_inbox'},
   {email:'recruiter@employer.example',sourceUrl,kind:'recruiter'},
   {email:'legacy@employer.example',sourceUrl,kind:'hiring_manager'},
   {email:'engineer@employer.example',sourceUrl,kind:'engineer'},
   {email:'guess@employer.example',sourceUrl,kind:'hiring_manager',inferenceFlag:true},
   ]};
  }
 })});
 assert.deepEqual(result.leads.map(row=>row.email).sort(),['jobs@employer.example','recruiter@employer.example']);
 assert.equal(await Contact.countDocuments(),0);
 const [recruiter,inbox]=result.leads;
 assert.equal(recruiter.kind,'recruiter');
 const foreign=await Lead.create({userId:other._id,email:'foreign@employer.example',domain:'employer.example',
  company:'Employer',sourceUrl,kind:'recruiter',observedAt:new Date()});
 const guessed=await Lead.create({userId:owner._id,email:'guess@employer.example',domain:'employer.example',
  company:'Employer',sourceUrl,kind:'recruiter',observedAt:new Date(),inferenceFlag:true});
 await Suppression.collection.insertOne({userId:owner._id,email:'Jobs@employer.example'});
 const importer=require('../services/professionalSheetService').importLeads;
 const input={userId:owner._id,leadIds:[recruiter._id,inbox._id,foreign._id,guessed._id],companyCapture:true,
  allowPublicUnverified:true,domainCheck:async()=>({status:'mx_found',hosts:['mx.employer.example']}),
  probe:async()=>({status:'server_reached',mailboxVerified:false})};
 const imported=await importer(input);
 assert.equal(imported.added,1);
 assert.equal(imported.excluded,3);
 assert.equal(imported.mailboxesVerified,0);
 assert.equal((await Contact.findOne({userId:owner._id})).deliverabilityStatus,'unverified');
 assert.equal((await importer(input)).duplicates,1);
 assert.equal(await Contact.countDocuments(),1);
});
test('lead API and CSV/XLSX exports are owner scoped and suppress newly blocked addresses',async()=>{
 const record={email:'hiring@employer.example',domain:'employer.example',company:'Employer',kind:'hiring_manager',name:'=FORMULA()',title:'Hiring Manager',sourceUrl:'https://employer.example/careers',observedAt:new Date()};
 await Lead.create({...record,userId:owner._id});await Lead.create({...record,email:'foreign@employer.example',userId:other._id});
 const headers={Authorization:'Bearer '+jwt.sign({_id:String(owner._id)},process.env.JWT_SECRET)};
 assert.equal((await fetch(base+'/discovery/leads')).status,401);
 const rows=await (await fetch(base+'/discovery/leads?kind=hiring_manager',{headers})).json();assert.equal(rows.leads.length,1);
 const csv=await(await fetch(base+'/discovery/export?format=csv',{headers})).text();assert.ok(csv.includes("'=FORMULA()"));assert.ok(!csv.includes('foreign@'));
 const xlsx=await fetch(base+'/discovery/export?format=xlsx',{headers});assert.equal(xlsx.status,200);assert.match(xlsx.headers.get('content-type'),/spreadsheetml/);
 await Suppression.create({userId:owner._id,email:record.email,source:'owner_block',reason:'Blocked later'});assert.equal((await(await fetch(base+'/discovery/leads',{headers})).json()).leads.length,0);
});

test('LinkedIn, personal webmail and data broker domains are never fetched',async()=>{
 for(const domain of ['linkedin.com','careers.linkedin.com','gmail.com','icloud.com','rediffmail.com','live.com','apollo.io','sub.hunter.io']){let calls=0;const result=await fetchCompanyEmails(domain,{fetchPage:async()=>{calls++;return page('');}});assert.equal(calls,0);assert.equal(result.requestsUsed,0);}
});

test('same-company www redirects count every request and recheck robots; outside hosts and blocked destinations stop',async()=>{
 const calls=[];const response=await fetchCompanyEmails('employer.example',{maxRequests:8,fetchPage:async url=>{
  const u=new URL(url);calls.push(url);
  if(u.pathname==='/robots.txt')return {status:200,text:'User-agent: *',contentType:'text/plain'};
  if(u.hostname==='employer.example')return {status:301,location:'https://www.employer.example/',text:'',contentType:'text/html'};
  return page('<p>careers@employer.example</p>');
 }});
 assert.equal(response.requestsUsed,calls.length);assert.ok(calls.includes('https://www.employer.example/robots.txt'));assert.ok(response.emails[0].sourceUrl.startsWith('https://www.employer.example/'));
 let externalCalls=0;const denied=await fetchCompanyEmails('employer.example',{maxRequests:5,fetchPage:async url=>{externalCalls++;return url.endsWith('robots.txt')?{status:200,text:'User-agent: *',contentType:'text/plain'}:{status:302,location:'https://linkedin.com/in/person',contentType:'text/html',text:''};}});assert.equal(denied.emails.length,0);assert.equal(externalCalls,2);
 const blocked=[];await fetchCompanyEmails('employer.example',{maxRequests:8,fetchPage:async url=>{blocked.push(url);if(url==='https://employer.example/robots.txt')return {status:200,text:'User-agent: *',contentType:'text/plain'};if(url==='https://employer.example/')return {status:302,location:'https://www.employer.example/private',text:'',contentType:'text/html'};if(url==='https://www.employer.example/robots.txt')return {status:200,text:'Disallow: /private',contentType:'text/plain'};throw Error('Forbidden destination was fetched');}});assert.ok(!blocked.includes('https://www.employer.example/private'));
});


test('company blocks suppress new professional discovery and existing lead exports',async()=>{
 await User.updateOne({_id:owner._id},{$set:{blockedCompanies:['Blocked Employer']}});
 await Lead.create({userId:owner._id,email:'careers@blocked.example',domain:'blocked.example',company:'Blocked Employer',kind:'role_inbox',sourceUrl:'https://blocked.example/careers',observedAt:new Date()});
 let calls=0;const result=await runDiscovery({userId:owner._id,domains:['blocked.example'],maxRequests:5,companyContext:{company:'Blocked Employer',region:'India'},discover:async()=>{calls++;return {requestsUsed:1,emails:[]};}});
 assert.equal(calls,0);assert.equal(result.companies[0].status,'company_blocked');
 const headers={Authorization:'Bearer '+jwt.sign({_id:String(owner._id)},process.env.JWT_SECRET)};
 const response=await(await fetch(base+'/discovery/leads',{headers})).json();assert.equal(response.leads.length,0);
});

test('manual people preview is side-effect-free and saved identities join a later employer scan', async () => {
  const Task = require('../models/CareerWatchTask'), Person = require('../models/ProfessionalResearchPerson');
  await Task.create({ userId: owner._id, company: 'Fixture Employer', employerDomain: 'employer.example',
    domain: 'employer.example', careersUrl: 'https://employer.example/careers', region: 'India' });
  const csv = 'name,title,company,source_url\nPriya Singh,University Recruiter,Fixture Employer,https://www.linkedin.com/in/priya-fixture/?trk=private';
  const headers = { Authorization: 'Bearer ' + jwt.sign({ _id: String(owner._id) }, process.env.JWT_SECRET), 'Content-Type': 'application/json' };
  const importCsv = async dryRun => (await fetch(base + '/discovery/people/import', { method: 'POST', headers, body: JSON.stringify({ csv, dryRun }) })).json();
  assert.equal((await importCsv(true)).accepted[0].sourceUrl, 'https://www.linkedin.com/in/priya-fixture/');
  assert.equal(await Person.countDocuments({ userId: owner._id }), 0);
  await importCsv(false);
  await importCsv(false);
  assert.equal(await Person.countDocuments({ userId: owner._id }), 1);
  const sourceUrl = 'https://employer.example/careers';
  const discover = async () => ({ requestsUsed: 2, emails: [
    { email: 'anika.rao@employer.example', name: 'Anika Rao', kind: 'recruiter', sourceUrl },
    { email: 'jose.kumar@employer.example', name: 'Jose Kumar', kind: 'recruiter', sourceUrl }
  ] });
  await runDiscovery({ userId: owner._id, domains: ['employer.example'], dryRun: false, maxRequests: 5, discover });
  const candidate = await Lead.findOne({ userId: owner._id, email: 'priya.singh@employer.example' }).lean();
  assert.equal(candidate.inferenceFlag, true);
  assert.ok(candidate.provenance.some(item => item.url.includes('linkedin.com/in/priya-fixture')));
  assert.equal(await Contact.countDocuments({ userId: owner._id }), 0);
});

test('Antigravity handoff lists owned India targets and stages only evidence-backed nonduplicate candidates', async () => {
  const Task = require('../models/CareerWatchTask');
  const mapped = {company:'Fixture Employer', employerDomain:'employer.example', domain:'employer.example', careersUrl:'https://employer.example/careers', region:'India'};
  await Task.create([
    {...mapped,userId:owner._id},
    {...mapped,userId:other._id,company:'Other owner only'},
    {userId:owner._id,company:'Unmapped Company',region:'India',portalStatus:'needs_portal_mapping',
      domain:'placeholder.invalid',careersUrl:'https://placeholder.invalid/'}
  ]);
  const headers = {Authorization:'Bearer '+jwt.sign({_id:String(owner._id)},process.env.JWT_SECRET),'Content-Type':'application/json'};
  const targets = await (await fetch(base+'/discovery/people/targets',{headers})).text();
  assert.match(targets, /"Fixture Employer","employer.example","https:\/\/employer.example\/careers","ready"/);
  assert.match(targets, /"Unmapped Company","","","needs_domain"/);
  assert.ok(!targets.includes('Other owner only'));
  const sourceUrl = mapped.careersUrl;
  await Lead.create(['Asha Patel','Bela Shah'].map(name=>({userId:owner._id,email:name.toLowerCase().replace(' ','.')+'@employer.example',
    domain:mapped.employerDomain,company:mapped.company,name,kind:'recruiter',sourceUrl,observedAt:new Date()})));
  await Suppression.create({userId:owner._id,email:'Blocked.Person@employer.example',source:'owner_block',reason:'Fixture legacy suppression'});
  const csv = [
    'employer_domain,name_if_published,exact_title,role_source_url',
    'employer.example,Priya Singh,Campus Recruiter,https://employer.example/team',
    'employer.example,Blocked Person,Hiring Manager,https://employer.example/team',
    'impostor.example,Unknown Person,Hiring Manager,https://employer.example/team'
  ].join('\n');
  const importCsv = async dryRun => (await fetch(base+'/discovery/people/import',{method:'POST',headers,body:JSON.stringify({csv,dryRun})})).json();
  const preview = await importCsv(true);
  assert.equal(preview.guessPreviewCount,1);
  assert.equal(preview.excluded.length,1);
  assert.equal(await Lead.countDocuments({inferenceFlag:true}),0);
  const concurrent = await Promise.all(Array.from({length:5},()=>importCsv(false)));
  assert.ok(concurrent.every(result=>result.accepted?.length===2));
  assert.equal(concurrent.reduce((sum,result)=>sum+result.guessesSaved,0),1);
  assert.equal((await importCsv(false)).guessesSaved,0);
  const candidate=await Lead.findOne({inferenceFlag:true}).lean();
  assert.equal(candidate.email,'priya.singh@employer.example');
  assert.equal(candidate.verificationStatus,'inferred_unverified');
  assert.equal(candidate.patternEvidence.length,2);
  assert.equal(await Contact.countDocuments({}),0);
});

test('recurring scan stages a pattern once two same-employer personally checked examples are available', async () => {
  const { importPeople } = require('../services/professionalPeopleService');
  const Task=require('../models/CareerWatchTask');
  const domain='checked.example',company='Checked Fixture',sourceUrl='https://checked.example/careers';
  await Task.create({userId:owner._id,company,employerDomain:domain,domain,careersUrl:sourceUrl,region:'India'});
  const csv=`name,title,company,source_url\nPriya Singh,Technical Recruiter,${company},${sourceUrl}`;
  assert.equal((await importPeople({userId:owner._id,csv,dryRun:false})).guessesSaved,0);
  for(const [index,name] of ['Asha Patel','Bela Shah'].entries()) {
    await Contact.create({userId:index ? other._id : owner._id,company,hrName:name,
      email:name.toLowerCase().replace(' ','.')+'@'+domain,ownerVerifiedAt:new Date()});
  }
  const scan={userId:owner._id,domains:[domain],dryRun:false,maxRequests:3,
    companyContext:{company,region:'India'},discover:async()=>({pagesRead:1,requestsUsed:1,emails:[]})};
  assert.equal((await runDiscovery(scan)).newLeads,0);
  await Contact.create({userId:owner._id,company,hrName:'Chetan Rao',
    email:'chetan.rao@'+domain,ownerVerifiedAt:new Date()});
  assert.equal((await runDiscovery(scan)).newLeads,1);
  assert.equal((await runDiscovery(scan)).newLeads,0);
  const candidate=await Lead.findOne({userId:owner._id,domain,inferenceFlag:true}).lean();
  assert.equal(candidate.email,'priya.singh@'+domain);
  assert.ok(candidate.patternEvidence.every(example=>example.contactId&&!example.url));
  assert.equal(await Contact.countDocuments({userId:owner._id}),2);
});

test('tracker download uses the supplied headers and filters addresses with conflicting duplicates', async () => {
  const email = 'duplicate@employer.example';
  await Contact.create([
    { userId: owner._id, company: 'Fixture Employer', email, status: 'sent' },
    { userId: owner._id, company: 'Fixture Employer', email: email.toUpperCase(), deliverabilityStatus: 'invalid' },
    { userId: other._id, company: 'Private Employer', email: 'private@other.example' }
  ]);
  const response = await fetch(base + '/discovery/outreach-tracker', { headers: { Authorization: 'Bearer ' + jwt.sign({ _id: String(owner._id) }, process.env.JWT_SECRET) } });
  assert.equal(response.status, 200);
  const book = new (require('exceljs').Workbook)();
  await book.xlsx.load(Buffer.from(await response.arrayBuffer()));
  const sheet = book.getWorksheet('Outreach_Tracker');
  assert.equal(sheet.getCell('H1').value, 'Email');
  assert.equal(sheet.getCell('Q1').value, 'Opt-out / suppress');
  assert.equal(sheet.actualRowCount, 2);
  assert.equal(sheet.getCell('H2').value, '');
  assert.equal(sheet.getCell('Q2').value, 'Yes');
  assert.ok(book.getWorksheet('Pipeline'));
});
