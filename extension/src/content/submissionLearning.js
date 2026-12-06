import { captureSubmittedAnswers } from '../utils/submissionMemory.js';

const applicationButton = /\b(?:submit|send|complete) (?:your |my )?application\b|\bapply for (?:this |the )?(?:job|role|internship)\b/i;
const nextStep = /\b(?:next|continue|review|save|draft|back)\b/i;
const finalAction = /\b(?:submit|send|apply|finish)\b/i;
const applicationPage = /\b(?:job|internship|employment|graduate|engineering) application\b|\bapply for (?:this |the )?(?:job|role|internship)\b/i;

function label(button) {
  return (button?.getAttribute('aria-label') || button?.value || button?.textContent || '').trim();
}

export function trackSubmissionLearning({ isFilling, feedback }) {
  let gesture = null;
  let armed = '';
  let lastForm = null;
  const edited = new WeakSet();
  const scope = element => element?.form || element?.closest?.('form, [role="form"]');
  const knownApplication = (form, button) => armed === location.href || applicationButton.test(label(button)) ||
    applicationPage.test(document.title) || applicationPage.test(form.getAttribute('aria-label') || '');

  function capture(form) {
    const answers = captureSubmittedAnswers(form, edited);
    if (!answers.entries.length) return Promise.resolve({ success: false, error: 'No eligible populated answers found.' });
    return chrome.runtime.sendMessage({ action: 'JF_SAVE_ANSWERS', url: location.href, ...answers });
  }
  async function remember(form) {
    try {
      const result = await capture(form);
      feedback(result?.success ? `Remembered ${result.count} answers on this device.` : result?.error || 'Could not remember answers.');
    } catch { feedback('Could not remember answers. Reload the form and try again.'); }
  }
  function trustedEdit(event) {
    if (!event.isTrusted || isFilling()) return;
    edited.add(event.target);
    const form = scope(event.target);
    if (form) lastForm = { form, url: location.href };
  }

  document.addEventListener('input', trustedEdit, true);
  document.addEventListener('change', trustedEdit, true);
  document.addEventListener('click', event => {
    if (!event.isTrusted || isFilling()) return;
    const button = event.target.closest?.('button, input[type="submit"]');
    if (button?.form && button.type === 'submit') gesture = { form: button.form, button, url: location.href, at: Date.now() };
  }, true);
  document.addEventListener('keydown', event => {
    if (!event.isTrusted || isFilling() || event.key !== 'Enter' || event.isComposing ||
        !event.target.matches?.('input:not([type]), input[type="text"], input[type="email"], input[type="search"], input[type="tel"], input[type="url"], input[type="number"]')) return;
    if (event.target.form) gesture = { form: event.target.form, url: location.href, at: Date.now() };
  }, true);
  document.addEventListener('submit', event => {
    const action = gesture;
    gesture = null;
    const form = event.target;
    const button = event.submitter;
    if (!event.isTrusted || isFilling() || !action || action.form !== form || action.url !== location.href ||
        Date.now() - action.at > 1000 || (action.button && action.button !== button) ||
        nextStep.test(label(button)) || !knownApplication(form, button) ||
        (label(button) && !finalAction.test(label(button)))) return;
    void remember(form);
  }, true);

  return {
    arm() { armed = location.href; },
    remember() {
      if (isFilling()) return;
      const forms = [...document.querySelectorAll('form, [role="form"]')].filter(form =>
        form.getClientRects().length && form.querySelector('input, textarea, select, [role="combobox"]'));
      const form = lastForm?.url === location.href && lastForm.form.isConnected ? lastForm.form :
        forms.length === 1 ? forms[0] : forms.length === 0 && armed === location.href ? document : null;
      if (!form) { feedback('Edit a field in the application form first, then click Remember answers.'); return; }
      void remember(form);
    }
  };
}
