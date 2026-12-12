const {googleCareerPage,googleJobId,readGoogleCareerJob}=require('./googleCareerListings');
const {readCiscoCareerListings}=require('./ciscoCareerListings');
const {reviewedContactSource}=require('./reviewedCareerSources');
const { postingEvidence } = require('./jobPostingEvidence');
const crypto=require('node:crypto');
const { Types }=require('mongoose');
const {enqueueAutomaticMatches}=require('./applicationQueue');
const Task=require('../models/CareerWatchTask'),Config=require('../models/CareerWatchConfig'),Job=require('../models/CareerWatchJob'),Notification=require('../models/CareerWatchNotification');
const {fetchPublicPage,robotsAllows}=require('./safePublicFetch');
const INTERVAL_MS=5*3600000;
function clean(value){return String(value||'').replace(/<[^>]*>/g,' ').replace(/&nbsp;|&#160;/g,' ').replace(/&amp;/g,'&').replace(/\s+/g,' ').trim();}
function publicUrl(value,base){try{const u=new URL(value,base);if(u.protocol!=='https:'||u.username||u.password||(u.port&&u.port!=='443')||/(^|\.)linkedin\.com$/i.test(u.hostname))return null;u.hash='';return u.href;}catch{return null;}}
function classifyRole(title='',description='',employmentType){
 const t=clean(title).toLowerCase(),text=clean(title+' '+description).toLowerCase();
 if(!/software|developer|\b(?:sde|swe)\b|backend|front.?end|full.?stack|machine learning|\bai\b|\bml\b|data scientist|data engineer|quant|product manager|\bapm\b|applied scientist/.test(t))return {eligibility:'excluded',eligibilityReason:'Not a target software/AI/ML role',track:'other'};
 if(/\b(senior|sr\.?|staff|principal|director|manager|architect|lead)\b/.test(t))return {eligibility:'excluded',eligibilityReason:'Senior role',track:'fte'};
 const ranges=[...text.matchAll(/\b(\d+(?:\.\d+)?)\s*(?:-|\u2013|\u2014|to)\s*(\d+(?:\.\d+)?)\s*years?\b/g)],range=ranges[0];
 const minima=[...text.matchAll(/(?:at least|minimum(?: of)?|min\.?|requires?)\s*(\d+(?:\.\d+)?)\s*(?:\+\s*)?years?\b|\b(\d+(?:\.\d+)?)\s*\+\s*years?\b/g)],minimum=minima[0];
 const bareMatches=[...text.matchAll(/\b(\d+(?:\.\d+)?)\s*years?\s+(?:of\s+)?(?:(?:relevant|professional|work)\s+)*experience/g)].filter(match=>{
  // Range upper bounds and explicit upper limits are not required minima.
  if(ranges.some(r=>match.index>=r.index&&match.index<r.index+r[0].length))return false;
  return !/(?:less than|under|up to|at most)\s*$/.test(text.slice(Math.max(0,match.index-20),match.index));
 }),bare=bareMatches[0];
 const evidence=[...ranges.map(m=>({years:Number(m[1]),text:m[0]})),...minima.map(m=>({years:Number(m[1]||m[2]),text:m[0]})),...bareMatches.map(m=>({years:Number(m[1]),text:m[0]}))].filter(m=>m.years<=60).sort((a,b)=>b.years-a.years);
 if(evidence.length&&evidence[0].years>=1)return {eligibility:'excluded',eligibilityReason:'Requires at least one year of experience',track:'fte',experienceEvidence:evidence[0].text};
 const intern=/\bintern(?:ship)?\b/.test(t)||employmentType==='internship'||(employmentType!=='full_time'&&/\bintern(?:ship)?\b/.test(text));
 if(intern){
  const six=/(?:\b6|\bsix)\s*[- ]?\s*months?\b/.test(text);
  const conversion=/\b(?:conversion|convert(?:ed)?|ppo|pre.?placement offer)\b/.test(text)&&(/full.?time|\bfte\b|\bppo\b|pre.?placement offer/.test(text))||/\bintern(?:ship)?\b.{0,80}\+.{0,25}(?:\bfte\b|full.?time)/.test(text);
  const negatedConversion=/\b(?:no|not|without|never|cannot|can't|won't)\b[^.;]{0,55}\b(?:ppo|conversion|convert(?:ed)?|pre.?placement offer|full.?time|fte)\b|\b(?:ppo|conversion|pre.?placement offer)\b[^.;]{0,25}\b(?:unavailable|not offered|not available|not guaranteed)\b/.test(text);
  const eligible=six&&conversion&&!negatedConversion;
  return {eligibility:eligible?'eligible':'needs_review',eligibilityReason:eligible?'Explicit six-month internship with FTE/PPO conversion':negatedConversion?'FTE/PPO conversion is negated or not confirmed':'Internship duration or FTE conversion not explicit',track:'internship_fte',experienceEvidence:(range||minimum||bare)?.[0]||''};
 }
 if(/\bpart.?time\b|\bcontract(?:or)? role\b|\btemporary (?:position|role)\b/.test(text))return {eligibility:'needs_review',eligibilityReason:'Full-time employment not confirmed',track:'fte'};
 const fresher=/\bfresher|\bnew.?grad|\bgraduate (?:software|engineer|program|role)|\bno (?:prior )?(?:work )?experience|\b0\s*years?\b/.test(text);
 if(fresher||(range&&Number(range[1])===0&&Number(range[2])<=1)||/less than (?:one|1) year|under (?:one|1) year|0\s*[-\u2013\u2014]\s*11\s*months?/.test(text))return {eligibility:'eligible',eligibilityReason:'Explicit fresher or under-one-year eligibility',track:'fte',experienceEvidence:(range||minimum||bare)?.[0]||'Explicit fresher language'};
 return {eligibility:'needs_review',eligibilityReason:'Entry experience requirement not sufficiently explicit',track:'fte',experienceEvidence:(range||minimum||bare)?.[0]||''};
}
const INDIA_LOCATION = /\bindia\b|\b(?:bengaluru|bangalore|hyderabad|pune|mumbai|chennai|noida|gurugram|gurgaon|delhi|kolkata|ahmedabad|kochi|coimbatore|indore|jaipur|chandigarh|trivandrum|thiruvananthapuram|mysore)\b|^IN$/i;
// B.Tech CS/AI, July 2027. Only explicit batch evidence qualifies.
function matchesJuly2027Profile(job) {
 if (job.graduationFit!=='fits'||!job.evidence?.graduation||job.eligibility==='excluded') return false;
 const title=job.title||'';
 if (/\b(?:senior|sr|staff|principal|director|manager|architect|lead|expert|head|chief|II|III|IV)\b|\b(?:swe|sde)[ -]?[234]\b/i.test(title)) return false;
 if (!/\b(?:software|sde|swe|developer|backend|front.?end|full.?stack|machine learning|ai|ml|data scien(?:tist|ce)|data engineer|quant(?:itative)?)\b/i.test(title)) return false;
 if (job.employmentType==='internship'||/\bintern(?:ship)?\b/i.test(title)) {
  const wording=title+'. '+(job.description||'');
  return /\b(?:6|six)[ -]+months?\)?\s+(?:(?:paid|full[ -]time|software engineering)\s+)*internship\b|\b(?:internship|duration|commitment)\b[^.!?;]{0,36}\b(?:6|six)[ -]+months?\b|\b24\s*[–-]\s*26\s+(?:consecutive\s+)?weeks\b/i.test(wording);
 }
 return job.employmentType!=='other' && (job.eligibility==='eligible' ||
  /\b(?:entry[ -]level|new[ -]grad|graduate engineer|fresher|2027 batch|graduate trainee|(?:sde|swe)[ -]?(?:i|1))\b/i.test(title+' '+(job.description||'')));
}
function locationRegion(location){
 const text=String(location||'').trim();
 if(INDIA_LOCATION.test(text))return 'India';
 if(/\b(?:united states|united kingdom|usa|uk|canada|germany|singapore|japan|australia|france|amsterdam|london|san francisco|new york|seattle|toronto|berlin|munich|tokyo|sydney|dublin|zurich|dubai|emea)\b/i.test(text))return 'overseas';
 return 'unknown';
}
function jobLocation(value,depth=0){
 if(depth>8||!value)return '';if(typeof value==='string')return value;if(Array.isArray(value))return value.map(v=>jobLocation(v,depth+1)).filter(Boolean).join('; ');
 if(value.address)return jobLocation(value.address,depth+1);
 return [value.addressLocality,value.addressRegion,typeof value.addressCountry==='object'?value.addressCountry.name:value.addressCountry].filter(Boolean).join(', ');
}
function links(html,base){
 const markup=String(html).replace(/<(?:script|style)\b[^>]*>[\s\S]*?<\/(?:script|style)>|<!--[\s\S]*?-->/gi,'');
 const declaredBase=markup.match(/<base\b[^>]*\shref\s*=\s*["']([^"']+)["']/i)?.[1];
 const candidate=declaredBase&&publicUrl(declaredBase,base);
 const resolutionBase=candidate&&new URL(candidate).origin===new URL(base).origin?candidate:base;
 return [...markup.matchAll(/<(?:a|iframe)\b[^>]*?\s(?:href|src)\s*=\s*["']([^"']+)["']/gi)]
  .map(m=>publicUrl(m[1].replace(/&amp;/g,'&'),resolutionBase)).filter(link=>link&&!/\.(?:css|scss|js|mjs|json|svg|pdf|png|webp)$/i.test(new URL(link).pathname));
}
// These employer pages use the matching Greenhouse board themselves. Start at
// the provider for these reviewed URLs, including when employer HTML is too large.
const REVIEWED_GREENHOUSE_PORTALS = new Map([
 ['druva.com/why-druva/explore/careers', 'druva'],
 ['druva.com/why-druva/explore/careers/jobs', 'druva'],
 ['netskope.com/company/careers', 'netskope'],
 ['netskope.com/company/careers/open-positions', 'netskope'],
 ['stripe.com/jobs', 'stripe'],
 ['stripe.com/careers', 'stripe']
]);
function greenhouseBoard(token) {
 return {type:'greenhouse',url:'https://boards-api.greenhouse.io/v1/boards/'+token+'/jobs'};
}
function reviewedGreenhousePortal(address) {
 const url = new URL(address);
 if (url.search) return null;
 const key = url.hostname.replace(/^www\./,'') + url.pathname.toLowerCase().replace(/\/$/,'');
 const token = REVIEWED_GREENHOUSE_PORTALS.get(key);
 return token ? greenhouseBoard(token) : null;
}
function atsEndpoint(url,{includeGreenhouseContent=true}={}){
 const u=new URL(url),parts=u.pathname.split('/').filter(Boolean),token=parts[0];if(!token||!/^[-a-z0-9_]+$/i.test(token))return null;
 if(['boards.greenhouse.io','job-boards.greenhouse.io'].includes(u.hostname)){
  const board=greenhouseBoard(token);
  if (includeGreenhouseContent) board.url+='?content=true';
  return board;
 }
 if(['jobs.lever.co','jobs.eu.lever.co'].includes(u.hostname))return {type:'lever',url:'https://'+(u.hostname==='jobs.eu.lever.co'?'api.eu.lever.co':'api.lever.co')+'/v0/postings/'+token+'?mode=json'};
 if(u.hostname==='jobs.ashbyhq.com')return {type:'ashby',url:'https://api.ashbyhq.com/posting-api/job-board/'+token};
 return null;
}
function amazonPostingId(value) {
 const address=publicUrl(value);
 if(!address)return null;
 const page=new URL(address);
 return ['amazon.jobs','www.amazon.jobs'].includes(page.hostname) ?
  page.pathname.match(/^\/[a-z-]+\/jobs\/(\d+)(?:\/[^/]+)?\/?$/i)?.[1] :
  page.hostname==='atoz.amazon' ? page.pathname.match(/^\/[a-z-]+\/jobs\/job\/(\d+)\/?$/i)?.[1] : null;
}
function parseAmazonPosting(html,url) {
 const id=amazonPostingId(url);
 if(!id)return null;
 const markup=String(html);
 const jobBody=markup.split(/<div[^>]*\bid=["']job-detail-body["'][^>]*>/i)[1];
 const title=clean(markup.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1]);
 const applyTag=markup.match(/<a\b[^>]*\bid=["']apply-button["'][^>]*>/i)?.[0];
 const applyUrl=publicUrl(applyTag?.match(/\bhref=["']([^"']+)["']/i)?.[1],url);
 if(!jobBody||!title||!applyUrl||!new RegExp('^https://(?:www[.])?amazon[.]jobs/applicant/jobs/'+id+'/apply/?$').test(applyUrl))return null;
 const description=clean(jobBody.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,' '));
 const india=/\bIND\s*,\s*(?:[A-Z]{2}\s*,|New Delhi)|\bwe hire for in India\b/.test(description);
 return {url,applyUrl,title,description,location:india?'India':'',sourceType:'official_amazon'};
}
function requisitionFromUrl(value) {
 const publicAddress = publicUrl(value);
 if (!publicAddress) return null;
 const url = new URL(publicAddress);
 const amazonId=amazonPostingId(value);
 if(amazonId)return {key:'amazon:'+amazonId,id:amazonId};
 const host = url.hostname;
 const greenhouse = ['boards.greenhouse.io', 'job-boards.greenhouse.io'].includes(host);
 const lever = ['jobs.lever.co','jobs.eu.lever.co'].includes(host);
 const match = greenhouse ? url.pathname.match(/^\/([a-z0-9_-]+)\/jobs\/(\d+)\/?$/i)
   : lever ? url.pathname.match(/^\/([a-z0-9_-]+)\/([a-f0-9-]{36})(?:\/apply)?\/?$/i) : null;
 if (!match) return null;
 return { key: [greenhouse ? 'greenhouse' : host, match[1].toLowerCase(), match[2].toLowerCase()].join(':'), id: match[2] };
}
async function saveCareerJob(userId, values, now) {
 const { url } = values;
 const requisition = values.requisitionKey
  ? {key:values.requisitionKey,id:values.requisitionKey.split(':').at(-1)}
  : requisitionFromUrl(url);
 let filter = {userId,url};
 if (requisition) {
  const existing = await Job.findOne({userId,requisitionKey:requisition.key}).select('_id').lean();
  // Adopt an older URL-only row if the stable identity can be recovered from its URL.
  const legacy = existing ? [] : await Job.find({
   userId, requisitionKey:{$exists:false}, url:{$regex:'/'+requisition.id+'(?:/|[?#]|$)',$options:'i'}
  }).sort({firstSeenAt:1,_id:1}).select('url').lean();
  const exactUrl = existing ? null : await Job.findOne({userId,url,requisitionKey:{$exists:false}}).select('_id').lean();
  const match = existing || exactUrl || legacy.find(row=>requisitionFromUrl(row.url)?.key===requisition.key);
  filter = match ? {userId,_id:match._id} : {userId,requisitionKey:requisition.key};
  values.requisitionKey = requisition.key;
 }
 if (requisition && filter._id && await Job.exists({userId,url,_id:{$ne:filter._id}})) {
  values.applyUrl ||= url;
  delete values.url;
 }
 const update = {$set:values,$setOnInsert:{firstSeenAt:now}};
 try {
  return await Job.findOneAndUpdate(filter,update,{upsert:!filter._id,returnDocument:'after'});
 } catch(error) {
  if (!requisition || error.code!==11000) throw error;
  const winner = await Job.findOneAndUpdate({userId,requisitionKey:requisition.key},update,{returnDocument:'after'});
  if (!winner) throw error;
  return winner;
 }
}
function postingExpiry(value) {
 const isoDate = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/i.test(value) ? new Date(value) : null;
 return Number.isFinite(isoDate?.getTime()) ? isoDate : undefined;
}
function parseJobs(response,url,type){
 const out=[];
 const amazon=!type&&parseAmazonPosting(response.text,url);
 if(amazon)return [{...amazon,...postingEvidence(amazon)}];
 if(type){let data;try{data=JSON.parse(response.text);}catch{return out;}
  for(const row of (Array.isArray(data)?data:data.jobs||[])){
   const jobUrl=publicUrl(row.absolute_url||row.hostedUrl||row.jobUrl||row.url,url);if(!jobUrl)continue;
   out.push({url:jobUrl,title:clean(row.title||row.text),description:clean(row.content||row.descriptionPlain||row.descriptionHtml||row.description||'')+' '+clean(row.employmentType||row.categories?.commitment||'').replaceAll('_',' '),location:clean(row.location?.name||row.categories?.location||row.location||''),sourceType:type,team:[].concat(row.department||row.departments||[]).map(entry=>clean(typeof entry==='string'?entry:entry?.name)).filter(Boolean).slice(0,5).join(', ').slice(0,200),applyUrl:publicUrl(row.applyUrl||jobUrl,url),employmentType:row.employmentType||row.categories?.commitment,leverRange:type==='lever'?row.salaryRange:undefined});
  }
 }else{
  const walk=value=>{if(Array.isArray(value)){value.forEach(walk);return;}if(!value||typeof value!=='object')return;
   if([].concat(value['@type']||[]).includes('JobPosting')){const jobUrl=publicUrl(value.url||value['@id']||url,url);if(jobUrl)out.push({url:jobUrl,title:clean(value.title),description:clean(value.description)+' '+clean(value.employmentType).replaceAll('_',' '),location:clean(jobLocation(value.jobLocation)||value.jobLocationType||''),sourceType:'official_jsonld',employmentType:[].concat(value.employmentType||[]).join(' '),baseSalary:value.baseSalary,validThrough:postingExpiry(value.validThrough)});}
   if(value['@graph'])walk(value['@graph']);
  };
  for(const match of String(response.text).matchAll(/<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi))try{walk(JSON.parse(match[1]));}catch{}
 }
 return out.map(({baseSalary,leverRange,...job})=>({...job,...postingEvidence({...job,baseSalary,leverRange})}));
}
// The official Greenhouse endpoint returns all published posts with a total.
function fullGreenhouseBoard(data, url) {
 const board = new URL(url).pathname.match(/^\/v1\/boards\/([a-z0-9_-]+)\/jobs$/i)?.[1];
 if (!board || new URL(url).hostname!=='boards-api.greenhouse.io') return null;
 if (!Array.isArray(data?.jobs) || data.meta?.total!==data.jobs.length) return null;
 const scope='greenhouse:'+board.toLowerCase()+':';
 const keys = data.jobs.map(row=>Number.isSafeInteger(row?.id)&&row.id>0 ? scope+row.id : null);
 return keys.includes(null)||new Set(keys).size!==keys.length ? null : {scope,keys};
}
async function reconcileGreenhouseBoard(userId, board, now) {
 const scope = {userId,requisitionKey:{$regex:'^'+board.scope}};
 await Job.updateMany({...scope,requisitionKey:{$in:board.keys,$regex:'^'+board.scope}},
  {$unset:{boardMissingSince:1,closedAt:1}});
 const missing={...scope,requisitionKey:{$nin:board.keys,$regex:'^'+board.scope},closedAt:null};
 await Job.updateMany({...missing,boardMissingSince:{$lte:new Date(+now-INTERVAL_MS)}},{$set:{closedAt:now}});
 await Job.updateMany({...missing,boardMissingSince:null},{$set:{boardMissingSince:now}});
}
async function collectCompanyJobs(task,{fetchPage=fetchPublicPage,maxRequests=12,maxRuntimeSeconds=30,shouldStop=()=>process.env.RESEARCH_STOP==='true',delayMs=fetchPage===fetchPublicPage?250:0}={}){
 const start=Date.now(),robots=new Map(),seen=new Set(),jobs=new Map(),errors=[],completeBoards=[],closedPostingUrls=[];
 const greenhouseScans = new Map(), retryOrigins = new Set();
 let requestsUsed=0, retryAt=0;
 const cursors = Object.assign(Object.create(null),task.greenhouseDetailCursors);
 if(task.portalStatus==='needs_portal_mapping')return {jobs:[],requestsUsed:0,errors:['Official careers portal mapping required'],status:'needs_portal_mapping',unsupported:true};
 const initial=publicUrl(task.careersUrl||'https://'+task.domain+'/');if(!initial)return {jobs:[],requestsUsed:0,errors:['Invalid careers URL'],status:'unsupported'};
 const root=new URL(initial).hostname;
 const amazonId=amazonPostingId(initial);
 let renderedAmazonPage=false;
 const boardEndpoint = address => atsEndpoint(address,{includeGreenhouseContent:false});
 const raw=async url=>{if(await shouldStop()||requestsUsed>=maxRequests||Date.now()-start>=maxRuntimeSeconds*1000)throw Error('Request/runtime budget or stop reached');requestsUsed++;if(delayMs)await new Promise(r=>setTimeout(r,delayMs));return fetchPage(url,{timeout:Math.min(5000,Math.max(1,maxRuntimeSeconds*1000-(Date.now()-start))),maxBytes:1500000,accept:new URL(url).hostname==='boards-api.greenhouse.io'&&!url.endsWith('/robots.txt')?'application/json':'text/html,text/plain'});};
 const get=async(url,{api=false}={})=>{
  const u=new URL(url);let permission=robots.get(u.origin);
  if(!permission){try{const r=await raw(u.origin+'/robots.txt');permission=r.status===200&&!String(r.contentType).includes('text/html')?{text:r.text}:{unknown:true};}catch{permission={unknown:true};}robots.set(u.origin,permission);}
  if(permission.text!==undefined&&!robotsAllows(permission.text,u.pathname+u.search))throw Error('robots.txt disallows '+u.pathname);
  if(permission.unknown){
    if(api||u.hostname!==root)throw Error('Robots unavailable: external/API access skipped');
    if(u.pathname!=='/'){
      if(!permission.links){const home=await raw(u.origin+'/');permission.links=home.status===200?links(home.text,u.origin+'/').filter(link=>new URL(link).hostname===root&&/careers?|jobs?|contact/i.test(new URL(link).pathname)):[];}
      if(!permission.links.some(link=>link.replace(/\/$/,'')===url.replace(/\/$/,'')))throw Error('Robots unavailable: careers/contact URL is not linked from homepage');
      if(permission.fallbackPage&&permission.fallbackPage!==url)throw Error('Robots unavailable: only one linked careers/contact page allowed');permission.fallbackPage=url;
    }
  }
  return raw(url);
 };
 const directBoard = reviewedGreenhousePortal(initial) || boardEndpoint(initial);
 const queue = directBoard?.type === 'greenhouse' ? [directBoard] : [{url:initial}];
 const recordJob = job => {
  const classified={...job,...classifyRole(job.title,job.description,job.employmentType)};
  jobs.set(job.requisitionKey || requisitionFromUrl(job.url)?.key || job.url,
   {...classified,profileMatch:matchesJuly2027Profile(classified)});
 };
 const readGreenhouseJob = (row, sourceUrl, token) => {
  const [job] = parseJobs({text:JSON.stringify({jobs:[row]})},sourceUrl,'greenhouse');
  if (!job) return;
  // Stripe's linked application for this requisition explicitly offers a Q3 2027 start after graduation.
  if(token==='stripe'&&row.id===8130876&&locationRegion(job.location)==='India'&&
    /\bsoftware engineer, new grad\b/i.test(job.title)&&/\bobtained by summer 2027\b/i.test(job.description)&&job.graduationFit==='unknown'){
   const official='https://stripe.com/careers/';
   const role='software-engineer-new-grad/8130876';
   Object.assign(job,{url:official+'listing/'+role,applyUrl:official+'apply/'+role,employmentType:'full_time',graduationFit:'fits',
    evidence:{...job.evidence,graduation:'Degree by summer 2027. The official application lists a Julyâ€“September 2027 start after completing the degree.'}});
  }
  recordJob({...job,...(Number.isSafeInteger(row.id)&&row.id>0?{requisitionKey:'greenhouse:'+token+':'+row.id}:{})});
 };
 const listGreenhouseJobs = (response, url) => {
  const token = new URL(url).pathname.split('/')[3].toLowerCase();
  let data;
  try { data = JSON.parse(response.text); } catch { errors.push('Invalid Greenhouse board JSON'); return; }
  if (!Array.isArray(data?.jobs)) { errors.push('Invalid Greenhouse board job list'); return; }
  const board = fullGreenhouseBoard(data,url);
  if (board) completeBoards.push(board);
  const scan = {listed:data.jobs.length,india:0,details:0,needed:0,complete:!!board};
  greenhouseScans.set(token,scan);
  const candidates = new Map();
  for (const row of data.jobs) {
   if (!row || typeof row.title !== 'string') { scan.complete=false; continue; }
   const region = locationRegion(row.location?.name);
   if (region === 'India') scan.india++;
   if ((task.region === 'India' && region === 'overseas') || classifyRole(row.title).eligibility === 'excluded') continue;
   if (typeof row.content === 'string' && row.content.trim()) {
    readGreenhouseJob(row,url,token);
   } else if (Number.isSafeInteger(row.id) && row.id>0 && publicUrl(row.absolute_url,url)) {
    candidates.set(row.id,row);
   } else {
    scan.complete=false;
   }
  }
  const ids = [...candidates.keys()].sort((a,b)=>a-b);
  const next = ids.findIndex(id=>id>Number(cursors[token] || 0));
  const order = next > 0 ? [...ids.slice(next),...ids.slice(0,next)] : ids;
  if(!cursors[token]){
   const newGrad=order.findIndex(id=>{
    const row=candidates.get(id);
    return locationRegion(row.location?.name)==='India'&&/\b(?:new[ -]grad|university graduate|fresher)\b/i.test(row.title);
   });
   if(newGrad>0)order.unshift(...order.splice(newGrad,1));
  }
  scan.needed=order.length;
  if (!order.length) delete cursors[token];
  queue.push(...order.map(id=>({type:'greenhouse_detail',url:url+'/'+id,token,row:candidates.get(id)})));
 };
 while(queue.length&&requestsUsed<maxRequests&&!(await shouldStop())&&Date.now()-start<maxRuntimeSeconds*1000){
  const item=queue.shift();
  const origin = new URL(item.url).origin;
  if(seen.has(item.url)||retryOrigins.has(origin))continue;
  seen.add(item.url);
  try{
   const response=await get(item.url,{api:!!item.type});
   if([301,302,303,307,308].includes(response.status)){const next=publicUrl(response.location,item.url);const host=next?new URL(next).hostname:'';if(next&&(item.redirects||0)<2&&(host.replace(/^www\./,'')===root.replace(/^www\./,'')||boardEndpoint(next)||(host==='atoz.amazon'&&amazonId&&amazonPostingId(next)===amazonId))){queue.unshift({url:next,redirects:(item.redirects||0)+1});}else errors.push('Unsupported redirect target');continue;}
   if(amazonId&&amazonPostingId(item.url)===amazonId&&[404,410].includes(response.status))closedPostingUrls.push(initial);
   if(response.status!==200){
    errors.push('HTTP '+response.status+' at '+item.url);
    if (response.status === 429) {
     retryOrigins.add(origin);
     const seconds = /^\d+$/.test(response.retryAfter || '') ? Number(response.retryAfter) : NaN;
     const retry = Number.isFinite(seconds) ? Date.now()+seconds*1000 : Date.parse(response.retryAfter);
     if (Number.isFinite(retry)) retryAt=Math.max(retryAt,Math.min(retry,Date.now()+7*86400000));
    }
    continue;
   }
   if (item.type === 'greenhouse') { listGreenhouseJobs(response,item.url); continue; }
   if (item.type === 'greenhouse_detail') {
    const detail = JSON.parse(response.text);
    if (detail?.id !== item.row.id || typeof detail.content !== 'string' || !detail.content.trim()) {
     throw Error('Invalid Greenhouse details for posting '+item.row.id);
    }
    greenhouseScans.get(item.token).details++;
    cursors[item.token]=item.row.id;
    readGreenhouseJob({...item.row,...detail,location:detail.location?.name ? detail.location : item.row.location,absolute_url:item.row.absolute_url},item.url,item.token);
    continue;
   }
   const parsed=parseJobs(response,item.url,item.type);
   if(!parsed.length&&amazonId&&origin==='https://atoz.amazon'){renderedAmazonPage=true;continue;}
   for(const job of parsed) recordJob(job);
   if(!item.type)for(const job of readCiscoCareerListings(response.text,item.url))recordJob({...job,...postingEvidence(job)});
   if(item.type)continue;
   if(googleCareerPage(item.url)){
    if(googleJobId(item.url)){
     const job=readGoogleCareerJob(response.text,item.url,{clean,publicUrl});
     if(job)recordJob({...job,...postingEvidence(job)});
    }else{
     const details=links(response.text,item.url).filter(link=>googleJobId(link));
     for(const link of details){
      const title=new URL(link).pathname.split('/').at(-1).replace(/-/g,' ');
      if(!/\b(?:phd|sales specialist)\b/i.test(title)&&classifyRole(title).eligibility!=='excluded')queue.push({url:link});
     }
    }
    continue;
   }
   for(const link of links(response.text,item.url)){
    const endpoint=boardEndpoint(link);if(endpoint){queue.push(endpoint);continue;}
    const u=new URL(link);if(u.hostname===root&&/career|jobs?|openings|vacanc|position/i.test(u.pathname)&&!seen.has(link))queue.push({url:link});
   }
   const direct=boardEndpoint(item.url);if(direct)queue.unshift(direct);
  }catch(error){errors.push(error.message);}
 }
 const boards = [...greenhouseScans.values()];
 for (const [token,scan] of greenhouseScans) if (scan.details === scan.needed) delete cursors[token];
 const boardCoverage = boards.length ? {
  listed:boards.reduce((total,scan)=>total+scan.listed,0),
  india:boards.reduce((total,scan)=>total+scan.india,0),
  details:boards.reduce((total,scan)=>total+scan.details,0),
  remaining:boards.reduce((total,scan)=>total+scan.needed-scan.details,0)
 } : null;
 const partial = boards.some(scan=>!scan.complete || scan.details<scan.needed);
 const status = partial?'partial':errors.length?'restricted_or_error':
  jobs.size || (boardCoverage && boardCoverage.listed) ? 'ok' : boardCoverage ? 'parsed_empty':renderedAmazonPage?'requires_rendered_page':'no_jobs_or_unsupported';
 return {jobs:[...jobs.values()],completeBoards,closedPostingUrls,requestsUsed,errors,status,
  unsupported:status==='no_jobs_or_unsupported',boardCoverage,greenhouseDetailCursors:cursors,retryAt};
}
async function enqueueWatchCompanies(userId,{companyIds,includeOutreach=false,dryRun=false}={}){
 const Company=require('../models/Company'),Prospect=require('../models/CompanyProspect');
 const companies=await Company.find().lean(),byId=new Map(companies.map(c=>[String(c._id),c]));
 const normalize=value=>String(value||'').toLowerCase().replace(/[^a-z0-9]/g,'');
 const byName=new Map();for(const c of companies)for(const name of [c.name,...(c.aliases||[])]){const key=normalize(name),matches=byName.get(key)||[];if(!matches.some(m=>String(m._id)===String(c._id)))matches.push(c);byName.set(key,matches);}
 const sharedHost=host=>/(^|\.)(?:hiretik\.com|ycombinator\.com|linkedin\.com)$/.test(host);
 const atsHost=host=>/(^|\.)(?:greenhouse\.io|lever\.co|ashbyhq\.com|workable\.com|myworkdayjobs\.com|smartrecruiters\.com|recruitee\.com|workday\.com|bamboohr\.com|teamtailor\.com)$/.test(host);
 const officialUrl=value=>{const url=publicUrl(value);return url&&!sharedHost(new URL(url).hostname)?url:null;};
 let rows=[];
 if(companyIds!==undefined){
  if(!Array.isArray(companyIds)||!companyIds.length||companyIds.length>1000||companyIds.some(id=>!require('mongoose').isValidObjectId(id)))throw Error('Valid company IDs required');
  const requested=new Set(companyIds.map(String));for(const c of companies.filter(c=>requested.has(String(c._id))))rows.push({company:c.name,companyId:c._id,careersUrl:c.careersUrl,region:c.isIndia?'India':'Overseas',priority:0});
 }else{
  const prospects=await Prospect.find().lean();
  for(const c of prospects)rows.push({company:c.companyName,companyId:c.companyId,careersUrl:c.raw?.careersUrl,region:c.regionGroup,priority:c.raw?.reportedBaseLowLPA?10:0,identityConflict:c.identityStatus==='conflict'});
  // Partial imports must not silently shrink the supplied 733-company watch.
  const importedKeys=new Set(rows.map(row=>normalize(row.company)+'|'+String(row.careersUrl||'')));
  for(const c of require('../data/company_research_staging_733.json').companies){
   const key=normalize(c.companyName)+'|'+String(c.careersUrl||'');
   if(!importedKeys.has(key))rows.push({company:c.companyName,careersUrl:c.careersUrl,region:c.regionGroup,priority:c.reportedBaseLowLPA?10:0});
  }
 }
 if(includeOutreach&&companyIds===undefined)rows=require('./outreachTargetCompanies').includeOutreachTargets(rows);
 let queued=0,updated=0,skipped=0,needsPortalMapping=0,identityConflicts=0;const seen=new Set(),writes=[];
 const existingTasks=new Map((await Task.find({userId}).lean()).map(task=>[task.identityKey,task]));
 for(const source of rows){
  const candidates=byName.get(normalize(source.company))||[];
  const existing=source.identityConflict?null:byId.get(String(source.companyId))||(candidates.length===1?candidates[0]:null);
  let url=officialUrl(source.careersUrl);
  if(!url&&existing){url=officialUrl(existing.careersUrl);if(!url&&existing.domain)url=officialUrl('https://'+existing.domain+'/');}
  if(source.identityConflict){url=null;identityConflicts++;}
  const identityKey=crypto.createHash('sha256').update(normalize(source.company)+'|'+String(source.careersUrl||'')).digest('hex');
  if(seen.has(identityKey)){skipped++;continue;}seen.add(identityKey);
  const previous=existingTasks.get(identityKey);
  const reviewed=previous?.portalReview?.checkedAt&&previous.portalReview.evidenceUrl===previous.careersUrl&&previous.portalStatus==='mapped';
  if(reviewed)url=previous.careersUrl;
  const portalStatus=url?'mapped':'needs_portal_mapping';if(!url){needsPortalMapping++;url='https://unmapped-'+identityKey.slice(0,16)+'.invalid/';}
  const domain=new URL(url).hostname.toLowerCase().replace(/^www\./,'');
  let employerDomain=portalStatus==='mapped'&&!atsHost(domain)?domain:null;
  if(existing?.domain){const root=officialUrl('https://'+existing.domain+'/');if(root&&!atsHost(new URL(root).hostname))employerDomain=new URL(root).hostname.replace(/^www\./,'');}
  const priority=existing&&require('./salaryEvidenceService').qualifyCompany(existing).qualificationStatus==='qualified'?100:source.outreachPriority===1?30:source.outreachPriority===2?20:source.priority;
  const metadata={company:source.company,domain,employerDomain,careersUrl:url,region:source.region,regionPriority:/^india$/i.test(source.region)?1:0,portalStatus,priority};
  if(reviewed)metadata.employerDomain=previous.employerDomain;
  if(!previous)writes.push({updateOne:{filter:{userId,identityKey},update:{$setOnInsert:{...metadata,userId,identityKey,nextScanAt:new Date(),state:'queued'}},upsert:true}});
  else if(previous.state!=='running'&&!(previous.portalStatus==='mapped'&&portalStatus==='needs_portal_mapping')){
   if(!includeOutreach&&[20,30].includes(previous.priority)&&metadata.priority!==100)metadata.priority=previous.priority;
   const changes=Object.fromEntries(Object.entries(metadata).filter(([key,value])=>previous[key]!==value));
   if(Object.keys(changes).length){
    if(changes.careersUrl)changes.nextScanAt=new Date();
    const update={$set:changes};if('employerDomain' in changes)update.$unset={lastContactScanAt:1};
    writes.push({updateOne:{filter:{_id:previous._id,userId,state:{$ne:'running'}},update}});
   }
  }
 }
 if(dryRun)return {dryRun:true,queued:writes.filter(write=>write.updateOne.upsert).length,updated:writes.filter(write=>!write.updateOne.upsert).length,skipped,sourceRows:rows.length,needsPortalMapping,identityConflicts};
 if(writes.length){const result=await Task.bulkWrite(writes,{ordered:false});queued=result.upsertedCount||0;updated=result.modifiedCount||0;}
 await Config.updateOne({userId},{$setOnInsert:{enabled:false}},{upsert:true});return {queued,updated,skipped,duplicateSourceRows:skipped,sourceRows:rows.length,needsPortalMapping,identityConflicts};
}
const CONTACT_REFRESH_INTERVAL_MS = 7*86400000;
const pendingJobContacts = (userId, now) => ({
 userId, profileMatch:true, closedAt:null, appliedAt:null,
 'contactResearch.pendingAt':{$lte:now},
 $and:[
  {$or:[{locationRegion:'India'},{remoteEligibility:'india'}]},
  {$or:[{validThrough:null},{validThrough:{$gt:now}}]}
 ]
});
async function contactTaskForPosting(task) {
 const scope = {userId:task.userId,company:task.company,portalStatus:'mapped'};
 let employerDomain=task.employerDomain;
 if (!employerDomain) {
  // Individual posting watches can reuse the owning account's verified company
  // mapping for the same portal host, as long as it resolves to a single domain.
  const domains=await Task.distinct('employerDomain',{...scope,domain:task.domain,employerDomain:{$nin:[null,'']}});
  if (domains.length!==1) return null;
  [employerDomain]=domains;
 }
 return Task.findOne({...scope,employerDomain}).sort({regionPriority:-1,_id:1}).select('_id employerDomain').lean();
}
async function queueJobContactRefresh(job, taskId, employerDomain, now) {
 // Ignore layout/boilerplate churn and application URL tracking parameters.
 const normalize = value => clean(value).toLowerCase();
 const fingerprint = crypto.createHash('sha256').update(JSON.stringify([
  job.title,job.location,job.team,job.roleFamily,job.employmentType,job.remoteEligibility,
  job.evidence?.graduation,job.evidence?.duration
 ].map(normalize))).digest('hex');
 await Job.updateOne({_id:job._id,userId:job.userId,lastSeenAt:job.lastSeenAt,$or:[
  {'contactResearch.fingerprint':{$ne:fingerprint}},
  {'contactResearch.taskId':{$ne:taskId}},
  {'contactResearch.employerDomain':{$ne:employerDomain}}
 ]},{$set:{contactResearch:{fingerprint,taskId,employerDomain,pendingAt:now}}});
}

async function runCareerWatchOnce({userId,dryRun=true,maxCompanies=1,maxRequests=12,maxRuntimeSeconds=30,fetchPage=fetchPublicPage,clock=()=>new Date(),taskId=null}={}){
 if(process.env.RESEARCH_STOP==='true')return {status:'stopped',requestsUsed:0,companies:[]};
 if(!Number.isFinite(maxRuntimeSeconds)||maxRuntimeSeconds<1||maxRuntimeSeconds>120)throw Error('Use a runtime between 1 and 120 seconds');
 if(!Number.isInteger(maxCompanies)||maxCompanies<1||maxCompanies>20||!Number.isInteger(maxRequests)||maxRequests<1||maxRequests>100)throw Error('Bound company/request limits required');
 const config=await Config.findOne({userId}).lean();if(!dryRun&&!config?.enabled)return {status:'disabled',requestsUsed:0,companies:[]};
 const result={status:'complete',dryRun,requestsUsed:0,jobsFound:0,newJobs:0,companies:[]};const started=Date.now(),visited=[];
 // Manual dry scans consume the same free HTTP budget even though jobs,
 // notifications and task progress are not changed.
 let dryDay;
 if(dryRun){
  await Config.updateOne({userId},{$setOnInsert:{enabled:false}},{upsert:true});
  dryDay=clock().toISOString().slice(0,10);
  await Config.updateOne({userId,$or:[{requestsDay:{$exists:false}},{requestsDay:{$lt:dryDay}}]},{$set:{requestsDay:dryDay,requestsUsed:0}});
  const reserved=await Config.updateOne({userId,requestsDay:dryDay,$expr:{$lte:[{$add:['$requestsUsed',maxRequests]},'$dailyRequestLimit']}},{$inc:{requestsUsed:maxRequests}});
  if(!reserved.modifiedCount)return {...result,status:'budget_exhausted'};
 }

 for(let i=0;i<maxCompanies&&result.requestsUsed<maxRequests&&Date.now()-started<maxRuntimeSeconds*1000;i++){
  let task,token,reserved=0,requestDay;const claimedAt=clock();
  const order={regionPriority:-1,priority:-1,nextScanAt:1};
  const query={userId,portalStatus:{$ne:'needs_portal_mapping'},_id:{...(taskId?{$eq:taskId}:{}),$nin:visited},nextScanAt:{$lte:claimedAt},$or:[{state:{$ne:'running'}},{leaseUntil:{$lte:claimedAt}}]};
  if(dryRun)task=await Task.findOne(query).sort(order).lean();
  else{
   const due=await Task.findOne(query).sort(order).lean();if(!due)break;
   query._id={...query._id,$eq:due._id};
   const day=claimedAt.toISOString().slice(0,10);await Config.updateOne({userId,$or:[{requestsDay:{$exists:false}},{requestsDay:{$lt:day}}]},{$set:{requestsDay:day,requestsUsed:0}});
   const reserve=Math.min(12,maxRequests-result.requestsUsed);
   const budget=await Config.updateOne({userId,enabled:true,requestsDay:day,$expr:{$lte:[{$add:['$requestsUsed',reserve]},'$dailyRequestLimit']}},{$inc:{requestsUsed:reserve}});if(!budget.modifiedCount){result.status='budget_exhausted';break;}
   reserved=reserve;requestDay=day;
   token=crypto.randomUUID();task=await Task.findOneAndUpdate(query,{$set:{state:'running',leaseToken:token,leaseUntil:new Date(+claimedAt+120000)}},{sort:order,returnDocument:'after'}).lean();
  }
  if(!task){if(reserved)await Config.updateOne({userId,requestsDay:requestDay},{$inc:{requestsUsed:-reserved}});break;}visited.push(task._id);
  const report=await collectCompanyJobs(task,{fetchPage,maxRequests:Math.min(12,maxRequests-result.requestsUsed),maxRuntimeSeconds:Math.max(1,maxRuntimeSeconds-(Date.now()-started)/1000),shouldStop:async()=>process.env.RESEARCH_STOP==='true'||(!dryRun&&!await Config.exists({userId,enabled:true}))});
  if(!dryRun&&reserved>report.requestsUsed)await Config.updateOne({userId,requestsDay:requestDay},{$inc:{requestsUsed:-(reserved-report.requestsUsed)}});
  result.requestsUsed+=report.requestsUsed;result.jobsFound+=report.jobs.length;result.companies.push({company:task.company,domain:task.domain,requestsUsed:report.requestsUsed,jobsFound:report.jobs.length,status:report.status,boardCoverage:report.boardCoverage,errors:report.errors});
  if(dryRun)continue;
  const owned=()=>({_id:task._id,leaseToken:token,leaseUntil:{$gt:clock()}});
  if(process.env.RESEARCH_STOP==='true'||!await Config.exists({userId,enabled:true})){await Task.updateOne(owned(),{$set:{state:'queued'},$unset:{leaseToken:1,leaseUntil:1}});result.status='stopped';break;}
  if(!await Task.exists(owned())){result.status='lease_lost';break;}
  let contactTask;
  if(report.jobs.filter(j=>j.eligibility!=='excluded').length>200)report.errors.push('More than 200 eligible/review rows: manual pagination review required');
  for(const row of report.jobs.filter(j=>j.eligibility!=='excluded').slice(0,200)){
   if(process.env.RESEARCH_STOP==='true'||!await Config.exists({userId,enabled:true})){result.status='stopped';break;}
   const renewal=await Task.updateOne(owned(),{$set:{leaseUntil:new Date(+clock()+120000)}});
   if(!renewal.matchedCount){result.status='lease_lost';break;}
   const region=locationRegion(row.location),locationPriority=region==='India'?2:region==='unknown'?1:0;
   const updated=await saveCareerJob(userId,{...row,...(row.sourceType==='official_amazon'?{closedAt:null}:{}),description:row.description.slice(0,20000),company:task.company,domain:task.domain,companyRegion:task.region,locationRegion:region,locationPriority,lastSeenAt:clock(),salaryStatus:'unverified'},clock());
   if(updated?.profileMatch && config.automaticApplicationQueue && (region==='India'||row.remoteEligibility==='india'))
    await enqueueAutomaticMatches(userId,updated._id,clock());
   if(updated && (!updated.validThrough || updated.validThrough > clock()) && (row.eligibility==='eligible'||row.profileMatch)&&(region==='India'||row.remoteEligibility==='india')){
    const note=await Notification.updateOne({userId,jobId:updated._id},{$setOnInsert:{title:row.title,company:task.company,url:row.url}},{upsert:true});result.newJobs+=note.upsertedCount||0;
    if (updated.profileMatch && !updated.closedAt && !updated.appliedAt && config.discoverContacts!==false) {
     if (contactTask === undefined) contactTask=await contactTaskForPosting(task);
     if (contactTask) await queueJobContactRefresh(updated,contactTask._id,contactTask.employerDomain,clock());
    }
   }
  }
  if(['stopped','lease_lost'].includes(result.status)){await Task.updateOne(owned(),{$set:{state:'queued'},$unset:{leaseToken:1,leaseUntil:1}});break;}
  if (report.completeBoards?.length && await Task.exists(owned()) && process.env.RESEARCH_STOP!=='true' &&
    await Config.exists({userId,enabled:true})) {
   for (const board of report.completeBoards) await reconcileGreenhouseBoard(userId,board,clock());
  }
  if(report.closedPostingUrls?.length && await Task.exists(owned())){
   const requisitions=report.closedPostingUrls.map(url=>requisitionFromUrl(url)?.key).filter(Boolean);
   await Job.updateMany({userId,sourceType:'official_amazon',closedAt:null,$or:[
    {url:{$in:report.closedPostingUrls}},{requisitionKey:{$in:requisitions}}
   ]},{$set:{closedAt:clock()}});
  }
  const finished=clock();
  const completion=await Task.updateOne(owned(),{$set:{
   state:report.errors.length&&!report.jobs.length&&!report.boardCoverage?'failed':'complete',
   lastScannedAt:finished,nextScanAt:new Date(Math.max(+finished+INTERVAL_MS,report.retryAt || 0)),
   lastRequests:report.requestsUsed,lastFound:report.jobs.length,lastError:report.errors.join('; ').slice(0,1500),
   lastScanStatus:report.status,lastBoardCoverage:report.boardCoverage ?? null,
   ...(report.greenhouseDetailCursors?{greenhouseDetailCursors:report.greenhouseDetailCursors}:{})
  },$unset:{leaseToken:1,leaseUntil:1}});
  if(!completion.matchedCount)result.status='lease_lost';
 }
 if(dryRun&&maxRequests>result.requestsUsed)await Config.updateOne({userId,requestsDay:dryDay},{$inc:{requestsUsed:-(maxRequests-result.requestsUsed)}});
 if(!dryRun)await Config.updateOne({userId},{$set:{lastRunAt:new Date(),lastError:result.status==='complete'?'':result.status}});
 return result;
}
async function scanDueContacts(config, {
 discover = require('./professionalDiscoveryService').runDiscovery,
 budgetFor = require('./researchBudgetService').researchRequestBudget,
 taskId,
 clock = () => new Date()
} = {}) {
 if (config.discoverContacts===false || process.env.RESEARCH_STOP==='true') return;
 const now=clock(), token=crypto.randomUUID();
 const budget=await budgetFor(config.userId,now);
 if(budget.stopped||budget.remaining<2)return {status:budget.stopped?'stopped':'budget_exhausted'};
 const pending = pendingJobContacts(new Types.ObjectId(config.userId),now);
 const targets = await Job.aggregate([
  {$match:pending},
  {$group:{_id:{taskId:'$contactResearch.taskId',domain:'$contactResearch.employerDomain'}}}
 ]);
 const targetScopes = targets.map(({_id})=>({_id:_id.taskId,employerDomain:_id.domain}));
 const scope = {userId:config.userId,employerDomain:{$exists:true,$nin:[null,'']},...(taskId?{_id:taskId}:{})};
 const claim = due => Task.findOneAndUpdate({...scope,$and:[
  due,{$or:[{contactLeaseUntil:null},{contactLeaseUntil:{$lte:now}}]}
 ]},{$set:{contactLeaseToken:token,contactLeaseUntil:new Date(+now+120000),lastContactAttemptAt:now}},
 {sort:{regionPriority:-1,nextContactScanAt:1,priority:-1,lastContactScanAt:1},returnDocument:'after'}).lean();
 const overdue = taskId ? null : await claim({nextContactScanAt:{$lte:new Date(+now-86400000)}});
 const triggered = !overdue && targetScopes.length ? await claim({portalStatus:'mapped',$and:[
  {$or:targetScopes},{$or:[{contactRetryAt:null},{contactRetryAt:{$lte:now}}]}
 ]}) : null;
 // Give unscanned India employers a first pass without starving overdue or job-triggered work.
 const firstPass = !taskId && !overdue && !triggered ? await claim({
  region:'India',lastContactAttemptAt:null,lastContactScanAt:null,
  $or:[{nextContactScanAt:null},{nextContactScanAt:{$lte:now}}]
 }) : null;
 const task = overdue || triggered || firstPass || await claim({$or:[
  {nextContactScanAt:{$lte:now}},
  {nextContactScanAt:null,lastContactScanAt:{$lte:new Date(+now-CONTACT_REFRESH_INTERVAL_MS)}},
  {nextContactScanAt:null,lastContactScanAt:null}
 ]});
 if (!task) return taskId?{status:'not_due'}:undefined;
 const scopedPending = {...pending,'contactResearch.taskId':task._id,'contactResearch.employerDomain':task.employerDomain};
 const jobs = targetScopes.some(scope=>String(scope._id)===String(task._id)&&scope.employerDomain===task.employerDomain)
  ? await Job.find(scopedPending).select('url title contactResearch').sort({'contactResearch.pendingAt':-1,_id:1}).lean() : [];
 const target = jobs[0];
 const employerPage = require('./publishedAtsContacts').isEmployerPage;
 const postingUrl = target && publicUrl(target.url);
 const preferredUrl = postingUrl && employerPage(new URL(postingUrl).hostname,task.employerDomain)
  ? postingUrl : reviewedContactSource(task) || task.careersUrl;
 let error='',summary,coverage;
 try {
  const result=await discover({userId:config.userId,domains:[task.employerDomain],
   companyContext:{company:task.company,region:task.region,careersUrl:preferredUrl},
   saveToContacts:config.autoImportContacts===true,allowPublicUnverified:true,preferFreshSource:!!target,dryRun:false,maxRequests:Math.min(8,budget.remaining)});
  summary={newLeads:result.newLeads||0,added:result.sheet?.added||0};
  const scan=result.companies?.[0];
  coverage={status:scan?.status||'incomplete',requests:result.requestsUsed||0,
   published:(result.leads||[]).filter(row=>!row.inferenceFlag).length,
   inferred:(result.leads||[]).filter(row=>row.inferenceFlag).length,people:result.peopleFound||0,added:summary.added};
  if(!['complete','company_blocked'].includes(scan?.status)) error=scan?.status || 'Discovery did not finish';
 } catch (failure) { error=String(failure.message).slice(0,500); }
 const finished=clock();
 const owned = {_id:task._id,userId:config.userId,contactLeaseToken:token,contactLeaseUntil:{$gt:finished}};
 if (!error && jobs.length && await Task.exists(owned)) {
  // A new revision observed while this scan was running stays queued.
  await Job.bulkWrite(jobs.map(job=>({updateOne:{
   filter:{...scopedPending,_id:job._id,'contactResearch.fingerprint':job.contactResearch.fingerprint},
   update:{$unset:{'contactResearch.pendingAt':1}}
  }})));
 }
 const saved = await Task.updateOne(owned,{$set:{
  nextContactScanAt:new Date(+finished+(error?INTERVAL_MS:CONTACT_REFRESH_INTERVAL_MS)),
  contactRetryAt:error?new Date(+finished+INTERVAL_MS):null,contactLastError:error,
  lastContactCoverage:coverage||{status:'incomplete',requests:0,published:0,inferred:0,people:0,added:0},
  ...(error?{}:{lastContactScanAt:finished}),
  ...(!error&&target?{lastContactTrigger:{title:target.title,jobId:target._id,refreshedAt:finished}}:{})
 },$unset:{contactLeaseToken:1,contactLeaseUntil:1}});
 return {status:!saved.matchedCount?'lease_lost':error?'incomplete':'complete',...summary};
}
function initCareerWatchScheduler(){
 if(process.env.CAREER_WATCH_ENABLED!=='true')return;
 let busy=false, contactBusy=false;
 const tick=async()=>{
  if(busy||process.env.RESEARCH_STOP==='true')return;
  busy=true;
  try {
   for(const config of await Config.find({enabled:true}).lean()) {
    await runCareerWatchOnce({userId:config.userId,dryRun:false,maxCompanies:5,maxRequests:30,maxRuntimeSeconds:45});
   }
  } catch(error){ console.error('Career watch:',error.message); }
  finally { busy=false; }
 };
 const contactTick=async()=>{
  if(contactBusy||process.env.RESEARCH_STOP==='true')return;
  contactBusy=true;
  try {
   for(const config of await Config.find({enabled:true,discoverContacts:{$ne:false}}).lean()) await scanDueContacts(config);
  } catch(error){console.error('Professional discovery worker:',error.message);}
  finally {contactBusy=false;}
 };
 tick();const timer=setInterval(tick,10000);timer.unref?.();
 let contactTimer;
 if(process.env.PROFESSIONAL_DISCOVERY_BACKGROUND_ENABLED==='true'){
  contactTick();contactTimer=setInterval(contactTick,10000);contactTimer.unref?.();
 }
 return {stop:()=>{clearInterval(timer);if(contactTimer)clearInterval(contactTimer);}};
}
module.exports={matchesJuly2027Profile,scanDueContacts,INTERVAL_MS,INDIA_LOCATION,publicUrl,classifyRole,locationRegion,atsEndpoint,parseJobs,collectCompanyJobs,enqueueWatchCompanies,runCareerWatchOnce,initCareerWatchScheduler};
