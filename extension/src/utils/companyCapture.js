export const companyCaptureMode = 'company-contacts';

export function companyCaptureDomain(value) {
  try {
    const url = new URL(value.includes('://') ? value : 'https://' + value);
    const hostname = url.hostname.replace(/^www\./, '').toLowerCase();
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
      !/^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(hostname) ||
      /(^|\.)linkedin\.com$/i.test(hostname)) return '';
    return hostname;
  } catch {
    return '';
  }
}

export function companyCaptureSource(value) {
  if (!companyCaptureDomain(value)) return '';
  const url = new URL(value.includes('://') ? value : 'https://' + value);
  if (url.protocol !== 'https:' || url.port || !/career|jobs?|hiring|join|recruit|contact|team/i.test(url.pathname)) return '';
  return url.origin + url.pathname;
}

export function companyCaptureUrl(value) {
  const params = new URLSearchParams({ mode: companyCaptureMode });
  const website = companyCaptureSource(value || '') || companyCaptureDomain(value || '');
  if (website) params.set('website', website);
  return chrome.runtime.getURL('index.html') + '#' + params;
}
