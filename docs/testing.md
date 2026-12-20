# Testing

## Philosophy

Tests prove behavior, not structure. Every test should answer: "what user-visible or API-visible behavior does this verify?"

## Test-driven development

Work in vertical slices: one test, one implementation, repeat. Each test responds to what you learned from the previous cycle.

```
RIGHT (vertical):
  RED→GREEN: test1→impl1
  RED→GREEN: test2→impl2
  RED→GREEN: test3→impl3

WRONG (horizontal):
  RED:   test1, test2, test3, test4, test5
  GREEN: impl1, impl2, impl3, impl4, impl5
```

Writing all tests first then all implementation produces bad tests — you end up testing imagined behavior instead of actual behavior.

## Fallible user actions

Every user action that can fail must expose the complete operation state in the UI:

- **Pending:** show immediate progress and prevent accidental duplicate submissions.
- **Success:** show the requested result, or a clear success acknowledgement when the result is not otherwise visible.
- **Failure:** keep an actionable error visible in the same context until the user retries or dismisses it.

Logs, console output, and a reset button are not user feedback. Neither is a platform API unless it is verified on every supported platform: React Native Web's `Alert.alert()` is a no-op, so browser and Electron failures must use rendered app UI such as the shared alert component.

Every fallible action needs behavioral coverage for success and failure. RPC-backed UI should use an app Playwright test with a real browser, network, and daemon whenever feasible. The failure test must assert what the user can see and do after the failure, not an internal response, state field, or log line. Add distinct timeout or disconnect cases when they produce distinct recovery behavior.

## Determinism first

Tests must produce the same result every run:

- No conditional assertions or branching paths
- No reliance on timing, randomness, or network jitter
- No weak assertions (`toBeTruthy`, `toBeDefined`)
- Assert the full intended behavior, not fragments

```typescript
// Bad: conditional and weak
it("creates a tool call", async () => {
  const result = await createToolCall(input);
  if (result.ok) {
    expect(result.id).toBeDefined();
  }
});

// Good: deterministic and explicit
it("returns timeout error when provider times out", async () => {
  const result = await createToolCall(input);
  expect(result).toEqual({
    ok: false,
    error: { code: "PROVIDER_TIMEOUT", waitedMs: 30000 },
  });
});
```

## Flaky tests are a bug

Never remove a test because it's flaky. Find the variance source (time, randomness, race condition, shared state, non-deterministic output, environment drift) and fix it.

## Real dependencies over mocks

Mocks are not the default. They require an explicit decision.

- **Database**: real test database, not a mock
- **APIs**: real APIs with test/sandbox credentials, not request mocks
- **File system**: temporary directory that gets cleaned up, not fs mocks

Ask: "will this still hold with real dependencies at runtime?" If no, don't mock.

### Use swappable adapters instead

When you need test isolation, design code so dependencies are injectable:

```typescript
interface EmailSender {
  send(to: string, body: string): Promise<void>;
}

// Production
const realSender: EmailSender = { send: sendgrid.send };

// Test: in-memory adapter
function createTestEmailSender() {
  const sent: Array<{ to: string; body: string }> = [];
  return {
    send: async (to: string, body: string) => {
      sent.push({ to, body });
    },
    sent,
  };
}
```

## End-to-end means end-to-end

When a test is labeled end-to-end, it calls the real service. No environment variable gates, no conditional skipping, no mocking the external dependency.

### Packaged desktop smoke

The packaged desktop smoke is an external observer of the production launch path. It must not add a smoke-only branch to Electron main or start the daemon itself.

The harness launches the packaged app with isolated user data and daemon state, connects to the real renderer over Chromium's debugging protocol, and requires all of these outcomes:

- the `paseo://app/` renderer mounts into `#root`;
- the sandboxed preload exposes the desktop bridge;
- the renderer starts a fresh desktop-managed daemon through the normal startup bootstrap;
- the bundled CLI can query that daemon and run a terminal command.

The Desktop Packages workflow runs the Linux x64 smoke under Xvfb on main pushes and on pull requests that change `packages/desktop/**`, `nix/**`, or the workflow itself. The Linux job is pinned to Ubuntu 24.04 and runs twice: with AppArmor user namespace restrictions enabled, then with user namespaces available. It installs the real `.deb`, launches the real AppImage via `--appimage-extract-and-run`, and launches the extracted tar archive. It also replaces the Debian installation with the generated RPM through `rpm --install --nodeps` and checks its sandboxed launch under restrictions. Ubuntu supplies the runtime libraries under Debian package names, so this verifies the RPM payload and postinstall rather than Fedora dependency resolution. Each launch verifies the reported sandbox decision; enabled renderers must also have `NoNewPrivs: 1` and `Seccomp: 2` in `/proc`. The desktop release matrix retains its host-native smokes. Linux release builds stay on Ubuntu 22.04 to preserve their native-library baseline; the restricted-host regression runs on Ubuntu 24.04 after merge.

Never repair `chrome-sandbox` in the smoke harness. The old unpacked smoke set its mode to 4755 and concealed a broken package installer. Run installer tests as root and launch tests as an ordinary user: a root-run namespace probe does not reproduce Ubuntu's AppArmor policy for desktop users. Preserve both restricted and unrestricted cases; either one alone permits another sandbox regression.

Smoke jobs upload renderer screenshots and desktop/daemon diagnostics, including successful Linux sandbox evidence.

To exercise the smoke locally on Linux:

```bash
PASEO_DESKTOP_SMOKE=1 \
PASEO_DESKTOP_SMOKE_ARTIFACT_DIR=/tmp/paseo-desktop-smoke \
npm run build:desktop -- --publish never --linux --x64 --dir
```

### Undeclared peer dependencies break app.asar

electron-builder packs `node_modules` by walking declared production `dependencies`. A package that imports something it only lists as a `peerDependency` resolves fine in this hoisted workspace, passes every test, and then throws `ERR_MODULE_NOT_FOUND` inside `app.asar` — killing the desktop daemon at startup. That shipped twice from `@replit/codemirror-lang-*` grammars, which are interactive editor extensions published as if they were bare parsers.

The packaged smoke catches it after merge. PRs need the fast dependency-closure test below because packaging runs on main.

`packages/highlight/src/__tests__/dependency-closure.test.ts` replicates the packer's traversal statically and runs with the normal unit tests. It is scoped to `@getpaseo/highlight` on purpose: that tree is small and pure, so the check is exact. Running the same walk over `@getpaseo/server` produces dozens of false positives from optional dependencies loaded behind `try`/`catch`.

Prefer a `@lezer/*` grammar. When a language only ships inside an editor extension, vendor the grammar into `packages/highlight/src/<lang>/` — see `svelte/`, `nix/`, and `csharp/`.

### Desktop browser regression

The desktop browser E2E launches an isolated real daemon, Metro, and Electron app. It forces workspace LRU eviction to reparent the original tab and replace its guest `WebContents`, then makes one MCP call each for tab listing, snapshot, and click against that original browser id. A final MCP wait proves the real target page received the click.

Run it locally with the same command owned by the Ubuntu `desktop-tests` required check:

```bash
npm run test:e2e:browser-tabs --workspace=@getpaseo/desktop
```

Its last step is the per-tab browser profile journey. It creates colored profiles inline, verifies isolation across an Electron relaunch and `target="_blank"` profile inheritance, then tests clearing, renaming, and removing profiles through Settings. Run only that journey with `PASEO_DESKTOP_BROWSER_PROFILES_ONLY=1`. Set `PASEO_DESKTOP_BROWSER_E2E_ARTIFACT_DIR` to keep its screenshots and `profiles.json`.

## Test organization

- Collocate tests with implementation: `thing.ts` + `thing.test.ts`
- Extract complex setup into reusable helpers
- Test bodies should read like plain English
- Build a vocabulary of test helpers that make complex flows simple

### File naming

Vitest picks up tests by suffix. The suffix tells the runner which category it belongs to.

| Suffix                | What it is                                                                                                | Where it runs                                                                        |
| --------------------- | --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `*.test.ts(x)`        | Unit test — pure, fast, no daemon                                                                         | `npm run test:unit`                                                                  |
| `*.posix.test.ts`     | Unit test that needs POSIX-only behavior                                                                  | unit, skipped on Windows                                                             |
| `*.browser.test.ts`   | App test that needs a real browser (DOM)                                                                  | `npm run test:browser` (Vitest browser mode, Playwright provider, headless Chromium) |
| `*.e2e.test.ts`       | End-to-end against a real daemon                                                                          | `npm run test:e2e`                                                                   |
| `*.real.e2e.test.ts`  | E2E that hits a real provider (Claude/Codex/Copilot/OpenCode/Pi) — needs `OPENROUTER_API_KEY` (see below) | `npm run test:integration:real` / `test:e2e:real`                                    |
| `*.local.e2e.test.ts` | E2E that needs a local-only resource                                                                      | `npm run test:integration:local` / `test:e2e:local`                                  |

Browser Playwright specs live in `packages/app/e2e/browser/`. Desktop Playwright and real-Electron E2E live in `packages/desktop/e2e/`. Harness code shared by both suites lives in `packages/app/e2e/support/`; neither suite may place specs there. App Playwright specs that hit real providers use `*.real.spec.ts` and run through `npm run test:e2e:real --workspace=@getpaseo/app`; the default browser project ignores that suffix so CI does not need provider credentials.

Live provider smoke tests belong in `*.real.e2e.test.ts`, not `*.test.ts`, even when guarded by environment variables. Default unit suites must use deterministic provider adapters/fakes so missing credits, auth outages, and upstream model drift do not block normal CI.

Real-provider tests get their inference from OpenRouter, except Pi and OMP on a machine with a local Codex login (below). `daemon-e2e/real-provider-test-config.ts` owns the wiring: Claude Code uses OpenRouter's Anthropic-compatible endpoint (`ANTHROPIC_BASE_URL`, `ANTHROPIC_AUTH_TOKEN`), Codex uses OpenRouter's OpenAI-compatible endpoint, and OpenCode, Pi, and OMP use their native OpenRouter providers. Claude, Codex, and OpenCode tests are enabled by `OPENROUTER_API_KEY` alone; `CLAUDE_CODE_OAUTH_TOKEN`, `ANTHROPIC_API_KEY`, and `OPENAI_API_KEY` from the shell are cleared or ignored. CI passes only `OPENROUTER_API_KEY`, a credit-limited inference-only key, and `scripts/ci-workflow.test.mjs` fails if `ci.yml` references any other provider secret. CI does not run `*.real.*` tests today.

Two groups cannot use OpenRouter and stay local-only:

- Voice speech tests in `daemon-client.e2e.test.ts` run on local speech models or a developer's own `OPENAI_API_KEY`. OpenRouter's speech-to-text endpoint takes a JSON body with base64 audio, not the multipart upload the OpenAI SDK sends, so Paseo's OpenAI STT client cannot point at it unchanged.
- Pi and OMP tests need only their CLI binary. When `~/.codex/auth.json` has tokens they run on that Codex login instead of OpenRouter, and the OpenRouter key is read from the Pi auth store before `OPENROUTER_API_KEY`.
- Real tests that do not import `real-provider-test-config.ts` (for example Copilot, Muse, and some Claude/Codex history tests) use the CLI login on the developer's machine.

Codex MultiAgentV2 real tests use local Codex authentication rather than the OpenRouter-compatible test provider. OpenRouter does not accept Codex collaboration-history items on the parent follow-up request, so it cannot verify a complete native sub-agent turn.

### Test setup

- Server: `packages/server/src/test-utils/vitest-setup.ts` loads `.env.test`, sets `PASEO_SUPERVISED=0`, and disables Git/SSH prompts. Add new global env shims here, not in individual tests.
- App: `packages/app/vitest.setup.ts` provides `expo`/`__DEV__` shims and stubs a few native-only modules (`react-native-unistyles`, `react-native-svg`, `expo-linking`, `@xterm/addon-ligatures`). Stubbing here is for modules that have no meaningful Node behavior — not a license to mock app code.

## Running tests locally

Test suites in this repo are heavy. Running them in bulk freezes the machine, especially with multiple agents in parallel.

- Run only the file you changed: `npx vitest run <path> --bail=1`
- Never run `npm run test` for a whole workspace unless asked.
- For a broad sweep, redirect to a file and read it after: `npx vitest run <path> --bail=1 > /tmp/test-output.txt 2>&1`
- Never re-run a suite another agent already reported green.
- For full-suite confidence, push to CI and check GitHub Actions.
- Never run the full Playwright E2E suite locally — defer whole-suite verification to CI. Targeted Playwright specs are allowed when you changed or need to prove that specific flow.
- App Playwright shares one warmed Metro server per run and gives every Playwright worker its own isolated daemon and `PASEO_HOME`. Spec files run concurrently without exposing one file's projects, agents, terminals, history, or provider configuration to another worker; tests within a file remain together so file-level setup is not repeated.
- For slow cold builds, `OTTO_E2E_METRO_BUNDLE_TIMEOUT_MS` changes the warmup deadline per same-origin JavaScript bundle. The default is 300,000 ms on Windows and 120,000 ms elsewhere. The maximum is 600,000 ms. Server startup and individual test timeouts stay unchanged. A failed HTTP response still stops setup immediately.
- Playwright specs that exercise only the daemon import `daemonTest` from the shared fixtures so they do not create a browser context or page.
- Helpers that create projects or workspaces own those records until cleanup. Their clients remove the daemon project on close, and an automatic fixture fails any test that still leaks a project record. Deleting only the temporary directory is not cleanup. Agent helpers pass the intended `workspaceId` through to agent creation; they never infer ownership from `cwd`.
- Tests whose subject is daemon-global state, such as an empty history or daemon restart, start a dedicated host explicitly. Filenames and directories describe product behavior, never execution order or isolation mechanics.
- Global setup accepts Metro as ready only when `/status` returns `packager-status:running`, then fetches the document's scripts so the cold bundle compilation finishes before Playwright's per-test timeout starts. A generic TCP listener is not sufficient readiness evidence. The browser suite uses direct local daemon connections and does not start a relay. Automated Metro launches set `EXPO_UNSTABLE_HEADLESS=1` so Expo does not download the native DevTools shell into temporary test homes; its read-only cache breaks teardown. Browser fixtures and the standalone Electron browser runner share the developer-toast dismissal helper while retaining console logs. A pointer click moves hover away from the tested control and stalls behind app modal backdrops.
- The app Playwright harness boots on Windows as well as POSIX. Spawn Node entrypoints through `process.execPath`, not `npx` or `node_modules/.bin` shims: Node refuses to spawn `.cmd` or `.bat` without `shell: true`, and shell mode concatenates argv without escaping and sends kill signals to `cmd.exe` instead of the real child.
- Teardown kills the process tree, because a Windows signal reaches only the direct child and leaves forked workers holding the listening port.
- The `asdf`-backed local Elixir relay stays POSIX-only, so the `relay-deployment` Playwright project is unavailable on Windows.

## Pull-request test routing

PR checks are routed by the behavior each suite proves, using `.github/ci-paths.yml`. A package does not inherit every test suite of its runtime consumers: app changes do not run CLI or Electron-wrapper tests, and protocol changes do not run every package that imports the protocol. The CLI E2E tests are the exception: they drive a real daemon, so changes to the server or built-in plugins run them too. Cross-package static compatibility belongs to `typecheck`; full integration coverage runs after merge on main and in manual CI runs.

Required matrix legs are declared as statically named jobs. Their shared steps use YAML anchors, while job-level `if` conditions let GitHub report an unaffected leg as genuinely skipped without allocating a runner or losing the exact required-check name.

The smallest meaningful contract wins over package ownership. Tiny structural invariants such as daemon launch supervision run unconditionally in the always-running routing job instead of maintaining a transitive file list; this check reads source entrypoints and builds no product. Routed integration contracts use stable domain directories. Browser changes select the required Playwright shards; desktop changes select the existing required desktop jobs, with renderer and real-Electron coverage together in the Ubuntu leg. Packaging runs on main in the Desktop Packages, Docker, and Nix workflows. CLI-side Hub changes select one focused test inside the existing required server jobs. The CLI source suite runs once in the third required CLI job; only the separate local E2E runner is sharded, and that runner owns its dependency build. Repository scripts and the shared Vitest configuration run every PR contract because they are cross-cutting toolchain inputs.

## Agent authentication in tests

Agent providers handle their own auth. Do not add auth checks, environment variable gates, or conditional skips to tests. If auth fails, report it.

## Otto provider coverage

Schedules: `e2e/browser/otto-schedules.spec.ts` exercises the real target-aware
editor on wide and compact screens, explicit target review, cadence preview,
conflicting saves with retained drafts and confirmed reload, literal and instruction-based Artifact
data updates with unchanged HTML design (literal updates make no generation request), and exact
result navigation. Native cases also seed the original host-global RPC and exercise
visible pause, resume and run-once controls without a project transfer.
Saved Graph runs wait at the ordinary human gate; saved AI
runs remain in Planning until the user acts and retain explicit cancellation.
The original model-hydration, project-target and relative-time specs explicitly
exercise the pre-extension capability floor through a test-only server-info projection.
All native RPCs still reach the real daemon, including secondary hosts; no UI or response
is substituted. The manual `schedules` journey runs both sets. Full Otto acceptance
includes the upgraded-host file, and main CI retains the native compatibility specs.
These are CI browser journeys, not pure fixture or
local native-provider proof.

Schedule CLI CRUD fixtures use an explicit future cadence, so crossing a cron boundary
cannot start a configured provider during inspection or deletion. Preset compilation belongs
to the focused Schedule command unit tests; execution has its own controlled-provider journeys.

<!-- OTTO(workflows): real daemon and provider tool-loop journeys preserve the ordinary chat boundary. -->

Profiles and Teams: `e2e/browser/otto-agent-teams.spec.ts` checks the sidebar Team picker's insets on wide and compact layouts and its desktop popup width with a long Team name. It switches the active Team, checks Chatter membership, verifies the open chat keeps its assigned Profile, and detaches it on an explicit bare-model pick. A second live-chat journey switches between different mock models, checks that the existing message survives and reads back the device preference. The host settings journey restores a missing starter member and saves all four voice cues. The Teams editor journey filters by role, reorders members, reopens the saved Team, checks the compact footer, reads back the host roster and discards an unsaved edit.

Workflows: `e2e/browser/otto-workflows.spec.ts` covers wide/compact library creation,
the original graph canvas, saved edits, CAS conflicts and explicit reload. Its
runtime journeys use the real agent manager and loopback OpenAI-compatible tool
loop for Graph workers/gates, ordinary chat sending while a gate waits, worker
composer restrictions, Artifact provenance, AI clarification/Planning, explicit
plan confirmation and canceled gate rejection. These run only in the existing
all-Otto CI lane or its `workflows` diagnostic. Focused host, engine, storage,
provider-policy, template, draft and transfer fixtures remain separate; synthetic
HTTP responses do not prove live provider quality, native CLI startup-hook
isolation or physical mobile interactions.

<!-- OTTO(speech): real playback and chat controls use isolated HTTP audio in the existing acceptance lane. -->

Speech: `e2e/browser/otto-speech.spec.ts` covers registered host settings on wide
and compact screens, saved model/voice/speed, actual HTTP-to-WAV preview and Stop,
visible generation failure, explicit retry and revision-conflict recovery without
key disclosure. It also exercises completed-message Read aloud, per-chat automatic
reading of new replies and history suppression after reload. It checks the
left-hand assistant bubble and that playback stays inside it with absolute
positioning, without changing the bubble's height on hover.
The desktop renderer spec `packages/desktop/e2e/otto-transcription.spec.ts` covers
transcription opt-in, pause across reloads and retry after a recorder error.
Both speech fixtures reject microphone capture.
The focused speech lane also runs the unchanged Mermaid fullscreen/streaming,
streaming Markdown and assistant-image stability specs. The assistant frame must
preserve diagram interactions, inline formatting, code/tables, image loading,
lightboxes, tab switches, pagination and late-content selection/scroll behavior.
Synthetic endpoints and browser audio do not establish native microphone, physical-device background
playback or live vendor/local-model quality. Focused native-player fixtures check
media-control cleanup and system pause/resume without launching a recorder.
Hey Otto lifecycle, permission, handoff and silence fixtures inject detector and
capture ports. Browser playback acceptance rejects microphone requests and checks
the unsupported plain-browser gate. The Android release lane runs native handoff
JVM tests and verifies the actual APK/AAB model checksums and detector libraries;
desktop afterPack verifies the copied model. None of those checks substitutes
for physical-device detection, interruption or false-trigger measurements.

Connectors: `e2e/browser/otto-connectors.spec.ts` covers registered host navigation,
all 30 catalog entries, search/clear, custom configuration, real MCP discovery,
per-tool selection, compare-and-swap conflicts, explicit reload, disable and
removal on wide and compact screens. The acceptance job provides a disposable
D-Bus keyring and a loopback fixture server. Only synthetic configuration is
stored; no vendor account or publisher credential is used. Pure service tests
separately cover native Google, hosted OAuth, legacy grants and provider policy.

Bitbucket settings: `e2e/browser/otto-bitbucket.spec.ts` covers the registered
host-settings entry, empty-form validation, a real daemon metadata conflict,
retained local fields, declined/accepted reload, secret-draft clearing and
repository controls on wide and compact screens. It performs no vendor request
or native credential write. Adapter, RPC and form fixtures cover the additional
forge and repository behaviors; these do not prove employer-account access.

<!-- OTTO(artifacts): real daemon/browser acceptance complements the pure service and draft contracts. -->

Artifacts: `e2e/browser/otto-artifacts.spec.ts` covers wide and compact creation through
the configured deterministic HTTP provider, rendered sandbox interactivity and blocked
parent/network access (including a real HTTP navigation trap), data-only byte preservation, repair decline/accept and tab
reopening. Its Schedule journey drives the real scheduler and provider tool loop,
checks exact source-run inspection and then deletes the source while keeping the
Artifact available. It belongs to the existing all-Otto-journey CI lane. Focused
`otto/artifacts/{content,service,generation}.test.ts`, app `model.test.ts` and CLI
`commands.test.ts` cover persistence, failure/revision authority, cancellation and
selected-daemon routing. These deterministic checks do not prove native provider or
device WebView behavior.

The packaged desktop smoke also opens a seeded Artifact through the shipped library
and reacquires detached CDP sessions during read-only frame discovery. Selected-frame
actions and sandbox/security assertions still fail normally on protocol errors. It
asserts interaction plus blocked host/parent access, popups, HTTP requests and
frame navigation. It retains `artifact-preview.json` and a screenshot for each
packaged launch. This is an external observer of the production UI and daemon, not
a renderer-only mount or a smoke branch in the application.
The observer uses CDP renderer targets for opaque child frames: Playwright's normal
frame tree omits those frames under the packaged desktop URL scheme. It reads the
fixture's real DOM and dispatches pointer input; it does not replace the renderer or
relax its sandbox.
Initial identity reads have a two-second timeout and may be reacquired inside the
existing observation deadline. Selected-frame evaluations and input retain their
normal timeout, propagate failures, and are never replayed.

<!-- OTTO(provider-tests): coverage for the independently owned provider plugin. -->

`Otto App Acceptance` builds the owning server stack and app dependency, then runs
every `e2e/browser/otto-*.spec.ts` across two bounded CI shards, each with one browser
worker and no retries. Playwright partitions the complete spec selection; neither shard
is an optional subset. It runs on
the restoration branch and relevant pull requests; manual dispatch can pin an exact
source commit. These journeys use isolated test daemons and synthetic endpoints,
with no provider API keys, native model launches or publishing. Operational Brain
journeys reuse the isolated synthetic Node engine from the host contract tests;
the browser, daemon channel, owner service, profile files and process lifecycle
remain real. These fixtures do not prove native llama.cpp/GPU or device behavior.
Screenshots and traces are
retained on both success and failure. The full CI and product build matrix remain
separate required gates.

`otto-activity.spec.ts` opens host Activity and Log through the real daemon and tests that a provider prediction can fill an empty composer by Tab or click without sending. The prediction is a synthetic frame on a real chat connection. The ActivityStore fixtures also cover legacy file continuity, measured token accounts, pagination, reset and damaged-file handling.

Repository instruction coverage in `plugins/otto-openai-compatible-provider/server/instructions.test.ts`
uses real files and an HTTP endpoint to verify fixed/scoped rules, imports, budgets and
write deferral when current rules have not reached the model. `server/usage.test.ts` in
the same plugin checks failed/canceled stream accounting and credential-safe errors.

The F01 provider uses deterministic local HTTP endpoints for protocol behavior, isolated
daemon homes for persistence and credential checks, and real browser settings interactions.
These checks do not require a separate Android device run for daemon-only changes; Android
packaging remains a build gate.

| Surface                         | Behavioral coverage                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Endpoint routing                | `plugins/otto-openai-compatible-provider/server/endpoint-routing.test.ts`: identical model IDs, independent credentials, unavailable endpoint isolation, endpoint-bound chats                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Private host keys               | `packages/server/src/server/otto/openai-compatible-credentials.e2e.test.ts`: save, conflict, endpoint binding, daemon restart and secret exclusion from settings/history/logs                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Otto 0.9 settings               | `packages/server/src/server/otto/openai-compatible-legacy-config.e2e.test.ts`: original files unchanged, provider identity and keys retained, explicit new endpoint never receives the old key, Brain inactive                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Otto 0.9 conversations          | `packages/server/src/server/otto/openai-compatible-legacy-history.e2e.test.ts`: existing agent identity and unknown fields, text/images/instructions, display-only reasoning, complete tool groups, no tool replay, private original backup and restart                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Host conversation archives      | `plugins/otto-openai-compatible-provider/server/session-store.test.ts`: small opaque handle with large retained history, stale-writer rejection, malformed-file preservation, checkpoint failure settles the turn before tool effects                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Wide settings                   | `packages/app/e2e/browser/otto-provider-settings.spec.ts`: two-field setup from the model sheet, one Save action, discovered models, multiple connections, edit/reload, disabled state, removal confirmation and key privacy                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Compact settings                | Same spec: two-field setup with collapsed advanced options, settings/key conflicts retain drafts, explicit review/retry and adoption of untouched peer changes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Connection removal              | `plugins/otto-openai-compatible-provider/server/provider-removal.test.ts` and `server/credentials.test.ts`: cancel only affected sessions, retain transcript persistence, delete the key and persist retirement across restart                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Brain app entrypoints           | `packages/app/e2e/browser/otto-brain.spec.ts`: real host settings, independent enable/autostart, persistence, bottom-row animated icon beside Usage without a separate panel or permanent state label, desktop state tooltip, and all five tab controls on wide/compact screens without starting a runtime; this does not prove loaded-model operations                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Brain model operations          | `packages/app/e2e/browser/otto-brain-operations.spec.ts`: wide/compact profile autosave and rename persistence, typed budget preview, synthetic resident load/unload, real owner log copy, actionable unloaded benchmark error, and durable running benchmark cancellation/reload through the selected daemon's Remote route                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Brain settings recovery         | `packages/app/e2e/browser/otto-brain-settings.spec.ts`: real daemon revision conflicts preserve local intent, block stale saves, and replace drafts only after confirmed reload on wide/compact screens; saved enable/autostart intent does not launch a host                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Shared integration settings     | `packages/app/e2e/browser/otto-integrations.spec.ts`: registered host account settings, nonsecret persistence, peer conflict, retained drafts and explicit reload on wide/compact screens. No API token, native keyring write or vendor request is made.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Profile memory and role pickers | The Profile parity journeys in otto-artifacts.spec.ts and otto-schedules.spec.ts cover Context lesson editing, Artificer generation and Team Scheduler reassignment before execution using an isolated provider.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Connectors and MCP catalog      | `packages/app/e2e/browser/otto-connectors.spec.ts`: wide/compact registered settings, all 30 catalog rows, real local MCP discovery and disposable OS-vault persistence, per-tool controls, stale-revision draft/reload, disable and removal. Synthetic endpoints only; vendor approval is a separate gate.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Kanban project settings         | `packages/app/e2e/browser/otto-kanban.spec.ts`: real registered menu and canonical Project Settings on wide/compact layouts, retained drafts across route departure, stale-save recovery, target persistence and clearing; no tracker traffic or configured-board acceptance                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Kanban configured board         | `packages/app/e2e/browser/otto-kanban-board.spec.ts`: actual UI and daemon through the isolated local-fixture GitHub CLI adapter, paginated cards/fields, compact column selection, external issue edits converging through daemon polling without a Refresh click (even with an unchanged provider board marker), provider links, scope failure and refresh recovery. Synthetic provider responses do not establish live GitHub acceptance.                                                                                                                                                                                                                                                                                                                                                                  |
| Kanban card actions             | `packages/app/e2e/browser/otto-kanban-actions.spec.ts`: wide/compact create, move, edit, link, detach and uncertain-response reconciliation through the isolated tracker adapter and real daemon. No real provider mutation is performed.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Project Knowledge               | `packages/app/e2e/browser/otto-knowledge.spec.ts`: wide/compact workspace action menu and native panel, Markdown draft creation, real MCP reads of shared records, external-file refresh, revision-conflict draft retention, explicit repository-to-host copy with source recovery retained, confirmed purge (including decline), clearing an externally deleted hosted article, read-only link health shared with MCP plus Open source navigation and a fresh check after conversion, explicit older Markdown/JSON conversion with preview, declined/accepted confirmation, byte recovery and retained identities/history/review, and host-default settings before project selection with declined/accepted saves and unchanged project storage. Isolated daemon/project fixtures only; no agents or models. |
| Knowledge storage setup         | `packages/app/e2e/browser/otto-knowledge-setup.spec.ts`: fresh Host allocation, exact retained-store reconnection and Repository selection under a Host default, each wide/compact; declined/accepted confirmation, persisted identity, six-root initialization, retained bytes/history/review and real MCP discovery/reads. Isolated owning-host fixtures only.                                                                                                                                                                                                                                                                                                                                                                                                                                              |

| Knowledge article review | `packages/app/e2e/browser/otto-knowledge-review.spec.ts`: wide/compact counted Review signals in the existing article expander, identical/partial tag separation, current-truth and stale-date hints, real MCP parity, unchanged file bytes, and automatic refreshed counts after an external peer edit. No related-article view or persisted diagnostic records. |

| Knowledge write-lock recovery | `packages/app/e2e/browser/otto-knowledge-lock.spec.ts`: wide/compact blocked-draft retention, read-only inspection, explicit no-writer verification and reason, declined/accepted confirmation, unchanged article bytes, retained recovery claim, real MCP unlocked state, and a separate fresh write. No automatic lock expiry or retry. |

| Knowledge scoped edit drafts | `packages/app/e2e/browser/otto-knowledge-drafts.spec.ts`: wide/compact project switching and real route departure/reentry, original revision and reason retained across a peer edit, stale writes refused, explicit declined/accepted discard and reload, fresh saved text after accepted reload, no lock-repair affordance for a revision conflict, and unchanged newer canonical truth. No reload is used to simulate route return. |
| Kanban agent tools | `packages/app/e2e/browser/otto-kanban-actions.spec.ts`: wide/compact actual MCP -> configured daemon -> synthetic official CLI adapter, one admitted create despite repeated operation ID, card read-back visible in the app, revision-pinned edit/move/detach and exact provider-write counts. No live tracker effects. |
| Otto workspace lifecycle and diff presentation | `packages/app/e2e/browser/workspace-lifecycle.spec.ts` moves a chat through its tab menu and checks daemon ownership, working directory and transcript. It also reopens an archived Git worktree and checks that the original workspace ID returns to the sidebar. `packages/app/e2e/browser/commit-diff-panel.spec.ts` switches Structural and Line in a loaded commit review. |
| Structural review | `packages/app/e2e/browser/otto-structural-diff.spec.ts` compares real Git snapshots in Changes, renders captured provider source in a chat edit card, and checks that the Settings preview changes its rendered layout with the saved default and allows temporary comparisons. Commit review and File History switch presentation in their existing browser suites. |
| Editor Refine entry point | `packages/app/e2e/browser/otto-editor.spec.ts` opens Refine from Document tools, checks pinned prose and linked references through a tool-free test provider, and verifies that approval saves only the kept change. It also opens File History, compares a real Git revision in Structural mode and checks paged line authorship. |
| Knowledge reviewed refinement | `packages/app/e2e/browser/otto-knowledge-refinement.spec.ts`: wide/compact rendered selection and Replace notes, no-write proposals, per-hunk acceptance, declined/accepted confirmation, canonical daemon/MCP parity, preserved metadata/history, Draft demotion and a refused stale root proposal. No model launch. |

The Otto App Acceptance workflow always runs all Otto journeys for pushes and pull
requests. Manual dispatch accepts an exact `checkout_ref` and a bounded `journey`
selection: `all` or one named journey from the workflow's choices. A single-journey
diagnostic uses one job. The cancellation diagnostic
repeats that exact journey three times, serially, without retries. A diagnostic
subset does not replace the full acceptance gate. Failure evidence is retained;
diagnostics use a separate concurrency group so they cannot cancel that gate.
The Brain cancellation journey captures sanitized live owner state before its
fixture restores the daemon's connection.

The Knowledge refinement journey in
`packages/app/e2e/browser/otto-knowledge-refinement.spec.ts` covers actual rendered
selection, exact replacement notes, no-write generation, per-hunk keep/drop,
declined and accepted confirmation, real daemon/MCP parity, confirmed-to-Draft
transition, preserved metadata/history and a stale root proposal, wide and compact.
It uses direct replacements without launching a model. Scoped model requests and
response validation have injected provider-boundary fixtures; those do not establish
live-provider or physical-device acceptance.

<!-- OTTO(context-management): rendered scope and source-edit proof is part of the existing acceptance matrix. -->

## Context Management acceptance

`Otto Native Context Contracts` inspects installed Muse and Antigravity CLIs on
disposable Linux runners with a fresh home and no account credentials. It captures
versions/help and uses Muse's local echo provider with owned hook/MCP sentinels
to distinguish rejected configuration from effective isolation. Antigravity
agent discovery does not submit a model turn. The artifacts contain the command
outcomes, not a claim that a generation adapter is implemented or that a live
model works. This workflow never runs a developer's installed CLI or Otto home.

<!-- OTTO(preview): provider-neutral host lifecycle and workspace entry points. -->

Preview Servers: `e2e/browser/otto-preview.spec.ts` exercises the single gutter play
menu with management last and no process on declined quick launch, wide and compact workspace
entry, declined and stale command confirmations, real isolated host-owned start/stop,
bounded logs, designated streamed browser opening, trusted pointer/keyboard input
against that same host page, and corrupt configuration. It runs in CI,
alongside native Linux/Windows process-tree ownership fixtures. No installed app or
developer daemon participates. Pure action fixtures additionally cover hidden-confirmation
invalidation and duplicate admission. Browser-open failure ownership recovery is
covered by the isolated Preview host fixtures. Separate Windows/Linux native host
acceptance verifies shared ARIA refs, native input, uploads, dialogs, screenshots,
source-bound JPEGs and profile cookies across a final-tab close. Pure viewer fixtures
verify late replies, hidden input, bounded queues and preserved binding data.
The Docker and Linux Nix workflows additionally run
`scripts/otto/host-browser-smoke.mjs` against installed server modules and each
distribution's Chromium. This checks local-page rendering and PNG capture without
starting an agent, model or installed user daemon.

`e2e/browser/otto-context-health.spec.ts` covers the real composer pill, provider
catalog window, mute, registered Manage navigation and persisted warning
settings on wide and compact layouts. It also corrupts only the fixture's
preference value to verify visible read failure, disabled writes, byte
preservation and explicit reload recovery. Its chat uses the isolated local HTTP
provider fixture. Pure policy tests cover unknown windows, severity/band changes,
eight-hour expiry, workspace isolation, legacy preferences and write failure.

`e2e/browser/otto-context-starter.spec.ts` exercises empty-project setup on wide
and compact layouts through the real daemon and a local HTTP inference fixture.
It checks tool-free proposal generation, editable draft review, declined create,
occupied-lock feedback with retained draft, explicit refresh recovery and the
resulting instruction bytes. It runs in the existing Otto all-journey CI lane;
focused filesystem/controller tests alone do not prove rendered acceptance.

`e2e/browser/otto-context-management.spec.ts` covers wide and compact workspace
entry, owning-host graph/source inspection, declined and accepted load-mode
confirmation, actual source-byte changes, referenced-body preview and external
source refresh through the real isolated daemon. The Issues path covers declined
fixes, a peer edit during confirmation, occupied-lock per-file feedback, retained
write blocking across a scheduled report refresh, explicit refresh recovery and
accepted missing-import removal. It does not launch a model or
prove provider-native hidden context. The normal Otto all-journey acceptance
includes this file; focused service and action-controller fixtures remain separate.

`e2e/browser/otto-context-source.spec.ts` covers current-source versus prompt
preview, retained drafts across view changes, declined reload/save, peer-conflict
feedback, explicit reload recovery, actual saved bytes and revision-matched issue
line selection/focus on wide and compact screens. It uses the same real isolated
daemon and does not touch installed homes or launch a model.

`e2e/browser/otto-context-compaction.spec.ts` covers wide and compact prose
proposal generation through the real daemon/provider RPC and a deterministic
local HTTP completion fixture. It verifies no tools in the inference request,
read-only reference inclusion, initially dropped hunks, chosen kept text,
declined apply, occupied-lock feedback with retained review, explicit reload
recovery and actual saved bytes. This proves the application path, not the quality
or availability of a live model, native CLI execution or physical-device rendering.

`e2e/browser/otto-context-layout.spec.ts` covers dragging both desktop reading
splitters, persisted width/summary height, compact geometry leaving the desktop
preference untouched and restoration after a fresh app load. Pure persistence
fixtures cover legacy-width preservation, future/corrupt data and visible save
failure recovery. Native touch dragging remains a separate device proof.

## Debugging with tests

### Otto browser actions

`src/otto/browser/actions.browser.test.tsx` covers the actual More/Find controls,
DOM search, match navigation, highlight cleanup and rendered external-open
pending/success/failure recovery. Its opener is an injected desktop port, not an
operating-system browser launch. `page-find.browser.test.ts` covers the guest's
case/diacritic/word/whitespace matching and non-mutating highlights. Pure
controller fixtures cover debounce, queued navigation and hidden replies;
desktop keyboard fixtures retain guest-to-owning-window routing. These fixtures
do not establish native Electron focus or mobile Host Browser streaming.

Browser history's store, host-scope and UI-state fixtures cover legacy storage,
limits, corrupt-file preservation, host/project admission, stale searches,
serialized writes, confirmation and explicit recovery. The real-Electron
`browser-tabs.e2e.mjs` journey also exercises address suggestions and keyboard
selection, cancellation/acceptance of the native clear dialog, visible failure
with an isolated corrupt history file, explicit recovery, and cookie retention.
Its native-dialog driver targets only that journey's private Xvfb display.
These checks run in CI; pure model tests alone do not establish native acceptance.

Use the test as your debugging ground:

1. Add temporary logging to the code under test
2. Run the test, observe actual values
3. Trace the flow end-to-end through test output
4. Confirm each assumption with actual output
5. Remove logging when done

The test output is the source of truth, not your reading of the code.

## Design for testability

If code isn't testable, refactor it. Signs:

- You want to reach for a mock
- You can't inject a dependency
- You need to test private internals
- Setup requires too much global state

Aim for deep modules: small interface, deep implementation. Fewer methods = fewer tests needed, simpler params = simpler setup.

## Two test categories, no others

Every test in this repo lives in exactly one of these shapes:

1. **Unit tests with ports and adapters** — production code receives its real-world dependencies (DB, HTTP, CLI process, clock, randomness, filesystem, other modules) through an injected interface. Tests wire a typed in-memory fake colocated with the production module. **No `vi.mock`, `vi.hoisted`, `vi.spyOn` of own exports, JSDOM, `@testing-library` component mounting, RN test renderer, monkey-patched globals, or fake-server fixtures.** If a test needs any of those, the production module is missing a port — fix the seam, then write the test against a fake adapter.
2. **Real end-to-end tests** — real daemon, real network, real browser (Playwright for app code) or a real isolated server instance (for daemon code). No JSDOM, no mocked transport.

Anything in between — component tests in JSDOM, vitest tests that mock the module under test, tests that assert on private state — is slop on its way out.

### Otto terminal restoration

`e2e/browser/otto-terminal.spec.ts` covers wide and compact Host → Terminals
settings, successful persistence, stale-save draft retention, declined/accepted
reload, real PTY compatibility diagnostics, a stable-title process and the
bundled symbol font in the rendered terminal. It runs in the existing serial
Otto acceptance lane. Physical mobile glyph/input and user-configured external
editor acceptance are separate from this browser evidence.

### Otto editor restoration

<!-- OTTO(editor): editor acceptance uses the same isolated daemon/browser lane. -->

| Surface                                                                                                                               | Behavioral coverage                                                                                                                                                         |
| ------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Workspace content search, branch-scoped 0.9 search note upgrade and reload, semantic navigation, reviewed rename/undo and replacement | `e2e/browser/otto-editor.spec.ts`, wide and compact; real daemon, TypeScript server and filesystem                                                                          |
| Markdown source/split/preview, retained undo, review notes and host-owned HTML export                                                 | The same editor journey, including attachment removal and source/output checks                                                                                              |
| Actual Vim, Neovim and custom file editors                                                                                            | Three real PTY journeys in the same spec; literal paths with spaces, saved bytes, declined/accepted close and returning to Otto                                             |
| Offline native editor protocol                                                                                                        | `src/otto/editor/renderer/webview.browser.test.ts`, executing the shipped HTML in Chromium, including older acknowledgments and Vim state                                   |
| External C# server and evaluated solution membership                                                                                  | `Otto Editor Runtime Acceptance` installs isolated pinned `csharp-ls` with .NET 10; server fixtures use actual LSP and MSBuild                                              |
| Static PDF export                                                                                                                     | The same runtime workflow executes the desktop print module in isolated Electron, checks PDF bytes and rejects script/network activity                                      |
| Safety and lifecycle                                                                                                                  | Colocated focused fixtures cover leases, pending demand, dirty peer drafts, CAS settings, bounded search, reviewed write/undo conflicts, exclusive exports and image assets |

These are defined acceptance checks, not claims that a particular commit passed.
The manual `editor` diagnostic runs the Otto editor spec together with Paseo's
`pane-find.spec.ts` and `file-editing.spec.ts`. Both this lane and the full
browser matrix install Vim and Neovim on their disposable CI runners; a missing
editor is a fixture setup failure, not a reason to skip the real PTY checks.

`AdaptiveModalSheet` places its `testID` on the full desktop overlay but only on
the compact header. Scope compact body and footer controls through the visible
accessible sheet or their own stable test IDs, rather than the header's
descendants. Markdown source also stays mounted while Preview is visible to
retain undo. Assert rendered headings or the preview boundary instead of a
generic text selector that also matches hidden CodeMirror text.
Compact file sheets can cover a retained editor whose CSS remains visible.
Scope file actions by the editor's accessible filename and its containing file
pane, rather than treating every CSS-visible editor as the active file.

Physical mobile IME/keyboard behavior and user-specific editor plugins require
their own device/environment review. No editor check starts the installed Otto
daemon or reads its settings.

## Otto Architectural Views restoration

<!-- OTTO(architectural-views): acceptance is part of the existing isolated app lane. -->

| Surface                                                                                                                                                                          | Behavioral coverage                                                                  |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| Storage, legacy sources, CAS, publication recovery and retained revisions                                                                                                        | `src/server/otto/architectural-views/storage.test.ts`                                |
| Five pinned diagram validators/renderers, budgets and child shutdown                                                                                                             | `src/server/otto/architectural-views/renderer.test.ts`                               |
| Scoped workspace display, lease expiry, disconnect and shutdown                                                                                                                  | `src/server/otto/architectural-views/open-intents.test.ts`                           |
| Local editing authority, late replies, confirmations and retained intent                                                                                                         | `src/otto/architectural-views/draft-model.test.ts`                                   |
| Model source paging and portable input preflight                                                                                                                                 | `src/server/otto/architectural-views/model-results.test.ts` and `tool-input.test.ts` |
| Guest channels, bounded controls, export envelopes and frame teardown                                                                                                            | `src/otto/architectural-views/view-controller.test.ts`                               |
| Selected-daemon CLI capability, contract and uncertain-operation identity                                                                                                        | `src/otto/architectural-views/connection.test.ts` in CLI                             |
| Real daemon, renderer, normal provider authoring tools, wide/compact native chat integration, validation repair, publication, retained 0.9 base review, revisions and SVG export | `e2e/browser/otto-architectural-views.spec.ts`                                       |

The browser journey runs in Otto App Acceptance with isolated fixture credentials
and homes. A manual `architectural-views` diagnostic preserves the full push/PR
gate. Unit fixtures do not launch the app, a provider CLI or the installed daemon.
These entries define checks; they do not assert that an untested revision passed.
Physical-device input and user-specific fonts require their corresponding device
or environment review.

<!-- OTTO(composer-size): geometry is verified against the rendered font, not a fixed pixel height. -->

## Composer geometry

| Surface                                                                                                       | Behavioral coverage                                                                              |
| ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| One-line empty and short input, multiline/wrapped growth, clearing back to one line, and retained blank lines | `e2e/browser/composer-whitespace.spec.ts`: wide and compact web, including a larger content font |

## Otto History restoration

| Surface                                                                                                               | Behavioral coverage                                                                                                                                                                               |
| --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Exact archive review, same-connection single-use approval, restored or edited records, retained transcripts           | `server/src/server/otto/history/archive-review.test.ts`, `archive-storage.test.ts`                                                                                                                |
| Frozen source compatibility, real SQLite worker search, project/archive scoping, rewrites and deletion                | `server/src/server/otto/history/search/service.test.ts`, `messages.test.ts`                                                                                                                       |
| Search result opens the chat, History host sizes, archive filters, cancellation and explicit clear                    | `app/e2e/browser/otto-history.spec.ts` in Otto App Acceptance, with cleanup on a separate test host                                                                                               |
| Completed action summaries, inline keyboard expansion/collapse, detached streaming and reload on wide/compact clients | `app/e2e/browser/otto-action-groups.spec.ts`, isolated daemon and mock provider; `app/src/otto/chat/action-group.test.tsx` checks admission of 2,000 members at the lazy badge boundary           |
| Released chat artwork, Profile color capture and draft persistence, independent workspace status and activity         | `app/src/otto/chat/identity/identity.test.ts`, `app/src/utils/workspace-agent-activity.test.ts`                                                                                                   |
| Real Profile selection, tab/working-indicator colors, blue workspace ring with a centered dot and reload persistence  | `app/e2e/browser/otto-chat-identity.spec.ts`, wide and compact, real app/daemon with isolated mock provider in Otto App Acceptance; native and hidden-animation performance remain separate gates |

<!-- OTTO(action-groups): canonical-row preservation, stable history keys, cached streaming and retained device settings. -->

`app/src/otto/chat/action-groups.test.ts` covers action/content/turn boundaries,
parallel completion, failures, older-history extension, unchanged history hosts,
the Overview boundary and zero history-payload reads during 200 text deltas over
2,000 loaded rows. `app/src/hooks/use-settings/storage.test.ts` verifies the old
grouping preference, its default and its explicit opt-out. These tests do not
establish native-device scroll or performance acceptance.

<!-- OTTO(git-fetch): focused fixture and real-browser proof uses existing CI ownership. -->

## Otto workspace Git fetch

`server/src/server/otto/workspace-git/capabilities.test.ts` verifies the reserved
RPC identity without adding a plugin worker to startup. Actual socket routing is
covered by the wide/compact app acceptance journey below.

| Surface                                                                                 | Behavioral coverage                                                                         |
| --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Preserved opt-out, unknown fields, revision conflicts and malformed/future files        | `server/src/server/otto/workspace-git/settings.test.ts`, `host.test.ts`                     |
| Active ownership, queued callbacks after disablement and shared repository operations   | `server/src/server/otto/workspace-git/control.test.ts`                                      |
| Real file-origin Fetch, linked worktrees and canonical Git snapshot refresh             | `server/src/server/otto/workspace-git/service.test.ts`                                      |
| Explicit-save draft lifetime, conflicts, late replies and manual action recovery        | `app/src/otto/workspace-git/form.test.ts`, `manual.test.ts`                                 |
| Wide/compact settings, visible conflict recovery and Fetch success/failure              | `app/e2e/browser/otto-workspace-git.spec.ts`, automatically included by Otto App Acceptance |
| Stacked diff/commit exclusion, per-branch persistence, linked worktrees and exact refs  | `server/src/server/otto/workspace-git/comparison-base.test.ts`, `host.test.ts`              |
| Parent picker, updated file list, reload persistence, deleted-branch error and recovery | `app/e2e/browser/otto-comparison-base.spec.ts`, wide/compact in Otto App Acceptance         |

## Otto Visualizer restoration

<!-- OTTO(visualizer): the existing app and Electron lanes own real render proof. -->

| Surface                                                                                                                  | Behavioral coverage                                                                                                                                |
| ------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Canonical roots/children, streaming revisions, reported usage, failures/cancellation, file overlaps and bounded excerpts | `src/otto/visualizer/projection.test.ts`, `discoveries.test.ts`, `tool-data.test.ts`                                                               |
| Selected/aggregate timeline demand, independent Speech leases, disconnect/replay and teardown                            | `src/otto/visualizer/feed-owner.test.ts`                                                                                                           |
| Singleton handoff, private-frame bounds, nearest-edge resize, offline bundle and legacy preferences                      | `src/otto/visualizer/ownership.test.ts`, `bundle.test.ts`, `preferences.test.ts`                                                                   |
| Real provider tool loop, real graph, wide/compact panel, retained workspace handoff, PIP, background and Composer        | `e2e/browser/otto-visualizer.spec.ts`, regular Otto App Acceptance and manual `visualizer` diagnostic                                              |
| Workspace tab split and move over interactive Visualizer and Browser guests, with Escape cleanup                         | `e2e/browser/otto-visualizer-toolbar.spec.ts` and `packages/desktop/e2e/otto-visualizer.electron.mjs`                                              |
| Selector and icon centering in wide/compact tabs and PIP, including switching to all active chats                        | `e2e/browser/otto-visualizer-toolbar.spec.ts`                                                                                                      |
| Electron private guest, offline policy, browser plane, hidden-window disposal and tab/PIP handoff                        | `packages/desktop/e2e/otto-visualizer.electron.mjs`, called by the existing desktop browser journey                                                |
| Paseo compact sheet dismissal, sidebar menu backdrops and schedule-sheet lifetime after overlay promotion                | `sidebar-mobile-menu-sheets.spec.ts`, `sidebar-title-width.spec.ts`, `schedules-project-target.spec.ts`; included before the Visualizer diagnostic |

Reported cost zero/unknown/subtotal semantics use the pure production renderer
helper through `src/otto/visualizer/reported-cost.test.ts`.

`src/otto/visualizer/background-state.test.ts` covers draft/agent tab visibility,
retained eviction and explicit/tab close.

These define acceptance checks, not the outcome of an untested commit. No test
launches the installed Otto daemon. Native phone gestures, system audio and
user-specific providers still need device/environment review.
