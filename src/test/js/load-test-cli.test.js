'use strict';
// The load-test gate run as a process, through its entry points (bean zd23): `npm run load-test`
// and `node scripts/load-test.mjs`, against a local HTTP fixture that stands in for the playground's
// API. Checks the exit code, one JSON line on stdout, the verdict on stderr, and that every session
// is deleted, for a clean run, an HTTP failure, a stream error frame, a usage error, a hold stream
// whose setup the server never answers, and hold setups that fail at once.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const { spawn } = require('node:child_process');

const ROOT = path.join(__dirname, '../../..');
const SCRIPT = path.join(ROOT, 'scripts/load-test.mjs');
// A run against the fixture takes about a second; a hung CLI fails the test after this.
const CLI_BOUND_MS = 20000;

/**
 * A stand-in for the playground API. {@code behaviour}: batchStatus answers every SELECT on
 * /execute with that HTTP status; streamError ends every stream with an error frame; hangHoldDdl
 * never answers the hold profile's CREATE TABLE u; holdDdlStatus answers it with that HTTP status;
 * holdErrorFirst sends the held stream an error frame before any schema frame.
 */
async function startFixture(behaviour = {}) {
  const seen = { deletes: 0, holdDdl: 0, holdStreams: 0 };
  let sessions = 0;
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      const sql = body ? JSON.parse(body).sql : '';
      const json = (status, value) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(value));
      };
      if (req.method === 'POST' && req.url === '/api/sessions') {
        json(200, { sessionId: `s-${++sessions}` });
      } else if (req.method === 'DELETE' && req.url.startsWith('/api/sessions/')) {
        seen.deletes++;
        res.writeHead(204).end();
      } else if (req.method === 'POST' && req.url.endsWith('/execute')) {
        if (sql.includes('CREATE TEMPORARY TABLE u ')) {
          seen.holdDdl++;
          if (behaviour.hangHoldDdl) return; // no answer, not even headers
          if (behaviour.holdDdlStatus) {
            json(behaviour.holdDdlStatus, { code: 'INTERNAL_ERROR', message: 'Internal error' });
            return;
          }
        }
        if (behaviour.batchStatus && sql.startsWith('SELECT')) {
          json(behaviour.batchStatus, { code: 'EXECUTION_TIMEOUT', message: 'Query execution timed out' });
        } else {
          json(200, { columns: [], rows: [], rowCount: 0 });
        }
      } else if (req.method === 'POST' && req.url.endsWith('/execute/stream')) {
        res.writeHead(200, { 'content-type': 'application/x-ndjson' });
        const frame = (value) => res.write(`${JSON.stringify(value)}\n`);
        if (sql.includes('FROM u ')) seen.holdStreams++;
        if (sql.includes('FROM u ') && behaviour.holdErrorFirst) {
          frame({ type: 'error', message: 'Query failed', code: 'STREAM_ERROR' });
          res.end();
          return;
        }
        frame({ type: 'schema', columns: ['c', 'n'], types: ['STRING', 'BIGINT'] });
        if (sql.includes('FROM u ')) { // the held, unbounded stream: rows until the client goes
          const timer = setInterval(() => frame({ type: 'row', kind: '+I', values: ['a', 1] }), 50);
          res.on('close', () => clearInterval(timer));
          return;
        }
        if (behaviour.streamError) {
          frame({ type: 'error', message: 'Query failed', code: 'STREAM_ERROR' });
        } else {
          frame({ type: 'row', kind: '+I', values: ['a', 1] });
          frame({ type: 'end', rowCount: 1, truncated: false, executionTimeMs: 5 });
        }
        res.end();
      } else {
        json(404, { code: 'NOT_FOUND' });
      }
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    seen,
    close: () => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }),
  };
}

/** Runs a command to its exit; kills it and rejects if it outlives CLI_BOUND_MS. */
function runCli(command, args, env = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: ROOT, env: { ...process.env, ...env } });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`${path.basename(args[0] ?? command)} did not exit within ${CLI_BOUND_MS} ms; stdout: ${stdout} stderr: ${stderr}`));
    }, CLI_BOUND_MS);
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, stdout, stderr }); });
  });
}

/** The single JSON result line on stdout. */
function result(stdout) {
  const lines = stdout.trim().split('\n');
  assert.equal(lines.length, 1, `stdout should be one JSON line, got: ${stdout}`);
  return JSON.parse(lines[0]);
}

test('npm run load-test accepts a clean run: exit 0, PASS, every session deleted', async () => {
  const fixture = await startFixture();
  try {
    const { code, stdout, stderr } = await runCli('npm', ['run', '-s', 'load-test', '--', fixture.url, '2', '1']);
    assert.equal(code, 0, stderr);
    const run = result(stdout);
    assert.equal(run.pass, true);
    assert.deepEqual(run.breaches, []);
    assert.deepEqual(run.errors, {});
    assert.equal(run.batch.n, 2);
    assert.match(stderr, /load-test: PASS/);
    assert.equal(fixture.seen.deletes, 2);
  } finally {
    await fixture.close();
  }
});

test('a clean run with held streams passes and reports the rows it read', async () => {
  const fixture = await startFixture();
  try {
    const { code, stdout, stderr } = await runCli(process.execPath, [SCRIPT, fixture.url, '2', '1', '--hold-streams=1']);
    assert.equal(code, 0, stderr);
    const run = result(stdout);
    assert.equal(run.pass, true);
    assert.equal(run.hold.streams, 2);
    assert.equal(run.hold.started, true);
    assert.ok(run.hold.rowsReceived > 0, JSON.stringify(run.hold));
    assert.equal(fixture.seen.deletes, 2);
  } finally {
    await fixture.close();
  }
});

test('an HTTP failure fails the run: exit 1, the error counted, FAIL on stderr', async () => {
  const fixture = await startFixture({ batchStatus: 408 });
  try {
    const { code, stdout, stderr } = await runCli(process.execPath, [SCRIPT, fixture.url, '2', '1']);
    assert.equal(code, 1, stderr);
    const run = result(stdout);
    assert.equal(run.pass, false);
    assert.deepEqual(run.errors, { 'batch:408 EXECUTION_TIMEOUT': 2 });
    assert.match(stderr, /load-test: FAIL/);
    assert.match(stderr, /2 failed requests, over the limit of 0/);
    assert.equal(fixture.seen.deletes, 2);
  } finally {
    await fixture.close();
  }
});

test('a stream error frame fails the run even though the stream answered 200', async () => {
  const fixture = await startFixture({ streamError: true });
  try {
    const { code, stdout, stderr } = await runCli(process.execPath, [SCRIPT, fixture.url, '2', '1']);
    assert.equal(code, 1, stderr);
    const run = result(stdout);
    assert.deepEqual(run.errors, { 'stream:stream error STREAM_ERROR': 2 });
    assert.match(stderr, /load-test: FAIL/);
    assert.equal(fixture.seen.deletes, 2);
  } finally {
    await fixture.close();
  }
});

test('a usage error exits 2 with the usage line and no result', async () => {
  const { code, stdout, stderr } = await runCli(process.execPath, [SCRIPT, 'localhost:9090', '4']);
  assert.equal(code, 2);
  assert.equal(stdout, '');
  assert.match(stderr, /base URL missing or not http\(s\)/);
  assert.match(stderr, /usage: npm run load-test/);
});

test('a hold stream whose setup is never answered fails the run and still cleans up', async () => {
  const fixture = await startFixture({ hangHoldDdl: true });
  try {
    const { code, stdout, stderr } = await runCli(process.execPath, [SCRIPT, fixture.url, '2', '1', '--hold-streams=1'],
      { LOAD_TEST_HOLD_START_MS: '1000' });
    assert.equal(code, 1, stderr);
    const run = result(stdout);
    assert.equal(run.pass, false);
    assert.equal(run.hold.started, false);
    assert.deepEqual(run.errors, { 'hold:not every stream started within 1000 ms': 1 });
    assert.match(stderr, /load-test: FAIL/);
    assert.equal(fixture.seen.holdDdl, 2);
    assert.equal(fixture.seen.deletes, 2);
  } finally {
    await fixture.close();
  }
});

// --pid makes a started hold measure CPU (idleCores, heldCores); the test runner's own pid is a
// process ps can read. A hold that failed to start must report no such measurement.
test('a hold setup that fails at once is not started: no measurement, its error kept, sessions deleted', async () => {
  const fixture = await startFixture({ holdDdlStatus: 500 });
  try {
    const { code, stdout, stderr } = await runCli(process.execPath,
      [SCRIPT, fixture.url, '2', '1', '--hold-streams=1', `--pid=${process.pid}`]);
    assert.equal(code, 1, stderr);
    const run = result(stdout);
    assert.equal(run.pass, false);
    assert.equal(run.hold.started, false);
    assert.equal(run.hold.idleCores, undefined, JSON.stringify(run.hold));
    assert.equal(run.hold.heldCores, undefined, JSON.stringify(run.hold));
    assert.equal(run.hold.coresPerStream, undefined, JSON.stringify(run.hold));
    assert.deepEqual(run.errors, { 'hold:500 INTERNAL_ERROR': 2 });
    assert.match(stderr, /load-test: FAIL/);
    assert.equal(fixture.seen.holdDdl, 2);
    assert.equal(fixture.seen.holdStreams, 0);
    assert.equal(fixture.seen.deletes, 2);
  } finally {
    await fixture.close();
  }
});

test('a held stream whose first frame is an error is not started either', async () => {
  const fixture = await startFixture({ holdErrorFirst: true });
  try {
    const { code, stdout, stderr } = await runCli(process.execPath,
      [SCRIPT, fixture.url, '2', '1', '--hold-streams=1', `--pid=${process.pid}`]);
    assert.equal(code, 1, stderr);
    const run = result(stdout);
    assert.equal(run.hold.started, false);
    assert.equal(run.hold.heldCores, undefined, JSON.stringify(run.hold));
    assert.deepEqual(run.errors, { 'hold:stream error STREAM_ERROR': 2 });
    assert.equal(fixture.seen.holdStreams, 2);
    assert.equal(fixture.seen.deletes, 2);
  } finally {
    await fixture.close();
  }
});
