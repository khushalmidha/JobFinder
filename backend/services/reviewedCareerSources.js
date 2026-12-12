const Task = require('../models/CareerWatchTask');

const sources = {
  Google:{domain:'google.com',legacy:'https://careers.google.com/',careersUrl:'https://www.google.com/about/careers/applications/jobs/results/?location=India'},
  Cisco:{domain:'cisco.com',legacy:'https://jobs.cisco.com/',careersUrl:'https://careers.cisco.com/global/en/india'},
  QuantInsti:{domain:'quantinsti.com',careersUrl:'https://www.quantinsti.com/careers',contactUrl:'https://www.quantinsti.com/contact-us'},
  'Rebel Foods':{domain:'rebelfoods.com',careersUrl:'https://www.rebelfoods.com/join-our-team',contactUrl:'https://www.rebelfoods.com/join-our-team'},
  'Capillary Technologies':{domain:'capillarytech.com',careersUrl:'https://www.capillarytech.com/careers/',contactUrl:'https://www.capillarytech.com/contact-us'}
};

async function refreshReviewedCareerSources(userId,{dryRun=true,now=new Date()}={}) {
  const report=[];
  for(const [company, source] of Object.entries(sources)){
    const filter={userId,company,region:'India',state:{$ne:'running'},'portalReview.note':null,$or:[
      {portalStatus:'needs_portal_mapping',employerDomain:null,careersUrl:/^https:\/\/unmapped-[a-f\d]+\.invalid\/$/i},
      ...(source.legacy?[{employerDomain:source.domain,careersUrl:source.legacy}]:[])
    ]};
    const candidates=await Task.countDocuments(filter);
    if(!candidates)continue;
    const updated=dryRun?0:(await Task.updateMany(filter,{$set:{
      careersUrl:source.careersUrl,domain:new URL(source.careersUrl).hostname.replace(/^www\./,''),employerDomain:source.domain,
      portalStatus:'mapped',nextScanAt:now,nextContactScanAt:now,
      portalReview:{note:'Official employer careers page independently reviewed.',evidenceUrl:source.careersUrl,checkedAt:now}
    }})).modifiedCount;
    report.push({company,careersUrl:source.careersUrl,candidates,updated});
  }
  return report;
}

function reviewedContactSource(task) {
  const source=Object.hasOwn(sources,task.company)?sources[task.company]:null;
  return source?.domain===task.employerDomain?source.contactUrl:null;
}

module.exports={refreshReviewedCareerSources,reviewedContactSource};
