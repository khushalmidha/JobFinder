const { isIP } = require('node:net');
const Job = require('../models/CareerWatchJob');

const tracking = /^(?:utm_.*|usp|fbclid|gclid|trackingid|li_fat_id)$/i;

function link(value, originalPost = false) {
  if (typeof value !== 'string' || !value.trim() || value.length > 2048)
    throw Error(originalPost ? 'Enter a valid original post URL' : 'Enter a valid application URL');
  let url;
  try { url = new URL(value.trim()); } catch { throw Error('Enter a full HTTPS link'); }
  const hostname = url.hostname.replace(/\.$/, '');
  url.hostname = hostname;
  if (url.protocol !== 'https:' || url.port || url.username || url.password ||
      isIP(hostname.replace(/[\[\]]/g, '')) || !hostname.includes('.') || /\.(?:local|localhost|internal)$/i.test(hostname))
    throw Error('Use a public HTTPS link');
  if (!originalPost && /(^|\.)linkedin\.com$/i.test(hostname))
    throw Error('Paste the Google Form or company Apply link. Use Original post for the LinkedIn link.');
  if (!originalPost && hostname === 'docs.google.com' && url.pathname.startsWith('/forms/')) {
    if (!/^\/forms\/(?:u\/\d+\/)?d\/(?:e\/)?[\w-]+\/viewform\/?$/.test(url.pathname))
      throw Error('Use the Google Forms responder link ending in /viewform');
    url.search = '';
    url.pathname = url.pathname.replace(/\/u\/\d+\//, '/').replace(/\/$/, '');
  } else {
    for (const key of [...url.searchParams.keys()]) if (tracking.test(key)) url.searchParams.delete(key);
  }
  url.hash = '';
  return url.href;
}

function label(value, field) {
  const text = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
  if (!text || text.length > 160) throw Error(`Enter ${field} within 160 characters`);
  return text;
}

async function saveApplicationLink(userId, input, now = new Date(), sourceKind = 'manual') {
  const url = link(input.applyUrl);
  const title = label(input.title, 'a job title');
  const company = label(input.company, 'a company name');
  const source = input.originalPostUrl === undefined || input.originalPostUrl === '' ? null : link(input.originalPostUrl, true);
  const key = { userId, url };
  try {
    await Job.updateOne(key, { $setOnInsert: {
      title, company, domain: new URL(url).hostname, sourceType: 'manual_link', manualSourceKind:sourceKind, applyUrl: url,
      eligibility: 'needs_review', profileMatch: false, firstSeenAt: now,
      eligibilityReason: 'Saved from an application link. Confirm eligibility with the employer.'
    } }, { upsert: true, runValidators: true });
  } catch (error) {
    if (error.code !== 11000 || !await Job.exists(key)) throw error;
  }
  const result = await Job.updateOne({ ...key, manualSavedAt: null }, { $set: { manualSavedAt: now } });
  if (source) await Job.updateOne({ ...key, manualSourceUrl: null }, { $set: { manualSourceUrl: source } });
  return { job: await Job.findOne(key).select('_id title company').lean(), alreadySaved: !result.modifiedCount };
}

module.exports = { saveApplicationLink, normalizeApplicationLink: link };
