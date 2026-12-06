/*
 * Admission: what an answer to POST /api/sessions means, and when to try again
 * (docs/design/admission-ux.md sections 1 and 2, docs/design/horizontal-scale.md section 4).
 * Pure functions, so the Node unit tests cover them; js/app.js owns the timers, the requests and
 * the screen.
 *
 * Loaded as a classic script in the browser (global Admission) and via require() in the tests.
 */
(function (root) {
  'use strict';

  /** One budget per wait, from the first answer that was not a success. */
  const BUDGET_MS = 180000;
  /** A wait that never got an answer with a JSON code (only network errors, time-outs, code-less 5xx) stops sooner. */
  const WAKE_BUDGET_MS = 90000;
  /** Delay when the answer has no usable Retry-After, by event, in seconds. */
  const DEFAULT_DELAY_S = { full: 10, rateLimited: 10, waking: 3 };
  const MIN_DELAY_S = 1;
  const MAX_DELAY_S = 60;
  /** The client's own share of jitter, on top of the server's: delay x (1 + 0..JITTER). */
  const JITTER = 0.2;

  /**
   * The event an answer raises. `answer` is { status, code } for an HTTP answer (code: the JSON
   * body's `code`, or null) or { error } when fetch failed or the attempt timed out. The body code
   * decides first; the status only when there is no code.
   */
  function classify(answer) {
    if (answer.error) return 'networkWhileWaking';
    const { status, code } = answer;
    if (status >= 200 && status < 300) return 'success';
    if (code === 'SESSION_LIMIT_EXCEEDED' || code === 'CAPACITY_FULL') return 'full';
    if (code === 'RATE_LIMITED') return 'rateLimited';
    if (code === 'CAPACITY_WAKING') return 'waking';
    if (!code && (status === 502 || status === 503 || status === 504)) return 'networkWhileWaking';
    // A 429 with no JSON code came from something in front of the app (a proxy): slow down.
    if (!code && status === 429) return 'rateLimited';
    return 'failed';
  }

  /** Retry-After as whole seconds, or null for a missing value, an HTTP-date or garbage. */
  function parseRetryAfter(value) {
    if (typeof value !== 'string' || !/^\s*\d+\s*$/.test(value)) return null;
    return Number(value.trim());
  }

  /**
   * Milliseconds before the next try. Retry-After (or the event's default) clamped to 1-60 s, plus
   * up to 20% jitter; `rand` is in [0, 1). A network error waits `networkPauseMs`, no jitter.
   */
  function delayMs(event, retryAfterS, rand, networkPauseMs) {
    if (event === 'networkWhileWaking') return networkPauseMs;
    const s = retryAfterS === null || retryAfterS === undefined ? DEFAULT_DELAY_S[event] : retryAfterS;
    const clamped = Math.min(MAX_DELAY_S, Math.max(MIN_DELAY_S, s));
    return Math.round(clamped * 1000 * (1 + JITTER * rand));
  }

  /** The state of a wait before its first answer. */
  function newWait() {
    return { start: null, sawCode: false, seatCause: false, state: null };
  }

  /**
   * The next step of a wait after a non-success answer. `wait` is the state so far (newWait() at
   * first), `answer` is { event, retryAfterS }, `now` in ms, `opts` is { budgetMs, wakeBudgetMs,
   * networkPauseMs, rand }. Returns { wait, delayMs } to try again, or { wait, gaveUp, retryAfterS }
   * where gaveUp is 'seat' (any full or rate-limit answer), 'wake' (only waking answers) or 'rate'
   * (a Retry-After longer than the budget left).
   *
   * wait.state is what the screen shows: 'waking', 'full' or 'rate'. A network error keeps a Full or
   * Rate limited state (one dropped packet must not flip the copy) and only enters Waking from
   * nothing or Waking.
   */
  function step(wait, answer, now, opts) {
    const { event, retryAfterS } = answer;
    const network = event === 'networkWhileWaking';
    const state = network ? (wait.state === 'full' || wait.state === 'rate' ? wait.state : 'waking')
      : event === 'full' ? 'full' : event === 'rateLimited' ? 'rate' : 'waking';
    const next = {
      start: wait.start === null ? now : wait.start,
      sawCode: wait.sawCode || !network,
      seatCause: wait.seatCause || event === 'full' || event === 'rateLimited',
      state,
    };
    const left = next.start + (next.sawCode ? opts.budgetMs : opts.wakeBudgetMs) - now;
    if (event === 'rateLimited' && retryAfterS !== null && retryAfterS !== undefined && retryAfterS * 1000 > left) {
      return { wait: next, gaveUp: 'rate', retryAfterS };
    }
    if (left < 1000) return { wait: next, gaveUp: next.seatCause ? 'seat' : 'wake' };
    // The countdown never runs past the budget: the last try moves to the budget's end.
    return { wait: next, delayMs: Math.min(delayMs(event, retryAfterS, opts.rand, opts.networkPauseMs), left) };
  }

  /** "0:48", "3:00": minutes and seconds, for the waited-so-far line. */
  function clock(ms) {
    const s = Math.max(0, Math.floor(ms / 1000));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }

  /** "45 s" or "25 min": how long until the rate limit lets the client in. */
  function waitText(seconds) {
    return seconds < 90 ? `${seconds} s` : `${Math.ceil(seconds / 60)} min`;
  }

  /** "3 minutes", "1 minute", "20 seconds": a budget in words. */
  function durationText(ms) {
    if (ms >= 60000) { const m = Math.round(ms / 60000); return `${m} minute${m === 1 ? '' : 's'}`; }
    const s = Math.round(ms / 1000);
    return `${s} second${s === 1 ? '' : 's'}`;
  }

  const Admission = { classify, parseRetryAfter, delayMs, newWait, step, clock, waitText, durationText,
    BUDGET_MS, WAKE_BUDGET_MS, DEFAULT_DELAY_S };
  if (typeof module !== 'undefined' && module.exports) module.exports = Admission;
  else root.Admission = Admission;
})(typeof globalThis !== 'undefined' ? globalThis : this);
