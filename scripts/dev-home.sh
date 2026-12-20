#!/usr/bin/env bash

# OTTO(dev-isolation): configure Otto's lane before Paseo's launchers read it.
source "$(dirname "${BASH_SOURCE[0]}")/otto/dev-environment.sh"

default_dev_paseo_root() {
  git rev-parse --show-toplevel 2>/dev/null || pwd
}

seed_worktree_paseo_home() {
  local script_dir
  script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
  [ -n "${PASEO_DEV_SEED_HOME:-}" ] || return 0
  node "$script_dir/seed-dev-home.mjs" "$PASEO_DEV_SEED_HOME" "$1" >&2
}

configure_dev_daemon_config() {
  if [ -z "${PASEO_LISTEN:-}" ]; then
    return
  fi

  # OTTO(dev-isolation): seed only the script-managed config, without losing invalid input.
  node "$(dirname "${BASH_SOURCE[0]}")/otto/seed-dev-config.mjs" "$PASEO_HOME/config.json" "$PASEO_LISTEN"
}

resolve_dev_daemon_endpoint() {
  if [ -n "${PASEO_DEV_DAEMON_ENDPOINT:-}" ]; then
    echo "$PASEO_DEV_DAEMON_ENDPOINT"
    return
  fi

  case "${PASEO_LISTEN:-127.0.0.1:6788}" in
    0.0.0.0:*) echo "localhost:${PASEO_LISTEN#0.0.0.0:}" ;;
    127.0.0.1:*) echo "localhost:${PASEO_LISTEN#127.0.0.1:}" ;;
    *) echo "$PASEO_LISTEN" ;;
  esac
}

configure_dev_paseo_home() {
  # OTTO(dev-isolation): an explicit production or custom home is never a seed target.
  if [ "${PASEO_DEV_MANAGED_HOME:-0}" = "1" ]; then
    seed_worktree_paseo_home "$PASEO_HOME" || return 1
    configure_dev_daemon_config || return 1
  else
    mkdir -p "$PASEO_HOME"
  fi
}

configure_dev_command_env() {
  configure_dev_paseo_home
}

if [ "${BASH_SOURCE[0]}" = "$0" ]; then
  if [ "$#" -gt 0 ]; then
    configure_dev_command_env || exit 1
    exec "$@"
  fi

  configure_dev_paseo_home
fi
