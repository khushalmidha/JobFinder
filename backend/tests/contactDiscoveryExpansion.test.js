const { test } = require('node:test');
const assert = require('node:assert/strict');
const { kindForTitle, inferCandidates, extractPeople } = require('../services/professionalPatternService');
const { includeOutreachTargets } = require('../services/outreachTargetCompanies');
const { trackerRow } = require('../services/outreachTrackerService');

test('role discovery covers India recruiting and technical managers; company evidence limits startup leaders', () => {
  for (const title of ['Recruiter', 'University Recruiter', 'Technical Talent Partner', 'HR', 'Graduate Hiring']) assert.equal(kindForTitle(title), 'recruiter');
  for (const title of ['Hiring Manager', 'Engineering Manager', 'Quant Research Manager', 'Head of Engineering', 'SVP, Engineering and India Site Leader'])
    assert.equal(kindForTitle(title), 'hiring_manager');
  assert.equal(kindForTitle('CEO'), null);
  const leader = { '@type': 'Person', name: 'Example Lead', jobTitle: 'VP of Engineering', email: 'example.lead@employer.example',
    worksFor: { url: 'https://employer.example', numberOfEmployees: { maxValue: 25 } }
  };
  const parse = data => extractPeople('<script type="application/ld+json">' + JSON.stringify(data) + '</script>', 'https://employer.example/about', 'employer.example');
  assert.equal(parse(leader)[0].email, leader.email);
  leader.worksFor.numberOfEmployees.maxValue = 150;
  assert.equal(parse(leader).length, 0);
});

test('pattern inference abstains on competing evidence and candidate collisions', () => {
  const sourceUrl = 'https://employer.example/team', domain = 'employer.example';
  const published = [
    { name: 'Anika Rao', email: 'anika.rao@employer.example', sourceUrl },
    { name: 'José Kumar', email: 'jose.kumar@employer.example', sourceUrl }
  ];
  const person = { name: 'Dr. Priya K. Singh', title: 'Engineering Manager', sourceUrl };
  const [candidate] = inferCandidates({ domain, published, people: [person] });
  assert.equal(candidate.email, 'priya.singh@employer.example');
  assert.equal(candidate.inferenceFlag, true);
  assert.equal(inferCandidates({ domain, published, people: [person, { ...person, name: 'Priya G. Singh' }] }).length, 0);
  assert.equal(inferCandidates({ domain, published: [...published, { name: 'Vikram Roy', email: 'vikram_roy@employer.example', sourceUrl }], people: [person] }).length, 0);
  assert.equal(inferCandidates({ domain, published, people: [{ ...person, name: 'P. Singh' }] }).length, 0);
});

test('queue retains existing mapping, uses list priority and does not copy heuristic domain or salary', () => {
  const careersUrl = 'https://existing.example/careers';
  const rows = includeOutreachTargets([{ company: 'Amazon', region: 'India', careersUrl }, { company: 'Existing', region: 'India', careersUrl }]);
  assert.equal(rows.find(row => row.company === 'Amazon').careersUrl, careersUrl);
  assert.equal(rows.find(row => row.company === 'Amazon').outreachPriority, 1);
  assert.equal(rows.find(row => row.company === 'Dailyhunt (VerSe)').careersUrl, undefined);
  assert.equal(rows.find(row => row.company === 'Dailyhunt (VerSe)').priority, 0);
});

test('tracker protects blocked and inferred addresses and keeps replies distinct from verification', () => {
  const contact = { company: 'Employer', email: 'recruiter@employer.example', status: 'reply_received', inferenceFlag: true, lastMailedAt: new Date() };
  const pending = trackerRow(contact, { outcome: 'valid', expiresAt: new Date(0) });
  assert.equal(pending[7], ''); assert.equal(pending[9], 'unverified'); assert.equal(pending[14], 'Yes'); assert.equal(pending[13], null);
  const valid = trackerRow(contact, { outcome: 'valid', expiresAt: new Date('2099-01-01') });
  assert.equal(valid[7], contact.email); assert.equal(valid[9], 'valid');
  const blocked = trackerRow({ ...contact, suppressedAt: new Date() });
  assert.equal(blocked[7], ''); assert.equal(blocked[16], 'Yes');
});
