'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sherlock-web-test-'));
process.env.MOCK_SEARCH = '1';
process.env.AUDIT_DB_PATH = path.join(tempDir, 'audit.sqlite3');
const { createServer } = require('../server');

function cookieFrom(response) {
  const value = response.headers.get('set-cookie');
  assert.ok(value, 'server should issue a session cookie');
  return value.split(';')[0];
}

async function jsonRequest(base, route, cookie, options = {}) {
  const response = await fetch(`${base}${route}`, {
    ...options,
    headers: { ...(options.headers || {}), ...(cookie ? { Cookie: cookie } : {}) },
  });
  const data = response.status === 204 ? null : await response.json();
  return { response, data };
}

test('session results are ephemeral while audit history persists', async t => {
  const server = createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  const page = await fetch(base);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Новая проверка/);
  const script = await fetch(`${base}/app.js`);
  assert.equal(script.status, 200);

  const start = await fetch(`${base}/api/session`);
  const cookie = cookieFrom(start);
  assert.equal(start.status, 200);

  const search = await jsonRequest(base, '/api/search', cookie, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      fullName: 'Temporary Test Person',
      email: 'temporary@example.test',
      usernames: 'alice_test',
      operator: 'tester',
      riskFactors: [{ key: 'email_leak_with_password', confidence: 1 }],
      profileUrls: [],
    }),
  });
  assert.equal(search.response.status, 200);
  assert.equal(search.data.risk.score, 16);
  assert.equal(search.data.risk.level, 'Высокий');
  assert.equal(search.data.risk.flags[0].impact, 4);
  assert.equal(search.data.risk.flags[0].exposure, 4);
  assert.equal(search.data.risk.flags[0].confidence, 1);
  assert.equal(search.data.sources.length, 1);
  const scanId = search.data.id;

  const report = await jsonRequest(base, `/api/scans/${scanId}`, cookie);
  assert.equal(report.response.status, 200);
  assert.equal(report.data.fullName, 'Temporary Test Person');

  const source = await fetch(`${base}/source/${scanId}/0`, { headers: { Cookie: cookie }, redirect: 'manual' });
  assert.equal(source.status, 302);
  assert.equal(source.headers.get('location'), 'https://example.com/alice_test');

  const secondSession = await fetch(`${base}/api/session`);
  const secondCookie = cookieFrom(secondSession);
  const inaccessible = await jsonRequest(base, `/api/scans/${scanId}`, secondCookie);
  assert.equal(inaccessible.response.status, 404);

  const cleared = await jsonRequest(base, '/api/session/clear', cookie, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ operator: 'tester' }),
  });
  assert.equal(cleared.response.status, 200);
  const dashboard = await jsonRequest(base, '/api/dashboard', cookie);
  assert.equal(dashboard.data.scanCount, 0);
  assert.equal(dashboard.data.sourceCount, 0);

  const audit = await jsonRequest(base, '/api/history?limit=100', cookie);
  const actions = audit.data.events.map(item => item.action);
  assert.ok(actions.includes('search'));
  assert.ok(actions.includes('report_view'));
  assert.ok(actions.includes('source_view'));
  assert.ok(actions.includes('session_clear'));
  assert.ok(audit.data.events.some(item => item.queryText === 'alice_test'));
  assert.ok(audit.data.events.some(item => item.resourceUrl === 'https://example.com/alice_test'));

  const sourceEvent = audit.data.events.find(item => item.action === 'source_view');
  const historyOpen = await fetch(`${base}/audit-source/${sourceEvent.id}`, { headers: { Cookie: cookie }, redirect: 'manual' });
  assert.equal(historyOpen.status, 302);
  assert.equal(historyOpen.headers.get('location'), 'https://example.com/alice_test');
  const auditAfterReopen = await jsonRequest(base, '/api/history?limit=100', cookie);
  assert.equal(auditAfterReopen.data.events.filter(item => item.action === 'source_view').length, 2);
  assert.ok(!JSON.stringify(auditAfterReopen.data.events).includes('Temporary Test Person'));
  assert.ok(!JSON.stringify(auditAfterReopen.data.events).includes('temporary@example.test'));
});
