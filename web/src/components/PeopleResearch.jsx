import { useState } from 'react';
import api from '../services/api';

const control = 'rounded border border-zinc-700 px-3 py-2 disabled:opacity-50';

export default function PeopleResearch() {
  const [csv, setCsv] = useState('');
  const [domain, setDomain] = useState('');
  const [preview, setPreview] = useState(null);
  const [people, setPeople] = useState(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  async function run(operation) {
    setBusy(true);
    setMessage('');
    try { await operation(); }
    catch (error) { setMessage(error.response?.data?.error || 'Research action failed.'); }
    finally { setBusy(false); }
  }

  async function importPeople(dryRun) {
    const { data } = await api.post('/professional-discovery/people/import', { csv, dryRun });
    setPreview(dryRun ? data : null);
    if (!dryRun) setMessage(`${data.accepted.length} people accepted · ${data.guessesSaved} new inferred addresses in Pattern candidates.`);
  }

  async function viewPeople() {
    const { data } = await api.get('/professional-discovery/people', { params: domain.trim() ? { domain: domain.trim() } : {} });
    setPeople(data.people);
  }

  async function download(path, filename) {
    const { data } = await api.get('/professional-discovery/'+path, { responseType: 'blob' });
    const url = URL.createObjectURL(data);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return <details className="rounded-lg border border-zinc-800 p-3 text-sm text-zinc-300">
    <summary className="cursor-pointer">Research imports &amp; outreach tracker</summary>
    <div className="mt-3 space-y-3">
      <label className="block">
        People CSV · name,title,company,source_url
        <textarea rows="3" value={csv} onChange={event => { setCsv(event.target.value); setPreview(null); }}
          className="mt-1 block w-full rounded border border-zinc-700 bg-zinc-950 p-2" />
      </label>
      <input type="file" accept=".csv,text/csv" aria-label="Choose research CSV" onChange={async event => {
        const file = event.currentTarget.files?.[0];
        setPreview(null);
        if (!file) return;
        if (file.size > 100000) { setMessage('Choose a CSV within 100 KB.'); return; }
        try { setCsv(await file.text()); } catch { setMessage('Could not read this CSV.'); }
      }} />
      <div className="flex flex-wrap gap-2">
        <button type="button" className={control} disabled={busy || !csv.trim()} onClick={() => run(() => importPeople(true))}>Preview people</button>
        {preview?.accepted.length > 0 && <button type="button" className={control} disabled={busy} onClick={() => run(() => importPeople(false))}>Save research leads</button>}
        <button type="button" className={control} disabled={busy} onClick={() => run(() => download('people/targets','jobfinder-india-research-targets.csv'))}>Download India research targets</button>
      </div>
      {preview && <div className="max-h-44 overflow-auto" role="status">
        <p>{preview.accepted.length} ready · {preview.excluded.length} excluded · {preview.guessPreviewCount} new inferred addresses supported by existing evidence</p>
        {preview.accepted.map(person => <p key={person.domain + person.name}>{person.name} · {person.title} · {person.company}</p>)}
        {preview.excluded.map(row => <p key={row.row}>Row {row.row} · {row.reason}</p>)}
      </div>}
      <label className="block">
        Employer domain
        <input value={domain} onChange={event => setDomain(event.target.value)} placeholder="company.com"
          className="mt-1 block w-full rounded border border-zinc-700 bg-zinc-950 p-2" />
      </label>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={control} disabled={busy || !domain.trim()} onClick={() => run(async () => {
          const { data } = await api.post('/professional-discovery/people/apollo', { domain });
          setMessage(`${data.namesFound} Apollo research leads · 0 email credits used`);
          await viewPeople();
        })}>Find names with Apollo</button>
        <button type="button" className={control} disabled={busy} onClick={() => run(viewPeople)}>Show research leads</button>
        <button type="button" className={control} disabled={busy} onClick={() => run(() => download('outreach-tracker','Outreach_Tracker.xlsx'))}>Download outreach tracker</button>
      </div>
      {message && <p role="status">{message}</p>}
      {people && <ul className="max-h-48 space-y-2 overflow-auto">
        {!people.length && <li>No research leads for this filter.</li>}
        {people.map(person => <li key={person._id}>
          <a className="text-yellow-400 hover:underline" href={person.sourceUrl} target="_blank" rel="noreferrer">{person.name || 'Name not disclosed'}</a>
          {' · '}{person.title}{' · '}{person.company}
        </li>)}
      </ul>}
    </div>
  </details>;
}
