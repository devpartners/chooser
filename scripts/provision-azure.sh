#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# provision-azure.sh — Create or update the Azure resources
#
# Usage:
#   ./scripts/provision-azure.sh --subscription <id> --passcode <secret>
#   ./scripts/provision-azure.sh --subscription <id> --open --dry-run
#
# Lifecycle: rare — run once per environment; idempotent, safe to re-run.
# ---------------------------------------------------------------------------
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
# shellcheck source=lib/clock.sh
source "$SCRIPT_DIR/lib/clock.sh"

SUBSCRIPTION="${AZURE_SUBSCRIPTION_ID:-}"
RESOURCE_GROUP="rg-famantics-chooser-prod"
LOCATION="eastus2"
APP_NAME="stapp-famantics-chooser-prod"
SKU="Free"
PASSCODE="${HOST_PASSCODE:-}"
OPEN=false
DRY_RUN=false

usage() {
  cat <<USAGE
Usage: $(basename "$0") --subscription <id> (--passcode <secret> | --open) [options]

Create or update the Azure resources: a static web app, a storage table and a budget.
Lifecycle: rare — run once per environment; idempotent, safe to re-run.

Options:
  --subscription <id>    Azure subscription ID or name
  --passcode <secret>    People need this to create a battle (watching never needs it)
  --open                 Let anyone who finds the site create battles
  --resource-group <rg>  Default: $RESOURCE_GROUP
  --location <region>    centralus, eastus2, westus2, westeurope, eastasia. Default: $LOCATION
  --name <name>          Name of the static web app. Default: $APP_NAME
  --sku <sku>            Free or Standard. Default: $SKU
  --dry-run              Show what would change, without changing it
  -h, --help             Show this help

Environment variables:
  AZURE_SUBSCRIPTION_ID  Used when --subscription is not given
  HOST_PASSCODE          Used when --passcode is not given (keeps it out of shell history)

Examples:
  $(basename "$0") --subscription my-sub --open --dry-run
  HOST_PASSCODE='go pats' $(basename "$0") --subscription my-sub
USAGE
  exit "${1:-0}"
}

[[ $# -eq 0 ]] && usage 1
while [[ $# -gt 0 ]]; do
  case "$1" in
    -h|--help|help) usage ;;
    --open)    OPEN=true; shift ;;
    --dry-run) DRY_RUN=true; shift ;;
    --subscription|--passcode|--resource-group|--location|--name|--sku)
      [[ $# -ge 2 && -n "$2" ]] || { echo "Error: $1 needs a value" >&2; exit 1; }
      case "$1" in
        --subscription)   SUBSCRIPTION="$2" ;;
        --passcode)       PASSCODE="$2" ;;
        --resource-group) RESOURCE_GROUP="$2" ;;
        --location)       LOCATION="$2" ;;
        --name)           APP_NAME="$2" ;;
        --sku)            SKU="$2" ;;
      esac
      shift 2 ;;
    *) echo "Error: unknown option '$1'" >&2; usage 1 ;;
  esac
done

command -v az >/dev/null || { echo "Error: 'az' is not installed." >&2; echo "  brew install azure-cli" >&2; exit 1; }
[[ -n "$SUBSCRIPTION" ]] || { echo "Error: say which subscription with --subscription" >&2; exit 1; }
if [[ "$OPEN" == true && -n "$PASSCODE" ]]; then
  echo "Error: choose either a passcode or --open, not both" >&2; exit 1
fi
if [[ "$OPEN" == false && -z "$PASSCODE" ]]; then
  echo "Error: choose who can create battles: --passcode <secret>, or --open for anyone" >&2; exit 1
fi
if ! az account show --subscription "$SUBSCRIPTION" --output none 2>/dev/null; then
  echo "Error: not logged in, or no access to subscription '$SUBSCRIPTION'." >&2
  echo "  az login" >&2
  exit 1
fi

START_TIME=$(date +%s)
echo "🚀 clock started ($(date '+%H:%M:%S'))"
echo "    Subscription:   $SUBSCRIPTION"
echo "    Resource group: $RESOURCE_GROUP ($LOCATION)"
echo "    Static web app: $APP_NAME ($SKU)"

GROUP_EXISTS="$(az group exists --subscription "$SUBSCRIPTION" --name "$RESOURCE_GROUP")"
# A new budget has to start this month. One that exists keeps the start it has.
BUDGET_START=""
if [[ "$GROUP_EXISTS" == true ]]; then
  BUDGET_START="$(az consumption budget list --subscription "$SUBSCRIPTION" --resource-group "$RESOURCE_GROUP" \
    --query "[?name=='budget-famantics-chooser-prod'].timePeriod.startDate | [0]" --output tsv --only-show-errors)"
fi
BUDGET_START="${BUDGET_START:0:10}"
BUDGET_START="${BUDGET_START:-$(date -u '+%Y-%m-01')}"

# Passed as a file so the passcode never shows up in the process list.
PARAMS="$(mktemp)"
trap 'rm -f "$PARAMS"' EXIT
# shellcheck disable=SC2016  # that's JavaScript, not shell
APP_NAME="$APP_NAME" LOCATION="$LOCATION" SKU="$SKU" PASSCODE="$PASSCODE" BUDGET_START="$BUDGET_START" node -e '
  const { APP_NAME, LOCATION, SKU, PASSCODE, BUDGET_START } = process.env;
  const values = { appName: APP_NAME, location: LOCATION, sku: SKU, hostPasscode: PASSCODE, budgetStartDate: BUDGET_START };
  console.log(JSON.stringify({
    "$schema": "https://schema.management.azure.com/schemas/2019-04-01/deploymentParameters.json#",
    contentVersion: "1.0.0.0",
    parameters: Object.fromEntries(Object.entries(values).map(([k, value]) => [k, { value }])),
  }));' > "$PARAMS"

if [[ "$DRY_RUN" == true ]]; then
  if [[ "$GROUP_EXISTS" == true ]]; then
    echo "==> What would change (dry run)"
    az deployment group what-if --subscription "$SUBSCRIPTION" --resource-group "$RESOURCE_GROUP" \
      --template-file "$REPO_ROOT/infra/main.bicep" --parameters "@$PARAMS"
  else
    echo "==> Dry run: would create resource group $RESOURCE_GROUP, then a static web app, a storage account and a budget in it"
    az bicep build --file "$REPO_ROOT/infra/main.bicep" --stdout >/dev/null
    echo "    The template compiles. Nothing was created."
  fi
  exit 0
fi

if [[ "$GROUP_EXISTS" != true ]]; then
  echo "==> Creating resource group $RESOURCE_GROUP"
  az group create --subscription "$SUBSCRIPTION" --name "$RESOURCE_GROUP" --location "$LOCATION" --output none --only-show-errors
fi

echo "==> Creating or updating resources"
URL="$(az deployment group create --subscription "$SUBSCRIPTION" --resource-group "$RESOURCE_GROUP" \
  --name chooser --template-file "$REPO_ROOT/infra/main.bicep" --parameters "@$PARAMS" \
  --query properties.outputs.siteUrl.value --output tsv --only-show-errors)"

echo "    Site: $URL (empty until you deploy)"
echo "    Next: the web address and GitHub sign-in, in docs/operations.md. After that, pushing to main deploys."
DURATION=$(( $(date +%s) - START_TIME ))
echo "🏁 clock stopped (took $(format_duration "$DURATION"), ended $(date '+%H:%M:%S'))"
