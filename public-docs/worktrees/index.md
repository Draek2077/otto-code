---
title: Git worktrees
description: Run agents in isolated git worktrees with setup hooks, scripts, and long-running services.
nav: Git worktrees
order: 11
category: Workspaces
---

<!-- OTTO(website): retain Otto public site and manual content. -->

# Git worktrees

Git worktrees are one kind of workspace.

A [workspace](/docs/workspaces) is the place where a task happens. When that workspace is backed by a git worktree, Otto creates a separate directory on a separate branch so parallel agents never step on each other.

This page covers the git-specific details: where worktrees live, how branches are chosen, and how to configure setup hooks, scripts, terminals, and long-running services through `otto.json`.

## Layout and workflow

Worktrees live under `$OTTO_HOME/worktrees/` by default, grouped by a hash of the source checkout path. You can change the base directory with `worktrees.root` in `config.json`. Each worktree gets a random slug; the branch name is chosen when you first launch an agent.

```
~/.otto/worktrees/
└── 1vnnm9k3/               # hash of source checkout path
    ├── tidy-fox/           # worktree slug (branch set on first agent)
    └── bold-owl/
```

With a custom root, Otto keeps the same hashed layout under that directory:

```json
{
  "worktrees": {
    "root": "/mnt/fast/otto-worktrees"
  }
}
```

Plugins can choose a location anywhere on disk with [`worktree.create.before`](/docs/plugins/hooks#worktreecreatebefore). The [worktree-placement example](https://github.com/getpaseo/paseo/tree/main/plugin-examples/worktree-placement) places worktrees next to the source checkout. Otto validates the path, refuses an existing destination, and manages listing, archive, and deletion there. Recovery uses the recorded path without running creation hooks.

1. Create a workspace with worktree isolation, Otto creates the worktree and runs your setup hooks
2. Launch one or more agents in that workspace
3. Review the diff against the base branch
4. Merge or archive the workspace; after the last workspace using it is archived, Otto runs teardown and removes the worktree

Scheduled runs archive their workspaces when they finish by default. Turn off **Archive on finish** to [keep run workspaces](/docs/schedules#keep-run-workspaces) and their worktrees until you archive them.

## Create a worktree-backed workspace

In the app, set **Isolation** to **New worktree**, then pick a branch or a pull request. Next to the list, choose what the new worktree does with your pick:

- **Branch off** starts a new branch from it. Branches use this by default.
- **Check out** works on the branch itself. Pull requests use this by default.

When you branch off a pull request, the new branch starts at the pull request's latest commit and has no upstream. A push does not go to the pull request's branch. The workspace's base branch is the pull request's branch. For a pull request from a fork, it is the branch that the pull request merges into.

Git keeps a branch in one worktree at a time. If you check out a branch that a worktree already has, Otto selects that worktree under **Existing worktree** instead of making a copy.

The examples below use the current directory as the source checkout. Pass `--path ~/dev/my-app` to create the workspace from another checkout.

Branch off from a base branch:

```bash
otto workspace create \
  --isolation worktree \
  --mode branch-off \
  --new-branch feature/auth \
  --worktree-slug feature-auth \
  --base origin/main
```

Use `origin/main` rather than `main`. Otto fetches remote refs in the background, so the remote-tracking branch is current, while your local `main` is whatever you last pulled. An unqualified `main` resolves to that local branch first, and the worktree starts from stale history. Prefixing the remote names the fetched ref explicitly.

Check out an existing branch:

```bash
otto workspace create \
  --isolation worktree \
  --mode checkout-branch \
  --branch feature/existing \
  --worktree-slug existing-copy
```

Or open a pull request in its own workspace:

```bash
otto workspace create \
  --isolation worktree \
  --mode checkout-pr \
  --pr-number 2186
```

Add `--forge <name>` when Otto cannot infer the forge from the source checkout.

## Work in an existing worktree

To continue in a worktree that is already on disk, set **Isolation** to **Existing worktree** and pick it. The list shows every git worktree of the repository, including worktrees that you made with `git worktree add`. The workspace works on the branch that the worktree has checked out. Otto does not create a branch or run setup.

From the CLI, create a local workspace at the worktree's directory:

```bash
otto workspace create --isolation local --path ~/dev/my-app-feature
```

## Copy local files with .worktreeinclude

Use [`.worktreeinclude`](/docs/worktrees/worktreeinclude) to copy selected gitignored files, such as `.env`, from your source checkout before setup runs.

## otto.json

Drop a `otto.json` in your repo root. Otto reads it from the committed version of the base branch you picked, so uncommitted changes in other branches don't apply.

```json
{
  "worktree": {
    "setup": "npm ci",
    "teardown": "rm -rf .cache"
  },
  "scripts": {
    "test": { "command": "npm test" },
    "web": { "command": "npm run dev", "type": "service", "port": 3000 }
  }
}
```

## Setup and teardown

Plugins can use [`worktree.create.after`](/docs/plugins/hooks#worktreecreateafter) to write files before setup, terminals, and the first agent.

`setup` runs once after the worktree is created. Use setup to install dependencies and run project initialization. Use [`.worktreeinclude`](#copy-local-files-with-worktreeinclude) to copy ignored files such as `.env`. `teardown` runs during archive, before the directory is removed.

```json
{
  "worktree": {
    "setup": "npm ci\nnpm run db:migrate",
    "teardown": "npm run db:drop || true"
  }
}
```

Both fields accept a multiline shell script or an array of commands; commands run sequentially either way.

Commands run with the worktree as `cwd`. Use `$PASEO_SOURCE_CHECKOUT_PATH` to reach files in the original checkout (untracked config, local caches, etc).

Teardown commands share a one minute limit. Set `teardownTimeoutMs` to change it, in milliseconds:

```json
{
  "worktree": {
    "teardown": "docker compose down",
    "teardownTimeoutMs": 300000
  }
}
```

At the limit, Otto tries to stop the command and its child processes and stops waiting for output. If teardown fails or reaches the limit, the workspace still archives and the worktree stays on disk. `teardownTimeoutMs` accepts whole numbers from 1 to 2147483647. Other values use the default.

## Scripts and services

`scripts` are named commands you can run inside a worktree on demand. Mark one as a _service_ and Otto supervises it as a long-running process, assigns it a port, and routes HTTP traffic to it through the daemon's reverse proxy.

### Plain scripts

```json
{
  "scripts": {
    "test": { "command": "npm test" },
    "lint": { "command": "npm run lint" },
    "generate": { "command": "npm run codegen" }
  }
}
```

### Services

```json
{
  "scripts": {
    "web": {
      "type": "service",
      "command": "npm run dev -- --port $PASEO_PORT",
      "port": 3000
    },
    "api": {
      "type": "service",
      "command": "npm run api -- --port $PASEO_PORT"
    }
  }
}
```

Omit `port` to let Otto auto-assign one. Bind your process to `$PASEO_PORT` rather than hard-coding, each worktree gets a distinct port so multiple copies of the same service coexist.

### Public tunnels

Every running service listens on its allocated `http://localhost:<port>`. To share a running service over HTTPS, open the workspace **Scripts** menu, select **Tunnel**, and pick a registered tunnel provider such as Cloudflare Tunnel or Tailscale Funnel. Otto tears down the tunnel when you stop or restart the service, when the process exits, or when you archive the workspace.

### Service-to-service

Services launched from the same workspace see each other's local ports and URLs. Given `web` and `api` above, each process gets:

```
PASEO_PORT=3000                         # this service's port
PASEO_URL=http://localhost:3000         # this service's local URL
PASEO_SERVICE_API_PORT=51732
PASEO_SERVICE_API_URL=http://localhost:51732
PASEO_SERVICE_WEB_PORT=3000
PASEO_SERVICE_WEB_URL=http://localhost:3000
```

Script names are upper-cased and non-alphanumerics become `_`. Point your frontend at `$PASEO_SERVICE_API_URL` instead of hard-coding a port.

## Terminals

Open terminals automatically when a worktree is created. Useful for tailing logs or leaving a REPL ready to go.

```json
{
  "worktree": {
    "terminals": [
      { "name": "logs", "command": "tail -f dev.log" },
      { "name": "shell", "command": "bash" }
    ]
  }
}
```

## Environment variables

Otto keeps the upstream `PASEO_*` variable names in setup hooks and running services.

Setup, teardown, scripts, and services all see:

- `$PASEO_SOURCE_CHECKOUT_PATH`, the original repo root
- `$PASEO_WORKTREE_PATH`, the worktree directory
- `$PASEO_BRANCH_NAME`, the worktree's branch
- `$PASEO_WORKTREE_PORT`, legacy per-worktree port (prefer `$PASEO_PORT` inside services)

Services additionally get:

- `$PASEO_PORT`, this service's assigned port
- `$PASEO_URL`, this service's local URL
- `$PASEO_SERVICE_<NAME>_PORT` / `_URL`, peer service ports and URLs
- `$HOST`, `127.0.0.1` for local-only daemons, `0.0.0.0` when the daemon binds all interfaces

## CLI

```bash
otto workspace ls
otto run --workspace <workspace-id> "implement auth"
otto workspace rename <workspace-id> "Auth rework"
otto workspace archive <workspace-id>
```

For the common case, `otto run --new-workspace worktree --worktree-mode branch-off --new-branch feature/auth --base origin/main "implement auth"` creates both the workspace and its first agent.
