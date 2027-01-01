#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# build-dist.sh — Assemble dist/web and dist/api, ready to deploy
#
# Usage:
#   ./scripts/build-dist.sh
#
# Lifecycle: routine — safe to re-run; replaces dist/ each time.
# ---------------------------------------------------------------------------
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
source "$SCRIPT_DIR/lib/clock.sh"

usage() {
  cat <<USAGE
Usage: $(basename "$0")

Assemble dist/web and dist/api, ready to deploy.
Lifecycle: routine — safe to re-run; replaces dist/ each time.

Options:
  -h, --help          Show this help

Environment variables:
  SAMPLE_PHOTO_BILLY  A small square JPEG in base64, shown beside Billy on the
                      practice board. Without it, there's no photo.

Examples:
  $(basename "$0")
USAGE
  exit "${1:-0}"
}

case "${1:-}" in
  "") ;;
  -h|--help|help) usage ;;
  *) echo "Error: unknown option '$1'" >&2; usage 1 ;;
esac

command -v npm >/dev/null || { echo "Error: 'npm' is not installed." >&2; echo "  brew install node" >&2; exit 1; }

START_TIME=$(date +%s)
echo "🚀 clock started ($(date '+%H:%M:%S'))"
cd "$REPO_ROOT"

echo "==> Copying the site and the API"
rm -rf dist
mkdir -p dist
cp -R web dist/web
mkdir -p dist/api
cp -R api/src api/host.json api/package.json api/package-lock.json dist/api/
# The browser runs the same draw code as the API.
cp api/src/shared/draw.js dist/web/js/draw.js
if [[ -n "${SAMPLE_PHOTO_BILLY:-}" ]]; then
  [[ "$SAMPLE_PHOTO_BILLY" =~ ^/9j/[A-Za-z0-9+/]+=*$ ]] || { echo "Error: SAMPLE_PHOTO_BILLY isn't a JPEG in base64, on one line." >&2; exit 1; }
  printf "export const SAMPLE_PHOTOS = { Billy: 'data:image/jpeg;base64,%s' };\n" "$SAMPLE_PHOTO_BILLY" > dist/web/js/sample-photos.js
  echo "    With Billy's photo"
fi
# The API serves the watch page, with link-preview tags added.
mkdir -p dist/api/src/web
cp web/watch.html web/staticwebapp.config.json dist/api/src/web/

COMMIT="unknown"
if git rev-parse --verify --quiet HEAD >/dev/null 2>&1; then
  COMMIT="$(git rev-parse --short HEAD)"
  [[ -z "$(git status --porcelain)" ]] || COMMIT="$COMMIT-dirty"
fi
printf '{"commit":"%s","builtAt":"%s"}\n' "$COMMIT" "$(date -u '+%Y-%m-%dT%H:%M:%SZ')" > dist/api/src/build-info.json

echo "==> Installing the API's production dependencies"
npm ci --prefix dist/api --omit=dev --ignore-scripts --no-audit --no-fund --loglevel=error

echo "    Commit: $COMMIT"
DURATION=$(( $(date +%s) - START_TIME ))
echo "🏁 clock stopped (took $(format_duration "$DURATION"), ended $(date '+%H:%M:%S'))"
