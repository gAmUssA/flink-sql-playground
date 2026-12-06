package com.flinksqlfiddle.session;

import com.flinksqlfiddle.execution.ExecutionLimits;
import com.flinksqlfiddle.execution.ExecutionMode;
import com.flinksqlfiddle.execution.QueryResult;
import com.flinksqlfiddle.execution.SqlExecutionService;
import com.flinksqlfiddle.flink.FlinkEnvironmentFactory;
import com.flinksqlfiddle.flink.FlinkProperties;
import com.flinksqlfiddle.flink.SharedMiniCluster;
import com.flinksqlfiddle.security.SqlSecurityValidator;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;

import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicLong;

import static com.flinksqlfiddle.session.SessionAdmissionTest.BURST;
import static com.flinksqlfiddle.session.SessionAdmissionTest.MAX_SESSIONS;
import static org.junit.jupiter.api.Assertions.*;

/**
 * The create burst on real Flink: of 50 concurrent creates against 10 seats, every admitted
 * session runs {@code SELECT 1} on the shared MiniCluster, and after they leave (delete and idle
 * expiry) 10 new sessions run it too.
 */
@Tag("smoke")
class SessionAdmissionSmokeTest {

    private static final Duration IDLE = Duration.ofMinutes(15);
    private static final FlinkProperties PROPERTIES =
            new FlinkProperties(1, "8m", "32m", MAX_SESSIONS, IDLE, true, 0, null, null);
    private static SharedMiniCluster cluster;

    @BeforeAll
    static void startCluster() {
        cluster = new SharedMiniCluster(PROPERTIES);
        cluster.startAsync();
    }

    @AfterAll
    static void stopCluster() throws Exception {
        cluster.close();
    }

    @Test
    void everyAdmittedSessionRunsSelectOneBeforeAndAfterRelease() throws Exception {
        AtomicLong fakeTime = new AtomicLong(1_000_000_000L);
        SessionManager manager = new SessionManager(new FlinkEnvironmentFactory(PROPERTIES, cluster), PROPERTIES, fakeTime::get);
        SqlExecutionService service = new SqlExecutionService(new SqlSecurityValidator(), ExecutionLimits.defaults());
        try {
            List<SessionAdmissionTest.Outcome> outcomes = SessionAdmissionTest.burst(manager, BURST);
            List<String> first = SessionAdmissionTest.admitted(outcomes);
            assertEquals(MAX_SESSIONS, first.size());
            assertEquals(BURST - MAX_SESSIONS, outcomes.stream().filter(o -> o.refused() != null).count());
            selectOneInEach(manager, service, first);

            first.subList(0, MAX_SESSIONS / 2).forEach(manager::deleteSession);
            fakeTime.addAndGet(IDLE.plusSeconds(1).toNanos());

            List<String> second = new ArrayList<>();
            for (int i = 0; i < MAX_SESSIONS; i++) {
                second.add(manager.createSession());
            }
            assertThrows(SessionLimitExceededException.class, manager::createSession);
            selectOneInEach(manager, service, second);
        } finally {
            manager.closeAll();
        }
    }

    /**
     * Runs SELECT 1 in each session at once, on threads of its own: never on the common ForkJoinPool,
     * which Flink needs to start the MiniCluster and its JobMasters (bean 483m). Waits parked there
     * held every worker, and the cluster never came up.
     */
    private static void selectOneInEach(SessionManager manager, SqlExecutionService service, List<String> ids) throws Exception {
        try (ExecutorService pool = Executors.newFixedThreadPool(ids.size())) {
            List<CompletableFuture<QueryResult>> runs = ids.stream()
                    .map(id -> CompletableFuture.supplyAsync(() -> service.execute(manager.getSession(id), ExecutionMode.BATCH, "SELECT 1"), pool))
                    .toList();
            for (CompletableFuture<QueryResult> run : runs) {
                QueryResult result = run.get(120, TimeUnit.SECONDS);
                assertEquals(List.of(List.of(1)), result.rows());
            }
        }
    }
}
