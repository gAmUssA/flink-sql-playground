'use strict';
// Session admission and placement (bean 57aq, ADR 0011, docs/design/horizontal-scale.md sections 2
// and 4). Both pages (the SPA and the embed), on both hosts:
//   - backend-served: the page from the app origin with the backend's real CSP header, API same-origin;
//   - Pages: the static build (scripts/build-static-site.js) on another origin, its meta CSP, and the
//     API cross-origin at API_BASE.
// The API is stubbed (stub-api.js); every stub answer carries the backend's CORS headers.
const { test, expect } = require('@playwright/test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { stubApi, CORS } = require('./stub-api');
const site = require('../../../scripts/build-static-site.js');
const { createServer } = require('../../../scripts/serve-static.js');

const PORT = Number(process.env.E2E_PORT || 8790);
const BACKEND = `http://127.0.0.1:${PORT}`;
const PAGES_API = 'https://api.flink-playground.test';
const WORKER = 'https://w2.sql.selectstar.stream';
const BACKEND_CSP = site.readCsp(fs.readFileSync(path.join(__dirname, '../../main/resources/application.properties'), 'utf8'))
  .split(';').map((d) => d.trim()).filter((d) => !d.startsWith('frame-ancestors')).join('; ');

let pagesRoot; let pagesServer; let PAGES;
test.beforeAll(async () => {
  pagesRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'pages-site-'));
  site.build(path.join(pagesRoot, 'site'), '/', PAGES_API);
  pagesServer = createServer(path.join(pagesRoot, 'site'));
  await new Promise((resolve) => pagesServer.listen(0, '127.0.0.1', resolve));
  PAGES = `http://127.0.0.1:${pagesServer.address().port}`;
});
test.afterAll(async () => {
  await new Promise((resolve) => pagesServer.close(resolve));
  fs.rmSync(pagesRoot, { recursive: true, force: true });
});

/** The static server sends no CSP; the backend does. Add the backend's header to the page itself. */
async function serveLikeBackend(page) {
  await page.route((u) => u.origin === BACKEND && (u.pathname === '/' || u.pathname.endsWith('.html')), async (route) => {
    const res = await route.fetch();
    await route.fulfill({ response: res, headers: { ...res.headers(), 'content-security-policy': BACKEND_CSP } });
  });
}

const HOSTS = [
  { name: 'backend-served', origin: () => BACKEND, api: () => BACKEND, setup: serveLikeBackend },
  { name: 'Pages', origin: () => PAGES, api: () => PAGES_API, setup: async () => {} },
];
const PAGES_UNDER_TEST = [{ name: 'SPA', path: '/' }, { name: 'embed', path: '/embed.html' }];

const isCreate = (url) => url.pathname.endsWith('/api/sessions');
const isSessionCall = (url) => /\/api\/sessions\/[^/]+/.test(url.pathname);

/** Every API request, preflights left out. */
function recordApi(page) {
  const calls = [];
  page.on('request', (r) => {
    const url = new URL(r.url());
    if (url.pathname.includes('/api/') && r.method() !== 'OPTIONS') calls.push({ method: r.method(), url });
  });
  return calls;
}

/** A create answer, cross-origin readable like the backend's. */
function answerCreate(page, status, body, headers = {}) {
  return page.route(isCreate, (route) => (route.request().method() === 'POST'
    ? route.fulfill({ status, contentType: 'application/json', headers: { ...CORS, ...headers }, body: JSON.stringify(body) })
    : route.fallback()));
}

/** Opens the page on the host. `before` adds routes after the stub's, so they win. */
async function open(page, host, target, before = async () => {}) {
  await stubApi(page);
  await host.setup(page);
  await before(page);
  const calls = recordApi(page);
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error' && /Content Security Policy/.test(m.text())) errors.push(m.text()); });
  await page.goto(host.origin() + target.path);
  await expect(page.locator('.cm-editor')).toHaveCount(2);
  return { calls, cspErrors: errors };
}

/** Runs the query on screen and waits for its rows. The embed opens its session on this Run. */
async function runAndSeeRows(page) {
  await page.locator('#run-query-btn').click();
  await expect(page.locator('.rv-table tbody tr')).toHaveCount(5);
}

for (const host of HOSTS) {
  for (const target of PAGES_UNDER_TEST) {
    const label = `${target.name} on ${host.name}`;

    test(`${label}: every create sends placement=remote to the control API, and session calls stay there`, async ({ page }) => {
      const { calls, cspErrors } = await open(page, host, target);
      await runAndSeeRows(page);
      const creates = calls.filter((c) => isCreate(c.url));
      expect(creates.length).toBeGreaterThan(0);
      for (const c of creates) {
        expect(c.url.origin).toBe(host.api());
        expect(c.url.searchParams.get('placement')).toBe('remote');
      }
      const sessionCalls = calls.filter((c) => isSessionCall(c.url));
      expect(sessionCalls.length).toBeGreaterThan(0);
      expect(sessionCalls.filter((c) => c.url.origin !== host.api())).toEqual([]);
      expect(cspErrors).toEqual([]);
    });

    test(`${label}: an apiBase on the allowlist routes every later session call to that worker`, async ({ page }) => {
      // The create places the session on w2.
      const { calls, cspErrors } = await open(page, host, target, (p) => answerCreate(p, 201, { sessionId: 'remote-session', apiBase: WORKER }));
      await runAndSeeRows(page);
      const sessionCalls = calls.filter((c) => isSessionCall(c.url) && c.url.pathname.includes('remote-session'));
      expect(sessionCalls.length).toBeGreaterThan(0);
      expect(sessionCalls.filter((c) => c.url.origin !== WORKER)).toEqual([]);
      // The create itself, fiddles and build info stay on the control API.
      for (const c of calls.filter((x) => isCreate(x.url) || /\/api\/(fiddles|build-info)/.test(x.url.pathname))) expect(c.url.origin).toBe(host.api());
      expect(cspErrors).toEqual([]);
    });

    test(`${label}: an apiBase off the allowlist fails the create and nothing reaches it`, async ({ page }) => {
      const { calls } = await open(page, host, target, (p) => answerCreate(p, 201, { sessionId: 'hostile-session', apiBase: 'https://w2.sql.selectstar.stream.evil.test' }));
      // The SPA creates its session at load, the embed on Run.
      if (target.name === 'embed') await page.locator('#run-query-btn').click();
      await expect(page.locator('#status-text')).toContainText('unknown session address');
      expect(calls.filter((c) => c.url.pathname.includes('hostile-session'))).toEqual([]);
      expect(calls.filter((c) => !c.url.origin.startsWith('http://127.0.0.1') && c.url.origin !== PAGES_API)).toEqual([]);
    });
  }
}
