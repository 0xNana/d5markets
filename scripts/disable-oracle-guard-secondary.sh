#!/usr/bin/env bash
# Clears OracleGuard's secondary oracle so BTC/ETH/SOL/XLM use Reflector only on-chain.
# Requires the on-chain admin identity. Pair with ORACLE_REFLECTOR_ONLY=1 on the API.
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

echo "Clearing secondary oracle on OracleGuard $ORACLE_GUARD_ID on $NETWORK"

stellar contract invoke \
  --id "$ORACLE_GUARD_ID" \
  --source-account "$ADMIN_IDENTITY" \
  --network "$NETWORK" \
  -- \
  update_guard_params \
  --secondary_oracle null \
  --max_staleness_secs "$ORACLE_MAX_STALENESS_SECS" \
  --max_deviation_bps "$ORACLE_MAX_DEVIATION_BPS" \
  --window_secs "$ORACLE_WINDOW_SECS" \
  --min_samples 1 \
  --lookback_records 20

echo "Done. Confirm /trade-api/v1/exchange/status shows deviation_guard_enabled: false."