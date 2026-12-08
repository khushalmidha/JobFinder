import { sendToApplicationTab } from '../utils/applicationTab.js';
import { profileOwner } from '../utils/profileMemory.js';

export const prepareQueueMenu = 'prepare-application-queue';
export const preparationAlarm = 'jobfinder-automatic-preparation';
const automaticReviewTabs = 'jobfinder-automatic-review-tabs';
const deadline = 90000;
const pause = () => new Promise(resolve => setTimeout(resolve, 350));
const manual = reason => ({state:'manual_needed',reason});
let active = false;

function approvedPage(value) {
  const url = new URL(value);
  if (url.protocol!=='https:' || url.port || url.username || url.password) return null;
  const {hostname,pathname} = url;
  if (hostname==='forms.gle' && /^\/[a-z0-9_-]+\/?$/i.test(pathname)) return url;
  if (hostname==='docs.google.com' && /^\/forms\/(?:u\/\d+\/)?d\/(?:e\/)?[\w-]+\/viewform\/?$/.test(pathname)) return url;
  if (['boards.greenhouse.io','job-boards.greenhouse.io','jobs.lever.co','jobs.ashbyhq.com'].includes(hostname) ||
    hostname.endsWith('.myworkdayjobs.com')) return url;
  return null;
}

function expectedPage(original, actual) {
  const destination = approvedPage(actual);
  if (!destination) return false;
  return destination.href.split('#')[0] === original.href.split('#')[0] ||
    original.hostname === 'forms.gle' && destination.hostname === 'docs.google.com';
}

export async function ensurePreparationAlarm() {
  if (!await chrome.alarms.get(preparationAlarm))
    await chrome.alarms.create(preparationAlarm,{periodInMinutes:1});
}

async function availableReviewSlot() {
  const {[automaticReviewTabs]:stored=[]}=await chrome.storage.session.get(automaticReviewTabs);
  const openIds=new Set((await chrome.tabs.query({})).map(tab=>tab.id));
  const openReviewTabs=stored.filter(id=>openIds.has(id));
  await chrome.storage.session.set({[automaticReviewTabs]:openReviewTabs});
  return openReviewTabs.length<3;
}

function tokenEmail(token) {
  try {
    const payload=JSON.parse(atob(token.split('.')[1].replace(/-/g,'+').replace(/_/g,'/')));
    return String(payload.email||'').trim().toLowerCase();
  } catch { return ''; }
}

async function prepare(job, profileBinding) {
  const url = approvedPage(job.url);
  if (!url) return manual('unsupported_host');
  const stopAt = Date.now() + deadline;
  const opened = await chrome.tabs.create({url:url.href,active:false});
  const tabId=opened.id;
  if (profileBinding) {
    const {[automaticReviewTabs]:ids=[]}=await chrome.storage.session.get(automaticReviewTabs);
    await chrome.storage.session.set({[automaticReviewTabs]:[...ids,tabId]});
  }
  const keep = reason => ({...manual(reason),tabId});
  let tab;
  while (Date.now() < stopAt) {
    try { tab = await chrome.tabs.get(opened.id); }
    catch { return manual('tab_closed'); }
    if (tab.status === 'complete' && tab.url && tab.url !== 'about:blank') break;
    await pause();
  }
  if (Date.now() >= stopAt) return keep('browser_timeout');
  if (!expectedPage(url,tab.url)) return keep('different_destination');
  const preparedUrl = tab.url;
  const started = await sendToApplicationTab(tab,{action:'JF_START_FILL',queuePreparation:true,expectedUrl:preparedUrl,profileBinding});
  if (started?.result?.reason === 'sign_in_required') return keep('sign_in_required');
  if (!started?.success || !started.running) return keep('could_not_fill');
  while (Date.now() < stopAt) {
    await pause();
    try { tab = await chrome.tabs.get(opened.id); }
    catch { return manual('tab_closed'); }
    if (tab.url !== preparedUrl) return keep('different_destination');
    const status = await chrome.tabs.sendMessage(opened.id,{action:'JF_STATUS'},{frameId:0});
    if (status?.running) continue;
    const result = status?.result;
    if (!result?.success) return keep('could_not_fill');
    if (!result.fields?.length) return keep('no_fields');
    const counts = {filledCount:result.filledCount||0,reviewCount:result.needsReviewCount||0};
    return result.state==='STOPPED' || counts.reviewCount || result.rescanRequired
      ? {...keep('review_fields'),...counts} : {state:'ready',tabId,...counts};
  }
  void chrome.tabs.sendMessage(opened.id,{action:'JF_STOP'},{frameId:0}).catch(()=>{});
  return keep('browser_timeout');
}

export async function prepareNextApplication(batch = false, automatic = false) {
  if (active) return {success:false,message:'An application is already being prepared in this browser.'};
  active = true;
  try {
    const {token,backendUrl='https://jobfinder.3.90.33.57.sslip.io',candidateProfile,candidateProfileReviewed,candidateProfileVersion} =
      await chrome.storage.local.get(['token','backendUrl','candidateProfile','candidateProfileReviewed','candidateProfileVersion']);
    if (!token) return {success:false,message:'Sign in to JobFinder from Extension Settings first.'};
    if (!candidateProfile || !candidateProfileReviewed) return {success:false,message:'Review and save your candidate profile first.'};
    const backend = new URL(backendUrl);
    if (backend.username || backend.password || (backend.protocol !== 'https:' &&
      !(backend.protocol==='http:' && ['localhost','127.0.0.1'].includes(backend.hostname))))
      return {success:false,message:'Set an HTTPS JobFinder URL in Extension Settings.'};
    let profileBinding;
    if (automatic) {
      const owner=profileOwner(candidateProfile);
      if (!owner || tokenEmail(token)!==owner) return {success:false,message:'Review a profile with the same email as the signed-in JobFinder account.'};
      if (!await availableReviewSlot()) return {success:true,tabs:[]};
      profileBinding={owner,version:candidateProfileVersion};
    }
    async function call(route,body) {
      const response = await fetch(new URL('/api/career-watch/application-queue/'+route,backend),{
        method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},
        body:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(12000)
      });
      if (!response.ok) throw Error('JobFinder did not confirm the queue update.');
      return response.json();
    }
    let ready=0,manualNeeded=0;
    const tabs=[];
    for (let index=0;index<(batch?3:1);index++) {
      const {job}=await call('claim',automatic?{automatic:true}:{});
      if (!job) break;
      let result;
      try { result=await prepare(job,profileBinding); } catch { result=manual('could_not_fill'); }
      const {tabId,...outcome}=result;
      if (tabId) tabs.push({id:tabId,title:job.title});
      await call(encodeURIComponent(job.id)+'/result',{attemptId:job.attemptId,...outcome});
      if (!batch) return {success:true,tabs,message:result.state==='ready'
        ? `${job.title} is ready to review in its browser tab.`
        : `${job.title} needs manual attention. It’s still in Application queue.`};
      if (result.state==='ready') ready++;
      else manualNeeded++;
    }
    return {success:true,tabs,message:ready||manualNeeded?`${ready} ready to review · ${manualNeeded} need manual attention`:
      'No applications are waiting. Open Jobs → Application queue.'};
  } catch (error) {
    return {success:false,message:error.message};
  } finally { active = false; }
}
