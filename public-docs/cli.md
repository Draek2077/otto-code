---
title: CLI
description: "Otto CLI reference: manage projects, workspaces, chats, plugins, scripts, schedules, daemons, and permissions."
nav: CLI
order: 3
category: Getting started
---

<!-- OTTO(website): retain Otto public site and manual content. -->

# CLI reference

The Otto CLI lets you manage agents from your terminal. The CLI uses the same daemon as the app.

> **Agent orchestration:** You can tell coding agents to use the Otto CLI to spawn and manage other agents. This enables multi-agent workflows where one agent delegates subtasks to others and waits for results.

## Quick reference

```bash
otto run "fix the tests"            # Start an agent
otto ls                             # List non-archived agents
otto attach <id>                    # Stream agent output
otto send <id> "also fix linting"   # Send follow-up task
otto logs <id>                      # View agent timeline
otto stop <id>                      # Stop an agent
```

## Account usage

Show account quotas and balances from the host's usage sources:

```bash
otto usage
otto usage ls --refresh
otto usage ls --agent <agent-id>
otto usage inspect <report-id>
otto usage inspect <report-id> --refresh
```

`otto usage` is equivalent to `otto usage ls`. The summary groups windows and balances by account, with report IDs, source and account labels, status, and fetch timestamps. Missing values appear as `-`; unavailable and failed reports include their reasons.

Copy the full report ID from the list into `inspect` to see reset times, balances and units, plan details, supplied forecasts, and login failures with recovery instructions. Report IDs require exact matches.

`--agent` selects the account quota associated with an agent. It does not measure that agent's token consumption or cost. Use the full agent ID, and do not combine `--agent` with `inspect`.

Queries use the host's five-minute cache when available. Add `--refresh` to bypass it. Use `--host` or `--home` to [select a daemon](#select-one-daemon). Hosts without usage-source support return an update message.

For OpenRouter, set `OPENROUTER_API_KEY` in the daemon’s environment to show what the key spent today, this week, and this month in UTC. Set `OPENROUTER_MANAGEMENT_KEY` to show the remaining account credits. Each variable adds its own report to the host’s Usage panel and `otto usage`.

### Usage in scripts

```bash
otto usage ls --json
otto usage inspect <report-id> --json
otto usage ls --quiet
```

List JSON is always an array, including `[]` when no reports are returned. Inspect JSON is one report entry. Each entry includes `id`, `sourceId`, `sourceLabel`, `account`, `fetchedAt`, and a nested `report`. Read `report.status` before accessing its data:

| Status        | Fields                                                                 |
| ------------- | ---------------------------------------------------------------------- |
| `available`   | `windows`, with optional `planLabel`, `balances`, and `details`        |
| `unavailable` | `problem`, describing expired or rejected credentials or missing quota |
| `error`       | `error`, the failure message                                           |

Entries may also include `loginErrors`. Structured output preserves numeric values and optional fields. Standard `--format yaml`, `--no-headers`, and `--no-color` options are supported; `--quiet` prints full report IDs.

A completed query exits with status `0`, including when individual reports are unavailable or failed. Connection or request failures, unsupported hosts, unknown report IDs, and conflicting selectors exit with status `1` and write the error to stderr. Human output says **No usage reports returned** for an empty result; this does not establish whether account discovery succeeded for every source.

## Connected hosts

`--host` selects the daemon whose saved connections you manage. Registrations use their
`registrationId`, not their label.

```sh
otto --host localhost:6868 host add 'ssh://deploy@build-box' --label build-box --meta team=infra
otto --host localhost:6868 host ls --json
otto --host localhost:6868 host inspect hst_123
otto --host localhost:6868 host update hst_123 --meta team=tools --remove-meta obsolete
otto --host localhost:6868 host update hst_123 --connection 'ssh://deploy@new-address'
otto --host localhost:6868 host disable hst_123
otto --host localhost:6868 host enable hst_123
otto --host localhost:6868 host rm hst_123
```

Add accepts TCP/host-and-port, `ws://`/`wss://`, local socket/pipe, SSH, and relay/pairing URLs.
SSH connects to an already running daemon. Add `?password=...` to an SSH URI when that daemon requires a password (`&password=...` after `daemonPort`). Unreachable targets remain saved and retry automatically.
`ls` includes disabled and failed hosts. `inspect` includes safe connection details and recovery guidance.
JSON output never includes connection credentials.

`update --meta` replaces supplied keys; `--remove-meta` removes keys. Replacing a connection retains
the pinned daemon identity. Add `--replace-identity` with `--connection` only after verifying a changed
destination. `rm` removes the saved connection; agents and workspaces on that host keep running.

## Provider diagnostics

Ask the daemon to inspect the provider environment it actually uses:

```bash
otto provider diagnostic claude
otto provider diagnostic codex --json
otto --host devbox:6868 provider diagnostic opencode
```

The diagnostic includes the configured command, daemon `PATH` and shell, matching binaries, resolved path, version, model count, and provider status. Use the global `--host` option for a remote daemon. This is the same diagnostic shown under **Settings → your host → Providers → provider → Diagnostic report**.

## Running agents

Use `otto run` to start a new agent with a task:

```bash
otto run "implement user authentication"
otto run --provider codex "refactor the API layer"
otto run --background "run the focused test suite"
otto run --new-workspace worktree --worktree-mode branch-off --new-branch feature/x --base origin/main "implement feature X"
otto run --workspace <workspace-id> "review the current diff"
otto run --output-schema schema.json "extract release notes"
otto run --output-schema '{"type":"object","properties":{"summary":{"type":"string"}},"required":["summary"]}' "summarize release notes"
```

When an existing Otto agent runs the same command, Otto recognizes it through `PASEO_AGENT_ID`. Without explicit placement, the new agent becomes its subagent in the same workspace. `--workspace` can place that subagent elsewhere without changing its parent.

Use `--output-schema` to return only matching JSON output. You can pass a schema file path or an inline JSON schema object. This mode cannot be used with `--background`.

By default, `otto run` waits for completion. Use `--background` to return immediately while the agent keeps running.

## Projects

Register the current directory as a project, then list the projects known to the daemon:

```bash
cd ~/dev/my-app
otto project create
otto project ls
```

Use the project ID from `otto project ls` to rename, reset, or delete a project:

```bash
otto project rename <project-id> "My app"
otto project rename <project-id> --reset
otto project delete <project-id> [--force]
```

`--reset` restores the name derived from the project directory. Deleting a project archives its active workspaces, disposes Otto-managed worktrees, and removes the project from Otto without deleting the project directory. If any active workspace warns (such as uncommitted changes, a running agent, or a plugin guard), `project delete` exits `1` with `PROJECT_REMOVE_BLOCKED` without changing anything; pass `--force` to remove anyway.

For a local daemon, `otto project create [path]` defaults to the current directory and resolves relative paths on the CLI machine. When you use the global `--host` option or `OTTO_HOST`, provide a path that the target daemon can access:

```bash
otto --host devbox:6868 project create /srv/repos/api
```

The remote daemon interprets that path on its own machine. See [Workspaces](/docs/workspaces) for how projects group working directories and sessions.

## Workspaces

Create a workspace independently when you want to prepare its files before starting an agent:

```bash
otto workspace create --isolation local --path ~/dev/my-app --title main

otto workspace create \
  --isolation worktree \
  --path ~/dev/my-app \
  --mode branch-off \
  --new-branch feature/auth \
  --worktree-slug feature-auth \
  --base origin/main

otto workspace create \
  --isolation worktree \
  --path ~/dev/my-app \
  --mode checkout-branch \
  --branch feature/existing \
  --worktree-slug existing-copy

otto workspace create \
  --isolation worktree \
  --path ~/dev/my-app \
  --mode checkout-pr \
  --pr-number 2186
```

Then list, use, rename, or archive it:

```bash
otto workspace ls
otto run --workspace <workspace-id> "implement authentication"
otto workspace rename <workspace-id> "Auth rework"
otto workspace rename <workspace-id> --reset   # back to the branch or directory name
otto workspace archive <workspace-id>
```

Add `--forge <name>` to PR checkout when Otto cannot infer the forge from the source checkout. See [Git worktrees](/docs/worktrees) for setup hooks and services.

Inside an agent session, `PASEO_WORKSPACE_ID` holds the agent's own workspace ID, so an agent can run `otto workspace rename "$PASEO_WORKSPACE_ID" "Auth rework"` or `otto workspace archive "$PASEO_WORKSPACE_ID"` even when other workspaces share its directory.

Add `--forge <name>` to PR checkout when Otto cannot infer the forge from the source checkout. See [Git worktrees](/docs/worktrees) for setup hooks and services.

## Terminals

Use the workspace ID when multiple workspaces share a directory:

```bash
otto terminal create --workspace <workspace-id> --name Development
otto terminal ls --workspace <workspace-id> --json
otto terminal send-keys <terminal-id> -l "echo ready"
otto terminal send-keys <terminal-id> Enter
otto terminal capture <terminal-id>
otto terminal kill <terminal-id>
```

Creation defaults to the workspace directory. Add `--cwd <absolute-path>` to change the process directory while keeping that workspace as the owner. Unknown and archived workspace IDs fail.

Without `--workspace`, creation opens the project at `--cwd` or the current directory and reuses its oldest active workspace. Listing without `--workspace` filters by `--cwd` or the current directory and can include multiple workspaces. `ls --all` lists every terminal on the host and cannot be combined with directory or workspace filters.

Create and list results include `id`, `name`, `cwd`, and `workspaceId`. Use `--json` for structured output and the global `--host` option to target another daemon. These commands require a host that supports the [workspace terminal API](/docs/sdk/reference#clientterminals); older hosts return an update message.

## Workspace scripts

List, start, and stop the scripts configured in a workspace's `otto.json`:

```bash
otto script ls
otto script start web
otto script stop web
```

By default, Otto selects the workspace whose directory is the current directory. Pass `--cwd <path>` to select a different directory, or `--workspace <workspace-id>` when a directory has multiple workspaces. Use the global `--host` option to target another daemon. These commands also accept standard output options such as `--json`.

The output includes each script's lifecycle and supervised terminal ID. Services also include their assigned port, proxy URL, and health. See [Git worktrees](/docs/worktrees#scripts-and-services) for `otto.json` configuration.

## Plugins

> **Trust every plugin you add.** `otto plugin add` and `otto plugin install` mean “I trust this codebase.” Plugin server code and Git preparation commands run unsandboxed with the daemon user's access on the daemon host; client contributions run inside Otto. Dependencies and future updates are part of that decision. With the global `--host` option, commands run on the remote daemon host.

Create and manage trusted plugins on a daemon:

```bash
otto plugin init ./plugin
otto plugin init ./plugin --server-only
otto plugin install ./plugin
otto plugin add owner/slug
otto plugin add git:owner/repository
otto plugin add https://gitlab.com/group/repository.git --ref main
otto plugin add git:owner/monorepo:plugins/review
otto plugin ls [id]
otto plugin update my-plugin
otto plugin update --all
otto plugin reload my-plugin
otto plugin logs my-plugin
otto plugin disable my-plugin
otto plugin enable my-plugin
otto plugin remove my-plugin
```

GitHub shorthand checks an existing host directory first. Append `:<directory>` for a plugin in a
monorepo. `otto plugin ls [id]` does not contact the remote. `otto plugin logs <id>` returns the
plugin's recent daemon-side stdout and stderr. Add `--json` for structured entries, or run
`otto --host <target> plugin logs <id>` for another daemon. See the
[Plugin reference](/docs/plugins/reference) for installation, trust, lifecycle, and log-retention
behavior.

## Listing agents

```bash
otto ls                    # Non-archived agents in active workspaces
otto ls -a                 # Also include archived and background agents, with a BACKGROUND column
otto ls -g                 # Non-archived agents across all workspaces
otto ls -a -g --json       # All agents, including archived, as JSON
otto ls --background       # Also include background agents and agents in background workspaces
```

## Streaming output

Use `otto attach` to stream an agent's output in real-time:

```bash
otto attach abc123   # Attach to agent (Ctrl+C to detach)
```

Agent IDs can be shortened, `abc` works if it's unambiguous.

## Sending messages

Send follow-up tasks to a running or idle agent:

Use the recipient's agent ID from `otto ls`, or [copy it from the agent's tab](/docs/orchestration-workflows#send-a-prompt-to-another-agent).

```bash
otto send <id> "now run the tests"
otto send <id> --image screenshot.png "what's wrong here?"
otto send <id> --no-wait "queue this task"
```

Leave `--behavior` out unless the message cannot wait. The defaults depend on who sends:

- From an agent (`PASEO_AGENT_ID` set), the default is `queue`. The message waits until the recipient's running turn ends. `--behavior steer` adds the message to the running turn, and `--behavior interrupt` stops the turn and starts a new one with the message. A steer or interrupt also delivers the messages you queued before it, in order.
- From a person, the default is `interrupt`. `--behavior steer` adds the message to the running turn instead.

If the recipient's provider cannot steer, `steer` interrupts the running turn instead. With `--no-wait`, the output says what happened to an agent's message and how to deliver a queued message now.

## Viewing logs

```bash
otto logs <id>                  # Full timeline
otto logs <id> -f               # Follow (streaming)
otto logs <id> --tail 10        # Last 10 entries
otto logs <id> --filter tools   # Only tool calls
```

## Waiting for agents

Block until an agent finishes its current task:

```bash
otto wait <id>
otto wait <id> --timeout 60   # 60 second timeout
```

Useful in scripts or when one agent needs to wait for another.

## Schedules

Run an agent on an interval or a cron. See [Schedules from the CLI](/docs/schedules-cli) for the full reference.

```bash
otto schedule create --every 30m --cwd ~/dev/my-app "Continue the refactor and leave a note."
otto schedule ls
otto schedule pause <id>
```

## Artifacts

Inspect and manage durable artifacts from the terminal. See [Artifacts](/docs/artifacts) for storage, recovery, and update behavior.

```bash
otto artifact ls
otto artifact ls --project ~/dev/my-app
otto artifact create "Release report" --project ~/dev/my-app --provider codex --description "Interactive release readiness report"
otto artifact data <id>
otto artifact update-data <id> --data '{"visits":42}'
otto artifact regenerate <id>
otto artifact cancel <id>
otto artifact repair <id>
otto artifact move <id> --to repository
```

`update-data` replaces only the artifact's declared JSON data contract. It does not regenerate or redesign the HTML. Use `regenerate` only when you explicitly want a new visual output.

## Permissions

Agents may request permission for certain actions. Manage these from the CLI:

```bash
otto permit ls                # List pending requests
otto permit allow <id>        # Allow all pending for agent
otto permit deny <id> --all   # Deny all pending
```

## Agent modes

Change an agent's operational mode (provider-specific):

```bash
otto agent mode <id> --list   # Show available modes
otto agent mode <id> bypass   # Set bypass mode
otto agent mode <id> plan     # Set plan mode
```

## Daemon management

```bash
otto daemon start             # Start the daemon
otto daemon start --web-ui    # Start and serve the bundled web UI
otto daemon status            # Check status
otto reload                    # Reload config.json (top-level alias)
otto daemon reload             # Reload config.json
otto daemon stop              # Stop the daemon
```

Reload validates the whole file, applies runtime-safe changes, and reports `appliedPaths`, `restartRequiredPaths`, and `overrideControlledPaths`. Human output prints `otto daemon restart` only when a changed setting needs it. Use `--json` or `--format yaml` for the structured result. Run `otto --host <target> reload` to reload a remote daemon's own configuration file. An older host that does not support reload returns an update-host error.

`restart` requests a replacement worker from the existing supervisor. It rereads the file and retains the supervisor's original environment and arguments. Success confirms a different ready worker, following a changed address for a home target. It never starts a stopped daemon or refreshes the supervisor binary. A timeout reports whether the request was acknowledged; it does not prove why reconnection failed.

`stop --home` waits for that local supervisor to exit. On POSIX it signals the supervisor without contacting a TCP endpoint. On Windows it uses the ready daemon's shutdown RPC; an unbound instance requires explicit `--force`. `--force` permits forced process-tree cleanup after the graceful timeout (default 15 seconds). `stop --host` only reports **shutdown requested**; remote process exit is not verified. A service manager may start another instance after the captured supervisor exits.

`status` separates local supervisor state, its published endpoint, the configured address, and RPC reachability. A stopped home is never probed at its configured address. An unbound live supervisor is **not ready**. If an authenticated local connection remains open but status details time out, the result stays `reachable` with a note explaining the unavailable details. Worker and provider fields are omitted. An explicit `--host` query still fails when its status request fails.

`reload` validates the file, applies runtime-safe changes, and reports `appliedPaths`, `restartRequiredPaths`, and `overrideControlledPaths`. It never implicitly restarts. Use `--json` or `--format yaml` for structured results. An older host lacking the capability reports that it needs an update.

The root aliases `start`, `status`, `restart`, `reload`, and `pair` use the same commands as `daemon`. Root `run` and `stop` remain agent operations.

### Foreground deployments and migration

Use environment overrides with the foreground deployment command:

```bash
OTTO_LISTEN=127.0.0.1:6799 OTTO_RELAY_ENABLED=false otto daemon run --home ~/paseo-test
```

It stays attached until the supervisor exits or you cancel, without a readiness timeout. Worker restart retains these launch inputs. Stop and relaunch the deployment to change them. If the home already has a live supervisor, `run` returns `already_running` without owning or launching a foreground process.

Managed `start` ignores inherited daemon-setting overrides, including `PORT`, `OTTO_LISTEN`, relay, voice, and web UI settings. It preserves provider credentials and executable/runtime controls. `start --foreground` is removed; use `daemon run`. Former start/restart configuration flags such as `--port`, `--no-relay`, and `--web-ui` fail before side effects, with the corresponding `config set` migration. See [configuration edits](/docs/configuration#apply-changes).

### Select one daemon

Every daemon-connected CLI command accepts global `--home` or `--host`, before or after the command. A home selects a local supervisor's published endpoint; a host selects an explicit endpoint. There is no configured-address or default-port fallback.

| Selectors                                  | Result                                                 |
| ------------------------------------------ | ------------------------------------------------------ |
| `--home`                                   | That local home, overriding both environment selectors |
| `--host`                                   | That endpoint, overriding both environment selectors   |
| Both flags, or conflicting duplicate flags | `TARGET_AMBIGUOUS`                                     |
| Only `OTTO_HOME` or only `OTTO_HOST`       | The corresponding target                               |
| Both environment selectors, without a flag | `TARGET_AMBIGUOUS`                                     |
| Neither                                    | Default local home, `~/.otto`                          |

Local-only `start`, `daemon run`, `config`, `onboard`, and `set-password` reject explicit `--host` and ignore `OTTO_HOST`. Endpoint operations retain TCP, Unix socket, Windows pipe, SSH, and pairing-offer transports. A host-side CLI controlling a container needs `--host` or `OTTO_HOST`.

Relay pairing connections allow up to 90 seconds for the initial handshake.

## Hub

These commands connect Otto to [Paseo Hub](/docs/hub). Hub uses its own trigger paths and template names.

```bash
otto hub login [url]          # Approve and store organization-scoped CLI access
otto hub init                 # Create and optionally deploy a starter trigger here
otto hub connect [url]        # Enroll this daemon using CLI access
otto hub projects             # List legacy projects in the authenticated organization
otto hub status               # Show the current Hub relationship
otto hub permissions list     # Show what this Hub may do on this daemon
otto hub permissions grant hub.execute    # Let Hub automations run agents here
otto hub permissions revoke hub.execute   # Take it back
otto hub disconnect           # End it
otto hub deploy               # Validate and install .paseo/triggers/*.yml
otto hub deploy --dry-run     # Validate without installing
otto hub deploy -p <project>   # Deploy an existing legacy project bundle
otto hub run <trigger> [prompt]  # Start a manual.run trigger
otto hub logout               # Remove the active stored CLI login
```

Run `otto hub deploy` from the repository root. By default, it reads every direct `.paseo/triggers/*.yml` file in deterministic path order and validates all triggers before installing them one at a time.

If an installation fails after earlier ones succeeded, the error lists the installed files. `--dry-run` validates without creating or activating revisions. Pass `-p, --project <slug>` for an existing legacy project bundle.

`otto hub login` opens the Hub approval page and stores an organization-scoped CLI credential under `OTTO_HOME`. In an interactive terminal, it offers to connect this daemon (default yes) and separately asks whether to grant `hub.execute` (default no).

`--json` and non-TTY logins never prompt. The stored CLI login stays separate from the daemon relationship created by `connect`.

`otto hub init` requires a TTY, signs in and connects the daemon as needed, and selects a ready integration (or sends you to **Hub → Apps** if none is ready). It then prompts for an enabled provider on your daemon that exposes both a selectable model and at least one execution mode.

Providers that report zero execution modes (such as Pi) are filtered out by `otto hub init`, but can still be configured in the Hub dashboard or in `.paseo/triggers/*.yml` and deployed with `otto hub deploy`.

Setup next asks for the allowed sender identity (GitHub username, Slack member ID, or Discord user ID), validates the trigger against the connected daemon, writes `.paseo/triggers/<provider>-help.yml`, and asks whether to deploy. Replacing an existing starter file requires confirmation while preserving other trigger files. See the [generated starter trigger](/docs/hub/configuration#generated-starter-trigger).

`otto hub run` starts a trigger that has a `manual.run` event:

```bash
otto hub run triage
otto hub run deploy -i environment=staging "ship the hotfix"
RUN_ID=$(otto hub run triage --prompt-file report.md --quiet)
```

Set declared inputs with `-i name=value`, once per input. A value cannot contain spaces; put free text in the prompt or in `--prompt-file`. Hub receives inputs and prompt as one string, so `${{ paseo.prompt }}` starts with the `name=value` pairs, and pairs at the start of the prompt or prompt file set inputs too. If that text is untrusted, set every declared input with `-i`; Hub rejects a second value. In a terminal, omit the trigger to pick one, and answer for any required input you left out. Non-TTY, `--json`, and `--quiet` runs never prompt.

The command exits `0` when Hub accepts the run. It does not wait for the run to finish; follow it under **Activity** in Hub. In CI, set `PASEO_HUB_URL` and `PASEO_HUB_API_KEY`. The key needs `runs:dispatch`; add `configuration:validate` so `-i` names are checked before the run starts. The sender name is `paseo-cli`; pass `--actor <name>` when the trigger's `filters.from_users` restricts senders. If you don't know whether Hub received a request, retry with the `--delivery-key` from the error so the run starts once. Hub keeps the first request sent with a key, so use a new key when you change anything.

Interactive `otto hub logout` checks for a daemon connected to the same Hub and asks whether to disconnect it before deleting the login. JSON and non-interactive logouts never prompt or disconnect unless you pass `--disconnect-daemon` (with optional `--force`). If disconnection fails, the login stays intact.

Every Hub command resolves its destination and credentials in order:

- Origin precedence: explicit `[url]` or `--hub`, then `PASEO_HUB_URL`, then the active stored login, then `https://hub.paseo.sh`.
- Credential precedence: `--api-key <secret>`, then `PASEO_HUB_API_KEY`, then a stored login matching the exact resolved origin.
- API keys passed via flags or environment variables are never written to disk, and stored credentials are never sent to another origin.

Human output prints the resolved destination before each action, while `--json` writes machine-readable output including the normalized Hub origin. Diagnostics name file paths without printing contents or credentials.

See [Daemons in Hub](/docs/hub/daemons), [Hub configuration](/docs/hub/configuration), and the [Hub public API](/docs/hub/api).

## Connecting to a remote daemon

The global `--host` option accepts a direct target (`host:port`, a unix socket, or a Windows pipe), an SSH URI, or a pairing offer URL, the same `https://app.otto-code.me/#offer=...` link the mobile app uses for QR pairing. With an offer URL the CLI connects through the Otto relay with end-to-end encryption, so you can drive a daemon on another machine without exposing it to the network.

For an existing daemon reachable through SSH, use `otto --host ssh://user@host ls`. The remote daemon defaults to port `6868`; the SSH URI supports an explicit `daemonPort` override. SSH does not install or start the remote daemon. See [SSH connectivity](/docs/connectivity#ssh).

Get an offer URL from the daemon you want to control:

```bash
otto daemon pair          # asks before enabling relay, then prints the QR and link
otto daemon pair --relay  # enables relay without prompting
otto daemon pair --json   # structured output; never prompts
```

Relay is off for new installations. In non-interactive or JSON mode, a disabled relay returns a `RELAY_DISABLED` error; pass `--relay` to provide explicit consent. Relay pairing is end-to-end encrypted. See [Security](/docs/security).

Use it from anywhere:

```bash
otto --host 'https://app.otto-code.me/#offer=eyJ2IjoyLC...' ls
otto --host "$OFFER_URL" run "fix the failing tests"
```

You can also set it once via `OTTO_HOST` instead of passing `--host` on every command. An explicit flag overrides the environment variable.

## Multi-agent workflows

The CLI is designed to be used by agents themselves. You can instruct an agent to spawn sub-agents for parallel work:

```bash
# Agent A spawns Agent B and waits for it
otto run --background "implement the API" --name api-agent
otto wait api-agent
otto logs api-agent --tail 5
```

Simple implement + verify loop:

```bash
# Requires jq
while true; do
  otto run --provider codex "make the tests pass" >/dev/null

  verdict=$(otto run --provider claude --output-schema '{"type":"object","properties":{"criteria_met":{"type":"boolean"}},"required":["criteria_met"],"additionalProperties":false}' "ensure tests all pass")
  if echo "$verdict" | jq -e '.criteria_met == true' >/dev/null; then
    echo "criteria met"
    break
  fi
done
```

This pattern enables hierarchical task decomposition, a lead agent can break down work, delegate to specialists, and synthesize results.

## Output formats

Most commands support multiple output formats for scripting:

```bash
otto ls --json                # JSON output
otto ls --format yaml         # YAML output
otto ls -q                    # IDs only (quiet)
```

## Global options

- `--host <target>`, connect to a different daemon (`host:port`, unix socket, `ssh://user@host`, or `https://app.otto-code.me/#offer=...` for relay). See [Connecting to a remote daemon](#connecting-to-a-remote-daemon).
- `--json`, JSON output
- `-q, --quiet`, minimal output
- `--no-color`, disable colors
