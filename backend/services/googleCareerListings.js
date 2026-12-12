const CAREERS_PATH='/about/careers/applications/';
const GOOGLE_HOST='www.google.com';

function googleCareerPage(address) {
  const url=new URL(address);
  return url.hostname===GOOGLE_HOST && url.pathname.startsWith(CAREERS_PATH);
}

function googleJobId(address) {
  if(!googleCareerPage(address))return null;
  return new URL(address).pathname.match(/^\/about\/careers\/applications\/jobs\/results\/(\d+)-[^/]+\/?$/i)?.[1] || null;
}

function readGoogleCareerJob(html,address,{clean,publicUrl}) {
  const id=googleJobId(address);
  if(!id)return null;
  const main=String(html).match(/<main\b[^>]*>([\s\S]*?)<\/main>/i)?.[1];
  if(!main)return null;
  const title=clean(main.match(/<h2\b[^>]*>([\s\S]*?)<\/h2>/i)?.[1]);
  const apply=main.match(/<a\b[^>]*\bid=["']apply-action-button["'][^>]*>/i)?.[0];
  const href=apply?.match(/\bhref=["']([^"']+)["']/i)?.[1];
  const applyUrl=href && publicUrl(href.replace(/&amp;/g,'&'),new URL(CAREERS_PATH,address));
  if(!title||!applyUrl||!googleCareerPage(applyUrl)||new URL(applyUrl).pathname!==CAREERS_PATH+'apply')return null;
  const minimum=main.match(/<h3\b[^>]*>\s*Minimum qualifications:?\s*<\/h3>\s*<ul\b[^>]*>([\s\S]*?)<\/ul>/i)?.[1];
  if(!minimum)return null;
  const about=main.match(/<h3\b[^>]*>\s*About the job\s*<\/h3>([\s\S]*?)(?=<h3\b|$)/i)?.[1];
  const description=clean(minimum)+' '+clean(about);
  const locations=[...main.matchAll(/<span\b[^>]*class=["']\s*r0wTof\b[^"']*["'][^>]*>([^<]+)<\/span>/gi)];
  const url=new URL(address);
  url.search='';
  return {url:url.href,applyUrl,title,description:description.trim(),location:locations.map(match=>clean(match[1])).join(' '),
    requisitionKey:'google:'+id,sourceType:'official_google'};
}

module.exports={googleCareerPage,googleJobId,readGoogleCareerJob};
