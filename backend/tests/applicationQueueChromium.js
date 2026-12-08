const { test }=require('node:test');
const assert=require('node:assert/strict');
const http=require('node:http');
const path=require('node:path');
const { chromium }=require('playwright');

test('alarm prepares a queued page in the background without a click and retains manual work', {timeout:120000}, async()=>{
 const formUrl='https://docs.google.com/forms/d/e/jobfinder-synthetic/viewform';
 const results=[];
 const token='fixture.'+Buffer.from(JSON.stringify({email:'fixture@example.org'})).toString('base64url')+'.fixture';
 let active=true,submits=0,served=0;
 const server=http.createServer(async(request,response)=>{
  let data='';
  for await(const chunk of request)data+=chunk;
  assert.equal(request.headers.authorization,'Bearer '+token);
  response.setHeader('Content-Type','application/json');
  if(request.url.endsWith('/claim')){
   assert.deepEqual(JSON.parse(data),{automatic:true});
   response.end(JSON.stringify({job:active?{id:'fixture',title:'Fixture job',url:formUrl,attemptId:'test-attempt'}:null}));
   active=false;
  } else if(request.url.endsWith('/fixture/result')){
   results.push(JSON.parse(data));response.end('{"saved":true}');
  } else {response.statusCode=404;response.end('{}');}
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const origin='http://127.0.0.1:'+server.address().port;
 const extension=path.resolve(__dirname,'../../extension/dist');
 let context;
 try {
  context=await chromium.launchPersistentContext('',{channel:'chromium',headless:true,
   args:['--disable-extensions-except='+extension,'--load-extension='+extension,'--host-resolver-rules=MAP docs.google.com ~NOTFOUND']});
  await context.route('**/*',route=>{
   const url=route.request().url();
   if(url===formUrl){served++;return route.fulfill({contentType:'text/html',body:`<!doctype html><title>Fixture application</title><form action="/fixture-submit">
    <label>First name <input id="first"></label><label>Verification code <input id="otp" required autocomplete="one-time-code"></label>
    <label>What are you looking for in your next role? What would you like to avoid? (Might include aspects like technologies
       you want to work with, industries you’re interested in, team dynamics, software development practices.) <textarea id="next-role" required></textarea></label>
    <label>Optionally, describe a project that you worked on that you are proud of. It's best if you can describe it from start to
       finish including the motivation and technical details. If you are describing a team effort, please be specific about
       your personal contribution. <textarea id="proud-project"></textarea></label>
    <label>Resume <input id="resume" type="file" accept=".pdf"></label><button type="submit">Submit application</button></form>`});}
   if(url.endsWith('/fixture-submit'))submits++;
   return url.startsWith(origin)||url.startsWith('chrome-extension:')?route.continue():route.abort();
  });
  const worker=context.serviceWorkers()[0]||await context.waitForEvent('serviceworker');
  await worker.evaluate(async ({backendUrl,token})=>chrome.storage.local.set({
   backendUrl,token,candidateProfileReviewed:true,candidateProfileVersion:1,
   candidateProfile:{firstName:'Synthetic',email:'fixture@example.org',
    preferences:{roles:['6-month internship','entry-level SDE'],tracks:['software engineering','AI/ML']},
    projects:[{name:'Fixture Ranker',one_line:'A ranking system for a test news feed.',contribution:'building the test ranking pipeline'}]},
   smartApplyDraftProviders:{enabled:true,gemini:'unused-key'}
  }),{backendUrl:origin,token});
  await worker.evaluate(()=>{
   // Browser-created background tabs can start their first navigation before
   // Playwright attaches its interceptors. Start blank and navigate through the
   // test context so the employer URL is served entirely by the fixture.
   const create=chrome.tabs.create.bind(chrome.tabs);
   chrome.tabs.create=({url,...options})=>create({...options,url:'about:blank'}).then(tab=>new Promise(resolve=>{
    globalThis.queueTestNavigation={url,resolve:()=>resolve(tab)};
   }));
  });
  const opened=context.waitForEvent('page',{timeout:60000});
  await worker.evaluate(async()=>{
   const name='jobfinder-automatic-preparation';
   if(!await chrome.alarms.get(name))throw Error('Missing automatic preparation alarm');
   await chrome.alarms.create(name,{when:Date.now()+500});
  });
  const form=await opened;
  assert.equal(await worker.evaluate(()=>globalThis.queueTestNavigation.url),formUrl);
  await form.goto(formUrl);
  await worker.evaluate(()=>{globalThis.queueTestNavigation.resolve();delete globalThis.queueTestNavigation;});
  for(let wait=0;wait<120&&!results.length;wait++) await new Promise(resolve=>setTimeout(resolve,250));
  assert.deepEqual(await worker.evaluate(async()=>{
   const data=await chrome.storage.session.get('jobfinder-automatic-review-tabs');
   return data['jobfinder-automatic-review-tabs']?.length;
  }),1);
  assert.equal(form.url(),formUrl,JSON.stringify(results));
  assert.equal(results[0]?.reason,'review_fields',JSON.stringify({results,served,title:await form.title(),inputs:await form.locator('input').count()}));
  assert.equal(await form.locator('#first').inputValue(),'Synthetic');
  assert.match(await form.locator('#next-role').inputValue(),/6-month internship or entry-level SDE/);
  assert.match(await form.locator('#proud-project').inputValue(),/Fixture Ranker.*building the test ranking pipeline/);
  assert.equal(await form.locator('#otp').inputValue(),'');
  assert.equal(await form.locator('#resume').evaluate(el=>el.files.length),0);
  assert.equal(submits,0);
  assert.equal(results.length,1);
  assert.equal(results[0].state,'manual_needed');
  assert.equal(typeof results[0].tabId,'undefined');
  assert.ok(results[0].filledCount>=1);
 } finally {
  await context?.close();
  await new Promise(resolve=>server.close(resolve));
 }
});

test('Workday sign-in pauses safely and an extension reload preserves the open form', {timeout:90000},async()=>{
 const url='https://fixture.myworkdayjobs.com/en-US/careers/job/Intern/apply';
 const extension=path.resolve(__dirname,'../../extension/dist');
 const context=await chromium.launchPersistentContext('',{channel:'chromium',headless:true,args:[
  '--disable-extensions-except='+extension,'--load-extension='+extension,
  '--host-resolver-rules=MAP fixture.myworkdayjobs.com ~NOTFOUND'
 ]});
 try {
  let attempts=0;
  await context.route('**/*',route=>{
   if(route.request().url()===url)return route.fulfill({contentType:'text/html',body:`<!doctype html>
    <title>Workday applicant fixture</title><h1>Intern</h1>
    <div id="step"><h2>Sign In</h2><form action="/auth">
     <label>Email <input id="email" type="email"></label>
     <label>Password <input id="password" type="password"></label>
     <button type="submit">Sign In</button></form></div>
    <script>
      window.continueFixture=()=>document.querySelector('#step').innerHTML=
       '<h2>My Information</h2><label>First name <input id="name"></label>' +
       '<label>Entered by applicant <input id="existing" value="Keep my text"></label>';
    </script>`});
   if(route.request().url().endsWith('/auth'))attempts++;
   return /^chrome(?:-extension)?:/.test(route.request().url())?route.continue():route.abort();
  });
  const worker=context.serviceWorkers()[0]||await context.waitForEvent('serviceworker');
  const id=new URL(worker.url()).hostname;
  await worker.evaluate(()=>chrome.storage.local.set({
   candidateProfileReviewed:true,candidateProfileVersion:1,
   candidateProfile:{firstName:'Synthetic',email:'fixture@example.org'}
  }));
  const form=await context.newPage();
  await form.goto(url);
  const openPanel=worker=>worker.evaluate(async url=>{
   const [tab]=await chrome.tabs.query({url});
   for(let attempt=0;attempt<40;attempt++){
    try {
     return await chrome.tabs.sendMessage(tab.id,{action:'JF_SHOW_PANEL',start:true},{frameId:0});
    } catch(error) {
     if(!/Receiving end does not exist/.test(error.message))throw error;
     if(attempt===0)await chrome.scripting.executeScript({
      target:{tabId:tab.id,frameIds:[0]},files:chrome.runtime.getManifest().content_scripts[0].js
     });
     await new Promise(resolve=>setTimeout(resolve,125));
    }
   }
   throw Error('Workday fixture content script never became ready');
  },url);
  assert.equal((await openPanel(worker)).result.reason,'sign_in_required');
  await form.getByText('Smart Apply · Sign in to Workday',{exact:true}).waitFor();
  assert.equal(await form.locator('#email').inputValue(),'');
  assert.equal(await form.locator('#password').inputValue(),'');
  await form.evaluate(()=>window.continueFixture());
  await form.getByRole('button',{name:'Check this step'}).click();
  await form.waitForFunction(()=>document.querySelector('#name').value==='Synthetic');
  await form.getByRole('button',{name:'Fill again'}).waitFor();
  const tabId=await worker.evaluate(async url=>(await chrome.tabs.query({url}))[0].id,url);
  const manager=await context.newPage();
  await manager.goto('chrome://extensions');
  const developerMode=manager.locator('#devMode');
  if(await developerMode.getAttribute('aria-pressed')!=='true')await developerMode.click();
  const item=manager.locator('extensions-item').filter({hasText:'JobFinder Application Assistant'});
  await item.getByRole('button',{name:/reload/i}).click();
  const reconnect=form.getByText('Smart Apply · Reconnect',{exact:true});
  for(let attempt=0;attempt<5&&!await reconnect.isVisible();attempt++){
   await form.getByRole('button',{name:'Fill again'}).click();
   await reconnect.waitFor({timeout:1500}).catch(()=>{});
  }
  await reconnect.waitFor({timeout:3000});
  assert.equal(await form.locator('#existing').inputValue(),'Keep my text');
  const panel=await context.newPage();
  const panelUrl='chrome-extension://'+id+'/index.html#'+new URLSearchParams({tab:String(tabId),origin:new URL(url).origin});
  for(let attempt=0;;attempt++){
   try {await panel.goto(panelUrl);break;}
   catch(error){
    if(attempt===9||!/ERR_BLOCKED_BY_CLIENT/.test(error.message))throw error;
    await new Promise(resolve=>setTimeout(resolve,500));
   }
  }
  await form.locator('#name').fill('');
  await panel.getByRole('button',{name:'Fill this step',exact:true}).click();
  await form.waitForFunction(()=>document.querySelector('#name').value==='Synthetic');
  assert.equal(await form.locator('[data-jobfinder-ui]').count(),1);
  assert.equal(await form.locator('#existing').inputValue(),'Keep my text');
  assert.equal(attempts,0);
 } finally {
  await context.close();
 }
});

test('Workday fills the next manually opened step and leaves employer disclosures for review',{timeout:90000},async()=>{
 const url='https://fixture.myworkdayjobs.com/en-US/careers/job/Intern/apply/applicationQuestions';
 const extension=path.resolve(__dirname,'../../extension/dist');
 const context=await chromium.launchPersistentContext('',{channel:'chromium',headless:true,args:[
  '--disable-extensions-except='+extension,'--load-extension='+extension,
  '--host-resolver-rules=MAP fixture.myworkdayjobs.com ~NOTFOUND'
 ]});
 try {
  await context.route(url,route=>route.fulfill({contentType:'text/html',body:`<!doctype html>
   <title>Workday multi-step fixture</title>
   <div aria-current="step">My Information</div>
   <main><label>First name <input id="first"></label></main>
   <button type="button" id="next">Save and Continue</button>
   <script>
    window.advances=0;
    const advance=document.querySelector('#next');
    advance.onclick=()=>{
     window.advances++;
     document.querySelector('[aria-current]').textContent='Application Questions';
     document.querySelector('main').innerHTML=\`
      <div data-automation-id="formField-degree"><label>Degree</label>
       <button type="button" id="degree" data-automation-id="selectWidget" aria-expanded="false" aria-valuetext="Select One">Select One</button>
       <ul id="degrees" role="listbox" hidden><li id="btech" role="option">Bachelor of Technology</li><li role="option">Other</li></ul>
      </div>
      <label>Home city <input id="city"></label>
      <label>Have you previously been employed by Rolls-Royce?
       <select id="prior"><option value="">Select One</option><option>Yes</option><option>No</option></select>
      </label>
      <label>Do you have a conflict of interest?
       <select id="conflict"><option value="">Select One</option><option>Yes</option><option>No</option></select>
      </label>\`;
     const degree=document.querySelector('#degree');
     degree.onclick=()=>{
      degree.setAttribute('aria-expanded','true');
      document.querySelector('#degrees').hidden=false;
     };
     document.querySelector('#btech').onclick=()=>{
      degree.textContent='Bachelor of Technology';
      degree.setAttribute('aria-valuetext','Bachelor of Technology');
      degree.setAttribute('aria-expanded','false');
      document.querySelector('#degrees').hidden=true;
     };
    };
   </script>`}));
  const worker=context.serviceWorkers()[0]||await context.waitForEvent('serviceworker');
  await worker.evaluate(()=>chrome.storage.local.set({
   candidateProfileReviewed:true,candidateProfileVersion:1,
   candidateProfile:{firstName:'Synthetic',email:'fixture@example.org',degree:'B.Tech',location:{city:'Pune'}}
  }));
  const page=await context.newPage();
  await page.goto(url);
  await worker.evaluate(async url=>{
   const [tab]=await chrome.tabs.query({url});
   await chrome.scripting.executeScript({
    target:{tabId:tab.id,frameIds:[0]},files:chrome.runtime.getManifest().content_scripts[0].js
   });
   for(let attempt=0;attempt<40;attempt++){
    try {return await chrome.tabs.sendMessage(tab.id,{action:'JF_SHOW_PANEL',start:true},{frameId:0});}
    catch(error){
     if(!/Receiving end does not exist/.test(error.message))throw error;
     await new Promise(resolve=>setTimeout(resolve,125));
    }
   }
   throw Error('Workday fixture content script never became ready');
  },url);
  await page.waitForFunction(()=>document.querySelector('#first').value==='Synthetic');
  await page.getByText('Fill done',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Save and Continue'}).click();
  await page.waitForFunction(()=>document.querySelector('#city')?.value==='Pune' &&
    document.querySelector('#degree')?.textContent==='Bachelor of Technology');
  await page.getByText('Fill done · Review needed',{exact:true}).waitFor();
  assert.equal(await page.locator('#prior').inputValue(),'');
  assert.equal(await page.locator('#conflict').inputValue(),'');
  assert.equal(await page.evaluate(()=>window.advances),1);
  await page.getByRole('button',{name:'Go to first field'}).click();
  await page.getByText('Choose the answer for this employer.',{exact:false}).waitFor();
 } finally {
  await context.close();
 }
});
