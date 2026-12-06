package com.flinksqlfiddle.session;

import com.flinksqlfiddle.flink.FlinkEnvironmentFactory;
import com.flinksqlfiddle.flink.FlinkProperties;
import com.github.benmanes.caffeine.cache.Cache;
import com.github.benmanes.caffeine.cache.Caffeine;
import com.github.benmanes.caffeine.cache.RemovalCause;
import com.github.benmanes.caffeine.cache.Ticker;
import jakarta.annotation.PreDestroy;
import jakarta.enterprise.context.ApplicationScoped;
import jakarta.inject.Inject;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.util.UUID;
import java.util.concurrent.Semaphore;
import java.util.concurrent.ThreadLocalRandom;
import java.util.function.Function;

/**
 * Holds the live sessions and admits new ones against {@code flink.max-sessions}.
 *
 * <p>Admission is atomic (ADR 0011, docs/design/horizontal-scale.md section 4): a create takes a
 * seat from a semaphore of {@code maxSessions} permits before the session exists, and refuses when
 * none is left. Each admitted session gives its seat back exactly once, when it leaves the cache
 * (idle expiry, delete, shutdown), or at once if the create fails before the session is stored.
 * The cache has no size bound, so an admitted session is never evicted to make room.
 */
@ApplicationScoped
public class SessionManager {

    private static final Logger log = LoggerFactory.getLogger(SessionManager.class);

    /**
     * Bounds of the {@code Retry-After} a refused create gets. There is no queue, so the value is a
     * spread, not a promise: refused clients pick different seconds and do not all return at once.
     */
    static final int RETRY_AFTER_MIN_SECONDS = 5;
    static final int RETRY_AFTER_MAX_SECONDS = 30;

    private final Cache<String, FlinkSession> sessions;
    private final Semaphore seats;
    private final Function<String, FlinkSession> newSession;
    private final int maxSessions;

    @Inject
    public SessionManager(FlinkEnvironmentFactory environmentFactory, FlinkProperties flinkProperties) {
        this(environmentFactory, flinkProperties, Ticker.systemTicker());
    }

    SessionManager(FlinkEnvironmentFactory environmentFactory, FlinkProperties flinkProperties, Ticker ticker) {
        this(flinkProperties, ticker, id -> new FlinkSession(id, environmentFactory));
    }

    /** {@code newSession} builds the session for an admitted id; tests pass one that fails. */
    SessionManager(FlinkProperties flinkProperties, Ticker ticker, Function<String, FlinkSession> newSession) {
        this.newSession = newSession;
        this.maxSessions = flinkProperties.maxSessions();
        this.seats = new Semaphore(maxSessions);
        this.sessions = Caffeine.newBuilder()
                .expireAfterAccess(flinkProperties.sessionIdleTimeout())
                .ticker(ticker)
                .executor(Runnable::run) // synchronous removal — session.close() is non-blocking
                .removalListener(this::onRemoval)
                .build();
    }

    /**
     * Caffeine calls this once per entry that leaves the cache. Session ids are fresh UUIDs and
     * never put twice, so REPLACED cannot happen; it would not free a seat if it did, since the
     * key would still hold a session.
     */
    private void onRemoval(String key, FlinkSession session, RemovalCause cause) {
        if (cause == RemovalCause.REPLACED) {
            return;
        }
        try {
            if (session != null) {
                session.close();
            }
        } finally {
            seats.release();
            log.info("Removed session {} (cause={}, {} seats free)", key, cause, seats.availablePermits());
        }
    }

    public String createSession() {
        sessions.cleanUp(); // expire idle sessions first, so their seats are free for this create
        if (!seats.tryAcquire()) {
            log.warn("Session limit exceeded: all {} seats taken", maxSessions);
            throw new SessionLimitExceededException(maxSessions, retryAfterSeconds());
        }
        boolean stored = false;
        try {
            String sessionId = UUID.randomUUID().toString();
            FlinkSession session = newSession.apply(sessionId);
            sessions.put(sessionId, session);
            stored = true;
            log.info("Created session {} ({} seats free)", sessionId, seats.availablePermits());
            return sessionId;
        } finally {
            if (!stored) {
                seats.release(); // the removal listener never sees a session that was not stored
            }
        }
    }

    /** A whole number of seconds between the bounds, uniformly spread. */
    static long retryAfterSeconds() {
        return ThreadLocalRandom.current().nextLong(RETRY_AFTER_MIN_SECONDS, RETRY_AFTER_MAX_SECONDS + 1L);
    }

    public FlinkSession getSession(String sessionId) {
        FlinkSession session = sessions.getIfPresent(sessionId);
        if (session == null) {
            throw new SessionNotFoundException(sessionId);
        }
        log.debug("Accessed session {}", sessionId);
        return session;
    }

    public void deleteSession(String sessionId) {
        sessions.invalidate(sessionId);
        log.info("Deleted session {} ({} seats free)", sessionId, seats.availablePermits());
    }

    public int getActiveSessionCount() {
        sessions.cleanUp();
        return (int) sessions.estimatedSize();
    }

    /** Closes every session on shutdown; each gives its seat back through the removal listener. */
    @PreDestroy
    void closeAll() {
        sessions.invalidateAll();
    }
}
