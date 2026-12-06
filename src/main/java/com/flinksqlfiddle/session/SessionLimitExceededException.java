package com.flinksqlfiddle.session;

/**
 * Every seat is taken. Mapped to 429 {@code SESSION_LIMIT_EXCEEDED} with {@code Retry-After}
 * (ADR 0010 error contract, docs/design/horizontal-scale.md section 4).
 */
public class SessionLimitExceededException extends RuntimeException {

    private final long retryAfterSeconds;

    public SessionLimitExceededException(int limit, long retryAfterSeconds) {
        super("Maximum number of concurrent sessions (" + limit + ") reached");
        this.retryAfterSeconds = retryAfterSeconds;
    }

    /** When the client may try again, in whole seconds. */
    public long retryAfterSeconds() {
        return retryAfterSeconds;
    }
}
