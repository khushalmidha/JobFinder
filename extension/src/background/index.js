/**
 * Background Service Worker for JobFinder AI Auto-Apply
 */

import { draftSettingsKey, generateFieldDrafts } from '../utils/fieldDraftProviders.js';
import { antigravityDraft, antigravityStatus } from './antigravityDraft.js';
import { companyCaptureMode, companyCaptureUrl } from '../utils/companyCapture.js';
import { handleSubmissionMemory } from './submissionStore.js';
import { ensurePreparationAlarm, preparationAlarm, prepareNextApplication, prepareQueueMenu } from './applicationQueue.js';

const whatsappJobMenu = 'queue-whatsapp-job-link';
const whatsappOrigin = 'https://web.whatsapp.com';

chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === preparationAlarm) void prepareNextApplication(false,true);
});
chrome.runtime.onStartup.addListener(() => { void ensurePreparationAlarm().catch(() => {}); });

chrome.runtime.onInstalled.addListener(() => {
  void ensurePreparationAlarm().catch(() => {});
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({id:companyCaptureMode,title:'Find company contacts',contexts:['action']});
    chrome.contextMenus.create({id:prepareQueueMenu,title:'Prepare a queued application',contexts:['action']});
    chrome.contextMenus.create({id:whatsappJobMenu,title:'Queue this job link in JobFinder',contexts:['link'],
      documentUrlPatterns:[whatsappOrigin+'/*'],targetUrlPatterns:['https://*/*']});
  });
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === companyCaptureMode) chrome.tabs.create({ url: companyCaptureUrl(tab?.url) });
  if (info.menuItemId === prepareQueueMenu) chrome.tabs.create({url:chrome.runtime.getURL('index.html')+'#mode=application-queue'});
  if (info.menuItemId === whatsappJobMenu) void openSharedJob(info).catch(() => {});
});

async function openSharedJob({pageUrl,linkUrl}) {
  if (new URL(pageUrl).origin !== whatsappOrigin || !linkUrl || linkUrl.length>2048) return;
  const link=new URL(linkUrl);
  if (link.protocol!=='https:' || link.username || link.password) return;
  link.hash='';
  if (['docs.google.com','forms.gle'].includes(link.hostname)) link.search='';
  const {backendUrl='https://jobfinder.3.90.33.57.sslip.io'}=await chrome.storage.local.get('backendUrl');
  const website=new URL('/jobs',backendUrl);
  if (website.protocol!=='https:' || website.username || website.password) return;
  website.hash=new URLSearchParams({sharedApplication:link.href}).toString();
  await chrome.tabs.create({url:website.href});
}

// Message listener for coordinating content script, popup, and backend
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (handleSubmissionMemory(request, sender, sendResponse)) return true;
  if (request.action === 'JF_PREPARE_NEXT' && sender.id === chrome.runtime.id && sender.url?.startsWith(chrome.runtime.getURL(''))) {
    prepareNextApplication(request.batch===true).then(sendResponse, () => sendResponse({success:false,message:'Could not prepare an application.'}));
    return true;
  }
  if (request.action === 'JF_OPEN_TOOLS') {
    if (sender.id !== chrome.runtime.id || !sender.tab?.id || sender.frameId !== 0) return false;
    const binding = new URLSearchParams({ tab: String(sender.tab.id), origin: new URL(sender.url).origin });
    chrome.windows.create({ url: chrome.runtime.getURL('index.html') + '#' + binding, type: 'popup', width: 480, height: 680 })
      .then(() => sendResponse({ success: true }), () => sendResponse({ success: false }));
    return true;
  }
  if (request.action === 'JF_ANTIGRAVITY_STATUS' && sender.id === chrome.runtime.id && sender.url?.startsWith(chrome.runtime.getURL(''))) {
    antigravityStatus().then(ready=>sendResponse({ready}),()=>sendResponse({ready:false}));
    return true;
  }
  if (request.action === 'JF_DRAFT_FIELDS') {
    if (sender.id !== chrome.runtime.id || !sender.tab?.id || sender.frameId !== 0) return false;
    chrome.storage.local.get(draftSettingsKey)
      .then(data => {
        const settings=data[draftSettingsKey];
        return request.background && !settings?.background
          ? {answers:[]} : generateFieldDrafts(settings, request, fetch, antigravityDraft);
      })
      .then(sendResponse, () => sendResponse({ answers: [], errors: ['AI drafts unavailable'] }));
    return true;
  }
  if (request.action === 'JF_GUARD_SUBMIT') {
    if (sender.id !== chrome.runtime.id || !sender.tab?.id || sender.frameId !== 0) return false;
    chrome.scripting.executeScript({ target: { tabId: sender.tab.id, frameIds: [0] }, world: 'MAIN',
      func: (enabled) => {
        const key = '__jobfinderSubmitGuard';
        if (!enabled) { window[key]?.restore(); return { installed: false }; }
        if (window[key]) return { installed: true };
        const restores = []; const seen = new Set();
        function guard(win) {
          if (seen.has(win)) return; seen.add(win);
          const doc = win.document;
          const block = event => event.preventDefault();
          doc.addEventListener('submit', block, true);
          restores.push(() => doc.removeEventListener('submit', block, true));
          for (const name of ['submit', 'requestSubmit']) {
            const proto = win.HTMLFormElement.prototype;
            const original = Object.getOwnPropertyDescriptor(proto, name);
            Object.defineProperty(proto, name, { configurable: true, writable: true, value() { throw new Error('JobFinder: automatic form submission blocked'); } });
            restores.push(() => Object.defineProperty(proto, name, original));
          }
          for (const frame of doc.querySelectorAll('iframe')) { try { if (frame.contentDocument) guard(frame.contentWindow); } catch { /* Cross-origin forms remain manual. */ } }
        }
        const restore = () => { for (const fn of restores.reverse()) fn(); clearTimeout(window[key]?.timer); delete window[key]; };
        try { guard(window); window[key] = { restore, timer: setTimeout(restore, 300000) }; return { installed: true }; }
        catch (error) { restore(); return { installed: false, error: error.message }; }
      }, args: [request.enabled === true]
    }).then(results => sendResponse({ success: request.enabled === true ? !!results[0]?.result?.installed : true }))
      .catch(error => sendResponse({ success: false, error: error.message }));
    return true;
  }
  if (request.action === 'FETCH_OTP') {
    sendResponse({ success: false, error: 'Complete OTP/login challenges manually; Smart Apply pauses for you.' });
    return false;
  }

  if (request.action === 'GENERATE_HUMANOID_ANSWER') {
    handleGenerateAnswer(request)
      .then(res => sendResponse(res))
      .catch(err => sendResponse({ success: false, error: err.message }));
    return true;
  }
});

async function handleGenerateAnswer(request) {
  const { token, backendUrl = 'https://jobfinder.3.90.33.57.sslip.io' } = await chrome.storage.local.get(['token', 'backendUrl']);
  if (!token) {
    return { success: false, error: 'Not logged in' };
  }

  const res = await fetch(`${backendUrl}/api/mail/generate-form-answers`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${token}`
    },
    body: JSON.stringify({
      company: request.company,
      role: request.role,
      question: request.question,
      resumeDetails: request.resumeDetails
    })
  });

  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to generate answer');
  return { success: true, answer: data.answer };
}
