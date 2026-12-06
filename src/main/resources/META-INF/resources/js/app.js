// app.js — Flink SQL Playground (Nebula data-infra UI, wired to the real backend)

/* ============================== Web fonts ============================== */
// The fonts stylesheet is preloaded in index.html and applied here, so it never blocks first paint.
(function applyWebFonts() {
  const link = document.getElementById('webfonts');
  if (link) link.rel = 'stylesheet';
})();

/* ============================== Icons ============================== */
const ICONS = {
  layers: '<path d="M12 2l9 5-9 5-9-5 9-5z"/><path d="M3 12l9 5 9-5M3 17l9 5 9-5"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 16v-4M12 8h.01"/>',
  sliders: '<line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/><line x1="1" y1="14" x2="7" y2="14"/><line x1="9" y1="8" x2="15" y2="8"/><line x1="17" y1="16" x2="23" y2="16"/>',
  moon: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5L19 19M19 5l-1.5 1.5M6.5 17.5L5 19"/>',
  db: '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5"/><path d="M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>',
  chevL: '<path d="M15 18l-6-6 6-6"/>',
  chevD: '<path d="M6 9l6 6 6-6"/>',
  plus: '<path d="M12 5v14"/><path d="M5 12h14"/>',
  play: '<path d="M6 4l14 8-14 8V4z" fill="currentColor" stroke="none"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" stroke="none"/>',
  share: '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="M8.6 13.5l6.8 4M15.4 6.5l-6.8 4"/>',
  table: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M3 15h18M9 3v18"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  pulse: '<path d="M2 12h4l3 8 4-16 3 8h6"/>',
  flow: '<rect x="2" y="9" width="6" height="6" rx="1"/><rect x="16" y="9" width="6" height="6" rx="1"/><rect x="9" y="3" width="6" height="6" rx="1"/><rect x="9" y="15" width="6" height="6" rx="1"/><path d="M8 12h1M15 12h1"/>',
  bolt: '<path d="M13 2L4.5 13.5H11l-1 8.5 8.5-11.5H12l1-8.5z" fill="currentColor" stroke="none"/>',
  expand: '<path d="M9 21H5a2 2 0 0 1-2-2v-4"/><path d="M15 3h4a2 2 0 0 1 2 2v4"/><path d="M21 3l-7 7"/><path d="M3 21l7-7"/>',
  minimize: '<path d="M9 3v4a2 2 0 0 1-2 2H3"/><path d="M21 9h-4a2 2 0 0 1-2-2V3"/><path d="M3 15h4a2 2 0 0 1 2 2v4"/><path d="M15 21v-4a2 2 0 0 1 2-2h4"/>',
  ext: '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
  code: '<path d="M16 18l6-6-6-6M8 6l-6 6 6 6"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  hourglass: '<path d="M6 2h12M6 22h12M7 2v3.5a5 5 0 0 0 10 0V2M7 22v-3.5a5 5 0 0 1 10 0V22"/>',
  check: '<path d="M20 6L9 17l-5-5"/>',
  refresh: '<path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/>',
  dot: '<circle cx="12" cy="12" r="4" fill="currentColor" stroke="none"/>',
  x: '<path d="M18 6L6 18M6 6l12 12"/>',
  filter: '<path d="M3 5h18l-7 8v5l-4 2v-7L3 5z"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.35-4.35"/>',
  trash: '<path d="M3 6h18"/><path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/>'
};

function iconSvg(name, size = 16) {
  const fill = (ICONS[name] || '').includes('fill="currentColor"') ? '' : ' fill="none"';
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24"${fill} stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICONS[name] || ''}</svg>`;
}

function renderIcons(root = document) {
  root.querySelectorAll('[data-icon]').forEach((el) => {
    const name = el.getAttribute('data-icon');
    const size = parseInt(el.getAttribute('data-size') || '16', 10);
    el.innerHTML = iconSvg(name, size);
  });
}

/* ============================== Tweaks / theme state ============================== */
const TWEAKS_KEY = 'fsf-tweaks-v2';
const ACCENTS = ['#8b5cf6', '#a78bfa', '#3b82f6', '#22d3ee', '#10b981', '#ec4899'];
const FONTS = [
  { value: "'IBM Plex Mono'", label: 'IBM Plex Mono' },
  { value: "'JetBrains Mono'", label: 'JetBrains Mono' },
  { value: "'Space Mono'", label: 'Space Mono' }
];
const TWEAK_DEFAULTS = { theme: 'nebula', accent: '#3b82f6', glow: true, density: 'regular', mono: "'IBM Plex Mono'" };

let tweaks = { ...TWEAK_DEFAULTS };

// Default theme follows the OS until the user explicitly picks one:
// dark → Nebula, light → Cobalt.
function systemTheme() {
  return (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) ? 'nebula' : 'cobalt';
}

function loadTweaks() {
  try {
    const saved = JSON.parse(localStorage.getItem(TWEAKS_KEY) || '{}');
    tweaks = { ...TWEAK_DEFAULTS, ...saved };
    // No explicit theme choice yet → derive from system preference.
    if (!saved.themeExplicit) tweaks.theme = systemTheme();
  } catch (e) { tweaks = { ...TWEAK_DEFAULTS, theme: systemTheme() }; }
}

// Re-derive theme on OS change, but only while the user hasn't pinned one.
if (window.matchMedia) {
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    if (!tweaks.themeExplicit) { tweaks.theme = systemTheme(); applyTweaks(); buildTweaksPanel(); }
  });
}

function saveTweaks() {
  try { localStorage.setItem(TWEAKS_KEY, JSON.stringify(tweaks)); } catch (e) { /* ignore */ }
}

function applyTweaks() {
  const root = document.documentElement;
  root.setAttribute('data-theme', tweaks.theme);
  root.setAttribute('data-density', tweaks.density);
  root.setAttribute('data-glow', tweaks.glow ? 'on' : 'off');
  root.style.setProperty('--accent', tweaks.accent);
  root.style.setProperty('--mono', tweaks.mono + ", 'JetBrains Mono', ui-monospace, monospace");
  // theme toggle icon reflects whether we're in light (cobalt) or dark
  const tt = document.querySelector('#theme-toggle [data-icon]');
  if (tt) { tt.setAttribute('data-icon', tweaks.theme === 'cobalt' ? 'sun' : 'moon'); renderIcons(document.getElementById('theme-toggle')); }
}

function setTweak(key, val) {
  tweaks[key] = val;
  // Any explicit theme pick stops the app from following the OS preference.
  if (key === 'theme') tweaks.themeExplicit = true;
  saveTweaks();
  applyTweaks();
  buildTweaksPanel();
}

/* ============================== App state ============================== */
// embed.html is the compact view for an <iframe> (ADR 0008): no session until the first Run.
const EMBED = document.documentElement.dataset.embed === '1';
let sessionId = null;
let schemaEditor = null;
let queryEditor = null;
let activeStreamController = null;
let currentMode = 'STREAMING';
let activeTab = 'table';

// Backend API bases (ADR 0011, docs/design/horizontal-scale.md section 2).
// The control API creates sessions and serves fiddles and build info. Empty = same origin (the
// bundled deployment); the static GitHub Pages build sets `window.API_BASE` (js/config.js) to the
// backend origin. It is never location.origin: on Pages that is a static host.
const CONTROL_API_BASE = (window.API_BASE || '').replace(/\/+$/, '');
// A create may answer with an `apiBase`: the worker that holds the session. Only the session
// workers are accepted; anything else fails the create. Phase 2 servers never send one.
const WORKER_ORIGIN = /^https:\/\/w[0-9]+\.sql\.selectstar\.stream$/;
// Where every call on the current session goes: its worker, or the control API.
let sessionApiBase = CONTROL_API_BASE;
function api(path) { return CONTROL_API_BASE + path; }
function sessionApi(path) { return sessionApiBase + path; }
// The session base a create answer names, or null when the answer names one the client must refuse.
function sessionBaseFrom(data) {
  if (data.apiBase === undefined || data.apiBase === null) return CONTROL_API_BASE;
  return typeof data.apiBase === 'string' && WORKER_ORIGIN.test(data.apiBase) ? data.apiBase : null;
}

// Results model
const R = {
  columns: [], columnTypes: [], aligns: [],
  materialized: new Map(),   // key -> { values, kind }
  log: [],                   // [{ op, values }]  capped
  samples: [],               // rows/sec
  running: false,
  truncated: false,
  executionTimeMs: 0,
  rowsReceived: 0,            // every row the sink has received (log is capped at MAX_LOG)
  // Job graph: the optimized plan from /explain. key = mode + query text it was planned for.
  plan: null,                 // { key, status: 'loading' | 'ok' | 'error', data, error, code }
  ranKey: null,               // plan key of the query whose results are shown
  planRawOpen: false,         // the "physical plan as text" disclosure stays open across renders
  filters: {},               // colIndex -> { op, v, v2 }
  clMuted: {},               // changelog: op -> true when that op type is muted/hidden
  clSearch: '',              // changelog: free-text search query
  err: null,
  errInfo: null              // the error's API body ({ code, table, suggestion }) when it had one
};
const MAX_LOG = 400;
const MAX_SAMPLES = 80;

let throughputTimer = null;

// Watermark timeline (js/watermark-timeline.js): a probe job's records of the query's watermarked
// source. key = plan key of the query it was recorded for.
const TL = { key: null, status: 'idle', meta: null, ticks: [], truncated: false, error: null, code: null, info: null, controller: null, view: null };
const MAX_TICKS = 2000;
let rowsSinceSample = 0;
let flashKeys = new Set();
let renderScheduled = false;

/* ============================== Status helpers ============================== */
function setStatus(text, state) {
  const el = document.getElementById('status-text');
  if (el) el.textContent = text;
  // The toolbar pill truncates a long sentence: its tooltip carries the whole of it.
  const pill = document.getElementById('tb-status');
  if (pill) pill.title = text;
  // Phones show the same status in the status bar instead of the toolbar.
  const phoneText = document.getElementById('sb-phone-status-text');
  if (phoneText) phoneText.textContent = text;
  if (state) {
    const tb = document.getElementById('tb-status');
    if (tb) tb.className = 'tb-status st-' + state;
    const phone = document.getElementById('sb-phone-status');
    if (phone) phone.className = 'sb-item sb-phone-status st-' + state;
  }
}
function setStateBadge(state, label) {
  const sb = document.getElementById('sb-state');
  if (sb) sb.innerHTML = `<i></i> ${label}`;
  if (sb) sb.className = 'sb-item sb-state st-' + state;
}
function updateStatusBar() {
  const rowsEl = document.getElementById('status-rows');
  if (rowsEl) rowsEl.textContent = `${R.materialized.size} row${R.materialized.size !== 1 ? 's' : ''}`;
  const clEl = document.getElementById('status-changelog');
  if (clEl) clEl.textContent = `${R.log.length} changelog event${R.log.length !== 1 ? 's' : ''}`;
  const cnt = document.getElementById('tab-count-changelog');
  if (cnt) { cnt.textContent = R.log.length; cnt.style.display = R.log.length ? '' : 'none'; }
}

/* ============================== Mode segmented ============================== */
function getMode() { return currentMode; }
function setMode(mode) {
  currentMode = (mode === 'BATCH') ? 'BATCH' : 'STREAMING';
  document.querySelectorAll('#mode-segmented button').forEach((b) => {
    b.classList.toggle('is-on', b.dataset.mode === currentMode);
  });
  const sm = document.getElementById('status-mode');
  if (sm) sm.textContent = currentMode === 'BATCH' ? 'Batch' : 'Streaming';
}

/* ============================== Phone layout ============================== */
// Narrower than 768px, or a short touch screen (a phone held sideways). css/style.css mirrors
// this query for the phone @media block; layout-criterion.spec.js checks they agree.
const PHONE_QUERY = '(max-width: 767px), (max-height: 500px) and (pointer: coarse)';
function isPhoneLayout() { return !EMBED && !!(window.matchMedia && window.matchMedia(PHONE_QUERY).matches); }

const PHONE_PANELS = { schema: 'schema-panel', query: 'query-panel', results: 'results-panel' };

// On phones the Schema, Query and Results panels share the screen; one is shown at a time.
// The switcher follows the ARIA tabs pattern: only the selected tab is a Tab stop.
function setPhoneView(view) {
  document.querySelector('.app').dataset.mview = view;
  document.querySelectorAll('.m-views [data-mview]').forEach((b) => {
    const selected = b.dataset.mview === view;
    b.setAttribute('aria-selected', String(selected));
    b.tabIndex = selected ? 0 : -1;
  });
  if (view !== 'results') closeFilterPopover();
  requestAnimationFrame(() => { if (schemaEditor) schemaEditor.layout(); if (queryEditor) queryEditor.layout(); });
}

// Arrow keys, Home and End move between the view tabs and select the one they land on.
function onPhoneTabKey(e) {
  const tabs = [...document.querySelectorAll('.m-views [role="tab"]')];
  const i = tabs.indexOf(e.currentTarget);
  const next = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[e.key];
  if (next === undefined) return;
  e.preventDefault();
  const target = tabs[(next + tabs.length) % tabs.length];
  setPhoneView(target.dataset.mview);
  target.focus();
}

// The panels are tabpanels only while the phone switcher is in use; on wider screens they
// are ordinary regions shown side by side.
function syncPhoneSemantics() {
  const phone = isPhoneLayout();
  Object.entries(PHONE_PANELS).forEach(([view, id]) => {
    const panel = document.getElementById(id);
    if (phone) { panel.setAttribute('role', 'tabpanel'); panel.setAttribute('aria-labelledby', `m-tab-${view}`); }
    else { panel.removeAttribute('role'); panel.removeAttribute('aria-labelledby'); }
  });
  const drawerOpen = document.querySelector('.app').classList.contains('drawer-open');
  setDrawerInert(phone && !drawerOpen);
}

// A closed drawer is only moved off-screen, so it must also leave the tab order and the
// accessibility tree. While it is open, the page behind the backdrop is inert instead, so
// keyboard focus stays inside the drawer.
const DRAWER_BACKGROUND = ['.topbar', '.m-views', '.editors', '.statusbar'];
function setDrawerInert(hidden) {
  const sidebar = document.getElementById('schema-browser');
  sidebar.inert = hidden;
  if (hidden) sidebar.setAttribute('aria-hidden', 'true'); else sidebar.removeAttribute('aria-hidden');
  const drawerOpen = isPhoneLayout() && document.querySelector('.app').classList.contains('drawer-open');
  DRAWER_BACKGROUND.forEach((sel) => { const el = document.querySelector(sel); if (el) el.inert = drawerOpen; });
}

function updatePhoneResultCount() {
  const badge = document.getElementById('m-views-count');
  if (!badge) return;
  // Shown once a query has produced a result schema, so "0 rows" differs from "not run yet".
  const n = R.materialized ? R.materialized.size : 0;
  badge.textContent = String(n);
  badge.hidden = !R.columns.length;
}

function setTablesDrawer(open, { restoreFocus = false } = {}) {
  const app = document.querySelector('.app');
  const wasOpen = app.classList.contains('drawer-open');
  app.classList.toggle('drawer-open', open);
  document.getElementById('drawer-backdrop').hidden = !open;
  const trigger = document.getElementById('tables-drawer-btn');
  trigger.setAttribute('aria-expanded', String(open));
  setDrawerInert(isPhoneLayout() && !open);
  if (open) {
    // Body-level overlays sit above the drawer and outside its inert background: close them.
    closeFilterPopover();
    const tweaksPanel = document.getElementById('tweaks-panel');
    if (tweaksPanel) tweaksPanel.hidden = true;
    document.getElementById('schema-browser-toggle').focus();
  }
  else if (wasOpen && restoreFocus) trigger.focus();
}

/* ============================== Editors ============================== */
// CodeMirror editors from js/editor.bundle.js. Theme colours and the font follow CSS
// variables, so applyTweaks() restyles them with no editor call.
// Autocomplete tables: the session's built tables, plus tables the Schema editor declares
// that are not built yet (built ones win, since the server reports their real types).
function updateEditorTables() {
  const draft = FlinkEditor.parseCreateTables(schemaEditor ? schemaEditor.getValue() : '');
  const tables = FlinkEditor.mergeTables(schemaTables, draft);
  [schemaEditor, queryEditor].forEach((ed) => { if (ed) ed.setTables(tables); });
}

let editorTablesTimer = null;
function scheduleEditorTables() {
  clearTimeout(editorTablesTimer);
  editorTablesTimer = setTimeout(updateEditorTables, 250);
}

let fiddleReady = Promise.resolve('none');
function initEditors() {
  const first = (typeof EXAMPLES !== 'undefined' && EXAMPLES.length) ? EXAMPLES[0] : null;
  schemaEditor = FlinkEditor.create(document.getElementById('schema-editor'), {
    value: first ? first.schema : '', label: 'Schema (DDL) editor', onChange: scheduleEditorTables,
    // An embed builds its schema once per session, so the schema is read-only there.
    readOnly: EMBED,
    // The button is disabled while a build runs; the shortcut must not start a second one.
    onRun: () => { if (!document.getElementById('build-schema-btn').disabled) buildSchemaFromButton(); }
  });
  queryEditor = FlinkEditor.create(document.getElementById('query-editor'), {
    // Mod-Enter runs, but never cancels a wait for a seat: cancelling needs the visible button.
    value: first ? first.query : '', label: 'Query editor', onRun: () => { if (!R.running && !admWaiting()) runQuery(); }
  });
  if (first) setMode(first.mode);
  updateEditorTables();
  fiddleReady = loadFiddleFromUrl();
  // Opening another fiddle link in the same tab changes only the fragment, with no reload.
  window.addEventListener('hashchange', () => {
    if (FiddleLink.isFiddleFragment(window.location.hash)) loadFiddleFromUrl();
  });
}
document.addEventListener('DOMContentLoaded', initEditors);

/* ============================== Session and admission ============================== */
// A create may find every seat taken, the client over its rate limit, or the backend asleep. The
// page then waits for a seat by itself, inside one budget, and says so in the results area
// (docs/design/admission-ux.md; the decisions are in js/admission.js). The SPA starts a wait at
// page load with nothing pending; Run or Build Schema with no session start one or join it, and
// the pending action runs as soon as a seat comes.
const ADM_BUDGET_MS = Number(window.ADMISSION_BUDGET_MS) || Admission.BUDGET_MS; // overrides are for browser tests
const ADM_WAKE_BUDGET_MS = Number(window.ADMISSION_WAKE_BUDGET_MS) || Math.min(Admission.WAKE_BUDGET_MS, ADM_BUDGET_MS);
const ADM_ATTEMPT_MS = 10000;  // one try may wait this long before it counts as a miss
const WAKE_PAUSE_MS = Number(window.EMBED_WAKE_PAUSE_MS) || 5000; // pause after a network error
const ADM_SLOW_MS = 1000;      // a first try slower than this shows the waking state (no flash on a warm server)
const ADM_WAKE_SLOW_MS = 15000; // waking longer than this says so
const ADM_REMINDER_MS = 60000; // at most one "still waiting" announcement a minute
const ADM_SEAT_FOUND_MS = 2000; // a wait shorter than this was a fast wake, not worth a "Seat found"
// The client's jitter draw, in [0, 1). Browser tests pin it with window.ADMISSION_JITTER.
const admRandom = () => (typeof window.ADMISSION_JITTER === 'number' ? window.ADMISSION_JITTER : Math.random());

const ADM = {
  wait: null,          // the wait in progress, see admit()
  pending: 'none',     // 'none' | 'run' | 'build': what runs when the seat comes
  gaveUp: null,        // { variant: 'seat' | 'wake' | 'rate', retryAfterS, pending } once a wait gave up
  seatCard: false,     // "Seat found" holds the results area until the first result, row, error or Stop
  seatJustGranted: false, // read once by the run that the seat started: it replaces "Compiling plan…"
  seatWasScarce: false,   // the last seat came after a full or rate-limited answer
};

// Resolves once the session exists or the wait ended without one (gave up, cancelled, failed):
// sessionId stays null then. Callers share one wait, so a double Run never opens two sessions.
let sessionRequest = null;
function ensureSession() {
  if (sessionId) return Promise.resolve();
  if (!sessionRequest) {
    const request = admit().finally(() => { if (sessionRequest === request) sessionRequest = null; });
    sessionRequest = request;
  }
  return sessionRequest;
}

// Waits for a seat with `kind` pending. Resolves true when the session exists and this action is
// still the one to run; false after Cancel, a give-up or a failure.
async function waitForSeat(kind) {
  if (sessionId) return true;
  if (ADM.pending === 'none') ADM.pending = kind;
  if (ADM.wait) admUpdate(ADM.wait);
  await ensureSession();
  if (!sessionId || ADM.pending !== kind) return false;
  ADM.pending = 'none';
  syncRunButton();
  return true;
}

function admWaiting() { return !!ADM.wait && ADM.pending !== 'none'; }

async function admit() {
  const w = {
    s: Admission.newWait(),   // the decision state (js/admission.js)
    startedAt: performance.now(),
    trying: false, slow: false, cancelled: false, escalated: false,
    nextAt: 0, delayMs: 0, controller: null, wakeUp: null,
    stateSaid: null, saidAt: 0, cardKey: null, // stateSaid: the last state sentence; saidAt: the last announcement
  };
  ADM.wait = w;
  ADM.gaveUp = null;
  ADM.seatCard = false;
  w.slowTimer = setTimeout(() => { w.slow = true; admUpdate(w); }, ADM_SLOW_MS);
  w.ticker = setInterval(() => admTick(w), 1000);
  try {
    admUpdate(w);
    for (;;) {
      w.trying = true;
      admRefresh(w);
      const answer = await admAttempt(w);
      w.trying = false;
      if (ADM.wait !== w) return;             // cancelled meanwhile
      const event = Admission.classify(answer);
      if (event === 'success') { admGranted(w, answer.body); return; }
      if (event === 'failed') { admFailed(answer.message || `Failed to create session (HTTP ${answer.status})`); return; }
      const next = Admission.step(w.s, { event, retryAfterS: answer.retryAfterS }, performance.now(),
        { budgetMs: ADM_BUDGET_MS, wakeBudgetMs: ADM_WAKE_BUDGET_MS, networkPauseMs: WAKE_PAUSE_MS, rand: admRandom() });
      w.s = next.wait;
      if (next.gaveUp) { admGiveUp(w, next.gaveUp, next.retryAfterS); return; }
      w.delayMs = next.delayMs;
      w.nextAt = performance.now() + next.delayMs;
      admUpdate(w);
      admRefresh(w, true);
      await new Promise((resolve) => { w.wakeUp = resolve; w.sleep = setTimeout(resolve, next.delayMs); });
      w.wakeUp = null;
      if (ADM.wait !== w) return;
    }
  } finally {
    clearTimeout(w.slowTimer);
    clearInterval(w.ticker);
    if (ADM.wait === w) ADM.wait = null;
    syncRunButton();
  }
}

// One create. Resolves { status, code, retryAfterS, body, message } for an HTTP answer, or { error }
// when fetch or the body read failed (network error, a CORS-less 502), the try timed out, or Cancel
// aborted it.
async function admAttempt(w) {
  const controller = new AbortController();
  w.controller = controller;
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, ADM_ATTEMPT_MS);
  try {
    // placement=remote: this client can use a session on another worker (ADR 0011).
    const res = await fetch(api('/api/sessions?placement=remote'), { method: 'POST', signal: controller.signal });
    // Reading the body can fail like the request: a time-out or Cancel aborts it, a dropped
    // connection breaks it. Those reach the catch below as a miss. Only a complete body that is not
    // JSON reads as no body.
    const text = await res.text();
    let body = null;
    try { body = JSON.parse(text); } catch (err) { if (!(err instanceof SyntaxError)) throw err; }
    const code = body && typeof body.code === 'string' ? body.code : null;
    return { status: res.status, code, retryAfterS: Admission.parseRetryAfter(res.headers.get('Retry-After')), body,
      message: body && typeof body.error === 'string' ? body.error : null };
  } catch (err) {
    if (err instanceof TypeError || err.name === 'AbortError') return { error: timedOut ? 'timeout' : 'network' };
    throw err;
  } finally {
    clearTimeout(timer);
    w.controller = null;
  }
}

function admGranted(w, body) {
  const base = body && typeof body.sessionId === 'string' ? sessionBaseFrom(body) : null;
  if (!body || typeof body.sessionId !== 'string') { admFailed('Failed to create session'); return; }
  if (base === null) { admFailed('The server named an unknown session address'); return; }
  sessionApiBase = base;
  sessionId = body.sessionId;
  ADM.seatWasScarce = w.s.seatCause;
  const waited = w.s.start !== null && performance.now() - w.startedAt >= ADM_SEAT_FOUND_MS;
  if (waited && ADM.pending === 'run') {
    ADM.seatCard = true;
    ADM.seatJustGranted = true;
    setStatus('Seat found. Running your query…', 'ready');
  } else {
    setStatus(waited ? 'Seat found. Session ready.' : 'Session ready', 'ready');
  }
  setStateBadge('ready', 'ready');
  const el = document.getElementById('status-session');
  if (el) el.innerHTML = `${iconSvg('dot', 9)} session ${escapeHtml(sessionId.substring(0, 8))}`;
  ADM.wait = null;
  renderActiveView();
}

// Today's error path: the create failed for a reason retrying will not fix.
function admFailed(message) {
  ADM.wait = null;
  ADM.pending = 'none';
  setStatus('Error: ' + message, 'error');
  setStateBadge('error', 'error');
  renderActiveView();
}

function admGiveUp(w, variant, retryAfterS) {
  const hadFocus = document.activeElement === runButton();
  ADM.gaveUp = { variant, retryAfterS, pending: ADM.pending };
  ADM.pending = 'none';
  ADM.wait = null;
  if (variant === 'wake') { setStatus('The Flink cluster did not wake up. Press Run to try again.', 'error'); setStateBadge('error', 'error'); }
  else if (variant === 'rate') { setStatus(`Too many requests. Try again in ${Admission.waitText(retryAfterS)}.`, 'stopped'); setStateBadge('stopped', 'rate limited'); }
  else { setStatus('No seat freed up. Press Run to try again.', 'stopped'); setStateBadge('stopped', 'no seat'); }
  syncRunButton();
  renderActiveView();
  // Focus was on Cancel, which is Run again now: the action the user wants next is Try again.
  if (hadFocus) document.querySelector('#results-container [data-adm-retry]')?.focus();
}

// Cancel, or "Stop trying": stop the timer, abort the try in flight, forget the pending action.
// The editors and the results stay as they are.
function cancelAdmission() {
  const w = ADM.wait;
  if (!w) return;
  w.cancelled = true;
  ADM.wait = null;
  ADM.pending = 'none';
  if (sessionRequest) sessionRequest = null;
  if (w.controller) w.controller.abort();
  clearTimeout(w.sleep);
  if (w.wakeUp) w.wakeUp();
  setStatus('Stopped waiting. Press Run to try again.', 'ready');
  setStateBadge('ready', 'ready');
  syncRunButton();
  renderActiveView();
}

// Try again keeps the pending action the last wait had: after a page-load wait it runs nothing.
function admTryAgain() {
  const pending = ADM.gaveUp ? ADM.gaveUp.pending : 'none';
  ADM.gaveUp = null;
  if (pending === 'run') runQuery();
  else if (pending === 'build') buildSchemaFromButton();
  else ensureSession(); // no warm-up: the wait that gave up showed seats are scarce
  runButton().focus();
}

// What the results area shows for a wait: before any answer, nothing on a warm SPA load, Waking otherwise.
function admShown(w) {
  if (w.s.state) return w.s.state;
  return EMBED || ADM.pending !== 'none' || w.slow ? 'waking' : null;
}

// The one sentence the status live region says for the wait's current state, and its dot.
function admSentence(w, shown) {
  if (shown === 'waking') return [w.escalated ? 'Still waking up the Flink cluster…' : 'Waking up the Flink cluster…', 'compiling', 'waking'];
  if (shown === 'full') return [ADM.pending === 'none' ? 'Every seat is taken. Trying again by itself.' : 'Every seat is taken. Waiting for one…', 'waiting', 'waiting'];
  if (shown === 'rate') return ['Too many requests. Retrying by itself…', 'waiting', 'waiting'];
  return null;
}

// Re-reads the wait: announces a new sentence (never a ticking number), redraws the card when its
// copy changed, and turns Run into Cancel once the wait is real (an answer, or a slow first try).
function admUpdate(w) {
  if (ADM.wait !== w) return;
  const shown = admShown(w);
  const said = admSentence(w, shown);
  if (said && said[0] !== w.stateSaid) {
    w.stateSaid = said[0];
    w.saidAt = performance.now();
    setStatus(said[0], said[1]);
    setStateBadge('waiting', said[2]);
  }
  const key = [shown, ADM.pending, w.escalated].join('|');
  if (key !== w.cardKey || !document.querySelector('#results-container .adm')) { w.cardKey = key; renderActiveView(); }
  syncRunButton();
}

function admTick(w) {
  if (ADM.wait !== w) return;
  const now = performance.now();
  if (!w.escalated && admShown(w) === 'waking' && now - w.startedAt >= ADM_WAKE_SLOW_MS) { w.escalated = true; admUpdate(w); }
  else if ((w.s.state === 'full' || w.s.state === 'rate') && now - w.saidAt >= ADM_REMINDER_MS) {
    // The reminder is not a state: the next retry with the same answer stays silent.
    w.saidAt = now;
    setStatus('Still waiting for a seat.', 'waiting');
  }
  admRefresh(w);
}

function admCountdown(w) {
  if (w.trying) return 'Trying now…';
  return `Next try in <b>${Math.max(1, Math.ceil((w.nextAt - performance.now()) / 1000))} s</b>`;
}
function admMeta(w) {
  const from = w.s.start === null ? w.startedAt : w.s.start;
  return `Waiting ${Admission.clock(performance.now() - from)} · stops after ${Admission.clock(w.s.sawCode ? ADM_BUDGET_MS : ADM_WAKE_BUDGET_MS)}`;
}
function admBar(w) {
  const elapsed = Math.max(0, w.delayMs - (w.nextAt - performance.now()));
  return `<i style="--adm-dur:${(w.delayMs / 1000).toFixed(2)}s;animation-delay:-${(elapsed / 1000).toFixed(2)}s"></i>`;
}

// Updates only the ticking text (and, per try, the bar): a redraw would restart the bar and drop
// focus from "Stop trying".
function admRefresh(w, newTry = false) {
  if (ADM.wait !== w) return;
  const body = document.getElementById('results-container');
  const next = body && body.querySelector('.adm-next-txt');
  if (next) next.innerHTML = admCountdown(w);
  const meta = body && body.querySelector('.adm-meta');
  if (meta) meta.textContent = admMeta(w);
  const bar = body && body.querySelector('.adm-bar');
  if (bar && newTry) bar.innerHTML = admBar(w);
}

// The waiting card for the results area, or null when there is none to show.
function admissionCard() {
  const w = ADM.wait;
  const shown = w ? admShown(w) : null;
  const embedOrSpa = (spa, embed) => (EMBED ? embed : spa);
  const card = (cls, icon, label, hint, extra = '') => `<div class="rv-empty adm ${cls}" role="group" aria-labelledby="adm-label">`
    + `<div class="rv-empty-ic">${iconSvg(icon, EMBED ? 22 : 26)}</div><p class="rv-empty-label" id="adm-label">${escapeHtml(label)}</p>`
    + `<span class="rv-empty-hint">${escapeHtml(hint)}</span>${extra}</div>`;
  if (w && shown === 'waking') {
    const hint = w.escalated ? embedOrSpa('Taking longer than usual. Still trying; your SQL stays here.', 'Taking longer than usual. Still trying.')
      : embedOrSpa('This usually takes a few seconds. Keep writing; nothing you type is lost.', 'This usually takes a few seconds.');
    const meta = w.escalated ? `<span class="adm-meta" aria-hidden="true">${admMeta(w)}</span>` : '';
    return card('is-wake', 'clock', 'Waking up the Flink cluster…', hint, meta);
  }
  if (w && (shown === 'full' || shown === 'rate')) {
    // The hint names what is pending: a query (Run), the schema (Build Schema, SPA only) or nothing yet.
    const wifi = 'Many requests came from your network at once (a shared Wi-Fi does that).';
    const hint = shown === 'rate'
      ? ADM.pending === 'none' ? `${wifi} We keep trying; press Run and it starts as soon as we get in.`
        : ADM.pending === 'build' ? `${wifi} Your schema builds by itself in a moment.`
          : embedOrSpa(`${wifi} Your query runs by itself in a moment.`, 'Your network sent many requests at once. Your query runs by itself in a moment.')
      : ADM.pending === 'none' ? 'We keep trying. Write your SQL meanwhile: press Run and it starts as soon as a seat frees up.'
        : ADM.pending === 'build' ? 'Your schema builds by itself as soon as a seat frees up.'
          : embedOrSpa('Your query runs by itself as soon as a seat frees up. Keep editing meanwhile.', 'Your query runs by itself when a seat frees up.');
    const stop = ADM.pending === 'none' ? `<div class="wt-actions"><button type="button" class="btn ghost" data-adm-stop>${iconSvg('x', 14)} Stop trying</button></div>` : '';
    return card('is-wait', 'hourglass', shown === 'rate' ? 'Too many requests' : 'Every seat is taken', hint,
      `<div class="adm-next" aria-hidden="true"><span class="adm-next-txt">${admCountdown(w)}</span><span class="adm-bar">${admBar(w)}</span></div>`
      + `<span class="adm-meta" aria-hidden="true">${admMeta(w)}</span>${stop}`);
  }
  if (!w && ADM.gaveUp && !sessionId) {
    const g = ADM.gaveUp;
    const retry = `<div class="wt-actions"><button type="button" class="btn outline" data-adm-retry>${iconSvg('refresh', 14)} Try again</button></div>`;
    if (g.variant === 'wake') return card('is-stop', 'info', 'The Flink cluster did not wake up', 'Your SQL is still here. Try again in a moment.', retry);
    if (g.variant === 'rate') {
      return card('is-stop', 'info', 'Too many requests',
        `Too many requests came from your network. Try again in ${Admission.waitText(g.retryAfterS)}; your SQL stays here.`, retry);
    }
    const tried = `We tried for ${Admission.durationText(ADM_BUDGET_MS)}. Your SQL is still here.`;
    return card('is-stop', 'info', 'No seat freed up', embedOrSpa(`${tried} Try again now, or in a few minutes.`, tried), retry);
  }
  if (ADM.seatCard && !R.columns.length && !R.err) return card('is-done', 'check', 'Seat found', 'Running your query…');
  return null;
}

// The waiting card's buttons. Focus goes to Run when the button that had it goes away.
document.addEventListener('click', (e) => {
  const target = e.target instanceof Element ? e.target : null;
  if (target && target.closest('[data-adm-stop]')) { cancelAdmission(); runButton().focus(); }
  else if (target && target.closest('[data-adm-retry]')) admTryAgain();
});

/* ============================== Warm-up ============================== */
// Pre-warm the backend the moment the page loads: a trivial bounded query forces the lazy
// Flink MiniCluster to start and the Janino/Calcite code paths to compile while the user is
// still writing SQL — so their first real Run mostly skips the ~cold-start cost. Best-effort
// and silent; probes both modes to warm the batch and streaming TableEnvironments.
async function warmUp() {
  if (!sessionId) return;
  // Don't stomp on a status the user's own query may have set if they ran one immediately.
  if (!R.running) setStatus('Warming up engine…', 'compiling');
  // Resolves true only on a 2xx — so a misconfigured API_BASE / CORS / network / 5xx failure
  // doesn't get mislabelled as "Engine ready".
  const probe = (mode) => fetch(sessionApi(`/api/sessions/${sessionId}/execute`), {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sql: 'SELECT 1', mode })
  }).then((r) => r.ok).catch(() => false);
  const okBatch = await probe('BATCH');
  const okStream = await probe('STREAMING');
  // Don't clobber the status if the user already kicked off their own query meanwhile.
  if (R.running) return;
  if (okBatch || okStream) { setStatus('Engine ready', 'ready'); setStateBadge('ready', 'ready'); }
  else { setStatus('Backend unavailable', 'error'); setStateBadge('error', 'error'); }
}

/* ============================== Build schema ============================== */
// Split a multi-statement SQL script on ';' — but only on *real* separators, not the
// ';' inside line/block comments, single-quoted strings, or backtick identifiers. Also
// drops comment-only / blank chunks (a trailing comment is kept attached to its statement).
// A naive split(';') breaks on e.g. a comment like "-- needs 'number-of-rows'; see docs".
function splitSqlStatements(sql) {
  const out = [];
  let cur = '', hasContent = false, i = 0;
  const n = sql.length;
  const flush = () => { if (hasContent) out.push(cur.trim()); cur = ''; hasContent = false; };
  while (i < n) {
    const c = sql[i], c2 = sql[i + 1];
    if (c === '-' && c2 === '-') {                       // line comment -> end of line
      const nl = sql.indexOf('\n', i); const e = nl === -1 ? n : nl + 1;
      cur += sql.slice(i, e); i = e; continue;
    }
    if (c === '/' && c2 === '*') {                       // block comment
      const cl = sql.indexOf('*/', i + 2); const e = cl === -1 ? n : cl + 2;
      cur += sql.slice(i, e); i = e; continue;
    }
    if (c === "'") {                                     // single-quoted string ('' escapes)
      let j = i + 1;
      while (j < n) { if (sql[j] === "'") { if (sql[j + 1] === "'") { j += 2; continue; } j++; break; } j++; }
      cur += sql.slice(i, j); hasContent = true; i = j; continue;
    }
    if (c === '`') {                                     // backtick-quoted identifier
      const cl = sql.indexOf('`', i + 1); const e = cl === -1 ? n : cl + 1;
      cur += sql.slice(i, e); hasContent = true; i = e; continue;
    }
    if (c === ';') { flush(); i++; continue; }
    cur += c; if (!/\s/.test(c)) hasContent = true; i++;
  }
  flush();
  return out;
}

// Build Schema with no session (SPA): wait for a seat with the build pending, as Run does. While a
// Run or a build already waits, it does nothing: Run is the one cancel control.
async function buildSchemaFromButton() {
  if (!sessionId && !EMBED) {
    if (admWaiting()) return;
    if (!(await waitForSeat('build'))) return;
  }
  return buildSchema();
}

// One build at a time: a second call (the button, Ctrl+Enter, "Build Schema and run") while a
// build runs gets the same promise. Resolves { ok, error }: ok only when every statement ran.
let schemaBuild = null;
function buildSchema() {
  if (!schemaBuild) {
    schemaBuild = runSchemaBuild().then((result) => {
      // Whichever button built, a missing-table state on screen tells the outcome (or drops a
      // stale failure once a build succeeds).
      schemaBuildFailure = result.ok ? null : buildFailureText(result);
      if (document.querySelector('#results-container .rv-nf')) renderActiveView();
      return result;
    }).finally(() => { schemaBuild = null; });
  }
  return schemaBuild;
}
// A session that is gone (expired after 15 idle minutes, or the server restarted) cannot be
// built into; the page needs a new one.
function buildFailureText(result) {
  return result.code === 'SESSION_NOT_FOUND' || !sessionId
    ? 'this session has ended. Reload the page to start a new one.'
    : result.error;
}
async function runSchemaBuild() {
  if (EMBED && !sessionId) await ensureSession();
  if (!sessionId) { setStatus('No active session', 'error'); return { ok: false, error: 'No active session' }; }
  const btn = document.getElementById('build-schema-btn');
  if (btn) btn.disabled = true;
  // The embed builds the schema before the run a seat started: "Seat found. Running your query…" stays.
  const quiet = ADM.seatJustGranted;
  if (!quiet) setStatus('Building schema…', 'compiling');
  try {
    const schema = schemaEditor.getValue().trim();
    const statements = schema ? splitSqlStatements(schema) : [];
    // Empty input OR comments-only input both mean "nothing to run" — don't claim success.
    if (!statements.length) { setStatus('No schema to build', 'ready'); return { ok: false, error: 'The schema editor is empty' }; }
    for (const stmt of statements) {
      const res = await fetch(sessionApi(`/api/sessions/${sessionId}/execute`), {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sql: stmt, mode: getMode() })
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        const error = err.error || `HTTP ${res.status}`;
        setStatus('Schema error: ' + error, 'error');
        return { ok: false, error, code: err.code };
      }
    }
    if (!quiet) setStatus('Schema built', 'ready');
    R.plan = null; // tables changed: the cached plan may be stale
    if (activeTab === 'graph') { ensurePlan(); renderActiveView(); }
    await refreshSchemaBrowser();
    return { ok: true };
  } catch (err) {
    setStatus('Schema error: ' + err.message, 'error');
    return { ok: false, error: err.message };
  } finally {
    if (btn) btn.disabled = false;
  }
}

/* ============================== Run query ============================== */
function runButton() { return document.getElementById('run-query-btn'); }
function setRunningUI(running) {
  R.running = running;
  // The run the seat started has ended or shows its first result: "Seat found" is done.
  if (!running && ADM.seatCard) { ADM.seatCard = false; renderActiveView(); }
  syncRunButton();
  document.getElementById('res-run').style.display = running ? '' : 'none';
  if (activeTab === 'graph') renderActiveView();
}

// Run Query, Stop while a query runs, or Cancel while a Run or Build Schema waits for a seat (once
// the wait is real: an answer came, or the first try is slow). It stays enabled and focusable: a
// disabled button drops keyboard focus, and Cancel must be reachable. While Run Query ignores a
// press (a wait not yet real, the embed's schema build after the seat) it says so with
// aria-disabled.
function syncRunButton() {
  const btn = runButton();
  if (!btn) return;
  const w = ADM.wait;
  const mode = R.running ? 'stop' : w && ADM.pending !== 'none' && (w.s.state || w.slow) ? 'cancel' : 'run';
  if (mode === 'run' && (admWaiting() || (EMBED && embedStarting))) btn.setAttribute('aria-disabled', 'true');
  else btn.removeAttribute('aria-disabled');
  if (btn.dataset.mode === mode) return;
  btn.dataset.mode = mode;
  btn.classList.toggle('is-running', mode === 'stop');
  btn.classList.toggle('is-waiting', mode === 'cancel');
  btn.querySelector('.run-label').textContent = { stop: 'Stop', cancel: 'Cancel', run: 'Run Query' }[mode];
  btn.querySelector('[data-icon], svg')?.remove();
  btn.insertAdjacentHTML('afterbegin', iconSvg({ stop: 'stop', cancel: 'x', run: 'play' }[mode], 14));
}

/* ---- embed: the session starts on the first Run ---- */
let embedStarting = false;      // a Run is creating the session or building the schema
let embedSchemaBuilt = false;   // the schema editor's DDL ran in the current session
let embedEpoch = 0;             // bumped when the link loads another fiddle: work started for the old one is dropped

function resetEmbedSession() { sessionId = null; sessionApiBase = CONTROL_API_BASE; embedSchemaBuilt = false; }

// A hash change loaded another fiddle: its schema is not in the current session, a pending
// autorun was meant for the old link, and "Open in playground" must carry the new fragment.
function onEmbedFiddleReplaced() {
  embedEpoch++;
  resetEmbedSession();
  if (autorunWatcher) { autorunWatcher.disconnect(); autorunWatcher = null; }
  const link = document.getElementById('embed-open');
  const hash = window.location.hash;
  if (link && FiddleLink.isFiddleFragment(hash)) link.href = EmbedParams.playgroundUrl(document.baseURI, hash.slice(1));
}

// Makes the session and builds the schema if this Run needs either. Resolves true when the
// query can run. Never creates more than one session, whatever the number of Runs.
async function embedPrepare() {
  embedStarting = true;
  syncRunButton();
  const epoch = embedEpoch;
  const replaced = () => {
    if (epoch === embedEpoch) return false;
    setStatus('The fiddle changed. Press Run.', 'ready');
    return true;
  };
  try {
    if (!sessionId) {
      resetResults(); R.err = null;
      const seated = await waitForSeat('run');
      if (replaced()) { renderActiveView(); return false; }
      if (!seated) { renderActiveView(); return false; }
    }
    // A fiddle with no schema (SELECT 1) has nothing to build.
    if (!embedSchemaBuilt && !splitSqlStatements(schemaEditor.getValue().trim()).length) embedSchemaBuilt = true;
    if (!embedSchemaBuilt) {
      const built = await buildSchema();
      if (replaced()) return false;
      if (!built.ok) {
        // A session that expired between two Runs is replaced on the next press.
        if (built.code === 'SESSION_NOT_FOUND') resetEmbedSession();
        showError(built.code === 'SESSION_NOT_FOUND' ? 'The session expired. Press Run to start a new one.' : built.error);
        setStatus('Schema error', 'error');
        return false;
      }
      embedSchemaBuilt = true;
    }
    return true;
  } finally {
    embedStarting = false;
    syncRunButton();
  }
}

async function runQuery() {
  if (R.running) { if (activeStreamController) activeStreamController.abort(); stopTimeline(); return; }
  // While a Run waits for a seat the button is Cancel; before the wait is real a press does nothing.
  if (admWaiting()) { if (runButton().dataset.mode === 'cancel') cancelAdmission(); return; }
  if (EMBED) {
    if (embedStarting) return; // a second Run while the first builds the schema
    const query = queryEditor.getValue().trim();
    if (!query) { setStatus('No query to execute', 'ready'); return; }
    if (!(await embedPrepare())) { dropSeatGrant(); return; }
  } else if (!sessionId) {
    // No session yet (the load-time wait, or it ended): wait for a seat, then run what the editor
    // holds at that moment. A phone shows the results view at once, where the waiting card is.
    if (!queryEditor.getValue().trim()) { setStatus('No query to execute', 'ready'); return; }
    if (isPhoneLayout()) setPhoneView('results');
    if (!(await waitForSeat('run'))) return;
  }
  if (!sessionId) { dropSeatGrant(); setStatus('No active session', 'error'); return; }
  const query = queryEditor.getValue().trim();
  if (!query) { dropSeatGrant(); setStatus('No query to execute', 'ready'); return; }
  resetResults();
  R.ranKey = planKey(getMode(), query);
  R.ranQuery = query;
  stopTimeline();
  // The probe is a second job: record only when someone is looking at the timeline.
  if (activeTab === 'timeline' && getMode() === 'STREAMING') startTimeline(query);
  // Plan alongside the run (not before it): planning takes no slot and adds no wait to rows.
  fetchPlan(query, getMode());
  if (isPhoneLayout()) setPhoneView('results');
  if (getMode() === 'STREAMING') await runStreamingQuery(query);
  else await runBatchQuery(query);
}

// A seat was granted for a Run that will not run after all (the embed's schema failed, the editor was
// emptied, the fiddle changed): drop "Seat found", so the next Run shows its own statuses.
function dropSeatGrant() {
  if (!ADM.seatCard && !ADM.seatJustGranted) return;
  ADM.seatCard = false;
  ADM.seatJustGranted = false;
  renderActiveView();
}

// True once, for the run a seat just started: its "Seat found. Running your query…" stands in for
// the first "Compiling plan…".
function consumeSeatGrant() { const granted = ADM.seatJustGranted; ADM.seatJustGranted = false; return granted; }

async function runBatchQuery(query) {
  if (!consumeSeatGrant()) setStatus('Compiling plan…', 'compiling');
  setRunningUI(true);
  setStateBadge('running', 'live');
  try {
    const res = await fetch(sessionApi(`/api/sessions/${sessionId}/execute`), {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sql: query, mode: 'BATCH' })
    });
    if (!res.ok) { const err = await res.json().catch(() => ({ error: `Execution failed (HTTP ${res.status})` })); showError(err.error, err); setStatus('Execution failed', 'error'); setStateBadge('error', 'error'); return; }
    const result = await res.json();
    if (!result.columns || !result.columns.length) {
      R.columns = []; renderActiveView(); setStatus('Statement executed', 'finished'); setStateBadge('finished', 'done'); return;
    }
    setSchema(result.columns, result.columnTypes);
    for (let i = 0; i < result.rows.length; i++) ingestRow(result.rowKinds[i], result.rows[i]);
    R.truncated = result.truncated; R.executionTimeMs = result.executionTimeMs;
    renderActiveView(); updateStatusBar();
    setStatus(`${result.rowCount} row${result.rowCount !== 1 ? 's' : ''} in ${result.executionTimeMs}ms${result.truncated ? ' (truncated)' : ''}`, 'finished');
    setStateBadge('finished', 'done');
    await refreshSchemaBrowser();
  } catch (err) {
    showError(err.message); setStatus('Execution error', 'error'); setStateBadge('error', 'error');
  } finally {
    setRunningUI(false);
  }
}

async function runStreamingQuery(query) {
  if (!consumeSeatGrant()) setStatus('Compiling plan…', 'compiling');
  setRunningUI(true);
  setStateBadge('running', 'live');
  activeStreamController = new AbortController();
  startThroughput();
  let firstRow = true;
  try {
    const res = await fetch(sessionApi(`/api/sessions/${sessionId}/execute/stream`), {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sql: query, mode: 'STREAMING' }),
      signal: activeStreamController.signal
    });
    if (!res.ok) { const err = await res.json().catch(() => ({ error: 'Stream failed' })); showError(err.error, err); setStatus('Execution failed', 'error'); setStateBadge('error', 'error'); return; }
    setStatus('Job running', 'running');
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let nl;
      while ((nl = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (!line) continue;
        const ev = JSON.parse(line);
        if (ev.type === 'schema') {
          if (!ev.columns || !ev.columns.length) { setStatus('Statement executed', 'finished'); }
          else setSchema(ev.columns, ev.columnTypes);
        } else if (ev.type === 'row') {
          ingestRow(ev.kind, ev.values);
          if (firstRow) { firstRow = false; setStatus('Job running', 'running'); }
          scheduleRender();
        } else if (ev.type === 'end') {
          R.truncated = ev.truncated; R.executionTimeMs = ev.executionTimeMs;
          setStatus(`${ev.rowCount} row${ev.rowCount !== 1 ? 's' : ''} in ${ev.executionTimeMs}ms${ev.truncated ? ' (truncated)' : ''}`, 'finished');
        } else if (ev.type === 'error') {
          showError(ev.error); setStatus('Execution failed', 'error');
        }
      }
    }
    if (!R.err) setStateBadge('finished', 'done');
  } catch (err) {
    if (err.name === 'AbortError') { setStatus('Stopped', 'finished'); setStateBadge('finished', 'stopped'); }
    else { showError(err.message); setStatus('Execution error', 'error'); setStateBadge('error', 'error'); }
  } finally {
    activeStreamController = null;
    stopThroughput();
    setRunningUI(false);
    renderActiveView();
    refreshSchemaBrowser();
  }
}

/* ============================== Results model ============================== */
function resetResults() {
  R.columns = []; R.columnTypes = []; R.aligns = [];
  R.materialized = new Map(); R.log = []; R.samples = [];
  R.truncated = false; R.executionTimeMs = 0; R.err = null; R.errInfo = null; R.rowsReceived = 0;
  schemaBuildFailure = null;
  R.filters = {};
  R.clMuted = {}; R.clSearch = '';
  closeFilterPopover();
  flashKeys = new Set(); rowsSinceSample = 0;
  updateStatusBar();
  renderActiveView();
}

function setSchema(columns, columnTypes) {
  R.columns = columns || [];
  R.columnTypes = columnTypes || [];
  R.aligns = R.columnTypes.map((t) => isNumericType(t) ? 'right' : 'left');
  renderActiveView();
}

function isNumericType(t) {
  return /INT|BIGINT|DECIMAL|DOUBLE|FLOAT|SMALLINT|TINYINT|NUMERIC/i.test(t || '');
}

function ingestRow(kind, values) {
  // changelog
  R.log.push({ op: kind, values });
  R.rowsReceived++;
  if (R.log.length > MAX_LOG) R.log = R.log.slice(R.log.length - MAX_LOG);
  // materialized (upsert keyed on first column)
  const key = values.length ? String(values[0]) : String(R.materialized.size);
  if (kind === '+I' || kind === '+U') {
    R.materialized.set(key, { values, kind });
    flashKeys.add(key);
  } else if (kind === '-D') {
    R.materialized.delete(key);
  }
  rowsSinceSample++;
  updateStatusBar();
}

/* ---- throughput sampling ---- */
function startThroughput() {
  stopThroughput();
  rowsSinceSample = 0;
  const interval = 500;
  throughputTimer = setInterval(() => {
    const rate = Math.round((rowsSinceSample * 1000) / interval);
    rowsSinceSample = 0;
    R.samples.push(rate);
    if (R.samples.length > MAX_SAMPLES) R.samples = R.samples.slice(R.samples.length - MAX_SAMPLES);
    if (activeTab === 'throughput') renderActiveView();
  }, interval);
}
function stopThroughput() { if (throughputTimer) clearInterval(throughputTimer); throughputTimer = null; }

/* ---- job graph: the optimized plan from /explain ---- */
let planRequest = 0;
function planKey(mode, query) { return mode + '\n' + query; }

// Plans `query` without running it. The newest request wins: an older response that lands
// late (the user switched mode or ran another query) is dropped.
async function fetchPlan(query, mode) {
  const key = planKey(mode, query);
  const req = ++planRequest;
  R.plan = { key, status: 'loading' };
  if (activeTab === 'graph') renderActiveView();
  let next;
  try {
    const res = await fetch(sessionApi(`/api/sessions/${sessionId}/explain`), {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sql: query, mode })
    });
    const body = await res.json().catch(() => ({}));
    next = res.ok && Array.isArray(body.nodes)
      ? { key, status: 'ok', data: body }
      : { key, status: 'error', error: body.error || `Planning failed (HTTP ${res.status})`, code: body.code, info: body };
  } catch (err) {
    next = { key, status: 'error', error: err.message };
  }
  if (req !== planRequest) return;
  R.plan = next;
  if (activeTab === 'graph') renderActiveView();
}

// Opening the Graph tab plans what the editor holds, unless a query is running: then the graph
// keeps showing the plan of the running query.
function ensurePlan() {
  if (!sessionId || !queryEditor || R.running) return;
  const query = queryEditor.getValue().trim();
  if (!query) return;
  if (R.plan && R.plan.key === planKey(getMode(), query) && R.plan.status !== 'error') return;
  fetchPlan(query, getMode());
}

/* ============================== Rendering ============================== */
function scheduleRender() {
  if (renderScheduled) return;
  renderScheduled = true;
  requestAnimationFrame(() => {
    renderScheduled = false;
    if (activeTab === 'table') renderActiveView();
    else if (activeTab === 'timeline') renderActiveView();
    // The graph only changes when the plan arrives or the run starts or stops; per row, just
    // the sink's count moves. A full render per frame would reset its scroll and disclosure.
    else if (activeTab === 'graph') updateSinkCount();
    // Changelog: patch only the rows + counts so the live search input keeps focus
    // while the user types and rows stream in. Full render only when the bar isn't up yet.
    else if (activeTab === 'changelog') {
      if (document.querySelector('.rv-log-wrap')) refreshChangelogRows(); else renderActiveView();
    }
    flashKeys = new Set();
  });
}

function setActiveTab(tab) {
  activeTab = tab;
  if (tab !== 'table') closeFilterPopover();
  if (tab === 'graph') ensurePlan();
  // The probe is a second job: it records only while someone looks at the timeline.
  if (tab !== 'timeline') stopTimeline();
  // Opening the timeline during a streaming run records alongside it.
  if (tab === 'timeline' && R.running && getMode() === 'STREAMING' && TL.key !== R.ranKey && TL.status !== 'recording') startTimeline(R.ranQuery);
  document.querySelectorAll('#results-tabs .rtab').forEach((b) => b.classList.toggle('is-active', b.dataset.tab === tab));
  renderActiveView();
}

function showError(msg, info = null) {
  if (EMBED && info && info.code === 'SESSION_NOT_FOUND') {
    resetEmbedSession();
    msg = 'The session expired. Press Run to start a new one.';
  }
  R.err = msg || 'Unknown error';
  R.errInfo = info;
  renderActiveView();
}

/* ---- a table the session does not have (API code TABLE_NOT_FOUND) ---- */
// The backend detects the missing table and names it; the wording depends on whether the schema
// editor declares it (not built yet: offer to build) or not (a typo, or an undeclared table).
let schemaBuildFailure = null;  // why the last schema build failed, until a build succeeds or a run starts
let buildAndRunBusy = false;

function isTableNotFound(info) { return !!(info && info.code === 'TABLE_NOT_FOUND' && typeof info.table === 'string' && info.table); }

// A table's qualified name without the session's defaults: default_catalog.default_database.t,
// default_database.t and t are one table; other_db.t is another, which building the schema
// editor's `CREATE TABLE t` would not create.
function tableKey(parts) {
  let p = parts;
  if (p.length === 3 && p[0] === 'default_catalog') p = p.slice(1);
  if (p.length === 2 && p[0] === 'default_database') p = p.slice(1);
  return p;
}
function missingTableKey(info) {
  const path = Array.isArray(info.path) && info.path.length && info.path.every((x) => typeof x === 'string')
    && info.path[info.path.length - 1] === info.table ? info.path : [info.table];
  return tableKey(path);
}
function declaredTableKeys() {
  try { return FlinkEditor.declaredTablePaths(schemaEditor ? schemaEditor.getValue() : '').map(tableKey); } catch { return []; }
}
function sameTable(a, b, foldCase = false) {
  const eq = foldCase ? (x, y) => x.toLowerCase() === y.toLowerCase() : (x, y) => x === y;
  return a.length === b.length && a.every((x, i) => eq(x, b[i]));
}
// One part as itself; a qualified name with each part that needs it in backticks.
function tableLabel(key) {
  return key.length === 1 ? key[0] : key.map((p) => (/^[A-Za-z_][\w$]*$/.test(p) ? p : '`' + p.replace(/`/g, '``') + '`')).join('.');
}

// `extra`: markup after the hint when the state offers no build (the Timeline's record button).
function missingTableState(info, flinkMessage, extra = '') {
  const name = info.table;
  const missing = missingTableKey(info);
  const shown = tableLabel(missing);
  const code = (n) => `<code class="rv-nf-name">${escapeHtml(n)}</code>`;
  const declared = declaredTableKeys();
  const sameCase = declared.find((d) => !sameTable(d, missing) && sameTable(d, missing, true));
  // Declared under the same last name but another qualification: a different table.
  const elsewhere = declared.find((d) => !sameTable(d, missing) && d[d.length - 1] === name);
  let label, hint, action = '';
  if (declared.some((d) => sameTable(d, missing))) {
    label = `Table ${code(shown)} isn’t built yet`;
    hint = 'The schema editor declares it, but this session doesn’t have it. Build the schema to create it, then run the query again.';
    // aria-disabled, not disabled, while busy: a disabled button drops keyboard focus.
    action = `<div class="wt-actions"><button type="button" class="btn outline rv-nf-build" data-nf-build${buildAndRunBusy ? ' aria-disabled="true" aria-busy="true"' : ''}>`
      + `${iconSvg('play', 14)} ${buildAndRunBusy ? 'Building schema…' : 'Build Schema and run'}</button></div>`;
  } else if (typeof info.suggestion === 'string' && info.suggestion) {
    label = `No table named ${code(shown)}`;
    hint = `Did you mean ${code(info.suggestion)}? Table names are case-sensitive.`;
  } else if (sameCase) {
    label = `No table named ${code(shown)}`;
    hint = `The schema editor declares ${code(tableLabel(sameCase))}. Table names are case-sensitive: use that spelling, and build the schema.`;
  } else if (elsewhere) {
    label = `No table named ${code(shown)}`;
    hint = `The schema editor declares ${code(tableLabel(elsewhere))}, which is a different table. Building the schema won’t create ${code(shown)}: check the database name.`;
  } else {
    label = `No table named ${code(shown)}`;
    hint = 'Check the name for a typo, or declare the table with CREATE TABLE in the schema editor and build the schema.';
  }
  const failed = schemaBuildFailure
    ? `<p class="rv-nf-fail" role="alert">The schema didn’t build: ${escapeHtml(schemaBuildFailure)}</p>` : '';
  const detail = flinkMessage ? `<p class="rv-nf-detail"><span class="rv-nf-detail-k">Flink:</span> ${escapeHtml(flinkMessage)}</p>` : '';
  return `<div class="rv-empty rv-nf" data-missing-table="${escapeAttr(name)}"><div class="rv-empty-ic">${iconSvg('table', 26)}</div>`
    + `<p class="rv-empty-label">${label}</p><p class="rv-nf-hint">${hint}</p>${action || extra}${failed}${detail}</div>`;
}

// "Build Schema and run": builds the schema editor's statements, then runs the query (which
// also replans the Job Graph and, on the Timeline tab, records the timeline). It runs the query
// and mode it was clicked for: if either changed while the schema built (the new text may be an
// INSERT nobody meant to run yet), or another query is running by then, it only builds, and says so.
document.addEventListener('click', async (e) => {
  const btn = e.target instanceof Element && e.target.closest('[data-nf-build]');
  if (!btn || buildAndRunBusy) return;
  // Each render replaces the button: put focus back on the new one if it was on the old.
  const keepFocus = () => { if (btn === document.activeElement || !document.activeElement || document.activeElement === document.body) document.querySelector('#results-container [data-nf-build]')?.focus(); };
  const clickedFor = planKey(getMode(), queryEditor.getValue().trim());
  buildAndRunBusy = true;
  schemaBuildFailure = null;
  renderActiveView();
  keepFocus();
  let result;
  try {
    result = await buildSchema();
  } finally {
    buildAndRunBusy = false;
  }
  const skip = !result.ok ? null
    : R.running ? 'Schema built. Another query is running, so the query was not run.'
    : planKey(getMode(), queryEditor.getValue().trim()) !== clickedFor ? 'Schema built. The query or mode changed while it built, so it was not run.'
    : null;
  if (!result.ok || skip) {
    if (skip) setStatus(skip, 'ready');
    // The state on screen still shows the busy button: draw it idle again.
    if (document.querySelector('#results-container .rv-nf')) { renderActiveView(); keepFocus(); }
    return;
  }
  await runQuery();
});

function emptyState(icon, label, hint, isError, extra = '') {
  return `<div class="rv-empty${isError ? ' is-error' : ''}"><div class="rv-empty-ic">${iconSvg(icon, 26)}</div><p class="rv-empty-label">${escapeHtml(label)}</p><span class="rv-empty-hint">${escapeHtml(hint)}</span>${extra}</div>`;
}

function fmtVal(v) {
  if (v === null || v === undefined) return '<span class="rv-null">NULL</span>';
  if (typeof v === 'number') {
    if (Number.isInteger(v)) return v.toLocaleString('en-US');
    return v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  return escapeHtml(String(v));
}

const OP_META = { '+I': { cls: 'op-i', label: 'INSERT' }, '+U': { cls: 'op-uu', label: 'UPDATE' }, '-U': { cls: 'op-du', label: 'RETRACT' }, '-D': { cls: 'op-d', label: 'DELETE' } };

// A redraw replaces the waiting card and its buttons. Focus that was in the card goes to the same
// button in the new card, else to Try again once the wait gave up, else to Run: never to the page
// (docs/design/admission-ux.md section 4). Focus anywhere else is left alone.
function renderActiveView() {
  const active = document.activeElement;
  const inCard = active instanceof Element && !!active.closest('#results-container .adm');
  const same = inCard && ['[data-adm-stop]', '[data-adm-retry]'].find((sel) => active.matches(sel));
  drawActiveView();
  if (!inCard || document.activeElement === active) return;
  const body = document.getElementById('results-container');
  const target = (same && body.querySelector(`.adm ${same}`))
    || (ADM.gaveUp && !ADM.wait && body.querySelector('.adm [data-adm-retry]')) || runButton();
  if (target) target.focus();
}

function drawActiveView() {
  updatePhoneResultCount();
  const body = document.getElementById('results-container');
  if (!body) return;
  const waiting = admissionCard();
  if (waiting) {
    body.innerHTML = waiting;
    if (ADM.wait && admShown(ADM.wait) === 'waking') body.setAttribute('aria-busy', 'true');
    else body.removeAttribute('aria-busy');
    releaseResultsBar();
    return;
  }
  body.removeAttribute('aria-busy');
  if (R.err) {
    body.innerHTML = isTableNotFound(R.errInfo) ? missingTableState(R.errInfo, R.err) : emptyState('info', 'Query failed', R.err, true);
    releaseResultsBar();
    return;
  }
  switch (activeTab) {
    case 'table': body.innerHTML = renderTable(); watchResultsBar(); break;
    case 'changelog': body.innerHTML = renderChangelog(); watchResultsBar(); if (!clSearching()) body.scrollTop = body.scrollHeight; break;
    case 'throughput': body.innerHTML = renderThroughput(); releaseResultsBar(); break;
    case 'timeline': {
      if (timelineDrag) break; // the brush and its geometry belong to the chart on screen
      // Redrawing replaces the controls: put keyboard focus back on the same one.
      const focused = document.activeElement && body.contains(document.activeElement)
        ? (document.activeElement.dataset.wtZoom ? `[data-wt-zoom="${document.activeElement.dataset.wtZoom}"]`
          : document.activeElement.id ? `#${document.activeElement.id}` : null) : null;
      body.innerHTML = renderTimeline(body);
      releaseResultsBar();
      if (focused) {
        const again = body.querySelector(focused);
        const target = again && !again.disabled ? again : body.querySelector('[data-wt-zoom]:not([disabled])');
        if (target) target.focus();
      }
      break;
    }
    case 'graph': {
      const scroller = body.querySelector('.pg-scroll');
      const keep = { top: body.scrollTop, left: scroller ? scroller.scrollLeft : 0 };
      body.innerHTML = renderJobGraph();
      releaseResultsBar();
      body.scrollTop = keep.top;
      const next = body.querySelector('.pg-scroll');
      if (next) next.scrollLeft = keep.left;
      break;
    }
  }
}

function renderTable() {
  if (!R.columns.length) {
    return emptyState('grid', 'No rows yet', 'Run the query to materialize results.');
  }
  const allRows = [...R.materialized.entries()]; // [key, {values, kind}]
  const active = Object.entries(R.filters).filter(([, f]) => f && f.v !== '' && f.v != null);
  const filtered = allRows.filter(([, ent]) => active.every(([ci, f]) => matchFilter(ent.values[+ci], f)));

  const bar = renderFilterBar(active, filtered.length, allRows.length);

  let inner;
  if (allRows.length === 0) {
    inner = emptyState('grid', 'No rows yet', 'Run the query to materialize results.');
  } else {
    const head = `<thead><tr><th class="rv-rownum">#</th>${R.columns.map((c, idx) => {
      const f = R.filters[idx];
      const isFil = f && f.v !== '' && f.v != null;
      const align = R.aligns[idx] || 'left';
      return `<th class="al-${align}${isFil ? ' th-filtered' : ''}">
        <button class="th-btn" data-col="${idx}">
          <span class="th-labels"><span class="rv-col">${escapeHtml(c)}</span><span class="rv-coltype">${escapeHtml(R.columnTypes[idx] || '')}</span></span>
          <span class="th-funnel${isFil ? ' is-on' : ''}">${iconSvg('filter', 12)}</span>
        </button></th>`;
    }).join('')}</tr></thead>`;
    let body;
    if (filtered.length === 0) {
      body = `<tr><td class="rv-noresult" colspan="${R.columns.length + 1}">No rows match the current filters.</td></tr>`;
    } else {
      body = filtered.map(([key, ent], idx) => {
        const flash = flashKeys.has(key) ? ' is-flash' : '';
        const cells = ent.values.map((v, j) =>
          `<td class="al-${R.aligns[j] || 'left'}${j === 0 ? ' rv-key' : ''}">${fmtVal(v)}</td>`).join('');
        return `<tr class="${flash.trim()}"><td class="rv-rownum">${idx + 1}</td>${cells}</tr>`;
      }).join('');
    }
    inner = `<table class="rv-table">${head}<tbody>${body}</tbody></table>`;
  }
  return `<div class="rv-table-wrap">${bar}${inner}</div>`;
}

function renderFilterBar(active, shown, total) {
  let mid, count = '';
  if (active.length === 0) {
    mid = `<span class="rv-filter-hint">Click a column header to filter rows</span>`;
  } else {
    const chips = active.map(([ci, f]) => {
      const valTxt = f.op === 'between'
        ? `${escapeHtml(f.v)}–${escapeHtml(f.v2 || '∞')}`
        : escapeHtml(f.v);
      return `<button class="rv-chip" data-chip="${ci}"><b>${escapeHtml(R.columns[+ci])}</b><span class="rv-chip-op">${escapeHtml(opSymbol(f.op))}</span><span class="rv-chip-val">${valTxt}</span><i class="rv-chip-x" data-chipx="${ci}">${iconSvg('x', 11)}</i></button>`;
    }).join('');
    mid = `<div class="rv-chips">${chips}<button class="rv-clear-all" data-clearall>Clear all</button></div>`;
    count = `<span class="rv-filter-count">${shown} of ${total}</span>`;
  }
  return `<div class="rv-filterbar"><span class="rv-filter-lead">${iconSvg('filter', 13)} Filters</span>${mid}${count}</div>`;
}

// ---- Column filter model ----
const NUM_OPS = [['>=', '≥'], ['<=', '≤'], ['>', '>'], ['<', '<'], ['=', '='], ['!=', '≠'], ['between', 'between']];
const TXT_OPS = [['contains', 'contains'], ['=', 'equals'], ['!=', 'is not']];
function opSymbol(op) {
  const f = NUM_OPS.concat(TXT_OPS).find((o) => o[0] === op);
  return f ? f[1] : op;
}
function matchFilter(val, f) {
  if (!f || f.v === '' || f.v == null) return true;
  if (f.op === 'contains') return String(val).toLowerCase().includes(String(f.v).toLowerCase());
  const isNum = typeof val === 'number';
  const a = isNum ? val : parseFloat(val);
  const b = parseFloat(f.v), b2 = parseFloat(f.v2);
  switch (f.op) {
    case '=': return isNum ? a === b : String(val) === String(f.v);
    case '!=': return isNum ? a !== b : String(val).toLowerCase() !== String(f.v).toLowerCase();
    case '>': return a > b;
    case '<': return a < b;
    case '>=': return a >= b;
    case '<=': return a <= b;
    case 'between': return (f.v2 === '' || f.v2 == null) ? a >= b : (a >= Math.min(b, b2) && a <= Math.max(b, b2));
    default: return true;
  }
}

// The results box pins its bar: the table's filter bar, or the changelog's op toggles and search.
// The column headers pin just below the filter bar, whose height grows with filter chips and with
// wrapping on narrow screens: --filterbar-h on the results box follows it, and is 0 where the bar
// scrolls with the rows. Each render replaces the bar, so it is observed afresh.
// A box too short for the pinned bar and what must show below it (the header row and one row of
// the table, or the tallest changelog row) gets .bar-scrolls: the bar scrolls away with the rows,
// as it does on wider sideways phones. That is a phone held sideways below the 560px floor (such
// as 540x400). Changelog rows keep their values on one line (#72), but every rendered row is
// still measured: one of the up to MAX_LOG events whose values overflow carries a sideways
// scrollbar where scrollbars take room, and is that much taller.
const resultsBarObserver = new ResizeObserver(() => fitResultsBar());
function fitResultsBar() {
  const box = document.getElementById('results-container');
  const bar = box && box.querySelector('.rv-filterbar, .rv-log-bar');
  if (!bar) return;
  // Layout heights, not rendered ones: a transform on an ancestor (the maximize animation scales
  // the results panel up from 0.985) shrinks every rect, but not box.clientHeight or the layout the
  // headers' sticky top applies to. The box's rendered width over its layout width is that scale.
  const scale = box.offsetWidth ? box.getBoundingClientRect().width / box.offsetWidth : 1;
  const height = (el) => (el ? el.getBoundingClientRect().height / scale : 0);
  const below = bar.classList.contains('rv-filterbar')
    ? height(box.querySelector('.rv-table thead')) + height(box.querySelector('.rv-table tbody tr'))
    : Math.max(0, ...[...box.querySelectorAll('.rv-log-row')].map(height));
  box.classList.toggle('bar-scrolls', box.clientHeight + 0.5 < height(bar) + below);
  const h = bar.classList.contains('rv-filterbar') && getComputedStyle(bar).position === 'sticky' ? height(bar) : 0;
  box.style.setProperty('--filterbar-h', `${h}px`);
  markScrolled();
}
// .is-scrolled on the results box: its rows have scrolled up (see the headers' strip in style.css).
// Only a view with a bar keeps it.
function markScrolled() {
  const box = document.getElementById('results-container');
  box.classList.toggle('is-scrolled', box.scrollTop > 0 && !!box.querySelector('.rv-filterbar, .rv-log-bar'));
}
function watchResultsBar() {
  resultsBarObserver.disconnect();
  const box = document.getElementById('results-container');
  const bar = box.querySelector('.rv-filterbar, .rv-log-bar');
  if (!bar) { releaseResultsBar(); return; }
  resultsBarObserver.observe(box);
  resultsBarObserver.observe(bar);
  fitResultsBar();
}
// Views without a bar (throughput, job graph, an error or an empty table) stop observing and drop
// the bar's state from the results box, so no rule keyed on it reaches them.
function releaseResultsBar() {
  resultsBarObserver.disconnect();
  const box = document.getElementById('results-container');
  box.classList.remove('is-scrolled', 'bar-scrolls');
  box.style.removeProperty('--filterbar-h');
}

let openFilterIdx = null;
// Where the filter bar scrolls with the rows (a phone held sideways), a column header cut off by
// the bottom of the short results box scrolls fully into view before its filter opens. Where the
// bar is pinned, scrolling would slide the header under it, so the box stays put.
function revealHeader(cell) {
  const box = document.getElementById('results-container');
  const bar = box.querySelector('.rv-filterbar');
  if (!bar || getComputedStyle(bar).position === 'sticky') return;
  const cut = cell.getBoundingClientRect().bottom - (box.getBoundingClientRect().top + box.clientTop + box.clientHeight);
  if (cut > 0) box.scrollTop += Math.ceil(cut);
}
function toggleFilter(idx, rect) {
  if (openFilterIdx === idx) closeFilterPopover();
  else openFilterPopover(idx, rect);
}
function removeFilter(ci) { delete R.filters[ci]; closeFilterPopover(); renderActiveView(); }
function clearAllFilters() { R.filters = {}; closeFilterPopover(); renderActiveView(); }
function closeFilterPopover() {
  const p = document.querySelector('.filt-pop');
  if (p) { if (p._cleanup) p._cleanup(); p.remove(); }
  openFilterIdx = null;
}
function escapeAttr(s) { return escapeHtml(s).replace(/"/g, '&quot;'); }

function openFilterPopover(colIdx, anchorRect) {
  closeFilterPopover();
  openFilterIdx = colIdx;
  const isNum = isNumericType(R.columnTypes[colIdx]);
  const ops = isNum ? NUM_OPS : TXT_OPS;
  const cur = R.filters[colIdx] || {};
  let op = cur.op || ops[0][0];
  let v = cur.v != null ? cur.v : '';
  let v2 = cur.v2 != null ? cur.v2 : '';

  const pop = document.createElement('div');
  pop.className = 'filt-pop';

  function readInputs() {
    const vi = pop.querySelector('.filt-v'); if (vi) v = vi.value;
    const v2i = pop.querySelector('.filt-v2'); if (v2i) v2 = v2i.value;
  }
  function apply() {
    readInputs();
    R.filters[colIdx] = { op, v, v2: op === 'between' ? v2 : '' };
    closeFilterPopover();
    renderActiveView();
  }
  function draw() {
    pop.innerHTML = `
      <div class="filt-pop-head"><span class="filt-pop-col">${escapeHtml(R.columns[colIdx])}</span><span class="filt-pop-type">${escapeHtml(R.columnTypes[colIdx] || '')}</span></div>
      <div class="filt-ops">${ops.map(([o, sym]) => `<button class="filt-op${o === op ? ' is-on' : ''}" data-op="${o}">${escapeHtml(sym)}</button>`).join('')}</div>
      <div class="filt-inputs">
        <input class="filt-input filt-v" type="${isNum ? 'number' : 'text'}" placeholder="${op === 'between' ? 'min' : 'value'}" value="${escapeAttr(v)}" />
        ${op === 'between' ? `<span class="filt-and">and</span><input class="filt-input filt-v2" type="number" placeholder="max" value="${escapeAttr(v2)}" />` : ''}
      </div>
      <div class="filt-pop-actions"><button class="filt-clear" data-clear>Clear</button><button class="btn run sm" data-apply>Apply</button></div>`;
    pop.querySelectorAll('.filt-op').forEach((b) => b.addEventListener('click', () => { readInputs(); op = b.dataset.op; draw(); }));
    pop.querySelector('[data-apply]').addEventListener('click', apply);
    pop.querySelector('[data-clear]').addEventListener('click', () => removeFilter(colIdx));
    const fi = pop.querySelector('.filt-v'); if (fi) fi.focus();
    if (pop.isConnected) place();
  }
  // 7px below the column header whenever it fits inside the window. Only when it would run past
  // the bottom edge (a phone held sideways, or the keyboard open) does it move up to a 10px
  // margin, scrolling once it is taller than the window. Runs again on resize, so a phone
  // rotated while it is open keeps it inside on both axes.
  const pw = 268;
  function place() {
    const margin = 10;
    const vw = Math.min(window.innerWidth, window.visualViewport ? window.visualViewport.width : Infinity);
    const vh = Math.min(window.innerHeight, window.visualViewport ? window.visualViewport.height : Infinity);
    pop.style.left = Math.max(margin, Math.min(anchorRect.left, vw - pw - margin)) + 'px';
    pop.style.maxHeight = (vh - 2 * margin) + 'px';
    const h = pop.offsetHeight;
    const below = anchorRect.bottom + 7;
    const fits = below >= 0 && below + h <= vh;
    pop.style.top = (fits ? below : Math.max(margin, vh - margin - h)) + 'px';
  }
  draw();

  document.body.appendChild(pop);
  pop.style.width = pw + 'px';
  place();

  const onDocDown = (e) => {
    if (e.target.closest('.filt-pop') || e.target.closest('.th-btn') || e.target.closest('.rv-chip')) return;
    closeFilterPopover();
  };
  const onKey = (e) => { if (e.key === 'Escape') closeFilterPopover(); else if (e.key === 'Enter') apply(); };
  document.addEventListener('mousedown', onDocDown);
  document.addEventListener('keydown', onKey);
  // The visual viewport resizes on rotation and when the on-screen keyboard opens; some engines
  // report the new size there before (or instead of) firing window resize.
  window.addEventListener('resize', place);
  if (window.visualViewport) window.visualViewport.addEventListener('resize', place);
  pop._cleanup = () => {
    document.removeEventListener('mousedown', onDocDown); document.removeEventListener('keydown', onKey);
    window.removeEventListener('resize', place);
    if (window.visualViewport) window.visualViewport.removeEventListener('resize', place);
  };
}

// Changelog stream-control filter: op-type toggle pills + free-text highlight search.
// Deliberately different from the table's per-column filter — it filters the raw +I/-U/+U/-D
// event stream by operation type and by a value/column substring match.
const CL_PILL_ORDER = ['+I', '-U', '+U', '-D'];
const fmtCount = (n) => (n || 0).toLocaleString('en-US');

function clSearching() { return R.clSearch.trim().length > 0; }

// Per-op counts (over the full log), which pills to show, and the filtered rows.
function clComputed() {
  const counts = {};
  R.log.forEach((e) => { counts[e.op] = (counts[e.op] || 0) + 1; });
  // Always show the core three ops; add -D only when delete events actually occur.
  const ops = CL_PILL_ORDER.filter((op) => op !== '-D' || counts[op]);
  const ql = R.clSearch.trim().toLowerCase();
  const cols = R.columns;
  const rows = R.log
    .filter((e) => !R.clMuted[e.op])
    .filter((e) => !ql || e.values.some((v, j) =>
      String(v == null ? '' : v).toLowerCase().includes(ql) ||
      String(cols[j] || '').toLowerCase().includes(ql)));
  return { counts, ops, rows, total: R.log.length, ql };
}

function clCountText(c) {
  return (c.ql || c.rows.length !== c.total)
    ? `${fmtCount(c.rows.length)} / ${fmtCount(c.total)}`
    : `${fmtCount(c.total)} events`;
}

// Escape a string, wrapping the first case-insensitive match of `ql` in a highlight mark.
function highlightTextHtml(s, ql) {
  s = String(s);
  if (!ql) return escapeHtml(s);
  const idx = s.toLowerCase().indexOf(ql);
  if (idx === -1) return escapeHtml(s);
  return escapeHtml(s.slice(0, idx)) +
    '<mark class="rv-mark">' + escapeHtml(s.slice(idx, idx + ql.length)) + '</mark>' +
    escapeHtml(s.slice(idx + ql.length));
}

// Display a cell value, escaping it and highlighting any search match.
function highlightCellHtml(v, ql) {
  if (v === null || v === undefined) return '<span class="rv-null">NULL</span>';
  const s = (typeof v === 'number')
    ? (Number.isInteger(v) ? v.toLocaleString('en-US')
      : v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }))
    : String(v);
  return highlightTextHtml(s, ql);
}

function renderClToggles(c) {
  return c.ops.map((op) => {
    const meta = OP_META[op] || { cls: '', label: op };
    const on = !R.clMuted[op];
    return `<button class="rv-op-toggle ${meta.cls} ${on ? 'is-on' : 'is-off'}" data-clop="${escapeAttr(op)}" title="${on ? 'Hide' : 'Show'} ${escapeAttr(meta.label)} rows">`
      + `<span class="rv-op-toggle-mark">${escapeHtml(op)}</span>`
      + `<span class="rv-op-toggle-label">${escapeHtml(meta.label)}</span>`
      + `<span class="rv-op-toggle-n">${fmtCount(c.counts[op])}</span></button>`;
  }).join('');
}

function renderClBar(c) {
  const clearX = R.clSearch
    ? `<button class="rv-log-search-x" data-clclear title="Clear search">${iconSvg('x', 12)}</button>` : '';
  return `<div class="rv-log-bar">`
    + `<div class="rv-op-toggles">${renderClToggles(c)}</div>`
    + `<div class="rv-log-search">${iconSvg('search', 14)}`
    + `<input id="cl-search" class="rv-log-search-input" type="text" placeholder="Search values…" value="${escapeAttr(R.clSearch)}" autocomplete="off" spellcheck="false" aria-label="Search changelog">`
    + `${clearX}</div>`
    + `<span class="rv-log-count" id="cl-count">${clCountText(c)}</span></div>`;
}

function renderClRows(c) {
  if (!R.log.length) return emptyState('pulse', 'Changelog idle', 'Streaming queries emit +I / -U / +U / -D row operations here.');
  if (!c.rows.length) {
    const q = R.clSearch.trim();
    return `<div class="rv-log-empty">No events match${q ? ` “<b>${escapeHtml(q)}</b>”` : ' the active filters'}.</div>`;
  }
  const cols = R.columns;
  return `<div class="rv-log" id="cl-log">${c.rows.map((e) => {
    const meta = OP_META[e.op] || { cls: '', label: e.op };
    const vals = e.values.map((v, j) => `<span class="rv-log-cell"><i>${highlightTextHtml(cols[j] || ('c' + j), c.ql)}</i>${highlightCellHtml(v, c.ql)}</span>`).join('');
    return `<div class="rv-log-row ${meta.cls}"><span class="rv-op">${escapeHtml(e.op)}</span><span class="rv-op-label">${meta.label}</span><span class="rv-log-vals">${vals}</span></div>`;
  }).join('')}</div>`;
}

function renderChangelog() {
  const c = clComputed();
  return `<div class="rv-log-wrap">${renderClBar(c)}${renderClRows(c)}</div>`;
}

// Patch only the rows + counts, leaving the control bar (and the focused search input) intact.
function refreshChangelogRows() {
  const wrap = document.querySelector('.rv-log-wrap');
  if (!wrap) { renderActiveView(); return; }
  const c = clComputed();
  // Rebuild the toggle pills (not just their counts) so a pill for a newly-seen op type
  // — e.g. -D once delete events start arriving mid-stream — appears. The pills hold no
  // focus, so rebuilding them is safe; is-on/off state is derived from R.clMuted.
  const togglesEl = wrap.querySelector('.rv-op-toggles');
  if (togglesEl) togglesEl.innerHTML = renderClToggles(c);
  const cnt = wrap.querySelector('#cl-count');
  if (cnt) cnt.textContent = clCountText(c);
  const old = wrap.querySelector('.rv-log, .rv-log-empty, .rv-empty');
  if (old) old.outerHTML = renderClRows(c); else wrap.insertAdjacentHTML('beforeend', renderClRows(c));
  fitResultsBar();
  const body = document.getElementById('results-container');
  if (body && !clSearching()) body.scrollTop = body.scrollHeight;
}

function renderThroughput() {
  const W = 760, H = 200, pad = 8;
  const s = R.samples;
  const max = Math.max(10, ...s) * 1.15;
  const stepX = (W - pad * 2) / Math.max(40, s.length - 1);
  const pts = s.map((v, i) => [pad + i * stepX, H - pad - (v / max) * (H - pad * 2)]);
  const cur = s.length ? s[s.length - 1] : 0;
  const peak = s.length ? Math.max(...s) : 0;
  const total = R.log.length;
  let path = '', area = '';
  if (pts.length) {
    path = 'M' + pts.map((p) => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' L');
    area = path + ` L${pts[pts.length - 1][0].toFixed(1)},${H - pad} L${pts[0][0].toFixed(1)},${H - pad} Z`;
  }
  const fmt = (n) => Math.round(n).toLocaleString('en-US');
  const liveDot = R.running ? '<i class="rv-live-dot"></i>' : '';
  return `<div class="rv-chart">
    <div class="rv-stats">
      <div class="rv-stat is-accent"><span class="rv-stat-val">${fmt(cur)}${liveDot}</span><span class="rv-stat-label">rows / sec</span></div>
      <div class="rv-stat"><span class="rv-stat-val">${fmt(peak)}</span><span class="rv-stat-label">peak</span></div>
      <div class="rv-stat"><span class="rv-stat-val">${fmt(total)}</span><span class="rv-stat-label">changelog events</span></div>
    </div>
    <div class="rv-chart-canvas"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" class="rv-svg">
      <defs><linearGradient id="tpFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" style="stop-color:var(--accent);stop-opacity:0.38"/><stop offset="100%" style="stop-color:var(--accent);stop-opacity:0"/></linearGradient></defs>
      ${[0.25, 0.5, 0.75].map((g) => `<line x1="0" x2="${W}" y1="${H * g}" y2="${H * g}" class="rv-grid"/>`).join('')}
      ${area ? `<path d="${area}" fill="url(#tpFill)"/>` : ''}
      ${path ? `<path d="${path}" class="rv-line" fill="none"/>` : ''}
      ${pts.length ? `<circle cx="${pts[pts.length - 1][0]}" cy="${pts[pts.length - 1][1]}" r="3.5" class="rv-head"/>` : ''}
    </svg></div>
  </div>`;
}

function renderJobGraph() {
  const P = R.plan;
  if (!P) {
    const hasQuery = queryEditor && queryEditor.getValue().trim();
    return emptyState('flow', 'No job graph yet', hasQuery ? 'Run the query, or open this tab once the session is ready.' : 'Write a query to see the plan Flink builds for it.');
  }
  if (P.status === 'loading') return emptyState('flow', 'Planning…', 'Asking Flink for the optimized plan.');
  if (P.status === 'error') {
    if (isTableNotFound(P.info)) return missingTableState(P.info, P.error);
    const ddl = P.code === 'NOT_EXPLAINABLE';
    return emptyState('info', ddl ? 'No job graph for this statement' : 'Flink could not plan this query', P.error, !ddl);
  }
  const running = R.running && P.key === R.ranKey;
  const graph = JobGraph.render(P.data, {
    running,
    sinkRows: P.key === R.ranKey && (R.running || R.rowsReceived) ? R.rowsReceived : null,
    icon: iconSvg,
    rawOpen: R.planRawOpen
  });
  const status = running ? 'RUNNING' : (P.key === R.ranKey && R.columns.length ? 'FINISHED' : 'PLANNED');
  return `<div class="rv-jobgraph">${graph}
    <div class="jg-legend"><span class="jg-status${running ? ' is-run' : ''}"><i></i> ${status}</span><span class="jg-par">${P.data.mode.toLowerCase()} · parallelism 1</span></div></div>`;
}

/* ---- watermark timeline ---- */
function resetTimeline() {
  Object.assign(TL, { key: null, status: 'idle', meta: null, ticks: [], truncated: false, error: null, code: null, info: null, view: null });
}
function stopTimeline() {
  if (TL.controller) TL.controller.abort();
  TL.controller = null;
  // Stopped before the meta frame: nothing to show, so back to idle (offers Record again).
  if (TL.status === 'recording') TL.status = TL.meta ? 'done' : 'idle';
}

// Streams the probe's NDJSON: meta, then one tick per record, then end.
async function startTimeline(query) {
  if (!sessionId || !query) return;
  stopTimeline();
  resetTimeline();
  const controller = new AbortController();
  Object.assign(TL, { key: planKey('STREAMING', query), status: 'recording', controller });
  if (activeTab === 'timeline') renderActiveView();
  const fail = (error, code, info = null) => { if (TL.controller === controller) Object.assign(TL, { status: 'error', error, code, info, controller: null }); };
  try {
    const res = await fetch(sessionApi(`/api/sessions/${sessionId}/timeline/stream`), {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sql: query, mode: 'STREAMING' }), signal: controller.signal
    });
    if (!res.ok) { const err = await res.json().catch(() => ({})); fail(err.error || `Timeline failed (HTTP ${res.status})`, err.code, err); return; }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let nl;
      while ((nl = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (!line || TL.controller !== controller) continue;
        const ev = JSON.parse(line);
        if (ev.type === 'meta') TL.meta = ev.meta;
        else if (ev.type === 'tick' && TL.ticks.length < MAX_TICKS) TL.ticks.push({ t: ev.t, wm: ev.wm == null ? null : ev.wm });
        else if (ev.type === 'end') TL.truncated = !!ev.truncated;
        else if (ev.type === 'error') { fail(ev.error); break; }
      }
      if (activeTab === 'timeline') scheduleRender();
    }
    if (TL.controller === controller) { TL.status = 'done'; TL.controller = null; }
  } catch (err) {
    if (err.name !== 'AbortError') fail(err.message);
  } finally {
    // Every exit (end, error frame, HTTP error, abort) redraws the final state.
    if (activeTab === 'timeline') renderActiveView();
  }
}

function renderTimeline(body) {
  if (getMode() !== 'STREAMING' && TL.status === 'idle') {
    return emptyState('clock', 'Watermarks live in streaming mode', 'Switch to Streaming to record an event-time timeline.');
  }
  if (TL.status === 'error') {
    if (isTableNotFound(TL.info)) return missingTableState(TL.info, TL.error, timelineButton());
    const known = TL.code === 'NO_EVENT_TIME' || TL.code === 'NOT_STREAMING' || TL.code === 'NOT_EXPLAINABLE';
    return emptyState('clock', known ? 'No event-time timeline for this query' : 'Could not record the timeline', TL.error, !known, timelineButton());
  }
  if (TL.status === 'idle' || !TL.meta) {
    if (TL.status === 'recording') return emptyState('clock', 'Recording…', 'Planning the query and starting the probe.');
    return emptyState('clock', 'No timeline yet', 'Run the query with this tab open, or record a sample of its source now.', false, timelineButton());
  }
  timelineDrawn = `${body.clientWidth}x${body.clientHeight}`;
  const width = Math.max(Math.floor(body.clientWidth) - 36, 200);
  const height = Math.max(Math.min(Math.round(body.clientHeight * 0.55), 360), 200);
  return WatermarkTimeline.render(TL.meta, TL.ticks, { width, height, recording: TL.status === 'recording', truncated: TL.truncated, view: TL.view })
    + (TL.status === 'recording' ? '' : timelineButton('Record again'));
}

function timelineButton(label = 'Record timeline') {
  return `<div class="wt-actions"><button class="btn outline wt-record" id="timeline-record-btn">${iconSvg('clock', 14)} ${label}</button></div>`;
}

// Zoom: the buttons, a drag across the chart (mouse, pen or a horizontal finger drag), and a
// trackpad pinch (a ctrl+wheel event). The view is a record range; see WatermarkTimeline.zoom.
function setTimelineView(view) {
  const same = (a, b) => (a == null && b == null) || (a && b && a.from === b.from && a.to === b.to);
  if (same(view, TL.view)) return; // e.g. a pinch at full zoom-out: nothing to redraw
  TL.view = view;
  if (activeTab === 'timeline') renderActiveView();
}
/** The chart's geometry, read once: survives the chart being redrawn mid-gesture. */
function svgGeometry(svg) {
  const box = svg.getBoundingClientRect();
  return { left: box.left, from: Number(svg.dataset.from), to: Number(svg.dataset.to), pl: Number(svg.dataset.pl), w: Number(svg.dataset.w) };
}
function indexAt(geo, clientX) {
  const share = Math.max(0, Math.min(1, (clientX - geo.left - geo.pl) / geo.w));
  return geo.from + share * (geo.to - geo.from);
}
document.addEventListener('click', (e) => {
  const zoomBtn = e.target instanceof Element && e.target.closest('[data-wt-zoom]');
  if (zoomBtn && !zoomBtn.disabled) setTimelineView(WatermarkTimeline.zoom(TL.view, TL.ticks.length, zoomBtn.dataset.wtZoom));
});
// One drag at a time: the first pointer down on the chart owns the gesture until it lifts; other
// pointers (a second finger) are ignored. Redraws wait for the gesture to end (renderTimeline).
let timelineDrag = null;
document.addEventListener('pointerdown', (e) => {
  if (timelineDrag) return;
  const svg = e.target instanceof Element && e.target.closest('.wt-svg');
  if (!svg || e.button !== 0) return;
  const chart = svg.closest('.wt-chart');
  timelineDrag = { geo: svgGeometry(svg), chartLeft: chart.getBoundingClientRect().left, x0: e.clientX,
    brush: chart.querySelector('.wt-brush'), id: e.pointerId };
});
document.addEventListener('pointermove', (e) => {
  const d = timelineDrag;
  if (!d || e.pointerId !== d.id) return;
  const left = Math.min(d.x0, e.clientX) - d.chartLeft, width = Math.abs(e.clientX - d.x0);
  if (width < 6) return;
  Object.assign(d.brush.style, { left: `${left}px`, width: `${width}px` });
  d.brush.hidden = false;
});
function endTimelineDrag(e, cancelled) {
  const d = timelineDrag;
  if (!d || e.pointerId !== d.id) return;
  timelineDrag = null;
  d.brush.hidden = true;
  if (!cancelled && Math.abs(e.clientX - d.x0) >= 8) { // shorter is a tap, not a drag
    const a = indexAt(d.geo, d.x0), b = indexAt(d.geo, e.clientX);
    const next = WatermarkTimeline.clampView({ from: Math.min(a, b), to: Math.max(a, b) }, TL.ticks.length);
    TL.view = next.zoomed ? { from: next.from, to: next.to } : null;
  }
  // Always redraw: the new view, and any rows that arrived while the gesture held redraws back.
  if (activeTab === 'timeline') {
    renderActiveView();
  }
}
document.addEventListener('pointerup', (e) => endTimelineDrag(e, false));
document.addEventListener('pointercancel', (e) => endTimelineDrag(e, true));
document.addEventListener('wheel', (e) => {
  const svg = e.ctrlKey && e.target instanceof Element && e.target.closest('.wt-svg');
  if (!svg) return; // a plain wheel scrolls the page as usual
  e.preventDefault();
  setTimelineView(WatermarkTimeline.zoom(TL.view, TL.ticks.length, e.deltaY < 0 ? 'in' : 'out', indexAt(svgGeometry(svg), e.clientX)));
}, { passive: false });

document.addEventListener('click', (e) => {
  const btn = e.target instanceof Element && e.target.closest('#timeline-record-btn');
  if (!btn) return;
  if (getMode() !== 'STREAMING') setMode('STREAMING');
  startTimeline(queryEditor.getValue().trim());
});
// The chart is drawn at the results box's pixel size: redraw when the box changes size
// (window resize, maximize, rotation), keyed on the width/height actually drawn.
let timelineDrawn = '';
document.addEventListener('DOMContentLoaded', () => {
  const box = document.getElementById('results-container');
  if (!box || typeof ResizeObserver === 'undefined') return;
  new ResizeObserver(() => {
    const size = `${box.clientWidth}x${box.clientHeight}`;
    if (activeTab === 'timeline' && TL.meta && size !== timelineDrawn) scheduleRender();
  }).observe(box);
});

function updateSinkCount() {
  // Only the plan of the query whose rows are arriving carries its count.
  if (!R.plan || R.plan.key !== R.ranKey) return;
  const el = document.querySelector('#results-container .pg-sink-count');
  if (el) el.textContent = `${R.rowsReceived.toLocaleString('en-US')} rows received`;
}

// <details> toggle events don't bubble; listen in the capture phase.
document.addEventListener('toggle', (e) => {
  if (e.target instanceof Element && e.target.matches('.pg-raw')) R.planRawOpen = e.target.open;
}, true);

/* ============================== Schema browser (sidebar) ============================== */
let schemaTables = [];        // last-known tables (so confirm toggles don't re-fetch)
let confirmingDrop = null;    // table name whose drop confirm is open

async function refreshSchemaBrowser() {
  if (!sessionId) return;
  try {
    const res = await fetch(sessionApi(`/api/sessions/${sessionId}/tables`));
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    schemaTables = data.tables || [];
    updateEditorTables();
    confirmingDrop = null;
    renderSchemaBrowser();
  } catch (e) {
    // The browser keeps the last list it showed; the status bar belongs to the statement that ran.
    console.warn('Schema browser refresh failed:', e);
  }
}

function renderSchemaBrowser() {
  const list = document.getElementById('schema-browser-list');
  const empty = document.getElementById('schema-browser-empty');
  if (!list || !empty) return;
  list.innerHTML = '';
  if (!schemaTables.length) { empty.style.display = ''; list.style.display = 'none'; return; }
  empty.style.display = 'none'; list.style.display = '';
  schemaTables.forEach((table, i) => {
    const confirming = confirmingDrop === table.name;
    const card = document.createElement('div');
    card.className = 'tbl-card' + (confirming ? ' is-confirming' : '');
    card.dataset.table = table.name;
    card.style.animationDelay = (i * 80) + 'ms';
    const head = `<div class="tbl-card-head">`
      + `<span class="tbl-name">${iconSvg('table', 13)} ${escapeHtml(table.name)}</span>`
      + `<span class="tbl-kind">table</span>`
      + `<button class="tbl-drop" data-drop="${escapeAttr(table.name)}" aria-label="Drop table ${escapeAttr(table.name)}" title="Drop ${escapeAttr(table.name)}">${iconSvg('trash', 13)}</button>`
      + `</div>`;
    let body;
    if (confirming) {
      body = `<div class="tbl-confirm">`
        + `<div class="tbl-confirm-ic">${iconSvg('trash', 16)}</div>`
        + `<p class="tbl-confirm-q">Drop this table?</p>`
        + `<code class="tbl-confirm-sql"><span class="tk-kw">DROP TEMPORARY TABLE IF EXISTS</span> \`${escapeHtml(table.name)}\`<span class="tk-pun">;</span></code>`
        + `<span class="tbl-confirm-note">This removes it from the session catalog.</span>`
        + `<div class="tbl-confirm-actions">`
        + `<button class="btn ghost sm" data-drop-cancel>Cancel</button>`
        + `<button class="btn danger sm" data-drop-commit="${escapeAttr(table.name)}">${iconSvg('trash', 13)} Drop</button>`
        + `</div></div>`;
    } else {
      const cols = (table.columns || []).map((c) =>
        `<div class="tbl-col"><span class="tbl-col-name">${escapeHtml(c.name)}</span><span class="tbl-col-type">${escapeHtml(shortType(c.type))}</span></div>`).join('');
      body = `<div class="tbl-cols">${cols}</div>`;
    }
    card.innerHTML = head + body;
    list.appendChild(card);
  });
}

// Drop a table: animate the card out, run DROP TEMPORARY TABLE on the backend (which syncs
// to both the batch and streaming envs), then refresh the catalog.
async function dropTable(name) {
  confirmingDrop = null;
  // Find the card by scanning datasets — avoids building an attribute selector from an
  // arbitrary table name (which could contain selector-breaking characters like " or ]).
  const card = [...document.querySelectorAll('.tbl-card')].find((c) => c.dataset.table === name);
  if (card) card.classList.add('is-dropping');
  await new Promise((r) => setTimeout(r, 320));
  try {
    const res = await fetch(sessionApi(`/api/sessions/${sessionId}/execute`), {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sql: 'DROP TEMPORARY TABLE IF EXISTS `' + name + '`', mode: getMode() })
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      setStatus('Drop failed: ' + (err.error || res.status), 'error');
    } else {
      setStatus(`Dropped ${name}`, 'ready');
    }
  } catch (e) {
    setStatus('Drop failed: ' + e.message, 'error');
  }
  await refreshSchemaBrowser();
}
function shortType(t) { return String(t || '').replace(/\s+NOT NULL/i, '').replace(/\(.*\)/, '').trim(); }

/* ============================== Share / fiddle ============================== */
// How long Share waits for the backend before falling back to a self-contained link.
const SHARE_SAVE_TIMEOUT_MS = 5000;

// Absolute URL for a site-relative path, honouring <base href> (the app may live under a subpath).
function siteUrl(path) { return new URL(path, document.baseURI).href; }

async function copyLink(url, copiedMessage, what = 'link') {
  try { await navigator.clipboard.writeText(url); setStatus(copiedMessage, 'ready'); }
  catch (e) { window.prompt(`Copy this ${what}:`, url); setStatus(`Fiddle ${what} ready`, 'ready'); }
}

function currentFiddle() { return { schema: schemaEditor.getValue(), query: queryEditor.getValue(), mode: getMode() }; }

// Embed code: an <iframe> for embed.html with the fiddle in the fragment. It never needs the
// backend, so it works while the server sleeps, and the fragment never reaches a server.
async function copyEmbedCode() {
  if (!schemaEditor || !queryEditor) return;
  try {
    const fragment = await FiddleLink.encode(currentFiddle());
    await copyLink(EmbedParams.iframeSnippet(EmbedParams.embedUrl(document.baseURI, fragment)), 'Embed code copied to clipboard', 'embed code');
  } catch (err) {
    setStatus('Embed code failed: ' + err.message, 'error');
  }
}

/* ---- Share menu: copy link, copy embed code ---- */
let shareMenu = null;
function closeShareMenu({ restoreFocus = false } = {}) {
  if (!shareMenu) return;
  shareMenu.remove();
  shareMenu = null;
  const btn = document.getElementById('share-btn');
  btn.setAttribute('aria-expanded', 'false');
  if (restoreFocus) btn.focus();
}
function toggleShareMenu() {
  if (shareMenu) { closeShareMenu({ restoreFocus: true }); return; }
  const btn = document.getElementById('share-btn');
  const menu = document.createElement('div');
  menu.className = 'share-menu';
  menu.id = 'share-menu';
  menu.setAttribute('role', 'menu');
  menu.setAttribute('aria-label', 'Share');
  menu.innerHTML = `<button type="button" role="menuitem" id="share-copy-link">${iconSvg('share', 14)} Copy link</button>`
    + `<button type="button" role="menuitem" id="share-copy-embed">${iconSvg('code', 14)} Copy embed code</button>`;
  document.body.appendChild(menu);
  const r = btn.getBoundingClientRect();
  menu.style.top = `${r.bottom + 6}px`;
  menu.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - menu.offsetWidth - 8))}px`;
  btn.setAttribute('aria-expanded', 'true');
  shareMenu = menu;
  menu.querySelector('button').focus();
  menu.addEventListener('click', (e) => {
    const item = e.target.closest('button');
    if (!item) return;
    closeShareMenu({ restoreFocus: true });
    if (item.id === 'share-copy-embed') copyEmbedCode(); else shareFiddle();
  });
  menu.addEventListener('keydown', (e) => {
    const items = [...menu.querySelectorAll('button')];
    const at = items.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') { items[(at + 1) % items.length].focus(); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { items[(at - 1 + items.length) % items.length].focus(); e.preventDefault(); }
    else if (e.key === 'Tab') closeShareMenu({ restoreFocus: true }); // Tab then moves on from the Share button
  });
}
document.addEventListener('click', (e) => {
  if (shareMenu && !e.target.closest('#share-menu, #share-btn')) closeShareMenu();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && shareMenu) closeShareMenu({ restoreFocus: true });
});

async function shareFiddle() {
  if (!schemaEditor || !queryEditor) return;
  const fiddle = currentFiddle();
  try {
    const res = await fetch(api('/api/fiddles'), {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(fiddle), signal: AbortSignal.timeout(SHARE_SAVE_TIMEOUT_MS)
    });
    if (!res.ok) throw new Error('Failed to save fiddle (HTTP ' + res.status + ')');
    const data = await res.json();
    await copyLink(siteUrl(`f/${data.shortCode}`), 'Link copied to clipboard');
  } catch (err) {
    // Backend asleep, down or slow: share the fiddle inside the link itself instead.
    try {
      const fragment = await FiddleLink.encode(fiddle);
      await copyLink(siteUrl(`#${fragment}`), 'Self-contained link copied (server unavailable)');
    } catch (encodeErr) {
      setStatus('Share failed: ' + err.message + '; ' + encodeErr.message, 'error');
    }
  }
}

function applyFiddle(fiddle, message) {
  if (schemaEditor) schemaEditor.setValue(fiddle.schema);
  if (queryEditor) queryEditor.setValue(fiddle.query);
  setMode(fiddle.mode);
  setStatus(message, 'ready');
  // An embed builds its schema itself, on Run (embedPrepare): a second build here would fail on CREATE.
  if (EMBED) onEmbedFiddleReplaced();
  else setTimeout(() => { if (sessionId) buildSchema(); }, 500);
}

// Bumped on every load request; a load whose decode or fetch finishes after a newer
// request has started is discarded, so a slow earlier link can't overwrite a later one.
let fiddleLoadGeneration = 0;

async function loadFiddleFromUrl() {
  const generation = ++fiddleLoadGeneration;
  if (EMBED && autorunWatcher) { autorunWatcher.disconnect(); autorunWatcher = null; } // a new link: the old autorun is void
  const isCurrent = () => generation === fiddleLoadGeneration;
  if (FiddleLink.isFiddleFragment(window.location.hash)) {
    const fiddle = await FiddleLink.decode(window.location.hash);
    if (!isCurrent()) return 'stale';
    if (!fiddle) { setStatus('This fiddle link is damaged or from a newer version', 'error'); return 'failed'; }
    applyFiddle(fiddle, 'Fiddle loaded from link');
    return 'applied';
  }
  // An embed never asks the backend for a fiddle: it would wake the server just to load the page.
  const match = EMBED ? null : window.location.pathname.match(/\/f\/([a-f0-9]+)$/);
  if (!match) return 'none';
  try {
    const res = await fetch(api(`/api/fiddles/${match[1]}`));
    if (!isCurrent()) return 'stale';
    if (!res.ok) { setStatus('Fiddle not found', 'error'); return 'failed'; }
    const fiddle = await res.json();
    if (!isCurrent()) return 'stale';
    applyFiddle(fiddle, 'Fiddle loaded');
    return 'applied';
  } catch (err) { if (isCurrent()) setStatus('Failed to load fiddle', 'error'); return 'failed'; }
}

/* ============================== Build info ============================== */
async function loadBuildInfo() {
  const el = document.getElementById('status-build');
  if (!el) return;
  try {
    const res = await fetch(api('/api/build-info'));
    if (!res.ok) return;
    const info = await res.json();
    el.textContent = `build ${info.commit}`;
    const parts = [];
    if (info.branch && info.branch !== 'unknown') parts.push(info.branch);
    if (info.commitFull && info.commitFull !== info.commit) parts.push(info.commitFull);
    if (info.time && info.time !== 'unknown') parts.push(info.time);
    el.title = parts.length ? parts.join(' · ') : 'Deployed build';
  } catch (e) { /* ignore */ }
}

/* ============================== Examples ============================== */
function populateExamples() {
  const select = document.getElementById('example-select');
  if (!select || typeof EXAMPLES === 'undefined') return;
  EXAMPLES.forEach((ex, i) => {
    const o = document.createElement('option');
    o.value = i; o.textContent = ex.title; select.appendChild(o);
  });
  const custom = document.createElement('option');
  custom.value = 'custom'; custom.textContent = 'Custom'; select.appendChild(custom);
  select.addEventListener('change', () => {
    if (select.value === 'custom') return;
    const ex = EXAMPLES[parseInt(select.value, 10)];
    if (schemaEditor) schemaEditor.setValue(ex.schema);
    if (queryEditor) queryEditor.setValue(ex.query);
    setMode(ex.mode);
    // The preset's tables don't exist until its schema is built; drop the old plan until then.
    R.plan = null;
    stopTimeline(); resetTimeline();
    if (activeTab === 'graph') renderActiveView();
  });
}

/* ============================== Maximize ============================== */
function syncMaximizeIcons() {
  document.querySelectorAll('.panel-maximize-btn').forEach((btn) => {
    const panel = btn.closest('.pane, .results');
    const maxed = !!(panel && panel.classList.contains('panel-maximized'));
    btn.innerHTML = iconSvg(maxed ? 'minimize' : 'expand', 13);
    btn.title = maxed ? 'Restore panel (Esc)' : 'Maximize panel';
  });
}
function togglePanelMaximize(panel) {
  const willMax = !panel.classList.contains('panel-maximized');
  document.querySelectorAll('.panel-maximized').forEach((p) => p.classList.remove('panel-maximized'));
  const backdrop = document.getElementById('maxed-backdrop');
  if (backdrop) backdrop.hidden = !willMax;
  if (willMax) panel.classList.add('panel-maximized');
  syncMaximizeIcons();
  requestAnimationFrame(() => { if (schemaEditor) schemaEditor.layout(); if (queryEditor) queryEditor.layout(); });
}
function initMaximize() {
  document.querySelectorAll('.panel-maximize-btn').forEach((btn) => {
    btn.addEventListener('click', () => { const p = btn.closest('.pane, .results'); if (p) togglePanelMaximize(p); });
  });
  on('maxed-backdrop', 'click', () => {
    const m = document.querySelector('.panel-maximized'); if (m) togglePanelMaximize(m);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { const m = document.querySelector('.panel-maximized'); if (m) togglePanelMaximize(m); }
  });
  syncMaximizeIcons();
}

/* ============================== Tweaks panel ============================== */
function buildTweaksPanel() {
  let panel = document.getElementById('tweaks-panel');
  const open = panel ? !panel.hidden : false;
  if (!panel) {
    panel = document.createElement('div');
    panel.id = 'tweaks-panel';
    panel.className = 'tweaks';
    panel.hidden = true;
    document.body.appendChild(panel);
  }
  panel.innerHTML = `
    <div class="tweaks-hd"><b>Tweaks</b><button class="icon-btn ghost" id="tweaks-close" title="Close">${iconSvg('x', 15)}</button></div>
    <div class="tweaks-body">
      <div class="twk-sect">Direction</div>
      <div class="twk-row"><span class="twk-lbl">Theme</span>
        <div class="twk-seg" data-twk="theme">
          ${['nebula', 'carbon', 'cobalt'].map((v) => `<button data-val="${v}" class="${tweaks.theme === v ? 'is-on' : ''}">${v}</button>`).join('')}
        </div>
      </div>
      <div class="twk-row"><span class="twk-lbl">Accent</span>
        <div class="twk-swatches">
          ${ACCENTS.map((c) => `<button class="twk-swatch ${tweaks.accent.toLowerCase() === c.toLowerCase() ? 'is-on' : ''}" data-accent="${c}" style="background:${c};color:${c}" title="${c}"></button>`).join('')}
        </div>
      </div>
      <div class="twk-row inline"><span class="twk-lbl">Glow / bloom</span>
        <button class="twk-toggle" data-twk-toggle="glow" data-on="${tweaks.glow ? '1' : '0'}"><i></i></button>
      </div>
      <div class="twk-sect">Layout</div>
      <div class="twk-row"><span class="twk-lbl">Density</span>
        <div class="twk-seg" data-twk="density">
          ${['compact', 'regular'].map((v) => `<button data-val="${v}" class="${tweaks.density === v ? 'is-on' : ''}">${v}</button>`).join('')}
        </div>
      </div>
      <div class="twk-row"><span class="twk-lbl">Code font</span>
        <select class="twk-select" id="twk-font">
          ${FONTS.map((f) => `<option value="${f.value}" ${tweaks.mono === f.value ? 'selected' : ''}>${f.label}</option>`).join('')}
        </select>
      </div>
    </div>`;
  panel.hidden = !open;
  panel.querySelector('#tweaks-close').addEventListener('click', () => { panel.hidden = true; });
  panel.querySelectorAll('.twk-seg[data-twk] button').forEach((b) => {
    b.addEventListener('click', () => setTweak(b.parentElement.dataset.twk, b.dataset.val));
  });
  panel.querySelectorAll('[data-accent]').forEach((b) => b.addEventListener('click', () => setTweak('accent', b.dataset.accent)));
  panel.querySelector('[data-twk-toggle="glow"]').addEventListener('click', () => setTweak('glow', !tweaks.glow));
  panel.querySelector('#twk-font').addEventListener('change', (e) => setTweak('mono', e.target.value));
}
function toggleTweaks() {
  buildTweaksPanel();
  const panel = document.getElementById('tweaks-panel');
  panel.hidden = !panel.hidden;
}

/* ============================== Tour ============================== */
const TOUR_STEPS = [
  { sel: '.sidebar', place: 'right', kicker: 'Catalog', title: 'Tables', body: 'Every table you register shows up here. Hit Build Schema and your DDL objects appear with their columns and connector type — your live view of the catalog.' },
  { sel: '#schema-panel', place: 'bottom', kicker: 'DDL', title: 'Schema editor', body: 'Define sources and sinks with CREATE TABLE. The datagen and faker connectors fabricate rows on the fly so you can experiment without wiring up Kafka.' },
  { sel: '#query-panel', place: 'bottom', kicker: 'DML', title: 'Query editor', body: 'Write the streaming SELECT you want to run. Aggregations, windows, joins, Top-N — Flink keeps the result continuously up to date as new rows arrive.' },
  { sel: '.toolbar', place: 'top', kicker: 'Controls', title: 'Run controls', body: 'Build Schema registers your DDL, then Run Query submits the job. Switch between Streaming and Batch execution, or load a ready-made query preset to explore.' },
  { sel: '.results', place: 'top', kicker: 'Output', title: 'Live results', body: 'Watch results come alive: the materialized Table, the raw +I / -U / +U Changelog, a Throughput chart, and the Job Graph showing how rows flow Source → Aggregate → Sink.' }
];
let tourIndex = 0;
function startTour() {
  const m = document.querySelector('.panel-maximized'); if (m) togglePanelMaximize(m);
  tourIndex = 0;
  renderTour();
  document.addEventListener('keydown', tourKeys);
  window.addEventListener('resize', renderTour);
}
function endTour() {
  const el = document.getElementById('tour-root'); if (el) el.remove();
  document.removeEventListener('keydown', tourKeys);
  window.removeEventListener('resize', renderTour);
}
function tourKeys(e) {
  if (e.key === 'Escape') endTour();
  else if (e.key === 'ArrowRight') { tourIndex = Math.min(tourIndex + 1, TOUR_STEPS.length - 1); renderTour(); }
  else if (e.key === 'ArrowLeft') { tourIndex = Math.max(tourIndex - 1, 0); renderTour(); }
}
function renderTour() {
  const step = TOUR_STEPS[tourIndex];
  const target = document.querySelector(step.sel);
  if (!target) return;
  const r = target.getBoundingClientRect();
  let root = document.getElementById('tour-root');
  if (!root) { root = document.createElement('div'); root.id = 'tour-root'; root.className = 'tour'; document.body.appendChild(root); }
  const sp = 8;
  const total = TOUR_STEPS.length;
  root.innerHTML = `
    <div class="tour-catch"></div>
    <div class="tour-spot" style="left:${r.left - sp}px;top:${r.top - sp}px;width:${r.width + sp * 2}px;height:${r.height + sp * 2}px"></div>
    <div class="tour-card" id="tour-card">
      <div class="tour-card-top"><span class="tour-kicker">${step.kicker}</span><span class="tour-count">${String(tourIndex + 1).padStart(2, '0')}<i>/</i>${String(total).padStart(2, '0')}</span></div>
      <h3 class="tour-title">${step.title}</h3>
      <p class="tour-body">${step.body}</p>
      <div class="tour-dots">${TOUR_STEPS.map((_, k) => `<button class="tour-dot ${k === tourIndex ? 'is-on' : ''}" data-k="${k}"></button>`).join('')}</div>
      <div class="tour-actions">
        <button class="tour-skip" id="tour-skip">Skip tour</button>
        <div class="tour-nav">
          ${tourIndex > 0 ? '<button class="btn outline sm" id="tour-back">Back</button>' : ''}
          <button class="btn run sm" id="tour-next">${tourIndex < total - 1 ? 'Next' : 'Finish'}</button>
        </div>
      </div>
    </div>`;
  root.querySelector('.tour-catch').addEventListener('click', endTour);
  root.querySelector('#tour-skip').addEventListener('click', endTour);
  root.querySelector('#tour-next').addEventListener('click', () => {
    if (tourIndex < total - 1) { tourIndex++; renderTour(); } else endTour();
  });
  const back = root.querySelector('#tour-back'); if (back) back.addEventListener('click', () => { tourIndex--; renderTour(); });
  root.querySelectorAll('.tour-dot').forEach((d) => d.addEventListener('click', () => { tourIndex = parseInt(d.dataset.k, 10); renderTour(); }));
  // position card
  const card = root.querySelector('#tour-card');
  const c = card.getBoundingClientRect();
  const pad = 18, vw = window.innerWidth, vh = window.innerHeight;
  let left, top;
  if (step.place === 'right') { left = r.left + r.width + pad; top = r.top; }
  else if (step.place === 'top') { left = r.left; top = r.top - c.height - pad; }
  else { left = r.left; top = r.top + r.height + pad; }
  left = Math.max(pad, Math.min(left, vw - c.width - pad));
  top = Math.max(pad, Math.min(top, vh - c.height - pad));
  card.style.left = left + 'px'; card.style.top = top + 'px';
}

/* ============================== Utils ============================== */
function escapeHtml(text) {
  return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
// For values placed inside double-quoted HTML attributes — also neutralize quotes.
function escapeAttr(text) {
  return escapeHtml(text).replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/* ============================== Init ============================== */
loadTweaks();
// ?theme= picks a theme for this embed only; it is not saved as the visitor's own choice.
if (EMBED) { const theme = EmbedParams.parse(window.location.search).theme; if (theme) tweaks.theme = theme; }
applyTweaks();

// Binds a handler to an element that the embed page leaves out.
function on(id, type, handler) { const el = document.getElementById(id); if (el) el.addEventListener(type, handler); }

document.addEventListener('DOMContentLoaded', () => {
  renderIcons();
  setRunningUI(false);
  applyTweaks();
  populateExamples();
  // The full app opens a session at once and warms the engine. An embed waits for the first Run,
  // so a page with five embeds opens no session, and none touches the backend, until someone runs one.
  // warmUp() runs two probe queries: after a seat that was scarce (a full or rate-limited wait) it is
  // skipped, so the fresh session does not hold the cluster busier while others wait.
  if (!EMBED) { ensureSession().then(() => { if (sessionId && !ADM.seatWasScarce) warmUp(); }); loadBuildInfo(); }
  initMaximize();
  renderActiveView();

  on('build-schema-btn', 'click', buildSchemaFromButton);
  on('run-query-btn', 'click', runQuery);
  on('share-btn', 'click', toggleShareMenu);
  on('tweaks-btn', 'click', toggleTweaks);
  on('tour-btn', 'click', startTour);
  if (EMBED) initEmbed();

  document.querySelectorAll('#mode-segmented button').forEach((b) => {
    b.addEventListener('click', () => {
      setMode(b.dataset.mode);
      if (getMode() !== 'STREAMING') stopTimeline();
      // The plan depends on the mode (batch and streaming planners differ): re-plan if shown.
      if (activeTab === 'graph') ensurePlan();
    });
  });
  document.querySelectorAll('#results-tabs .rtab').forEach((b) => {
    b.addEventListener('click', () => setActiveTab(b.dataset.tab));
  });

  // Delegated handling for column-filter affordances in the Table view (the
  // results body is re-rendered on every streamed row, so we bind once here).
  document.getElementById('results-container').addEventListener('click', (e) => {
    // Changelog: op-type toggle pills + clear-search button
    const clop = e.target.closest('.rv-op-toggle');
    if (clop) {
      const op = clop.dataset.clop;
      R.clMuted[op] = !R.clMuted[op];
      clop.classList.toggle('is-on'); clop.classList.toggle('is-off');
      refreshChangelogRows();
      return;
    }
    if (e.target.closest('[data-clclear]')) {
      R.clSearch = '';
      const inp = document.getElementById('cl-search');
      if (inp) { inp.value = ''; inp.focus(); }
      const x = e.target.closest('.rv-log-search-x');
      if (x) x.remove();
      refreshChangelogRows();
      return;
    }
    const chipX = e.target.closest('.rv-chip-x');
    if (chipX) { e.stopPropagation(); removeFilter(parseInt(chipX.dataset.chipx, 10)); return; }
    if (e.target.closest('[data-clearall]')) { clearAllFilters(); return; }
    const chip = e.target.closest('.rv-chip');
    if (chip) { toggleFilter(parseInt(chip.dataset.chip, 10), chip.getBoundingClientRect()); return; }
    const th = e.target.closest('.th-btn');
    if (th) { revealHeader(th.closest('th')); toggleFilter(parseInt(th.dataset.col, 10), th.closest('th').getBoundingClientRect()); return; }
  });
  document.getElementById('results-container').addEventListener('scroll', markScrolled, { passive: true });
  // Changelog free-text search — update rows in place so the input keeps focus while typing.
  document.getElementById('results-container').addEventListener('input', (e) => {
    const inp = e.target.closest('.rv-log-search-input');
    if (!inp) return;
    R.clSearch = inp.value;
    const search = inp.closest('.rv-log-search');
    const x = search.querySelector('.rv-log-search-x');
    if (R.clSearch && !x) search.insertAdjacentHTML('beforeend', `<button class="rv-log-search-x" data-clclear title="Clear search">${iconSvg('x', 12)}</button>`);
    else if (!R.clSearch && x) x.remove();
    refreshChangelogRows();
  });
  on('theme-toggle', 'click', () => {
    setTweak('theme', tweaks.theme === 'cobalt' ? 'nebula' : 'cobalt');
  });
  on('schema-browser-toggle', 'click', (e) => {
    if (isPhoneLayout()) { setTablesDrawer(false, { restoreFocus: true }); return; }
    const collapsed = document.getElementById('schema-browser').classList.toggle('collapsed');
    e.currentTarget.title = collapsed ? 'Expand tables' : 'Collapse';
  });

  // Phone layout: view switcher and the Tables drawer.
  document.querySelectorAll('.m-views [data-mview]').forEach((b) => {
    b.addEventListener('click', () => setPhoneView(b.dataset.mview));
    b.addEventListener('keydown', onPhoneTabKey);
  });
  if (!EMBED) syncPhoneSemantics();
  on('tables-drawer-btn', 'click', () => {
    setTablesDrawer(!document.querySelector('.app').classList.contains('drawer-open'));
  });
  // Tapping the backdrop closes the drawer like Esc does, focus back on the Tables button.
  on('drawer-backdrop', 'click', () => setTablesDrawer(false, { restoreFocus: true }));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && document.querySelector('.app').classList.contains('drawer-open')) setTablesDrawer(false, { restoreFocus: true });
  });
  // Marks the app while a code editor has focus: on a phone held sideways with the keyboard
  // open, css/style.css then hands the toolbar's and the status bar's room to the editor.
  const appEl = document.querySelector('.app');
  document.addEventListener('focusin', (e) => appEl.classList.toggle('editor-focused', !!e.target.closest('.cm-editor')));
  document.addEventListener('focusout', (e) => {
    if (!(e.relatedTarget && e.relatedTarget.closest('.cm-editor'))) appEl.classList.remove('editor-focused');
  });
  if (!EMBED && window.matchMedia) window.matchMedia(PHONE_QUERY).addEventListener('change', (e) => {
    if (!e.matches) setTablesDrawer(false);
    syncPhoneSemantics();
  });

  // Tables window: drop affordance + inline confirm + card collapse (delegated)
  on('schema-browser-list', 'click', (e) => {
    const drop = e.target.closest('.tbl-drop');
    if (drop) { e.stopPropagation(); confirmingDrop = drop.dataset.drop; renderSchemaBrowser(); return; }
    if (e.target.closest('[data-drop-cancel]')) { confirmingDrop = null; renderSchemaBrowser(); return; }
    const commit = e.target.closest('[data-drop-commit]');
    if (commit) { dropTable(commit.dataset.dropCommit); return; }
    const head = e.target.closest('.tbl-card-head');
    if (head) head.closest('.tbl-card').classList.toggle('collapsed');
  });
  // Back out of the drop confirm on click-away or Esc.
  document.addEventListener('click', (e) => {
    if (!confirmingDrop) return;
    if (e.target.closest('.tbl-card.is-confirming') || e.target.closest('.tbl-drop')) return;
    confirmingDrop = null; renderSchemaBrowser();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && confirmingDrop) { confirmingDrop = null; renderSchemaBrowser(); }
  });
});

/* ============================== Embed (embed.html) ============================== */
// The compact view: editor, Run, results. Wires the schema toggle, the "Open in playground" link,
// and the ?autorun=1 / ?tab= params. See docs/adr/0008-embed-mode.md.
function initEmbed() {
  const params = EmbedParams.parse(window.location.search);
  if (params.tab) setActiveTab(params.tab);

  const toggle = document.getElementById('embed-schema-toggle');
  const panel = document.getElementById('schema-panel');
  toggle.addEventListener('click', () => {
    const open = panel.hidden;
    panel.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    toggle.classList.toggle('is-on', open);
    if (open && schemaEditor) schemaEditor.layout();
  });

  // The link carries the fragment of what is on screen, so edits to the query come along.
  const link = document.getElementById('embed-open');
  let linkTimer = null;
  let linkSeq = 0;
  const syncLink = async () => {
    const seq = ++linkSeq;
    try {
      const fragment = await FiddleLink.encode(currentFiddle());
      if (seq !== linkSeq) return; // a newer edit or link is already encoding
      link.href = EmbedParams.playgroundUrl(document.baseURI, fragment);
    } catch (e) { /* too large to encode: keep the last link */ }
  };
  link.href = EmbedParams.playgroundUrl(document.baseURI, FiddleLink.isFiddleFragment(window.location.hash) ? window.location.hash.slice(1) : '');
  const scheduleLink = () => { clearTimeout(linkTimer); linkTimer = setTimeout(syncLink, 250); };
  window.addEventListener('hashchange', () => { clearTimeout(linkTimer); linkSeq++; });
  queryEditor.view.dom.addEventListener('input', scheduleLink);
  queryEditor.view.dom.addEventListener('keyup', scheduleLink);
  fiddleReady.then((outcome) => {
    if (params.autorun && outcome !== 'failed' && outcome !== 'stale') autorunWhenVisible();
  });
}

// ?autorun=1 runs the query once, when the embed is on screen. An iframe that is scrolled out of
// view, hidden or 1x1 never starts a session, so autorun cannot be used to open sessions unseen.
// Best effort: where IntersectionObserver v2 exists (Chromium) a covered or transparent frame does not
// count as visible either, and a frame too small to read is refused. The server limits stay the real guard.
let autorunWatcher = null;
const AUTORUN_MIN_W = 200;
const AUTORUN_MIN_H = 120;
function autorunWhenVisible() {
  const start = () => { if (!R.running && !embedStarting) runQuery(); };
  if (typeof IntersectionObserver === 'undefined') return; // no way to tell: stay manual
  const v2 = typeof IntersectionObserverEntry !== 'undefined' && 'isVisible' in IntersectionObserverEntry.prototype;
  const watcher = new IntersectionObserver((entries) => {
    const seen = entries.some((e) => e.isIntersecting && e.intersectionRatio >= 0.5 && (!v2 || e.isVisible));
    if (!seen || window.innerWidth < AUTORUN_MIN_W || window.innerHeight < AUTORUN_MIN_H) return;
    watcher.disconnect();
    if (autorunWatcher === watcher) autorunWatcher = null;
    start();
  }, v2 ? { threshold: [0.5], trackVisibility: true, delay: 200 } : { threshold: [0.5] });
  autorunWatcher = watcher;
  watcher.observe(document.querySelector('.app'));
}
