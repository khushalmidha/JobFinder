import { useEffect, useState } from 'react';
import api from '../services/api';
import { extractSharedApplicationLinks } from '../services/sharedApplicationLinks';

const button='rounded-lg border border-zinc-700 px-3 py-2 text-sm disabled:opacity-50';
const input='w-full min-w-0 rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm';
const states={queued:'Waiting for Smart Apply',preparing:'Preparing in browser',ready:'Ready to review',manual_needed:'Manual attention needed'};
const reasons={sign_in_required:'Sign in to Workday in the application tab, then run Smart Apply on the form.',review_fields:'Review unanswered fields on the form.',no_fields:'Smart Apply found no supported fields on this page.',
  opening_closed:'The job source reports this opening closed.',different_destination:'The site redirected to another page or sign-in.',
  unsupported_host:'Open this site manually.',tab_closed:'The browser tab closed.',browser_timeout:'Preparation was interrupted or timed out.',
  could_not_fill:'Smart Apply could not confirm the fill.'};

function getUrl(value) {
  try {
    const url=new URL(value);
    return url.protocol==='https:'&&!url.username&&!url.password?url.href:null;
  } catch { return null; }
}

export default function ApplicationQueuePanel({ revision, onMarkApplied, sharedApplication }) {
  const [data,setData]=useState({jobs:[],total:0,limit:50});
  const [page,setPage]=useState(1);
  const [filterText,setFilterText]=useState('');
  const [previews,setPreviews]=useState(()=>sharedApplication?extractSharedApplicationLinks(sharedApplication).slice(0,1):[]);
  const [foundCount,setFoundCount]=useState(0);
  const [message,setMessage]=useState(()=>sharedApplication&&!previews.length?'This link does not look like a direct application or responder form.':'');
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const [automaticBusy,setAutomaticBusy]=useState(false);
  const [reload,setReload]=useState(0);

  useEffect(()=>{
    let live=true;
    const refresh=()=>api.get('/career-watch/application-queue',{params:{page}})
      .then(({data:result})=>{if(live)setData(result);})
      .catch(()=>{if(live)setError('Could not load the application queue.');});
    void refresh();
    const timer=setInterval(refresh,10000);
    return()=>{live=false;clearInterval(timer);};
  },[revision,page,reload]);

  async function toggleAutomatic() {
    setAutomaticBusy(true);
    setError('');
    try {
      const {data:result}=await api.put('/career-watch/application-queue/automatic',{enabled:!data.automaticEnabled});
      setData(previous=>({...previous,automaticEnabled:result.automaticEnabled}));
      setReload(value=>value+1);
    } catch {setError('Could not change automatic Smart Apply.');}
    finally {setAutomaticBusy(false);}
  }
  function preview(value) {
    const links=extractSharedApplicationLinks(value);
    setFoundCount(links.length);
    setPreviews(links.slice(0,40));
    setMessage(links.length?'':'No direct job links found in this text.');
    setError('');
  }
  async function importLinks(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const links=previews.filter(row=>row.selected).map(({url,company,title})=>({url,company,title}));
      const {data:result}=await api.post('/career-watch/application-queue/import',{links});
      setMessage(`${result.queued} added · ${result.alreadyQueued} already recorded`);
      setPreviews([]);
      setFilterText('');
      setPage(1);
      setReload(value=>value+1);
    } catch (err) {setError(err.response?.data?.error||'Could not import selected links.');}
    finally {setBusy(false);}
  }
  async function requeue(id) {
    setError('');
    setBusy(true);
    try {
      await api.post('/career-watch/application-queue/'+id,{retry:true});
      setReload(value=>value+1);
    } catch {setError('Could not requeue this application.');}
    finally {setBusy(false);}
  }
  function change(url, key, value) {
    setPreviews(previous=>previous.map(row=>row.url===url?{...row,[key]:value}:row));
  }
  const selected=previews.filter(row=>row.selected);
  return <div className="space-y-3">
    <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-4 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="font-semibold">{data.total} applications in queue</p>
          <p className="mt-1 text-zinc-400">{data.automaticEnabled
            ? 'Matching jobs enter the queue automatically. Smart Apply prepares them while Brave is open.'
            : 'Enable automatic Smart Apply to queue matching jobs and prepare them in Brave.'}</p>
          <p className="mt-1 text-zinc-400">Close reviewed preparation tabs to free a slot. Submit and mark applications yourself.</p>
        </div>
        <button type="button" className={button} aria-pressed={Boolean(data.automaticEnabled)}
          disabled={automaticBusy||data.automaticEnabled===undefined} onClick={toggleAutomatic}>
          {data.automaticEnabled?'Pause automatic Smart Apply':'Enable automatic Smart Apply'}
        </button>
      </div>
    </div>
    <details open={sharedApplication?true:undefined} className="rounded-xl border border-zinc-800 p-4">
      <summary className="cursor-pointer font-semibold">Import WhatsApp job links</summary>
      <p className="mt-2 text-sm text-zinc-400">In WhatsApp Web, right-click a job link and choose Queue this job link in JobFinder. For several jobs, choose a text export or paste messages. Only selected links, company names and job titles are saved.</p>
      <form onSubmit={importLinks} className="mt-3 space-y-3">
        <label className="block text-sm">WhatsApp messages
          <textarea className={input} rows={4} value={filterText} maxLength={1048576}
            onChange={event=>{setFilterText(event.target.value);setPreviews([]);setMessage('');}} />
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={button} disabled={!filterText.trim()||busy} onClick={()=>preview(filterText)}>Preview job links</button>
          <label className="text-sm">Choose WhatsApp text export
            <input className="ml-2 max-w-full text-xs" type="file" accept=".txt,text/plain" disabled={busy} onChange={async event=>{
              const file=event.target.files?.[0];
              event.target.value='';
              if(!file)return;
              if(file.size>1048576){setError('Choose a text export under 1 MB.');return;}
              try {preview(await file.text());setFilterText('');}
              catch {setError('Could not read the text export.');}
            }} />
          </label>
        </div>
        {foundCount>40&&previews.length>0&&<p className="text-sm text-amber-300">Showing the first 40 of {foundCount} links. Paste a smaller selection to review the rest.</p>}
        {!!previews.length&&<>
          <ul className="max-h-96 divide-y divide-zinc-800 overflow-auto">
            {previews.map((row,index)=><li key={row.url} className="space-y-2 py-2">
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" checked={row.selected} aria-label={`Select job link ${index+1}`} onChange={event=>change(row.url,'selected',event.target.checked)} />
                <span className="break-all text-zinc-300">{row.url}</span>
              </label>
              {row.selected&&<div className="grid gap-2 sm:grid-cols-2">
                <input className={input} aria-label={`Company for job link ${index+1}`} placeholder="Company" maxLength={160} value={row.company} onChange={event=>change(row.url,'company',event.target.value)} />
                <input className={input} aria-label={`Title for job link ${index+1}`} placeholder="Job title" maxLength={160} value={row.title} onChange={event=>change(row.url,'title',event.target.value)} />
              </div>}
            </li>)}
          </ul>
          <button className={button} type="submit" disabled={busy||!selected.length||selected.some(row=>!row.company.trim()||!row.title.trim())}>Add {selected.length} to queue</button>
        </>}
        {message&&<p role="status" className="text-sm text-zinc-300">{message}</p>}
      </form>
    </details>
    {error&&<p role="alert" className="text-sm text-red-300">{error}</p>}
    {data.jobs.map(job=>{
      const href=getUrl(job.applyUrl||job.url),closed=job.queue.reason==='opening_closed';
      return <article key={job._id} className="space-y-2 rounded-xl border border-zinc-800 bg-zinc-900/60 p-4">
        <h2 className="font-semibold">{job.title}</h2>
        <p className="text-sm text-zinc-400">{job.company}{job.manualSourceKind==='whatsapp'?' · WhatsApp import':''}</p>
        <p className="text-sm font-medium text-yellow-300">{states[job.queue.state]}</p>
        {job.queue.reason&&<p className="text-sm text-zinc-400">{reasons[job.queue.reason]||'Check the application page.'}</p>}
        {Number.isInteger(job.queue.filledCount)&&<p className="text-sm text-zinc-400">{job.queue.filledCount} fields filled · {job.queue.reviewCount||0} to review</p>}
        <div className="flex flex-wrap gap-2">
          {href&&<a className={button} href={href} target="_blank" rel="noreferrer">Open application</a>}
          {!closed&&['ready','manual_needed'].includes(job.queue.state)&&
            <button type="button" className={button} disabled={busy} onClick={()=>requeue(job._id)}>Requeue preparation</button>}
          {!closed&&<button type="button" className={button} disabled={busy} onClick={()=>onMarkApplied(job)}>Mark applied</button>}
        </div>
      </article>;
    })}
    {data.total>data.limit&&<div className="flex gap-2">
      <button className={button} disabled={page<=1} onClick={()=>setPage(value=>value-1)}>Previous</button>
      <button className={button} disabled={page*data.limit>=data.total} onClick={()=>setPage(value=>value+1)}>Next</button>
    </div>}
  </div>;
}
