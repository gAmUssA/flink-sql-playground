'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const A = require(path.join(__dirname, '../../main/resources/META-INF/resources/js/admission.js'));

const OPTS = { budgetMs: 180000, wakeBudgetMs: 90000, networkPauseMs: 5000, rand: 0 };

test('classify keys on the body code first, the status only without one', () => {
  assert.equal(A.classify({ status: 201, code: null }), 'success');
  assert.equal(A.classify({ status: 429, code: 'SESSION_LIMIT_EXCEEDED' }), 'full');
  assert.equal(A.classify({ status: 503, code: 'CAPACITY_FULL' }), 'full');
  assert.equal(A.classify({ status: 429, code: 'RATE_LIMITED' }), 'rateLimited');
  assert.equal(A.classify({ status: 503, code: 'CAPACITY_WAKING' }), 'waking');
  for (const status of [502, 503, 504]) assert.equal(A.classify({ status, code: null }), 'networkWhileWaking');
  assert.equal(A.classify({ error: 'network' }), 'networkWhileWaking');
  assert.equal(A.classify({ error: 'timeout' }), 'networkWhileWaking');
  assert.equal(A.classify({ status: 429, code: null }), 'rateLimited');
  assert.equal(A.classify({ status: 400, code: 'VALIDATION_ERROR' }), 'failed');
  assert.equal(A.classify({ status: 500, code: 'INTERNAL_ERROR' }), 'failed');
  assert.equal(A.classify({ status: 503, code: 'SOMETHING_ELSE' }), 'failed');
});

test('Retry-After is whole seconds; an HTTP-date or garbage is ignored', () => {
  assert.equal(A.parseRetryAfter('12'), 12);
  assert.equal(A.parseRetryAfter(' 7 '), 7);
  assert.equal(A.parseRetryAfter('0'), 0);
  assert.equal(A.parseRetryAfter('Wed, 21 Oct 2026 07:28:00 GMT'), null);
  assert.equal(A.parseRetryAfter('1.5'), null);
  assert.equal(A.parseRetryAfter('-3'), null);
  assert.equal(A.parseRetryAfter(''), null);
  assert.equal(A.parseRetryAfter(null), null);
});

test('the delay is Retry-After or the default, clamped to 1-60 s, plus up to 20% jitter', () => {
  assert.equal(A.delayMs('full', 12, 0, 5000), 12000);
  assert.equal(A.delayMs('full', 12, 0.5, 5000), 13200);
  assert.equal(A.delayMs('full', null, 0, 5000), 10000);
  assert.equal(A.delayMs('rateLimited', null, 0, 5000), 10000);
  assert.equal(A.delayMs('waking', null, 0, 5000), 3000);
  assert.equal(A.delayMs('full', 0, 0, 5000), 1000);
  assert.equal(A.delayMs('full', 3600, 0, 5000), 60000);
  assert.equal(A.delayMs('full', 3600, 0.999, 5000), 71988);
  assert.equal(A.delayMs('networkWhileWaking', 30, 0.9, 5000), 5000);
});

test('a wait starts at its first non-success answer and shows the state it raised', () => {
  const r = A.step(A.newWait(), { event: 'full', retryAfterS: 12 }, 1000, OPTS);
  assert.deepEqual(r.wait, { start: 1000, sawCode: true, seatCause: true, state: 'full' });
  assert.equal(r.delayMs, 12000);
  const w = A.step(A.newWait(), { event: 'networkWhileWaking', retryAfterS: null }, 1000, OPTS);
  assert.deepEqual(w.wait, { start: 1000, sawCode: false, seatCause: false, state: 'waking' });
  assert.equal(w.delayMs, 5000);
});

test('a network error keeps Full or Rate limited, and enters Waking only from nothing or Waking', () => {
  const full = A.step(A.newWait(), { event: 'full', retryAfterS: 5 }, 0, OPTS).wait;
  assert.equal(A.step(full, { event: 'networkWhileWaking', retryAfterS: null }, 5000, OPTS).wait.state, 'full');
  const rate = A.step(A.newWait(), { event: 'rateLimited', retryAfterS: 5 }, 0, OPTS).wait;
  assert.equal(A.step(rate, { event: 'networkWhileWaking', retryAfterS: null }, 5000, OPTS).wait.state, 'rate');
  const waking = A.step(A.newWait(), { event: 'waking', retryAfterS: 3 }, 0, OPTS).wait;
  assert.equal(A.step(waking, { event: 'networkWhileWaking', retryAfterS: null }, 3000, OPTS).wait.state, 'waking');
});

test('the countdown never runs past the budget, and under 1 s left the wait gives up', () => {
  const w = A.step(A.newWait(), { event: 'full', retryAfterS: 30 }, 0, OPTS).wait;
  assert.equal(A.step(w, { event: 'full', retryAfterS: 30 }, 170000, OPTS).delayMs, 10000);
  const out = A.step(w, { event: 'full', retryAfterS: 30 }, 179500, OPTS);
  assert.equal(out.gaveUp, 'seat');
  assert.equal(out.delayMs, undefined);
});

test('waking alone stops after 90 s; one answer with a code extends the wait to 180 s', () => {
  let w = A.step(A.newWait(), { event: 'networkWhileWaking', retryAfterS: null }, 0, OPTS).wait;
  assert.equal(A.step(w, { event: 'networkWhileWaking', retryAfterS: null }, 89500, OPTS).gaveUp, 'wake');
  w = A.step(w, { event: 'waking', retryAfterS: 3 }, 60000, OPTS).wait;
  const later = A.step(w, { event: 'networkWhileWaking', retryAfterS: null }, 120000, OPTS);
  assert.equal(later.gaveUp, undefined);
  assert.equal(later.delayMs, 5000);
});

test('the gave-up variant follows any full or rate-limit answer, else the wake', () => {
  let w = A.step(A.newWait(), { event: 'full', retryAfterS: 5 }, 0, OPTS).wait;
  w = A.step(w, { event: 'waking', retryAfterS: 3 }, 100000, OPTS).wait;
  assert.equal(A.step(w, { event: 'waking', retryAfterS: 3 }, 179900, OPTS).gaveUp, 'seat');
  let v = A.step(A.newWait(), { event: 'waking', retryAfterS: 3 }, 0, OPTS).wait;
  assert.equal(A.step(v, { event: 'waking', retryAfterS: 3 }, 179900, OPTS).gaveUp, 'wake');
  v = A.step(A.newWait(), { event: 'rateLimited', retryAfterS: 5 }, 0, OPTS).wait;
  assert.equal(A.step(v, { event: 'networkWhileWaking', retryAfterS: null }, 179900, OPTS).gaveUp, 'seat');
});

test('a Retry-After longer than the budget left gives up at once with the rate-limit copy', () => {
  const r = A.step(A.newWait(), { event: 'rateLimited', retryAfterS: 1500 }, 0, OPTS);
  assert.equal(r.gaveUp, 'rate');
  assert.equal(r.retryAfterS, 1500);
  const w = A.step(A.newWait(), { event: 'full', retryAfterS: 10 }, 0, OPTS).wait;
  assert.equal(A.step(w, { event: 'rateLimited', retryAfterS: 60 }, 150000, OPTS).gaveUp, 'rate');
  // Without a Retry-After the default delay applies and the wait goes on.
  assert.equal(A.step(w, { event: 'rateLimited', retryAfterS: null }, 150000, OPTS).delayMs, 10000);
});

test('times read as the card shows them', () => {
  assert.equal(A.clock(48000), '0:48');
  assert.equal(A.clock(180000), '3:00');
  assert.equal(A.clock(-5), '0:00');
  assert.equal(A.waitText(45), '45 s');
  assert.equal(A.waitText(1500), '25 min');
  assert.equal(A.durationText(180000), '3 minutes');
  assert.equal(A.durationText(60000), '1 minute');
  assert.equal(A.durationText(4000), '4 seconds');
});
