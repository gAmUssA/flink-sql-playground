package com.flinksqlfiddle.api;

import io.quarkus.test.junit.QuarkusTest;
import io.quarkus.test.junit.QuarkusTestProfile;
import io.quarkus.test.junit.TestProfile;
import io.restassured.http.ContentType;
import io.restassured.response.Response;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

import static io.restassured.RestAssured.given;
import static org.hamcrest.Matchers.is;
import static org.junit.jupiter.api.Assertions.*;

/**
 * The create burst over HTTP, on the real {@code SessionManager} and the shared MiniCluster: 50
 * concurrent {@code POST /api/sessions} against {@code flink.max-sessions=10} give exactly 10 x 201
 * and 40 x 429 {@code SESSION_LIMIT_EXCEEDED} with a {@code Retry-After} of 5 to 30 s; every admitted session runs {@code SELECT 1}; after
 * the 10 are deleted, 10 new creates succeed.
 */
@QuarkusTest
@TestProfile(SessionAdmissionResourceTest.TenSeats.class)
class SessionAdmissionResourceTest {

    static final int MAX_SESSIONS = 10;
    static final int BURST = 50;
    static final int ROUNDS = 20;

    public static class TenSeats implements QuarkusTestProfile {
        @Override
        public Map<String, String> getConfigOverrides() {
            return Map.of("flink.max-sessions", String.valueOf(MAX_SESSIONS));
        }
    }

    private final List<String> created = new ArrayList<>();

    @AfterEach
    void deleteSessions() {
        created.forEach(id -> given().delete("/api/sessions/" + id));
        created.clear();
    }

    /** {@code count} creates on their own threads, released together on a latch. */
    private static List<Response> burst(int count) throws Exception {
        ExecutorService pool = Executors.newFixedThreadPool(count);
        try {
            CountDownLatch ready = new CountDownLatch(count);
            CountDownLatch go = new CountDownLatch(1);
            List<Future<Response>> futures = new ArrayList<>();
            for (int i = 0; i < count; i++) {
                futures.add(pool.submit(() -> {
                    ready.countDown();
                    go.await();
                    return given().post("/api/sessions").andReturn();
                }));
            }
            assertTrue(ready.await(10, TimeUnit.SECONDS), "burst threads did not start");
            go.countDown();
            List<Response> responses = new ArrayList<>();
            for (Future<Response> f : futures) {
                responses.add(f.get(60, TimeUnit.SECONDS));
            }
            return responses;
        } finally {
            pool.shutdownNow();
        }
    }

    private List<String> admitted(List<Response> responses) {
        List<String> ids = responses.stream().filter(r -> r.statusCode() == 201)
                .map(r -> r.jsonPath().getString("sessionId")).toList();
        created.addAll(ids);
        return ids;
    }

    /** Runs SELECT 1 in each session at once. Pool threads keep the test's class loader, as RestAssured needs. */
    private static void selectOneInEach(List<String> ids) throws Exception {
        ExecutorService pool = Executors.newFixedThreadPool(ids.size());
        try {
            List<Future<?>> runs = ids.stream().<Future<?>>map(id -> pool.submit(() ->
                    given().contentType(ContentType.JSON).body(Map.of("sql", "SELECT 1", "mode", "BATCH"))
                            .post("/api/sessions/" + id + "/execute")
                            .then().statusCode(200).body("rows[0][0]", is(1)))).toList();
            for (Future<?> run : runs) {
                run.get(120, TimeUnit.SECONDS);
            }
        } finally {
            pool.shutdownNow();
        }
    }

    /**
     * Bursts without SQL, round after round: over HTTP the creates arrive spread over milliseconds,
     * so one burst may not hit the check-then-insert window of a non-atomic cap. Many rounds do.
     */
    @Test
    void roundAfterRoundTheCapHolds() throws Exception {
        for (int round = 0; round < ROUNDS; round++) {
            List<Response> responses = burst(BURST);
            List<String> ids = admitted(responses);
            assertEquals(MAX_SESSIONS, ids.size(), "round " + round + ": admitted");
            assertEquals(BURST - MAX_SESSIONS, responses.stream().filter(r -> r.statusCode() == 429).count(), "round " + round + ": refused");
            for (String id : ids) {
                given().get("/api/sessions/" + id + "/tables").then().statusCode(200);
            }
            deleteSessions();
        }
    }

    @Test
    void fiftyConcurrentCreatesGiveTenSessionsAndFortyRefusals() throws Exception {
        List<Response> responses = burst(BURST);
        List<String> ids = admitted(responses);
        List<Response> refused = responses.stream().filter(r -> r.statusCode() != 201).toList();

        assertEquals(MAX_SESSIONS, ids.size(), "admitted");
        assertEquals(MAX_SESSIONS, ids.stream().distinct().count(), "distinct ids");
        assertEquals(BURST - MAX_SESSIONS, refused.size(), "refused");
        for (Response r : refused) {
            assertEquals(429, r.statusCode());
            assertEquals("SESSION_LIMIT_EXCEEDED", r.jsonPath().getString("code"));
            long retryAfter = Long.parseLong(r.header("Retry-After"));
            assertTrue(retryAfter >= 5 && retryAfter <= 30, "Retry-After " + retryAfter + " outside 5-30 s");
        }
        selectOneInEach(ids);

        ids.forEach(id -> given().delete("/api/sessions/" + id).then().statusCode(204));
        created.clear();

        List<String> again = admitted(burst(MAX_SESSIONS));
        assertEquals(MAX_SESSIONS, again.size(), "every deleted session's seat admits one create");
        selectOneInEach(again);
        given().post("/api/sessions").then().statusCode(429).body("code", is("SESSION_LIMIT_EXCEEDED"));
    }
}
