const Contact = require('../models/Contact');
const Candidate = require('../models/ContactCandidate');
const Lead = require('../models/ProfessionalLead');
const Person = require('../models/ProfessionalResearchPerson');
const Proof = require('../models/MailboxProof');
const Suppression = require('../models/RecipientSuppression');
const Job = require('../models/CareerWatchJob');
const User = require('../models/User');
const { companyKey } = require('./companyIdentityService');
const { allowedDiscoveryDomain, normalizeDomain } = require('./publicEmailDiscovery');
const { permanentContactReason } = require('./campaignService');
const { syntaxDisposition } = require('./smtpConnectivityService');

const kinds = ['recruiter', 'hiring_manager', 'role_inbox'];
const categories = ['verified', 'personally_checked', 'published', 'inferred', 'unverified', 'pending', 'stale'];
const day = 86400000;
const normalizeEmail = value => String(value || '').trim().toLowerCase();
const normalizeName = value => String(value || '').normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');
const safeLink = value => {
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password && !url.port) return url.href;
  } catch { /* Absent or malformed legacy source. */ }
  return null;
};

async function loadResearchRows(owner, now) {
  const filter = { userId: owner };
  const [saved, candidates, leads, people, proof, suppression, jobs, ownerData] = await Promise.all([
    Contact.find(filter).select('email company companyId contactKind hrName role verificationStatus deliverabilityStatus inferenceFlag ownerVerifiedAt provenance vendorStatus hygieneDisposition smtpConnectivity.domainStatus optOutAt suppressedAt repliedAt status').lean(),
    Candidate.find(filter).select('email company payload.companyId payload.contactKind state').lean(),
    Lead.find(filter).select('email company domain kind name title sourceUrl sourceType observedAt inferenceFlag importedToContactAt').lean(),
    Person.find(filter).select('company domain name title kind sourceUrl sourceType observedAt providerPersonId').lean(),
    Proof.find(filter).select('email provider outcome expiresAt checkedAt').sort({ checkedAt: -1, _id: -1 }).lean(),
    Suppression.distinct('email', filter),
    Job.aggregate([
      { $match: { ...filter, profileMatch: true, closedAt: null, appliedAt: null,
        $and: [{ $or: [{ locationRegion: 'India' }, { remoteEligibility: 'india' }] },
          { $or: [{ validThrough: null }, { validThrough: { $gt: now } }] }] } },
      { $group: { _id: '$company', count: { $sum: 1 } } }
    ]),
    User.findById(owner).select('blockedCompanies').lean()
  ]);
  return { saved, candidates, leads, people, proof, suppression, jobs, blockedCompanies: ownerData?.blockedCompanies || [] };
}

function attachResearch(entries, data, now) {
  const blockedCompanies = new Set((data.blockedCompanies || []).map(companyKey));
  const invalid = new Set((data.suppression || []).map(normalizeEmail));
  const latest = new Map();
  for (const receipt of data.proof || []) {
    const email = normalizeEmail(receipt.email);
    const previous = latest.get(email);
    if (!previous || +(new Date(receipt.checkedAt || 0)) > +(new Date(previous.checkedAt || 0))) latest.set(email, receipt);
  }
  for (const [email, receipt] of latest) {
    if (receipt.outcome === 'invalid' && +new Date(receipt.expiresAt) > +now) invalid.add(email);
  }
  for (const contact of data.saved || []) if (permanentContactReason(contact)) invalid.add(normalizeEmail(contact.email));
  for (const candidate of data.candidates || []) {
    if (['confirmed_invalid', 'suppressed'].includes(candidate.state)) invalid.add(normalizeEmail(candidate.email));
  }

  const byCompany = new Map(), byDomain = new Map();
  const add = (index, key, item) => {
    if (!key) return;
    if (!index.has(key)) index.set(key, new Set());
    index.get(key).add(item);
  };
  for (const item of entries.values()) {
    const key = companyKey(item.name);
    const domains = [...new Set([
      ...item.tasks.map(task => task.employerDomain), ...item.companies.map(company => company.domain)
    ].map(normalizeDomain).filter(allowedDiscoveryDomain))];
    item.intelligence = { domains, blocked: blockedCompanies.has(key), conflict: item.id.startsWith('prospect:'),
      mail: new Map(), people: new Map(), matchingJobs: 0 };
    if (item.intelligence.conflict) continue;
    add(byCompany, key, item);
    for (const domain of domains) add(byDomain, domain, item);
  }
  for (const item of entries.values()) {
    const evidence = item.intelligence;
    evidence.conflict ||= evidence.domains.length > 1 || byCompany.get(companyKey(item.name))?.size > 1 ||
      evidence.domains.some(domain => byDomain.get(domain)?.size > 1);
  }
  function match(row, companyId = row.companyId) {
    const domain = normalizeDomain(row.domain);
    const item = companyId ? entries.get(String(companyId)) : [...(byCompany.get(companyKey(row.company)) || [])][0];
    if (!item || item.intelligence.conflict || item.intelligence.blocked) return null;
    if (domain && !item.intelligence.domains.includes(domain)) return null;
    return item;
  }
  for (const job of data.jobs || []) {
    const item = match({ company: job._id });
    if (item) item.intelligence.matchingJobs += job.count;
  }
  const verified = email => {
    const proof = latest.get(email);
    return proof?.provider === 'hunter_verifier' && proof.outcome === 'valid' && +new Date(proof.expiresAt) > +now;
  };
  function put(item, row, kind, category, evidence = {}) {
    const email = normalizeEmail(row.email);
    if (!item || !kinds.includes(kind) || invalid.has(email) || syntaxDisposition(email) !== 'supported') return;
    if (!['pending','stale'].includes(category) && verified(email)) category = 'verified';
    const prior = item.intelligence.mail.get(email);
    const candidate = { email, kind, category, ...evidence };
    if (!prior) { item.intelligence.mail.set(email, candidate); return; }
    const priorStronger = categories.indexOf(prior.category) <= categories.indexOf(category);
    const [stronger, weaker] = priorStronger ? [prior, candidate] : [candidate, prior];
    item.intelligence.mail.set(email, { ...stronger, saved: Boolean(stronger.saved || weaker.saved),
      sourceUrl: stronger.sourceUrl || weaker.sourceUrl, leadId: stronger.leadId || weaker.leadId,
      name: stronger.name || weaker.name, title: stronger.title || weaker.title,
      observedAt: stronger.sourceUrl ? stronger.observedAt : weaker.observedAt });
  }
  for (const lead of data.leads || []) {
    const item = match(lead), url = safeLink(lead.sourceUrl);
    const fresh = +new Date(lead.observedAt) >= +now - (lead.inferenceFlag ? 90 : 30) * day;
    const category = !fresh || !url ? 'stale' : lead.inferenceFlag ? 'inferred' : 'published';
    put(item, lead, lead.kind, category, { name: lead.name, title: lead.title, sourceUrl: url, observedAt: lead.observedAt,
      leadId: category === 'published' && lead.sourceType === 'official_public_page' ? String(lead._id) : null });
  }
  for (const contact of data.saved || []) {
    const personallyChecked = +new Date(contact.ownerVerifiedAt) >= +now - 90 * day;
    const [source] = [...(contact.provenance || [])].filter(entry => safeLink(entry.url)).sort((a,b) => +new Date(b.observedAt) - +new Date(a.observedAt));
    const item = match(contact);
    const existing = item?.intelligence.mail.get(normalizeEmail(contact.email));
    const category = personallyChecked ? 'personally_checked' :
      existing?.category === 'stale' ? 'stale' : contact.inferenceFlag ? 'inferred' : 'unverified';
    const kind = kinds.includes(contact.contactKind) ? contact.contactKind : existing?.kind;
    put(item, contact, kind, category, { name: contact.hrName, title: contact.role, sourceUrl: safeLink(source?.url),
      observedAt: source?.observedAt, saved: true });
  }
  for (const candidate of data.candidates || []) {
    if (!['pending_verification','domain_inconclusive'].includes(candidate.state)) continue;
    put(match(candidate,candidate.payload?.companyId), candidate, candidate.payload?.contactKind, 'pending');
  }
  for (const person of data.people || []) {
    const item = match(person), url = safeLink(person.sourceUrl);
    if (!item || !kinds.includes(person.kind) || !normalizeName(person.name) || !url ||
        !(+new Date(person.observedAt) >= +now - 90 * day)) continue;
    // A redacted Apollo surname is not a complete identity.
    const identity = person.providerPersonId ? 'apollo:' + person.providerPersonId : normalizeName(person.name);
    const current = item.intelligence.people.get(identity);
    if (current && +new Date(current.observedAt) >= +new Date(person.observedAt)) continue;
    item.intelligence.people.set(identity, { id: String(person._id || identity), name: person.name, title: person.title, kind: person.kind,
      sourceUrl: url, sourceType: person.sourceType, observedAt: person.observedAt });
  }
}

function summarizeResearch(item, now, includeDetails) {
  const evidence = item.intelligence;
  const addresses = [...evidence.mail.values()].sort((a,b) => categories.indexOf(a.category) - categories.indexOf(b.category) ||
    a.email.localeCompare(b.email));
  const knownNames = new Set(addresses.map(row => normalizeName(row.name)).filter(Boolean));
  const people = [...evidence.people.values()].filter(row => row.sourceType === 'apollo_discovery' || !knownNames.has(normalizeName(row.name)));
  const count = list => Object.fromEntries(list.map(key => [key, 0]));
  const counts = count(categories);
  const roles = Object.fromEntries(kinds.map(kind => [kind, { ...count(categories), people: 0 }]));
  for (const row of addresses) { counts[row.category]++; roles[row.kind][row.category]++; }
  for (const row of people) roles[row.kind].people++;
  const ready = counts.verified + counts.personally_checked + counts.published + counts.unverified;
  const stamps = item.tasks.flatMap(task => [task.lastContactScanAt]).filter(Boolean);
  const lastScan = stamps.length ? new Date(Math.max(...stamps.map(value => +new Date(value)))) : null;
  const state = evidence.blocked ? 'blocked' : evidence.conflict ? 'domain_conflict' : !evidence.domains.length ? 'needs_domain' :
    !lastScan ? 'unscanned' : +lastScan < +now - 7 * day ? 'stale_scan' : ready ? 'has_contacts' :
    counts.pending || counts.inferred ? 'needs_verification' : 'needs_contacts';
  const result = { domains: evidence.domains, matchingJobs: evidence.matchingJobs, state, counts, roles,
    peopleCount: people.length, addressCount: addresses.length, lastScan };
  if (includeDetails) Object.assign(result, { addresses: addresses.slice(0, 50), people: people.slice(0, 50) });
  return result;
}

module.exports = { loadResearchRows, attachResearch, summarizeResearch };
