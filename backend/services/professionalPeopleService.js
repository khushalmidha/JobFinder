const { parse } = require('csv-parse/sync');
const Person = require('../models/ProfessionalResearchPerson');
const Task = require('../models/CareerWatchTask');
const User = require('../models/User');
const { companyKey } = require('./companyIdentityService');
const { kindForTitle } = require('./professionalPatternService');
const { normalizeDomain, allowedDiscoveryDomain } = require('./publicEmailDiscovery');
const { isEmployerPage } = require('./publishedAtsContacts');
const { searchApolloPeople } = require('./leadAgencyService');

const normalizedName = name => name.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');
const bounded = (value, limit) => typeof value === 'string' ? value.trim().slice(0, limit) : '';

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
    User.findById(userId).select('blockedCompanies apolloApiKey').lean(),
    Task.find({ userId, region: 'India', portalStatus: 'mapped', employerDomain: { $type: 'string' } }).select('company employerDomain').lean()
  ]);
  if (!owner) throw new Error('Discovery owner not found');
  const blocked = new Set((owner.blockedCompanies || []).map(companyKey));
  return { owner, tasks: tasks.filter(task => !blocked.has(companyKey(task.company)) && allowedDiscoveryDomain(task.employerDomain)) };
}

async function importPeople({ userId, csv, dryRun = true }) {
  if (typeof csv !== 'string' || !csv.trim() || csv.length > 100000 || typeof dryRun !== 'boolean') throw new Error('Use a CSV within 100 KB and specify a boolean dry run');
  const rows = parse(csv, { columns: true, bom: true, skip_empty_lines: true, trim: true });
  if (rows.length < 1 || rows.length > 200) throw new Error('Use 1–200 people per CSV');
  const { tasks } = await ownerTargets(userId), seen = new Set(), accepted = [], excluded = [];
  for (const [index, row] of rows.entries()) {
    const name = bounded(row.name, 160), title = bounded(row.title, 160), company = bounded(row.company, 250);
    const companyTasks = tasks.filter(task => companyKey(task.company) === companyKey(company));
    const domains = [...new Set(companyTasks.map(task => task.employerDomain))];
    const domain = domains.length === 1 ? domains[0] : null;
    const sourceUrl = domain && sourceLink(row.source_url, domain), kind = kindForTitle(title);
    if (!name || name.includes('@') || !domain || !sourceUrl || kind !== 'recruiter' && kind !== 'hiring_manager') {
      excluded.push({ row: index + 2, reason: 'Requires a target role, mapped India employer, and matching official source or a LinkedIn profile URL' });
      continue;
    }
    const identity = JSON.stringify([domain, normalizedName(name)]);
    if (seen.has(identity)) { excluded.push({ row: index + 2, reason: 'Duplicate in this file' }); continue; }
    seen.add(identity);
    if (!dryRun) await Person.updateOne({ userId, identity }, { $setOnInsert: { userId, identity,
      company: companyTasks[0].company, domain, name, title, kind, sourceUrl, sourceType: 'manual', observedAt: new Date() } }, { upsert: true });
    accepted.push({ name, title, company: companyTasks[0].company, domain, kind, sourceUrl });
  }
  return { dryRun, accepted, excluded };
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

module.exports = { importPeople, discoverApolloPeople };
