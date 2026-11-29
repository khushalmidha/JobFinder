import { useEffect, useState } from 'react';
import api from '../services/api';

const states = {
  not_started: 'Waiting for first scan',
  busy: 'Scan in progress',
  complete: 'Up to date',
  backfill: 'More history to scan',
  error: 'Scan incomplete. Check mailbox access or retry.'
};

export default function MailboxMonitor({ onScanned }) {
  const [status, setStatus] = useState({ automatic: false, accounts: [] });
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState('');
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    let alive = true;
    const refresh = async () => {
      try {
        const { data } = await api.get('/mail/mailbox-monitor');
        if (alive) setStatus(data);
      } catch { if (alive) setError('Mailbox status unavailable.'); }
    };
    refresh();
    const timer = setInterval(refresh, 60000);
    return () => { alive = false; clearInterval(timer); };
  }, []);

  async function scan() {
    setScanning(true);
    setError('');
    try {
      const { data } = await api.post('/mail/mailbox-monitor/scan');
      setStatus(previous => ({ ...previous, accounts: data.accounts }));
      await onScanned?.();
    } catch { setError('Scan incomplete. Retry from the last saved page.'); }
    finally { setScanning(false); }
  }

  return (
    <details onToggle={event => setExpanded(event.currentTarget.open)} className="rounded-lg border border-zinc-800 px-3 py-2 text-sm text-zinc-300">
      <summary className="cursor-pointer">Mailbox replies &amp; bounces</summary>
      {expanded && <div className="mt-3 space-y-2">
        <p>{status.automatic ? 'Automatic checks every 15 minutes after the first scan.' : 'Manual scans available.'}</p>
        {status.accounts.map(account => (
          <div key={account.senderEmail} className="break-words">
            <strong>{account.senderEmail}</strong>
            <p>{states[account.state]}{account.checkedAt && ` · ${new Date(account.checkedAt).toLocaleString()}`}</p>
            {account.checkedAt && <p className="text-xs text-zinc-400">{account.replies} replies · {account.autoReplies} auto-replies · {account.hardBounced} hard bounces · {account.deliveryReview} to review</p>}
          </div>
        ))}
        {error && <p role="alert" className="text-red-300">{error}</p>}
        <button type="button" onClick={scan} disabled={scanning || !status.accounts.length} className="rounded border border-zinc-700 px-3 py-1.5 disabled:opacity-50">
          {scanning ? 'Scanning…' : 'Scan connected mailboxes'}
        </button>
      </div>}
    </details>
  );
}
