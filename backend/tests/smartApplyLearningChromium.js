const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const http = require('node:http');
const { chromium } = require('playwright');

test('unpacked extension fills optional controls, preserves an edit from manual submit, and skips sensitive answers', async () => {
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    if (req.url === '/thanks') { res.end('<title>Application received</title>'); return; }
    if (req.url === '/manual' || req.url === '/disabled') {
      res.end(`<title>Engineering internship application</title>
        <form method="post" action="/thanks">
          <label>Describe your technical approach <input id="manual-approach"></label>
          <label>Salary expectation <input id="private"></label>
          <button type="submit">Submit application</button>
        </form>`);
      return;
    }
    if (req.url === '/custom') {
      res.end(`<title>Engineering internship application</title>
        <section role="form"><label>Describe your technical approach <textarea id="custom-answer"></textarea></label>
          <button type="button">Send application</button>
        </section>`);
      return;
    }
    res.end(`<!doctype html><title>Engineering internship application</title>
      <form><label>First name <input id="first"></label>
      <div class="field"><label>Show us the most interesting thing you've built, ideally with AI. Link it (GitHub, demo, post) and tell us why you built it. <span aria-hidden="true">*</span></label><textarea required id="featured" placeholder="Your answer..."></textarea></div>
      <div class="field"><label>What's something you got curious about recently and went down a rabbit hole on? Keep it to 3-4 lines. <span aria-hidden="true">*</span></label><textarea required id="curiosity" placeholder="Your answer..."></textarea></div>
      <label>Describe your technical approach <textarea id="approach"></textarea></label>
      <label>Introduce yourself <textarea id="intro"></textarea></label>
      <label>Years of experience <select id="years"><option value="" disabled selected>Choose</option><option value="zero">No experience</option></select></label>
      <button type="button" role="combobox" id="duration" aria-label="Internship duration" aria-controls="durations" aria-expanded="false">Choose</button>
      <div id="durations" role="listbox" hidden><div role="option">3 months</div><div role="option" id="six">6 months</div></div>
      <label>Upload your CV <input type="file" id="resume" accept=".pdf"></label>
      <fieldset><legend>Technical skills</legend><label><input type="checkbox" id="python">Python</label><label><input type="checkbox" id="julia">Julia</label></fieldset>
      <fieldset><legend>Preferred team</legend><label><input type="radio" name="team" id="backend">Backend</label><label><input type="radio" name="team" id="frontend">Frontend</label></fieldset>
      <label>Expected salary <input id="salary"></label><button type="submit">Submit application</button></form>
      <script>const duration=document.querySelector('#duration');const menu=document.querySelector('#durations');
      duration.onclick=()=>{menu.hidden=false;duration.setAttribute('aria-expanded','true')};
      document.querySelector('#six').onclick=()=>{duration.textContent='6 months';menu.hidden=true;duration.setAttribute('aria-expanded','false')};
      window.submissions=0; document.querySelector('form').onsubmit=e=>{e.preventDefault();window.submissions++};</script>`);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const extension = path.resolve(__dirname, '../../extension/dist');
  let context;
  try {
    context = await chromium.launchPersistentContext('', { channel: 'chromium', headless: true,
      args: ['--disable-extensions-except=' + extension, '--load-extension=' + extension] });
    const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
    await worker.evaluate(async () => {
      const pdf = '%PDF-1.7\nSynthetic fixture';
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(pdf));
      const sha256 = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
      await chrome.storage.local.set({ candidateProfile: {
      identity: { name: 'Fixture Tester', email: 'fixture@example.org' },
      links: { github: 'fixture-tester' },
      projects: [{ name: 'Fixture', one_line: 'Built a test harness.' },
        { name: 'Fixture News', one_line: 'Built a bilingual news platform using retrieval and a ranking pipeline.' }],
      preferences: { default_experience_years: 0, internship_duration_months: 6 },
      skills: { languages: ['Python'] }
    }, candidateProfileReviewed: true, candidateProfileVersion: 'unit', smartApplyDefaultResume: {
      owner: 'fixture@example.org', name: 'Oncampus_Resume.pdf', encoded: btoa(pdf), sha256, version: 1
      } });
    });
    await worker.evaluate(async () => {
      await chrome.storage.local.set({ smartApplyDraftProviders: { enabled: true, gemini: 'fixture-key' } });
      globalThis.fetch = async (_url, options) => {
        const payload = JSON.parse(JSON.parse(options.body).contents[0].parts[0].text);
        const answers = payload.questions.map(q => ({ id: q.id, answer: 'I would start with the test harness I built.', facts: [0] }));
        return { ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify({ answers }) }] } }] }) };
      };
    });
    const page = await context.newPage();
    await page.goto('http://127.0.0.1:' + server.address().port);
    const send = action => worker.evaluate(async ({ url, action }) => {
      const [tab] = await chrome.tabs.query({ url });
      try { return await chrome.tabs.sendMessage(tab.id, { action }); } catch { return null; }
    }, { url: page.url(), action });
    async function waitUntil(check) {
      for (let attempt = 0; attempt < 80; attempt++) {
        const result = await check();
        if (result) return result;
        await new Promise(resolve => setTimeout(resolve, 75));
      }
      throw new Error('Timed out waiting for the extension');
    }
    async function fill() {
      await waitUntil(() => send('JF_STATUS'));
      await send('JF_START_FILL');
      return waitUntil(async () => {
        const status = await send('JF_STATUS');
        return status?.result;
      });
    }
    const first = await fill();
    assert.equal(first.success, true, first.error);
    assert.equal(first.aiStatus, 'AI drafts inserted for review.');
    assert.match(await page.locator('#featured').inputValue(), /Fixture News.*ranking pipeline.*My GitHub profile: https:\/\/github.com\/fixture-tester/s);
    const curiosity = await page.locator('#curiosity').inputValue();
    assert.match(curiosity, /Fixture News/);
    assert.equal(curiosity.split('\n').length, 3);
    assert.equal(first.fields.filter(field => /interesting thing|rabbit hole/.test(field.context.labelText)).every(field =>
      field.decision.type === 'REVIEW_DRAFT' && field.decision.source.includes('reviewed resume')), true);
    assert.equal(await page.locator('#approach').inputValue(), 'I would start with the test harness I built.');
    assert.equal(await page.locator('#first').inputValue(), 'Fixture');
    assert.equal(await page.locator('#years').inputValue(), 'zero');
    assert.equal(await page.locator('#duration').textContent(), '6 months');
    assert.equal(await page.locator('#resume').evaluate(el => el.files[0]?.name), 'Oncampus_Resume.pdf');
    assert.equal(await page.locator('#python').isChecked(), true);
    assert.equal(await page.locator('#julia').isChecked(), false);
    assert.equal(await page.evaluate(() => window.submissions), 0);
    await page.locator('#approach').fill('I would validate edge cases with a test harness.');
    await page.locator('#intro').fill('I am an engineering student who builds testing tools.');
    await page.locator('#backend').check();
    await page.locator('#salary').fill('Synthetic confidential salary');
    await page.evaluate(() => document.querySelector('form').requestSubmit());
    const keys = () => worker.evaluate(async () => Object.keys(await chrome.storage.local.get(null)).filter(key => key.startsWith('smartApplySubmitted:')));
    assert.deepEqual(await keys(), []);
    await page.getByRole('button', { name: 'Submit application' }).click();
    await waitUntil(async () => (await keys()).length === 2);
    await page.reload();
    const second = await fill();
    assert.equal(second.success, true, second.error);
    assert.equal(await page.locator('#approach').inputValue(), 'I would validate edge cases with a test harness.');
    assert.equal(await page.locator('#backend').isChecked(), true);
    assert.equal(await page.locator('#salary').inputValue(), '');
    assert.equal(await page.evaluate(() => window.submissions), 0);
    await page.goto(page.url() + '?another-job=1');
    await fill();
    assert.equal(await page.locator('#intro').inputValue(), 'I am an engineering student who builds testing tools.');
    assert.equal(await page.locator('#approach').inputValue(), 'I would start with the test harness I built.');
    await worker.evaluate(async () => {
      const { smartApplyDefaultResume } = await chrome.storage.local.get('smartApplyDefaultResume');
      smartApplyDefaultResume.encoded = btoa('%PDF-1.7\nDifferent fixture');
      await chrome.storage.local.set({ smartApplyDefaultResume, smartApplyDraftProviders: { enabled: false } });
    });
    await page.goto(page.url().split('?')[0] + '?local-only=1');
    const local = await fill();
    assert.match(local.resumeStatus, /did not match its reviewed copy/);
    assert.equal(await page.locator('#resume').evaluate(el => el.files.length), 0);
    assert.match(await page.locator('#featured').inputValue(), /Fixture News/);
    assert.equal(await page.locator('#curiosity').inputValue(), curiosity);
    assert.equal(await page.locator('#approach').inputValue(), '');

    const origin = new URL(page.url()).origin;
    await page.goto(origin + '/manual');
    await waitUntil(() => send('JF_STATUS'));
    await page.locator('#manual-approach').fill('Test the simpler design first.');
    await page.locator('#private').fill('Not for memory.');
    await page.locator('#manual-approach').press('Enter');
    await page.waitForURL(origin + '/thanks');
    await page.goto(origin + '/manual');
    await waitUntil(() => send('JF_STATUS'));
    const preview = await send('JF_PREVIEW');
    assert.equal(preview.fields.find(field => field.context.labelText.includes('technical approach')).decision.source, 'previous_manual_submit');
    await fill();
    assert.equal(await page.locator('#manual-approach').inputValue(), 'Test the simpler design first.');
    assert.equal(await page.locator('#private').inputValue(), '');

    await page.goto(origin + '/custom');
    await waitUntil(() => send('JF_STATUS'));
    await send('JF_SHOW_PANEL');
    await page.locator('#custom-answer').fill('Measure latency from the customer workflow.');
    await page.getByRole('button', { name: 'Remember answers' }).click();
    await page.getByText('Remembered 1 answers on this device.', { exact: true }).waitFor();
    await page.reload();
    await fill();
    assert.equal(await page.locator('#custom-answer').inputValue(), 'Measure latency from the customer workflow.');

    const savedKeys = (await keys()).sort();
    await worker.evaluate(() => chrome.storage.local.set({ smartApplyLearnSubmitted: false }));
    await page.goto(origin + '/disabled');
    await waitUntil(() => send('JF_STATUS'));
    await page.locator('#manual-approach').fill('Do not learn this.');
    await page.getByRole('button', { name: 'Submit application' }).click();
    await page.waitForURL(origin + '/thanks');
    await page.goto(origin + '/disabled');
    await fill();
    assert.equal(await page.locator('#manual-approach').inputValue(), '');
    assert.deepEqual((await keys()).sort(), savedKeys);
  } finally {
    await context?.close();
    await new Promise(resolve => server.close(resolve));
  }
});
