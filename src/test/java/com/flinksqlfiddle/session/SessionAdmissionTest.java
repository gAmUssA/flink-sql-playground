package com.flinksqlfiddle.session;

import com.flinksqlfiddle.flink.FlinkEnvironmentFactory;
import com.flinksqlfiddle.flink.FlinkProperties;
import org.junit.jupiter.api.Test;

import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicLong;

import static org.junit.jupiter.api.Assertions.*;

/**
 * Atomic admission (docs/design/horizontal-scale.md section 4): a burst of concurrent creates never
 * admits more than {@code max-sessions}, never evicts an admitted session to make room, and every
 * seat comes back exactly once. The REST form is {@code SessionAdmissionResourceTest}; the form
 * that runs SQL in every admitted session is {@code SessionAdmissionSmokeTest}.
 */
class SessionAdmissionTest {

    static final int MAX_SESSIONS = 10;
    static final int BURST = 50;
    /** The race is timing-dependent: several fresh bursts make an over-admission show reliably. */
    private static final int ROUNDS = 20;
    private static final Duration IDLE = Duration.ofMinutes(15);

    private final AtomicLong fakeTime = new AtomicLong(1_000_000_000L);

    private SessionManager newManager() {
        FlinkProperties props = new FlinkProperties(1, "8m", "32m", MAX_SESSIONS, IDLE);
        return new SessionManager(new FlinkEnvironmentFactory(props), props, fakeTime::get);
    }

    /** The outcome of one create: the session id, or the limit exception. */
    record Outcome(String sessionId, SessionLimitExceededException refused) {
    }

    /** {@code count} creates on their own threads, released together on a latch. */
    static List<Outcome> burst(SessionManager manager, int count) throws Exception {
        ExecutorService pool = Executors.newFixedThreadPool(count);
        try {
            CountDownLatch ready = new CountDownLatch(count);
            CountDownLatch go = new CountDownLatch(1);
            List<Future<Outcome>> futures = new ArrayList<>();
            for (int i = 0; i < count; i++) {
                futures.add(pool.submit(() -> {
                    ready.countDown();
                    go.await();
                    try {
                        return new Outcome(manager.createSession(), null);
                    } catch (SessionLimitExceededException e) {
                        return new Outcome(null, e);
                    }
                }));
            }
            assertTrue(ready.await(10, TimeUnit.SECONDS), "burst threads did not start");
            go.countDown();
            List<Outcome> outcomes = new ArrayList<>();
            for (Future<Outcome> f : futures) {
                outcomes.add(f.get(30, TimeUnit.SECONDS));
            }
            return outcomes;
        } finally {
            pool.shutdownNow();
        }
    }

    static List<String> admitted(List<Outcome> outcomes) {
        return outcomes.stream().map(Outcome::sessionId).filter(id -> id != null).toList();
    }

    @Test
    void aBurstOfFiftyAdmitsExactlyTheCapAndEveryAdmittedSessionStays() throws Exception {
        for (int round = 0; round < ROUNDS; round++) {
            SessionManager manager = newManager();
            List<Outcome> outcomes = burst(manager, BURST);
            List<String> ids = admitted(outcomes);

            assertEquals(MAX_SESSIONS, ids.size(), "round " + round + ": admitted");
            assertEquals(BURST - MAX_SESSIONS, outcomes.stream().filter(o -> o.refused() != null).count(), "round " + round + ": refused");
            outcomes.stream().filter(o -> o.refused() != null).mapToLong(o -> o.refused().retryAfterSeconds())
                    .forEach(s -> assertTrue(s >= 5 && s <= 30, "Retry-After " + s + " outside 5-30 s"));
            assertEquals(MAX_SESSIONS, ids.stream().distinct().count(), "round " + round + ": distinct ids");
            for (String id : ids) {
                assertEquals(id, manager.getSession(id).getSessionId(), "round " + round + ": an admitted session was evicted");
            }
            assertEquals(MAX_SESSIONS, manager.getActiveSessionCount(), "round " + round + ": active");
            assertThrows(SessionLimitExceededException.class, manager::createSession, "round " + round + ": one more");
            ids.forEach(manager::deleteSession);
        }
    }

    @Test
    void seatsFreedByDeleteAndByExpiryAdmitTheNextBurst() throws Exception {
        SessionManager manager = newManager();
        List<String> first = admitted(burst(manager, BURST));
        assertEquals(MAX_SESSIONS, first.size());

        // Half leave by delete; the other half go idle and expire (fake ticker).
        first.subList(0, MAX_SESSIONS / 2).forEach(manager::deleteSession);
        fakeTime.addAndGet(IDLE.plusSeconds(1).toNanos());

        List<Outcome> second = burst(manager, BURST);
        List<String> again = admitted(second);
        assertEquals(MAX_SESSIONS, again.size(), "every freed seat admits one create");
        assertEquals(BURST - MAX_SESSIONS, second.stream().filter(o -> o.refused() != null).count());
        again.forEach(id -> assertDoesNotThrow(() -> manager.getSession(id)));
        first.forEach(id -> assertThrows(SessionNotFoundException.class, () -> manager.getSession(id)));
    }

    @Test
    void aSessionGivesItsSeatBackOnceWhateverRemovesIt() {
        SessionManager manager = newManager();
        List<String> ids = new ArrayList<>();
        for (int i = 0; i < MAX_SESSIONS; i++) {
            ids.add(manager.createSession());
        }
        // Deleted twice, deleted after it expired, and an unknown id: one seat each for the first two.
        manager.deleteSession(ids.get(0));
        manager.deleteSession(ids.get(0));
        fakeTime.addAndGet(IDLE.plusSeconds(1).toNanos());
        manager.getActiveSessionCount(); // runs the expiry: every session left, every seat came back
        manager.deleteSession(ids.get(1));
        manager.deleteSession("no-such-session");

        for (int i = 0; i < MAX_SESSIONS; i++) {
            manager.createSession();
        }
        assertThrows(SessionLimitExceededException.class, manager::createSession,
                "a seat given back twice would admit one session over the cap");
    }

    @Test
    void aCreateThatFailsGivesItsSeatBack() {
        FlinkProperties props = new FlinkProperties(1, "8m", "32m", MAX_SESSIONS, IDLE);
        FlinkEnvironmentFactory factory = new FlinkEnvironmentFactory(props);
        AtomicLong calls = new AtomicLong();
        SessionManager manager = new SessionManager(props, fakeTime::get, id -> {
            if (calls.incrementAndGet() <= 3) {
                throw new IllegalStateException("planner thread could not start");
            }
            return new FlinkSession(id, factory);
        });
        for (int i = 0; i < 3; i++) {
            assertThrows(IllegalStateException.class, manager::createSession);
        }
        for (int i = 0; i < MAX_SESSIONS; i++) {
            manager.createSession();
        }
        assertThrows(SessionLimitExceededException.class, manager::createSession);
    }

    @Test
    void shutdownClosesEverySessionAndFreesItsSeat() {
        SessionManager manager = newManager();
        List<String> ids = new ArrayList<>();
        for (int i = 0; i < MAX_SESSIONS; i++) {
            ids.add(manager.createSession());
        }
        manager.closeAll();
        assertEquals(0, manager.getActiveSessionCount());
        ids.forEach(id -> assertThrows(SessionNotFoundException.class, () -> manager.getSession(id)));
        for (int i = 0; i < MAX_SESSIONS; i++) {
            manager.createSession();
        }
        assertThrows(SessionLimitExceededException.class, manager::createSession);
    }
}
