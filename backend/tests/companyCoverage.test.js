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

test('research counts canonical addresses once and keeps mailbox proof, source data and name evidence separate', () => {
  const now = new Date('2026-12-07T12:00:00.000Z');
  const recent = new Date('2026-12-05T12:00:00.000Z');
  const expiry = new Date('2026-12-10T12:00:00.000Z');
  const older = new Date('2026-08-01T12:00:00.000Z');
  const company = 'Research Fixture';
  const domain = 'fixture.example';
  const sourceUrl = 'https://fixture.example/careers';
  const lead = (email, extra = {}) => ({ _id: email, email, company, domain, kind:'recruiter', sourceUrl,
    sourceType:'official_public_page', observedAt:recent, ...extra });
  const saved = (email, extra = {}) => ({ email, company, contactKind:'recruiter', ...extra });
  const options = {
    companies: [{ _id:'one', name:company, domain, isIndia:true }, { _id:'other', name:'Excluded Employer', domain:'excluded.example' }],
    prospects: [{ _id:'conflict', companyName:company, identityStatus:'conflict' }],
    tasks: [{ _id:'task', company, employerDomain:domain, lastContactScanAt:recent }],
    contacts:[], pending:[], now,
    research: {
      blockedCompanies:['eXcluded Employer'],
      suppression:['Block@fixture.example'],
      leads:[
        lead('public@fixture.example'),lead('checked@fixture.example'),lead('valid@fixture.example'),
        lead('stale@fixture.example',{observedAt:older}),lead('block@fixture.example'),
        lead('bounced@fixture.example'),lead('guess@fixture.example',{inferenceFlag:true}),
        lead('wrong@other.example',{domain:'other.example'}),lead('unavailable@fixture.example')
      ],
      saved:[
        saved('Public@fixture.example',{hrName:'Named Recruiter',role:'Technical Recruiter'}),
        saved('checked@fixture.example',{ownerVerifiedAt:recent}),
        saved('valid@fixture.example'),saved('bounced@fixture.example',{status:'bounced'}),
        saved('expired@fixture.example',{verificationStatus:'vendor_verified'}),
        saved('oldproof@fixture.example',{verificationStatus:'vendor_verified'}),
        saved('someone@excluded.example',{company:'Excluded Employer'})
      ],
      proof:[
        {email:'valid@fixture.example',provider:'hunter_verifier',outcome:'valid',expiresAt:expiry},
        {email:'expired@fixture.example',provider:'hunter_verifier',outcome:'valid',expiresAt:older},
        {email:'OldProof@fixture.example',provider:'hunter_verifier',outcome:'valid',checkedAt:older,expiresAt:expiry},
        {email:'oldproof@fixture.example',provider:'hunter_verifier',outcome:'unknown',checkedAt:recent,expiresAt:expiry},
        {email:'stale@fixture.example',provider:'hunter_verifier',outcome:'valid',checkedAt:recent,expiresAt:expiry},
        {email:'unavailable@fixture.example',provider:'hunter_verifier',outcome:'invalid',expiresAt:expiry}
      ],
      candidates:[{ email:'await@fixture.example',company,state:'pending_verification',payload:{contactKind:'hiring_manager'} }],
      people:[{ company,domain,name:'Example Person',kind:'hiring_manager',sourceUrl,observedAt:recent },
        { company,domain,name:' example person ',kind:'hiring_manager',sourceUrl,observedAt:recent },
        { company,domain,name:'Old Profile',kind:'hiring_manager',sourceUrl,observedAt:older }],
      jobs:[{_id:company,count:2}]
    }
  };
  const summary = companyDirectory(options);
  assert.equal(summary.find(row=>row.id==='one').research.addresses,undefined);
  assert.equal(summary.find(row=>row.id==='other').research.addressCount,0);
  assert.equal(summary.find(row=>row.id==='other').research.state,'blocked');
  assert.equal(summary.find(row=>row.id==='prospect:conflict').research.state,'domain_conflict');
  const [{research}] = companyDirectory({...options,detailsFor:'one'});
  assert.deepEqual(research.counts,{verified:1,personally_checked:1,published:1,inferred:1,unverified:2,pending:1,stale:1});
  assert.equal(research.matchingJobs,2);
  assert.equal(research.peopleCount,1);
  assert.equal(research.roles.hiring_manager.pending,1);
  assert.equal(research.addresses.find(row=>row.email==='public@fixture.example').saved,true);
  assert.equal(research.addresses.find(row=>row.email==='public@fixture.example').sourceUrl,sourceUrl);
  assert.equal(research.addresses.find(row=>row.email==='public@fixture.example').name,'Named Recruiter');
  assert.equal(research.addresses.find(row=>row.email==='public@fixture.example').title,'Technical Recruiter');
});
