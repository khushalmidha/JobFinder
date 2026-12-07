// Real Chromium + built MV3 extension + real temporary MongoDB. Synthetic data only.
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const express = require('express');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const { MongoMemoryServer } = require('mongodb-memory-server');
const { chromium } = require('playwright');
async function main() {
  let mongo, server, context, page;
  const screenshots=path.resolve(__dirname,'../../artifacts');fs.mkdirSync(screenshots,{recursive:true});
  let submissions=0;
  try {
    process.env.JWT_SECRET='synthetic-browser-test-only';process.env.OUTREACH_SENDING_ENABLED='false';
    mongo=await MongoMemoryServer.create();await mongoose.connect(mongo.getUri());
    const Company=require('../models/Company'), Job=require('../models/JobOpening'), Contact=require('../models/Contact');
    const owner=new mongoose.Types.ObjectId();const date=new Date();
    await require('../models/User').create({_id:owner,name:'Synthetic Browser Owner',email:'browser-owner@example.org',passwordHash:'synthetic-not-a-login',role:'admin',smtpConfigs:[{_id:'browser-smtp',name:'Synthetic SMTP',host:'smtp.example.org',port:465,user:'sender@example.org',pass:'synthetic-unused-password'}]});
    const company=await Company.create({name:'Synthetic Demo Employer',domain:'employer.example',careersUrl:'https://employer.example/careers',salaryEvidence:[{role:'Software Engineer I',roleFamily:'software_engineering',level:'entry',experienceMin:0,experienceMax:2,location:'India',indiaEligibility:true,indiaEligibilitySourceUrl:'https://employer.example/jobs/1',salaryBaseMinINR:1600000,salaryBaseMaxINR:1800000,currency:'INR',payPeriod:'year',baseVsCTC:'fixed_base',salarySourceUrl:'https://employer.example/jobs/1',salarySourceType:'official_job',reportedOn:date,lastCheckedAt:date,evidenceConfidence:'high',evidenceExcerpt:'Synthetic browser fixture only: annual fixed base 16–18 LPA'}]});
    await Job.create({companyId:company._id,company:company.name,title:'Software Engineer I',url:'https://employer.example/jobs/1'});
    await Contact.create({userId:owner,companyId:company._id,company:company.name,email:'careers@employer.example',verificationStatus:'publicly_sourced',provenance:[{url:'https://employer.example/careers',provider:'synthetic_fixture',observedAt:date}]});
    let verificationMail = null;
    const app=express();app.use(express.json());app.use('/api/research',require('../routes/research'));
    app.use('/api/auth/email-verification',require('../routes/emailVerification').createRouter({
      config:()=>({enabled:true,configured:true,secret:'synthetic-browser-verification-secret-32',from:'trusted@example.org'}),
      sendCode:async(_config,mail)=>{verificationMail=mail;}
    }));
    app.use('/api/auth',require('../routes/auth'));
    app.use('/api/campaigns',require('../routes/campaigns'));app.use('/api/company-imports',require('../routes/companyImport'));
    app.use('/api/contacts',require('../routes/contact'));app.use('/api/mail',require('../routes/mail'));
    app.use('/api/crm',require('../routes/crm'));app.use('/api/contact-intake',require('../routes/contactIntake'));
    app.use('/api/career-watch',require('../routes/careerWatch'));app.use('/api/upload',require('../routes/upload'));app.use('/api/professional-discovery',require('../routes/professionalDiscovery'));
    await Promise.all(['OutreachCampaign','OutreachDispatch','OutreachRuntime'].map(m=>require(`../models/${m}`).init()));
    app.all('/submitted',(_req,res)=>{submissions++;res.send('Unexpected submission');});
    app.get('/fixture',(_req,res)=>res.type('html').send(`<!doctype html><title>Synthetic form QA</title><h1>Local Workday / Google-style fixture</h1><p>No real employer or applicant data.</p><form action="/submitted"><label>First name <input id="first" data-automation-id="legalNameSection_firstName"></label><label>Expected salary <input id="salary"></label><button type="button" role="combobox" aria-label="Country" aria-controls="countries">Select</button><div id="countries" role="listbox" hidden><div role="option">India</div></div><div role="combobox" aria-label="State" aria-controls="states">Canada</div><div id="states" hidden><div role="option">Karnataka</div></div><label><input id="consent" type="checkbox">I consent to use my email</label><button>Submit application</button></form><script>window.blocked=0;const trigger=document.querySelector('button[role=combobox]');trigger.onclick=()=>{document.querySelector('#countries').hidden=false};document.querySelector('[role=option]').onclick=()=>{trigger.setAttribute('data-value','India');trigger.textContent='India';for(const method of ['submit','requestSubmit']){try{document.querySelector('form')[method]()}catch{window.blocked++}}};</script>`));
    app.get('/one-click-fixture', (_req, res) => res.type('html').send(`<!doctype html>
      <form action="/submitted">
        <label>Degree <select required id="degree"><option value="placeholder" disabled selected>Choose degree</option><option value="btech">B.Tech</option></select></label>
        <div id="dependent"></div>
        <label>Tell us about yourself <textarea id="intro" required></textarea></label>
        <label>Describe a project failure <textarea id="project"></textarea></label>
        <label>Expected salary <input id="salary"></label>
        <button>Submit application</button>
      </form>
      <script>
        document.querySelector('#degree').onchange = () => {
          document.querySelector('#dependent').innerHTML = '<label>College <input id="college"></label>';
        };
      </script>`));
    app.get('/background-fixture', (_req, res) => res.type('html').send(`<!doctype html>
      <h1>Job application</h1>
      <form action="/submitted">
        <div><div><label>Name *</label></div><div><input id="full"></div></div>
        <div><div><label>Phone *</label></div><div><input id="phone" type="tel"></div></div>
        <div><div><label>Degree *</label></div><div><button type="button" id="radix-degree" aria-haspopup="menu" aria-expanded="false">Choose degree</button></div></div>
        <div id="degrees" role="menu" aria-labelledby="radix-degree" hidden></div>
        <div><div><label>Links to your strongest work *</label></div><div><textarea id="work-links"></textarea></div></div>
        <div><div><label>Years of hands-on experience *</label></div><div><input id="years"></div></div>
        <div><div><label>Earliest start date *</label></div><div><button id="date" type="button" aria-haspopup="dialog">Pick a date</button></div></div>
        <button>Submit application</button>
      </form>
      <script>
        const trigger = document.querySelector('#radix-degree');
        trigger.onpointerdown = () => { trigger.setAttribute('aria-expanded', 'true'); window.waiting = true; };
        window.showChoices = () => {
          const box = document.querySelector('#degrees');
          const choice = document.createElement('div');
          choice.setAttribute('role', 'menuitem');
          choice.textContent = 'B.Tech';
          choice.onclick = () => {
            trigger.textContent = 'B.Tech';
            trigger.setAttribute('aria-expanded', 'false');
            box.hidden = true;
            try { trigger.form.requestSubmit(); } catch { window.submitBlocked = true; }
          };
          box.append(choice);
          box.hidden = false;
        };
      </script>`));
    app.get('/approval-fixture', (_req, res) => res.type('html').send(`<!doctype html>
      <form action="/submitted">
        <label>Years of hands-on experience <input id="experience" type="number"></label>
        <div role="group" aria-label="Research areas">
          <button id="vision" type="button" role="checkbox" aria-checked="false"></button><label for="vision">Computer vision</label>
        </div>
        <div role="radiogroup" aria-label="Availability">
          <button id="three" type="button" role="radio" aria-checked="false">3 months</button>
          <button id="six" type="button" role="radio" aria-checked="false">6 months</button>
        </div>
        <div><label>Largest training setup</label><button type="button" id="radix-setup" aria-haspopup="menu" aria-controls="setup" aria-expanded="false">Choose</button></div>
        <div id="setup" role="menu" hidden><div role="menuitem">CPU only</div><div role="menuitem">Single GPU</div></div>
        <div><label>Earliest start date *</label><button type="button" id="calendar" aria-haspopup="dialog" aria-controls="date-dialog">Pick a date</button></div>
        <div id="date-dialog" role="dialog" hidden>
          <button type="button" aria-label="Go to the Next Month" id="next-month">Next</button>
          <div id="calendar-days"><div data-day="2027-01-14"><button type="button">14</button></div></div>
        </div>
        <button>Submit application</button>
      </form>
      <script>
        const el = id => document.getElementById(id);
        el('vision').onclick = () => el('vision').setAttribute('aria-checked', 'true');
        el('six').onclick = () => el('six').setAttribute('aria-checked', 'true');
        el('radix-setup').onpointerdown = () => {
          el('setup').hidden = false;
          el('radix-setup').setAttribute('aria-expanded', 'true');
        };
        const close = () => { el('setup').hidden = true; el('radix-setup').setAttribute('aria-expanded', 'false'); };
        el('setup').onkeydown = event => { if (event.key === 'Escape') close(); };
        el('setup').querySelectorAll('[role=menuitem]').forEach(choice => {
          choice.onclick = () => { el('radix-setup').textContent = choice.textContent; close(); };
        });
        el('calendar').onclick = () => { el('date-dialog').hidden = false; };
        el('next-month').onclick = () => {
          el('calendar-days').querySelector('[data-day]').dataset.day = '2027-02-14';
          el('calendar-days').querySelector('button').onclick = () => {
            el('calendar').textContent = 'February 14th, 2027';
            el('date-dialog').hidden = true;
          };
        };
      </script>`));
    app.get('/internship-form', (req, res) => {
      const seed = req.query.seed === 'yes';
      res.type('html').send(`<!doctype html><title>Internship application</title><h1>Internship application</h1>
        <form action="/submitted">
          <div><label for="address">Full Address</label><input id="address" value="${seed ? '123 Synthetic Road' : ''}"></div>
          <div><label for="town">Home Town</label><input id="town" value="${seed ? 'Test City' : ''}"></div>
          <div><label for="home-state">Home State</label><select id="home-state">
            <option value="">Choose</option><option value="ts" ${seed ? 'selected' : ''}>Test State</option></select></div>
          <div><label for="postcode">Pincode</label><input id="postcode" value="${seed ? '123456' : ''}"></div>
          <div><label for="degree-native">Degree</label><select id="degree-native">
            <option value="">Choose</option><option value="engineering">Bachelor of Technology</option></select></div>
          <div><label for="college-select">College/University</label><select id="college-select">
            <option value="">Choose</option><option value="alpha">Alpha University</option><option value="other">Other</option></select></div>
          <div id="other-wrap"></div>
          <div><label for="stream">Specialization/ Stream</label><input id="stream"></div>
          <div><label for="project-bullets">List key projects in bullet points</label><textarea id="project-bullets"></textarea></div>
          <div><label for="grad">Graduation Year</label><input id="grad"></div>
          <div><label for="gpa">CGPA</label><input id="gpa" type="number" step="any"></div>
          <div><label for="years">Years of Experience</label><input id="years" type="number"></div>
          <div><label for="january">If offered an internship, would you be available to start in January 2027?</label>
            <select id="january"><option value="">Choose</option><option value="y" ${seed ? 'selected' : ''}>Yes</option><option value="n">No</option></select></div>
          <div><label for="march">If offered an internship, would you be available to start in March 2027?</label>
            <select id="march"><option value="">Choose</option><option value="y">Yes</option><option value="n">No</option></select></div>
          <div><label for="intern-cv">Upload Your CV</label><input id="intern-cv" type="file" accept="application/pdf"><p id="cv-name"></p></div>
          <button>Submit application</button>
        </form>
        <script>
          const college = document.getElementById('college-select');
          college.onchange = () => {
            if (college.value === 'other') setTimeout(() => {
              document.getElementById('other-wrap').innerHTML = '<label for="college-other">College/University (if other)</label><input id="college-other">';
            }, 90);
          };
          const file = document.getElementById('intern-cv');
          file.onchange = () => { document.getElementById('cv-name').textContent = file.files[0].name; };
        </script>`);
    });
    const web=path.resolve(__dirname,'../../web/dist');app.use(express.static(web));app.get('/{*splat}',(_req,res)=>res.sendFile('index.html',{root:web}));
    await new Promise(resolve=>{server=app.listen(0,'127.0.0.1',resolve);});const base=`http://127.0.0.1:${server.address().port}`;
    const extensionPath=path.resolve(__dirname,'../../extension/dist');
    context=await chromium.launchPersistentContext('',{channel:'chromium',headless:true,args:[`--disable-extensions-except=${extensionPath}`,`--load-extension=${extensionPath}`],viewport:{width:1440,height:1100}});
    await context.route('**/*',route=>{const url=route.request().url();return url.startsWith(base) || url.startsWith('chrome-extension:') || url.startsWith('data:') ? route.continue() : route.abort();});
    let worker=context.serviceWorkers()[0];if(!worker)worker=await context.waitForEvent('serviceworker',{timeout:20000});
    const extensionId=new URL(worker.url()).host;
    const fixture=await context.newPage();await fixture.goto(base+'/fixture');
    const popup=await context.newPage();await popup.goto(`chrome-extension://${extensionId}/index.html`);
    const result=await popup.evaluate(async({base})=>{
      await chrome.storage.local.set({candidateProfileReviewed:true,candidateProfileVersion:1,candidateProfile:{firstName:'Example',email:'applicant@example.org',location:{country:'India',state:'Karnataka'}}});
      const [tab]=await chrome.tabs.query({url:base+'/fixture'});
      // The document can finish loading before the packaged content module registers its listener.
      const deadline = Date.now() + 10000;
      let preview;
      while (!preview) {
        try { preview = await chrome.tabs.sendMessage(tab.id, {action:'JF_PREVIEW'}, {frameId:0}); }
        catch (error) { if (!/Receiving end does not exist/.test(error.message) || Date.now() >= deadline) throw error; }
        if (!preview) {
          if (Date.now() >= deadline) throw new Error('Initial fixture preview unavailable');
          await new Promise(resolve => setTimeout(resolve, 75));
        }
      }
      const [fill,duplicateFill]=await Promise.all([
        chrome.tabs.sendMessage(tab.id,{action:'JF_FILL'},{frameId:0}),
        chrome.tabs.sendMessage(tab.id,{action:'JF_FILL'},{frameId:0})
      ]);
      return {preview,fill,duplicateFill};
    },{base});
    assert.equal(result.preview.state,'PLAN');assert.equal(result.fill.success,true);assert.equal(result.fill.filledCount,2);
    assert.equal(result.duplicateFill.success,false);
    assert.equal(await fixture.locator('#first').inputValue(),'Example');assert.equal(await fixture.locator('#salary').inputValue(),'');
    assert.equal(await fixture.locator('#consent').isChecked(),false);assert.equal(await fixture.locator('[aria-label="State"]').textContent(),'Canada');
    assert.equal(await fixture.evaluate(()=>window.blocked),2);assert.equal(submissions,0);assert.equal(fixture.url(),base+'/fixture');
    await fixture.screenshot({path:path.join(screenshots,'form-browser-smoke.png'),fullPage:true});
    console.log('PASS: packaged MV3 preview/fill, prefilled preservation, sensitive fields, main-world submit/requestSubmit guards; submissions=0');
    // Exercise actual built React import/review controls, not just normalization helpers.
    await popup.getByText('Edit candidate profile', { exact:true }).click();
    const canonical={identity:{name:'Reviewed Synthetic Applicant',email:'reviewed@example.org',phone:'+919000000001'},education:[{institute:'Synthetic University',degree:'B.Tech',branch:'Computer Science',cgpa:8.8,end:'2027-07'}],preferences:{work_authorization:'TODO'},links:{github:'https://github.example/synthetic-profile'},projects:[{name:'Synthetic Ranking',one_line:'Built a ranking fixture using Python'}]};
    await popup.getByLabel('Import resume profile JSON').setInputFiles({name:'synthetic-profile.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(canonical))});
    await popup.getByText('Imported locally. Review the facts and save before filling.',{exact:true}).waitFor();
    assert.equal((await popup.evaluate(()=>chrome.storage.local.get('candidateProfileReviewed'))).candidateProfileReviewed,false);
    await popup.getByRole('button',{name:'Save reviewed profile',exact:true}).click();
    await popup.getByText('Confirm the profile facts before saving.',{exact:true}).waitFor();
    await popup.getByLabel('I reviewed these facts against my selected resume.').check();
    await popup.getByRole('button',{name:'Save reviewed profile',exact:true}).click();
    await popup.getByText('Profile saved locally. Preview the current step.',{exact:true}).waitFor();
    const reviewed=await popup.evaluate(()=>chrome.storage.local.get(['candidateProfile','candidateProfileReviewed','candidateProfileVersion']));
    assert.equal(reviewed.candidateProfile.firstName,'Reviewed');assert.equal(reviewed.candidateProfile.preferences.work_authorization,null);assert.equal(reviewed.candidateProfileReviewed,true);
    // The popup is a regular extension tab in headless Chromium. Point its active-tab
    // lookup at the local fixture so the real button and message path can be exercised.
    await fixture.goto(base + '/one-click-fixture');
    await popup.evaluate(async ({ base }) => {
      const query = chrome.tabs.query.bind(chrome.tabs);
      const [target] = await query({ url: base + '/one-click-fixture' });
      chrome.tabs.query = options => options.active ? Promise.resolve([target]) : query(options);
    }, { base });
    await popup.getByRole('button', { name: 'Fill this step', exact: true }).click();
    await popup.getByText(/3 verified fills/).waitFor();
    assert.equal(await fixture.locator('#degree').inputValue(), 'btech');
    assert.equal(await fixture.locator('#college').inputValue(), 'Synthetic University');
    assert.equal(await fixture.locator('#salary').inputValue(), '');
    assert.match(await fixture.locator('#intro').inputValue(), /Synthetic University/);
    await popup.evaluate(() => {
      Object.defineProperty(globalThis, 'LanguageModel', { configurable: true, value: {
        async create() {
          return {
            async prompt(payload) {
              const input = JSON.parse(payload);
              if (input.question !== 'Describe a project failure' || payload.includes('reviewed@example.org') ||
                  input.resumeDetails.supportingEvidence[0]?.text !== 'Built a ranking fixture using Python') {
                throw new Error('Incorrect AI draft evidence');
              }
              return 'I built a ranking fixture using Python.';
            },
            destroy() {}
          };
        }
      } });
    });
    await popup.getByLabel('Answer: Describe a project failure', { exact: true }).locator('../..')
      .getByRole('button', { name: 'Draft with AI', exact: true }).click();
    await popup.getByLabel('Built a ranking fixture using Python', { exact: true }).check();
    await popup.getByRole('button', { name: 'Draft with Chrome AI', exact: true }).click();
    assert.equal(await popup.getByLabel('Review written answer').inputValue(), 'I built a ranking fixture using Python.');
    assert.equal(await fixture.locator('#project').inputValue(), '');
    await popup.getByRole('button', { name: 'Approve & fill this question', exact: true }).click();
    await fixture.waitForFunction(() => document.querySelector('#project').value === 'I built a ranking fixture using Python.');
    assert.equal(submissions, 0);
    console.log('PASS: one-click popup, dependent field re-scan and reviewed resume draft; submissions=0');
    await popup.evaluate(async()=>{const [tab]=await chrome.tabs.query({active:true,currentWindow:true});await chrome.tabs.sendMessage(tab.id,{action:'JF_PREVIEW'},{frameId:0});});
    await popup.getByLabel('Candidate profile JSON').fill(JSON.stringify({...canonical,identity:{...canonical.identity,name:'Edited Synthetic Applicant'}},null,2));
    assert.equal((await popup.evaluate(()=>chrome.storage.local.get('candidateProfileReviewed'))).candidateProfileReviewed,false);
    const changed=await popup.evaluate(async()=>{const [tab]=await chrome.tabs.query({active:true,currentWindow:true});return chrome.tabs.sendMessage(tab.id,{action:'JF_FILL'},{frameId:0});});
    assert.equal(changed.success,false);assert.match(changed.error,/Profile changed/);assert.equal(submissions,0);
    console.log('PASS: actual MV3 JSON file import, mandatory fact review, canonical save and edit invalidation; submissions=0');
    const first = await context.newPage();
    const second = await context.newPage();
    await popup.evaluate(() => chrome.storage.local.set({ candidateProfileReviewed:true }));
    await Promise.all([first.goto(base + '/background-fixture?first'), second.goto(base + '/background-fixture?second')]);
    const popupUrl = `chrome-extension://${extensionId}/index.html`;
    const firstPopup = await context.newPage();
    const secondPopup = await context.newPage();
    await Promise.all([firstPopup.goto(popupUrl), secondPopup.goto(popupUrl)]);
    const startFill = (ui, url) => ui.evaluate(async url => {
      const [tab] = await chrome.tabs.query({ url });
      return chrome.tabs.sendMessage(tab.id, { action: 'JF_START_FILL' }, { frameId: 0 });
    }, url);
    async function openToolbar(form, ui) {
      await form.bringToFront();
      await ui.evaluate(() => chrome.action.openPopup());
      await form.locator('[data-jobfinder-ui]').waitFor();
    }
    assert.equal(await first.locator('[data-jobfinder-ui]').count(), 0);
    assert.equal(await second.locator('[data-jobfinder-ui]').count(), 0);
    await openToolbar(first, firstPopup);
    await first.getByRole('button', { name: 'Dismiss Smart Apply' }).click();
    assert.equal(await first.locator('[data-jobfinder-ui]').count(), 0);
    await openToolbar(first, firstPopup);
    await first.getByRole('button', { name: 'Fill this form', exact: true }).click();
    await first.getByText('Smart Apply · Filling', { exact: true }).waitFor();
    await first.getByText(/2 of 6 fields checked.*Degree/).waitFor();
    const meter = first.getByRole('progressbar', { name: 'Smart Apply · Filling' });
    assert.equal(await meter.getAttribute('value'), '2');
    assert.equal(await meter.getAttribute('max'), '6');
    assert.equal(await second.getByText('Smart Apply · Filling', { exact: true }).count(), 0);
    await firstPopup.close();
    const startedSecond = await startFill(secondPopup, second.url());
    assert.equal(startedSecond.running, true);
    await secondPopup.close();
    for (const form of [first, second]) {
      await form.waitForFunction(() => window.waiting);
      assert.equal(await form.locator('#full').inputValue(), 'Reviewed Synthetic Applicant');
      assert.notEqual(await form.locator('#phone').inputValue(), '');
      await form.evaluate(() => window.showChoices());
    }
    const recoveredPopup = await context.newPage();
    await recoveredPopup.goto(popupUrl);
    for (const form of [first, second]) {
      await form.waitForFunction(() => document.querySelector('#radix-degree').textContent === 'B.Tech');
      await form.waitForFunction(() => window.submitBlocked);
      const status = await recoveredPopup.evaluate(async url => {
        const [tab] = await chrome.tabs.query({ url });
        for (let attempt = 0; attempt < 20; attempt++) {
          const result = await chrome.tabs.sendMessage(tab.id, { action: 'JF_STATUS' }, { frameId: 0 });
          if (!result.running) return result;
          await new Promise(resolve => setTimeout(resolve, 50));
        }
        throw new Error('Background fill never completed');
      }, form.url());
      assert.equal(status.result.filledCount, 4);
      assert.equal(status.result.needsReviewCount, 2);
      assert.equal(await form.locator('#work-links').inputValue(), 'https://github.example/synthetic-profile');
      assert.equal(await form.locator('#years').inputValue(), '');
      assert.equal(await form.locator('#date').textContent(), 'Pick a date');
      await form.getByText('Fill done · Review needed', { exact: true }).waitFor();
      await form.getByText('4 filled · 0 already entered · 2 to review').waitFor();
      assert.equal(await form.getByRole('progressbar').count(), 0);
    }
    await second.bringToFront();
    await first.bringToFront();
    await first.getByRole('button', { name: 'Dismiss Smart Apply' }).click();
    await openToolbar(first, recoveredPopup);
    await first.getByRole('button', { name: 'Fill again' }).waitFor();
    await first.getByText('Fill done · Review needed', { exact: true }).waitFor();
    await first.getByRole('button', { name: 'Go to first field' }).click();
    assert.equal(await first.locator('#years').evaluate(el => el === document.activeElement), true);
    const toolsPage = context.waitForEvent('page');
    await first.getByRole('button', { name: 'Profile & tools' }).click();
    const boundTools = await toolsPage;
    await boundTools.getByRole('button', { name: 'Preview only' }).waitFor();
    const boundUrl = await boundTools.evaluate(async () => {
      const tabId = Number(new URLSearchParams(location.hash.slice(1)).get('tab'));
      return (await chrome.tabs.get(tabId)).url;
    });
    assert.equal(boundUrl, first.url());
    await second.bringToFront();
    await boundTools.getByRole('button', { name: 'Preview only' }).click();
    await boundTools.getByText(/Preview · 0 verified fills/).waitFor();
    await boundTools.close();
    assert.equal(submissions, 0);
    await Promise.all([first.close(), second.close(), recoveredPopup.close()]);
    console.log('PASS: per-tab progress bar, persistent result after tab switches, Binary-style controls and zero submits');
    const approval = await context.newPage();
    await approval.goto(base + '/approval-fixture');
    const approvalPopup = await context.newPage();
    approvalPopup.setDefaultTimeout(8000);
    await approvalPopup.goto(popupUrl);
    await approvalPopup.evaluate(async url => {
      const query = chrome.tabs.query.bind(chrome.tabs);
      const [target] = await query({ url });
      chrome.tabs.query = options => options.active ? Promise.resolve([target]) : query(options);
    }, approval.url());
    await approvalPopup.getByRole('button', { name: 'Preview only', exact: true }).click();
    const row = title => approvalPopup.getByRole('listitem').filter({ has: approvalPopup.getByText(title, { exact: true }) });
    const approve = async (title, value, type) => {
      const item = row(title);
      const field = item.getByLabel(`Answer: ${title}`, { exact: true });
      if (type === 'date') await field.fill(value);
      else await field.selectOption(value);
      await item.getByRole('button', { name: 'Approve, remember & fill' }).click();
      await item.getByRole('button', { name: 'Approve, remember & fill' }).waitFor({ state: 'hidden' });
      await approvalPopup.getByText(/1 verified fills/).waitFor();
    };
    const menu = row('Largest training setup');
    await menu.getByRole('button', { name: 'Read choices from form' }).click();
    assert.equal(await approval.locator('#radix-setup').textContent(), 'Choose');
    await approve('Largest training setup', 'Single GPU');
    assert.equal(await approval.locator('#radix-setup').textContent(), 'Single GPU');
    await approve('Research areas — Computer vision', 'Yes');
    assert.equal(await approval.locator('#vision').getAttribute('aria-checked'), 'true');
    await approve('Availability', '6 months');
    assert.equal(await approval.locator('#six').getAttribute('aria-checked'), 'true');
    await approve('Earliest start date *', '2027-02-14', 'date');
    assert.equal(await approval.locator('#calendar').textContent(), 'February 14th, 2027');
    assert.equal(await approval.locator('#experience').inputValue(), '');
    await approvalPopup.getByText('Edit candidate profile', { exact: true }).click();
    const zeroExperience = approvalPopup.getByLabel('Use 0 years for experience questions', { exact: true });
    await zeroExperience.click();
    await approvalPopup.getByText('0 years saved for compatible experience questions.', { exact: true }).waitFor();
    assert.equal(await zeroExperience.isChecked(), true);
    await approvalPopup.getByRole('button', { name: 'Fill this step', exact: true }).click();
    await approvalPopup.getByText(/1 verified fills/).waitFor();
    assert.equal(await approval.locator('#experience').inputValue(), '0');
    assert.equal(submissions, 0);
    await Promise.all([approval.close(), approvalPopup.close()]);
    console.log('PASS: real popup approves custom dropdown, checkbox, radio and calendar date after month navigation');
    await context.route('https://binary.so/5vjppCB', route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<!doctype html>
      <title>Research Engineering Intern — Perception &amp; Embodied AI</title>
      <h1>MetaCognition application</h1>
      <form action="/submitted">
        <div><label>Name *</label><input id="name"></div>
        <div><label>Why MetaCognition, and what draws you to connecting perception with memory? *</label><textarea id="motivation"></textarea></div>
        <div><div><label>Which direction would you most like to work on first? *</label></div><div><button id="radix-direction" type="button" aria-haspopup="menu" aria-expanded="false" aria-controls="directions">Choose</button></div></div>
        <div id="directions" role="menu" hidden><div role="menuitem">Perception–memory integration</div><div role="menuitem">Sensor &amp; hardware integration</div></div>
        <div><label>What would you try first in that direction, and why? *</label><textarea id="experiment"></textarea></div>
        <div><div><label>CV / Résumé *</label></div><div><input id="resume-input" type="file" accept=".pdf" hidden><button type="button">Add file</button><span>Accepted formats: .pdf or .docx</span><p id="resume-name"></p></div></div>
        <div><label for="scholar">Google Scholar or publications link</label><input id="scholar" type="url"></div>
        <div><label for="orcid">ORCID profile</label><input id="orcid" type="url"></div>
        <div><label for="academic">Research profile URL</label><input id="academic" type="url"></div>
        <button>Submit</button>
      </form>
      <script>
        const direction = document.getElementById('radix-direction');
        const choices = document.getElementById('directions');
        direction.onpointerdown = () => { direction.setAttribute('aria-expanded', 'true'); choices.hidden = false; };
        choices.querySelectorAll('[role=menuitem]').forEach(choice => choice.onclick = () => {
          direction.textContent = choice.textContent; direction.setAttribute('aria-expanded', 'false'); choices.hidden = true;
          direction.form.setAttribute('aria-hidden', 'true');
          setTimeout(() => direction.form.removeAttribute('aria-hidden'), 180);
        });
        const resume = document.getElementById('resume-input');
        window.attachments = 0;
        resume.onchange = () => {
          window.attachments++;
          document.getElementById('resume-name').textContent = resume.files[0].name;
          try { resume.form.requestSubmit(); } catch { window.resumeSubmitBlocked = true; }
        };
      </script>` }));
    const binary = await context.newPage();
    const binaryPopup = await context.newPage();
    await binaryPopup.goto(popupUrl);
    await binaryPopup.evaluate(async () => {
      const { candidateProfile } = await chrome.storage.local.get('candidateProfile');
      candidateProfile.projects = [{ name: 'Synthetic ranking project', one_line: 'Built retrieval and ranking for a test news feed.' }];
      await chrome.storage.local.set({ candidateProfile });
    });
    await binary.goto('https://binary.so/5vjppCB');
    const fillBinary = async expected => {
      await openToolbar(binary, binaryPopup);
      const result = await startFill(binaryPopup, binary.url());
      assert.equal(result.running, true);
      await binary.waitForFunction(expected => document.querySelector('#experiment').value.includes(expected), expected);
      await binary.getByText('Fill done · Review needed', { exact: true }).waitFor();
      assert.match(await binary.locator('#motivation').inputValue(), /Synthetic ranking project/);
    };
    assert.equal(await binary.locator('#motivation').inputValue(), '');
    await fillBinary('occluder');
    assert.equal(await binary.locator('#radix-direction').textContent(), 'Perception–memory integration');
    await binary.evaluate(() => {
      document.querySelector('form').reset();
      document.querySelector('#radix-direction').textContent = 'Sensor & hardware integration';
    });
    assert.equal(await binary.locator('#experiment').inputValue(), '');
    await fillBinary('inertial data');
    assert.equal(await binary.locator('#radix-direction').textContent(), 'Sensor & hardware integration');
    await binaryPopup.evaluate(async url => {
      const query = chrome.tabs.query.bind(chrome.tabs);
      const [target] = await query({ url });
      chrome.tabs.query = options => options.active ? Promise.resolve([target]) : query(options);
      const send = chrome.tabs.sendMessage.bind(chrome.tabs);
      const execute = chrome.scripting.executeScript.bind(chrome.scripting);
      let first = true;
      window.reinjected = false;
      chrome.tabs.sendMessage = async (tabId, request, options) => {
        if (first && request.action === 'JF_RESUME_TARGET') {
          first = false;
          throw new Error('Could not establish connection. Receiving end does not exist.');
        }
        return send(tabId, request, options);
      };
      chrome.scripting.executeScript = (...args) => { window.reinjected = true; return execute(...args); };
    }, binary.url());
    await binaryPopup.getByText('Attach resume PDF', { exact: true }).click();
    const choose = binaryPopup.getByLabel('Choose reviewed PDF', { exact: true });
    const pdf = { name: 'synthetic-resume.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%%EOF\n') };
    await choose.setInputFiles(pdf);
    await binaryPopup.getByText('Selected synthetic-resume.pdf. Review the file before attaching.', { exact: true }).waitFor();
    assert.equal(await binaryPopup.evaluate(() => window.reinjected), true);
    assert.equal(await binary.evaluate(() => window.attachments), 0);
    await binaryPopup.getByRole('button', { name: 'Attach PDF to this form', exact: true }).click();
    await binaryPopup.getByText('The form shows synthetic-resume.pdf. Check any upload status on the page.', { exact: true }).waitFor();
    assert.equal(await binary.locator('#resume-name').textContent(), pdf.name);
    assert.equal(await binary.evaluate(() => window.resumeSubmitBlocked), true);
    assert.match(await binary.locator('#experiment').inputValue(), /inertial data/);
    await choose.setInputFiles(pdf);
    await binaryPopup.getByText('Selected synthetic-resume.pdf. Review the file before attaching.', { exact: true }).waitFor();
    await binaryPopup.getByRole('button', { name: 'Attach PDF to this form', exact: true }).click();
    await binaryPopup.getByText('This form already shows a resume. Check its filename before replacing it.', { exact: true }).waitFor();
    assert.equal(await binary.evaluate(() => window.attachments), 1);
    await binaryPopup.getByRole('button', { name: 'Use this PDF for future fills', exact: true }).click();
    await binaryPopup.getByText('synthetic-resume.pdf will attach when you start Smart Apply on a compatible form.', { exact: true }).waitFor();
    const scholar = 'https://scholar.google.com/citations?user=SyntheticTest01';
    await binary.locator('#scholar').pressSequentially(scholar + '&hl=en');
    await binary.locator('#scholar').press('Tab');
    await binary.getByText('Profile link saved for future forms.', { exact: true }).waitFor();
    await binary.locator('#orcid').evaluate(el => {
      el.value = 'https://orcid.org/0000-0002-1825-0097';
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const memory = await binaryPopup.evaluate(() => chrome.storage.local.get(['smartApplyLearnedLink:scholar', 'smartApplyLearnedLink:orcid']));
    assert.equal(memory['smartApplyLearnedLink:scholar'].url, scholar);
    assert.equal(memory['smartApplyLearnedLink:orcid'], undefined);
    await binary.close();
    const nextForm = await context.newPage();
    await nextForm.goto('https://binary.so/5vjppCB');
    await openToolbar(nextForm, binaryPopup);
    await nextForm.getByRole('button', { name: 'Fill this form', exact: true }).click();
    await nextForm.getByText('Resume on form: synthetic-resume.pdf', { exact: true }).waitFor();
    assert.equal(await nextForm.locator('#scholar').inputValue(), scholar);
    assert.equal(await nextForm.locator('#academic').inputValue(), scholar);
    assert.equal(await nextForm.locator('#orcid').inputValue(), '');
    assert.equal(await nextForm.evaluate(() => window.attachments), 1);
    assert.equal(submissions, 0);
    await Promise.all([nextForm.close(), binaryPopup.close()]);
    console.log('PASS: clean Binary-style form, cleared draft refill, and experiment matched to the selected direction');
    console.log('PASS: resume selected in the packaged extension, explicit attach, existing-file protection and stale-tab recovery');
    console.log('PASS: default PDF and a manually entered Scholar link reused on a fresh form; synthetic edits ignored');
    const seedForm = await context.newPage();
    const screenshotForm = await context.newPage();
    const formSettings = await context.newPage();
    await seedForm.goto(base + '/internship-form?seed=yes');
    await formSettings.goto(popupUrl);
    await formSettings.evaluate(async url => {
      const query = chrome.tabs.query.bind(chrome.tabs);
      const [target] = await query({ url });
      chrome.tabs.query = options => options.active ? Promise.resolve([target]) : query(options);
    }, seedForm.url());
    await formSettings.getByText('Edit candidate profile', { exact: true }).click();
    await formSettings.getByRole('button', { name: 'Save address and start month from this form' }).click();
    await formSettings.getByText('Saved the populated address fields and any confirmed internship month from this form.', { exact: true }).waitFor();
    await screenshotForm.goto(base + '/internship-form');
    await openToolbar(screenshotForm, formSettings);
    await screenshotForm.getByRole('button', { name: 'Fill this form', exact: true }).click();
    await screenshotForm.getByText('Resume on form: synthetic-resume.pdf', { exact: true }).waitFor();
    for (const [id, expected] of Object.entries({ address: '123 Synthetic Road', town: 'Test City', 'home-state': 'ts',
      postcode: '123456', 'degree-native': 'engineering', 'college-select': 'other', 'college-other': 'Synthetic University',
      stream: 'Computer Science', grad: '2027', gpa: '8.8', years: '0', january: 'y', march: '' })) {
      assert.equal(await screenshotForm.locator('#' + id).inputValue(), expected, id);
    }
    assert.equal(await screenshotForm.locator('#cv-name').textContent(), 'synthetic-resume.pdf');
    assert.match(await screenshotForm.locator('#project-bullets').inputValue(), /^• Synthetic ranking project:/);
    assert.equal(submissions, 0);
    await Promise.all([seedForm.close(), screenshotForm.close(), formSettings.close()]);
    console.log('PASS: screenshot-style address, degree alias, college Other and dependent field, exact start month, and native CV attach');
    page=await context.newPage();const token=jwt.sign({_id:String(owner)},process.env.JWT_SECRET);
    page.on('pageerror',error=>console.error('Browser page error:',error.message));
    page.on('response',response=>{if(response.url().includes('/api/') && response.status()>=400)console.error('API failed:',response.status(),response.url());});
    await page.addInitScript(value=>localStorage.setItem('token',value),token);
    await page.setViewportSize({width:1440,height:1100});await page.goto(base+'/settings');
    await page.getByRole('heading',{name:'Account email verification',exact:true}).waitFor();
    assert.equal(await page.locator('label').filter({hasText:/^Mobile \/ Phone$/}).locator('..').locator('input').inputValue(),'');
    assert.equal(await page.locator('label').filter({hasText:/^College \/ Institution$/}).locator('..').locator('input').inputValue(),'');
    await page.getByLabel('Send a verification code to my registered account email.',{exact:true}).check();
    await page.getByRole('button',{name:'Send verification code',exact:true}).click();
    await page.getByText(/Open your registered inbox and enter/).waitFor();assert.equal(verificationMail.recipient,'browser-owner@example.org');
    await page.getByLabel('Verification code',{exact:true}).fill(verificationMail.code);await page.getByRole('button',{name:'Verify account email',exact:true}).click();
    await page.getByText('Account email verified. Administrator promotion and company import remain separate controlled actions.',{exact:true}).waitFor();
    assert.equal((await require('../models/User').findById(owner)).emailVerified,true);
    assert.equal(await require('../models/AdminRoleMigration').countDocuments(),0);
    await page.screenshot({path:path.join(screenshots,'account-verification-simulation.png'),fullPage:true});
    console.log('PASS: account email verification Settings UI with synthetic trusted sender, one-use code and no automatic administrator promotion; real verification delivery=0');
    process.env.OUTREACH_SENDING_ENABLED='false';process.env.OUTREACH_WORKER_ENABLED='false';
    const opening = 'https://careers.fixture.example/roles/2027-sde';
    await require('../models/CareerWatchJob').create({
      userId: owner, company: 'Fixture Career', title: '2027 SDE Intern', url: opening,
      location: 'Bengaluru', locationRegion: 'India', profileMatch: true, roleFamily: 'software'
    });
    await Contact.create([
      {userId:owner,company:'fixture career',email:'engineer@fixture.example',contactKind:'engineer'},
      {userId:owner,company:'Fixture Career',email:'campus-recruiter@fixture.example',contactKind:'recruiter',role:'Campus Recruiter'},
      {userId:owner,company:'Fixture Careers Abroad',email:'other-company@fixture.example',contactKind:'recruiter'}
    ]);
    await page.goto(base+'/jobs');
    await page.getByRole('button',{name:'Add job link',exact:true}).click();
    await page.getByLabel('Application URL',{exact:true}).fill('https://forms.gle/SyntheticFixture');
    await page.getByLabel('Original post (optional)',{exact:true}).fill('https://www.linkedin.com/posts/synthetic-fixture');
    await page.getByLabel('Company',{exact:true}).fill('Manual Fixture Employer');
    await page.getByLabel('Job title',{exact:true}).fill('Manual Fixture Internship');
    await page.getByRole('button',{name:'Save job link',exact:true}).click();
    const saved = page.getByRole('article').filter({has:page.getByRole('heading',{name:'Manual Fixture Internship',exact:true})});
    await saved.getByText('Saved link · Eligibility unconfirmed',{exact:true}).waitFor();
    assert.equal(await saved.getByRole('link',{name:'Open application'}).getAttribute('href'),'https://forms.gle/SyntheticFixture');
    await saved.getByRole('button',{name:'Queue for Smart Apply',exact:true}).click();
    await page.getByRole('tab',{name:'Application queue',exact:true}).click();
    await saved.getByText('Waiting for Smart Apply',{exact:true}).waitFor();
    await page.getByText('Import WhatsApp job links',{exact:true}).click();
    await page.getByLabel('WhatsApp messages',{exact:true}).fill('Company: Added from chat\nRole: Campus Intern\nhttps://forms.gle/ChatFixture');
    await page.getByRole('button',{name:'Preview job links',exact:true}).click();
    await page.getByRole('button',{name:'Add 1 to queue',exact:true}).click();
    await page.getByRole('heading',{name:'Campus Intern',exact:true}).waitFor();
    await page.getByRole('button',{name:'Enable automatic Smart Apply'}).click();
    await page.getByRole('button',{name:'Pause automatic Smart Apply'}).waitFor();
    await page.getByRole('heading',{name:'2027 SDE Intern',exact:true}).waitFor();
    await page.goto(base+'/jobs#'+new URLSearchParams({
      sharedApplication:'https://docs.google.com/forms/d/e/web-share/viewform?entry.1=private'
    }));
    await page.getByText('https://docs.google.com/forms/d/e/web-share/viewform',{exact:true}).waitFor();
    await page.getByRole('textbox',{name:'Company for job link 1'}).fill('WhatsApp Web Fixture');
    await page.getByRole('textbox',{name:'Title for job link 1'}).fill('Shared SWE job');
    await page.getByRole('button',{name:'Add 1 to queue',exact:true}).click();
    await page.getByRole('heading',{name:'Shared SWE job',exact:true}).waitFor();
    await page.getByRole('button',{name:'Pause automatic Smart Apply'}).click();
    await page.getByRole('button',{name:'Enable automatic Smart Apply'}).waitFor();
    await saved.getByRole('button',{name:'Mark applied',exact:true}).click();
    await page.getByRole('tab',{name:'Applied',exact:true}).click();
    await saved.getByRole('button',{name:'Undo applied',exact:true}).waitFor();
    await page.getByRole('tab',{name:'Matches',exact:true}).click();
    await page.getByLabel('Role',{exact:true}).selectOption('ai_ml');
    await page.getByText(/No open roles with explicit 2027 eligibility/).waitFor();
    await page.getByLabel('Role',{exact:true}).selectOption('software');
    await page.getByRole('link',{name:'Find contacts for this opening',exact:true}).click();
    await page.getByText('Early-career recruiting',{exact:true}).waitFor();
    assert.deepEqual(await page.locator('table tbody input[type="checkbox"]').evaluateAll(inputs =>
      inputs.map(input => input.getAttribute('aria-label'))), ['Select campus-recruiter@fixture.example','Select engineer@fixture.example']);
    assert.equal(await page.getByPlaceholder('Role (e.g. SDE 1)').inputValue(),'2027 SDE Intern');
    assert.equal(await page.getByPlaceholder('Job ID or Link').inputValue(),opening);
    await page.getByLabel('Select campus-recruiter@fixture.example',{exact:true}).check();
    await page.getByRole('button',{name:'Review outreach draft',exact:true}).click();
    await page.getByText('Compose Batch Outreach',{exact:true}).waitFor();
    assert.equal(await require('../models/OutreachDispatch').countDocuments({userId:owner}),0);
    await page.getByRole('button',{name:'Close outreach draft',exact:true}).click();
    await page.getByRole('link',{name:'All contacts',exact:true}).click();
    await page.getByRole('link',{name:'All contacts',exact:true}).waitFor({state:'detached'});
    console.log('PASS: Jobs links to exact employer, ranks campus recruiting first, and opens an unqueued role-specific draft');
    await Contact.create({userId:owner,company:'Synthetic Opt Out',email:'optout@fixture.example'});
    await require('../models/RecipientSuppression').create({userId:owner,email:'optout@fixture.example',source:'owner_opt_out',reason:'Fixture opted out'});
    await Contact.create([
      {userId:owner,company:'Synthetic Block Alpha',email:'first@gmail.com'},
      {userId:owner,company:'Synthetic Block Beta',email:'second@gmail.com'},
      {userId:owner,company:'Synthetic Block Alpha',email:'third@gmail.com.example'}
    ]);
    require('../controllers/contactController').invalidateContactCache(owner);
    await page.setViewportSize({width:1440,height:1100});await page.goto(base+'/');
    await page.getByLabel('Search contacts',{exact:true}).fill('@gmail.com');
    await page.getByLabel('Select first@gmail.com',{exact:true}).waitFor();
    assert.equal(await page.getByLabel('Select third@gmail.com.example',{exact:true}).count(),0);
    await page.getByText('Select All Filtered',{exact:true}).click();
    await page.getByRole('button',{name:'Block Selected Emails (2)',exact:true}).click();
    await page.getByText('2 selected email(s) blocked. History preserved.',{exact:true}).waitFor();
    await page.getByRole('button',{name:/^Blocked/}).click();
    await page.getByRole('heading',{name:'Synthetic Block Alpha',exact:true}).waitFor();
    await page.getByRole('heading',{name:'Synthetic Block Beta',exact:true}).waitFor();
    assert.equal(await page.getByRole('button',{name:'Unblock first@gmail.com',exact:true}).count(),1);
    await page.reload();await page.getByRole('button',{name:/^Blocked/}).click();
    await page.getByRole('button',{name:'Unblock first@gmail.com',exact:true}).click();
    await page.getByText('1 email(s) unblocked; 0 remain suppressed by other evidence.',{exact:true}).waitFor();
    await page.getByRole('button',{name:/^Unverified/}).click();
    await page.getByRole('button',{name:'Block first@gmail.com',exact:true}).click();
    await page.getByText('1 selected email(s) blocked. History preserved.',{exact:true}).waitFor();
    await page.getByRole('button',{name:/^Blocked/}).click();
    await page.getByLabel('Search contacts',{exact:true}).fill('@gmail.com');await page.getByText('Select All Filtered',{exact:true}).click();
    await page.getByRole('button',{name:'Unblock Selected Emails (2)',exact:true}).click();
    await page.getByText('2 email(s) unblocked; 0 remain suppressed by other evidence.',{exact:true}).waitFor();
    const Suppression=require('../models/RecipientSuppression');assert.equal(await Suppression.countDocuments({userId:owner,source:'owner_block'}),0);
    assert.equal(await Suppression.countDocuments({userId:owner,source:'owner_opt_out'}),1);
    console.log('PASS: actual dashboard domain-suffix selection, bulk block, company grouping, persistent reload, individual unblock/reblock and bulk unblock; opt-out protected; real mail=0');
    await require('../models/User').updateOne({_id:owner},{$set:{blockedCompanies:['ATLASSIAN']}});
    await Contact.create({userId:owner,company:'Atlassian',email:'fixture@atlassian.example'});
    await Contact.create({userId:owner,company:'Gravitontrading',email:'fixture@graviton.example'});
    require('../controllers/contactController').invalidateContactCache(owner);
    await page.goto(base+'/');await page.getByRole('button',{name:/^Blocked/}).click();
    await page.getByRole('heading',{name:'Atlassian',exact:true}).waitFor();await page.getByRole('button',{name:'Unblock company',exact:true}).click();
    await page.getByRole('heading',{name:'Atlassian',exact:true}).waitFor({state:'detached'});
    await page.getByRole('button',{name:/^Unverified/}).click();await page.getByRole('heading',{name:'Atlassian',exact:true}).waitFor();
    await page.getByRole('heading',{name:'Graviton Research Capital',exact:true}).waitFor();
    console.log('PASS: mixed-case Atlassian company unblock through actual browser and canonical Graviton heading; real mail=0');
    const Proof = require('../models/MailboxProof');
    await Contact.create({userId:owner,company:'Verified Employer',email:'recruitment@verified.example',verificationStatus:'vendor_verified',deliverabilityStatus:'valid'});
    await Contact.create({userId:owner,company:'Expired Evidence Employer',email:'jobs@expired.example',verificationStatus:'vendor_verified',deliverabilityStatus:'valid'});
    await Proof.create([
      {userId:owner,email:'recruitment@verified.example',provider:'hunter_verifier',outcome:'valid',expiresAt:new Date(Date.now()+86400000)},
      {userId:owner,email:'jobs@expired.example',provider:'hunter_verifier',outcome:'valid',expiresAt:new Date(Date.now()-86400000)}
    ]);
    require('../controllers/contactController').invalidateContactCache(owner);
    await page.reload();
    await page.getByLabel('Select jobs@expired.example',{exact:true}).waitFor();
    await page.getByRole('button',{name:/^Verified /}).click();
    await page.getByLabel('Select recruitment@verified.example',{exact:true}).waitFor();
    assert.equal(await page.getByLabel('Select jobs@expired.example',{exact:true}).count(),0);
    await page.getByRole('button',{name:/^Unverified /}).click();
    await page.getByLabel('Select jobs@expired.example',{exact:true}).check();
    page.once('dialog',dialog=>dialog.accept());
    await page.getByRole('button',{name:'Mark personally checked',exact:true}).click();
    await page.getByLabel('Select jobs@expired.example',{exact:true}).waitFor({state:'detached'});
    await page.getByRole('button',{name:/^Verified /}).click();
    await page.getByRole('row').filter({hasText:'jobs@expired.example'}).getByText('Personally checked',{exact:true}).waitFor();
    assert.equal(await Proof.countDocuments({userId:owner,email:'jobs@expired.example',expiresAt:{$gt:new Date()}}),0);

    assert.deepEqual(await page.locator('nav a').evaluateAll(links=>links.map(a=>a.getAttribute('href'))),['/jobs','/companies','/','/import']);
    const WatchTask=require('../models/CareerWatchTask');
    await WatchTask.create({userId:owner,company:company.name,domain:'employer.example',employerDomain:'employer.example',
      careersUrl:'https://employer.example/careers',portalStatus:'mapped',state:'failed',lastScannedAt:date,lastError:'Synthetic source error'});
    await WatchTask.create({userId:new mongoose.Types.ObjectId(),company:company.name,domain:'other-owner.example',
      careersUrl:'https://other-owner.example/careers',portalStatus:'mapped',lastScannedAt:date});
    const ResearchLead = require('../models/ProfessionalLead');
    const researchFixture = {company:company.name,domain:'employer.example',kind:'recruiter',
      sourceUrl:'https://employer.example/careers',observedAt:date};
    await ResearchLead.create({...researchFixture,userId:owner,email:'recruiting@employer.example'});
    await ResearchLead.create({...researchFixture,userId:new mongoose.Types.ObjectId(),email:'another-owner@employer.example'});
    await page.goto(base+'/companies?q=Synthetic');
    await page.getByRole('heading',{name:'Companies',exact:true}).waitFor();
    const companyRow = page.getByRole('article').filter({has:page.getByRole('heading',{name:company.name,exact:true})});
    await companyRow.getByText(/Scan had errors/).waitFor();
    assert.equal(await companyRow.getByRole('link',{name:'Careers portal'}).count(),1);
    assert.equal(await companyRow.getByRole('link',{name:'Careers portal'}).getAttribute('href'),'https://employer.example/careers');
    await companyRow.getByText(/16.18 LPA fixed base/).waitFor();
    await companyRow.getByText('Review research evidence',{exact:true}).click();
    await companyRow.getByText('recruiting@employer.example',{exact:true}).waitFor();
    assert.equal(await companyRow.getByText('another-owner@employer.example',{exact:true}).count(),0);
    const selected = companyRow.getByRole('checkbox',{name:'Select recruiting@employer.example'});
    await selected.check();
    assert.equal(await companyRow.getByRole('button',{name:'Save selected to Mails (1)'}).isEnabled(),true);
    await WatchTask.create({userId:owner,company:'Reviewed Portal Fixture',domain:'unmapped-reviewed.invalid',
      careersUrl:'https://unmapped-reviewed.invalid/',portalStatus:'needs_portal_mapping',
      portalReview:{note:'Employer portal unavailable',checkedAt:date,evidenceUrl:'https://example.org/review'}});
    await page.goto(base+'/companies?q=Reviewed%20Portal%20Fixture');
    const reviewedRow=page.getByRole('article').filter({has:page.getByRole('heading',{name:'Reviewed Portal Fixture'})});
    await reviewedRow.getByText('Portal reviewed',{exact:true}).waitFor();
    assert.equal(await reviewedRow.getByRole('link',{name:'Portal evidence'}).getAttribute('href'),'https://example.org/review');
    assert.equal(await reviewedRow.getByRole('link',{name:'Careers portal'}).count(),0);
    await page.getByLabel('Search companies').fill('NoSuchCompanyFixture');
    await page.getByText('No companies match this filter.').waitFor();
    await page.goto(base+'/?q=retained');await page.getByRole('heading',{name:'Contacts by Company',exact:true}).waitFor();
    assert.equal(new URL(page.url()).searchParams.get('q'),'retained');
    assert.equal(await page.getByRole('combobox',{name:'Mail tools'}).count(),0);
    for (const section of ['Verified','Unverified','Blocked'])
      assert.equal(await page.getByRole('button',{name:new RegExp('^'+section+' ')}).count(),1);
    await page.setViewportSize({width:390,height:844});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    assert.equal(await require('../models/MailLog').countDocuments(),0);
    console.log('PASS: three mailbox sections and legacy URL redirects; real mail=0');
    await page.getByText(/Background discovery off/).waitFor();
    await page.getByRole('navigation').getByRole('link',{name:'Import contacts',exact:true}).click();
    await page.getByRole('heading',{name:'Import Contacts',exact:true}).waitFor();
    assert.equal(new URL(page.url()).pathname,'/import');
    assert.equal(await page.getByRole('navigation').getByRole('link',{name:'Import contacts',exact:true}).getAttribute('aria-current'),'page');
    await page.reload();
    await page.getByRole('heading',{name:'AI Magic Paste',exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    await page.getByLabel('Contact file',{exact:true}).setInputFiles({
      name:'contacts.csv',mimeType:'text/csv',buffer:Buffer.from('Company,Email,HR Name,Role,Package\nSynthetic Demo Employer,talent@fixture.example,Sample Person,Recruiter,18 LPA\nSynthetic Demo Employer,TALENT@fixture.example,,,\nSample,remove@fixture.example,,,\n')
    });
    await page.getByRole('button',{name:'Extract from File'}).click();
    await page.getByRole('heading',{name:'Review Sheet Data'}).waitFor();
    await page.getByRole('button',{name:'Remove row 2'}).click();
    assert.equal(await page.getByRole('textbox',{name:'HR Name, row 1'}).inputValue(),'Sample Person');
    assert.equal(await page.getByRole('textbox',{name:'Role, row 1'}).inputValue(),'Recruiter');
    assert.equal(await page.getByRole('textbox',{name:'Package, row 1'}).inputValue(),'18 LPA');
    await page.getByRole('textbox',{name:'Company, row 1'}).fill('Corrected Demo Employer');
    assert.equal(await Contact.exists({userId:owner,email:'talent@fixture.example'}),null);
    process.env.CONTACT_ADMISSION_ENABLED='true';
    try {
      await page.getByRole('button',{name:'Save All 1 Contact',exact:true}).click();
      await page.getByText(/Added 0.+Pending verification 1.+Rejected 0.+Skipped 0/).waitFor();
    } finally {delete process.env.CONTACT_ADMISSION_ENABLED;}
    const Candidate=require('../models/ContactCandidate');
    assert.ok(await Candidate.exists({userId:owner,email:'talent@fixture.example',company:'Corrected Demo Employer'}));
    assert.equal(await Candidate.exists({userId:owner,email:'remove@fixture.example'}),null);

    const xlsx=require('xlsx');
    const workbook=xlsx.utils.book_new();
    xlsx.utils.book_append_sheet(workbook,xlsx.utils.aoa_to_sheet([['Company','Email'],['Legacy Spreadsheet','jobs@legacy.example']]),'People');
    const bytes=xlsx.write(workbook,{bookType:'biff8',type:'buffer'});
    const drop=await page.evaluateHandle(bytes=>{
      const transfer=new DataTransfer();
      transfer.items.add(new File([new Uint8Array(bytes)],'contacts.xls',{type:'application/vnd.ms-excel'}));
      return transfer;
    },[...bytes]);
    await page.getByText('Click to upload or drag and drop',{exact:true}).dispatchEvent('drop',{dataTransfer:drop});
    await page.getByRole('button',{name:'Extract from File'}).click();
    await page.getByRole('heading',{name:'Review Sheet Data'}).waitFor();
    assert.equal(await page.getByRole('textbox',{name:'Email, row 1'}).inputValue(),'jobs@legacy.example');
    await page.getByRole('button',{name:'Clear / Cancel'}).click();

    await page.getByLabel('Force Company (Optional)').fill('Paste Override');
    await page.getByLabel('Paste contact text').fill('careers@fixture.example');
    await page.getByRole('button',{name:'Extract from Text'}).click();
    await page.getByRole('heading',{name:'Review Sheet Data'}).waitFor();
    assert.equal(await page.getByRole('textbox',{name:'Email, row 1'}).inputValue(),'careers@fixture.example');
    assert.equal(await page.getByRole('textbox',{name:'Company, row 1'}).inputValue(),'Paste Override');
    await page.getByRole('button',{name:'Clear / Cancel'}).click();
    const typeFilter=page.getByLabel('Filter by contact type');
    await typeFilter.selectOption('hiring_manager');
    assert.equal(await typeFilter.locator('option:checked').textContent(),'Hiring Manager');
    await page.getByLabel('Paste contact text').fill(
      'Anya, Hiring Manager, anya@fixture.example\n' +
      'Dev, SDE, dev@fixture.example\n' +
      'Campus recruiter, careers@fixture.example\n' +
      'Talent Acquisition, talent-person@fixture.example'
    );
    await page.getByRole('button',{name:'Extract from Text'}).click();
    await page.getByRole('heading',{name:'Review Sheet Data'}).waitFor();
    assert.equal(await typeFilter.inputValue(),'hiring_manager');
    assert.equal(await page.getByRole('textbox',{name:'Email, row 1'}).inputValue(),'anya@fixture.example');
    await typeFilter.selectOption('engineer');
    assert.equal(await page.getByRole('textbox',{name:'Email, row 1'}).inputValue(),'dev@fixture.example');
    await typeFilter.selectOption('role_inbox');
    assert.equal(await page.getByRole('textbox',{name:'Email, row 1'}).inputValue(),'careers@fixture.example');
    await typeFilter.selectOption('hiring_manager');
    assert.equal(await page.getByRole('textbox',{name:'Email, row 1'}).inputValue(),'anya@fixture.example');
    await page.getByRole('combobox',{name:'Contact Type, row 1'}).selectOption('engineer');
    await typeFilter.selectOption('recruiter');
    process.env.CONTACT_ADMISSION_ENABLED='true';
    try {
      await page.getByRole('button',{name:'Save Filtered 1 Contact',exact:true}).click();
      await page.getByText(/Added 0.+Pending verification 1/).waitFor();
    } finally {delete process.env.CONTACT_ADMISSION_ENABLED;}
    assert.ok(await Candidate.exists({userId:owner,email:'talent-person@fixture.example','payload.contactKind':'recruiter'}));
    assert.equal(await Candidate.exists({userId:owner,email:'dev@fixture.example'}),null);
    await typeFilter.selectOption('engineer');
    assert.equal(await page.getByRole('button',{name:'Save Filtered 2 Contacts',exact:true}).count(),1);
    await page.getByRole('button',{name:'Clear / Cancel'}).click();
    await page.getByLabel('Paste contact text').fill('careers@fixture.example');
    await page.route('**/api/upload/parse-text',route=>route.abort());
    await page.getByRole('button',{name:'Extract from Text'}).click();
    await page.getByText('Extracted emails from the pasted text using local parsing.').waitFor();
    assert.equal(await page.getByRole('textbox',{name:'Email, row 1'}).inputValue(),'careers@fixture.example');
    console.log('PASS: classic sidebar import, CSV review/edit/remove/save, legacy XLS drag/drop, Magic Paste, and offline parsing');
  } catch(error) {
    if(page){await page.screenshot({path:path.join(screenshots,'browser-failure.png'),fullPage:true}).catch(()=>{});console.error('Synthetic failing page:',await page.locator('body').innerText().catch(()=>''));}
    throw error;
  } finally {
    if(context)await context.close();if(server)await new Promise(resolve=>server.close(resolve));await mongoose.disconnect();if(mongo)await mongo.stop();
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
