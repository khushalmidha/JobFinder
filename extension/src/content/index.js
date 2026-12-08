import { FormFillSession, collectFields, extractQuestionContext, profileLinkField } from '../utils/formFillerCore.js';

import { createFormNotice } from './formNotice.js';
import { perceptionApplicationDraft } from '../utils/perceptionApplicationDraft.js';
import { resumeAnswerDraft, resumeBulletDraft } from '../utils/resumeAnswerDraft.js';
import { attachReviewedResume, findResumeTarget } from './resumeAttachment.js';
import { readApplicantFormDetails, readSmartApplyPreferences, rememberProfileLink } from '../utils/profileMemory.js';

import { draftFacts, draftQuestion, draftSettingsKey } from '../utils/fieldDraftProviders.js';
import { memoryIdentity } from '../utils/submissionMemory.js';
import { trackSubmissionLearning } from './submissionLearning.js';
import { workdayHost, workdayApplication, workdayStep, waitForNextWorkdayStep } from './workdayStep.js';

const runtimeAvailable = () => Boolean(globalThis.chrome?.runtime?.id && globalThis.chrome?.storage?.local?.get);
const reconnectMessage = 'Click the JobFinder toolbar icon to reconnect Smart Apply on this tab. Your form can stay open.';
const signInMessage = 'Sign in to Workday, then continue to the application questions and run Smart Apply again.';
const authActions = new Set(['JF_PREVIEW','JF_READ_FORM_DETAILS','JF_RESUME_TARGET','JF_ATTACH_RESUME','JF_READ_CHOICES']);

function workdaySignIn() {
  if (!workdayHost(location.hostname)) return false;
  return [...document.querySelectorAll(
    'h1,h2,h3,[role="heading"],[data-automation-id="signInContent"],[data-automation-id="createAccountContent"],input[type="password"]'
  )].some(element => element.checkVisibility() &&
    (element.matches('input[type="password"],[data-automation-id="signInContent"],[data-automation-id="createAccountContent"]') ||
     /^(?:sign\s*in(?:\s+to\s+workday)?|create (?:an? )?account|reset (?:your )?password|forgot (?:your )?password)\s*$/i.test(element.textContent.trim())));
}

const version = chrome.runtime.getManifest().version;
if (window.__JOBFINDER_INJECTED__ !== version) {
  window.__JOBFINDER_INJECTED__ = version;
  document.querySelector('[data-jobfinder-ui]')?.remove();
  const session = new FormFillSession(document, (context, profile, el, committed) => {
    const tailored = perceptionApplicationDraft(context, profile, el, committed);
    if (tailored) return tailored;
    if (context.inputType !== 'textarea') return null;
    const draft = resumeBulletDraft(context, profile) || resumeAnswerDraft(context, profile);
    return draft ? { value: draft.answer, source: draft.sources.join(', ') } : null;
  });
  let fillBusy = false;
  let stopRequested = false;
  let latestRun = null;
  let runUrl = '';
  let runStep = '';
  let waitingForStep = false;
  let progress = null;
  let activeProfile = null;
  const editedLinks = new WeakSet();
  const learnInput = event => {
    const input = event.target;
    if (activeProfile?.rememberLinks && activeProfile.url === location.href && event.isTrusted && input?.tagName === 'INPUT' &&
        profileLinkField(extractQuestionContext(input))) editedLinks.add(input);
  };
  const learnChange = event => {
    const input = event.target;
    if (activeProfile?.url !== location.href || !event.isTrusted || !editedLinks.delete(input)) return;
    const kind = profileLinkField(extractQuestionContext(input));
    if (kind) void rememberProfileLink(kind, input.value, activeProfile.owner).then(saved => {
      if (saved && activeProfile?.url === location.href) notice.feedback('Profile link saved for future forms.');
    }).catch(() => {});
  };
  document.addEventListener('input', learnInput, true);
  document.addEventListener('change', learnChange, true);
  const status = () => ({ success: true, running: fillBusy, result: latestRun, progress });
  function showProgress(current) {
    if (!runtimeAvailable()) { stopRequested = true; session.stop(); showDisconnected(); return; }
    progress = current;
    const checked = current?.total ? `${current.checked} of ${current.total} fields checked` : 'Scanning this form…';
    const label = current?.label?.trim().slice(0, 85);
    notice.show({
      title: 'Smart Apply · Filling',
      phase: 'running',
      text: label ? `${checked} · ${label}` : checked,
      progress: current,
      fresh: !current
    });
  }
  const notice = createFormNotice(
    () => startFill(true, () => {}),
    () => {
      const row = session.rows.find(item => item.element.isConnected &&
        (item.action === 'needs_review' || item.outcome === 'needs_review' || item.decision.type === 'REVIEW_DRAFT'));
      row?.element.scrollIntoView({ block: 'center' });
      row?.element.focus({ preventScroll: true });
      if (row) notice.feedback(row.reason || row.decision.reason || 'Review this answer before continuing.');
    },
    () => { stopRequested = true; session.stop(); },
    async () => {
      if (!runtimeAvailable()) { showDisconnected(); return; }
      try {
        if ((await chrome.runtime.sendMessage({ action: 'JF_OPEN_TOOLS' }))?.success) return;
      } catch { /* Surface an actionable error in the form. */ }
      if (!runtimeAvailable()) showDisconnected();
      else notice.feedback('Could not open profile tools. Try opening Smart Apply from the toolbar.');
    },
    () => { if (runtimeAvailable()) learning.remember(); else showDisconnected(); }
  );
  const learning = trackSubmissionLearning({ isFilling: () => fillBusy, feedback: message => notice.feedback(message) });
  function showDisconnected() {
    notice.feedback('');
    notice.show({title:'Smart Apply · Reconnect',phase:'disconnected',text:reconnectMessage,fresh:true});
  }
  document.addEventListener('click', async event => {
    const application=workdayApplication();
    if (!application || !event.isTrusted || !runtimeAvailable() || fillBusy || waitingForStep ||
        stopRequested || !notice.isOpen() || !latestRun?.success || !runStep) return;
    const button=event.target.closest?.('button,input[type="submit"]');
    const label=(button?.getAttribute('aria-label') || button?.value || button?.textContent || '').trim();
    if (!/^(?:save (?:and|&) continue|next(?: step)?|continue)$/i.test(label)) return;
    const previous=workdayStep();
    const finished=latestRun;
    const cancelled=()=>!runtimeAvailable() || fillBusy || stopRequested || !notice.isOpen() || latestRun!==finished;
    waitingForStep=true;
    try {
      const next=await waitForNextWorkdayStep(previous,application,cancelled);
      if (!next || cancelled() || /^(?:review|voluntary disclosures)$/i.test(next.marker) || workdaySignIn()) return;
      startFill(true,()=>{},true);
    } finally { waitingForStep=false; }
  },true);
  function showSignIn() {
    latestRun={success:false,reason:'sign_in_required',error:signInMessage};
    runUrl=location.href;
    notice.feedback('');
    notice.show({title:'Smart Apply · Sign in to Workday',phase:'sign-in',text:signInMessage,nextAction:'check',fresh:true});
    return latestRun;
  }
  async function loadAnswers(data, url) {
    const response = await chrome.runtime.sendMessage({
      action: 'JF_LOAD_ANSWERS', url, profileVersion: data.candidateProfileVersion
    }).catch(() => null);
    session.submitted = new Map(response?.entries || []);
    session.memoryIdentity = memoryIdentity;
  }
  function startFill(detached, respond, preparation = false, profileBinding = null) {
    if (fillBusy) {
      respond(detached ? status() : { success: false, error: 'Fill already running.' });
      return false;
    }
    if (!runtimeAvailable()) {
      showDisconnected();
      respond({success:false,error:reconnectMessage});
      return false;
    }
    if (workdaySignIn()) {
      const result=showSignIn();
      respond(detached?status():result);
      return false;
    }
    fillBusy = true;
    latestRun = null;
    stopRequested = false;
    const url = location.href;
    learning.arm();
    runUrl = url;
    runStep = workdayApplication() ? workdayStep().signature : '';
    notice.feedback('');
    showProgress(null);
    const run = async () => {
      const data = await readSmartApplyPreferences(detached && !preparation);
      if (profileBinding && (data.owner!==profileBinding.owner || data.candidateProfileVersion!==profileBinding.version))
        throw new Error('The reviewed profile changed before preparation.');
      const start = detached;
      if (!start && (!data.candidateProfileReviewed || session.profileVersion !== data.candidateProfileVersion)) throw new Error('Profile changed; save and preview again.');
      if (!data.candidateProfileReviewed || !data.candidateProfile) throw new Error('Review and save your candidate profile first.');
      const preferences = await chrome.storage.local.get(draftSettingsKey);
      activeProfile = data.owner ? { url, owner: data.owner, rememberLinks: data.rememberLinks } : null;
      if (start) await loadAnswers(data, url);
      if (location.href !== url) throw new Error('The application changed. Open Smart Apply on the current step.');
      session.generated = new Map();
      const guard = await chrome.runtime.sendMessage({ action: 'JF_GUARD_SUBMIT', enabled: true });
      if (!guard?.success) throw new Error('Submission guard unavailable; fill manually.');
      try {
        if (stopRequested) return session.report();
        if (start) {
          session.profileVersion = data.candidateProfileVersion;
          let report = await session.fillStep(data.profile, showProgress);
          const draftSettings=preferences[draftSettingsKey];
          if ((draftSettings?.enabled || draftSettings?.antigravity) && (!preparation || draftSettings.background) &&
              !stopRequested && location.href === url) {
            const targets = session.rows.filter(row => row.action === 'needs_review' &&
              ['WRITTEN_ANSWER', 'UNKNOWN_REQUIRED', 'UNMATCHED_OPTIONAL'].includes(row.decision.type))
              .flatMap(row => {
                const question = draftQuestion(row.context, row.id);
                return question ? [{ row, question }] : [];
              }).slice(0, 12);
            const facts = draftFacts(data.profile);
            if (targets.length && facts.length) {
              notice.feedback('Drafting remaining professional questions…');
              let result;
              try {
                result = await chrome.runtime.sendMessage({ action: 'JF_DRAFT_FIELDS', background: preparation, questions: targets.map(target => target.question), facts });
              } catch { result = { errors: ['AI drafts unavailable'] }; }
              if (stopRequested || location.href !== url) return session.report();
              for (const draft of result?.answers || []) {
                const target = targets.find(item => item.question.id === draft.id);
                if (target) session.generated.set(target.row.context.scope, { value: draft.answer, source: draft.source });
              }
              if (session.generated.size) {
                const prior = new Map(session.rows.filter(row => row.outcome === 'filled').map(row => [row.context.scope, row]));
                report = await session.fillStep(data.profile, showProgress, prior);
              }
              const message = result?.errors?.join(' · ');
              report.aiStatus = session.generated.size ? 'AI drafts inserted for review.' : message || 'AI found no grounded drafts.';
              if (session.generated.size && message && report.needsReviewCount) report.aiStatus += ' ' + message;
            }
          }
          if (data.defaultResume && !stopRequested && location.href === url) {
            let target;
            try { target = findResumeTarget(document); } catch { /* This step may have no accessible resume control. */ }
            if (target) {
              try {
                const result = await attachReviewedResume(document, { ...data.defaultResume, scope: target.scope, url });
                report.resumeStatus = result.visibleFilename ? `Resume on form: ${result.name}` : `Resume selected: ${result.name}. Check upload status.`;
              } catch (error) { report.resumeStatus = error.message; }
            }
          }
          return report;
        }
        return await session.fill(showProgress);
      } finally {
        await chrome.runtime.sendMessage({ action: 'JF_GUARD_SUBMIT', enabled: false });
      }
    };
    const finish = result => {
      latestRun = result;
      fillBusy = false;
      progress = null;
      if (!runtimeAvailable() || /extension context invalidated/i.test(result.error || '')) {
        latestRun={success:false,error:reconnectMessage};
        showDisconnected();
      } else if (result.success) {
        if (result.resumeStatus || result.aiStatus) notice.feedback([result.resumeStatus, result.aiStatus].filter(Boolean).join(' · '));
        const preserved = result.fields.filter(row => row.action === 'preserve' && row.outcome !== 'filled').length;
        const counts = `${result.filledCount} filled · ${preserved} already entered · ${result.needsReviewCount} to review`;
        if (result.state === 'STOPPED') {
          notice.show({ title: 'Smart Apply · Stopped', phase: 'review', text: counts, nextAction: 'fill' });
        } else if (!result.fields.length) {
          notice.show({ title: 'Smart Apply · No fields found', phase: 'review',
            text: 'Open the application form and try again.', nextAction: 'fill' });
        } else {
          notice.show({ title: result.needsReviewCount || result.rescanRequired ? 'Fill done · Review needed' : 'Fill done',
            phase: result.needsReviewCount || result.rescanRequired ? 'review' : 'done',
            text: counts, nextAction: result.needsReviewCount ? 'review' : null });
        }
      } else {
        notice.show({ title: 'Smart Apply · Could not fill', phase: 'error', text: result.error, nextAction: 'fill' });
      }
      if (!detached) respond(latestRun);
    };
    void run().then(
      result => finish({ success: true, ...result }),
      error => finish({ success: false, error: error.message })
    );
    if (detached) { respond(status()); return false; }
    return true;
  }
  chrome.runtime.onMessage.addListener((request, sender, respond) => {
    if (sender.id !== chrome.runtime.id) return false;
    if (authActions.has(request.action) && workdaySignIn()) {
      respond(showSignIn());
      return false;
    }
    if (request.action === 'JF_SHOW_PANEL') {
      if (!fillBusy && workdaySignIn()) {
        showSignIn();
        respond(status());
        return false;
      }
      learning.arm();
      const changedStep=workdayApplication() && runStep && runStep!==workdayStep().signature;
      if (!fillBusy && (request.start || changedStep || !latestRun || latestRun.reason === 'sign_in_required' || runUrl !== location.href)) {
        latestRun = null;
        notice.feedback('');
        notice.show({ title: 'Smart Apply · Ready', phase: 'ready', text: 'Fill this step using your reviewed profile.', nextAction: 'fill' });
        if (request.start) return startFill(true, respond);
      }
      notice.open();
      respond({ success: true });
    } else if (request.action === 'ANALYZE_PAGE') {
      respond({ hasForm: collectFields(document).length > 0, formFieldsCount: collectFields(document).length, title: document.title });
    } else if (request.action === 'JF_STATUS') {
      respond(status());
    } else if (request.action === 'JF_READ_FORM_DETAILS') {
      if (fillBusy) respond({ success: false, error: 'Wait for the current fill to finish.' });
      else respond({ success: true, details: readApplicantFormDetails(document) });
    } else if (request.action === 'JF_PREVIEW') {
      if (fillBusy) { respond({ success: false, error: 'Fill already running.' }); return false; }
      const url = location.href;
      readSmartApplyPreferences().then(async data => {
        if (!data.candidateProfileReviewed || !data.candidateProfile) throw new Error('Review and save your candidate profile first.');
        await loadAnswers(data, url);
        if (location.href !== url) throw new Error('The application changed. Preview the current step.');
        session.profileVersion = data.candidateProfileVersion;
        respond({ success: true, ...session.scan(data.profile) });
      }).catch(error => respond({ success: false, error: error.message }));
      return true;
    } else if (request.action === 'JF_RESUME_TARGET') {
      const url = location.href;
      const readTarget = async () => {
        for (let attempt = 0; ; attempt++) {
          if (location.href !== url) throw new Error('The form changed. Choose the PDF again.');
          try {
            return { success: true, scope: findResumeTarget(document).scope, url };
          } catch (error) {
            if (attempt === 5) throw error;
            await new Promise(resolve => setTimeout(resolve, 120));
          }
        }
      };
      void readTarget().then(respond, error => respond({ success: false, error: error.message }));
      return true;
    } else if (request.action === 'JF_ATTACH_RESUME') {
      if (fillBusy) { respond({ success: false, error: 'Wait for the current fill to finish.' }); return false; }
      fillBusy = true;
      const attach = async () => {
        const guard = await chrome.runtime.sendMessage({ action: 'JF_GUARD_SUBMIT', enabled: true });
        if (!guard?.success) throw new Error('Submission guard unavailable. Use the form’s upload control.');
        try {
          return await attachReviewedResume(document, request);
        } finally {
          await chrome.runtime.sendMessage({ action: 'JF_GUARD_SUBMIT', enabled: false });
        }
      };
      const finish = result => { fillBusy = false; respond(result); };
      void attach().then(finish, error => finish({ success: false, error: error.message }));
      return true;
    } else if (request.action === 'JF_READ_CHOICES') {
      if (fillBusy) { respond({ success: false, error: 'Fill already running.' }); return false; }
      fillBusy = true;
      const read = async () => {
        const data = await readSmartApplyPreferences();
        if (!data.candidateProfileReviewed || !data.candidateProfile) throw new Error('Review and save your candidate profile first.');
        const guard = await chrome.runtime.sendMessage({ action: 'JF_GUARD_SUBMIT', enabled: true });
        if (!guard?.success) throw new Error('Submission guard unavailable. Read the choices directly on the form.');
        try {
          const report = await session.readChoices(request.scope, data.profile);
          session.profileVersion = data.candidateProfileVersion;
          return { success: true, ...report };
        } finally {
          await chrome.runtime.sendMessage({ action: 'JF_GUARD_SUBMIT', enabled: false });
        }
      };
      const finish = result => { fillBusy = false; respond(result); };
      void read().then(finish, error => finish({ success: false, error: error.message }));
      return true;
    } else if (request.action === 'JF_FILL' || request.action === 'JF_START_FILL') {
      if (request.queuePreparation === true && request.expectedUrl !== location.href) {
        respond({ success:false,error:'The application changed before preparation started.' });
        return false;
      }
      return startFill(request.action === 'JF_START_FILL', respond, request.queuePreparation === true, request.profileBinding);
    } else if (request.action === 'JF_STOP') {
      stopRequested = true;
      session.stop(); respond(status());
    }
    return false;
  });
}
