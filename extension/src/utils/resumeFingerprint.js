export async function resumeFingerprint(bytes) {
  if (!globalThis.crypto?.subtle) throw new Error('Open a secure application page to verify the saved PDF.');
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}
