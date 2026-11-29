const { test } = require('node:test');
const assert = require('node:assert/strict');
const { companyDirectory } = require('../services/companyCoverageService');

test('company directory separates reported pay and scoped portal attempts', () => {
  const now = new Date('2026-11-30T10:00:00Z');
  const rows = companyDirectory({
    companies: [{ _id:'one', name:'Fixture Engineering', isIndia:true, entryLevelCtcMin:20 }],
    prospects: [
      { _id:'reported', companyId:'one', companyName:'Fixture Engineering', regionGroup:'India',
        raw:{reportedBaseLowLPA:18,reportedBaseHighLPA:21,salarySourceUrl:'https://example.org/pay'} },
      { _id:'ambiguous', companyName:'Fixture Engineering', identityStatus:'conflict', regionGroup:'International_Visa_Research',
        raw:{reportedBaseLowLPA:99} }
    ],
    tasks: [{ _id:'first', company:'Fixture Engineering', portalStatus:'mapped', careersUrl:'https://example.org/careers',
      state:'failed', lastScannedAt:now,lastError:'Fixture error' },
    { _id:'second', company:'Fixture Engineering', portalStatus:'mapped',careersUrl:'https://job-boards.greenhouse.io/fixture',
      lastContactScanAt:now },
    { _id:'pending', company:'Unmapped employer', portalStatus:'needs_portal_mapping',careersUrl:'https://unmapped-abcd.invalid/',portalReview:{note:'No verified portal',checkedAt:now,evidenceUrl:'https://example.org/source'} }],
    contacts:[{_id:{company:'Fixture Engineering',kind:'hiring_manager'},total:2}],
    pending:[{_id:{company:'Fixture Engineering',kind:'recruiter'},total:1}],
    now
  });
  const employer=rows.find(row=>row.id==='one');
  assert.equal(employer.salary.fixedBase,null);
  assert.equal(employer.salary.estimatedBase.low,18);
  assert.equal(employer.salary.ctc.low,20);
  assert.equal(employer.portals.length,2);
  assert.equal(employer.portals[0].lastError,'Fixture error');
  assert.equal(employer.lastContactAt,now);
  assert.equal(employer.contacts.hiring_manager,2);
  assert.equal(employer.pending.recruiter,1);
  assert.equal(rows.find(row=>row.id==='prospect:ambiguous').salary.estimatedBase.low,99);
  const unmapped=rows.find(row=>row.name==='Unmapped employer');
  assert.equal(unmapped.portals.length,0);
  assert.deepEqual(unmapped.portalReview,{note:'No verified portal',checkedAt:now,evidenceUrl:'https://example.org/source'});
});
