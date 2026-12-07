import { useState } from 'react';

export function PrepareApplicationQueue({ openSettings }) {
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  const [tabs,setTabs]=useState([]);
  async function prepare(batch) {
    if (busy) return;
    setBusy(true);
    setMessage('');
    try {
      const result=await chrome.runtime.sendMessage({action:'JF_PREPARE_NEXT',batch});
      setMessage(result?.message||'Check Application queue for the latest status.');
      if(result?.tabs?.length)setTabs(previous=>[...previous,...result.tabs]);
    } catch { setMessage('This run was interrupted. The application remains in JobFinder.'); }
    finally { setBusy(false); }
  }
  async function openTab(tab) {
    try {
      const opened=await chrome.tabs.update(tab.id,{active:true});
      if(opened.windowId!==undefined)await chrome.windows.update(opened.windowId,{focused:true});
    } catch {setMessage('That tab closed. Use Open application or Requeue preparation in JobFinder.');}
  }
  return <main className="mx-auto max-w-xl space-y-4 p-5">
    <h1 className="text-xl font-semibold">Prepare a queued application</h1>
    <p className="text-sm text-zinc-300">Smart Apply opens queued applications in background tabs and fills fields from your reviewed profile. Review each form before attaching files or submitting.</p>
    <p className="text-sm text-zinc-400">Enable automatic preparation from Jobs → Application queue in JobFinder to run while Brave is open.</p>
    <div className="flex flex-wrap gap-2">
      <button className="rounded-lg bg-yellow-400 px-3 py-2 text-sm font-semibold text-zinc-950 disabled:opacity-50"
        disabled={busy} onClick={()=>prepare(false)}>{busy?'Preparing…':'Prepare next job'}</button>
      <button className="rounded-lg border border-zinc-700 px-3 py-2 text-sm disabled:opacity-50"
        disabled={busy} onClick={()=>prepare(true)}>Prepare up to 3</button>
      <button className="rounded-lg border border-zinc-700 px-3 py-2 text-sm" onClick={openSettings}>Extension Settings</button>
    </div>
    {message&&<p role="status" className="text-sm text-zinc-300">{message}</p>}
    {tabs.length>0&&<ul className="space-y-2">
      {tabs.map(tab=><li key={tab.id}><button type="button" className="text-sm text-yellow-300 underline" onClick={()=>openTab(tab)}>Open {tab.title}</button></li>)}
    </ul>}
  </main>;
}
