const mongoose = require('mongoose');
const Company = require('../models/Company');
const Prospect = require('../models/CompanyProspect');
const Task = require('../models/CareerWatchTask');
const Config = require('../models/CareerWatchConfig');
const Contact = require('../models/Contact');
const Candidate = require('../models/ContactCandidate');
const { canonicalCompany, companyKey } = require('./companyIdentityService');
const { qualifyCompany, sourceUrl } = require('./salaryEvidenceService');
const { researchRequestBudget } = require('./researchBudgetService');
const { loadResearchRows, attachResearch, summarizeResearch } = require('./companyContactCoverage');

const range = (low, high) => typeof low === 'number' && Number.isFinite(low) && low > 0
  ? { low, high: typeof high === 'number' && Number.isFinite(high) && high >= low ? high : low } : null;
const date = value => value ? new Date(value) : null;
const newest = dates => dates.filter(value => Number.isFinite(date(value)?.getTime()))
  .reduce((latest, value) => !latest || +date(value) > +date(latest) ? value : latest, null);

function safePortal(task) {
  if (task.portalStatus !== 'mapped' || !sourceUrl(task.careersUrl)) return null;
  const url = new URL(task.careersUrl);
  if (url.protocol !== 'https:' || url.port || /(?:^|\.)(?:irisjobs\.live|linkedin\.com|hiretik\.com|ycombinator\.com)$|\.invalid$/i.test(url.hostname)) return null;
  return url.href;
}

function salarySummary(company, prospects, now) {
  const assessed = qualifyCompany(company || {}, now);
  const base = assessed.salaryEvidence.filter(e => ['qualified','not_qualified'].includes(e.assessment.status))
    .sort((a,b) => +date(b.lastCheckedAt) - +date(a.lastCheckedAt))[0];
  const reportedBase = assessed.salaryEvidence.filter(e => e.assessment.status === 'supported_estimate')
    .sort((a,b) => +date(b.lastCheckedAt) - +date(a.lastCheckedAt))[0];
  const sourced = e => e ? { ...range(e.salaryBaseMinINR/100000,e.salaryBaseMaxINR/100000),
    url:e.salarySourceUrl, role:e.role, location:e.location, reportedOn:e.reportedOn } : null;
  const reported = [...prospects].sort((a,b) => +date(b.raw?.dateFromSource) - +date(a.raw?.dateFromSource));
  const estimate = (min,max,sourceField) => {
    for(const p of reported){
      const raw=p.raw || {}, amount=range(raw[min],raw[max]);
      if(amount) return {...amount,url:sourceUrl(raw[sourceField])?raw[sourceField]:null,reportedOn:raw.dateFromSource,location:raw.location};
    }
    return null;
  };
  return {
    qualificationStatus:assessed.qualificationStatus,
    fixedBase:sourced(base),
    estimatedBase:sourced(reportedBase)||estimate('reportedBaseLowLPA','reportedBaseHighLPA','salarySourceUrl'),
    ctc:estimate('reportedCTCLowLPA','reportedCTCHighLPA','researchSourceUrl')||
      range(company?.entryLevelCtcMin,company?.entryLevelCtcMax)
  };
}

function companyDirectory({ companies, prospects, tasks, contacts, pending, now, research = {}, detailsFor }) {
  const entries = new Map(), byId = new Map(), known = new Map();
  const add = (id,name) => {
    const item = { id, name, companies:[], prospects:[], tasks:[], regions:new Set(), contacts:{}, pending:{} };
    entries.set(id,item);
    return item;
  };
  for (const company of companies) {
    const id=String(company._id),key=companyKey(company.name),item=add(id,company.name);
    byId.set(id,item);
    known.set(key,[...(known.get(key)||[]),item]);
    item.companies.push(company);
    for (const region of company.regionGroups?.length ? company.regionGroups : [company.isIndia ? 'India' : 'Overseas']) item.regions.add(region);
  }
  const byName = name => {
    const key=companyKey(name), matches=known.get(key) || [];
    return matches.length===1 ? matches[0] : entries.get('name:'+key) || add('name:'+key,canonicalCompany(name));
  };
  for (const prospect of prospects) {
    const item=prospect.identityStatus==='conflict'
      ? add('prospect:'+prospect._id,prospect.companyName)
      : byId.get(String(prospect.companyId)) || byName(prospect.companyName);
    item.prospects.push(prospect);
    if(prospect.regionGroup)item.regions.add(prospect.regionGroup);
  }
  for (const task of tasks) {
    const item=byName(task.company);
    if(task.region)item.regions.add(task.region);
    const { state, lastScannedAt, nextScanAt, lastError, lastFound, lastContactScanAt, lastContactAttemptAt,
      nextContactScanAt, contactLastError, employerDomain, lastScanStatus, lastBoardCoverage, lastContactTrigger,
      lastContactCoverage } = task;
    const portalReview = task.portalReview?.note ? {
      note:task.portalReview.note, checkedAt:task.portalReview.checkedAt,
      evidenceUrl:sourceUrl(task.portalReview.evidenceUrl)?task.portalReview.evidenceUrl:null
    } : null;
    item.tasks.push({ id:String(task._id), portal:safePortal(task), portalReview, employerDomain, state, lastScannedAt,
      nextScanAt, lastError, lastFound, lastScanStatus, lastBoardCoverage, lastContactScanAt, lastContactAttemptAt, nextContactScanAt, contactLastError, lastContactTrigger, lastContactCoverage });
  }
  for (const [rows,field] of [[contacts,'contacts'],[pending,'pending']]) {
    for (const row of rows) {
      if (!row._id.company) continue;
      const key=companyKey(row._id.company), matches=known.get(key) || [];
      const item=matches.length===1 ? matches[0] : entries.get('name:'+key);
      if(item) {
        const kind=['recruiter','hiring_manager','role_inbox','engineer'].includes(row._id.kind)?row._id.kind:'unknown';
        item[field][kind]=(item[field][kind]||0)+row.total;
      }
    }
  }
  attachResearch(entries, research, now);
  return [...entries.values()].filter(item => !detailsFor || item.id === detailsFor).map(item => ({
    id:item.id,name:item.name,regions:[...item.regions], aliases:[...new Set([...item.intelligence.domains, ...item.companies.flatMap(c=>c.aliases||[])].filter(Boolean))],
    salary:salarySummary(item.companies[0],item.prospects,now),
    portals:item.tasks.filter(task=>task.portal).sort((a,b)=>+date(b.lastScannedAt)-+date(a.lastScannedAt)),
    monitoringUnmapped:item.tasks.some(task=>!task.portal), hasWatchTask:item.tasks.length>0,
    portalReview:item.tasks.filter(task=>!task.portal&&task.portalReview)
      .sort((a,b)=>+date(b.portalReview.checkedAt)-+date(a.portalReview.checkedAt))[0]?.portalReview||null,
    lastContactAt:newest(item.tasks.map(task=>task.lastContactAttemptAt || task.lastContactScanAt)),
    contacts:item.contacts, pending:item.pending, research:summarizeResearch(item, now, Boolean(detailsFor))
  }));
}

async function getCoverage(userId, now = new Date(), detailsFor) {
  const owner = new mongoose.Types.ObjectId(userId);
  const [companies, prospects, tasks, contacts, pending, config, budget, research] = await Promise.all([
    Company.find({importRollbackArchivedAt:null}).select('name domain aliases regionGroups isIndia salaryEvidence entryLevelCtcMin entryLevelCtcMax').lean(),
    Prospect.find().select('companyName companyId identityStatus regionGroup raw').lean(),
    Task.find({userId:owner}).select('-leaseToken -contactLeaseToken').lean(),
    Contact.aggregate([{$match:{userId:owner,suppressedAt:null,optOutAt:null,deliverabilityStatus:{$ne:'invalid'},status:{$nin:['bounced','removed']}}},{$group:{_id:{company:'$company',kind:'$contactKind'},total:{$sum:1}}}]),
    Candidate.aggregate([{$match:{userId:owner,state:{$in:['pending_verification','domain_inconclusive']}}},{$group:{_id:{company:'$company',kind:'$payload.contactKind'},total:{$sum:1}}}]),
    Config.findOne({userId:owner}).select('enabled discoverContacts lastRunAt intervalHours').lean(),
    researchRequestBudget(owner,now),
    loadResearchRows(owner,now)
  ]);
  const enabled=process.env.CAREER_WATCH_ENABLED==='true' && config?.enabled===true && process.env.RESEARCH_STOP!=='true';
  return {
    companies:companyDirectory({companies,prospects,tasks,contacts,pending,now,research,detailsFor}),
    monitoring:{jobsEnabled:enabled,contactsEnabled:enabled && config.discoverContacts!==false &&
      process.env.PROFESSIONAL_DISCOVERY_BACKGROUND_ENABLED==='true' && !budget.stopped,
    intervalHours:config?.intervalHours||5,lastRunAt:config?.lastRunAt||null,requestBudget:budget}
  };
}

module.exports = { getCoverage, companyDirectory };
