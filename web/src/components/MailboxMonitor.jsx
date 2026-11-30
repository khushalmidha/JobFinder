import { useEffect, useState } from 'react';
import api from '../services/api';

const mailboxLabels = { verified: 'Mailbox verified at send', catch_all: 'Catch-all at send', unverified: 'Unverified at send' };
function deliveryLabel(row) {
  if (row.status === 'bounced') return 'Confirmed bounce';
  if (row.replyReceivedAt) return 'Reply received';
  if (row.autoReplyReceivedAt) return 'Auto-reply received';
  if (row.deliveryReviewCode) return 'Delivery under review · ' + row.deliveryReviewCode;
  if (row.status === 'delivered') return 'Delivery confirmed';
  if (row.status === 'failed') return 'Send failed';
  return 'Accepted by SMTP · awaiting delivery evidence';
}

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
  const [recent, setRecent] = useState([]);

  useEffect(() => {
    let alive = true;
    const refresh = async () => {
      try {
        const { data } = await api.get('/mail/mailbox-monitor');
        if (alive) setStatus(data);
      } catch { if (alive) setError('Mailbox status unavailable.'); }
    };
    refresh();
    const timer = setInterval(refresh, 15000);
    return () => { alive = false; clearInterval(timer); };
  }, []);

  useEffect(() => {
    if (!expanded) return;
    let active = true;
    const load = async () => {
      try {
        const { data } = await api.get('/mail/delivery-checks');
        if (active) setRecent(data.rows);
      } catch { if (active) setError('Recent delivery checks unavailable.'); }
    };
    load();
    const timer = setInterval(load, 15000);
    return () => { active = false; clearInterval(timer); };
  }, [expanded]);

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
        <p>{status.automatic ? 'Checks run shortly after each send, with recurring checks for later replies and bounces.' : 'Manual scans available.'}</p>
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
        {!!recent.length && <ul className="max-h-52 space-y-2 overflow-auto border-t border-zinc-800 pt-2" aria-label="Recent delivery checks">
          {recent.map(row => <li key={row._id} className="break-all">
            <span>{row.recipientEmail}</span>
            <p className="text-xs text-zinc-400">{mailboxLabels[row.mailboxStatusAtSend] || 'Mailbox proof status unavailable'} · {deliveryLabel(row)}</p>
          </li>)}
        </ul>}
      </div>}
    </details>
  );
}
