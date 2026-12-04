const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const { once } = require('node:events');
const path = require('node:path');
const { test } = require('node:test');
const { chromium } = require('playwright');

test('built extension previews public sources and saves only selected rows in the active role', { timeout: 120000 }, async t => {
  const { companyCaptureDomain, companyCaptureSource } = await import('../../extension/src/utils/companyCapture.js');
  assert.equal(companyCaptureDomain('https://www.employer.example/careers?session=hidden'), 'employer.example');
  assert.equal(companyCaptureDomain('https://in.linkedin.com/company/employer/'), '');
  assert.equal(companyCaptureSource('https://www.employer.example/careers?session=hidden#section'), 'https://www.employer.example/careers');

  const rows = [
    { _id: 'recruiter-1', email: 'recruiter@employer.example', kind: 'recruiter', sourceUrl: 'https://employer.example/careers' },
    { _id: 'manager-1', email: 'Manager@employer.example', kind: 'hiring_manager', sourceUrl: 'https://employer.example/team' },
  ];
  const requests = [];
  const server = createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    requests.push({ path: request.url, authorization: request.headers.authorization, body: JSON.parse(body) });
    const data = request.url.endsWith('/scan') ? { leads: rows, status: 'complete' } : {
      added: 1, duplicates: 0, staged: 0, excluded: 0,
      results: [{ email: 'manager@employer.example', status: 'added_unverified' }],
    };
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify(data));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));

  const base = 'http://127.0.0.1:' + server.address().port;
  const dist = path.resolve(__dirname, '../../extension/dist');
  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium', headless: true,
    args: ['--disable-extensions-except=' + dist, '--load-extension=' + dist],
  });
  t.after(() => context.close());
  await context.route('**/*', route => {
    const url = route.request().url();
    return url.startsWith(base) || url.startsWith('chrome-extension:') ? route.continue() : route.abort();
  });
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  const popup = await context.newPage();
  await popup.goto('chrome-extension://' + new URL(worker.url()).hostname + '/index.html');
  await popup.evaluate(base => chrome.storage.local.set({ token: 'synthetic-test-token', backendUrl: base }), base);

  const opened = context.waitForEvent('page');
  await popup.getByRole('button', { name: 'Find company contacts', exact: true }).click();
  const capture = await opened;
  capture.setDefaultTimeout(15000);
  const domain = capture.getByLabel('Official company website');
  await domain.fill('https://www.linkedin.com/company/employer');
  assert.equal(await capture.getByRole('button', { name: 'Find contacts' }).isDisabled(), true);
  assert.equal(requests.length, 0);

  await domain.fill('https://www.employer.example/careers?session=hidden#section');
  await capture.getByRole('button', { name: 'Find contacts' }).click();
  await capture.getByText('2 published contacts found.').waitFor();
  await capture.getByText('Recruiter / HR · Mailbox unverified', { exact: true }).waitFor();
  assert.equal(await capture.getByRole('link', { name: 'View source' }).count(), 2);
  assert.equal(requests.length, 1);
  await capture.getByLabel('Role', { exact: true }).selectOption('hiring_manager');
  await capture.getByRole('button', { name: 'Save 1 to JobFinder' }).click();
  await capture.getByText('1 added · 0 already saved · 0 pending checks · 0 excluded').waitFor();
  assert.equal(await capture.getByRole('checkbox').isDisabled(), true);
  assert.deepEqual(requests, [
    { path: '/api/professional-discovery/company-capture/scan', authorization: 'Bearer synthetic-test-token',
      body: { domain: 'employer.example', sourceUrl: 'https://www.employer.example/careers' } },
    { path: '/api/professional-discovery/company-capture/import', authorization: 'Bearer synthetic-test-token', body: { leadIds: ['manager-1'] } },
  ]);
});
