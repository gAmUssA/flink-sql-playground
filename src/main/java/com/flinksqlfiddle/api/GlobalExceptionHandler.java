package com.flinksqlfiddle.api;

import com.flinksqlfiddle.api.dto.ErrorResponse;
import com.flinksqlfiddle.execution.ExecutionTimeoutException;
import com.flinksqlfiddle.execution.NotExplainableException;
import com.flinksqlfiddle.execution.ObjectNotFoundException;
import com.flinksqlfiddle.execution.StreamingOnlyViewException;
import com.flinksqlfiddle.execution.TableNotFoundException;
import com.flinksqlfiddle.fiddle.FiddleNotFoundException;
import com.flinksqlfiddle.ratelimit.RateLimitedException;
import com.flinksqlfiddle.security.ForbiddenSqlException;
import com.flinksqlfiddle.session.SessionLimitExceededException;
import com.flinksqlfiddle.session.SessionNotFoundException;
import jakarta.validation.ConstraintViolation;
import jakarta.validation.ConstraintViolationException;
import jakarta.ws.rs.WebApplicationException;
import org.jboss.resteasy.reactive.RestResponse;
import org.jboss.resteasy.reactive.server.ServerExceptionMapper;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.util.stream.Collectors;

/**
 * Maps application exceptions to JSON {@link ErrorResponse} bodies with the right HTTP
 * status — the Quarkus REST equivalent of the former Spring {@code @RestControllerAdvice}.
 * Each {@code @ServerExceptionMapper} method handles one exception type; the most specific
 * match wins, so the catch-all {@code RuntimeException} mapper only fires for unmapped errors.
 */
public class GlobalExceptionHandler {

    private static final Logger log = LoggerFactory.getLogger(GlobalExceptionHandler.class);

    @ServerExceptionMapper
    public RestResponse<ErrorResponse> handleForbiddenSql(ForbiddenSqlException e) {
        log.warn("Security violation: {}", e.getMessage());
        return RestResponse.status(RestResponse.Status.FORBIDDEN,
                new ErrorResponse(e.getMessage(), "SECURITY_VIOLATION"));
    }

    @ServerExceptionMapper
    public RestResponse<ErrorResponse> handleSessionNotFound(SessionNotFoundException e) {
        log.warn("Session not found: {}", e.getMessage());
        return RestResponse.status(RestResponse.Status.NOT_FOUND,
                new ErrorResponse(e.getMessage(), "SESSION_NOT_FOUND"));
    }

    @ServerExceptionMapper
    public RestResponse<ErrorResponse> handleFiddleNotFound(FiddleNotFoundException e) {
        log.warn("Fiddle not found: {}", e.getMessage());
        return RestResponse.status(RestResponse.Status.NOT_FOUND,
                new ErrorResponse(e.getMessage(), "FIDDLE_NOT_FOUND"));
    }

    /**
     * Every seat is taken. Status and code are unchanged since before phase 2, so pages loaded
     * earlier keep working; {@code Retry-After} (whole seconds, at least 1) tells a phase 2 client
     * when to try again (ADR 0010 error contract, docs/design/horizontal-scale.md section 4).
     */
    @ServerExceptionMapper
    public RestResponse<ErrorResponse> handleSessionLimitExceeded(SessionLimitExceededException e) {
        log.warn("Session limit exceeded: {} (retry in {}s)", e.getMessage(), e.retryAfterSeconds());
        return RestResponse.ResponseBuilder.<ErrorResponse>create(429)
                .header("Retry-After", Long.toString(Math.max(1, e.retryAfterSeconds())))
                .type(jakarta.ws.rs.core.MediaType.APPLICATION_JSON_TYPE)
                .entity(new ErrorResponse(e.getMessage(), "SESSION_LIMIT_EXCEEDED"))
                .build();
    }

    /**
     * A client used up its rate-limit bucket (ADR 0010). Same shape as SESSION_LIMIT_EXCEEDED,
     * code {@code RATE_LIMITED}, plus {@code Retry-After} in whole seconds, at least 1.
     */
    @ServerExceptionMapper
    public RestResponse<ErrorResponse> handleRateLimited(RateLimitedException e) {
        log.debug("Rate limited: retry in {}s", e.retryAfterSeconds());
        return RestResponse.ResponseBuilder.<ErrorResponse>create(429)
                .header("Retry-After", Long.toString(e.retryAfterSeconds()))
                // Always JSON, whatever the limited route produces (text, NDJSON stream).
                .type(jakarta.ws.rs.core.MediaType.APPLICATION_JSON_TYPE)
                .entity(new ErrorResponse(e.getMessage(), "RATE_LIMITED"))
                .build();
    }

    @ServerExceptionMapper
    public RestResponse<ErrorResponse> handleExecutionTimeout(ExecutionTimeoutException e) {
        log.warn("Execution timeout: {}", e.getMessage());
        // 408 Request Timeout
        return RestResponse.ResponseBuilder.<ErrorResponse>create(408)
                .entity(new ErrorResponse(e.getMessage(), "EXECUTION_TIMEOUT"))
                .build();
    }

    @ServerExceptionMapper
    public RestResponse<ErrorResponse> handleNotExplainable(NotExplainableException e) {
        log.debug("Not explainable: {}", e.getMessage());
        return RestResponse.status(RestResponse.Status.BAD_REQUEST,
                new ErrorResponse(e.getMessage(), e.code()));
    }

    /**
     * A statement names a table the session does not have, typically because the schema was not
     * built yet. A user error: 400, with the table name so the UI can say what to do about it.
     */
    @ServerExceptionMapper
    public RestResponse<ErrorResponse> handleTableNotFound(TableNotFoundException e) {
        log.debug("Table not found: {}", e.table());
        return RestResponse.status(RestResponse.Status.BAD_REQUEST,
                new ErrorResponse(e.getMessage(), "TABLE_NOT_FOUND", e.table(), e.path(), e.suggestion()));
    }

    /**
     * A DROP of a table or view the session does not have, or has as the other kind. A user error:
     * 400, with a code of its own so the UI never offers "Build Schema and run" for it.
     */
    @ServerExceptionMapper
    public RestResponse<ErrorResponse> handleObjectNotFound(ObjectNotFoundException e) {
        log.debug("Drop of a missing object: {}", e.getMessage());
        return RestResponse.status(RestResponse.Status.BAD_REQUEST,
                new ErrorResponse(e.getMessage(), "OBJECT_NOT_FOUND"));
    }

    /** A BATCH statement on a view that reads an unbounded table: it exists in Streaming only. */
    @ServerExceptionMapper
    public RestResponse<ErrorResponse> handleStreamingOnlyView(StreamingOnlyViewException e) {
        log.debug("Streaming-only view in batch: {}", e.view());
        return RestResponse.status(RestResponse.Status.BAD_REQUEST,
                new ErrorResponse(e.getMessage(), "STREAMING_ONLY_VIEW", e.view(), null, null));
    }

    @ServerExceptionMapper
    public RestResponse<ErrorResponse> handleValidation(ConstraintViolationException e) {
        String message = e.getConstraintViolations().stream()
                .map(GlobalExceptionHandler::formatViolation)
                .collect(Collectors.joining("; "));
        log.warn("Validation error: {}", message);
        return RestResponse.status(RestResponse.Status.BAD_REQUEST,
                new ErrorResponse(message, "VALIDATION_ERROR"));
    }

    @ServerExceptionMapper
    public RestResponse<ErrorResponse> handleRuntime(RuntimeException e) {
        // Preserve framework-generated responses (404 for unknown routes, 405, etc.)
        // rather than masking them as 500s — WebApplicationException carries its own status.
        if (e instanceof WebApplicationException wae) {
            int status = wae.getResponse().getStatus();
            return RestResponse.ResponseBuilder.<ErrorResponse>create(status)
                    .entity(new ErrorResponse(e.getMessage(), "ERROR"))
                    .build();
        }
        log.error("Unexpected error: {}", e.getMessage(), e);
        return RestResponse.status(RestResponse.Status.INTERNAL_SERVER_ERROR,
                new ErrorResponse(e.getMessage(), "INTERNAL_ERROR"));
    }

    private static String formatViolation(ConstraintViolation<?> v) {
        String path = v.getPropertyPath().toString();
        // Keep only the leaf field name (e.g. "execute.request.sql" -> "sql").
        int lastDot = path.lastIndexOf('.');
        String field = lastDot >= 0 ? path.substring(lastDot + 1) : path;
        return field + ": " + v.getMessage();
    }
}
