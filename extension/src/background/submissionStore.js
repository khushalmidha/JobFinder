import { profileOwner, rememberProfileLink } from '../utils/profileMemory.js';
import { boundedEntries, reusableAnswer, submissionKey, submissionPreference, submissionPrefix } from '../utils/submissionMemory.js';

let pending = Promise.resolve();

function mergeAnswers(earlier, recent, limit) {
  const selected = new Map(recent);
  for (const [key, value] of earlier) if (!selected.has(key)) selected.set(key, value);
  return boundedEntries([...selected].slice(0, limit));
}

export function handleSubmissionMemory(request, sender, respond) {
  if (!['JF_LOAD_ANSWERS', 'JF_SAVE_ANSWERS', 'JF_CLEAR_ANSWERS'].includes(request.action) ||
      sender.id !== chrome.runtime.id) return false;
  const url = new URL(sender.url || chrome.runtime.getURL(''));
  if (request.action === 'JF_CLEAR_ANSWERS') {
    if (!sender.url?.startsWith(chrome.runtime.getURL(''))) return false;
  } else if (!sender.tab?.id || sender.frameId !== 0 || !['http:', 'https:'].includes(url.protocol) ||
             /(^|\.)linkedin\.com$/i.test(url.hostname) || request.url !== url.href) return false;

  // A navigation can tear down the form immediately after submit. The worker
  // finishes storage and serializes merges even when the sending tab is gone.
  const operation = pending.then(async () => {
    const storage = chrome.storage.local;
    if (request.action === 'JF_CLEAR_ANSWERS') {
      const data = await storage.get(null);
      await storage.remove(Object.keys(data).filter(key => key.startsWith(submissionPrefix)));
      return { success: true };
    }
    const profile = await storage.get(['candidateProfile', 'candidateProfileReviewed', 'candidateProfileVersion', submissionPreference]);
    const owner = profileOwner(profile.candidateProfile);
    if (!owner || !profile.candidateProfileReviewed)
      return { success: false, error: 'Save a reviewed profile with your email to use answer memory.' };
    if (profile[submissionPreference] === false)
      return { success: false, error: 'Answer learning is off in Profile & tools.' };
    const pageKey = await submissionKey(owner, url.href);
    const reusableKey = await submissionKey(owner);
    const data = await storage.get([pageKey, reusableKey]);
    const page = boundedEntries(data[pageKey]);
    const reusable = boundedEntries(data[reusableKey]).filter(([key]) => reusableAnswer(key));
    if (request.action === 'JF_LOAD_ANSWERS') {
      if (request.profileVersion !== profile.candidateProfileVersion) return { success: true, entries: [] };
      return { success: true, entries: [...new Map([...reusable, ...page])] };
    }
    const entries = boundedEntries(request.entries);
    if (entries.length) {
      const shared = entries.filter(([key]) => reusableAnswer(key));
      await storage.set({ [pageKey]: mergeAnswers(page, entries, 80),
        ...(shared.length ? { [reusableKey]: mergeAnswers(reusable, shared, 40) } : {}) });
    }
    for (const item of Array.isArray(request.links) ? request.links.slice(0, 6) : []) {
      if (Array.isArray(item) && item.length === 2 && typeof item[1] === 'string' && item[1].length <= 600)
        await rememberProfileLink(item[0], item[1], owner);
    }
    return { success: true, count: entries.length };
  });
  pending = operation.catch(() => {});
  operation.then(respond, () => respond({ success: false, error: 'Could not access local answer memory.' }));
  return true;
}
