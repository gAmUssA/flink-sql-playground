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
// Every waiting-room test runs on a paused page clock (Playwright's clock, installed and paused before
// the page loads). No retry, countdown, budget or reminder moves until the test advances the clock, so
// each state holds while the test asserts it. The stubbed API answers in real time: `advance` moves the
// clock by at most one delay and waits until the create that fired has its answer handled. Once a seat
// is granted, a test may resume the clock so the run renders its rows (rendering waits on animation
// frames).

const FULL = { status: 429, code: 'SESSION_LIMIT_EXCEEDED', error: 'Maximum number of concurrent sessions (10) reached' };
const RATE = { status: 429, code: 'RATE_LIMITED', error: 'Too many requests. Try again in 1 second.' };
const T0 = Date.UTC(2026, 0, 5, 9, 0, 0); // a fixed instant for the page clock; nothing asserts a date

/**
 * Answers each create with what `decide(n)` returns (or resolves to) for the n-th one: 'ok' (the
 * stub's 201), 'pass' (the route after this one), or an error answer { status, code, error, retryAfter }.
 */
function controlCreates(page, decide) {
  const times = [];
  const routed = page.route(isCreate, async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    times.push(times.length + 1);
    const a = await decide(times.length);
    if (a === 'ok' || a === 'pass') return route.fallback();
    const headers = { ...CORS, ...(a.retryAfter === undefined ? {} : { 'Retry-After': String(a.retryAfter) }) };
    return route.fulfill({ status: a.status, contentType: 'application/json', headers, body: JSON.stringify({ error: a.error, code: a.code }) });
  });
  return { times, routed };
}

/**
 * Page-side records, set up before the app runs:
 *   window.__status  each new text the status line shows, in order;
 *   window.__writes  every write to the status line, as [page clock ms, text];
 *   window.__creates the creates the page sent;
 *   window.__createHeaders the creates whose response headers arrived.
 * Pins the client's jitter to 0, so a delay is exactly Retry-After (or the default).
 */
function instrument(page, budgetMs) {
  return page.addInitScript((budget) => {
    window.ADMISSION_JITTER = 0;
    if (budget) window.ADMISSION_BUDGET_MS = budget;
    window.__status = [];
    window.__writes = [];
    window.__creates = 0;
    window.__createHeaders = 0;
    const realFetch = window.fetch;
    window.fetch = function (input, init) {
      const url = String(input instanceof Request ? input.url : input);
      const create = init && init.method === 'POST' && /\/api\/sessions(\?|$)/.test(url);
      if (create) window.__creates++;
      const answer = realFetch.apply(this, arguments);
      if (create) answer.then(() => { window.__createHeaders++; }, () => {});
      return answer;
    };
    document.addEventListener('DOMContentLoaded', () => {
      const el = document.getElementById('status-text');
      const note = () => { if (window.__status[window.__status.length - 1] !== el.textContent) window.__status.push(el.textContent); };
      note();
      new MutationObserver((records) => {
        for (const r of records) for (const n of r.addedNodes) window.__writes.push([Math.round(performance.now()), n.textContent]);
        note();
      }).observe(el, { childList: true, characterData: true, subtree: true });
    });
  }, budgetMs || 0);
}
const statusLog = (page) => page.evaluate(() => window.__status);
const creates = (page) => page.evaluate(() => window.__creates);

/** Waits until no create is in flight: the last answer has been handled and is on screen. */
async function answered(page) {
  await expect.poll(() => page.evaluate(() => !(ADM.wait && ADM.wait.trying))).toBe(true);
}

/** Moves the paused page clock on by `ms`; a create that fires meanwhile is answered before this returns. */
async function advance(page, ms) {
  const before = await creates(page);
  await page.clock.runFor(ms);
  if ((await creates(page)) > before) await answered(page);
}

/**
 * Opens the page, its clock paused, with creates answered by `decide`. The SPA starts its wait at
 * load, the embed on Run. `before` adds routes that win over the create control. `settle: false`
 * returns before the SPA's first create is answered.
 */
async function openWaiting(page, host, target, decide, { budgetMs, before = async () => {}, settle = true } = {}) {
  await page.clock.install({ time: T0 });
  await page.clock.pauseAt(T0 + 1000);
  let control;
  const opened = await open(page, host, target, async (p) => {
    await instrument(p, budgetMs);
    control = controlCreates(p, decide);
    await control.routed;
    await before(p);
  });
  if (settle && target.name === 'SPA') await answered(page);
  return { ...opened, times: control.times };
}

const card = (page) => page.locator('#results-container .adm');
const runLabel = (page) => page.locator('#run-query-btn .run-label');
const nextTry = (page) => card(page).locator('.adm-next-txt');

/** Presses Run and waits for the answer to the create it may send. */
async function pressRun(page) {
  await page.locator('#run-query-btn').click();
  await answered(page);
}

for (const host of HOSTS) {
  for (const target of PAGES_UNDER_TEST) {
    const label = `${target.name} on ${host.name}`;
    const spa = target.name === 'SPA';

    test(`${label}: every seat taken, the page waits for Retry-After, then the seat runs the query`, async ({ page }) => {
      let open = false;
      const { calls } = await openWaiting(page, host, target, () => (open ? 'ok' : { ...FULL, retryAfter: 1 }));
      if (spa) {
        // The load-time wait: nothing pending, so the card offers "Stop trying" and Run stays Run.
        await expect(card(page)).toContainText('Every seat is taken');
        await expect(page.locator('#status-text')).toHaveText('Every seat is taken. Trying again by itself.');
        await expect(page.locator('[data-adm-stop]')).toBeVisible();
        await expect(runLabel(page)).toHaveText('Run Query');
      }
      await pressRun(page);
      await expect(card(page)).toContainText('Every seat is taken');
      await expect(page.locator('#status-text')).toHaveText('Every seat is taken. Waiting for one…');
      await expect(runLabel(page)).toHaveText('Cancel');
      await expect(page.locator('[data-adm-stop]')).toHaveCount(0);
      // Retry-After was read (cross-origin too): 1 s, not the 10 s default.
      await expect(nextTry(page)).toHaveText('Next try in 1 s');
      const tries = await creates(page);
      await advance(page, 1000);
      expect(await creates(page)).toBe(tries + 1);
      await expect(nextTry(page)).toHaveText('Next try in 1 s');
      // A retry with the same answer says nothing new.
      await advance(page, 1000);
      expect(await creates(page)).toBe(tries + 2);
      await expect(page.locator('#status-text')).toHaveText('Every seat is taken. Waiting for one…');
      // The editor stays usable: what runs is its text when the seat comes.
      await page.evaluate(() => queryEditor.setValue('-- edited while waiting\nSELECT * FROM orders'));
      const sent = [];
      page.on('request', (r) => {
        const sql = /\/execute(\/stream)?$/.test(r.url()) && JSON.parse(r.postData() || '{}').sql;
        if (sql && !/^\s*CREATE/i.test(sql)) sent.push(sql); // the embed builds its schema first
      });
      open = true;
      await advance(page, 1000);
      await page.clock.resume();
      await expect(page.locator('.rv-table tbody tr')).toHaveCount(5);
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
      if (spa) await expect(card(page)).toContainText('Too many requests');
      await pressRun(page);
      await expect(card(page)).toContainText('Too many requests');
      await expect(page.locator('#status-text')).toHaveText('Too many requests. Retrying by itself…');
      await expect(nextTry(page)).toHaveText('Next try in 1 s');
      await advance(page, 1000);
      expect(times.length).toBe(2);
      await expect(card(page)).toContainText('Too many requests');
      await advance(page, 1000);
      expect(times.length).toBe(3);
      await page.clock.resume();
      await expect(page.locator('.rv-table tbody tr')).toHaveCount(5);
      expect(await statusLog(page)).toContain('Too many requests. Retrying by itself…');
    });

    test(`${label}: a wait that runs out of budget gives up calmly, and Try again keeps what was pending`, async ({ page }) => {
      let open = false;
      const { calls } = await openWaiting(page, host, target, () => (open ? 'ok' : { ...FULL, retryAfter: 1 }), { budgetMs: 2500 });
      if (!spa) await pressRun(page);
      // Tries at 0, 1 and 2 s; at 2 s less than 1 s of the 2.5 s budget is left.
      await advance(page, 1000);
      await expect(card(page)).toContainText('Every seat is taken');
      await advance(page, 1000);
      await expect(card(page)).toContainText('No seat freed up');
      await expect(page.locator('#status-text')).toHaveText('No seat freed up. Press Run to try again.');
      await expect(page.locator('#tb-status')).toHaveClass(/st-stopped/);
      await expect(runLabel(page)).toHaveText('Run Query');
      const tryAgain = page.locator('[data-adm-retry]');
      await expect(tryAgain).toBeVisible();
      open = true;
      if (spa) {
        // The load-time wait had nothing pending: Try again gets a session and runs nothing.
        await tryAgain.click();
        await answered(page);
        await expect(page.locator('#status-text')).toHaveText(/Session ready/);
        await expect(card(page)).toHaveCount(0);
        await page.clock.runFor(5000);
        expect(calls.filter((c) => /\/execute(\/stream)?$/.test(c.url.pathname))).toEqual([]);
        await expect(page.locator('#run-query-btn')).toBeFocused();
      } else {
        // The embed's wait came from Run: Try again runs it.
        await page.clock.resume();
        await tryAgain.click();
        await expect(page.locator('.rv-table tbody tr')).toHaveCount(5);
      }
    });

    test(`${label}: Cancel stops the wait and keeps the editor; Mod-Enter never cancels`, async ({ page }) => {
      await openWaiting(page, host, target, () => ({ ...FULL, retryAfter: 2 }));
      if (spa) await expect(card(page)).toContainText('Every seat is taken');
      await pressRun(page);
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
      const tries = await creates(page);
      await page.clock.runFor(10000);
      expect(await creates(page), 'no try after Cancel').toBe(tries);
    });

    test(`${label}: a 429 without Retry-After (an older server) waits the default 10 s`, async ({ page }) => {
      const { times } = await openWaiting(page, host, target, (n) => (n === 1 || (spa && n === 2) ? FULL : 'ok'));
      if (spa) await expect(card(page)).toContainText('Every seat is taken');
      await pressRun(page);
      if (spa) {
        // The load-time wait is already counting down: its next try is full again.
        await advance(page, 10000);
        expect(times.length).toBe(2);
      }
      await expect(nextTry(page)).toHaveText('Next try in 10 s');
      const before = times.length;
      await advance(page, 9000);
      await expect(nextTry(page)).toHaveText('Next try in 1 s');
      expect(times.length, 'no try before the 10 s are up').toBe(before);
      await advance(page, 1000);
      expect(times.length).toBe(before + 1);
      await page.clock.resume();
      await expect(page.locator('.rv-table tbody tr')).toHaveCount(5);
    });
  }
}

/* ---------------- Contrast of every new state (src/test/e2e/contrast.js) ---------------- */

const { measureContrast } = require('./contrast');
const NEW_TEXT = ['.adm .rv-empty-label', '.adm .rv-empty-hint', '.adm-next-txt', '.adm-next-txt b', '.adm-meta',
  '[data-adm-stop]', '[data-adm-retry]', '#status-text', '#run-query-btn.is-waiting .run-label', '#sb-state'];

/** A route that holds every run whose SQL starts with "-- hold" until the test calls release(). */
function holdRuns(page) {
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  const routed = page.route((u) => /\/execute(\/stream)?$/.test(u.pathname), async (route) => {
    if (/-- hold/.test(route.request().postData() || '')) await held;
    return route.fallback();
  });
  return { routed, release: () => release() };
}

for (const theme of ['nebula', 'carbon', 'cobalt']) {
  for (const target of PAGES_UNDER_TEST) {
    test(`${target.name}, ${theme}: the waiting, gave-up and seat-found states keep 4.5:1`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: 'reduce' }); // no fading or draining while measuring
      if (target.name === 'SPA') await page.addInitScript((t) => localStorage.setItem('fsf-tweaks-v2', JSON.stringify({ theme: t, themeExplicit: true })), theme);
      let mode = 'full';
      const host = HOSTS[0];
      const embedTarget = { ...target, path: target.name === 'embed' ? `/embed.html?theme=${theme}` : target.path };
      let hold;
      await openWaiting(page, host, embedTarget, () => (mode === 'ok' ? 'ok' : { ...FULL, retryAfter: 1 }),
        { budgetMs: 4000, before: async (p) => { hold = holdRuns(p); await hold.routed; } });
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
      await pressRun(page);
      await expect(runLabel(page)).toHaveText('Cancel');
      await expect(page.locator('.adm-meta')).toBeVisible();
      await measure('full, Run pending (Cancel)');
      // Tries every second until the 4 s budget runs out.
      for (let i = 0; i < 4; i++) await advance(page, 1000);
      await expect(page.locator('[data-adm-retry]')).toBeVisible();
      await measure('gave up');
      // Seat found: a wait of 2 s or more earns it; the held run keeps the card on screen.
      await page.evaluate(() => queryEditor.setValue('-- hold\nSELECT * FROM orders'));
      await pressRun(page);
      await expect(runLabel(page)).toHaveText('Cancel');
      await advance(page, 1000);
      await advance(page, 1000);
      mode = 'ok';
      await advance(page, 1000);
      await expect(card(page)).toContainText('Seat found');
      await measure('seat found');
      hold.release();
    });
  }
}

test('a seat granted to a Run that does not run leaves no "Seat found" behind', async ({ page }) => {
  let open = false;
  await openWaiting(page, HOSTS[0], PAGES_UNDER_TEST[0], () => (open ? 'ok' : { ...FULL, retryAfter: 1 }));
  await expect(card(page)).toContainText('Every seat is taken');
  await pressRun(page);
  await expect(runLabel(page)).toHaveText('Cancel');
  // The editor is emptied while the Run waits; the seat comes after more than 2 s, and nothing runs.
  await page.evaluate(() => queryEditor.setValue(''));
  await advance(page, 1000);
  await advance(page, 1000);
  open = true;
  await advance(page, 1000);
  await expect(page.locator('#status-text')).toHaveText('No query to execute');
  await expect(card(page)).toHaveCount(0);
  // The next Run is an ordinary one: its own "Compiling plan…", no "Seat found" card.
  await page.clock.resume();
  await page.evaluate(() => queryEditor.setValue('SELECT * FROM orders'));
  await page.evaluate(() => { window.__status = []; });
  await page.locator('#run-query-btn').click();
  await expect(page.locator('.rv-table tbody tr')).toHaveCount(5);
  expect(await statusLog(page)).toContain('Compiling plan…');
  await expect(card(page)).toHaveCount(0);
});

/* ---------------- A create whose body never finishes (Codex review, finding 1) ---------------- */
// A real socket: the server sends the 201 head and the start of the body, then stalls. route.fulfill
// cannot do that, and route.continue does not redirect a request to another origin, so these tests
// serve the page from a server of their own, like the backend: the page's files, and a POST
// /api/sessions that stalls. The stub still answers every other API call.

const http = require('node:http');
const RESOURCES = path.join(__dirname, '../../main/resources/META-INF/resources');

/** The page's files, and 201 headers plus half a body, never the end, for every POST /api/sessions. */
async function stallingBackend() {
  const files = createServer(RESOURCES).listeners('request')[0];
  const sockets = new Set();
  let heads = 0;
  const server = http.createServer((req, res) => {
    if (req.method !== 'POST' || !req.url.startsWith('/api/sessions')) { files(req, res); return; }
    res.writeHead(201, { 'Content-Type': 'application/json' });
    res.write('{"sessionId":"never-');
    heads++;
  });
  server.on('connection', (s) => { sockets.add(s); s.on('close', () => sockets.delete(s)); });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  return {
    host: { name: 'stalling backend', origin: () => origin, api: () => origin, setup: async () => {} },
    heads: () => heads,
    close: () => { for (const s of sockets) s.destroy(); return new Promise((resolve) => server.close(resolve)); },
  };
}

for (const target of PAGES_UNDER_TEST) {
  test(`${target.name}: a 201 whose body times out is retried, and the pending Run runs once`, async ({ page }) => {
    const stall = await stallingBackend();
    try {
      const host = stall.host;
      let stalled = false;
      await openWaiting(page, host, target, () => 'ok', {
        settle: false,
        // The first create goes to the stalling server; later ones get the stub's 201.
        before: (p) => p.route(isCreate, (route) => {
          if (route.request().method() !== 'POST' || stalled) return route.fallback();
          stalled = true;
          return route.continue();
        }),
      });
      const query = await page.evaluate(() => queryEditor.getValue().trim());
      const runs = [];
      page.on('request', (r) => {
        if (/\/execute(\/stream)?$/.test(r.url()) && JSON.parse(r.postData() || '{}').sql.trim() === query) runs.push(r.url());
      });
      // The SPA's load-time create is the stalled one, and Run joins its wait. The embed's comes from Run.
      await page.locator('#run-query-btn').click();
      await expect.poll(() => page.evaluate(() => window.__createHeaders)).toBe(1);
      expect(stall.heads()).toBe(1);
      // The 10 s attempt timer aborts the body read: a miss to retry, not a failed create.
      await page.clock.runFor(10000);
      await answered(page);
      await expect(page.locator('#status-text')).not.toHaveText(/Error|Failed/);
      await expect(card(page)).toContainText('Waking up the Flink cluster');
      // The pause after a network miss, then a create that succeeds.
      await advance(page, 5000);
      expect(await creates(page)).toBe(2);
      await page.clock.resume();
      await expect(page.locator('.rv-table tbody tr')).toHaveCount(5);
      expect(runs).toHaveLength(1);
    } finally {
      await stall.close();
    }
  });

  for (const host of HOSTS) {
    test(`${target.name} on ${host.name}: a complete 201 body that is not JSON still fails the create`, async ({ page }) => {
      await stubApi(page);
      await host.setup(page);
      await page.route(isCreate, (route) => (route.request().method() === 'POST'
        ? route.fulfill({ status: 201, contentType: 'application/json', headers: CORS, body: '{"sessionId": oops' })
        : route.fallback()));
      await page.goto(host.origin() + target.path);
      await expect(page.locator('.cm-editor')).toHaveCount(2);
      if (target.name === 'embed') await page.locator('#run-query-btn').click();
      await expect(page.locator('#status-text')).toHaveText('Error: Failed to create session');
      await expect(card(page)).toHaveCount(0);
    });
  }
}

/* ---------------- Design QA, round 2: announcements, focus, motion, busy Run ---------------- */

/** A promise the test settles: hold = deferred(); … hold.resolve(value). */
function deferred() {
  let resolve;
  const promise = new Promise((r) => { resolve = r; });
  return { promise, resolve };
}

const focusedName = (page) => page.evaluate(() => {
  const el = document.activeElement;
  return el.id || (el.textContent || '').trim() || el.tagName;
});


// B1: the 60 s reminder is not a state; the retry after it says nothing.
for (const target of PAGES_UNDER_TEST) {
  const host = HOSTS[0];

  test(`${target.name}: two minutes of Full give one reminder a minute and never repeat the state sentence`, async ({ page }) => {
    await openWaiting(page, host, target, () => ({ ...FULL, retryAfter: 10 }));
    await pressRun(page);
    await expect(page.locator('#status-text')).toHaveText('Every seat is taken. Waiting for one…');
    const from = await page.evaluate(() => { window.__writes = []; return Math.round(performance.now()); });
    for (let i = 0; i < 13; i++) await advance(page, 10000); // 13 tries 10 s apart: 130 s of Full
    expect(await creates(page)).toBeGreaterThanOrEqual(13);
    const writes = (await page.evaluate(() => window.__writes)).map(([t, text]) => [t - from, text]);
    expect(writes.map(([, text]) => text), JSON.stringify(writes)).toEqual(['Still waiting for a seat.', 'Still waiting for a seat.']);
    expect(writes[0][0]).toBeGreaterThanOrEqual(60000);
    expect(writes[0][0]).toBeLessThan(61000);
    expect(writes[1][0] - writes[0][0]).toBeGreaterThanOrEqual(60000);
    expect(writes[1][0] - writes[0][0]).toBeLessThan(61000);
  });
}

// B2: focus in the card follows the end of the wait and a redraw of the card.
test('SPA: focus on "Stop trying" follows the wait to Run when the seat comes', async ({ page }) => {
  let open = false;
  await openWaiting(page, HOSTS[0], PAGES_UNDER_TEST[0], () => (open ? 'ok' : { ...FULL, retryAfter: 1 }));
  await page.locator('[data-adm-stop]').focus();
  await advance(page, 1000);
  await expect(page.locator('[data-adm-stop]')).toBeFocused(); // a retry keeps it
  open = true;
  await advance(page, 1000);
  await expect(page.locator('#status-text')).toHaveText(/Session ready/);
  await expect(page.locator('#run-query-btn')).toBeFocused();
});

test('SPA: focus on "Stop trying" moves to Try again when the wait gives up', async ({ page }) => {
  await openWaiting(page, HOSTS[0], PAGES_UNDER_TEST[0], () => ({ ...FULL, retryAfter: 1 }), { budgetMs: 2500 });
  await page.locator('[data-adm-stop]').focus();
  await advance(page, 1000);
  await advance(page, 1000);
  await expect(card(page)).toContainText('No seat freed up');
  await expect(page.locator('[data-adm-retry]')).toBeFocused();
});

test('SPA: focus on "Stop trying" stays on it when Full turns into Rate limited', async ({ page }) => {
  await openWaiting(page, HOSTS[0], PAGES_UNDER_TEST[0], (n) => (n === 1 ? { ...FULL, retryAfter: 1 } : { ...RATE, retryAfter: 1 }));
  await page.locator('[data-adm-stop]').focus();
  await advance(page, 1000);
  await expect(card(page)).toContainText('Too many requests');
  await expect(page.locator('[data-adm-stop]')).toBeFocused();
});

// B3: a give-up reached with focus on Cancel leaves it on Try again, the embed too.
for (const target of PAGES_UNDER_TEST) {
  const host = HOSTS[0];

  test(`${target.name}: give-up with focus on Cancel moves focus to Try again, and it stays there`, async ({ page }) => {
    await openWaiting(page, host, target, () => ({ ...FULL, retryAfter: 1 }), { budgetMs: 2500 });
    // From the keyboard: a mouse click does not focus a button in WebKit.
    await page.locator('#run-query-btn').focus();
    await page.keyboard.press('Enter');
    await answered(page);
    await expect(runLabel(page)).toHaveText('Cancel');
    await expect(page.locator('#run-query-btn')).toBeFocused();
    await advance(page, 1000);
    await advance(page, 1000);
    await expect(card(page)).toContainText('No seat freed up');
    await expect(page.locator('[data-adm-retry]')).toBeFocused();
    await page.clock.runFor(2000);
    expect(await focusedName(page)).toBe('Try again');
  });
}

// B4: prefers-reduced-motion stills the icon tile in every state.
for (const target of PAGES_UNDER_TEST) {
  const host = HOSTS[0];

  test(`${target.name}: under reduced motion the icon tile is still in every state`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const first = deferred();
    let hold;
    await openWaiting(page, host, target, (n) => (n === 1 ? first.promise : n === 2 ? { ...RATE, retryAfter: 1 } : 'ok'), {
      settle: false, before: async (p) => { hold = holdRuns(p); await hold.routed; },
    });
    await page.evaluate(() => queryEditor.setValue('-- hold\nSELECT * FROM orders'));
    const icon = () => page.evaluate(() => {
      const el = document.querySelector('#results-container .adm .rv-empty-ic');
      return el && getComputedStyle(el).animationName;
    });
    // Waking: the first create is still out.
    await page.locator('#run-query-btn').click();
    await expect(card(page)).toContainText('Waking up the Flink cluster');
    expect(await icon(), 'waking').toBe('none');
    first.resolve({ ...FULL, retryAfter: 1 });
    await answered(page);
    await expect(card(page)).toContainText('Every seat is taken');
    expect(await icon(), 'full').toBe('none');
    await advance(page, 1000);
    await expect(card(page)).toContainText('Too many requests');
    expect(await icon(), 'rate limited').toBe('none');
    await advance(page, 1000);
    await advance(page, 1000); // the third try gets the seat, more than 2 s after the first answer
    await expect(card(page)).toContainText('Seat found');
    expect(await icon(), 'seat found').toBe('none');
    hold.release();
  });
}

// B5: Run says it is busy (aria-disabled) while it ignores a press.
for (const target of PAGES_UNDER_TEST) {
  const host = HOSTS[0];

  test(`${target.name}: Run is aria-disabled while a press would be ignored, and only then`, async ({ page }) => {
    const first = deferred();
    await openWaiting(page, host, target, (n) => (n === 1 ? first.promise : 'ok'), { settle: false });
    const run = page.locator('#run-query-btn');
    await expect(run).not.toHaveAttribute('aria-disabled', 'true');
    // The first second of a Run's wait: no answer yet, Run is not Cancel yet.
    await run.click();
    await expect(runLabel(page)).toHaveText('Run Query');
    await expect(run).toHaveAttribute('aria-disabled', 'true');
    first.resolve({ ...FULL, retryAfter: 1 });
    await answered(page);
    await expect(runLabel(page)).toHaveText('Cancel');
    await expect(run).not.toHaveAttribute('aria-disabled', /.*/);
    await advance(page, 1000);
    await page.clock.resume();
    await expect(page.locator('.rv-table tbody tr')).toHaveCount(5);
    await expect(run).not.toHaveAttribute('aria-disabled', /.*/);
  });
}

test('embed: Run is aria-disabled while the schema builds after the seat', async ({ page }) => {
  const build = deferred();
  await openWaiting(page, HOSTS[0], PAGES_UNDER_TEST[1], () => 'ok', {
    before: (p) => p.route((u) => /\/execute$/.test(u.pathname), async (route) => {
      if (/^\s*CREATE/i.test(JSON.parse(route.request().postData() || '{}').sql || '')) await build.promise;
      return route.fallback();
    }),
  });
  const run = page.locator('#run-query-btn');
  await run.click();
  await expect.poll(() => page.evaluate(() => !!sessionId)).toBe(true);
  await expect(runLabel(page)).toHaveText('Run Query');
  await expect(run).toHaveAttribute('aria-disabled', 'true');
  build.resolve();
  await page.clock.resume();
  await expect(page.locator('.rv-table tbody tr')).toHaveCount(5);
  await expect(run).not.toHaveAttribute('aria-disabled', /.*/);
});

// Advisories folded in: the card names what is pending, the pill's tooltip, the rate give-up badge,
// and the hint in a very short pane.
const hint = (page) => card(page).locator('.rv-empty-hint');

test('SPA: with Build Schema pending, the Full card says the schema builds by itself', async ({ page }) => {
  await openWaiting(page, HOSTS[0], PAGES_UNDER_TEST[0], () => ({ ...FULL, retryAfter: 1 }));
  await expect(hint(page)).toHaveText('We keep trying. Write your SQL meanwhile: press Run and it starts as soon as a seat frees up.');
  await page.locator('#build-schema-btn').click();
  await expect(hint(page)).toHaveText('Your schema builds by itself as soon as a seat frees up.');
  await expect(runLabel(page)).toHaveText('Cancel');
});

test('SPA: Rate limited at load promises no query, and with Build Schema pending names the schema', async ({ page }) => {
  await openWaiting(page, HOSTS[0], PAGES_UNDER_TEST[0], () => ({ ...RATE, retryAfter: 1 }));
  await expect(hint(page)).toHaveText('Many requests came from your network at once (a shared Wi-Fi does that). We keep trying; press Run and it starts as soon as we get in.');
  await page.locator('#build-schema-btn').click();
  await expect(hint(page)).toHaveText('Many requests came from your network at once (a shared Wi-Fi does that). Your schema builds by itself in a moment.');
});

test('SPA: the status pill carries the whole sentence as its tooltip', async ({ page }) => {
  await openWaiting(page, HOSTS[0], PAGES_UNDER_TEST[0], () => ({ ...FULL, retryAfter: 1 }));
  await expect(page.locator('#tb-status')).toHaveAttribute('title', 'Every seat is taken. Trying again by itself.');
  await pressRun(page);
  await expect(page.locator('#tb-status')).toHaveAttribute('title', 'Every seat is taken. Waiting for one…');
});

test('SPA: a rate-limit give-up reads "rate limited" in the status bar, not "no seat"', async ({ page }) => {
  await openWaiting(page, HOSTS[0], PAGES_UNDER_TEST[0], () => ({ ...RATE, retryAfter: 1500 }));
  await expect(page.locator('#status-text')).toHaveText('Too many requests. Try again in 25 min.');
  await expect(page.locator('#sb-state')).toHaveText('rate limited');
});

test('embed: in a very short results pane the hint goes, the label, countdown and pane stay usable', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 360 });
  await openWaiting(page, HOSTS[0], PAGES_UNDER_TEST[1], () => ({ ...FULL, retryAfter: 1 }));
  await pressRun(page);
  await expect(card(page)).toContainText('Every seat is taken');
  const pane = await page.locator('#results-container').evaluate((el) => el.clientHeight);
  expect(pane, 'the pane is shorter than 120 px').toBeLessThan(120);
  await expect(hint(page)).toBeHidden();
  await expect(card(page).locator('.rv-empty-label')).toBeVisible();
  await expect(nextTry(page)).toBeVisible();
});
