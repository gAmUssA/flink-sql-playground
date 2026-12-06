# Admission control UX: waking, full, gave up, rate limited, seat found

Status: proposed design for phase 2 of the horizontal-scale plan (bean `flink-sql-playground-57aq`,
`docs/design/horizontal-scale.md` section 4). Date: 2026-12-06. A developer builds it in `js/app.js`,
`css/style.css` and `css/embed.css`; this document changes no production file.

Artefacts beside this file:

- `admission-ux/prototype.html`: every state for the SPA and the embed, three themes, six accents, a
  live countdown. Open it in a browser. It copies the real tokens and links no production file.
- `admission-ux/sheet-{spa,embed}-{cobalt,nebula,carbon}.png`: every state, frozen (countdown at 12 s).
- `admission-ux/capture.mjs`: rebuilds the PNGs and measures contrast with `src/test/e2e/contrast.js`.

The audience is a conference room: 30 to 50 people press Run in the same minute and some wait. The wait
must be calm (no red, no alarms while nothing is wrong), honest (a real countdown to the next try, a
visible budget, no fake queue position) and must never lose what the user typed (the editors stay
editable in every state; no state clears or reloads them).

## 1. Server answers and the events they raise

The client decides on the body `code` first and on the HTTP status only when there is no code.
Bean 57aq keeps "full" as `429 SESSION_LIMIT_EXCEEDED` so old clients still understand it, while the
brief and section 4 of the scale design name `503 CAPACITY_FULL`. Both map to the same event, so the
client works whichever the server ships.

| Answer to `POST /api/sessions` | Event | Delay before the next try |
|---|---|---|
| 2xx | `success` | none |
| 429 `SESSION_LIMIT_EXCEEDED`, or 503 `CAPACITY_FULL` | `full` | `Retry-After`, else 10 s |
| 429 `RATE_LIMITED` | `rateLimited` | `Retry-After`, else 10 s |
| 503 `CAPACITY_WAKING` | `waking` | `Retry-After`, else 3 s |
| 502, 503 or 504 with no JSON code; fetch `TypeError` (network error, CORS-less 502); attempt timeout (10 s, as today) | `networkWhileWaking` | 5 s (today's `WAKE_PAUSE_MS`) |
| anything else (400, 500 with a code) | `failed` | none: today's error path, unchanged |

Rules for the delay, one place in the code:

- Parse `Retry-After` as whole seconds; ignore an HTTP-date or garbage and use the default.
  The header is only readable cross-origin once the server lists it in `exposed-headers` (bean 57aq).
- Clamp to 1–60 s, then add jitter: `delay × (1 + random 0–0.2)`. The server already jitters; the
  client's own share keeps 50 tabs that got the same header from retrying in the same second.
- **One budget per wait: 180 s from the first answer that was not a success.** Waking and full share it.
  The countdown never runs past the budget: the last try is moved to the budget's end. With less than
  1 s left, the event is `budgetExhausted`.
- **Waking alone stops sooner: 90 s.** If no answer in the wait carried a JSON code (only network
  errors, time-outs and code-less 5xx) for 90 s, the event is `budgetExhausted` with the "did not wake"
  copy. A backend that is unreachable (offline laptop, wrong `API_BASE`) must not read "Waking up…" for
  three minutes; 90 s is a little more than today's embed loop (about 80 s) and far above a real wake (≤ 5 s).
- A `rateLimited` whose `Retry-After` is longer than the budget left raises `budgetExhausted` at once
  (with the rate-limit copy, section 3.4): waiting a known 20 minutes in front of the user is not honest.
- In Full or Rate limited, a `networkWhileWaking` answer keeps the current state and its copy (the
  copy must not flap between "full" and "waking" on one dropped packet). It only enters Waking from
  Idle or Waking.
- The SPA's existing load-time `createSession()` (`app.js:1998`) and the embed's `createSessionWithRetry()`
  become the same loop. The embed's `WAKE_ATTEMPTS = 8` is replaced by the 180 s budget.

## 2. State machine

`pending` is orthogonal to the state: `none`, `run` or `build` (Run or Build Schema pressed while
there is no session). The SPA starts a wait at page load with `pending = none`; the embed starts one
only from Run, so its `pending` is always `run`.

```mermaid
stateDiagram-v2
    [*] --> Idle
    Idle --> Trying: page load (SPA) / Run / Build Schema / Try again
    state Trying <<choice>>
    Trying --> Ready: success
    Trying --> Waking: waking (503 CAPACITY_WAKING) / network error while waking
    Trying --> Full: full (429 SESSION_LIMIT_EXCEEDED or 503 CAPACITY_FULL) + Retry-After
    Trying --> RateLimited: 429 RATE_LIMITED + Retry-After
    Trying --> Failed: other error

    Waking --> Trying: delay elapsed
    Full --> Trying: delay elapsed
    RateLimited --> Trying: delay elapsed

    Waking --> Idle: cancel
    Full --> Idle: cancel
    RateLimited --> Idle: cancel

    Waking --> GaveUp: budget exhausted
    Full --> GaveUp: budget exhausted
    RateLimited --> GaveUp: budget exhausted (or Retry-After beyond the budget)

    GaveUp --> Trying: Try again / Run
    Ready --> SeatFound: success after a wait (pending = run or build)
    SeatFound --> Ready: first result, row, error or Stop
    Ready --> [*]
    Failed --> Idle: today's error path
```

Notes for the implementation:

- `Trying` is a request in flight. While it is in flight inside a wait, the card stays on its state
  and the countdown reads "Trying now…".
- `success` with `pending = none` after a wait (SPA only) goes to Ready with a quiet confirmation
  (section 3.5) and no SeatFound card hold.
- `success` with `pending = run` runs the query the editor holds **at that moment**, not the text at
  the time Run was pressed: the user was told to keep editing. `pending = build` builds the schema and
  stops, as Build Schema does today.
- Cancel clears `pending`, stops the timer and aborts an in-flight attempt (`AbortController`).
  Nothing else changes: the editors and the results stay as they are.
- Leaving or hiding the tab does not pause the budget. Timers may be throttled in a hidden tab; the
  next try then simply runs late. No extra handling.

## 3. The states

Shared component: the results area shows a **waiting card** built on the existing empty state
(`emptyState()` / `.rv-empty`), with the extra classes `.adm` and `is-wake | is-wait | is-stop |
is-done`. It replaces the active tab's content (Table, Changelog, Throughput, Job Graph, Timeline), as
`embedWaking` does today. The toolbar status pill (SPA desktop), the phone status bar (SPA phones) and
the footer status (embed) carry one short sentence per state; that sentence is what screen readers hear.
No toasts: the app has none and the results area is where people look after pressing Run.

Run button states (both surfaces):

| State | `pending` | Run button | Pressing it | Mod-Enter in the editor |
|---|---|---|---|---|
| Idle, Ready | — | "Run Query", play icon | runs (or starts a wait) | runs |
| Waking, Full, Rate limited | `none` (SPA load) | "Run Query" | sets `pending = run`; button turns into Cancel | same as pressing Run |
| Waking, Full, Rate limited | `run` or `build` | **"Cancel"**, x icon, `.btn.run.is-waiting` (solid `--surface-2`, `--text`, `--border-strong`) | cancels the wait | **no-op** (never cancels; cancelling needs the visible button) |
| A Run's or a build's wait, before any answer and in its first second | `run` or `build` | "Run Query", `aria-disabled="true"` | ignored (the wait is not real yet) | ignored |
| Embed, schema build after the seat | — | "Run Query", `aria-disabled="true"` | ignored (the build runs; the query follows it) | ignored |
| GaveUp | — | "Run Query" | same as Try again | same |
| SeatFound | `run` | "Stop" (today's `.is-running`) | stops the query | — |

The button stays enabled and focusable in every state. The embed's `btn.disabled = true` in
`embedPrepare()` goes away: a disabled button drops keyboard focus, and the user needs Cancel there.
Build Schema (SPA) behaves like Run while waiting: it sets `pending = build`, and Run then shows Cancel.

### 3.1 Waking

| | SPA | Embed |
|---|---|---|
| Status sentence | Waking up the Flink cluster… *(unchanged)* | Waking up the Flink cluster… *(unchanged)* |
| Card label | Waking up the Flink cluster… *(unchanged)* | same |
| Card hint | This usually takes a few seconds. Keep writing; nothing you type is lost. | This usually takes a few seconds. |
| After 15 s: status | Still waking up the Flink cluster… | same |
| After 15 s: hint | Taking longer than usual. Still trying; your SQL stays here. | Taking longer than usual. Still trying. |
| After 15 s: meta line | Waiting 0:16 · stops after 1:30 | same |

- The hint today says "takes up to half a minute". Production wakes in about 3.7 s (4.8 s worst,
  scale design section 8), so "a few seconds" is honest, and the 15 s escalation covers a slow wake.
- Icon `clock`, colour `--text-3` (unchanged). Status dot: today's `st-compiling` (amber pulse).
  Status bar state badge (SPA): "waking", `.sb-state.st-waiting`.
- SPA at page load: the card shows only if the wake lasts longer than 1 s (no flash on a warm
  server). The status sentence is set at once, as today.
- `aria-busy="true"` on `#results-container` while waking (today's behaviour).
- The meta line shows the budget the wait is on: 1:30 while only network errors, time-outs and code-less
  502/503/504 have come back (the waking-only cap), 3:00 once any answer carried a JSON code
  (`CAPACITY_WAKING` included).

### 3.2 Full, waiting for a seat

| | SPA, Run pressed | SPA, no Run yet (page load) | Embed |
|---|---|---|---|
| Status sentence | Every seat is taken. Waiting for one… | Every seat is taken. Trying again by itself. | Every seat is taken. Waiting for one… |
| Card label | Every seat is taken | Every seat is taken | Every seat is taken |
| Card hint | Your query runs by itself as soon as a seat frees up. Keep editing meanwhile. | We keep trying. Write your SQL meanwhile: press Run and it starts as soon as a seat frees up. | Your query runs by itself when a seat frees up. |
| Countdown chip | Next try in 12 s → … → Trying now… | same | same |
| Meta line | Waiting 0:48 · stops after 3:00 | same | same |
| Card button | none (Run is Cancel) | "Stop trying" (ghost, x icon) | none (Run is Cancel) |

With Build Schema pending (SPA only), the status sentence is the "Run pressed" one and the card hint
is "Your schema builds by itself as soon as a seat frees up."

- No queue position: there is no server queue (scale design section 4). The countdown is the time to
  the next try, rounded up to whole seconds; the meta line shows the time waited so far and the budget.
- Icon `hourglass` (new, `<path d="M6 2h12M6 22h12M7 2v3.5a5 5 0 0 0 10 0V2M7 22v-3.5a5 5 0 0 1 10 0V22"/>`),
  colour `--op-uu` (amber, the playground's "pending update" colour), tile border
  `color-mix(in oklab, var(--op-uu) 40%, var(--border))`. Status dot `.st-waiting` (amber `--op-uu`, slow
  pulse); status bar badge "waiting".
- Countdown chip: `--mono` 12 px, `--text-2` on solid `--surface-2`, number in `--text` 600, tabular
  numerals. Under it a 120 × 3 px bar: track `--border-2`, fill `--op-uu`, drains over the delay.
- "Stop trying" cancels the background retries (→ Idle, status "Stopped waiting. Press Run to try
  again."). It exists only when no Run is pending, so there is one cancel control at any time.

### 3.3 Gave up

| | SPA | Embed |
|---|---|---|
| After full: status | No seat freed up. Press Run to try again. | same |
| After full: label / hint | No seat freed up / We tried for 3 minutes. Your SQL is still here. Try again now, or in a few minutes. | No seat freed up / We tried for 3 minutes. Your SQL is still here. |
| After waking only: status | The Flink cluster did not wake up. Press Run to try again. *(unchanged string)* | same |
| After waking only: label / hint | The Flink cluster did not wake up / Your SQL is still here. Try again in a moment. | same |
| Button | "Try again" (outline, `refresh` icon: `<path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/>`) | same |

- The variant follows the **last** cause: any full or rate-limit answer during the wait makes it the
  "no seat" variant; only waking answers make it the "did not wake" variant.
- Icon `info`, colour `--text-2`, no red: nobody did anything wrong. Status dot grey (no `st-*`
  colour, add `.st-stopped` as the default dot) for "no seat"; the "did not wake" variant keeps today's
  `st-error`. Badge "no seat" / "error"; a rate-limit give-up (section 3.4) reads "rate limited", grey dot.
- Try again starts a new wait with a fresh budget and **keeps the `pending` the last wait had**: after a
  page-load wait in the SPA (`pending = none`) it does not run a query nobody asked for. Run starts a new
  wait with `pending = run`.

### 3.4 Rate limited (`429 RATE_LIMITED`, ADR 0010)

Same look and behaviour as Full (hourglass, amber, countdown, auto-retry within the budget). Only the
copy differs:

| | SPA | Embed |
|---|---|---|
| Status sentence | Too many requests. Retrying by itself… | same |
| Card label | Too many requests | same |
| Card hint, Run pending | Many requests came from your network at once (a shared Wi-Fi does that). Your query runs by itself in a moment. | Your network sent many requests at once. Your query runs by itself in a moment. |
| Card hint, nothing pending (SPA page load) | Many requests came from your network at once (a shared Wi-Fi does that). We keep trying; press Run and it starts as soon as we get in. | — |
| Card hint, Build Schema pending | Many requests came from your network at once (a shared Wi-Fi does that). Your schema builds by itself in a moment. | — |
| Retry-After beyond the budget: status / hint | Too many requests. Try again in 25 min. / Too many requests came from your network. Try again in 25 min; your SQL stays here. | same |
| Retry-After beyond the budget: badge | rate limited (grey dot, `st-stopped`) | — (the embed has no status bar) |

Bean 57aq's matrix calls this state "Slow down"; the design uses "Too many requests" instead,
because at a workshop the person reading it did nothing fast: the room's shared IP did.

### 3.5 Seat found after waiting

- With a Run pending: the card turns into **Seat found** / "Running your query…", icon `check`
  (`<path d="M20 6L9 17l-5-5"/>`, new) in `--op-i` (green), with a 220 ms scale-in. The status
  sentence is "Seat found. Running your query…" and **replaces** the first "Compiling plan…" of that
  run (one flag, `seatJustGranted`, read once by `runBatchQuery` / `runStreamingQuery`). The card stays
  until the first result, row, error or Stop replaces it, which is the normal compile time: no
  artificial hold, no delay added to the results.
- With no Run pending (SPA at load): status "Seat found. Session ready.", status dot `st-ready`, and
  the results area goes back to its normal empty state. No card.
- If the wait lasted less than 2 s (a fast wake), skip the "Seat found" wording entirely and run as
  today: the confirmation is for people who waited.

### 3.6 Cancelled

Back to Idle: the normal empty state, status "Stopped waiting. Press Run to try again.", dot `st-ready`.

## 4. Screen readers, focus and keyboard

**One live region per layout, existing elements only:**

- Embed: `#tb-status` already has `role="status" aria-live="polite"`. Keep.
- SPA phones: `#sb-phone-status` already has `aria-live="polite"`. Keep.
- SPA desktop: `#tb-status` has none today. Add `role="status"` (polite, atomic). It is hidden with
  `display: none` on phones, so a phone hears only `#sb-phone-status`. This makes desktop announce the
  other status sentences too ("Compiling plan…", "12 rows in 30ms"), as phones and the embed already do.

**What is announced and how often:**

- `setStatus()` is called **once on entering a state**, with the sentence from section 3, and never
  with a number that ticks. No countdown, no elapsed time ever goes into `#status-text`.
- Reminders: in Waking after 15 s ("Still waking up the Flink cluster…"), and in Full or Rate limited
  once per 60 s ("Still waiting for a seat."). At most one announcement a minute. A reminder is not a
  state: the retry after it, with the same answer, announces nothing (it does not repeat the state
  sentence).
- The countdown chip and the meta line are `aria-hidden="true"`. They update every second for sighted
  users only.
- A retry that comes back with the same state announces nothing.
- The card is `role="group"` with `aria-labelledby` its label. It is not a live region (that would
  double the status announcement).

**Focus:**

- Entering any waiting state never moves focus: the user may be typing in the editor.
- When the control that has focus disappears (Cancel when the seat comes, "Stop trying", "Try again"),
  move focus to the Run button. `GaveUp` reached while focus is on Cancel or on "Stop trying" moves it
  to "Try again".
- A redraw of the card (Full turning into Rate limited, a second render after a give-up) keeps focus on
  the same button when the new card has it.
- Use `aria-disabled`, never `disabled`, on any button that is busy, as the not-found card already does.
  Run Query carries it while a press is ignored (the table in section 3).
- The toolbar pill (`#tb-status`) truncates a long sentence at 1280 px; its `title` carries the whole
  sentence.

**Keyboard:** every control is a native `<button>` (Enter and Space). Tab order follows the DOM: Run
(Cancel) → toolbar → result tabs → card button. Esc does nothing new (it already closes popovers and the maximized
panel; overloading it to cancel a wait would cancel by accident). Touch targets: 44 px on
`pointer: coarse` (existing rule pattern).

## 5. Motion

| Element | Motion | `prefers-reduced-motion: reduce` |
|---|---|---|
| Status dot `.st-waiting` | opacity pulse, 1.6 s ease-in-out | static dot |
| Status dot `.st-compiling` (existing) | 1 s pulse | static dot (new: today it ignores the preference) |
| Card icon tile, waking and waiting | border "breathes" between amber 40 % and `--border`, 2.4 s | static border |
| Countdown bar | `scaleX(1 → 0)` linear over the delay (`--adm-dur`), restarts per try | hidden; the text countdown remains (text change, not motion) |
| Seat found icon | scale 0.9 → 1 and fade, 220 ms | none |

Only transform and opacity animate; nothing moves the layout. The card's text never animates.

The reduced-motion rule has to be as specific as the rules that start the motion
(`.adm.is-wait .rv-empty-ic`, `.adm.is-wake .rv-empty-ic`, `.adm.is-done .rv-empty-ic`); a shorter
selector such as `.adm .rv-empty-ic` loses to them and the tile keeps moving.

## 6. CSS and markup to add

The block between `PROPOSED` markers in `admission-ux/prototype.html` is the CSS to copy into
`style.css` (classes `.adm`, `.adm-next`, `.adm-next-txt`, `.adm-bar`, `.adm-meta`, `.st-waiting`,
`.sb-state.st-waiting`, `.btn.run.is-waiting`, the embed sizing and the reduced-motion rules). Notes:

- `.adm` grows past the pane (`height: auto; min-height: 100%`, like `.rv-nf`), so a short results
  pane scrolls instead of clipping the label.
- `.results-body { container-type: size }` with `@container (max-height: 210px)` hides the icon and
  the meta line in a short pane (embed with Schema open, phone held sideways). Check that the size
  containment does not change the results pane's layout; if it does, use `@media (max-height: 560px)`
  inside `embed.css` instead.
- `@container (max-height: 120px)` also hides the card hint (a very short embed): the label, the
  countdown and the button stay.
- Embed icon tile 40 px instead of 56 px.
- No new colour: amber `--op-uu`, green `--op-i`, and the text tokens. `--accent` is not used for
  any new text (it is user-selectable).

Markup of the card (escape every string, as `emptyState()` does):

```html
<div class="rv-empty adm is-wait" role="group" aria-labelledby="adm-label">
  <div class="rv-empty-ic"><!-- hourglass svg, aria-hidden --></div>
  <p class="rv-empty-label" id="adm-label">Every seat is taken</p>
  <span class="rv-empty-hint">Your query runs by itself when a seat frees up.</span>
  <div class="adm-next" aria-hidden="true">
    <span class="adm-next-txt">Next try in <b>12 s</b></span>
    <span class="adm-bar"><i style="--adm-dur:12s"></i></span>
  </div>
  <span class="adm-meta" aria-hidden="true">Waiting 0:48 · stops after 3:00</span>
</div>
```

Update only the text nodes each second (`b` and `.adm-meta`), not the whole card: re-rendering would
restart the bar animation and lose focus on "Stop trying".

## 7. Contrast

Every new text/background pair, measured as rendered by `measureContrast()` from
`src/test/e2e/contrast.js` on the prototype, the lowest ratio over both surfaces, every state and all six
accent swatches (1656 measurements):

| Text (token on background) | cobalt | nebula | carbon |
|---|---|---|---|
| Card label (`--text` on `--bg-1`) | 15.74 | 16.47 | 17.73 |
| Card hint (`--text-2` on `--bg-1`) | 6.40 | 8.22 | 7.78 |
| Countdown chip (`--text-2` on `--surface-2`) | 6.40 | 7.51 | 7.15 |
| Countdown number (`--text` on `--surface-2`) | 15.74 | 15.04 | 16.31 |
| Meta line (`--text-3` on `--bg-1`) | 4.78 | 5.30 | 5.22 |
| Stop trying (`--text-2` on transparent over `--bg-1`) | 6.40 | 8.22 | 7.78 |
| Try again (`--text` on `--surface-2`) | 15.74 | 15.04 | 16.31 |
| Run as Cancel (`--text` on `--surface-2`) | 15.74 | 15.04 | 16.31 |
| Status sentence (`--text-2` on toolbar / footer) | 6.48 | 8.16 | 7.75 |
| Status bar badge "waiting" (`--text-3` on accent-tinted status bar) | 4.71 | 4.55 | 4.54 |

All pass 4.5:1. The tightest, the status bar badge, is today's `--text-3` on the status bar and
depends on the accent swatch; the new "waiting" text adds no new colour there. New text sits on solid
`background-color`, never on the Run button's gradient or a backdrop filter, so the e2e method measures
what is on screen. Rerun: `node docs/design/admission-ux/capture.mjs` (exits 1 under 4.5:1).

## 8. Strings and tests the developer changes

| Where | Today | New |
|---|---|---|
| `app.js` `renderActiveView()` waking hint | The first run after a quiet spell takes up to half a minute. | This usually takes a few seconds. (embed) / longer SPA variant |
| `app.js` `createSession()` 429 | Session limit reached — try later | the Full or Rate limited state, by `code` |
| `app.js` SPA non-2xx at load | Failed to create session | the matching state |
| Kept as is, asserted by `embed.spec.js` | Waking up the Flink cluster… ; The Flink cluster did not wake up. Press Run to try again. | unchanged |

A grep of `src/test/e2e/` finds no assertion on "Session limit reached", "Failed to create session",
"No active session" or a disabled Run button, so removing `btn.disabled` and those strings breaks no
existing test. `embed.spec.js` (lines 176–208, 379–387) keeps passing on the waking strings; its "did not wake" test
waits through `WAKE_ATTEMPTS × EMBED_WAKE_PAUSE_MS` today and needs a budget override
(`window.ADMISSION_BUDGET_MS`, like `EMBED_WAKE_PAUSE_MS`) once the budget replaces the attempt count.
New Playwright tests (bean 57aq) should assert: the status text is unchanged across countdown ticks,
the Run button keeps focus and reads Cancel, Mod-Enter does not cancel, the query that runs is the
editor's text at seat time, and `contrast.js` on the Full, Gave up and Seat found cards in all themes.

## 9. Open questions for the developer

1. Which status does the server ship for "full": 429 `SESSION_LIMIT_EXCEEDED` (bean 57aq) or 503
   `CAPACITY_FULL` (brief, scale design)? The client handles both; the tests should stub both.

   **Answer (phase 2):** 429 `SESSION_LIMIT_EXCEEDED` with `Retry-After` (5-30 s), per bean 57aq. The
   client classifies by the body's `code` first, so a 503 `CAPACITY_FULL` reads as Full too
   (`src/test/js/admission.test.js`).
2. `RATE_LIMITED` is keyed by client IP (ADR 0010). A conference room behind one NAT shares one IP, so
   a tight session-create limit would rate-limit the whole room at once. Size that tier for 50 users on
   one IP, or the "Too many requests" state becomes the common one.

   **Answer (phase 2):** no endpoint is rate-limited today. The proposed create tier (bean on62, 5 a
   minute per IP) would refuse about 40 of a 50-person room's first 50 creates, before the seat cap;
   the proposed execute tier (bean weay, 30 a minute per IP) would pass about 60 of the 120-150 runs
   and plans 30 seated people send. Both tiers need sizing for a room behind one IP before they ship.
3. `container-type: size` on `.results-body`: confirm it changes nothing in the existing layout tests
   (`desktop.spec.js`, `landscape.spec.js`), or fall back to the media query in section 6.

   **Answer (phase 2):** kept. The desktop, landscape, mobile and embed suites pass with it, and the
   screenshots match.
4. Should the SPA keep warming (`warmUp()`) right after a seat is granted at load? It runs two probe
   queries on a seat that was just scarce; harmless, but it holds the seat busier for a second.

   **Answer (phase 2):** no. After a wait that saw a Full or Rate limited answer the SPA skips
   `warmUp()`; after a fast or waking-only seat it warms up as before.
