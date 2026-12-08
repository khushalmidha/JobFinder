const host='com.jobfinder.antigravity';
let active=false;

export async function antigravityDraft(request) {
  if (active || !await chrome.permissions.contains({permissions:['nativeMessaging']}))
    throw Error('Desktop drafting is unavailable');
  active=true;
  try {
    const result=await chrome.runtime.sendNativeMessage(host,{action:'draft',...request});
    if (result?.error) throw Error(result.error);
    return result;
  } finally { active=false; }
}

export async function antigravityStatus() {
  if (!await chrome.permissions.contains({permissions:['nativeMessaging']})) return false;
  try {
    return (await chrome.runtime.sendNativeMessage(host,{action:'status'}))?.ready===true;
  } catch { return false; }
}
