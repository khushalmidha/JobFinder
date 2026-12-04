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

export function companyCaptureUrl(value) {
  const params = new URLSearchParams({ mode: companyCaptureMode });
  const domain = companyCaptureDomain(value || '');
  if (domain) params.set('domain', domain);
  return chrome.runtime.getURL('index.html') + '#' + params;
}
