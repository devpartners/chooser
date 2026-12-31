#!/usr/bin/env bash
set -euo pipefail
# ---------------------------------------------------------------------------
# test-azure-local.sh — Test the built app on local stand-ins for Azure
#
# Usage:
#   ./scripts/test-azure-local.sh
#
# Runs the real Functions host with the Table Storage and Static Web Apps
# emulators. It's the only test that covers store-table.js, routing and headers.
#
# Lifecycle: routine — safe to re-run; touches nothing outside this computer.
# ---------------------------------------------------------------------------

usage() {
  cat <<USAGE
Usage: $(basename "$0")

Build the app and test it on local stand-ins for Azure. Takes about 30 seconds.
Lifecycle: routine — safe to re-run; touches nothing outside this computer.

Options:
  -h, --help  Show this help

Examples:
  $(basename "$0")
USAGE
  exit "${1:-0}"
}

case "${1:-}" in
  -h|--help|help) usage ;;
  '') ;;
  *) echo "Error: unknown option '$1'" >&2; usage 1 ;;
esac

need() {
  command -v "$1" &>/dev/null && return 0
  echo "Error: '$1' is not installed." >&2
  echo "  $2" >&2
  exit 1
}
need node "brew install node"
need func "brew install azure/functions/azure-functions-core-tools@4"
need lsof "It comes with macOS and most Linux systems"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
# shellcheck source=lib/clock.sh
source "$SCRIPT_DIR/lib/clock.sh"

TABLE_PORT=10002 # fixed by the emulator's connection string
API_PORT=7071
SITE_PORT=4380
for port in "$TABLE_PORT" "$API_PORT" "$SITE_PORT"; do
  if lsof -nP -iTCP:"$port" -sTCP:LISTEN >/dev/null; then
    echo "Error: port $port is in use. See what has it: lsof -nP -iTCP:$port -sTCP:LISTEN" >&2
    exit 1
  fi
done

START_TIME=$(date +%s)
echo "🚀 clock started ($(date '+%H:%M:%S'))"

echo "==> Building"
"$SCRIPT_DIR/build-dist.sh" >/dev/null
WORK="$(mktemp -d)"
cp -R "$REPO_ROOT/dist/." "$WORK/"

# Job control gives each service its own process group, so its children stop too.
set -m
PIDS=()
cleanup() {
  local status=$?
  for pid in "${PIDS[@]}"; do kill -- "-$pid" 2>/dev/null || true; done
  if [[ $status -eq 0 ]]; then rm -rf "$WORK"; else echo "Logs: $WORK/*.log" >&2; fi
}
trap cleanup EXIT

echo "==> Starting the emulators"
node "$REPO_ROOT/node_modules/azurite/dist/src/table/main.js" --inMemoryPersistence \
  --tablePort "$TABLE_PORT" --skipApiVersionCheck >"$WORK/table.log" 2>&1 &
PIDS+=($!)
(cd "$WORK/api" && FUNCTIONS_WORKER_RUNTIME=node STORAGE_CONNECTION_STRING='UseDevelopmentStorage=true' \
  HOST_PASSCODE='go pats' exec func start --port "$API_PORT") >"$WORK/api.log" 2>&1 &
PIDS+=($!)
(cd "$REPO_ROOT" && exec npx swa start "$WORK/web" --api-devserver-url "http://localhost:$API_PORT" \
  --port "$SITE_PORT") >"$WORK/site.log" 2>&1 &
PIDS+=($!)

ready=false
for _ in $(seq 1 60); do
  if curl -sf "http://localhost:$SITE_PORT/api/readyz" >/dev/null; then ready=true; break; fi
  sleep 1
done
[[ "$ready" == true ]] || { echo "Error: the emulators didn't start within a minute." >&2; exit 1; }

echo "==> Testing"
SITE="http://localhost:$SITE_PORT" TABLE_PID="${PIDS[0]}" node --test "$REPO_ROOT/tests/azure/stack.test.mjs"

DURATION=$(( $(date +%s) - START_TIME ))
echo "🏁 clock stopped (took $(format_duration "$DURATION"), ended $(date '+%H:%M:%S'))"
