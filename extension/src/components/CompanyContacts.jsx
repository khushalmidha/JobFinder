import { useState } from 'react';
import { companyCaptureDomain, companyCaptureSource } from '../utils/companyCapture.js';

const labels = { recruiter: 'Recruiter / HR', hiring_manager: 'Hiring manager', role_inbox: 'Recruiting inbox' };
const button = 'rounded-lg border border-zinc-700 px-3 py-2 text-sm font-semibold disabled:opacity-50';
const primary = 'rounded-lg bg-yellow-400 px-3 py-2 text-sm font-bold text-zinc-950 hover:bg-yellow-300 disabled:opacity-50';
const statusLabels = {
  company_blocked: 'This employer is blocked in JobFinder.',
  stopped: 'Research is paused in JobFinder.',
  budget_exhausted: 'Your research request budget is exhausted.',
  source_unavailable: 'The employer’s public pages could not be read.',
};

function httpUrl(value) {
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url.href : '';
  } catch {
    return '';
  }
}

export function CompanyContacts({ token, backendUrl, openSettings, initialDomain }) {
  const [domainInput, setDomainInput] = useState(initialDomain);
  const [leadRows, setLeadRows] = useState([]);
  const [selected, setSelected] = useState(new Set());
  const [role, setRole] = useState('');
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const destination = httpUrl(backendUrl);
  const domain = companyCaptureDomain(domainInput.trim());
  const displayed = leadRows.filter(row => !role || row.kind === role);
  const selectable = displayed.filter(row => !row.importedToContactAt);
  const ready = selectable.filter(row => selected.has(row._id));

  async function request(action, body) {
    if (!destination) throw new Error('Set a valid JobFinder URL in Extension Settings.');
    const response = await fetch(new URL('/api/professional-discovery/company-capture/' + action, destination), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(60000),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || 'JobFinder could not complete the request.');
    return result;
  }

  async function findContacts(event) {
    event.preventDefault();
    if (!domain || !token || busy) return;
    setBusy('scan');
    setError('');
    setMessage('');
    setRole('');
    setLeadRows([]);
    setSelected(new Set());
    try {
      const sourceUrl = companyCaptureSource(domainInput.trim());
      const result = await request('scan', { domain, ...(sourceUrl ? { sourceUrl } : {}) });
      setLeadRows(result.leads);
      setSelected(new Set(result.leads.filter(row => !row.importedToContactAt).map(row => row._id)));
      const summary = result.leads.length ? `${result.leads.length} published contacts found.` :
        statusLabels[result.status] || 'No published recruiting addresses found.';
      setMessage(summary + (result.limitedByRobots ? ' Search was limited to public entry pages.' : ''));
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy('');
    }
  }

  async function saveContacts() {
    if (!ready.length || busy) return;
    setBusy('save');
    setError('');
    setMessage('');
    try {
      const result = await request('import', { leadIds: ready.map(row => row._id) });
      const saved = new Set(result.results.filter(row => ['added_unverified', 'added_verified', 'duplicate'].includes(row.status)).map(row => row.email));
      setLeadRows(rows => rows.map(row => saved.has(row.email.trim().toLowerCase()) ? { ...row, importedToContactAt: true } : row));
      setSelected(previous => new Set([...previous].filter(id => !ready.some(row => row._id === id))));
      setMessage(`${result.added} added · ${result.duplicates} already saved · ${result.staged} pending checks · ${result.excluded} excluded`);
    } catch {
      setError('JobFinder could not confirm the save. Check Mails, then retry the same selection if needed.');
    } finally {
      setBusy('');
    }
  }

  function toggleVisible() {
    const allSelected = selectable.every(row => selected.has(row._id));
    const next = new Set(selected);
    for (const { _id } of selectable) {
      if (allSelected) next.delete(_id);
      else next.add(_id);
    }
    setSelected(next);
  }

  return <main className="mx-auto max-w-3xl space-y-5 p-5">
    <header className="space-y-1">
      <h1 className="text-xl font-bold">Company Contacts</h1>
      <p className="text-sm text-zinc-400">Find published work addresses on the employer’s careers site and job boards.</p>
    </header>
    {!token && <button type="button" className={button} onClick={openSettings}>Sign in through Extension Settings</button>}
    <form onSubmit={findContacts} className="space-y-2">
      <label htmlFor="capture-domain" className="block text-sm font-semibold">Official company website</label>
      <div className="flex flex-wrap gap-2">
        <input id="capture-domain" value={domainInput} placeholder="company.com" disabled={Boolean(busy)}
          onChange={event => { setDomainInput(event.target.value); setLeadRows([]); setSelected(new Set()); setMessage(''); setError(''); }}
          className="min-w-52 flex-1 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm" />
        <button className={primary} disabled={!token || !domain || Boolean(busy)}>Find contacts</button>
      </div>
      {/linkedin\.com/i.test(domainInput) && !domain && <p className="text-sm text-amber-300">Enter the company’s official website instead of its LinkedIn URL.</p>}
    </form>
    {busy && <p role="status" className="text-sm text-yellow-300">{busy === 'scan' ? 'Checking public employer sources…' : 'Saving selected contacts…'}</p>}
    {message && <p role="status" className="text-sm text-zinc-300">{message}</p>}
    {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
    {leadRows.length > 0 && <section className="space-y-3" aria-label="Published contacts">
      <div className="flex flex-wrap items-center gap-2">
        <label className="text-sm" htmlFor="capture-role">Role</label>
        <select id="capture-role" value={role} onChange={event => setRole(event.target.value)}
          className="rounded-lg border border-zinc-700 bg-zinc-900 p-2 text-sm">
          <option value="">All roles</option>
          {Object.entries(labels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
        <button type="button" className={button} onClick={toggleVisible}
          disabled={!selectable.length || Boolean(busy)}>Toggle visible contacts</button>
      </div>
      <ul className="max-h-80 divide-y divide-zinc-800 overflow-auto rounded-lg border border-zinc-800">
        {displayed.map(row => <li key={row._id} className="flex flex-wrap items-start justify-between gap-2 bg-zinc-900 px-3 py-2">
          <label className="flex items-start gap-2">
            <input type="checkbox" className="mt-1 accent-yellow-400" checked={selected.has(row._id)}
              disabled={Boolean(busy || row.importedToContactAt)}
              onChange={event => {
                const next = new Set(selected);
                if (event.target.checked) next.add(row._id);
                else next.delete(row._id);
                setSelected(next);
              }} />
            <span className="text-sm">
              {row.name && <strong>{row.name} · </strong>}{row.email}
              <span className="block text-xs text-zinc-400">{labels[row.kind]} · {row.importedToContactAt ? 'Saved' : 'Mailbox unverified'}</span>
            </span>
          </label>
          {httpUrl(row.sourceUrl) && <a className="text-xs text-yellow-300 hover:underline" href={httpUrl(row.sourceUrl)} target="_blank" rel="noreferrer">View source</a>}
        </li>)}
        {!displayed.length && <li className="p-3 text-sm text-zinc-400">No contacts match this role.</li>}
      </ul>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className={primary} onClick={saveContacts}
          disabled={!token || !ready.length || Boolean(busy)}>Save {ready.length} to JobFinder</button>
        {destination && <a href={destination} target="_blank" rel="noreferrer" className="text-sm text-yellow-300 hover:underline">Open Mails</a>}
      </div>
    </section>}
  </main>;
}
