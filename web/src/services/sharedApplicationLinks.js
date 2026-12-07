function candidateUrl(value) {
  try {
    const url=new URL(value.replace(/[.,);!?\]}]+$/, ''));
    const {hostname,pathname}=url;
    if (url.protocol!=='https:'||url.username||url.password||url.port) return '';
    if (/(?:^|\.)(?:linkedin\.com|whatsapp\.com|wa\.me|t\.me|facebook\.com|instagram\.com)$/i.test(hostname)) return '';
    if (hostname==='docs.google.com') {
      if (!/^\/forms\/(?:u\/\d+\/)?d\/(?:e\/)?[\w-]+\/viewform\/?$/.test(pathname)) return '';
      url.pathname=pathname.replace(/\/u\/\d+\//,'/').replace(/\/$/,'');
      url.search='';
    } else if (hostname==='forms.gle') {
      if (!/^\/[a-z0-9_-]+\/?$/i.test(pathname)) return '';
      url.search='';
    } else if (!/(?:^|\.)(?:greenhouse\.io|lever\.co|ashbyhq\.com|myworkdayjobs\.com|workable\.com|smartrecruiters\.com)$/i.test(hostname) &&
      !/\/(?:careers?|jobs?|apply|requisitions?|openings?|vacanc(?:y|ies)|positions?)(?:[/_-]|$)/i.test(pathname)) return '';
    url.hash='';
    for(const key of [...url.searchParams.keys()])if(/^(?:utm_.*|usp|fbclid|gclid|trackingid|li_fat_id)$/i.test(key))url.searchParams.delete(key);
    return url.href.length<=2048?url.href:'';
  } catch { return ''; }
}

export function extractSharedApplicationLinks(value) {
  const found=new Map();
  const text=value.slice(0,1048576).replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g,'');
  for (const block of text.split(/\r?\n(?=\s*\r?\n|\[?\d{1,4}[/.-]\d{1,2}[/.-]\d{1,4}(?:,|\s))/)) {
    const urls=[...new Set((block.match(/https:\/\/[^\s<>"']+/gi)||[]).map(candidateUrl).filter(Boolean))];
    const company=urls.length===1?(block.match(/^\s*company\s*:\s*([^\r\n]{1,160})$/im)?.[1]?.trim()||''):'';
    const title=urls.length===1?(block.match(/^\s*(?:role|job title)\s*:\s*([^\r\n]{1,160})$/im)?.[1]?.trim()||''):'';
    for(const url of urls)if(!found.has(url))found.set(url,{url,company,title,selected:true});
  }
  return [...found.values()];
}
