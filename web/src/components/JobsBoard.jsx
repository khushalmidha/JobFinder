import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import api from '../services/api';
import ApplicationQueuePanel from './ApplicationQueuePanel';

const control = 'rounded-lg border border-zinc-700 px-3 py-2 text-sm hover:border-yellow-400 disabled:opacity-50';
const tabs = { matching: 'Matches', saved: 'Saved links', queue: 'Application queue', applied: 'Applied', notifications: 'Notifications' };
const blankLink = {applyUrl:'',title:'',company:'',originalPostUrl:''};
const roleLabels = { software:'Software engineering', ai_ml:'AI / ML', quant:'Quant development', product:'Product' };
const jobFilters = {
  employmentType: ['Employment type', { full_time:'Full-time', internship:'Internship' }],
  roleFamily: ['Role', roleLabels],
  remoteEligibility: ['Remote eligibility', { india:'Explicitly India-remote', unknown:'India-remote eligibility unknown' }],
  sponsorship: ['Visa sponsorship', { explicit:'Available', case_by_case:'Case by case', unavailable:'Unavailable', unknown:'Unknown' }]
};
const date = value => value ? new Date(value).toLocaleDateString('en-IN', {day:'numeric',month:'short',year:'numeric'}) : '';
function officialUrl(value) {
  try { const url = new URL(value); return url.protocol === 'https:' ? url.href : null; }
  catch { return null; }
}

export default function JobsBoard() {
  const location=useLocation();
  const navigate=useNavigate();
  const [sharedApplication,setSharedApplication]=useState(null);
  const [tab, setTab] = useState('matching');
  useEffect(()=>{
    const url=new URLSearchParams(location.hash.slice(1)).get('sharedApplication');
    if (!url) return;
    setSharedApplication(previous=>({url,version:(previous?.version||0)+1}));
    setTab('queue');
    navigate({pathname:location.pathname,search:location.search},{replace:true});
  },[location.hash,location.pathname,location.search,navigate]);
  const [filters,setFilters] = useState({});
  const [page,setPage] = useState(1);
  const [data,setData] = useState({jobs:[],total:0,limit:50});
  const [notices,setNotices] = useState([]);
  const [loading,setLoading] = useState(true);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [change,setChange] = useState(0);
  const [addingLink,setAddingLink] = useState(false);
  const [linkDraft,setLinkDraft] = useState(blankLink);
  const [linkStatus,setLinkStatus] = useState('');
  const [linkError,setLinkError] = useState('');
  const [queueMessage,setQueueMessage] = useState('');
  useEffect(()=>{
    if(tab==='queue')return;
    let live=true;
    const refresh = async () => {
      try {
        const {data:result}=await api.get('/career-watch/jobs',{params:{view:tab==='notifications'?'matching':tab,page,...(tab==='matching'?filters:{})}});
        if(live){setData(result);setError('');}
      } catch (err) { if(live)setError(err.response?.data?.error || 'Could not load jobs.'); }
      finally { if(live)setLoading(false); }
    };
    setLoading(true);
    setData({jobs:[],total:0,limit:50});
    refresh();
    const timer=setInterval(()=>{if(!document.hidden)refresh();},60000);
    return()=>{live=false;clearInterval(timer);};
  },[tab,filters,page,change]);
  useEffect(()=>{
    let live=true;
    const refresh=()=>api.get('/career-watch/notifications?view=matching').then(({data:result})=>{
      if(live)setNotices(result.notifications||[]);
    }).catch(()=>{});
    refresh();
    const timer=setInterval(()=>{if(!document.hidden)refresh();},60000);
    return()=>{live=false;clearInterval(timer);};
  },[change]);
  async function classifyApplication(job,applied) {
    setBusy(true);setError('');
    try {
      await api.put('/career-watch/jobs/'+job._id+'/applied',{applied});
      setPage(1);setChange(value=>value+1);
    } catch (err) { setError(err.response?.data?.error || 'Could not update application status.'); }
    finally { setBusy(false); }
  }
  async function markRead(notice) {
    try {
      await api.post('/career-watch/notifications/'+notice._id+'/read',{});
      setNotices(previous=>previous.map(row=>row._id===notice._id?{...row,readAt:new Date()}:row));
    } catch { setError('Could not mark notification read.'); }
  }
  async function queueApplication(job) {
    setBusy(true);
    setError('');
    try {
      const {data:result}=await api.post('/career-watch/application-queue/'+job._id,{});
      setData(previous=>({...previous,jobs:previous.jobs.map(row=>row._id===job._id?
        {...row,applicationQueue:{...row.applicationQueue,state:result.state}}:row)}));
    } catch (err) {setError(err.response?.data?.error||'Could not queue this application.');}
    finally {setBusy(false);}
  }
  const queueableMatches=tab==='matching'?data.jobs.filter(job=>job.profileMatch&&!job.applicationQueue?.state):[];
  async function queueMatchingPage() {
    setBusy(true);
    setError('');
    try {
      const {data:result}=await api.post('/career-watch/application-queue/matches',{ids:queueableMatches.map(job=>job._id)});
      setQueueMessage(`${result.queued} matching jobs added to Application queue.`);
      setChange(value=>value+1);
    } catch (err) {setError(err.response?.data?.error||'Could not queue these jobs.');}
    finally {setBusy(false);}
  }
  async function addJobLink(event) {
    event.preventDefault();
    setBusy(true);
    setLinkError('');
    try {
      const {data:result}=await api.post('/career-watch/jobs/links', linkDraft);
      setAddingLink(false);
      setLinkDraft(blankLink);
      setLinkStatus(result.alreadySaved?'This application link was already saved.':'Application link saved.');
      setTab('saved');
      setPage(1);
      setChange(value=>value+1);
    } catch (err) { setLinkError(err.response?.data?.error || 'Could not save this application link.'); }
    finally { setBusy(false); }
  }
  const unread=notices.filter(row=>!row.readAt).length;
  const pages=Math.max(1,Math.ceil(data.total/data.limit));
  return <section aria-labelledby="job-board-title" className="space-y-5 text-zinc-100">
    <header className="flex flex-wrap items-start justify-between gap-3 border-b border-zinc-800 pb-5">
      <div>
      <h1 id="job-board-title" className="text-3xl font-semibold tracking-tight sm:text-4xl">Jobs for your 2027 batch</h1>
      <p className="mt-2 text-sm text-zinc-400">India · Entry-level software and AI roles · Six-month internships</p>
      </div>
      <button type="button" className="rounded-lg bg-yellow-400 px-3 py-2 text-sm font-semibold text-zinc-950 hover:bg-yellow-300"
        aria-expanded={addingLink} onClick={()=>{setAddingLink(value=>!value);setLinkStatus('');setLinkError('');}}>
        {addingLink?'Close':'Add job link'}
      </button>
    </header>
    {addingLink && <form onSubmit={addJobLink} className="space-y-3 rounded-xl border border-zinc-800 bg-zinc-900/60 p-4">
      <p className="text-sm text-zinc-300">Paste the Google Form or company Apply link. You can also save the original post for reference.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        {[
          ['applyUrl','Application URL','url','https://forms.gle/…',true],
          ['originalPostUrl','Original post (optional)','url','https://www.linkedin.com/…',false],
          ['company','Company','text','Company name',true],
          ['title','Job title','text','e.g. Software Engineer Intern',true]
        ].map(([key,label,type,placeholder,required])=><label key={key} className="grid min-w-0 gap-1 text-sm">
          {label}
          <input value={linkDraft[key]} type={type} placeholder={placeholder} required={required} maxLength={type==='url'?2048:160}
            onChange={event=>setLinkDraft(previous=>({...previous,[key]:event.target.value}))}
            className="min-w-0 rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2" />
        </label>)}
      </div>
      {linkError && <p role="alert" className="text-sm text-red-300">{linkError}</p>}
      <button type="submit" disabled={busy} className={control}>{busy?'Saving…':'Save job link'}</button>
    </form>}
    {linkStatus && <p role="status" className="text-sm text-zinc-300">{linkStatus}</p>}
    {queueMessage&&<p role="status" className="text-sm text-zinc-300">{queueMessage}</p>}
    <div role="tablist" aria-label="Job sections" className="flex flex-wrap gap-2">
      {Object.entries(tabs).map(([key,label])=><button key={key} type="button" role="tab" id={'job-tab-'+key}
        aria-controls="job-view" aria-selected={tab===key} onClick={()=>{setTab(key);setPage(1);if(key!=='queue')setSharedApplication(null);}}
        className={control+' '+(tab===key?'border-yellow-500 bg-yellow-500/10 text-yellow-300':'')}>
        {label}{key==='notifications'&&unread>0?' ('+unread+')':''}
      </button>)}
    </div>
    {error&&<p role="alert" className="rounded-lg border border-red-800 p-3 text-sm text-red-300">{error}</p>}
    <section id="job-view" role="tabpanel" aria-labelledby={'job-tab-'+tab} className="space-y-3">
      {tab==='queue' ? <ApplicationQueuePanel key={sharedApplication?.version||0} revision={change} sharedApplication={sharedApplication?.url} onMarkApplied={job=>classifyApplication(job,true)} /> :
      tab==='notifications' ? <>
        {!notices.length&&<p className="rounded-xl border border-zinc-800 p-5 text-sm text-zinc-400">No new matching jobs yet.</p>}
        {notices.map(notice=><article key={notice._id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-800 p-4">
          <div><h2 className="font-medium">{notice.title}</h2><p className="text-sm text-zinc-400">{notice.company} · {date(notice.createdAt)}</p></div>
          <div className="flex flex-wrap gap-2">{officialUrl(notice.url)&&<a className={control} href={officialUrl(notice.url)} target="_blank" rel="noreferrer">View posting</a>}{!notice.readAt&&<button className={control} onClick={()=>markRead(notice)}>Mark notification read</button>}</div>
        </article>)}
      </> : <>
        {tab==='matching'&&<div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {Object.entries(jobFilters).map(([field,[label,options]])=><div key={field} className="grid gap-1 text-sm text-zinc-400">
            <label htmlFor={'job-filter-'+field}>{label}</label>
            <select id={'job-filter-'+field} className="min-w-0 rounded-lg border border-zinc-700 bg-zinc-900 p-2 text-zinc-100" value={filters[field]||''}
              onChange={event=>{
                const value=event.target.value;
                setFilters(current=>Object.fromEntries(Object.entries({...current,[field]:value}).filter(([,entry])=>entry)));
                setPage(1);
              }}>
              <option value="">All</option>{Object.entries(options).map(([key,text])=><option key={key} value={key}>{text}</option>)}
            </select>
          </div>)}
        </div>}
        {!!queueableMatches.length&&<button type="button" className={control} disabled={busy||loading} onClick={queueMatchingPage}>
          Queue {queueableMatches.length} matches on this page
        </button>}
        {loading&&<p role="status" className="p-4 text-sm text-zinc-400">Loading jobs…</p>}
        {!loading&&!data.jobs.length&&!error&&<p className="rounded-xl border border-zinc-800 p-5 text-sm text-zinc-400">
          {tab==='applied'?'Jobs you mark as applied appear here.':tab==='saved'?'Save a Google Form or company Apply link to keep it here.':'No open roles with explicit 2027 eligibility match yet. New matches appear after a scan.'}
        </p>}
        {data.jobs.map(job=>{
          const href=officialUrl(job.applyUrl||job.url);
          const original=officialUrl(job.manualSourceUrl);
          const evidence=job.salaryEvidence;
          return <article key={job._id} className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-4 sm:p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className="break-words text-lg font-semibold">{job.title}</h2>
                <p className="mt-1 text-sm text-zinc-400">{[job.company,job.location||(job.remoteEligibility==='india'?'Remote from India':job.sourceType==='manual_link'?'Location unconfirmed':'India · City unspecified'),roleLabels[job.roleFamily]].filter(Boolean).join(' · ')}</p>
              </div>
              <span className={`rounded-md px-2.5 py-1 text-xs ${job.appliedAt || job.profileMatch ? 'bg-emerald-500/10 text-emerald-300' : 'bg-amber-500/10 text-amber-300'}`}>
                {job.appliedAt?'Applied '+date(job.appliedAt):job.closedAt?'Closed':job.profileMatch?'2027 eligible':'Saved link · Eligibility unconfirmed'}
              </span>
            </div>
            <div className="mt-3 space-y-1 text-sm text-zinc-400">
              {job.evidence?.graduation&&<p>Employer evidence <span className="text-zinc-200">{job.evidence.graduation}</span></p>}
              {job.evidence?.sponsorship&&<p>Visa sponsorship <span className="text-zinc-200">{job.evidence.sponsorship}</span></p>}
              {job.employmentType==='internship'&&<p>Six-month internship</p>}
              {job.validThrough&&<p>Application deadline {date(job.validThrough)}</p>}
              {evidence&&officialUrl(evidence.sourceUrl)&&<p><a className="underline" href={officialUrl(evidence.sourceUrl)} target="_blank" rel="noreferrer">{evidence.currency} {evidence.amount??[evidence.min,evidence.max].join('–')} / {evidence.period} · Posted pay</a></p>}
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              {href&&<a className="rounded-lg bg-yellow-400 px-3 py-2 text-sm font-semibold text-zinc-950 hover:bg-yellow-300" href={href} target="_blank" rel="noreferrer">Open application</a>}
              {original&&<a className={control} href={original} target="_blank" rel="noreferrer">Original post</a>}
              {!job.appliedAt&&!job.closedAt&&<button type="button" className={control} disabled={busy||Boolean(job.applicationQueue?.state)}
                onClick={()=>queueApplication(job)}>{job.applicationQueue?.state?'In application queue':'Queue for Smart Apply'}</button>}
              <button type="button" className={control} disabled={busy||Boolean(job.closedAt&&!job.appliedAt)} onClick={()=>classifyApplication(job,!job.appliedAt)}>{job.appliedAt?'Undo applied':'Mark applied'}</button>
              {job.company&&<Link className={control} to="/" state={{employer:job.company,jobUrl:href,role:job.title}}>Find contacts for this opening</Link>}
            </div>
          </article>;
        })}
        {pages>1&&<nav aria-label="Job pagination" className="flex flex-wrap items-center gap-2">
          <button className={control} disabled={loading||page===1} onClick={()=>setPage(value=>value-1)}>Previous</button>
          <span className="text-sm text-zinc-400">{page} / {pages}</span>
          <button className={control} disabled={loading||page===pages} onClick={()=>setPage(value=>value+1)}>Next</button>
        </nav>}
      </>}
    </section>
  </section>;
}
