#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# deploy-azure.sh — Test, build and publish the site and API, then check it
#
# Usage:
#   ./scripts/deploy-azure.sh --subscription <id>
#   ./scripts/deploy-azure.sh --subscription <id> --dry-run
#
# GitHub Actions runs this on every push to main (.github/workflows/ci.yml).
#
# Lifecycle: routine — safe to re-run; use --dry-run to preview.
# ---------------------------------------------------------------------------
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
# shellcheck source=lib/clock.sh
source "$SCRIPT_DIR/lib/clock.sh"

SUBSCRIPTION="${AZURE_SUBSCRIPTION_ID:-}"
RESOURCE_GROUP="rg-famantics-chooser-prod"
APP_NAME="stapp-famantics-chooser-prod"
SITE_URL="https://chooser.famantics.com"
DRY_RUN=false

usage() {
  cat <<USAGE
Usage: $(basename "$0") --subscription <id> [options]

Test, build and publish the site and API, then check that it's up.
Lifecycle: routine — safe to re-run; use --dry-run to preview.

Options:
  --subscription <id>    Azure subscription ID or name
  --resource-group <rg>  Default: $RESOURCE_GROUP
  --name <name>          Name of the static web app. Default: $APP_NAME
  --url <url>            The address people use, checked after publishing. Default: $SITE_URL
  --dry-run              Test and build, but don't publish
  -h, --help             Show this help

Environment variables:
  AZURE_SUBSCRIPTION_ID  Used when --subscription is not given

Examples:
  $(basename "$0") --subscription my-sub
  $(basename "$0") --subscription my-sub --dry-run
USAGE
  exit "${1:-0}"
}

[[ $# -eq 0 && -z "$SUBSCRIPTION" ]] && usage 1
while [[ $# -gt 0 ]]; do
  case "$1" in
    -h|--help|help) usage ;;
    --dry-run) DRY_RUN=true; shift ;;
    --subscription|--resource-group|--name|--url)
      [[ $# -ge 2 && -n "$2" ]] || { echo "Error: $1 needs a value" >&2; exit 1; }
      case "$1" in
        --subscription)   SUBSCRIPTION="$2" ;;
        --resource-group) RESOURCE_GROUP="$2" ;;
        --name)           APP_NAME="$2" ;;
        --url)            SITE_URL="${2%/}" ;;
      esac
      shift 2 ;;
    *) echo "Error: unknown option '$1'" >&2; usage 1 ;;
  esac
done

need() {
  command -v "$1" >/dev/null && return 0
  echo "Error: '$1' is not installed." >&2
  echo "  $2" >&2
  exit 1
}
need az "brew install azure-cli"
need npm "brew install node"
[[ -d "$REPO_ROOT/node_modules" ]] || { echo "Error: dependencies are missing." >&2; echo "  npm run setup" >&2; exit 1; }
[[ -n "$SUBSCRIPTION" ]] || { echo "Error: say which subscription with --subscription" >&2; exit 1; }

HOST="$(az staticwebapp show --subscription "$SUBSCRIPTION" --resource-group "$RESOURCE_GROUP" --name "$APP_NAME" \
  --query defaultHostname --output tsv --only-show-errors)" || {
  echo "Error: can't find the static web app '$APP_NAME'. Create it first:" >&2
  echo "  ./scripts/provision-azure.sh --help" >&2
  exit 1
}

START_TIME=$(date +%s)
echo "🚀 clock started ($(date '+%H:%M:%S'))"
cd "$REPO_ROOT"

echo "==> Running the unit tests"
npm test --silent
echo "==> Building"
"$SCRIPT_DIR/build-dist.sh"
COMMIT="$(node -p 'require("./dist/api/src/build-info.json").commit')"

if [[ "$DRY_RUN" == true ]]; then
  echo "==> Dry run: would publish dist/ ($COMMIT) to https://$HOST and check $SITE_URL"
else
  echo "==> Publishing to https://$HOST"
  SWA_CLI_DEPLOYMENT_TOKEN="$(az staticwebapp secrets list --subscription "$SUBSCRIPTION" --resource-group "$RESOURCE_GROUP" \
    --name "$APP_NAME" --query properties.apiKey --output tsv --only-show-errors)"
  export SWA_CLI_DEPLOYMENT_TOKEN
  [[ -z "${GITHUB_ACTIONS:-}" ]] || echo "::add-mask::$SWA_CLI_DEPLOYMENT_TOKEN"
  npx swa deploy dist/web --api-location dist/api --api-language node --api-version 22 --env production

  # Azure can take a few minutes to switch to a new version after it says it's done.
  echo "==> Checking $SITE_URL"
  READY=""
  for _ in $(seq 1 30); do
    if READY="$(curl --silent --show-error --fail --max-time 20 "$SITE_URL/api/readyz")" && [[ "$READY" == *"\"commit\":\"$COMMIT\""* ]]; then break; fi
    READY=""
    sleep 10
  done
  [[ -n "$READY" ]] || { echo "Error: published, but $SITE_URL/api/readyz isn't healthy on $COMMIT yet." >&2; exit 1; }
  echo "    $READY"
  # Watch links go through the API, which adds the link preview. Make sure Azure passes them on properly.
  WATCH_PAGE="$(curl --silent --show-error --fail --max-time 20 "$SITE_URL/w/CHECK" || true)"
  if [[ "$WATCH_PAGE" != *"content=\"$SITE_URL/w/CHECK\""* ]]; then
    echo "Error: published, but watch links ($SITE_URL/w/...) don't open properly." >&2; exit 1
  fi
  echo "    Watch links and link previews work"
  echo "    Live at $SITE_URL"
fi

DURATION=$(( $(date +%s) - START_TIME ))
echo "🏁 clock stopped (took $(format_duration "$DURATION"), ended $(date '+%H:%M:%S'))"
