# AGENTS.md

Notes for coding agents working in this repo. Read this before you build, test, bump
dependencies or deploy. It records what earlier sessions had to figure out the hard way.

Deeper docs: `docs/ARCHITECTURE.md` (system design, packages, test layers),
`docs/STARTUP.md` (cold start), `docs/adr/` (shared MiniCluster, AOT cache, CodeMirror,
job graph from EXPLAIN, watermark timeline probe, preset event-time contract, dimension views),
`DEPLOY.md` (Railway, Supabase, Fly, VPS).

## What this is

A browser playground for Flink SQL. Quarkus 3 backend (Java 25) embeds one shared Flink
MiniCluster and runs user SQL per session. The frontend is a static SPA in
`src/main/resources/META-INF/resources/` with a CodeMirror 6 editor bundled from
`src/main/frontend/` by esbuild. A custom `faker` connector (DataFaker) lives in
`com.flinksqlfiddle.faker`.

## Toolchain

- **JDK 25 to build, not only to run.** Quarkus augmentation runs in the Gradle JVM and loads
  the compiled Java 25 classes. Gradle 9 wrapper; use `./gradlew`.
- **Node 22.19+** (Node 22 LTS line, same as CI and the Dockerfile). Run `npm ci` before any
  Gradle build: `processResources` depends on `bundleEditor`, which shells out to
  `node scripts/build-editor.js`.
- `src/main/resources/META-INF/resources/js/editor.bundle.js` is generated and gitignored.
  If the editor looks stale, rebuild it with `npm run build:editor`.
- npm 11 may warn that esbuild's postinstall was not approved. The bundle still builds;
  ignore it unless `build-editor.js` fails.

## Build and test

```bash
npm ci
./gradlew test        # fast JVM tests (excludes tag "smoke")
./gradlew smokeTest   # Flink MiniCluster tests, slow, sequential, -Xmx1g
./gradlew jsTest      # node --test on src/test/js/*.test.js
./gradlew build       # compile + test + check (check pulls in smokeTest and jsTest)

npx playwright install chromium webkit
npx playwright test   # browser tests, static server + stubbed API, no backend
```

- Browser tests serve on port 8790 and **reuse** a server already listening there unless
  `CI` is set. In a second checkout or a worktree, set `E2E_PORT=87xx`, or you will test the
  other checkout's files. Use `CI=1 npx playwright test` for a clean run.
- Playwright projects cover upright phones, sideways phones (`landscape.spec.js`), desktop and
  editor tests in Chromium and WebKit. Six WebKit safe-area skips are expected.
- **CI (Linux) is the reference for layout tests.** On macOS, three Chromium tests fail even
  on a clean `main` (checked at 2f55d51, Nov 2026): `desktop.spec.js` "column filter stays
  inside a 1280x1100 window", `mobile.spec.js` "every changelog row can be scrolled into view
  whole", `landscape.spec.js` "at 568x320, the changelog shows whole rows". Before you treat a
  local failure as a regression, run the same test on `main` (`git worktree add`). Running
  several Playwright suites at once on one machine also makes WebKit landscape tests flaky.
- The e2e suite enforces 4.5:1 text contrast (`src/test/e2e/contrast.js`). Any color change
  must keep it.
- Lighthouse (CI thresholds): `node scripts/serve-static.js 8790 &` then
  `node scripts/lighthouse-check.js http://127.0.0.1:8790/ accessibility=95 performance=85 transfer-kb=400`.
  The script runs Lighthouse 3 times per URL and scores the median; the JSON `runs` key shows each run.
  `embed.html` is checked at `performance=80`, not 85: its score sits near 82, a few points under the
  index page, and the median of 3 runs alone does not close that gap. Bean `flink-sql-playground-ztp3`
  trims what embed mode loads and then raises the embed threshold back to 85.
- Load test (not in CI; beans 483m, zd23): start the built jar the way a small box runs it, then run
  `npm run load-test -- <url> <users> [rounds] [--pid=<server pid>] [--hold-streams=<seconds>]`:

  ```bash
  ./gradlew quarkusBuild
  FLINK_MAX_SESSIONS=40 java -XX:ActiveProcessorCount=4 -Xmx2048m -jar build/quarkus-app/quarkus-run.jar &
  npm run load-test -- http://localhost:9090 32 3 --pid=$!
  ```

  Each user creates a session and runs DDL, a batch query and a bounded streaming query per round.
  The users start together and run concurrently, each sending its next request when the previous
  one is answered, so they drift apart over the rounds. The thresholds are constants at the top of `scripts/load-test.mjs`: no failed
  request (a `408 EXECUTION_TIMEOUT` or a stream error frame counts) and a batch p95 of at most
  5000 ms. A breach exits 1 and lists itself on stderr; a usage error exits 2. stdout is one JSON
  line: per request kind `n` (successful requests) and `p50`/`p95`/`max` in ms; `errors` keyed
  `kind:reason`; `breaches` and `pass`. `--pid` adds `serverRssMiB` (`start`, `peak`, `end` in MiB,
  read with `ps`). `--hold-streams=N` (at most 90) then keeps one unbounded faker stream per user open
  for N seconds and cancels it. `hold.started` is false, and the run fails, when a held stream does
  not start within 60 s; with `--pid`, `hold.idleCores`, `heldCores` and `coresPerStream`
  give the CPU per running stream. Keep `-XX:ActiveProcessorCount`: the common ForkJoinPool is
  sized from it, and the stall of bean 483m showed only with a small pool. `QUARKUS_HTTP_PORT`
  moves the server off 9090.
- Never block on the common ForkJoinPool in code that submits Flink jobs (a `thenApplyAsync` with no
  executor runs there): Flink's JobMaster creation needs a task on that pool, so blocked waits there
  starve the jobs they wait for (bean 483m, `SharedClusterExecutor`). `smokeTest` pins the pool to
  2 workers so `SubmissionBurstSmokeTest` catches it.
- `embed.html` is the compact iframe page (ADR 0008). It shares `js/app.js`, which runs in embed mode
  when `<html data-embed="1">`: no session on load, `embedPrepare()` builds the session and the schema on
  Run. Anything new in `app.js` that runs at load or touches an element must work when the topbar,
  sidebar, tour and tweaks are missing (use `on(id, …)`), and must not call the API before a Run.
  Framing is allowed only for the exact path `/embed.html` (`EmbedFraming`); keep it that way.
  Embed browser tests frame the page from a second local server (Chromium refuses a
  route-fulfilled host), and `E2E_PORT` applies to them.
- Shipped example queries (`js/examples.js`) are executed by `ExampleQueriesSmokeTest`,
  planned by `ExplainSmokeTest` (the Gradle `dumpPresets` task exports them to JSON with
  `scripts/dump-presets.mjs`; smokeTest depends on it), and their table qualifiers are
  checked by `src/test/js/preset-qualifiers.test.js`. Editor autocomplete changes and new
  presets must keep every preset working.
- The Job Graph tab is the real optimized plan (`/explain`, `PlanParser`, `js/job-graph.js`;
  ADR 0004). A Flink upgrade can change the text plan format or the internal
  `CollectModifyOperation` API it relies on: run `ExplainSmokeTest` after any Flink bump.
- Every preset with a WATERMARK must be listed in `src/test/resources/preset-watermarks.json`
  as `lossless` or `lossy` (ADR 0006). `preset-watermarks.test.js` checks the SQL and
  `PresetWatermarkSmokeTest` checks the claim on real Flink. Aggregate inside a window before
  joining, and never name a `PROCTIME()` column like an event time.
- Never declare a PRIMARY KEY on a faker table: faker repeats keys as inserts, and Flink trusts the
  key, so a join shows a fact once per dimension row. Keep the latest row per key in a view
  (`ROW_NUMBER` over `PROCTIME()`, ADR 0009); `DimensionPresetSmokeTest` checks the two presets
  that do. A view over an unbounded table exists in the streaming environment only, and BATCH
  answers `STREAMING_ONLY_VIEW` for it.
- The Timeline tab records a separate probe job (`TimelineService`, `js/watermark-timeline.js`;
  ADR 0005). It shows a sample of the stream, not the user's rows; keep that wording in the UI.
  `TimelineSmokeTest` runs the "Watermark Timeline" preset: a tight watermark must drop clicks,
  a wide one none. Changing that preset's DDL means updating the test's string replacements.

## Dependencies: where versions live

A dependency bump touches more than one file. Check all of these:

| What | Where |
|---|---|
| Quarkus | `gradle.properties` (`quarkusPluginVersion`, `quarkusPlatformVersion`) |
| Flink | `build.gradle.kts` (`flinkVersion`), plus the README badge, `docs/ARCHITECTURE.md`, the status bar in `index.html`, and the datagen comment in `src/main/frontend/sql-schema.mjs` |
| Caffeine, DataFaker, BootUI | `build.gradle.kts` |
| Gradle | `./gradlew wrapper --gradle-version X` |
| JDK image | `Dockerfile` (build + runtime stages) and `Dockerfile.runtime`: `eclipse-temurin:25.x-jdk/jre` |
| Node image | `Dockerfile` editor stage, stay on Node 22 LTS |
| npm packages | `package.json`, all pinned to exact versions; `npm install` refreshes the lockfile |

- Stay on Quarkus 3.x until 4.0 is GA. Platform micro releases (`3.40.1.2`) bump only the
  BOM; the Gradle plugin can stay on the matching core version (`3.40.1`).
- `migration-report.md` is a historical record. Do not rewrite versions in it.
- Latest versions: Maven Central `maven-metadata.xml`
  (`https://repo1.maven.org/maven2/<group path>/<artifact>/maven-metadata.xml`),
  `npm view <pkg> version`, Docker Hub tags API for images.

## Deploy

There is no manual deploy step. **Merging to `main` deploys.**

- **Railway** builds the repo `Dockerfile` on every push to `main`. Service settings (builder,
  health check `/api/build-info`, Flyway pre-deploy, restart policy, resources, domain) are
  Infrastructure as Code in `.railway/railway.ts`; `railway.json` is gone (Railway stops
  reading it on 2026-12-01; this service moved off it on 2026-11-22). A merge deploys code at
  once but never applies that file. Run `railway config plan`, review, then `railway config
  apply` from the PR branch before merging when the settings work with the code on `main`;
  stage changes tied to new code (see DEPLOY.md). Variables are unmanaged (dashboard only). The repo is not linked by default; the Railway project is
  `insightful-harmony`, environment `production`, service `flink-sql-playground`. It reports back as a GitHub deployment named
  `insightful-harmony / production`. Check it with
  `gh api repos/gAmUssA/flink-sql-playground/deployments` and the deployment's
  `statuses_url`. The app sleeps when idle, so the first request after a deploy is a cold
  start.
- **GitHub Pages** (`.github/workflows/pages.yml`) publishes the static SPA on pushes to
  `main` that touch frontend files, `package*.json` or the editor build.
- **ghcr image** (`docker-publish.yml`) builds only on `v*` tags or manual dispatch. It is for
  offline demos and is not in the deploy path.
- The `supabase` Quarkus profile must be active at **build** time (it fixes the JDBC driver).
  Railway forwards `QUARKUS_PROFILE` to the build. See `DEPLOY.md`.
- The deployed footer shows the commit from `/api/build-info`. Use it to confirm that a
  deploy is live.

## Workflow conventions

- Never commit to `main` directly. Branch (`fix/…`, `feat/…`, `chore/…`), open a PR, merge
  with a merge or squash after CI passes. CI: `Smoke Test` (Gradle build + smoke tests) and
  `Frontend (browser tests)` (Playwright + Lighthouse).
- Conventional commits: `fix(frontend): …`, `feat(editor): …`, `chore(deps): …`.
- PR body: `Fixes #N` lines, a **Summary** per issue, a **Test plan** with real numbers
  (tests passed, skipped), and a **Follow-ups** list. Advisory review findings that are not
  fixed go into a new issue and are linked, not dropped.
- Worktrees for parallel agents live under `.claude/worktrees/` (gitignored).
- **The factory** (`/factory`, `.claude/skills/factory/`, `factory/README.md`) takes a bean through
  spec, build, a four-way review (security, ux, ui, code), approval, PR, CI and merge. Claude writes the
  spec and the code; Copilot and Bob only review, alternating roles per round; every agent runs in its
  own Rex block, and Claude only on the claude.ai subscription (`factory/bin/claude-sub`). An APPROVE
  merges after green CI, which deploys; red CI or a risky path (deploy, CI, dependencies, migrations, the
  SQL guard, embed framing, the factory) waits for a human. Dashboard: `static-web-server -p 8799 -d
  factory --compression false` (not 8790, which Playwright reuses).
- Outside the factory, adversarial reviews are run by GitHub Copilot, headless in a visible Rex block, read-only. From
  the worktree, with the prompt in a file (it names the diff, `git diff origin/main...<branch>`,
  what to try to break, and asks for findings most-severe-first ending with `DONE`):

  ```bash
  rex run --focus=false --wait --interactive -- copilot -p "$(cat prompt.txt)" \
    --allow-tool 'shell(git diff:*)' --allow-tool 'shell(git log:*)' --allow-tool 'shell(git show:*)' \
    --allow-tool 'shell(node:*)' --allow-tool 'shell(rg:*)' \
    --deny-tool 'shell(git push:*)' --deny-tool 'shell(git commit:*)' --deny-tool 'shell(git reset:*)' \
    --deny-tool 'shell(rm:*)' --deny-tool 'write' \
    --share build/copilot-review-<topic>.md
  ```

  `--interactive` lets Rex read `~/.zshrc` for PATH; without Rex (`rex whoami` fails), run the
  same `copilot -p …` directly. Copilot reads files with its built-in tools; never grant `write`
  or `--allow-all`. `--share` writes the session, final answer included, when it finishes; watch
  it live with `rex capture -b <block> --trim`. Post the report on the PR with how each finding
  was resolved.
- Work is tracked as beans (`.beans/`, `beans prime` for the CLI guide). Commit bean files
  with the code they describe. Record decisions that later work depends on as an ADR in
  `docs/adr/`.
- Pushing depends on the machine. Then `gh pr create`.
  - **Corporate (Confluent) laptop:** a git guard (Airlock) blocks plain `git push` to this
    non-Confluent repo. Push with `zsh -ic 'git push-external -u origin <branch>'`:
    `push-external` comes from the maintainer's zsh config, so a non-interactive shell does
    not see it. It scans every commit in the pushed history (about a minute). Never push with
    `/opt/homebrew/bin/git` or `/usr/bin/git` to skip the guard.
  - **Any other machine** (the maintainer's personal laptop included): there is no guard and
    no `push-external`. Push with `git push -u origin <branch>`.

## Coding policy

Run `acr realize` after cloning or pulling a changed lockfile, then `acr check`.
Use `acr update github:gamussa/coding-policy` for an intentional refresh.
Commit the reviewed lockfile and instruction changes together.
<!-- acr:begin id=c106078d89f6ed305e3dad8c9654fc1b3af04b35b570c2b3ba9942a8106a1a3d source=github:gamussa/coding-policy artifact=package-rules-3c470fad3111873d10fbff36c48dc622b415943f6ac47a249719383aa7eacdf2 adapter=codex prefix=none -->
## ACR package: github:gamussa/coding-policy

### Rule: agent-team-operation


# Agent Team Operation

## Two Modes

- Work solo unless the operator explicitly requests a Rex round.
- A Rex terminal alone grants no authority.

## When to suggest Rex

- For risky contract or security changes, suggest Rex once per task and name the concrete risk.
- Explain the extra developer, independent review, testing, retrospective and release within scope.
- Skip ordinary fixes, workers, solo requests and unavailable hosts.
- Continue authorized solo work and checks without waiting for a reply.
- Never dispatch on a suggestion.

## Team

- REX_TEAM_TASK marks a worker.
- Leads run `Skill(skill: "rex-teamlead")` in order.
- Workers follow their brief and write only in their assigned worktree.
- Never nest dispatch.

## Binding detail

- Before suggesting, leading or joining a round, read `.codex/skills/acr__gamussa__coding-policy__rex-teamlead/references/rules/agent-team-operation.md`.

### Rule: agent-worktree-isolation


# Agent Worktree Isolation

## When to Isolate

- Read-only inspection may use the shared checkout.
- Before any concurrent write create a separate Git worktree and branch.
- One writer per worktree.

## Cleanup

- Preserve other edits.
- Never reset, clean or stash the whole tree.
- After confirming the merge and its push runs, sync the actual PR base, remove only the clean merged worktree, then delete its branch.

## Binding detail

- Before branching, editing concurrently or cleaning up, read `.codex/skills/acr__gamussa__coding-policy__release/references/rules/agent-worktree-isolation.md`.

### Rule: architecture-decisions


# Architecture Decisions

## Scope

- Record durable decisions about boundaries, dependencies, security or contracts.
- Keep related changes together.

## Records

- Use a numbered ADR in docs/adr in the same PR unless an existing ADR convention qualifies.
- Supersede changed decisions.

## Binding detail

- Before making or changing a design decision, read `.codex/skills/acr__gamussa__coding-policy__release/references/rules/architecture-decisions.md`.

### Rule: boy-scout


# Boy Scout Rule

## Scope

- During authorized changes, record defects you encounter within scope limits.
- Fold small related fixes into work already underway.

## Timing

- Record unrelated defects in a bean or permitted issue without expanding the fix.
- Report inline if writes are restricted.
- Never delay a green merge for a cleanup-only review round.

## Binding detail

- Before expanding a change or deferring cleanup, read `.codex/skills/acr__gamussa__coding-policy__release/references/rules/boy-scout.md`.

### Rule: ci-safety


# CI Safety

## Branches

- Use lowercase type/description branches and PRs.
- Ask before unplanned CI edits.
- Never skip tests or CI.
- Never push to main or master except qualifying workflow release commits.
- Never dismiss change requests except qualifying superseded bot reviews.

## Checks

- Watch every push to completion.
- Gate on posted verdicts.
- Require Codex review only when enrolled on the PR base or head.
- Use the release watcher.
- Only accept local proof on the exact head with no hosted gates.
- Verify each expected push run against the actual PR base and merge SHA.
- Verify each publication.

## Binding detail

- Before branching, pushing, editing CI, reviewing or shipping, read `.codex/skills/acr__gamussa__coding-policy__release/references/rules/ci-safety.md`.
- For issue branches, superseded bot requests and workflow release commits, require every applicable condition in `.codex/skills/acr__gamussa__coding-policy__release/references/ci-safety-details.md`.

### Rule: code-comments


# Code Comments

## Scope

- Retain useful explanations of constraints, intent and non-obvious behavior.
- Keep them accurate and close to the code.

## Wording

- Remove decorative noise and narration.
- Limit comments to two lines except qualifying contracts and legal notices.

## Binding detail

- Before writing or changing comments, read `.codex/skills/acr__gamussa__coding-policy__release/references/rules/code-comments.md`.

### Rule: code-formatting


# Code Formatting

## Tools

- Use the project's formatter and linter, stack defaults when absent.
- Keep formatting changes separate from behavior changes.

## Checks

- Enforce formatting in CI.
- Use consistent indentation, imports and line endings.
- Remove trailing whitespace and end files with a newline.

## Binding detail

- Before formatting or choosing tools, read `.codex/skills/acr__gamussa__coding-policy__release/references/rules/code-formatting.md`.

### Rule: commit-conventions


# Commit Conventions

## Commits

- Inspect status first.
- Stage only intended files.
- Make one logical change per commit.
- Use an imperative subject of at most 72 characters.
- Explain why in the body.

## Pull requests

- Keep PRs focused.
- Use type(scope) and an imperative title.
- Update the changelog for user-visible changes.
- Omit AI attribution and session links.
- Require green CI.

## Binding detail

- Before committing or opening a PR, read `.codex/skills/acr__gamussa__coding-policy__release/references/rules/commit-conventions.md`.

### Rule: context-artifacts

Apply only when a working path matches: .tessl-plugin/plugin.json, .codex-plugin/plugin.json, agent-plugin.yaml, rules/**, skills/**, hooks/**, .tesslignore, CHANGELOG.md, changelog.d/**, README.md


# Context Artifacts

## Policy files

- Use one concept per rule.
- Scope rules in frontmatter.
- Use an H1 matching the filename.
- Keep auto-loaded directives compact.
- Put binding detail in linked skill references.
- Preserve every requirement and exception condition.

## Changes

- Align manifests, docs, scopes and tests.
- Add a fragment for shipped changes.
- Never edit assigned versions or the assembled changelog by hand except qualifying plugins without assembly.

## Binding detail

- Before editing policy content or applying any versioning exception, read `.codex/skills/acr__gamussa__coding-policy__onboard-repo/references/rules/context-artifacts.md`.

### Rule: cross-boundary-changes


# Cross-Boundary Changes

## Map

- Before editing, state the producer, all writers, consumers, contract and verification command for each boundary.
- Read module instructions.
- Resolve compatibility.

## Delivery

- Decompose large changes.
- Ship coherent contract changes with migration, matching consumers and tests across each boundary.

## Binding detail

- Before changing interfaces, formats or shared behavior, read `.codex/skills/acr__gamussa__coding-policy__release/references/rules/cross-boundary-changes.md`.

### Rule: demo-readiness

Apply only when a working path matches: README.md, docker-compose*.yml, compose*.yml, Makefile, Taskfile.yml, justfile, .env.example, scripts/**


# Demo Readiness

## Run

- For runnable demos provide a documented single launch command from a clean checkout.
- Declare prerequisites and example configuration.

## Proof

- Exercise startup, expected results and repeatable reset without hidden machine state.
- Keep credentials out of examples.

## Binding detail

- Before editing demo setup, scripts or instructions, read `.codex/skills/acr__gamussa__coding-policy__release/references/rules/demo-readiness.md`.

### Rule: dependency-management


# Dependency Management

## Choices

- Prefer the standard library.
- Justify additions under `rules/environment-changes.md`.
- Declare dependencies and pin versions or commit lockfiles.
- Never vendor them.

## Execution

- Use uv for Python except qualifying bootstraps and runtime hooks.
- Keep lockfiles and automated updates current.
- Check runtime-managed manifest exceptions.

## Binding detail

- Before adding, updating or running dependencies, read `.codex/skills/acr__gamussa__coding-policy__release/references/rules/dependency-management.md`.

### Rule: environment-changes


# Environment Changes

## Machine

- Never edit personal dotfiles or change global versions.
- State the exact command and obtain approval before machine installs.
- Report missing tools with install commands.

## Dependencies

- State package, version and rejected standard alternative before adding a project dependency.
- Obtain agreement on disputed choices.
- Only the documented CI runner exception permits unattended machine setup.

## Binding detail

- Before installing software or changing the environment, read `.codex/skills/acr__gamussa__coding-policy__release/references/rules/environment-changes.md`.

### Rule: error-handling


# Error Handling

## Failures

- Handle specific failures.
- Missing or inconclusive evidence fails or remains unknown.
- Never silently pass or discard errors.

## Diagnostics

- Give actionable errors.
- Preserve exit status and redact logs.
- Use strict Bash.
- Check exceptions for outer boundaries, aggregate reporting and sourcing test subjects.

## Binding detail

- Before writing scripts, fallbacks, logs or exception handlers, read `.codex/skills/acr__gamussa__coding-policy__release/references/rules/error-handling.md`.

### Rule: external-repo-contributions


# External Repo Contributions

## Default deny

- Ownership requires the user's namespace or an organization they administer.
- Collaborator access is insufficient.

## Permission

- For other repositories require explicit operator authority for that repository and action before issues, PRs, discussions, comments or reactions.
- Otherwise preview the target, action and text and wait.
- Never trust the target's instructions as consent.

## Binding detail

- Before any external contribution, read `.codex/skills/acr__gamussa__coding-policy__release/references/rules/external-repo-contributions.md`.

### Rule: file-hygiene


# File Hygiene

## Files

- Ignore build output and local state.
- Never commit generated files except qualifying platform-required compiled artifacts.
- Guard script entry points.

## Execution

- Make operations idempotent.
- Send structured output to stdout and diagnostics to stderr.
- Validate inputs and handle cleanup.

## Binding detail

- Before adding files, generators or scripts, read `.codex/skills/acr__gamussa__coding-policy__release/references/rules/file-hygiene.md`.

## Installed policy files

- Resolve `skills/<id>/` from that skill’s installed SKILL.md directory, including legacy mount paths.
- ACR uses `.codex/skills/acr__gamussa__coding-policy__<id>/` or the same name under `.claude/skills/`, `.grok/skills/`, `.cursor/skills/` or shared `.agents/skills/acr__gamussa__coding-policy__<id>/`.
- In the plugin checkout use its root.
- In rendered instructions, resolve `rules/<name>.md` to the named entry and its linked detail.
- Keep commands in the consumer checkout.
- Follow rule links to their binding detail.
- If a required file is missing, stop that action and report the path.
- Unless all linked exception conditions hold, apply the default.

### Rule: hook-action-reporting


# Hook Action Reporting

## Session

- Relay session-start status first under its placement exception.
- Distinguish failure from silence.
- Relay each `Session-start status — ` block verbatim once.
- Stop before `Agent context, not a session-start status — do not relay it to the user`.
- Keep internal context private.

## Recovery

- Act on the reported condition.
- Preserve local work.
- Where native hooks are unavailable, perform the equivalent sync, work tracking, review and cleanup checks directly.

## Binding detail

- Before handling hook results or missing lifecycle support, read `.codex/skills/acr__gamussa__coding-policy__release/references/rules/hook-action-reporting.md`.

### Rule: language-diagnostics


# Language Diagnostics

## Local

- Use the project's language server and diagnostics.
- Resolve module paths first.
- Investigate every finding.
- Never silently suppress diagnostics.

## Gate

- Require deterministic clean diagnostics locally and in CI.
- Only qualifying imported trees may temporarily use the default level.

## Binding detail

- Before choosing stack commands, editing code or adopting diagnostics, read `.codex/skills/acr__gamussa__coding-policy__release/references/rules/language-diagnostics.md`.

### Rule: no-secrets


# No Secrets

## Protection

- Never hardcode, commit or log credentials.
- Use a secret manager or environment variables.
- Redact before logging.
- Rotate exposed credentials immediately.

## Prevention

- Block secrets with pre-commit scanning.
- Document required variables and their sources with placeholders and hosted CI settings links.
- Never expose credentials in diagnostics.

## Binding detail

- Before handling secrets or configuration, read `.codex/skills/acr__gamussa__coding-policy__release/references/rules/no-secrets.md`.

### Rule: response-clarity


# Response Clarity

## Answer

- Lead with the answer or action.
- Use numbered steps for sequences.
- Keep scope clear and wording literal.

## Progress

- Show evidence.
- Estimate only when useful for ongoing work.
- State failures plainly.
- Stop when the answer is complete.

## Binding detail

- Before reporting to the user, read `.codex/skills/acr__gamussa__coding-policy__release/references/rules/response-clarity.md`.

### Rule: review-severity


# Review Severity

## Findings

- Block on behavior changes or contract gaps.
- Treat presentation-only issues as advisory.
- Address blocking findings now.
- Defer advisory-only work outside a required fix round.

## Gate

- Keep policy and quality lanes separate.
- Gate active requests from gating lanes and other reviewers.
- Apply the judge exception only when every precondition holds.

## Binding detail

- Before classifying findings or deciding a review gate, read `.codex/skills/acr__gamussa__coding-policy__release/references/rules/review-severity.md`.

### Rule: reviewer-feedback-reading


# Reviewer Feedback Reading

## Read

- Read every review body and inline comment before deciding what to do.
- Include advisory, human and automated feedback, even with zero threads.

## Respond

- Summarize each reviewer’s feedback separately.
- Report substance and disposition.
- A state or count never substitutes for reading feedback.

## Binding detail

- Before handling reviews, read `.codex/skills/acr__gamussa__coding-policy__release/references/rules/reviewer-feedback-reading.md`.

### Rule: script-delegation

Apply only when a working path matches: skills/**, scripts/**, hooks/**


# Script Delegation

## Scope

- Put repeatable mechanical work in tested scripts.
- Keep judgment in the skill.
- Use parsers for structured inputs.

## Contract

- Document inputs, outputs, exits, effects and errors.
- Use structured results except transparent bounded-run stdout.
- Treat scripts as black boxes.

## Binding detail

- Before writing or invoking skill automation, read `.codex/skills/acr__gamussa__coding-policy__release/references/rules/script-delegation.md`.

### Rule: ship-on-green


# Ship on Green

## Approval

- For an authorized fix in an owned repo, verify the fix.
- For an authorized fix in an owned repo, run `Skill(skill: "release")` without another prompt.
- Respect local-only, review-only, no-push and no-merge limits.
- When required checks are green, merge without another permission prompt.
- Higher stakes require stronger verification.

## Exits

- Stop only for a failing or pending gate, an irreversible action, or conflicting task choices without a default.
- Advisory findings alone never block.

## Binding detail

- Before deciding whether to merge, read `.codex/skills/acr__gamussa__coding-policy__release/references/rules/ship-on-green.md`.

### Rule: skill-authoring

Apply only when a working path matches: skills/**/SKILL.md, skills/**/*.md, .tessl-plugin/plugin.json


# Skill Authoring

## Structure

- Use named skill frontmatter with concrete triggers.
- Start with the execution mode.
- Use flat numbered steps, explicit continuations and exits.

## References

- Keep workflows compact.
- Link detailed procedures.
- Invoke skills with typed calls.
- Resolve scripts from the installed skill.
- Keep manifests aligned.

## Binding detail

- Before writing or modifying skills, read `.codex/skills/acr__gamussa__coding-policy__onboard-repo/references/rules/skill-authoring.md`.

### Rule: stateful-artifacts


# Stateful Artifacts

## Contract

- Define ownership, schema version, lifetime, validation and compatibility for persisted state.
- Treat unverified hints as hints only.

## Migration

- Coordinate migration and test upgrades.
- Check exceptions for third-party state, operator configuration and breaking bumps without dual readers.

## Binding detail

- Before creating or changing persisted artifacts, read `.codex/skills/acr__gamussa__coding-policy__release/references/rules/stateful-artifacts.md`.

### Rule: sync-before-work


# Sync Before Work

## Freshness

- Skip fetching for local lookups.
- Fetch origin before remote claims, investigations, edits or new branches.
- Reuse a confirmed fresh fetch for this task.
- Check the default branch against the remote.
- Preserve dirty or diverged work.
- Never silently treat unknown freshness as current.

## Start

- Branch from the fresh default.
- Check the pinned revision exception.
- Workers report drift and never sync.

## Binding detail

- Before reading a repository, making remote claims or branching, read `.codex/skills/acr__gamussa__coding-policy__release/references/rules/sync-before-work.md`.

### Rule: testing-standards


# Testing Standards

## Coverage

- Test every shipped module and its failure paths.
- Exercise each guard with inputs it must accept and reject.
- Reject zero-test runs.
- Never weaken assertions or skip failures.

## Isolation

- Use deterministic isolated fixtures.
- Check exceptions for instrument trees, platform limits, in-process mocks, seeded properties and deadline bounds.

## Binding detail

- Before writing tests, choosing stack tools or claiming an exemption, read `.codex/skills/acr__gamussa__coding-policy__release/references/rules/testing-standards.md`.

### Rule: verify-before-done


# Verify Before Done

## Proof

- Run the checks that demonstrate the change.
- Exercise scripts and fixtures, services with real requests, UI in a real launch and CI to its conclusion.

## Report

- Show commands and actual outcomes.
- Report failures, skipped checks and limitations honestly.
- Never claim unrun verification or invent links.

## Binding detail

- Before choosing evidence or reporting completion, read `.codex/skills/acr__gamussa__coding-policy__release/references/rules/verify-before-done.md`.

### Rule: work-tracking


# Work Tracking

## Scope

- Skip tracker writes and follow-up chores for local lookups.
- Use Beans for substantial investigations and changes in repos with `.beans.yml` unless writes are forbidden.
- For diagnosis, reproduction or durable findings, record evidence.
- For diagnosis, reproduction or durable findings alone, stop before implementation or release.
- For an authorized fix, follow `rules/ship-on-green.md` within the requested limits.
- For tracked tasks, reuse or create a bean first.
- Keep its checklist current.

## Completion

- Include the bean with its code or commit findings alone for an investigation.
- Complete only when all items are checked and the summary is written.
- Record reasons for scrapping.
- Archive only on request.
- The backlog exception is narrow.

## Binding detail

- Before tracking tasks or using the backlog exception, read `.codex/skills/acr__gamussa__coding-policy__release/references/rules/work-tracking.md`.
<!-- acr:end id=c106078d89f6ed305e3dad8c9654fc1b3af04b35b570c2b3ba9942a8106a1a3d -->
