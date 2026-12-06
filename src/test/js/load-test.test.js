'use strict';
// The load test's pass/fail gate (scripts/load-test.mjs, bean zd23): evaluate() must reject a run
// with a timeout or a slow batch p95 and accept a clean one. The inputs are summaries as the script
// prints them: real 32-user runs before and after the fix for bean 483m.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const load = () => import(path.join(__dirname, '../../../scripts/load-test.mjs'));

// npm run load-test -- http://localhost:9090 32 3 after the 483m fix (4 CPUs, -Xmx2048m), as
// printed; thresholds, breaches and verdict left out.
const CLEAN_RUN = {
  users: 32, rounds: 3, wallSec: 4.4,
  create: { n: 32, p50: 33, p95: 35, max: 51 },
  ddl: { n: 96, p50: 14, p95: 65, max: 72 },
  batch: { n: 96, p50: 998, p95: 1153, max: 1171 },
  stream: { n: 96, p50: 396, p95: 507, max: 527 },
  delete: { n: 32, p50: 4, p95: 5, max: 5 },
  errors: {},
};

// The same command against the build before the fix, its common pool pinned to 2: 6 batch
// queries hit the 30 s timeout.
const TIMED_OUT_RUN = {
  users: 32, rounds: 3, wallSec: 42.8,
  create: { n: 32, p50: 79, p95: 83, max: 103 },
  ddl: { n: 96, p50: 20, p95: 1332, max: 1334 },
  batch: { n: 90, p50: 1232, p95: 36391, max: 36678 },
  stream: { n: 96, p50: 665, p95: 2434, max: 2608 },
  delete: { n: 32, p50: 8, p95: 8, max: 8 },
  errors: { 'batch:408 EXECUTION_TIMEOUT': 6 },
};

test('a clean run passes the gate', async () => {
  const { evaluate } = await load();
  assert.deepEqual(evaluate(CLEAN_RUN), []);
});

test('a run with timeouts fails on its errors and on its batch p95', async () => {
  const { evaluate } = await load();
  const breaches = evaluate(TIMED_OUT_RUN);
  assert.equal(breaches.length, 2);
  assert.match(breaches[0], /6 failed requests, over the limit of 0/);
  assert.match(breaches[1], /batch p95 36391 ms is over the limit of 5000 ms/);
});

test('a slow batch p95 fails the gate even without errors', async () => {
  const { evaluate } = await load();
  const slow = { ...CLEAN_RUN, batch: { n: 96, p50: 4000, p95: 5001, max: 6000 } };
  assert.deepEqual(evaluate(slow), ['batch p95 5001 ms is over the limit of 5000 ms']);
});

test('a run where no batch query succeeded fails the gate', async () => {
  const { evaluate } = await load();
  const none = { ...CLEAN_RUN, batch: { n: 0, p50: null, p95: null, max: null }, errors: {} };
  assert.deepEqual(evaluate(none), ['no batch query succeeded, so there is no p95 to check']);
});

test('the gate holds the stated limits', async () => {
  const { THRESHOLDS } = await load();
  assert.deepEqual(THRESHOLDS, { maxErrors: 0, maxBatchP95Ms: 5000 });
});

test('ps CPU times from macOS and Linux read as seconds', async () => {
  const { parseCpuTime } = await load();
  assert.equal(parseCpuTime('0:01.25'), 1.25);
  assert.equal(parseCpuTime('12:34.50'), 754.5);
  assert.equal(parseCpuTime('00:01:05'), 65);
  assert.equal(parseCpuTime('1-02:03:04'), 93784);
  assert.throws(() => parseCpuTime('n/a'), /cannot read the ps CPU time/);
});

test('arguments: defaults, options and usage errors', async () => {
  const { parseArgs } = await load();
  assert.deepEqual(parseArgs(['http://localhost:9090/', '8']),
    { base: 'http://localhost:9090', users: 8, rounds: 3, holdSeconds: 0, pid: null });
  assert.deepEqual(parseArgs(['http://h:1', '4', '2', '--hold-streams=30', '--pid=123']),
    { base: 'http://h:1', users: 4, rounds: 2, holdSeconds: 30, pid: 123 });
  assert.throws(() => parseArgs(['localhost:9090', '8']), /base URL/);
  assert.throws(() => parseArgs(['http://h:1', '0']), /users must be/);
  assert.throws(() => parseArgs(['http://h:1', '8', '--hold-streams=91']), /--hold-streams must be/);
  assert.throws(() => parseArgs(['http://h:1', '8', '--verbose']), /unknown option --verbose/);
});

test('percentiles are nearest-rank and empty input has none', async () => {
  const { latencyStats } = await load();
  // p50 of 4 values: rank ceil(2) = 2, the second smallest. p95: rank ceil(3.8) = 4.
  assert.deepEqual(latencyStats([30, 10, 20, 40]), { n: 4, p50: 20, p95: 40, max: 40 });
  assert.deepEqual(latencyStats([7]), { n: 1, p50: 7, p95: 7, max: 7 });
  assert.deepEqual(latencyStats([]), { n: 0, p50: null, p95: null, max: null });
});

test('p95 at an integral rank is the 95th-percent value, not the one after it', async () => {
  const { percentile } = await load();
  const values = (fast, slow) => [...Array(fast).fill(100), ...Array(slow).fill(6000)];
  assert.equal(percentile(values(19, 1), 0.95), 100); // rank 19 of 20
  assert.equal(percentile(values(57, 3), 0.95), 100); // rank 57 of 60
  assert.equal(percentile(values(18, 2), 0.95), 6000); // only 90% are fast
  assert.equal(percentile(values(91, 5), 0.95), 6000); // rank ceil(91.2) = 92 of 96
  assert.equal(percentile(values(92, 4), 0.95), 100);
});

test('19 fast batch queries and 1 slow one meet the p95 limit', async () => {
  const { latencyStats, evaluate } = await load();
  const batch = latencyStats([...Array(19).fill(100), 6000]);
  assert.deepEqual(batch, { n: 20, p50: 100, p95: 100, max: 6000 });
  assert.deepEqual(evaluate({ batch, errors: {} }), []);
});
