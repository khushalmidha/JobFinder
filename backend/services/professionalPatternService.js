const { URL } = require('node:url');

const recruiter = /\b(?:recruit(?:er|ers|ing|ment)|talent acquisition|talent partner|talent sourcer|human resources|hr|early careers|university relations|campus hiring|graduate hiring)\b/i;
const manager = /\b(?:hiring manager|(?:engineering|software|machine learning|applied ai|quant(?:itative)?(?: research| engineering)?) (?:manager|lead|director)|(?:head|director|manager) of (?:engineering|software|machine learning|applied ai|quant(?:itative)?(?: research| engineering)?)|technical lead|team lead)\b/i;
const executive = /\b(?:founder|co-founder|cofounder|ceo|chief executive officer|cto|chief technology officer|(?:vp|vice president)(?: of)? (?:engineering|technology|product|ai))\b/i;
const engineer = /\b(?:software engineer|software developer|sde|backend engineer|frontend engineer|full.?stack engineer|machine learning engineer)\b/i;
const indiaEngineeringLead = /\b(?:svp|vp|(?:senior )?vice president)(?:\s+(?:of|for))?[\s,]+engineering\b[^.]{0,80}\b(?:india site lead(?:er)?|site lead(?:er)? for india)\b/i;

function kindForTitle(title = '', { smallStartup = false } = {}) {
  if (recruiter.test(title)) return 'recruiter';
  if (manager.test(title) || indiaEngineeringLead.test(title)) return 'hiring_manager';
  if (smallStartup && executive.test(title)) return 'hiring_manager';
  return engineer.test(title) ? 'engineer' : null;
}

function nameParts(name) {
  const words = String(name || '').trim().replace(/^(?:(?:mr|mrs|ms|dr|prof)\.?\s+)+/i, '')
    .replace(/(?:,|\s)+(?:ph\.?d\.?|mba|m\.?tech|pmp)\.?$/i, '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().split(/\s+/);
  if (words.length < 2 || words.some(word => !/^(?:[a-z]\.?(?!.)|[a-z]+(?:['’-][a-z]+)*)$/.test(word))) return null;
  const first = words[0], last = words.at(-1);
  if (!/^[a-z]{2,}$/.test(first) || !/^[a-z]{2,}$/.test(last)) return null;
  return { first, last };
}

function employment(person, domain) {
  const organizations = [].concat(person.worksFor || person.affiliation || []);
  return organizations.find(org => {
    try { return new URL(org?.url).hostname.replace(/^www\./, '') === domain; }
    catch { return false; }
  });
}

function smallStartup(organization) {
  const count = organization?.numberOfEmployees;
  const upper = typeof count === 'object' && count !== null ? count.maxValue ?? count.value : count;
  return Number.isInteger(Number(upper)) && Number(upper) > 0 && Number(upper) <= 50;
}

function extractPeople(html, sourceUrl, domain) {
  const result = [];
  function walk(value, depth = 0) {
    if (depth > 12 || !value || typeof value !== 'object') return;
    if (Array.isArray(value)) {
      for (const item of value.slice(0, 200)) walk(item, depth + 1);
      return;
    }
    if ([].concat(value['@type'] || []).includes('Person')) {
      const org = employment(value, domain);
      const name = typeof value.name === 'string' ? value.name.trim() : '';
      const title = typeof value.jobTitle === 'string' ? value.jobTitle.trim() : '';
      const startup = smallStartup(org);
      const kind = kindForTitle(title, { smallStartup: startup });
      if (org && kind && name && name.length <= 160 && title.length <= 160) {
        const email = typeof value.email === 'string' ? value.email.trim().replace(/^mailto:/i, '').toLowerCase() : '';
        result.push({ name, title, kind, sourceUrl, smallStartup: startup, ...(/^[^\s@]+@[^\s@]+$/.test(email) && email.split('@')[1] === domain ? { email } : {}) });
      }
    }
    for (const key of ['@graph', 'employee', 'member', 'author', 'mainEntity']) walk(value[key], depth + 1);
  }
  for (const match of String(html).matchAll(/<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try { walk(JSON.parse(match[1])); } catch { /* Ignore malformed structured data. */ }
  }
  return result.slice(0, 100);
}

const formats = {
  first_last: ({ first, last }) => first + '_' + last,
  first_dot_last: ({ first, last }) => first + '.' + last,
  firstlast: ({ first, last }) => first + last,
  first_initial_last: ({ first, last }) => first[0] + last,
  first: ({ first }) => first
};

function inferCandidates({ people = [], published = [], domain } = {}) {
  const observed = new Map(Object.keys(formats).map(format => [format, new Map()]));
  for (const row of published) {
    const name = nameParts(row.name);
    if (!name || row.inferenceFlag || (!row.sourceUrl && !row.sourceContactId) || row.email?.split('@')[1] !== domain) continue;
    for (const [format, render] of Object.entries(formats)) {
      if (render(name) === row.email.split('@')[0]) observed.get(format).set(name.first + ' ' + name.last, row);
    }
  }
  const patterns = [...observed].filter(([, examples]) => examples.size >= 2);
  // Two independently named addresses must agree on one unambiguous format.
  if (patterns.length !== 1) return [];
  const [pattern, examples] = patterns[0];
  if ([...observed.values()].some(rows => [...rows.keys()].some(identity => !examples.has(identity)))) return [];
  const evidence = [...examples.values()];
  const emails = new Set(published.map(row => row.email));
  const proposed = new Map();
  for (const person of people) {
    const name = nameParts(person.name), kind = kindForTitle(person.title, person);
    if (!name || !kind || !person.sourceUrl || person.email) continue;
    const email = formats[pattern](name) + '@' + domain;
    if (emails.has(email)) continue;
    const previous = proposed.get(email);
    const identity = person.name.normalize('NFKC').trim().toLowerCase();
    if (previous && previous.identity !== identity) proposed.set(email, { identity: null });
    else if (!previous) proposed.set(email, { identity, person, kind });
  }
  return [...proposed].filter(([, entry]) => entry.identity).slice(0, 50).map(([email, { person, kind }]) => ({
    ...person, kind, email, inferenceFlag: true, confidence: 'pattern_inferred_not_verified', verification: 'inferred_unverified',
    pattern, patternEvidence: evidence.map(row => row.sourceContactId
      ? { email: row.email, contactId: row.sourceContactId }
      : { email: row.email, url: row.sourceUrl })
  }));
}

module.exports = { kindForTitle, extractPeople, inferCandidates };
