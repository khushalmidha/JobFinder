import { useState } from 'react';
import api from '../services/api';
import { researchStates } from '../services/companyResearch';

const evidenceLabels = {
  verified: 'Mailbox verified',
  personally_checked: 'Personally checked',
  published: 'Publicly listed',
  inferred: 'Inferred',
  unverified: 'Saved, unverified',
  pending: 'Pending check',
  stale: 'Source needs refresh'
};
const roles = { recruiter: 'Recruiter / HR', hiring_manager: 'Hiring manager', role_inbox: 'Recruiting inbox' };
const button = 'rounded-lg border border-zinc-700 px-2.5 py-1.5 font-medium disabled:opacity-50';

export default function CompanyContactResearch({ company, onImport }) {
  const [data, setData] = useState(null);
  const [role, setRole] = useState('');
  const [selected, setSelected] = useState(new Set());
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  async function load() {
    const result = await api.get('/career-watch/coverage/research', { params: { companyId: company.id } });
    setData(result.data.research);
    setSelected(new Set());
  }

  async function open(event) {
    if (!event.currentTarget.open || busy) return;
    setBusy(true);
    setMessage('');
    try { await load(); }
    catch { setMessage('Could not load contact evidence. Close and reopen to retry.'); }
    finally { setBusy(false); }
  }

  async function save() {
    setBusy(true);
    setMessage('');
    try {
      const { data: result } = await api.post('/professional-discovery/company-capture/import', { leadIds: [...selected] });
      setMessage(`${result.added} added to Mails · ${result.duplicates} already saved · ${result.staged} pending · ${result.excluded} excluded`);
      await Promise.all([load(), onImport()]);
    } catch { setMessage('Could not confirm the import. Reopen and check the saved rows before retrying.'); }
    finally { setBusy(false); }
  }

  const { research } = company;
  const addresses = (data?.addresses || []).filter(row => !role || row.kind === role);
  const people = (data?.people || []).filter(row => !role || row.kind === role);

  return <div className="min-w-0 space-y-1.5 text-xs text-zinc-300">
    <p className="font-medium text-zinc-100">{researchStates[research.state]}</p>
    {research.matchingJobs > 0 && <p className="text-yellow-300">{research.matchingJobs} matching India {research.matchingJobs === 1 ? 'job' : 'jobs'}</p>}
    <p>{research.addressCount} work addresses · {research.peopleCount} people leads</p>
    {Object.entries(evidenceLabels).filter(([key]) => research.counts[key]).map(([key, label]) =>
      <p key={key}>{label} · {research.counts[key]}</p>)}
    {(research.addressCount > 0 || research.peopleCount > 0) && <details onToggle={open} className="rounded-lg border border-zinc-800 p-2">
      <summary className="cursor-pointer font-medium text-yellow-300">Review research evidence</summary>
      <div className="mt-2 space-y-2">
        {busy && <p role="status">Checking research records…</p>}
        {message && <p role="status">{message}</p>}
        {data && <>
          <label className="flex items-center gap-2">Role
            <select value={role} onChange={event => { setRole(event.target.value); setSelected(new Set()); }}
              className="min-w-0 rounded border border-zinc-700 bg-zinc-950 px-1.5 py-1">
              <option value="">All roles</option>
              {Object.entries(roles).map(([key, label]) => <option key={key} value={key}>
                {label} ({Object.values(data.roles[key]).reduce((sum, count) => sum + count, 0)})
              </option>)}
            </select>
          </label>
          {data.addressCount > data.addresses.length && <p>Showing the first {data.addresses.length} of {data.addressCount} addresses.</p>}
          {data.peopleCount > data.people.length && <p>Showing {data.people.length} of {data.peopleCount} people leads.</p>}
          <ul className="max-h-72 divide-y divide-zinc-800 overflow-auto">
            {addresses.map(row => <li key={row.email} className="space-y-1 py-2">
              <div className="flex items-start gap-2">
                {row.leadId && !row.saved && ['verified','published'].includes(row.category) && <input type="checkbox"
                  aria-label={`Select ${row.email}`} checked={selected.has(row.leadId)} disabled={busy} onChange={event => {
                    const ids = new Set(selected);
                    if (event.target.checked) ids.add(row.leadId);
                    else ids.delete(row.leadId);
                    setSelected(ids);
                  }} />}
                <p className="min-w-0 wrap-anywhere font-medium text-zinc-100">{row.email}</p>
              </div>
              {row.name && <p className="wrap-anywhere">{row.name}</p>}
              <p>{roles[row.kind]} · {evidenceLabels[row.category]}{row.saved ? ' · In Mails' : ''}</p>
              {row.sourceUrl && <a href={row.sourceUrl} target="_blank" rel="noreferrer" className="text-yellow-300 hover:underline">Address source</a>}
            </li>)}
            {people.map(row => <li key={row.id} className="space-y-1 py-2">
              <a href={row.sourceUrl} target="_blank" rel="noreferrer" className="wrap-anywhere font-medium text-yellow-300 hover:underline">{row.name}</a>
              <p>{row.title || roles[row.kind]} · {row.sourceType === 'apollo_discovery' ? 'Apollo name preview' : 'Name only'}</p>
            </li>)}
            {!addresses.length && !people.length && <li className="py-2">No research records for this role.</li>}
          </ul>
          <button type="button" className={button} disabled={busy || !selected.size} onClick={save}>Save selected to Mails ({selected.size})</button>
        </>}
      </div>
    </details>}
  </div>;
}
