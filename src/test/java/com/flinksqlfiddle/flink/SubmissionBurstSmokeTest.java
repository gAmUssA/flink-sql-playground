package com.flinksqlfiddle.flink;

import com.flinksqlfiddle.execution.ExecutionLimits;
import com.flinksqlfiddle.execution.ExecutionMode;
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
 * tasks queued behind them, and every query of the burst hung: about 30 s, or for good.
 *
 * <p>The stall depends on the pool's size, so the smokeTest task pins it to 2 (a 3-vCPU box) with
 * {@code java.util.concurrent.ForkJoinPool.common.parallelism}. A bound that times out is the failure.
 */
@Tag("smoke")
class SubmissionBurstSmokeTest {

    private static final Logger log = LoggerFactory.getLogger(SubmissionBurstSmokeTest.class);

    /** Sessions submitting together; well above the pinned pool size of 2. */
    private static final int SESSIONS = 16;
    private static final int ROUNDS = 3;
    /** A batch over 200 faker rows returns in about a second; the HTTP timeout is 30 s. */
    private static final long BATCH_BOUND_MS = 10_000;
    /** How long one phase of all sessions may take before the test calls it hung. */
    private static final long PHASE_BOUND_MS = 45_000;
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
    void everySessionOfABurstGetsItsBatchResultInTime() throws Exception {
        assertEquals(2, ForkJoinPool.getCommonPoolParallelism(),
                "smokeTest pins java.util.concurrent.ForkJoinPool.common.parallelism to 2; without it this test proves nothing");

        SqlExecutionService service = new SqlExecutionService(new SqlSecurityValidator(), ExecutionLimits.defaults());
        FlinkEnvironmentFactory factory = new FlinkEnvironmentFactory(PROPERTIES, cluster);
        List<FlinkSession> sessions = new ArrayList<>();
        for (int i = 0; i < SESSIONS; i++) {
            sessions.add(new FlinkSession("burst-" + i, factory));
        }
        try {
            inStep("DDL", sessions, session -> {
                service.execute(session, ExecutionMode.BATCH, DDL);
                return 0L;
            });
            for (int round = 1; round <= ROUNDS; round++) {
                inStep("stream, round " + round, sessions, session -> streamToEnd(service, session));
                List<Long> batchMs = inStep("batch, round " + round, sessions, session -> {
                    long start = System.nanoTime();
                    QueryResult result = service.execute(session, ExecutionMode.BATCH, BATCH);
                    assertTrue(result.rowCount() > 0, "batch returned no rows");
                    return TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - start);
                });
                long slowest = batchMs.stream().mapToLong(Long::longValue).max().orElseThrow();
                log.info("Burst round {}: slowest of {} batch queries took {} ms", round, SESSIONS, slowest);
                assertTrue(slowest < BATCH_BOUND_MS, "round " + round + ": a batch query took " + slowest
                        + " ms, over the " + BATCH_BOUND_MS + " ms bound; all took " + batchMs);
            }
        } finally {
            sessions.forEach(FlinkSession::close);
        }
    }

    private interface SessionStep {
        long run(FlinkSession session) throws Exception;
    }

    /**
     * Runs {@code step} for every session at the same moment and waits for all of them. Each answer is
     * awaited with a bound: a submission that hangs fails the test instead of hanging it.
     */
    private static List<Long> inStep(String phase, List<FlinkSession> sessions, SessionStep step) throws Exception {
        CountDownLatch go = new CountDownLatch(1);
        List<Future<Long>> answers = new ArrayList<>();
        for (FlinkSession session : sessions) {
            Callable<Long> task = () -> {
                go.await();
                return step.run(session);
            };
            answers.add(users.submit(task));
        }
        go.countDown();
        long deadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(PHASE_BOUND_MS);
        List<Long> results = new ArrayList<>();
        int done = 0;
        for (Future<Long> answer : answers) {
            long left = Math.max(0, deadline - System.nanoTime());
            try {
                results.add(answer.get(left, TimeUnit.NANOSECONDS));
                done++;
            } catch (TimeoutException e) {
                long hung = answers.stream().filter(f -> !f.isDone()).count();
                fail(phase + ": " + hung + " of " + sessions.size() + " sessions got no answer within "
                        + PHASE_BOUND_MS + " ms (" + done + " answered)");
            } catch (ExecutionException e) {
                throw new AssertionError(phase + " failed: " + e.getCause(), e.getCause());
            }
        }
        return results;
    }

    /** Streams the bounded query to its end frame, as the playground's stream endpoint does. */
    private static long streamToEnd(SqlExecutionService service, FlinkSession session) throws Exception {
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
        return 0L;
    }
}
