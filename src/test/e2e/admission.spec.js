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

/* ---------------- The waiting room (docs/design/admission-ux.md) ---------------- */

const FULL = { status: 429, code: 'SESSION_LIMIT_EXCEEDED', error: 'Maximum number of concurrent sessions (10) reached' };
const RATE = { status: 429, code: 'RATE_LIMITED', error: 'Too many requests. Try again in 1 second.' };

/**
 * Answers each create with what `decide(n)` returns for the n-th one: 'ok' (the stub's 201) or an
 * error answer { status, code, error, retryAfter }. Returns the times the creates arrived.
 */
function controlCreates(page, decide) {
  const times = [];
  const routed = page.route(isCreate, (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    times.push(Date.now());
    const a = decide(times.length);
    if (a === 'ok') return route.fallback();
    const headers = { ...CORS, ...(a.retryAfter === undefined ? {} : { 'Retry-After': String(a.retryAfter) }) };
    return route.fulfill({ status: a.status, contentType: 'application/json', headers, body: JSON.stringify({ error: a.error, code: a.code }) });
  });
  return { times, routed };
}

/**
 * Records every text the status line shows, in order, as window.__status. Pins the client's jitter
 * to 0, so a delay is exactly Retry-After (or the default).
 */
function recordStatus(page, budgetMs) {
  return page.addInitScript((budget) => {
    window.ADMISSION_JITTER = 0;
    if (budget) window.ADMISSION_BUDGET_MS = budget;
    window.__status = [];
    document.addEventListener('DOMContentLoaded', () => {
      const el = document.getElementById('status-text');
      const note = () => { if (window.__status[window.__status.length - 1] !== el.textContent) window.__status.push(el.textContent); };
      note();
      new MutationObserver(note).observe(el, { childList: true, characterData: true, subtree: true });
    });
  }, budgetMs || 0);
}
const statusLog = (page) => page.evaluate(() => window.__status);

/**
 * Opens the page with creates answered by `decide`. The SPA starts its wait at load, the embed on Run.
 * `clock`: install Playwright's fake clock first (it runs on its own until a test jumps it forward).
 */
async function openWaiting(page, host, target, decide, { budgetMs, clock = false } = {}) {
  let control;
  if (clock) await page.clock.install();
  const opened = await open(page, host, target, async (p) => {
    await recordStatus(p, budgetMs);
    control = controlCreates(p, decide);
    await control.routed;
  });
  return { ...opened, times: control.times };
}

const card = (page) => page.locator('#results-container .adm');
const runLabel = (page) => page.locator('#run-query-btn .run-label');

for (const host of HOSTS) {
  for (const target of PAGES_UNDER_TEST) {
    const label = `${target.name} on ${host.name}`;
    const spa = target.name === 'SPA';

    test(`${label}: every seat taken, the page waits for Retry-After, then the seat runs the query`, async ({ page }) => {
      let open = false;
      const { calls, times } = await openWaiting(page, host, target, () => (open ? 'ok' : { ...FULL, retryAfter: 1 }));
      if (spa) {
        // The load-time wait: nothing pending, so the card offers "Stop trying" and Run stays Run.
        await expect(card(page)).toContainText('Every seat is taken');
        await expect(page.locator('#status-text')).toHaveText('Every seat is taken. Trying again by itself.');
        await expect(page.locator('[data-adm-stop]')).toBeVisible();
        await expect(runLabel(page)).toHaveText('Run Query');
      }
      await page.locator('#run-query-btn').click();
      await expect(card(page)).toContainText('Every seat is taken');
      await expect(page.locator('#status-text')).toHaveText('Every seat is taken. Waiting for one…');
      await expect(runLabel(page)).toHaveText('Cancel');
      await expect(page.locator('[data-adm-stop]')).toHaveCount(0);
      // Retry-After was read (cross-origin too): 1 s, not the 10 s default.
      await expect(card(page).locator('.adm-next-txt')).toHaveText(/^(Next try in 1 s|Trying now…)$/);
      await expect.poll(() => times.length).toBeGreaterThan(1);
      // The status says nothing new while the countdown ticks.
      const said = await page.locator('#status-text').textContent();
      await page.waitForTimeout(1300);
      await expect(page.locator('#status-text')).toHaveText(said);
      // The editor stays usable: what runs is its text when the seat comes.
      await page.evaluate(() => queryEditor.setValue('-- edited while waiting\nSELECT * FROM orders'));
      const sent = [];
      page.on('request', (r) => {
        const sql = /\/execute(\/stream)?$/.test(r.url()) && JSON.parse(r.postData() || '{}').sql;
        if (sql && !/^\s*CREATE/i.test(sql)) sent.push(sql); // the embed builds its schema first
      });
      open = true;
      await expect(page.locator('.rv-table tbody tr')).toHaveCount(5, { timeout: 10000 });
      expect(sent).toEqual(['-- edited while waiting\nSELECT * FROM orders']);
      const log = await statusLog(page);
      const found = log.indexOf('Seat found. Running your query…');
      expect(found, log.join(' | ')).toBeGreaterThan(-1);
      // "Seat found" stands in for the run's first "Compiling plan…" (and the embed's schema build).
      expect(log.slice(found), log.join(' | ')).not.toContain('Compiling plan…');
      expect(log.slice(found)).not.toContain('Building schema…');
      expect(log.some((t) => /\d+ s\b/.test(t) && !/row/.test(t)), 'no countdown in the live region').toBe(false);
      await expect(runLabel(page)).toHaveText('Run Query');
      expect(calls.filter((c) => isCreate(c.url)).every((c) => c.url.searchParams.get('placement') === 'remote')).toBe(true);
    });

    test(`${label}: rate limited, the page says why, retries by itself and runs`, async ({ page }) => {
      const { times } = await openWaiting(page, host, target, (n) => (n <= 2 ? { ...RATE, retryAfter: 1 } : 'ok'));
      if (!spa) await page.locator('#run-query-btn').click();
      else {
        await expect(card(page)).toContainText('Too many requests');
        await page.locator('#run-query-btn').click();
      }
      await expect(card(page)).toContainText('Too many requests');
      await expect(page.locator('#status-text')).toHaveText('Too many requests. Retrying by itself…');
      await expect(page.locator('.rv-table tbody tr')).toHaveCount(5, { timeout: 10000 });
      expect(times.length).toBe(3);
      expect(await statusLog(page)).toContain('Too many requests. Retrying by itself…');
    });

    test(`${label}: a wait that runs out of budget gives up calmly, and Try again keeps what was pending`, async ({ page }) => {
      let open = false;
      const { calls } = await openWaiting(page, host, target, () => (open ? 'ok' : { ...FULL, retryAfter: 1 }), { budgetMs: 2500 });
      if (!spa) await page.locator('#run-query-btn').click();
      await expect(card(page)).toContainText('No seat freed up', { timeout: 10000 });
      await expect(page.locator('#status-text')).toHaveText('No seat freed up. Press Run to try again.');
      await expect(page.locator('#tb-status')).toHaveClass(/st-stopped/);
      await expect(runLabel(page)).toHaveText('Run Query');
      const tryAgain = page.locator('[data-adm-retry]');
      await expect(tryAgain).toBeVisible();
      open = true;
      await tryAgain.click();
      if (spa) {
        // The load-time wait had nothing pending: Try again gets a session and runs nothing.
        await expect(page.locator('#status-text')).toHaveText(/Session ready/);
        await expect(card(page)).toHaveCount(0);
        await page.waitForTimeout(500);
        expect(calls.filter((c) => /\/execute(\/stream)?$/.test(c.url.pathname))).toEqual([]);
        await expect(page.locator('#run-query-btn')).toBeFocused();
      } else {
        // The embed's wait came from Run: Try again runs it.
        await expect(page.locator('.rv-table tbody tr')).toHaveCount(5, { timeout: 10000 });
      }
    });

    test(`${label}: Cancel stops the wait and keeps the editor; Mod-Enter never cancels`, async ({ page }) => {
      const { times } = await openWaiting(page, host, target, () => ({ ...FULL, retryAfter: 2 }));
      if (spa) await expect(card(page)).toContainText('Every seat is taken');
      await page.locator('#run-query-btn').click();
      await expect(runLabel(page)).toHaveText('Cancel');
      // The shortcut in the editor runs, but it never cancels a wait.
      await page.locator('#query-editor .cm-content').click();
      await page.keyboard.press('ControlOrMeta+Enter');
      await expect(runLabel(page)).toHaveText('Cancel');
      // From the keyboard (a mouse click does not focus a button in WebKit): focus stays on the button.
      await page.locator('#run-query-btn').focus();
      await page.keyboard.press('Enter');
      await expect(page.locator('#status-text')).toHaveText('Stopped waiting. Press Run to try again.');
      await expect(runLabel(page)).toHaveText('Run Query');
      await expect(card(page)).toHaveCount(0);
      await expect(page.locator('#results-container')).toContainText('No rows yet');
      await expect(page.locator('#run-query-btn')).toBeFocused();
      await expect(page.locator('#query-editor .cm-content')).toContainText(/SELECT/i);
      const tries = times.length;
      await page.waitForTimeout(2600);
      expect(times.length, 'no try after Cancel').toBe(tries);
    });

    test(`${label}: a 429 without Retry-After (an older server) waits the default 10 s`, async ({ page }) => {
      const { times } = await openWaiting(page, host, target, (n) => (n === 1 || (spa && n === 2) ? FULL : 'ok'), { clock: true });
      if (spa) await expect(card(page)).toContainText('Every seat is taken');
      await page.locator('#run-query-btn').click();
      if (spa) {
        // The load-time wait is already counting down: jump to its next try, which is full again.
        await page.clock.fastForward(10000);
        await expect.poll(() => times.length).toBe(2);
      }
      await expect(card(page).locator('.adm-next-txt')).toHaveText('Next try in 10 s');
      const before = times.length;
      await page.clock.fastForward(9000);
      await expect(card(page).locator('.adm-next-txt')).toHaveText('Next try in 1 s');
      expect(times.length, 'no try before the 10 s are up').toBe(before);
      await page.clock.fastForward(1000);
      await expect(page.locator('.rv-table tbody tr')).toHaveCount(5);
      expect(times.length).toBe(before + 1);
    });
  }
}

/* ---------------- Contrast of every new state (src/test/e2e/contrast.js) ---------------- */

const { measureContrast } = require('./contrast');
const NEW_TEXT = ['.adm .rv-empty-label', '.adm .rv-empty-hint', '.adm-next-txt', '.adm-next-txt b', '.adm-meta',
  '[data-adm-stop]', '[data-adm-retry]', '#status-text', '#run-query-btn.is-waiting .run-label', '#sb-state'];
for (const theme of ['nebula', 'carbon', 'cobalt']) {
  for (const target of PAGES_UNDER_TEST) {
    test(`${target.name}, ${theme}: the waiting, gave-up and seat-found states keep 4.5:1`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: 'reduce' }); // no fading or draining while measuring
      if (target.name === 'SPA') await page.addInitScript((t) => localStorage.setItem('fsf-tweaks-v2', JSON.stringify({ theme: t, themeExplicit: true })), theme);
      let mode = 'full';
      const host = HOSTS[0];
      const embedTarget = { ...target, path: target.name === 'embed' ? `/embed.html?theme=${theme}` : target.path };
      await openWaiting(page, host, embedTarget, () => (mode === 'ok' ? 'ok' : { ...FULL, retryAfter: 1 }), { budgetMs: 4000, clock: true });
      const measure = async (state) => {
        const found = await page.evaluate(([sels, fn]) => {
          const m = new Function(`return (${fn})`)();
          const targets = sels.flatMap((sel) => [...document.querySelectorAll(sel)].filter((el) => el.getClientRects().length).map((el) => ({ what: sel, el })));
          return m(targets);
        }, [NEW_TEXT, measureContrast.toString()]);
        expect(found.length, `${state}: something measured`).toBeGreaterThan(1);
        expect(found.filter((r) => r.ratio < 4.5), `${theme} ${state}: text below 4.5:1`).toEqual([]);
      };
      if (target.name === 'SPA') {
        await expect(page.locator('[data-adm-stop]')).toBeVisible();
        await measure('full, nothing pending');
      }
      await page.locator('#run-query-btn').click();
      await expect(runLabel(page)).toHaveText('Cancel');
      await expect(page.locator('.adm-meta')).toBeVisible();
      await measure('full, Run pending (Cancel)');
      await page.clock.fastForward(4500); // past the 4 s budget
      await expect(page.locator('[data-adm-retry]')).toBeVisible();
      await measure('gave up');
      // Seat found: a wait of 2 s or more earns it, and a run held for 1.5 s keeps the card on screen.
      await page.route((u) => /\/execute(\/stream)?$/.test(u.pathname), async (route) => {
        if (/-- hold/.test(route.request().postData() || '')) await new Promise((r) => setTimeout(r, 1500));
        return route.fallback();
      });
      await page.evaluate(() => queryEditor.setValue('-- hold\nSELECT * FROM orders'));
      await page.locator('#run-query-btn').click();
      await expect(runLabel(page)).toHaveText('Cancel');
      mode = 'ok';
      await page.clock.fastForward(2500); // the next try comes after a wait long enough for "Seat found"
      await expect(card(page)).toContainText('Seat found');
      await measure('seat found');
    });
  }
}

test('a seat granted to a Run that does not run leaves no "Seat found" behind', async ({ page }) => {
  let open = false;
  await openWaiting(page, HOSTS[0], PAGES_UNDER_TEST[0], () => (open ? 'ok' : { ...FULL, retryAfter: 1 }), { clock: true });
  await expect(card(page)).toContainText('Every seat is taken');
  await page.locator('#run-query-btn').click();
  await expect(runLabel(page)).toHaveText('Cancel');
  // The editor is emptied while the Run waits: the seat comes, nothing runs.
  await page.evaluate(() => queryEditor.setValue(''));
  open = true;
  await page.clock.fastForward(2500);
  await expect(page.locator('#status-text')).toHaveText('No query to execute');
  await expect(card(page)).toHaveCount(0);
  // The next Run is an ordinary one: its own "Compiling plan…", no "Seat found" card.
  await page.evaluate(() => queryEditor.setValue('SELECT * FROM orders'));
  await page.evaluate(() => { window.__status = []; });
  await page.locator('#run-query-btn').click();
  await expect(page.locator('.rv-table tbody tr')).toHaveCount(5);
  expect(await statusLog(page)).toContain('Compiling plan…');
  await expect(card(page)).toHaveCount(0);
});
