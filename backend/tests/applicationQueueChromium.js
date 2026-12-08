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
