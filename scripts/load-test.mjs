#!/usr/bin/env node
// Load test for a running playground, with a pass/fail gate (bean zd23).
//
//   npm run load-test -- <base-url> <users> [rounds] [--hold-streams=<seconds>] [--pid=<server pid>]
//
// Every user creates a session, then runs a DDL statement, a batch query and a bounded streaming
// query per round. The users start together and run concurrently, each at its own pace: a user
// sends its next request when its previous one is answered, so the users drift apart over the
// rounds. Prints one JSON line (latency per request kind, errors, breaches) and exits 1 when the
// run breaches a threshold below, 2 on a usage error.
//
// LOAD_TEST_HOLD_START_MS overrides how long the held streams may take to start (for the tests).
//
// --hold-streams=N  after the rounds, every user keeps one unbounded streaming query open for N
//                   seconds, then cancels it: run with --pid to see the CPU each running stream costs.
// --pid=P           samples the server process with ps: resident memory in MiB (ps reports KiB) over the whole run, and CPU
//                   while idle and while the streams are held.
//
// AGENTS.md (Build and test) explains how to read the output.

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';

// Thresholds. A run that breaches any of them fails.
export const THRESHOLDS = Object.freeze({
  // Failed requests allowed, a 408 EXECUTION_TIMEOUT or a stream error frame included.
  maxErrors: 0,
  // p95 of the batch query's latency. A fixed local build answered 32 users at a p95 of 2.2 to 3.0 s
  // (4 CPUs, -Xmx2048m); a run over 5 s is slower than that by more than noise.
  maxBatchP95Ms: 5000,
});

// The unbounded stream of --hold-streams: a faker table without a row count, at this rate.
const HOLD_ROWS_PER_SECOND = 5;
// The server ends a stream at 1000 rows (execution.max-rows). The held query emits about two
// rows per input row, so a hold longer than this would end on the row cap, not on the cancel.
export const MAX_HOLD_SECONDS = 90;
// Idle CPU is measured this long before the streams start, to subtract from the held CPU.
const IDLE_SAMPLE_MS = 5000;
const RSS_SAMPLE_EVERY_MS = 1000;
// How long the held streams may take to start (setup answered, first frame read) before the hold
// is called off as a failure. LOAD_TEST_HOLD_START_MS overrides it, for the CLI tests.
const HOLD_START_BOUND_MS = 60000;

const DDL = "CREATE TEMPORARY TABLE o (c STRING, amount DOUBLE) WITH ('connector'='faker','number-of-rows'='200',"
  + "'fields.c.expression'='#{Name.fullName}','fields.amount.expression'='#{Number.randomDouble ''2'',''5'',''500''}')";
const BATCH = 'SELECT c, ROUND(SUM(amount),2) s FROM o GROUP BY c ORDER BY s DESC';
const STREAM = 'SELECT c, ROUND(SUM(amount),2) s FROM o GROUP BY c';
const HOLD_DDL = `CREATE TEMPORARY TABLE u (c STRING, amount DOUBLE) WITH ('connector'='faker','rows-per-second'='${HOLD_ROWS_PER_SECOND}',`
  + "'fields.c.expression'='#{Name.firstName}','fields.amount.expression'='#{Number.randomDouble ''2'',''5'',''500''}')";
const HOLD_STREAM = 'SELECT c, COUNT(*) n FROM u GROUP BY c';

const USAGE = 'usage: npm run load-test -- <base-url> <users> [rounds] [--hold-streams=<seconds>] [--pid=<server pid>]';

/** Parses the command line; throws an Error with the usage line when it does not fit. */
export function parseArgs(argv) {
  const positional = argv.filter((a) => !a.startsWith('--'));
  const options = Object.fromEntries(argv.filter((a) => a.startsWith('--')).map((a) => {
    const [key, value] = a.slice(2).split('=');
    return [key, value];
  }));
  for (const key of Object.keys(options)) {
    if (!['hold-streams', 'pid'].includes(key)) throw new Error(`unknown option --${key}\n${USAGE}`);
  }
  const [base, usersArg, roundsArg = '3'] = positional;
  const users = Number(usersArg);
  const rounds = Number(roundsArg);
  const holdSeconds = options['hold-streams'] === undefined ? 0 : Number(options['hold-streams']);
  const pid = options.pid === undefined ? null : Number(options.pid);
  if (!base || !/^https?:\/\//.test(base)) throw new Error(`base URL missing or not http(s)\n${USAGE}`);
  if (!Number.isInteger(users) || users < 1) throw new Error(`users must be a positive integer\n${USAGE}`);
  if (!Number.isInteger(rounds) || rounds < 1) throw new Error(`rounds must be a positive integer\n${USAGE}`);
  if (!Number.isInteger(holdSeconds) || holdSeconds < 0 || holdSeconds > MAX_HOLD_SECONDS) {
    throw new Error(`--hold-streams must be 1 to ${MAX_HOLD_SECONDS} seconds\n${USAGE}`);
  }
  if (pid !== null && (!Number.isInteger(pid) || pid < 1)) throw new Error(`--pid must be a process id\n${USAGE}`);
  return { base: base.replace(/\/$/, ''), users, rounds, holdSeconds, pid };
}

/**
 * Nearest-rank percentile of the values (0 < p <= 1), or null when there are none: the smallest
 * value with at least p of the values at or below it, the one at rank ceil(n * p).
 */
export function percentile(values, p) {
  if (values.length === 0) return null;
  const sorted = values.slice().sort((x, y) => x - y);
  // The epsilon keeps a product such as 60 * 0.95 that floating point puts a hair over an integer
  // on that integer's rank.
  const rank = Math.ceil(sorted.length * p - 1e-9);
  return sorted[Math.min(sorted.length, Math.max(1, rank)) - 1];
}

/** n, p50, p95 and max (whole milliseconds) of one request kind's latencies. */
export function latencyStats(values) {
  const round = (v) => (v === null ? null : Math.round(v));
  return { n: values.length, p50: round(percentile(values, 0.5)), p95: round(percentile(values, 0.95)), max: round(percentile(values, 1)) };
}

/**
 * The thresholds a run breached, as sentences; empty when it passed. {@code summary} is the JSON
 * this script prints: {@code errors} maps "kind:reason" to a count, {@code batch} has the batch
 * query's latency stats.
 */
export function evaluate(summary, thresholds = THRESHOLDS) {
  const breaches = [];
  const errorCount = Object.values(summary.errors ?? {}).reduce((sum, n) => sum + n, 0);
  if (errorCount > thresholds.maxErrors) {
    breaches.push(`${errorCount} failed requests, over the limit of ${thresholds.maxErrors}: ${JSON.stringify(summary.errors)}`);
  }
  const batch = summary.batch ?? { n: 0, p95: null };
  if (batch.n === 0 || batch.p95 === null) {
    breaches.push('no batch query succeeded, so there is no p95 to check');
  } else if (batch.p95 > thresholds.maxBatchP95Ms) {
    breaches.push(`batch p95 ${batch.p95} ms is over the limit of ${thresholds.maxBatchP95Ms} ms`);
  }
  return breaches;
}

/** Seconds in a ps TIME value: "0:01.23" (macOS), "00:00:01" (Linux), "1-02:03:04" (with days). */
export function parseCpuTime(text) {
  const trimmed = text.trim();
  const [days, clock] = trimmed.includes('-') ? trimmed.split('-') : ['0', trimmed];
  const parts = clock.split(':').map(Number);
  if (parts.length < 2 || parts.length > 3 || parts.some((n) => Number.isNaN(n)) || Number.isNaN(Number(days))) {
    throw new Error(`cannot read the ps CPU time "${text}"`);
  }
  const [h, m, s] = parts.length === 3 ? parts : [0, ...parts];
  return Number(days) * 86400 + h * 3600 + m * 60 + s;
}

const run = promisify(execFile);

/** Resident memory (MiB; ps reports KiB) and CPU time used so far (s) of the server process, read with ps. */
async function serverSample(pid) {
  let stdout;
  try {
    ({ stdout } = await run('ps', ['-o', 'rss=', '-o', 'time=', '-p', String(pid)]));
  } catch (e) {
    throw new Error(`ps could not read process ${pid}: is --pid the server's process id? (${e.message.trim()})`);
  }
  const [rssKiB, time] = stdout.trim().split(/\s+/);
  return { rssMiB: Math.round(Number(rssKiB) / 1024), cpuSeconds: parseCpuTime(time), at: performance.now() };
}

/** CPU cores the server used between two samples (1.0 = one core busy the whole time). */
function coresBetween(a, b) {
  return Number(((b.cpuSeconds - a.cpuSeconds) / ((b.at - a.at) / 1000)).toFixed(2));
}

async function main(args, startBoundMs = HOLD_START_BOUND_MS) {
  const { base, users, rounds, holdSeconds, pid } = args;
  const latencies = { create: [], ddl: [], batch: [], stream: [], delete: [] };
  const errors = {};
  const fail = (kind, reason) => { errors[`${kind}:${reason}`] = (errors[`${kind}:${reason}`] ?? 0) + 1; };

  async function timed(kind, fn) {
    const start = performance.now();
    try {
      const result = await fn();
      latencies[kind].push(performance.now() - start);
      return result;
    } catch (e) {
      fail(kind, e.message);
      return null;
    }
  }

  async function post(path, body, signal) {
    const response = await fetch(base + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
      signal,
    });
    if (!response.ok) {
      const text = await response.text();
      throw new Error(`${response.status} ${(text.match(/"code":"(\w+)"/) ?? [])[1]}`);
    }
    return response;
  }

  // A stream answers 200 even when the query fails: the failure is an error frame, and a good run
  // ends with an end frame.
  function checkStream(text) {
    const frames = text.split('\n').filter(Boolean).map((line) => {
      try { return JSON.parse(line); } catch { return { type: 'garbage' }; }
    });
    const error = frames.find((f) => f.type === 'error');
    if (error) throw new Error(`stream error ${error.code ?? '?'}`);
    if (!frames.some((f) => f.type === 'end')) throw new Error('stream without end frame');
  }

  async function round(session) {
    await timed('ddl', async () => (await post(`/api/sessions/${session}/execute`, { sql: DDL, mode: 'BATCH' })).text());
    await timed('batch', async () => (await post(`/api/sessions/${session}/execute`, { sql: BATCH, mode: 'BATCH' })).text());
    await timed('stream', async () => checkStream(await (await post(`/api/sessions/${session}/execute/stream`, { sql: STREAM, mode: 'STREAMING' })).text()));
  }

  /**
   * Creates the unbounded table, opens the stream and reads it until {@code stop} aborts it. Every
   * request carries {@code stop}, so aborting it also ends a setup the server never answers.
   * Calls {@code started(true)} at the schema frame, or {@code started(false)} when setup or the
   * stream fails first (an HTTP error, an error frame before the schema); records an error if the
   * stream fails or ends before it is cancelled.
   */
  async function holdStream(session, started, stop) {
    let rows = 0;
    let begun = false;
    try {
      await (await post(`/api/sessions/${session}/execute`, { sql: HOLD_DDL, mode: 'STREAMING' }, stop)).text();
      const response = await post(`/api/sessions/${session}/execute/stream`, { sql: HOLD_STREAM, mode: 'STREAMING' }, stop);
      const decoder = new TextDecoder();
      let buffered = '';
      for await (const chunk of response.body) {
        buffered += decoder.decode(chunk, { stream: true });
        const lines = buffered.split('\n');
        buffered = lines.pop();
        for (const line of lines.filter(Boolean)) {
          const frame = JSON.parse(line);
          if (frame.type === 'schema' && !begun) { begun = true; started(true); }
          if (frame.type === 'row') rows++;
          if (frame.type === 'error') throw new Error(`stream error ${frame.code ?? '?'}`);
          if (frame.type === 'end') throw new Error('held stream ended before it was cancelled');
        }
      }
      throw new Error('held stream closed before it was cancelled');
    } catch (e) {
      if (!stop.aborted) fail('hold', e.message);
      return rows;
    } finally {
      if (!begun) started(false); // never leave the hold waiting on a stream that failed to start
    }
  }

  const rss = { start: null, peak: null, end: null };
  let rssTimer = null;
  const sampleRss = async () => {
    const s = await serverSample(pid);
    rss.peak = Math.max(rss.peak ?? 0, s.rssMiB);
    return s;
  };
  if (pid !== null) {
    rss.start = (await sampleRss()).rssMiB;
    rssTimer = setInterval(() => {
      sampleRss().catch((e) => console.error(`load-test: warning: memory sample skipped: ${e.message}`));
    }, RSS_SAMPLE_EVERY_MS);
  }

  const startedAt = performance.now();
  const sessions = await Promise.all(Array.from({ length: users }, () =>
    timed('create', async () => JSON.parse(await (await post('/api/sessions')).text()).sessionId ?? null)));
  const live = sessions.filter(Boolean);
  await Promise.all(live.map(async (session) => {
    for (let i = 0; i < rounds; i++) await round(session);
  }));
  const roundsSec = Number(((performance.now() - startedAt) / 1000).toFixed(1));

  let hold = null;
  if (holdSeconds > 0) {
    const idleStart = pid !== null ? await serverSample(pid) : null;
    if (idleStart) await new Promise((resolve) => setTimeout(resolve, IDLE_SAMPLE_MS));
    const idleEnd = pid !== null ? await serverSample(pid) : null;
    const stop = new AbortController();
    const starts = live.map(() => { let resolve; const p = new Promise((r) => { resolve = r; }); return { p, resolve }; });
    const held = live.map((session, i) => holdStream(session, starts[i].resolve, stop.signal));
    let lateTimer;
    // 'started' when every stream reached its schema frame, 'failed' when one failed first (its own
    // error is already recorded), 'late' when they had not all settled within the bound.
    const settled = Promise.all(starts.map((s) => s.p)).then((ok) => (ok.every(Boolean) ? 'started' : 'failed'));
    const late = new Promise((resolve) => { lateTimer = setTimeout(() => resolve('late'), startBoundMs); });
    const outcome = await Promise.race([settled, late]);
    clearTimeout(lateTimer);
    const started = outcome === 'started';
    let holdStart = null;
    let holdEnd = null;
    if (started) {
      holdStart = pid !== null ? await serverSample(pid) : null;
      await new Promise((resolve) => setTimeout(resolve, holdSeconds * 1000));
      holdEnd = pid !== null ? await serverSample(pid) : null;
    } else if (outcome === 'late') {
      fail('hold', `not every stream started within ${startBoundMs} ms`);
    }
    stop.abort(); // ends the held streams and any setup still waiting for an answer
    const rows = await Promise.all(held);
    hold = { streams: live.length, seconds: holdSeconds, started, rowsPerSecondEach: HOLD_ROWS_PER_SECOND, rowsReceived: rows.reduce((a, b) => a + b, 0) };
    if (pid !== null && started) {
      const idleCores = coresBetween(idleStart, idleEnd);
      const heldCores = coresBetween(holdStart, holdEnd);
      Object.assign(hold, {
        idleCores,
        heldCores,
        coresPerStream: live.length ? Number(((heldCores - idleCores) / live.length).toFixed(3)) : null,
      });
    }
  }

  await Promise.all(live.map((session) => timed('delete', async () => {
    const response = await fetch(`${base}/api/sessions/${session}`, { method: 'DELETE' });
    if (!response.ok) throw new Error(`${response.status}`);
  })));
  if (pid !== null) {
    clearInterval(rssTimer);
    rss.end = (await sampleRss()).rssMiB;
  }

  const summary = {
    users,
    rounds,
    wallSec: roundsSec,
    ...Object.fromEntries(Object.entries(latencies).map(([kind, values]) => [kind, latencyStats(values)])),
    errors,
    ...(pid !== null ? { serverRssMiB: rss } : {}),
    ...(hold ? { hold } : {}),
  };
  const breaches = evaluate(summary);
  return { ...summary, thresholds: THRESHOLDS, breaches, pass: breaches.length === 0 };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  let args;
  let startBoundMs = HOLD_START_BOUND_MS;
  try {
    args = parseArgs(process.argv.slice(2));
    if (process.env.LOAD_TEST_HOLD_START_MS !== undefined) {
      startBoundMs = Number(process.env.LOAD_TEST_HOLD_START_MS);
      if (!Number.isInteger(startBoundMs) || startBoundMs < 1) {
        throw new Error('LOAD_TEST_HOLD_START_MS must be a positive number of milliseconds');
      }
    }
  } catch (e) {
    console.error(`load-test: ${e.message}`);
    process.exit(2);
  }
  main(args, startBoundMs).then((result) => {
    console.log(JSON.stringify(result));
    if (result.pass) {
      console.error('load-test: PASS');
    } else {
      console.error(`load-test: FAIL\n  - ${result.breaches.join('\n  - ')}`);
    }
    process.exit(result.pass ? 0 : 1);
  }).catch((e) => {
    console.error(`load-test: could not run: ${e.message}`);
    process.exit(2);
  });
}
