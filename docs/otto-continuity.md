# Otto data and relay continuity

Otto keeps its existing app IDs, desktop renderer origin (`otto://app`), home folder
(`~/.otto`), and daemon identity when moving to the Paseo base.

## Checking a 0.9.35 home on Windows

From the checkout root, inspect the saved registries and chat links without
launching either desktop or writing a migration.

```powershell
node --import tsx scripts/otto/check-upgrade-home.mjs "$env:USERPROFILE\.otto"
```

Exit code 1 means there are issues to review, including an existing daemon PID
file. Exit code 2 means inspection could not finish. A running daemon can change
records during the check. Repeat after exiting Otto and its daemon normally.
Keep the PID file intact if the ownership of a home is unclear.

Paseo 0.22 supports workspaces without a project. The 0.9.35 reader requires a
project ID on every row, so a single projectless record could invalidate the
whole list. On first use the new daemon imports `projects/workspaces.json` into
`projects/workspaces.v2.json`. Later starts use only v2. Edits made through the
old desktop after that import do not appear in v2. The check compares the old
file with Otto's original snapshot when both registries exist. Resolve any
divergence with both copies preserved.

Before switching, keep an independent offline backup of the home, desktop
profile, provider sessions, repositories and worktrees, including project
Knowledge. Test the packaged update with a disposable copy in an isolated
Windows profile or VM. Copied metadata can still refer to real directories,
integrations and scheduled jobs. Check a long and an archived conversation,
an attachment, an unsent draft and a Knowledge document. Restart and check
again. The metadata check alone cannot establish transcript recovery.

For the actual switch, install the verified Otto desktop update under the
same Windows account and start Otto normally with the old version stopped.
The installed app keeps the `otto://app` profile. The development command
`npm run dev:win:desktop` uses its own Electron profile and localhost origin.
In a fresh PowerShell session in the **disposable test environment only**,
an explicit home selects a copy for testing the development daemon.

```powershell
$env:OTTO_HOME = 'C:\OttoReview\home-copy'
node --import tsx scripts/otto/check-upgrade-home.mjs "$env:OTTO_HOME"
if ($LASTEXITCODE -eq 0) { npm run dev:win:desktop }
```

An inherited `PASEO_HOME` takes precedence over `OTTO_HOME`. The managed
daemon can use the saved endpoint and relay settings from the selected home.
Changing the launcher's requested port alone does not isolate a copy.

## Daemon stores

Before loading an existing home, Otto takes a private, one-time copy of the stores
Paseo reads or rewrites in `otto-0.9-backup/`. The initialization marker is written
only after that snapshot completes. A home with projects or chats but no config
still receives a backup. Otto copies the stores to a private staging directory,
then publishes the completed directory in one rename. If the destination exists
without a completion marker, startup stops and leaves it intact. Preserve the
unfinished copy separately before retrying. Models and unrelated files are
not copied.

Paseo rejects configuration keys it does not recognize. Otto separates these into
`otto-config.json`, keeps the original as `config.json.otto-0.9.bak`, and leaves
Paseo's settings in `config.json`. Invalid Paseo settings still fail validation.
Otto-only speech model selections are preserved with their model-specific settings
so the base runtime can start with its supported defaults.

Otto carries forward a provider's 0.9 tool disablement, individual exclusions
and group selections. On first migration the original fields stay in
`otto-config.json` and the provider's active policy also excludes the matching
Paseo tools. Explicit V2 group selections take precedence, including an empty
selection. A disabled legacy operation remains blocked under its new name.
When several older Knowledge mutations share one tool, excluding one of those
mutations blocks the combined tool. A malformed restriction disables tools
for that provider pending review.

Project, workspace, and agent writes preserve fields that their Paseo schema strips
from the previous disk record. Nested objects and array entries with stable `id`
values retain these fields too. They stay outside Paseo's runtime records and wire
projections. Paseo still owns edits and removal of its recognized fields, and
deleting a record does not resurrect it.

Concurrent readers share the initial registry load. A damaged or duplicate row
leaves healthy projects and workspaces readable, but blocks registry edits until
the file is repaired and the daemon restarts. Before saving, Otto checks the
on-disk registry again. It carries forward changes to Otto metadata and refuses
to replace externally changed identities or Paseo fields. An external editor
can still race a write after this check.

When a saved chat has a matching 0.9 Profile or personality snapshot, Otto
restores its Profile, Team instructions, voice, spinner and global prompt choice.
Only an exact match for Otto's generated role instructions gets the current
`list_profiles` and `create_agent` names or the ordinary orchestrator's
`workflow_catalog` and `workflow_operation` guidance. User-authored instructions take
precedence and the original snapshots stay on disk. Choosing a bare model clears
the binding across restarts. See [Agent Profiles](otto-agent-profiles.md).

Historical `agent-timelines` files remain unchanged at startup and while new
messages are recorded. Paseo's live timeline owner does not write new records to
that directory. Keeping these files preserves recovery and rollback evidence;
it does not turn them into a restored-history reader.

The daemon's `OttoProjectMetadata` adapter reads preserved project fields and
updates only Kanban and Knowledge fields under the same queue as project
rename/archive/removal. It checks the opened record revision inside that queue,
refuses inactive or corrupt records, and preserves unrelated values. The adapter
is internal: raw records and storage paths are not a plugin or client RPC.
External editors do not share the daemon's queue, so this is not a cross-process
transaction lock.

Old workspace ownership and hidden-state fields map to Paseo's current ownership
and background fields. Existing worktrees keep their `.git/otto/worktree.json`
metadata, and the daemon, CLI, and desktop continue sharing `otto.pid`.

## App storage

Metro resolves AsyncStorage through `packages/app/src/otto/async-storage.ts`. The
wrapper maps `@paseo:` and `@paseo/` keys to the existing `@otto:` and `@otto/` keys,
and `paseo-*` keys to `otto-*`. The replica database keeps its Otto name on web and
native. Existing paired hosts, preferences, and unsent drafts remain in place.

Otto keeps the first recovery copy of protected settings, draft and layout data.
If a copy cannot be saved, the original stays readable. Writes and deletions retry
the copy and stop if it still fails. A batch makes all required copies before
changing any live keys. The storage backend still owns the batch write itself.
When space runs out during settings migration, Otto uses the decoded settings
and retries the migration on a later load. Explicit saves still report failures.
Clearing app storage removes the recovery copies too.

The composer recognizes both Otto and Paseo review attachment markers when it
reads older drafts. Review comments belong to the workspace review store. A
legacy marker leaves the draft text, other attachments and other chats intact.

Changes looks up review comments by host, workspace, checkout branch, diff mode,
base and whitespace setting. Search in files reads saved notes for matching lines
on that branch. Saving a search note attaches the current result excerpt. Opening
a diff leaves other workspace attachments intact. Acknowledging a submission
removes only the comment versions actually included. Unmatched lines and edits
made while sending stay in the draft store.

## Hosted relay

The daemon config and saved app host profiles migrate `relay.otto-code.me` endpoints
to `relay.paseo.sh:443` with TLS. Other self-hosted endpoints and direct connections
are preserved. Preferred relay connections follow the migration, and duplicate
connections are removed. The daemon's server ID and E2E keypair remain unchanged.

Paseo's relay transport, handshake, and wire identifiers are unchanged. Product
branding is separate from that protocol. Hub uses a separate, opt-in relationship;
a working relay does not establish Hub compatibility or enroll a daemon with Hub.

The opt-in server test `src/server/otto/hosted-relay.real.e2e.test.ts` pairs an isolated
daemon through the hosted relay, exchanges encrypted RPCs while reporting Otto
version `0.10.0`, and opens a second connection. Run it from `packages/server` with
`RUN_LIVE_RELAY_E2E=1 npx vitest run src/server/otto/hosted-relay.real.e2e.test.ts --bail=1`.

## Saved schedules

Unattended Claude sessions default to the SDK's guarded `dontAsk` mode.
The daemon recognizes that mode on resume and when resolving a child session.
It stays out of the interactive mode picker. An explicitly requested Plan or
Bypass mode still follows the provider's mode validation.

Otto Schedule metadata and run history survive supported rewrites. Current reviewed
AI/Graph Workflow and Artifact targets use the same scheduler as native agent targets;
see [Schedule ownership and extension contracts](otto-schedules.md).

New-agent Schedules can use a saved Scheduler Profile. Older Schedules that stored
a personality name can resolve it when the name identifies one eligible Profile.
**Team’s Scheduler** uses the active Team when the Schedule fires.

Two older formats need review before execution. A Workflow target needs a reference
to its saved Workflow. A new-agent target with a legacy provider policy such as
`approvalPolicy` or `sandboxMode` needs a supported configuration. Otto preserves
the original record and reports which setting needs attention.

Ordinary Paseo schedules keep their normal behavior. Explicit deletion removes the
selected executable record and retains its recovery copy in the owning store.
