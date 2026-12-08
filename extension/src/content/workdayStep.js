import { collectFields, extractQuestionContext } from '../utils/formFillerCore.js';

export const workdayHost = hostname => /(?:^|\.)(?:myworkdayjobs\.com|myworkdaysite\.com)$/i.test(hostname);

export function workdayApplication() {
  if (!workdayHost(location.hostname)) return '';
  const path = location.pathname.match(/^(.+\/(?:job|recruiting)\/.+?)\/apply(?:\/|$)/i);
  return path ? location.origin + path[1] : '';
}

export function workdayStep() {
  const fields = collectFields(document, new Set(), { frames: false });
  const activeStep = [...document.querySelectorAll('[aria-current="step"],[data-automation-id="progressBarActiveStep"],h2[data-automation-id="pageHeader"],[data-automation-id="progressBar"] [aria-current="true"]')]
    .find(element => element.checkVisibility());
  const marker = activeStep?.textContent.trim().replace(/\s+/g, ' ') || '';
  const signature = JSON.stringify([location.pathname, marker, fields.map(element => {
    const context = extractQuestionContext(element);
    return [element.id, context.inputType, context.labelText];
  })]);
  return { signature, marker, fields };
}

export async function waitForNextWorkdayStep(previous, application, cancelled) {
  const deadline = Date.now() + 12000;
  let seen;
  while (Date.now() < deadline && !cancelled() && workdayApplication() === application) {
    await new Promise(resolve => setTimeout(resolve, 180));
    if (cancelled() || workdayApplication() !== application) return null;
    const next = workdayStep();
    const navigated = next.marker && next.marker !== previous.marker ||
      !previous.fields.some(element => element.isConnected && next.fields.includes(element));
    if (next.fields.length && navigated && next.signature !== previous.signature) {
      if (seen === next.signature) return next;
      seen = next.signature;
    } else seen = undefined;
  }
  return null;
}
