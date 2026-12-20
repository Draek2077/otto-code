---
title: Configuration
description: Configure Otto via config.json, environment variables, and CLI overrides.
nav: Configuration
order: 40
category: Configuration
---

<!-- OTTO(website): retain Otto public site and manual content. -->

# Configuration

Otto loads configuration from a single JSON file in your Otto home directory, with optional environment variable and CLI overrides.

## Where config lives

By default, Otto uses `~/.otto` as its home directory. The configuration file is:

```bash
~/.otto/config.json
```

You can change the home directory by setting `OTTO_HOME` or passing `--home` to `otto daemon start`.

## Precedence

Otto merges configuration in this order:

1. Defaults
2. `config.json`
3. Environment variables
4. CLI flags

Lists append across sources (for example, `hostnames` and `cors.allowedOrigins`).

## Example

Minimal example that configures listening address, hostnames, and MCP:

```json
{
  "$schema": "https://otto-code.me/schemas/otto.config.v1.json",
  "version": 1,
  "daemon": {
    "listen": "127.0.0.1:6868",
    "hostnames": ["localhost", ".localhost"],
    "mcp": { "enabled": true }
  }
}
```

`daemon.hostnames` is the primary field. The old `daemon.allowedHosts` name still works as a deprecated alias for backward compatibility.

## Apply changes

After saving `config.json`, reload it:

```bash
otto reload
```

The daemon validates the complete file before applying anything. It applies runtime-safe changes and lists any settings that still need a restart. If it reports restart-required paths, run:

```bash
otto daemon restart
```

Runtime-safe settings include relay enablement, MCP settings, browser tools, hostnames, CORS origins, trusted proxies, Git process limits, agent and terminal profiles, provider definitions, metadata generation, the app base URL, provider catalog timeout, and the global plugin switch. Removing one of these settings applies its omitted-field behavior; removing a provider removes it from future launches.

New homes keep relay disabled when you remove `daemon.relay.enabled`. A daemon whose config already omitted this field when it started keeps the legacy relay-enabled behavior for compatibility. Set `daemon.relay.enabled` explicitly when editing an older config.

Idle runtime cleanup, the main listen address, authentication, relay endpoints and TLS, worktree allocation, the bundled web UI, logging, speech, voice, credentials, and local model settings require a restart. Reload applies other valid edits in the same file before reporting those paths.

Deployment environment variables and legacy supervisor flags remain authoritative. Reload reports a changed file setting under `overrideControlledPaths` when a launch override prevents it from taking effect. This includes startup settings such as listen addresses, passwords, relay endpoints and TLS, web UI settings, logging, speech, and voice configuration. List settings such as hostnames and CORS origins still append across sources, so values from `config.json` continue to apply. Stop and relaunch the deployment without the override to make the file value authoritative.

## Listen addresses

Set `daemon.listen` to one TCP address or a comma-separated list of TCP addresses, such as
`127.0.0.1:6868,100.101.102.103:6868`. A Unix socket or named pipe path is always one address, even
if it contains a comma. `OTTO_LISTEN` and `--listen` accept the same forms.

The first address is the main listener. Restart after changing it. Run `otto reload` to
apply changes to extra TCP listeners while the daemon is running. The daemon retries
extra addresses that are unavailable and reports their state in `otto daemon status`.
Removing an extra address disconnects clients using it.

Use a single address before downgrading to a daemon version that predates listen lists.

## Agent providers

Agent providers, both the first-class ones Otto ships with and custom entries you add under `agents.providers`, are documented on their own page.

See [Providers](/docs/providers) for the mental model and [Supported providers](/docs/supported-providers) for the full list of agents Otto can launch. For pointing Claude at Anthropic-compatible endpoints (Z.AI, Alibaba/Qwen), multiple profiles, custom binaries, ACP agents, and the `additionalModels` merge behavior, see [Custom providers](/docs/custom-providers). The full field reference lives on GitHub at [docs/custom-providers.md](https://github.com/Draek2077/otto-code/blob/main/docs/custom-providers.md).

## Idle runtimes

Otto releases resumable idle agent processes after one hour when its daemon baseline allows
cleanup and any implemented provider check agrees. Your next prompt resumes the same conversation. Disable this
for the entire host by turning off **Release idle agents** in **Settings → Host → Daemon**, or with:

```json
{ "agents": { "idleRuntimeCleanup": false } }
```

This setting defaults to `true`. Changes in Settings apply immediately; config-file edits apply
on config reload. Re-enabling keeps existing idle timestamps. There is no per-agent setting. Providers without a runtime safety check use the same daemon baseline and one-hour idle
period. Active work, descendants and pending finish notifications prevent cleanup. ACP adapters
also retain runtimes with running ACP terminals, including silent ones; exited terminals do not
prevent cleanup. This check does not inspect processes launched internally by the provider.

## Worktrees

New worktrees are created under `$OTTO_HOME/worktrees` by default. To place new worktrees somewhere else, set `worktrees.root`:

```json
{
  "worktrees": {
    "root": "/mnt/fast/otto-worktrees"
  }
}
```

Relative paths are resolved against `OTTO_HOME`. Existing worktrees remain where they are; changing this setting only changes where Otto creates and discovers Otto-managed worktrees going forward.

## Voice

Voice is configured through `features.dictation` and `features.voiceMode`. Provider credentials and options live inline at `features.dictation.stt`, `features.voiceMode.stt`, and `features.voiceMode.tts`.

For voice philosophy, architecture, and complete local/OpenAI setup examples, see [Voice docs](/docs/voice).

## Bundled web UI

The daemon can serve the browser web client from the same HTTP server. This is enabled in the official Docker image and disabled by default for normal CLI and desktop-managed daemons.

Enable it from the CLI:

```bash
otto daemon start --web-ui
```

Or set the environment variable:

```bash
OTTO_WEB_UI_ENABLED=true otto daemon start
```

Or persist it in `config.json`:

```json
{
  "features": {
    "webUi": {
      "enabled": true
    }
  }
}
```

When enabled, open the daemon HTTP origin, for example `http://localhost:6868/`, to load the web app. Static UI files load without daemon auth; API and WebSocket requests still require the configured password.

## Logging

Daemon logging uses separate console and file sinks by default:

- Console: `info` and above
- File (`$OTTO_HOME/daemon.log`): `trace` and above
- File rotation: `10m` max file size, `2` retained files total (active + 1 rotated)

```json
{
  "log": {
    "console": {
      "level": "info",
      "format": "pretty"
    },
    "file": {
      "level": "trace",
      "path": "daemon.log",
      "rotate": {
        "maxSize": "10m",
        "maxFiles": 2
      }
    }
  }
}
```

Legacy fields `log.level` and `log.format` are still supported and map to the new destination settings.

## Password authentication

A daemon password protects network access, including browser sessions and explicit targets such as `--host localhost:6868`. Health checks at `/api/health` remain public. The local CLI and Desktop connect through a private socket or named pipe and need no password.

The easiest way to set a password is with the CLI:

```bash
otto daemon set-password
```

This prompts for a password, writes the bcrypt hash to `config.json`, and tells you to restart the daemon. Authentication is a startup setting, so `otto reload` will also report it as restart-required.

Alternatively, set the `OTTO_PASSWORD` environment variable (plaintext, hashed automatically at startup):

```bash
OTTO_PASSWORD=my-secret otto daemon start
```

Or write the hash directly in `config.json`:

```json
{
  "daemon": {
    "auth": {
      "password": "$2b$12$..."
    }
  }
}
```

After setting a password, restart the daemon for the change to take effect.

### Connecting with a password

The CLI picks up a password from, in order:

1. The `password` query parameter on a `tcp://` host URI:

   ```bash
   otto --host "tcp://192.168.1.10:6868?password=my-secret" ls
   ```

2. The `OTTO_PASSWORD` environment variable, used as a fallback when the host carries no embedded password (works for `localhost:6868`, bare `host:port`, or `tcp://` hosts without a `password=` query):

   ```bash
   OTTO_PASSWORD=my-secret otto --host localhost:6868 ls
   OTTO_PASSWORD=my-secret otto --host 192.168.1.10:6868 ls
   ```

A `password=` in the URI always wins over the env var, so you can keep `OTTO_PASSWORD` set globally and still target a different daemon by spelling its password into the URI.

In the mobile app, enter the password in the direct connection setup screen.

## Relay

New homes write `daemon.relay.enabled: false`. Otto asks before enabling relay when you pair a device; existing homes keep their saved value. See [Connectivity](/docs/connectivity) to choose and configure a connection method, and [Security](/docs/security) for the relay encryption model.

Set the persisted value in `config.json`:

```json
{
  "daemon": {
    "relay": {
      "enabled": true
    }
  }
}
```

`OTTO_RELAY_ENABLED=true|false` overrides the persisted value for that daemon launch. The matching `otto daemon start --relay` and `--no-relay` flags have the same authority. Remove the launch override before changing relay from Otto Desktop or `otto daemon pair --relay`.

## Common env vars

- `OTTO_HOME`, set Otto home directory
- `OTTO_HOST`, set the daemon target for CLI commands
- `OTTO_PASSWORD`, on the daemon, the password to require (plaintext, hashed at startup); on the CLI, the password used to connect when the host URI doesn't include one
- `OTTO_LISTEN`, override `daemon.listen`
- `OTTO_RELAY_ENABLED`, enable or disable the outbound relay for this daemon launch
- `OTTO_HOSTNAMES`, override/extend `daemon.hostnames`
- `OTTO_ALLOWED_HOSTS`, deprecated alias for `OTTO_HOSTNAMES`
- `OTTO_WEB_UI_ENABLED`, enable or disable the daemon-served web UI
- `OTTO_WEB_UI_DIST_DIR`, override the daemon web UI build directory
- `OTTO_TRUSTED_PROXIES`, configure trusted reverse proxy ranges for `X-Forwarded-*` headers
- `OTTO_LOG_CONSOLE_LEVEL`, override `log.console.level`
- `OTTO_LOG_FILE_LEVEL`, override `log.file.level`
- `OTTO_LOG_FILE_PATH`, override `log.file.path`
- `OTTO_LOG_FILE_ROTATE_SIZE`, override `log.file.rotate.maxSize`
- `OTTO_LOG_FILE_ROTATE_COUNT`, override `log.file.rotate.maxFiles`
- `OTTO_LOG`, `OTTO_LOG_FORMAT`, legacy log overrides (still supported)
- `OPENAI_API_KEY`, `OPENAI_BASE_URL`, fallback speech credentials and base URL when neither a site value nor an endpoint env value is set
- `OPENAI_STT_API_KEY`, `OPENAI_STT_BASE_URL`, speech-to-text key and base URL fallbacks when no value is saved at the dictation or voice-mode STT site
- `OPENAI_TTS_API_KEY`, `OPENAI_TTS_BASE_URL`, text-to-speech key and base URL fallbacks when no value is saved at the voice-mode TTS site
- `OTTO_VOICE_LLM_PROVIDER`, override voice LLM provider (`claude`, `codex`, `opencode`)
- `OTTO_DICTATION_STT_PROVIDER`, `OTTO_VOICE_STT_PROVIDER`, `OTTO_VOICE_TTS_PROVIDER`, override voice provider selection (`local` or `openai`)
- `OTTO_LOCAL_MODELS_DIR`, control local model directory
- `OTTO_DICTATION_LOCAL_STT_MODEL`, override local dictation STT model
- `OTTO_VOICE_LOCAL_STT_MODEL`, `OTTO_VOICE_LOCAL_TTS_MODEL`, override local voice STT/TTS models
- `OTTO_DICTATION_LANGUAGE`, `OTTO_VOICE_LANGUAGE`, override dictation and voice STT language
- `OTTO_VOICE_LOCAL_TTS_SPEAKER_ID`, `OTTO_VOICE_LOCAL_TTS_SPEED`, optional local voice TTS tuning

## Schema

For editor autocomplete/validation, set `$schema` to:

```
https://otto-code.me/schemas/otto.config.v1.json
```
