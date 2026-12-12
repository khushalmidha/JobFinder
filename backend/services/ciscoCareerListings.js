function readCiscoCareerListings(html,address) {
  if(new URL(address).hostname!=='careers.cisco.com')return [];
  const embedded=String(html).match(/\bphApp\.ddo\s*=\s*(\{[^]*?\});\s*phApp\./)?.[1];
  if(!embedded)return [];
  let rows;
  try{rows=JSON.parse(embedded).eagerLoadRefineSearch?.data?.jobs;}catch{return [];}
  if(!Array.isArray(rows))return [];
  return rows.slice(0,100).flatMap(row=>{
    if(row?.siteType!=='external'||typeof row.title!=='string'||typeof row.applyUrl!=='string')return [];
    let apply;
    try{apply=new URL(row.applyUrl);}catch{return [];}
    if(apply.username||apply.password||apply.origin!=='https://cisco.wd5.myworkdayjobs.com'||!/^\/Cisco_Careers\/job\/.+\/apply\/?$/i.test(apply.pathname))return [];
    apply.hash='';apply.search='';
    const location=Array.isArray(row.multi_location)?row.multi_location.filter(value=>typeof value==='string').join('; '):row.location;
    return [{url:apply.href.replace(/\/apply\/?$/,''),applyUrl:apply.href,title:row.title,
      location:typeof location==='string'?location:'',description:typeof row.descriptionTeaser==='string'?row.descriptionTeaser:'',
      employmentType:typeof row.type==='string'?row.type:'',sourceType:'official_cisco_listing'}];
  });
}

module.exports={readCiscoCareerListings};
