import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, Building2, Search } from 'lucide-react';
import api from '../services/api';
import CompanyContactResearch from '../components/CompanyContactResearch';
import { researchStates } from '../services/companyResearch';

const timestamp = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' });
const when = value => value ? timestamp.format(new Date(value)) : 'Never';
const money = amount => amount ? `${amount.low}${amount.high !== amount.low ? '–' + amount.high : ''} LPA` : 'Unknown';
const control = 'rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm';
const pageSize = 60;
const jobScanStates = {
  partial: 'Partial scan',
  parsed_empty: 'Board lists zero openings',
  no_jobs_or_unsupported: 'No readable job listings',
  restricted_or_error: 'Source unavailable',
  ok: 'Scan completed'
};
function jobState(portal) {
  if (portal.state === 'running') return 'Scanning';
  if (!portal.lastScannedAt) return 'Waiting for first scan';
  return jobScanStates[portal.lastScanStatus] || (portal.lastError ? 'Scan had errors' : 'Scan completed');
}

function Pay({ salary }) {
  const {fixedBase, estimatedBase, ctc, qualificationStatus} = salary;
  return <div className="space-y-1 text-sm">
    {fixedBase && <p className="font-medium text-zinc-100">{money(fixedBase)} fixed base
      {qualificationStatus === 'conflicting' && <span className="ml-1 text-amber-300">· conflicting evidence</span>}
    </p>}
    {estimatedBase && <p>{money(estimatedBase)} estimated base</p>}
    {ctc && <p>{money(ctc)} reported CTC</p>}
    {!fixedBase && !estimatedBase && !ctc && <p className="text-zinc-500">Pay unknown</p>}
    {[['Fixed base source',fixedBase],['Estimate source',estimatedBase],['CTC source',ctc]].map(([label,evidence]) => evidence?.url &&
      <a key={label} href={evidence.url} target="_blank" rel="noreferrer" className="mr-3 inline-block text-xs text-yellow-400 hover:underline">{label}</a>)}
    {fixedBase?.role && <p className="text-xs text-zinc-400">{fixedBase.role} · {fixedBase.location}{fixedBase.reportedOn ? ' · '+when(fixedBase.reportedOn).split(',')[0] : ''}</p>}
  </div>;
}

export default function Companies() {
  const [data,setData] = useState(null);
  const [search,setSearch] = useState(() => new URLSearchParams(window.location.search).get('q') || '');
  const [sort,setSort] = useState('research');
  const [coverage,setCoverage] = useState('');
  const [researchState,setResearchState] = useState('');
  const [page,setPage] = useState(0);
  const [error,setError] = useState('');
  const [scan,setScan] = useState({});
  const [targets,setTargets] = useState(null);
  const [updatingTargets,setUpdatingTargets] = useState(false);
  async function queueTargets(dryRun) {
    setUpdatingTargets(true);
    try {
      const { data: result } = await api.post('/career-watch/enqueue', { includeOutreach: true, dryRun });
      setTargets(result);
      if (!dryRun) await refresh();
    } catch { setError('Could not prepare the outreach company list.'); }
    finally { setUpdatingTargets(false); }
  }

  async function refresh() {
    try {
      const {data:latest} = await api.get('/career-watch/coverage');
      setData(latest);
      setError('');
    } catch { setError('Could not load company coverage.'); }
  }
  useEffect(() => {
    void refresh();
    const timer = setInterval(refresh,60000);
    return () => clearInterval(timer);
  },[]);

  const rows = useMemo(() => {
    const term = search.trim().toLowerCase();
    return (data?.companies || []).filter(row => {
      const nameMatch = [row.name,...row.aliases].some(name => name.toLowerCase().includes(term));
      return nameMatch && (!coverage || (coverage === 'mapped' ? row.portals.length : !row.portals.length)) &&
        (!researchState || row.research.state === researchState);
    }).sort((a,b) => {
      if (sort === 'research') {
        const priority = row => ['blocked','domain_conflict','needs_domain'].includes(row.research.state) ? -1 :
          (row.research.matchingJobs > 0 ? 100 : 0) +
          (['unscanned','stale_scan','needs_contacts','needs_verification'].includes(row.research.state) ? 10 : 0) +
          (row.regions.includes('India') ? 1 : 0);
        const gap = priority(b) - priority(a) || b.research.matchingJobs - a.research.matchingJobs;
        if (gap) return gap;
      }
      const aPay=a.salary[sort]?.low, bPay=b.salary[sort]?.low;
      if (sort !== 'name' && aPay !== bPay) return (bPay ?? -Infinity)-(aPay ?? -Infinity);
      return a.name.localeCompare(b.name);
    });
  },[data,search,sort,coverage,researchState]);
  const total = data?.companies.length || 0;
  const mapped = data?.companies.filter(company => company.portals.length).length || 0;
  const withContacts = data?.companies.filter(company => company.research.addressCount > 0).length || 0;
  const monitor = data?.monitoring;
  const activePage = Math.min(page,Math.max(0,Math.ceil(rows.length/pageSize)-1));

  async function discover(portal) {
    setScan(current=>({...current,[portal.id]:{pending:true}}));
    let message;
    try {
      const {data:result} = await api.post(`/career-watch/coverage/${portal.id}/contact-scan`);
      const messages = {
        complete:`${result.newLeads||0} new sourced leads · ${result.added||0} added to Mails`,
        incomplete:'Scan could not finish. See the attempt below.',
        not_due:'Already checked recently or a scan is running.',
        disabled:'Contact discovery is disabled.',
        stopped:'Research is paused.',
        budget_exhausted:'Today’s public request budget is used.'
      };
      message=messages[result.status] || 'Contact scan unavailable.';
      await refresh();
    } catch { message='Could not start contact research.'; }
    setScan(current=>({...current,[portal.id]:{message}}));
  }

  return <section className="mx-auto max-w-[1440px] space-y-5 p-4 md:p-8">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h1 className="flex items-center gap-3 text-2xl font-bold text-zinc-100"><Building2 className="h-6 w-6 text-yellow-400" /> Companies</h1>
        {monitor && <p className="mt-2 text-sm text-zinc-400">Job monitoring {monitor.jobsEnabled ? `on · every ${monitor.intervalHours} hours` : 'off'} · Contact discovery {monitor.contactsEnabled ? 'on' : 'off'}. Times in IST.</p>}
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => queueTargets(true)} disabled={updatingTargets} className={control}>Preview outreach targets</button>
        <button type="button" onClick={refresh} className={control}>Refresh</button>
      </div>
    </header>
    {targets && <div className="flex flex-wrap items-center gap-3 rounded-lg border border-zinc-800 p-3 text-sm" role="status">
      <span>{targets.dryRun ? 'Queue preview' : 'Queue updated'} · {targets.queued} new · {targets.updated} updated · {targets.needsPortalMapping} portal mappings pending</span>
      {targets.dryRun && <button type="button" onClick={() => queueTargets(false)} disabled={updatingTargets} className={control}>Apply queue changes</button>}
    </div>}
    {data && <dl className="grid grid-cols-2 gap-2 sm:grid-cols-5">
      {[[total,'Companies'],[mapped,'Companies with a portal'],[total-mapped,'Without a mapped portal'],[withContacts,'With recorded addresses'],[monitor.requestBudget.remaining,'Public requests left']].map(([count,label]) =>
        <div key={label} className="rounded-lg border border-zinc-800 bg-zinc-900 p-3"><dt className="text-xs text-zinc-400">{label}</dt><dd className="text-xl font-semibold text-zinc-100">{count}</dd></div>)}
    </dl>}
    <div className="flex flex-wrap gap-3 rounded-xl border border-zinc-800 bg-zinc-900 p-3">
      <label className="flex w-full min-w-0 items-center gap-2 text-sm sm:w-auto sm:flex-1">
        <Search className="h-4 w-4 shrink-0" aria-hidden="true" />
        <input aria-label="Search companies" value={search} placeholder="Search company or domain"
          onChange={event=>{setSearch(event.target.value);setPage(0);}} className={`min-w-0 flex-1 ${control}`} />
      </label>
      <select aria-label="Sort companies" value={sort} onChange={event=>{setSort(event.target.value);setPage(0);}} className={control}>
        <option value="research">Research priority</option>
        <option value="fixedBase">Fixed base, highest first</option>
        <option value="estimatedBase">Estimated base, highest first</option>
        <option value="ctc">Reported CTC, highest first</option>
        <option value="name">Company name A–Z</option>
      </select>
      <select aria-label="Contact research status" value={researchState} onChange={event=>{setResearchState(event.target.value);setPage(0);}} className={control}>
        <option value="">All contact statuses</option>
        {Object.entries(researchStates).map(([key,label]) => <option key={key} value={key}>{label}</option>)}
      </select>
      <select aria-label="Portal coverage" value={coverage} onChange={event=>{setCoverage(event.target.value);setPage(0);}} className={control}>
        <option value="">All companies</option><option value="mapped">Mapped portal</option><option value="unmapped">Portal mapping pending</option>
      </select>
    </div>
    {error && <p role="alert" className="text-red-300">{error}</p>}
    {!data && !error && <p role="status">Loading company coverage…</p>}
    {data && !rows.length && <p>No companies match this filter.</p>}
    <div className="space-y-2">
      {rows.slice(activePage*pageSize,(activePage+1)*pageSize).map(company => {
        const primary=company.portals[0];
        return <article key={company.id} className="grid gap-3 rounded-xl border border-zinc-800 bg-zinc-900 p-4 lg:grid-cols-[1.1fr_1fr_1.8fr_1fr]">
          <div>
            <h2 className="font-semibold text-zinc-100">{company.name}</h2>
            <p className="text-xs text-zinc-400">{company.regions.join(' · ')}</p>
            {!primary && <p className="mt-2 text-xs text-amber-300">{company.portalReview ? 'Portal reviewed' :
              company.monitoringUnmapped ? 'Portal mapping pending' : 'Portal monitoring not configured'}</p>}
            {!primary && company.portalReview && <div className="mt-1 space-y-1 text-xs text-zinc-300">
              <p>{company.portalReview.note}</p>
              {company.portalReview.checkedAt && <p className="text-zinc-500">Reviewed {when(company.portalReview.checkedAt)}</p>}
              {company.portalReview.evidenceUrl && <a href={company.portalReview.evidenceUrl} target="_blank" rel="noreferrer"
                className="text-yellow-400 hover:underline">Portal evidence</a>}
            </div>}
          </div>
          <Pay salary={company.salary} />
          <div className="space-y-2 text-sm">
            {company.portals.map(portal => <div key={portal.id} className="border-b border-zinc-800 pb-2 last:border-b-0 last:pb-0">
              <a href={portal.portal} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-yellow-400 hover:underline">Careers portal <ArrowUpRight className="h-3 w-3" /></a>
              <p className="break-words text-xs text-zinc-400">{new URL(portal.portal).hostname}</p>
              <p>Job attempt · {when(portal.lastScannedAt)} · {jobState(portal)}</p>
              {portal.lastBoardCoverage ? <p className="text-xs text-zinc-400">
                {portal.lastBoardCoverage.india} India listings · {portal.lastBoardCoverage.listed} on board
                {portal.lastBoardCoverage.remaining > 0 && ' · ' + portal.lastBoardCoverage.remaining + ' details pending'}
              </p> : portal.lastScannedAt && <p className="text-xs text-zinc-400">{portal.lastFound ?? 0} listings observed</p>}
              {monitor.jobsEnabled && portal.nextScanAt && <p className="text-xs text-zinc-400">Next job scan due {when(portal.nextScanAt)}</p>}
              {portal.lastError && <details className="text-xs text-amber-300"><summary className="cursor-pointer">Scan details</summary><p className="break-words">{portal.lastError}</p></details>}
              <p className="mt-1">Contact attempt · {when(portal.lastContactAttemptAt || portal.lastContactScanAt)}</p>
              {portal.lastContactCoverage?.status === 'complete' && <p className="text-xs text-zinc-400">
                {portal.lastContactCoverage.published} published · {portal.lastContactCoverage.inferred} inferred · {portal.lastContactCoverage.people} named leads
              </p>}
              {monitor.contactsEnabled && portal.nextContactScanAt && <p className="text-xs text-zinc-400">Next contact scan due {when(portal.nextContactScanAt)}</p>}
              {portal.lastContactTrigger?.title && <p className="text-xs text-zinc-400">
                Last job-triggered contact check {when(portal.lastContactTrigger.refreshedAt)} · {portal.lastContactTrigger.title}
              </p>}
              {portal.contactLastError && <p className="break-words text-xs text-amber-300">{portal.contactLastError}</p>}
              {portal.contactLastError && portal.lastContactScanAt && <p className="text-xs text-zinc-400">Last completed contact scan {when(portal.lastContactScanAt)}</p>}
              {monitor.contactsEnabled && portal.employerDomain && <button type="button" disabled={scan[portal.id]?.pending} onClick={()=>discover(portal)}
                className="mt-2 rounded border border-zinc-700 px-2 py-1 text-xs text-zinc-200 hover:bg-zinc-800 disabled:opacity-50">
                {scan[portal.id]?.pending ? 'Searching…' : 'Search contacts if due'}
              </button>}
              {scan[portal.id]?.message && <p role="status" className="text-xs text-zinc-400">{scan[portal.id].message}</p>}
            </div>)}
            {!primary && <p className="text-sm text-zinc-500">Job attempt · Never</p>}
          </div>
          <div className="space-y-1 text-xs text-zinc-300">
            <Link to="/" state={{employer:company.name}} className="text-sm text-yellow-400 hover:underline">View contacts in Mails</Link>
            <CompanyContactResearch company={company} onImport={refresh} />
          </div>
        </article>;
      })}
    </div>
    {data && rows.length > 0 && <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
      <button type="button" disabled={activePage===0} onClick={()=>setPage(activePage-1)} className={`${control} disabled:opacity-40`}>Previous</button>
      <p>{activePage*pageSize+1}–{Math.min((activePage+1)*pageSize,rows.length)} of {rows.length}</p>
      <button type="button" disabled={(activePage+1)*pageSize>=rows.length} onClick={()=>setPage(activePage+1)} className={`${control} disabled:opacity-40`}>Next</button>
    </div>}
  </section>;
}
