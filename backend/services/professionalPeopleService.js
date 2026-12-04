const { parse } = require('csv-parse/sync');
const Person = require('../models/ProfessionalResearchPerson');
const Task = require('../models/CareerWatchTask');
const User = require('../models/User');
const Lead = require('../models/ProfessionalLead');
const Contact = require('../models/Contact');
const Suppression = require('../models/RecipientSuppression');
const { companyKey, canonicalCompany } = require('./companyIdentityService');
const { kindForTitle, inferCandidates } = require('./professionalPatternService');
const { normalizeDomain, allowedDiscoveryDomain } = require('./publicEmailDiscovery');
const { isEmployerPage } = require('./publishedAtsContacts');
const { searchApolloPeople } = require('./leadAgencyService');

const normalizedName = name => name.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');
const bounded = (value, limit) => typeof value === 'string' ? value.trim().slice(0, limit) : '';
const regexLiteral = value => value.replace(/[.*+?^$${}()|[\]\\]/g, '\\$&');
const emailMatch = email => new RegExp('^'+regexLiteral(email)+'$','i');

function sourceLink(value, domain) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.port || url.username || url.password) return null;
    const profile = ['linkedin.com', 'www.linkedin.com', 'in.linkedin.com'].includes(url.hostname) && /^\/in\/[\w%-]+\/?$/.test(url.pathname);
    if (!profile && !isEmployerPage(url.hostname, domain)) return null;
    url.search = ''; url.hash = '';
    return url.href;
  } catch { return null; }
}

async function ownerTargets(userId) {
  const [owner, tasks] = await Promise.all([
    User.findById(userId).select('blockedCompanies apolloApiKey'),
    Task.find({ userId, region: 'India', portalStatus: 'mapped', employerDomain: { $type: 'string' } }).select('company employerDomain').lean()
  ]);
  if (!owner) throw new Error('Discovery owner not found');
  const blocked = new Set((owner.blockedCompanies || []).map(companyKey));
  return { owner, tasks: tasks.filter(task => !blocked.has(companyKey(task.company)) && allowedDiscoveryDomain(task.employerDomain)) };
}

async function researchTargets(userId) {
  const [owner, tasks] = await Promise.all([
    User.findById(userId).select('blockedCompanies').lean(),
    Task.find({ userId, region: 'India' }).select('company employerDomain careersUrl portalStatus priority').lean()
  ]);
  if (!owner) throw new Error('Discovery owner not found');
  const blocked = new Set((owner.blockedCompanies || []).map(companyKey));
  const grouped = new Map();
  for (const task of tasks) {
    const key = companyKey(task.company);
    if (!key || blocked.has(key)) continue;
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(task);
  }
  return [...grouped.values()].map(group => {
    const mapped = group.filter(task => task.portalStatus === 'mapped' && allowedDiscoveryDomain(task.employerDomain));
    const domains = [...new Set(mapped.map(task => task.employerDomain))];
    return {
      company: canonicalCompany(group[0].company),
      employer_domain: domains.length === 1 ? domains[0] : '',
      careers_url: domains.length === 1 ? mapped[0].careersUrl : '',
      status: domains.length === 1 ? 'ready' : domains.length ? 'domain_conflict' : 'needs_domain',
      priority: Math.max(...group.map(task => task.priority || 0))
    };
  }).sort((a, b) => b.priority - a.priority || a.company.localeCompare(b.company));
}

async function patternPreview(userId, people) {
  if (!people.length) return [];
  const domains = [...new Set(people.map(person => person.domain))];
  const cutoff = new Date(Date.now() - 90 * 86400000);
  const [evidence, savedPeople, checked] = await Promise.all([Lead.find({
    userId, domain: { $in: domains }, inferenceFlag: { $ne: true },
    sourceType: 'official_public_page', observedAt: { $gte: cutoff }, name: { $type: 'string', $ne: '' }
  }).select('email domain name sourceUrl').lean(),
  Person.find({ userId, domain: { $in: domains }, observedAt: { $gte: cutoff },
    sourceType: { $ne: 'apollo_discovery' } }).select('domain name title kind sourceUrl').lean(),
  Contact.find({userId, ownerVerifiedAt:{$gte:cutoff}, inferenceFlag:{$ne:true}, optOutAt:null, suppressedAt:null,
    hrName:{$type:'string',$ne:''}, status:{$nin:['bounced','removed']},
    verificationStatus:{$ne:'invalid'}, deliverabilityStatus:{$ne:'invalid'},
    email:{$in:domains.map(domain=>new RegExp('@'+regexLiteral(domain)+'$','i'))}
  }).select('company email hrName').lean()]);
  const checkedBlocks = checked.length ? new Set((await Suppression.distinct('email',{
    userId,email:{$in:checked.map(row=>emailMatch(row.email))}
  })).map(email=>email.toLowerCase())) : new Set();
  const targetKeys = new Set(people.map(person => JSON.stringify([person.domain, normalizedName(person.name)])));
  const proposed = domains.flatMap(domain => {
    const identities = new Map([...savedPeople, ...people].filter(person => person.domain === domain)
      .map(person => [normalizedName(person.name), person]));
    const company = companyKey(people.find(person=>person.domain === domain).company);
    const official = evidence.filter(row=>row.domain === domain && sourceLink(row.sourceUrl,domain) &&
      isEmployerPage(new URL(row.sourceUrl).hostname,domain));
    const ownerExamples = checked.filter(row=>companyKey(row.company) === company && row.email.toLowerCase().endsWith('@'+domain) &&
      !checkedBlocks.has(row.email.toLowerCase())).map(row=>({email:row.email.toLowerCase(),name:row.hrName,sourceContactId:row._id}));
    return inferCandidates({domain, people:[...identities.values()], published:[...ownerExamples,...official]})
      .filter(row => targetKeys.has(JSON.stringify([domain, normalizedName(row.name)])));
  });
  const emails = proposed.map(row => row.email);
  if (!emails.length) return [];
  const caseInsensitive = emails.map(emailMatch);
  const [contacts, blocked, leads] = await Promise.all([
    Contact.distinct('email',{userId,email:{$in:caseInsensitive}}),
    Suppression.distinct('email',{userId,email:{$in:caseInsensitive}}),
    Lead.distinct('email',{userId,email:{$in:caseInsensitive}})
  ]);
  const skip = new Set([...contacts, ...blocked, ...leads].map(email => email.toLowerCase()));
  return proposed.filter(row => !skip.has(row.email));
}

async function savePeopleCandidates(userId, people, candidates) {
  if (!candidates.length) return 0;
  const latestOwner = await User.findById(userId).select('blockedCompanies').lean();
  if (!latestOwner) return 0;
  const blocked = new Set((latestOwner.blockedCompanies || []).map(companyKey));
  let saved = 0;
  for (const candidate of candidates) {
    const person = people.find(row => row.domain === candidate.domain && normalizedName(row.name) === normalizedName(candidate.name));
    const { email, pattern, patternEvidence } = candidate;
    if (blocked.has(companyKey(person.company)) || await Suppression.exists({ userId, email:emailMatch(email) })) continue;
    const now = new Date();
    const result = await Lead.updateOne({userId,email},{$setOnInsert:{
      domain:person.domain,company:person.company,companyRegion:'India',regionPriority:1,
      name:person.name,title:person.title,kind:person.kind,sourceUrl:person.sourceUrl,observedAt:now,
      sourceType:'pattern_inference',inferenceFlag:true,verificationStatus:'inferred_unverified',
      confidence:'pattern_inferred_not_verified',pattern,patternEvidence,
      provenance:[person.sourceUrl,...patternEvidence.flatMap(row=>row.url?[row.url]:[])].map(url=>({url,observedAt:now}))
    }},{upsert:true,runValidators:true});
    saved += result.upsertedCount;
  }
  return saved;
}

async function refreshPeopleCandidates(userId, domain, company) {
  const people = (await Person.find({userId,domain,sourceType:'manual',kind:{$in:['recruiter','hiring_manager']},
    observedAt:{$gte:new Date(Date.now()-90*86400000)}}).sort({observedAt:-1}).limit(200).lean())
    .filter(person=>companyKey(person.company)===companyKey(company));
  return savePeopleCandidates(userId,people,await patternPreview(userId,people));
}

async function importPeople({ userId, csv, dryRun = true }) {
  if (typeof csv !== 'string' || !csv.trim() || csv.length > 100000 || typeof dryRun !== 'boolean') throw new Error('Use a CSV within 100 KB and specify a boolean dry run');
  const rows = parse(csv, { columns: true, bom: true, skip_empty_lines: true, trim: true });
  if (rows.length < 1 || rows.length > 200) throw new Error('Use 1–200 people per CSV');
  const { tasks } = await ownerTargets(userId), seen = new Set(), accepted = [], excluded = [];
  for (const [index, row] of rows.entries()) {
    const name = bounded(row.name || row.name_if_published, 160), title = bounded(row.title || row.exact_title, 160), company = bounded(row.company, 250);
    const suppliedDomain = normalizeDomain(row.domain || row.employer_domain);
    const companyTasks = tasks.filter(task => company ? companyKey(task.company) === companyKey(company) : task.employerDomain === suppliedDomain);
    const domains = [...new Set(companyTasks.map(task => task.employerDomain))];
    const domain = domains.length === 1 && new Set(companyTasks.map(task => companyKey(task.company))).size === 1 &&
      (!(row.domain || row.employer_domain) || domains[0] === suppliedDomain) ? domains[0] : null;
    const sourceUrl = domain && sourceLink(row.source_url || row.role_source_url, domain), kind = kindForTitle(title);
    if (!name || name.includes('@') || !domain || !sourceUrl || kind !== 'recruiter' && kind !== 'hiring_manager') {
      excluded.push({ row: index + 2, reason: 'Requires a target role, mapped India employer, and matching official source or a LinkedIn profile URL' });
      continue;
    }
    const identity = JSON.stringify([domain, normalizedName(name)]);
    if (seen.has(identity)) { excluded.push({ row: index + 2, reason: 'Duplicate in this file' }); continue; }
    seen.add(identity);
    if (!dryRun) await Person.updateOne({ userId, identity }, { $setOnInsert: {
      company: companyTasks[0].company, domain, name, title, kind, sourceUrl, sourceType: 'manual', observedAt: new Date() } }, { upsert: true });
    accepted.push({ name, title, company: companyTasks[0].company, domain, kind, sourceUrl });
  }
  const candidates = await patternPreview(userId, accepted);
  const guessesSaved = dryRun ? 0 : await savePeopleCandidates(userId,accepted,candidates);
  return { dryRun, accepted, excluded, guessPreviewCount:candidates.length, guessesSaved };
}

async function discoverApolloPeople({ userId, domain, search = searchApolloPeople }) {
  const { owner, tasks } = await ownerTargets(userId);
  const normalized = normalizeDomain(domain);
  const matches = tasks.filter(task => task.employerDomain === normalized);
  if (new Set(matches.map(task => companyKey(task.company))).size !== 1) throw new Error('Choose one unambiguous mapped India employer domain');
  if (!owner.apolloApiKey) throw new Error('Add an Apollo API key with People Search access in Settings');
  const result = await search({ userId, domains: [normalized], apiKey: owner.apolloApiKey, perPage: 15 });
  let found = 0;
  for (const row of result) {
    const title = bounded(row.title, 160), kind = kindForTitle(title);
    if (!['recruiter', 'hiring_manager'].includes(kind) || !/^[a-z0-9_-]{1,100}$/i.test(row.providerPersonId || '')) continue;
    const identity = JSON.stringify([normalized, 'apollo', row.providerPersonId]);
    await Person.updateOne({ userId, identity }, { $set: {
      company: matches[0].company, domain: normalized,
      name: [bounded(row.firstName, 80), bounded(row.lastNamePreview, 80)].filter(Boolean).join(' '),
      title, kind, sourceUrl: 'https://app.apollo.io/', sourceType: 'apollo_discovery', providerPersonId: row.providerPersonId, observedAt: new Date()
    } }, { upsert: true });
    found++;
  }
  return { domain: normalized, namesFound: found, emailCreditsUsed: 0, emailsAdded: 0 };
}

module.exports = { importPeople, discoverApolloPeople, researchTargets, refreshPeopleCandidates };
