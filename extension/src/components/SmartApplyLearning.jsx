import React, { useEffect, useState } from 'react';
import { SlidersHorizontal } from 'lucide-react';
import ApplySectionTitle from './ApplySectionTitle.jsx';
import { draftSettingsKey } from '../utils/fieldDraftProviders.js';
import { submissionPreference } from '../utils/submissionMemory.js';

export default function SmartApplyLearning() {
  const [settings, setSettings] = useState({ enabled: false, antigravity: false, background: false, primary: 'gemini', gemini: '', groq: '' });
  const [learning, setLearning] = useState(true);
  const [message, setMessage] = useState('');
  useEffect(() => {
    chrome.storage.local.get([draftSettingsKey, submissionPreference]).then(data => {
      if (data[draftSettingsKey]) setSettings(current => ({ ...current, ...data[draftSettingsKey] }));
      setLearning(data[submissionPreference] !== false);
    });
  }, []);
  async function save(event) {
    event.preventDefault();
    await chrome.storage.local.set({ [draftSettingsKey]: settings, [submissionPreference]: learning });
    setMessage('Saved locally.');
  }
  async function connectAntigravity() {
    try {
      const granted=await chrome.permissions.request({permissions:['nativeMessaging']});
      if (!granted) { setMessage('Brave did not grant desktop drafting access.'); return; }
      const status=await chrome.runtime.sendMessage({action:'JF_ANTIGRAVITY_STATUS'});
      if (!status?.ready) { setMessage('Desktop helper not found. Check the JobFinder Windows companion setup.'); return; }
      const data=await chrome.storage.local.get(draftSettingsKey);
      await chrome.storage.local.set({[draftSettingsKey]:{...data[draftSettingsKey],antigravity:true}});
      setSettings(current=>({...current,antigravity:true}));
      setMessage('Antigravity connected on this device.');
    } catch { setMessage('Could not connect to the desktop helper.'); }
  }
  async function forget() {
    try {
      const result = await chrome.runtime.sendMessage({ action: 'JF_CLEAR_ANSWERS' });
      setMessage(result?.success ? 'Remembered answers cleared on this device.' : result?.error || 'Could not clear answers.');
    } catch { setMessage('Could not clear answers. Reopen the extension and try again.'); }
  }
  return <details className="smart-card smart-section">
    <ApplySectionTitle icon={SlidersHorizontal} title="AI drafts and submitted answers" />
    <form className="smart-section-body space-y-3" onSubmit={save}>
      <div className="space-y-2 border-b border-zinc-800 pb-3">
        <label className="flex items-start gap-2"><input className="mt-1" type="checkbox" checked={learning} onChange={e => setLearning(e.target.checked)} /> Learn answers when I submit a form</label>
        <button type="button" className="text-xs text-zinc-300 underline underline-offset-2" onClick={forget}>Clear learned submitted answers</button>
      </div>
      <label className="flex items-start gap-2"><input className="mt-1" type="checkbox" checked={settings.enabled} onChange={e => setSettings({ ...settings, enabled: e.target.checked })} /> Use AI to draft unanswered professional questions</label>
      <p className="smart-muted">Your chosen provider receives the question and selected resume facts.</p>
      <label className="block space-y-1">First provider <select className="smart-input" value={settings.primary} onChange={e => setSettings({ ...settings, primary: e.target.value })}>
        <option value="gemini">Gemini Flash-Lite</option><option value="groq">Groq GPT-OSS 20B</option>
      </select></label>
      <label className="block space-y-1">Gemini API key <input className="smart-input" type="password" autoComplete="off" value={settings.gemini} onChange={e => setSettings({ ...settings, gemini: e.target.value })} /></label>
      <label className="block space-y-1">Groq API key <input className="smart-input" type="password" autoComplete="off" value={settings.groq} onChange={e => setSettings({ ...settings, groq: e.target.value })} /></label>
      <div className="space-y-2 border-t border-zinc-800 pt-3">
        {settings.antigravity
          ? <label className="flex gap-2"><input type="checkbox" checked={settings.antigravity} onChange={e=>setSettings({...settings,antigravity:e.target.checked})} /> Use Antigravity as desktop fallback</label>
          : <button type="button" className="smart-button" onClick={connectAntigravity}>Connect Antigravity Desktop</button>}
        <p className="smart-muted">Antigravity receives eligible questions and selected resume facts through its signed-in desktop account.</p>
        <label className="flex gap-2"><input type="checkbox" checked={settings.background} onChange={e=>setSettings({...settings,background:e.target.checked})} /> Use configured AI while preparing queued forms</label>
      </div>
      <button type="submit" className="smart-button">Save AI and learning settings</button>
      {message && <p role="status">{message}</p>}
    </form>
  </details>;
}
