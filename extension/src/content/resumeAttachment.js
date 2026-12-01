import { answerScope } from '../utils/formFillerCore.js';
import { resumeFingerprint } from '../utils/resumeFingerprint.js';

const limit = 10 * 1024 * 1024;
const resumeLabel = /^(?:(?:upload|attach|add|select|choose) (?:your )?)?(?:r[eé]sum[eé]|cv|curriculum vitae)(?:\s*(?:\/|or)\s*(?:r[eé]sum[eé]|cv|curriculum vitae))?(?:\s*\([^)]*\))?\s*[:*]?$/i;
const filenamePattern = /(?:^|[\s"'([:])[\p{L}\p{N}_][\p{L}\p{N}_.-]*\.pdf(?=$|[\s"')\]:.,])/iu;
const uploadAction = /^(?:upload|attach|add|select|choose|browse|replace)\b/i;

function visible(element) {
  return element.getClientRects().length && !element.closest('[hidden], [aria-hidden="true"], [inert]');
}

function nearbyResumeLabel(input) {
  const labels = [...input.labels];
  const refs = (input.getAttribute('aria-labelledby') || '').split(/\s+/).filter(Boolean);
  const references = refs.map(id => input.getRootNode().getElementById?.(id)).filter(Boolean);
  const aria = references.map(label => label.textContent.trim()).join(' ') || input.getAttribute('aria-label') || '';
  const explicit = [...labels.map(label => label.textContent.trim()), aria].filter(Boolean);
  if (explicit.length && !explicit.some(label => resumeLabel.test(label))) return null;
  for (let node = input.parentElement, depth = 0; node && depth < 5 && !node.matches('form, main, body'); node = node.parentElement, depth++) {
    if (node.querySelectorAll('input[type="file"]').length !== 1) break;
    const nearby = [...node.querySelectorAll('label:not([for]), legend')].filter(label =>
      (!label.control || label.control === input) && resumeLabel.test(label.textContent.trim()) && visible(label));
    if (!explicit.length && !nearby.length) continue;
    const renderedLabel = [...labels, ...references, ...nearby].some(label => node.contains(label) && visible(label));
    const uploadControl = [...node.querySelectorAll('button, [role="button"]')].some(button =>
      visible(button) && uploadAction.test((button.getAttribute('aria-label') || button.textContent).trim()));
    if (renderedLabel || uploadControl || (visible(input) && !labels.length && !references.length)) return node;
  }
  return explicit.length && visible(input) && input.form?.querySelectorAll('input[type="file"]').length === 1
    ? input.form : null;
}

export function findResumeTarget(document) {
  const candidates = [];
  for (const input of document.querySelectorAll('input[type="file"]')) {
    if (input.matches(':disabled, [aria-disabled="true"]')) continue;
    const accepted = input.accept.toLowerCase().split(',').map(value => value.trim()).filter(Boolean);
    if (accepted.length && !accepted.some(value => ['.pdf', 'application/pdf', 'application/*', '*/*'].includes(value))) continue;
    const wrapper = nearbyResumeLabel(input);
    if (!wrapper || !visible(wrapper)) continue;
    candidates.push({ input, wrapper, scope: answerScope(input) });
  }
  if (candidates.length !== 1) throw new Error('Could not identify one resume field that accepts PDF. Use the form’s upload control.');
  return candidates[0];
}

export async function attachReviewedResume(document, request) {
  const { name, encoded, sha256, version } = request;
  if (typeof name !== 'string' || name.length > 255 || /[\\/\x00-\x1f]/.test(name) || !/\.pdf$/i.test(name) ||
      typeof encoded !== 'string' || encoded.length > Math.ceil(limit / 3) * 4) throw new Error('Choose a PDF under 10 MB.');
  const raw = atob(encoded);
  if (raw.length > limit || !raw.startsWith('%PDF-')) throw new Error('The selected file is not a valid PDF.');
  const bytes = Uint8Array.from(raw, char => char.charCodeAt(0));
  if ((version !== undefined || sha256 !== undefined) && (version !== 1 || sha256 !== await resumeFingerprint(bytes)))
    throw new Error('The saved PDF did not match its reviewed copy. Select and save the resume again.');
  const { input, wrapper, scope } = findResumeTarget(document);
  if (scope !== request.scope || document.location.href !== request.url) throw new Error('The form changed. Choose your PDF for the current form again.');
  if (input.files?.length || filenamePattern.test(wrapper.innerText || ''))
    throw new Error('This form already shows a resume. Check its filename before replacing it.');
  const win = document.defaultView;
  const files = new win.DataTransfer();
  files.items.add(new win.File([bytes], name, { type: 'application/pdf' }));
  input.files = files.files;
  input.dispatchEvent(new win.Event('input', { bubbles: true, composed: true }));
  input.dispatchEvent(new win.Event('change', { bubbles: true, composed: true }));
  for (let check = 0; check < 10; check++) {
    await new Promise(resolve => setTimeout(resolve, 100));
    const visibleFilename = (wrapper.innerText || '').includes(name);
    const selected = input.isConnected && [...input.files].some(file => file.name === name && file.size === bytes.length);
    if (visibleFilename || (selected && check > 1)) return { success: true, name, visibleFilename };
  }
  throw new Error('The site did not show the PDF after selection. Check the form before attaching again.');
}
