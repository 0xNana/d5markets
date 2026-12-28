#!/usr/bin/env bash
# Align a deployed OracleGuard with Reflector Testnet's SEP-40 limits.
# Requires the on-chain admin identity. This is an admin config call, not a redeploy.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
if [ -f "$ROOT_DIR/.env" ]; then
  set -a
  # shellcheck disable=SC1091
  source "$ROOT_DIR/.env"
  set +a
fi

NETWORK="${STELLAR_NETWORK:-testnet}"
ORACLE_GUARD_ID="${D5_ORACLE_GUARD_CONTRACT_ID:-CBVI4CSQNFP3ARJ6V6RJ7KEIIKJTIMDVYPQHUQ34R5GSKHNI7NAL6KPJ}"
ADMIN_IDENTITY="${ADMIN_IDENTITY:-${DEPLOYER_IDENTITY:-d5-deployer}}"
ORACLE_MAX_STALENESS_SECS="${ORACLE_MAX_STALENESS_SECS:-300}"
ORACLE_MAX_DEVIATION_BPS="${ORACLE_MAX_DEVIATION_BPS:-200}"
ORACLE_WINDOW_SECS="${ORACLE_WINDOW_SECS:-300}"

if ! command -v stellar >/dev/null 2>&1; then
  echo "Error: stellar CLI is not installed." >&2
  exit 1
fi

echo "Updating OracleGuard $ORACLE_GUARD_ID on $NETWORK"
echo "  window_secs=$ORACLE_WINDOW_SECS min_samples=1 lookback_records=20"
echo "  max_staleness_secs=$ORACLE_MAX_STALENESS_SECS max_deviation_bps=$ORACLE_MAX_DEVIATION_BPS"

args=(
  update_guard_params
  --max_staleness_secs "$ORACLE_MAX_STALENESS_SECS"
  --max_deviation_bps "$ORACLE_MAX_DEVIATION_BPS"
  --window_secs "$ORACLE_WINDOW_SECS"
  --min_samples 1
  --lookback_records 20
)
ORACLE_REFLECTOR_ONLY="${ORACLE_REFLECTOR_ONLY:-1}"
if [ "$ORACLE_REFLECTOR_ONLY" != "1" ] && [ -n "${SECONDARY_ORACLE_ID:-}" ]; then
  args+=(--secondary_oracle "$SECONDARY_ORACLE_ID")
elif [ "$ORACLE_REFLECTOR_ONLY" = "1" ]; then
  args+=(--secondary_oracle null)
fi

stellar contract invoke \
  --id "$ORACLE_GUARD_ID" \
  --source-account "$ADMIN_IDENTITY" \
  --network "$NETWORK" \
  -- \
  "${args[@]}"
