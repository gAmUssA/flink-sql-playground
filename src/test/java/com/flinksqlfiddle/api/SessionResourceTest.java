package com.flinksqlfiddle.api;

import com.flinksqlfiddle.execution.ColumnInfo;
import com.flinksqlfiddle.execution.TableInfo;
import com.flinksqlfiddle.execution.SqlExecutionService;
import com.flinksqlfiddle.session.FlinkSession;
import com.flinksqlfiddle.session.SessionLimitExceededException;
import com.flinksqlfiddle.session.SessionManager;
import com.flinksqlfiddle.session.SessionNotFoundException;
import io.quarkus.test.InjectMock;
import io.quarkus.test.junit.QuarkusTest;
import io.restassured.http.ContentType;
import org.junit.jupiter.api.Test;

import java.util.List;

import static io.restassured.RestAssured.given;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.emptyOrNullString;
import static org.hamcrest.Matchers.is;
import static org.hamcrest.Matchers.nullValue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@QuarkusTest
class SessionResourceTest {

    @InjectMock
    SessionManager sessionManager;

    @InjectMock
    SqlExecutionService executionService;

    @Test
    void createSessionReturns201() {
        when(sessionManager.createSession()).thenReturn("abc-123");

        given().when().post("/api/sessions")
                .then().statusCode(201)
                .body("sessionId", is("abc-123"));
    }

    /** Phase 2 accepts placement=remote and ignores it: a local session, no apiBase. */
    @Test
    void placementRemoteIsAcceptedAndIgnored() {
        when(sessionManager.createSession()).thenReturn("abc-123");

        given().when().post("/api/sessions?placement=remote")
                .then().statusCode(201)
                .body("sessionId", is("abc-123"))
                .body("apiBase", nullValue());
        verify(sessionManager, times(1)).createSession();
    }

    /**
     * The "full" contract old and new clients rely on (ADR 0010, docs/design/horizontal-scale.md
     * section 4): 429, code SESSION_LIMIT_EXCEEDED, a body of exactly {error, code}, JSON, and a
     * Retry-After in whole seconds.
     */
    @Test
    void createSessionLimitExceededReturns429WithRetryAfter() {
        when(sessionManager.createSession()).thenThrow(new SessionLimitExceededException(5, 17));

        given().when().post("/api/sessions")
                .then().statusCode(429)
                .contentType(ContentType.JSON)
                .header("Retry-After", "17")
                .body("size()", is(2))
                .body("code", is("SESSION_LIMIT_EXCEEDED"))
                .body("error", is("Maximum number of concurrent sessions (5) reached"));
    }

    @Test
    void retryAfterIsAtLeastOneSecond() {
        when(sessionManager.createSession()).thenThrow(new SessionLimitExceededException(5, 0));

        given().when().post("/api/sessions")
                .then().statusCode(429)
                .header("Retry-After", "1");
    }

    /** A page on another origin (the Pages SPA) can read Retry-After only if CORS exposes it. */
    @Test
    void crossOriginCallersCanReadRetryAfter() {
        when(sessionManager.createSession()).thenThrow(new SessionLimitExceededException(5, 12));

        given().header("Origin", "https://gamussa.github.io").when().post("/api/sessions")
                .then().statusCode(429)
                .header("Access-Control-Allow-Origin", "https://gamussa.github.io")
                .header("Access-Control-Expose-Headers", containsString("Retry-After"))
                .header("Retry-After", "12");
    }

    @Test
    void listTablesReturnsTableInfo() {
        FlinkSession session = mock(FlinkSession.class);
        when(sessionManager.getSession("s1")).thenReturn(session);

        List<TableInfo> tables = List.of(
                new TableInfo("orders", List.of(
                        new ColumnInfo("id", "INT"),
                        new ColumnInfo("amount", "DOUBLE")
                ))
        );
        when(executionService.listTables(session)).thenReturn(tables);

        given().when().get("/api/sessions/s1/tables")
                .then().statusCode(200)
                .body("tables[0].name", is("orders"))
                .body("tables[0].columns[0].name", is("id"))
                .body("tables[0].columns[1].type", is("DOUBLE"));
    }

    @Test
    void listTablesSessionNotFoundReturns404() {
        when(sessionManager.getSession("unknown"))
                .thenThrow(new SessionNotFoundException("unknown"));

        given().when().get("/api/sessions/unknown/tables")
                .then().statusCode(404)
                .body("code", is("SESSION_NOT_FOUND"));
    }

    @Test
    void deleteSessionReturns204() {
        given().when().delete("/api/sessions/s1")
                .then().statusCode(204)
                .body(emptyOrNullString());
    }
}
