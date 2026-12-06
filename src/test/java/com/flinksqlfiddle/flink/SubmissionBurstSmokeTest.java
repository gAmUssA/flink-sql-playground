package com.flinksqlfiddle.flink;

import com.flinksqlfiddle.execution.ExecutionLimits;
import com.flinksqlfiddle.execution.ExecutionMode;
import com.flinksqlfiddle.execution.ExecutionTimeoutException;
import com.flinksqlfiddle.execution.QueryResult;
import com.flinksqlfiddle.execution.ResultStreamListener;
import com.flinksqlfiddle.execution.SqlExecutionService;
import com.flinksqlfiddle.security.SqlSecurityValidator;
import com.flinksqlfiddle.session.FlinkSession;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ForkJoinPool;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.junit.jupiter.api.Assertions.fail;

/**
 * Many sessions that submit at the same moment all get their results (bean 483m). Each session runs a
 * streaming query, then a batch query, in step with the others, as the load test's users do.
 *
 * <p>Before the fix, the shared cluster's executor waited for each job's initialization on the JVM's
 * common ForkJoinPool, by sleeping in a loop. Flink creates a JobMaster with one short task on that same
 * pool (the Pekko supervisor's reply). A burst of submissions filled the pool with waits, the JobMaster
 * tasks queued behind them, and every query of the burst hung: batch queries failed with the product's
 * 30 s {@link ExecutionTimeoutException}, and some bursts never ended.
 *
 * Batch queries that did answer had been stalled past the 15 s collection limit, so they came back
 * truncated to their first row.
 *
 * <p>The test asserts that outcome: every batch of every round returns its rows, untruncated, and none
 * fails, with an {@link ExecutionTimeoutException} or anything else. It asserts no latency; the load test's gate
 * (scripts/load-test.mjs) does that. The only time bound is a harness watchdog, so that a burst that
 * never ends fails the test instead of hanging CI.
 *
 * <p>The stall depends on the pool's size, so the smokeTest task pins it to 2 (a 3-vCPU box) with
 * {@code java.util.concurrent.ForkJoinPool.common.parallelism}.
 */
@Tag("smoke")
class SubmissionBurstSmokeTest {

    private static final Logger log = LoggerFactory.getLogger(SubmissionBurstSmokeTest.class);

    /** Sessions submitting together; well above the pinned pool size of 2. */
    private static final int SESSIONS = 16;
    private static final int ROUNDS = 3;
    private static final ExecutionLimits LIMITS = ExecutionLimits.defaults();
    /**
     * Harness watchdog, not a latency limit: how long one phase of all sessions may run before the test
     * calls the burst hung. Four times the product's 30 s execution deadline, plus 30 s of slack.
     */
    private static final long HARNESS_BOUND_MS = 4 * LIMITS.executionTimeout().toMillis() + 30_000;
    private static final long CLOSE_BOUND_MS = 30_000;

    private static final String DDL = "CREATE TEMPORARY TABLE o (c STRING, amount DOUBLE) WITH ("
            + "'connector'='faker','number-of-rows'='200',"
            + "'fields.c.expression'='#{Name.fullName}',"
            + "'fields.amount.expression'='#{Number.randomDouble ''2'',''5'',''500''}')";
    private static final String STREAM = "SELECT c, ROUND(SUM(amount), 2) s FROM o GROUP BY c";
    private static final String BATCH = "SELECT c, ROUND(SUM(amount), 2) s FROM o GROUP BY c ORDER BY s DESC";

    private static final FlinkProperties PROPERTIES =
            new FlinkProperties(1, "8m", "32m", SESSIONS, null, true, 0, null, null);

    private static SharedMiniCluster cluster;
    private static ExecutorService users;

    @BeforeAll
    static void start() {
        cluster = new SharedMiniCluster(PROPERTIES);
        cluster.startAsync();
        users = Executors.newFixedThreadPool(SESSIONS, r -> {
            Thread t = new Thread(r, "burst-user");
            t.setDaemon(true); // a hung submission must not keep the test JVM alive
            return t;
        });
    }

    @AfterAll
    static void stop() throws Exception {
        users.shutdownNow();
        // A hung cluster blocks close() on the lock its stuck JobMaster holds: bound it.
        Thread closer = new Thread(() -> {
            try {
                cluster.close();
            } catch (Exception e) {
                log.warn("Closing the burst test's cluster failed: {}", e.toString());
            }
        }, "burst-cluster-close");
        closer.setDaemon(true);
        closer.start();
        closer.join(CLOSE_BOUND_MS);
        if (closer.isAlive()) {
            log.warn("The burst test's cluster did not close within {} ms; leaving it", CLOSE_BOUND_MS);
        }
    }

    @Test
    void everyBatchOfABurstReturnsRows() throws Exception {
        assertEquals(2, ForkJoinPool.getCommonPoolParallelism(),
                "smokeTest pins java.util.concurrent.ForkJoinPool.common.parallelism to 2; without it this test proves nothing");

        SqlExecutionService service = new SqlExecutionService(new SqlSecurityValidator(), LIMITS);
        FlinkEnvironmentFactory factory = new FlinkEnvironmentFactory(PROPERTIES, cluster);
        List<FlinkSession> sessions = new ArrayList<>();
        for (int i = 0; i < SESSIONS; i++) {
            sessions.add(new FlinkSession("burst-" + i, factory));
        }
        try {
            assertAllSucceeded("DDL", inStep("DDL", sessions, session -> {
                service.execute(session, ExecutionMode.BATCH, DDL);
                return Outcome.done();
            }));
            for (int round = 1; round <= ROUNDS; round++) {
                assertAllSucceeded("stream, round " + round,
                        inStep("stream, round " + round, sessions, session -> streamToEnd(service, session)));
                List<Outcome> batches = inStep("batch, round " + round, sessions, session -> {
                    QueryResult result = service.execute(session, ExecutionMode.BATCH, BATCH);
                    return new Outcome(result.rowCount(), result.truncated(), null);
                });
                log.info("Burst round {} batch outcomes: {}", round, batches);
                long timedOut = batches.stream().filter(o -> o.error() instanceof ExecutionTimeoutException).count();
                assertEquals(0, timedOut, "round " + round + ": " + timedOut + " of " + SESSIONS
                        + " batch queries failed with the 30 s ExecutionTimeoutException; outcomes " + batches);
                assertAllSucceeded("batch, round " + round, batches);
                assertTrue(batches.stream().allMatch(o -> o.rows() > 0 && !o.truncated()),
                        "round " + round + ": a batch query returned no rows or a truncated result; outcomes " + batches);
            }
        } finally {
            sessions.forEach(FlinkSession::close);
        }
    }

    /** What one session's step produced: its rows and whether they were truncated, or the error it failed with. */
    private record Outcome(int rows, boolean truncated, Throwable error) {
        static Outcome done() {
            return new Outcome(0, false, null);
        }

        @Override
        public String toString() {
            return error != null ? error.getClass().getSimpleName() + ": " + error.getMessage()
                    : rows + " rows" + (truncated ? " (truncated)" : "");
        }
    }

    private interface SessionStep {
        Outcome run(FlinkSession session) throws Exception;
    }

    private static void assertAllSucceeded(String phase, List<Outcome> outcomes) {
        List<Outcome> failed = outcomes.stream().filter(o -> o.error() != null).toList();
        assertTrue(failed.isEmpty(), phase + ": " + failed.size() + " of " + outcomes.size() + " sessions failed: " + failed);
    }

    /**
     * Runs {@code step} for every session at the same moment and collects each session's outcome. The
     * wait is bounded by {@link #HARNESS_BOUND_MS}: a burst that never ends fails the test instead of
     * hanging it.
     */
    private static List<Outcome> inStep(String phase, List<FlinkSession> sessions, SessionStep step) throws Exception {
        CountDownLatch go = new CountDownLatch(1);
        List<Future<Outcome>> answers = new ArrayList<>();
        for (FlinkSession session : sessions) {
            Callable<Outcome> task = () -> {
                go.await();
                return step.run(session);
            };
            answers.add(users.submit(task));
        }
        go.countDown();
        long deadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(HARNESS_BOUND_MS);
        List<Outcome> outcomes = new ArrayList<>();
        for (Future<Outcome> answer : answers) {
            long left = Math.max(0, deadline - System.nanoTime());
            try {
                outcomes.add(answer.get(left, TimeUnit.NANOSECONDS));
            } catch (TimeoutException e) {
                long hung = answers.stream().filter(f -> !f.isDone()).count();
                fail(phase + ": " + hung + " of " + sessions.size() + " sessions still had no answer after the "
                        + HARNESS_BOUND_MS + " ms harness bound; the burst is hung (" + outcomes.size() + " answered)");
            } catch (ExecutionException e) {
                outcomes.add(new Outcome(0, false, e.getCause()));
            }
        }
        return outcomes;
    }

    /** Streams the bounded query to its end frame, as the playground's stream endpoint does. */
    private static Outcome streamToEnd(SqlExecutionService service, FlinkSession session) throws Exception {
        SqlExecutionService.StreamingQuery query = service.prepareStream(session, STREAM);
        boolean[] ended = {false};
        service.streamRows(query, new ResultStreamListener() {
            @Override
            public void onSchema(List<String> columnNames, List<String> columnTypes) {
            }

            @Override
            public void onRow(String kind, List<Object> values) {
            }

            @Override
            public void onEnd(int rowCount, boolean truncated, long executionTimeMs) {
                ended[0] = true;
            }
        });
        assertTrue(ended[0], "the stream ended without an end frame");
        return Outcome.done();
    }
}
