const test = require('node:test');
const assert = require('node:assert/strict');
const {normalizeDomain,extractEmails,isPublicIP,fetchCompanyEmails}=require('../services/publicEmailDiscovery');
test('only sources employer-domain emails that were actually shown on a public page',()=>{
  const html='<p>Our talent team: <a href="mailto:recruiting@acme.com">Email</a>. Ignore spam@example.org</p>';
  const result=extractEmails(html,'https://acme.com/careers','acme.com');
  assert.deepEqual(result.map(x=>x.email),['recruiting@acme.com']);
  assert.equal(result[0].verification,'publicly_listed_not_mailbox_verified');
});
test('refuses to invent contacts from a name and business domain',()=>{
  assert.deepEqual(extractEmails('<p>Recruiter Jane Doe</p>','https://acme.com/jobs','acme.com'),[]);
});
test('recognizes general inboxes explicitly published for applications and excludes unrelated ones',()=>{
  const {extractProfessionalEmails}=require('../services/publicEmailDiscovery');
  const html='<a href="mailto:hello@acme.com?subject=Application">Apply now</a>'+
    '<p>Send your resume to contact@acme.com.</p>'+
    '<p>For accessibility support, send your resume to info@acme.com.</p>'+
    '<p>Recruitment fraud reporting <a href="mailto:info@acme.com">Apply now</a></p>'+
    '<a href="mailto:info@acme.com">Contact</a>'+
    '<a href="mailto:hello@elsewhere.com">Apply now</a>'+
    '<script>const template = "<a href=\'mailto:info@acme.com\'>Apply now</a>"</script>';
  const rows=extractProfessionalEmails(html,'https://acme.com/careers','acme.com');
  assert.deepEqual(rows.map(row=>row.email),['hello@acme.com','contact@acme.com']);
  assert.ok(rows.every(row=>row.kind==='role_inbox'&&row.applicationContact));
  assert.deepEqual(extractProfessionalEmails(html,'https://acme.com/privacy','acme.com'),[]);
});
test('rejects unrelated domain, no-reply, and unsupported domains',()=>{
  assert.deepEqual(extractEmails('noreply@acme.com jobs@elsewhere.com','https://acme.com','acme.com'),[]);
  assert.equal(normalizeDomain('localhost'),null);
});
test('blocks private, link-local and loopback IP ranges',()=>{
  for(const ip of ['127.0.0.1','10.2.3.4','172.16.9.8','192.168.1.1','169.254.169.254','::1'])
    assert.equal(isPublicIP(ip),false,ip);
  assert.equal(isPublicIP('8.8.8.8'),true);
});

test('checks employer-linked public job boards and filters unrelated or support addresses', async () => {
  const {fetchCompanyEmails}=require('../services/publicEmailDiscovery');
  const seen=[];
  const fetchPage=async url=>{
    seen.push(url);
    if(url.endsWith('/robots.txt'))return {status:200,contentType:'text/plain',text:'User-agent: *\nAllow: /'};
    if(url==='https://acme.com/')return {status:200,contentType:'text/html',text:'<a href="https://careers.acme.com/">Careers</a>'};
    if(url==='https://careers.acme.com/')return {status:200,contentType:'text/html',text:'<a href="https://job-boards.greenhouse.io/acme">Open roles</a>'};
    if(url==='https://boards-api.greenhouse.io/v1/boards/acme/jobs?content=true')return {status:200,contentType:'application/json',text:JSON.stringify({jobs:[
      {absolute_url:'https://job-boards.greenhouse.io/acme/jobs/1',content:'<p>For application questions contact recruiting@acme.com.</p><p>For accessibility accommodations email jobs@acme.com.</p>'},
      {absolute_url:'https://job-boards.greenhouse.io/other/jobs/2',content:'<p>Apply through hiring@acme.com.</p>'}
    ]})};
    return {status:404,contentType:'text/plain'};
  };
  const result=await fetchCompanyEmails('acme.com',{fetchPage,maxRequests:8});
  assert.deepEqual(result.emails.map(row=>row.email),['recruiting@acme.com']);
  assert.equal(result.emails[0].atsEvidence.employerPage,'https://careers.acme.com/');
  assert.equal(result.emails[0].sourceUrl,'https://job-boards.greenhouse.io/acme/jobs/1');
  assert.equal(result.requestsUsed,seen.length);
});


test('robots uses matching user-agent groups, longest path, literal query and wildcard end markers',()=>{
  const {robotsAllows:r}=require('../services/safePublicFetch');
  const rules='User-agent: OtherBot\nDisallow: /\nUser-agent: *\nDisallow: /private\nDisallow: /jobs/*?secret=1$\nAllow: /private/public';
  assert.equal(r(rules,'/careers'),true);
  assert.equal(r(rules,'/private/x'),false);
  assert.equal(r(rules,'/%70rivate/x'),false);
  assert.equal(r(rules,'/private/public/1'),true);
  assert.equal(r(rules,'/jobs/1?secret=1'),false);
  assert.equal(r(rules,'/jobs/1?secret=1&other=2'),true);
  assert.equal(r('User-agent: *\nDisallow: /\nUser-agent: JobFinderResearch\nAllow: /careers','/careers'),true);
  assert.equal(r('User-agent: *\nDisallow: /jobs\nAllow: /jobs','/jobs'),true);
  assert.equal(r('Disallow: /','/careers'),false);
});

test('mapped official careers page gets priority but respects domain and robots scope', async () => {
  const { fetchCompanyEmails } = require('../services/publicEmailDiscovery');
  const mapped = 'https://acme.com/join/team';
  const requested = [];
  const fetchPage = async (url) => {
    requested.push(url);
    if (url.endsWith('/robots.txt')) return {status:200,contentType:'text/plain',text:'User-agent: *\nDisallow: /'};
    return {status:200,contentType:'text/html',text:'<p>Apply by emailing careers@acme.com</p>'};
  };
  const denied = await fetchCompanyEmails('acme.com', { preferredUrl: mapped, fetchPage, maxRequests: 3 });
  assert.deepEqual(denied.emails, []);
  assert.deepEqual(requested, ['https://acme.com/robots.txt']);

  requested.length = 0;
  const approved = async (url) => {
    requested.push(url);
    if (url.endsWith('/robots.txt')) return {status:200,contentType:'text/plain',text:'User-agent: *\nDisallow: /\nAllow: /join/team'};
    return {status:200,contentType:'text/html',text:'<p>Apply by emailing humancapital@acme.com</p>'};
  };
  const allowed = await fetchCompanyEmails('acme.com', { preferredUrl: mapped, fetchPage: approved, maxRequests: 3 });
  assert.deepEqual(requested, ['https://acme.com/robots.txt', mapped]);
  assert.deepEqual(allowed.emails.map(row=>row.email), ['humancapital@acme.com']);
  requested.length = 0;
  await fetchCompanyEmails('acme.com', { preferredUrl: 'https://not-acme.example/careers', fetchPage: approved, maxRequests: 3 });
  assert.deepEqual(requested, ['https://acme.com/robots.txt']);
});

test('generic inboxes published solely for accommodations or fraud reporting are excluded', () => {
  const page = '<p>Request a reasonable accommodation at <a href="mailto:careers@acme.com">careers@acme.com</a>.</p>' +
    '<p>To report a suspicious job offer email jobs@acme.com.</p>' +
    '<li>Contact our careers team at recruitmentenquiries@acme.com.</li>';
  assert.deepEqual(extractEmails(page,'https://acme.com/careers','acme.com').map(row=>row.email),['recruitmentenquiries@acme.com']);
  assert.deepEqual(extractEmails(page+'<p>Apply by sending a CV to careers@acme.com</p>',
    'https://acme.com/careers','acme.com').map(row=>row.email),['recruitmentenquiries@acme.com','careers@acme.com']);
});

test('fraud banners without paragraph markup do not turn a reporting mailbox into a recruiting inbox', () => {
  const banner='<div>If you receive any unauthorized, suspicious or fraudulent offers or interview call, <span>Please write an email to us at hr@acme.com.</span> All official emails use @acme.com.</div>';
  const page=banner+'<p>Join our team by sending a resume to careers@acme.com.</p>';
  assert.deepEqual(extractEmails(page,'https://acme.com/','acme.com').map(row=>row.email),['careers@acme.com']);
});

test('the official Amazon jobs hostname can source an address on the mapped employer domain',async()=>{
 const urls=[];
 const posting='https://www.amazon.jobs/en/jobs/10000001/sde-intern';
 const research=await fetchCompanyEmails('amazon.com',{
  preferredUrl:posting,maxRequests:5,
  fetchPage:async url=>{
   urls.push(url);
   if(url.endsWith('/robots.txt'))return {status:200,contentType:'text/plain',text:'User-agent: *\nAllow: /'};
   return {status:200,contentType:'text/html',text:url===posting?'<p>For hiring questions email campus@amazon.com.</p>':''};
  }
 });
 assert.ok(urls.includes('https://www.amazon.jobs/robots.txt'));
 assert.ok(urls.includes(posting));
 assert.deepEqual(research.emails.map(row=>row.email),['campus@amazon.com']);
 assert.equal(research.emails[0].sourceUrl,posting);
});

test('official www recruiting page is checked when the apex robots endpoint is down',async()=>{
  const {fetchCompanyEmails}=require('../services/publicEmailDiscovery');
  const chosen='https://www.acme.com/join-our-team';
  const requested=[];
  const fetchPage=async url=>{
    requested.push(url);
    if(url==='https://acme.com/robots.txt')return {status:503,contentType:'text/plain',text:''};
    if(url==='https://www.acme.com/robots.txt')return {status:200,contentType:'text/plain',text:'User-agent: *\nDisallow: /\nAllow: /join-our-team'};
    assert.equal(url,chosen);
    return {status:200,contentType:'text/html',text:'<p>To apply, email careers@acme.com</p>'};
  };
  const result=await fetchCompanyEmails('acme.com',{preferredUrl:chosen,fetchPage,maxRequests:3});
  assert.deepEqual(requested,['https://acme.com/robots.txt','https://www.acme.com/robots.txt',chosen]);
  assert.deepEqual(result.emails.map(row=>row.email),['careers@acme.com']);
});
