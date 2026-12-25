#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CONTRACTS_DIR="$ROOT_DIR/contracts"
WASM_DIR="$CONTRACTS_DIR/target/wasm32v1-none/release"

# Preserve a caller-provided secondary oracle while loading dotenv defaults.
SECONDARY_ORACLE_ID_OVERRIDE_SET="${SECONDARY_ORACLE_ID+x}"
SECONDARY_ORACLE_ID_OVERRIDE="${SECONDARY_ORACLE_ID-}"

# Load .env if present; otherwise fall back to .env.example defaults
if [ -f "$ROOT_DIR/.env" ]; then
  set -a
  # shellcheck disable=SC1091
  source "$ROOT_DIR/.env"
  set +a
elif [ -f "$ROOT_DIR/.env.example" ]; then
  set -a
  # shellcheck disable=SC1091
  source "$ROOT_DIR/.env.example"
  set +a
fi
if [ "$SECONDARY_ORACLE_ID_OVERRIDE_SET" = "x" ]; then
  SECONDARY_ORACLE_ID="$SECONDARY_ORACLE_ID_OVERRIDE"
fi
unset SECONDARY_ORACLE_ID_OVERRIDE_SET SECONDARY_ORACLE_ID_OVERRIDE

NETWORK="${STELLAR_NETWORK:-testnet}"
DEPLOYER_IDENTITY="${DEPLOYER_IDENTITY:-d5-deployer}"
OPERATOR_IDENTITY="${OPERATOR_IDENTITY:-d5-operator}"
FEE_COLLECTOR_IDENTITY="${FEE_COLLECTOR_IDENTITY:-d5-fee-collector}"

if [ "${FORCE_REDEPLOY_ORACLE_GUARD:-0}" = "1" ] \
  && [ "${FORCE_REDEPLOY_MARKET_SETTLEMENT:-0}" != "1" ] \
  && [ "${FORCE_REDEPLOY:-0}" != "1" ]; then
  echo "Error: OracleGuard is stored in MarketSettlement. Set FORCE_REDEPLOY_MARKET_SETTLEMENT=1 too." >&2
  exit 1
fi

USDC_SAC_CONTRACT_ID="${USDC_SAC_CONTRACT_ID:-CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA}"
PRIMARY_ORACLE_ID="${REFLECTOR_CEX_ORACLE_ID:-CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63}"
ORACLE_MAX_STALENESS_SECS="${ORACLE_MAX_STALENESS_SECS:-300}"
ORACLE_MAX_DEVIATION_BPS="${ORACLE_MAX_DEVIATION_BPS:-200}"
ORACLE_WINDOW_SECS="${ORACLE_WINDOW_SECS:-300}"
PYTH_LAZER_VERIFIER_ID="${PYTH_LAZER_VERIFIER_ID:-CAYFT5JE3UQTKT4Q6ZOZK4FXVYVT6RE3MFC7STA4UB6WAEGBT65MRU52}"

if ! command -v stellar >/dev/null 2>&1; then
  echo "Error: stellar CLI is not installed. Run: cargo install --locked stellar-cli" >&2
  exit 1
fi

ensure_funded_identity() {
  local name="$1"
  if ! stellar keys address "$name" >/dev/null 2>&1; then
    echo "-> Generating Stellar Testnet identity: $name"
    stellar keys generate "$name"
  fi
  echo "-> Ensuring Friendbot funding on $NETWORK for $name ($(stellar keys address "$name"))"
  stellar keys fund "$name" --network "$NETWORK" >/dev/null 2>&1 || true
}

retry_invoke() {
  local max_attempts=3
  local attempt=1
  local out=""
  while [ "$attempt" -le "$max_attempts" ]; do
    if out="$("$@" 2>&1)"; then
      echo "$out"
      return 0
    fi
    if echo "$out" | grep -qE "Error\(Contract, #1\)|Error\(Contract, #3\)|AlreadyInitialized|SeriesAlreadyExists"; then
      echo "   (already configured on-chain, skipping)"
      return 0
    fi
    if [ "$attempt" -lt "$max_attempts" ]; then
      echo "   RPC call failed (attempt $attempt/$max_attempts), retrying in 3s..." >&2
      sleep 3
    else
      echo "$out" >&2
      return 1
    fi
    attempt=$((attempt + 1))
  done
}

echo "=== d5markets Stellar Testnet Deployment ==="
ensure_funded_identity "$DEPLOYER_IDENTITY"
ensure_funded_identity "$OPERATOR_IDENTITY"
ensure_funded_identity "$FEE_COLLECTOR_IDENTITY"

ADMIN_PUBLIC_KEY="${ADMIN_PUBLIC_KEY:-$(stellar keys address "$DEPLOYER_IDENTITY")}"
OPERATOR_PUBLIC_KEY="${OPERATOR_PUBLIC_KEY:-$(stellar keys address "$OPERATOR_IDENTITY")}"
FEE_COLLECTOR_PUBLIC_KEY="${FEE_COLLECTOR_PUBLIC_KEY:-$(stellar keys address "$FEE_COLLECTOR_IDENTITY")}"

echo "Admin:         $ADMIN_PUBLIC_KEY"
echo "Operator:      $OPERATOR_PUBLIC_KEY"
echo "Fee Collector: $FEE_COLLECTOR_PUBLIC_KEY"
echo "USDC SAC:      $USDC_SAC_CONTRACT_ID"
echo "PrimaryOracle: $PRIMARY_ORACLE_ID"
echo "SecondaryOracle: ${SECONDARY_ORACLE_ID:-disabled}"

if [ "${SKIP_BUILD:-0}" != "1" ]; then
  echo ""
  echo "=== Building Soroban WASM contracts ==="
  (cd "$CONTRACTS_DIR" && stellar contract build)
fi

echo ""
echo "=== Deploying contracts to $NETWORK ==="

if [ -n "${D5_VAULT_CONTRACT_ID:-}" ] && [ "${FORCE_REDEPLOY:-0}" != "1" ]; then
  VAULT_ID="$D5_VAULT_CONTRACT_ID"
  echo "-> Reusing D5Vault: $VAULT_ID"
else
  echo "-> Deploying D5Vault..."
  VAULT_ID="$(
    stellar contract deploy \
      --wasm "$WASM_DIR/d5_vault.wasm" \
      --source-account "$DEPLOYER_IDENTITY" \
      --network "$NETWORK" \
      --alias d5_vault
  )"
fi
echo "   D5_VAULT_CONTRACT_ID=$VAULT_ID"

ORACLE_GUARD_REUSED=0
if [ -n "${D5_ORACLE_GUARD_CONTRACT_ID:-}" ] \
  && [ "${FORCE_REDEPLOY:-0}" != "1" ] \
  && [ "${FORCE_REDEPLOY_ORACLE_GUARD:-0}" != "1" ]; then
  ORACLE_GUARD_ID="$D5_ORACLE_GUARD_CONTRACT_ID"
  ORACLE_GUARD_REUSED=1
  echo "-> Reusing OracleGuard: $ORACLE_GUARD_ID"
else
  echo "-> Deploying OracleGuard..."
  ORACLE_GUARD_ID="$(
    stellar contract deploy \
      --wasm "$WASM_DIR/d5_oracle_guard.wasm" \
      --source-account "$DEPLOYER_IDENTITY" \
      --network "$NETWORK" \
      --alias d5_oracle_guard
  )"
fi
echo "   D5_ORACLE_GUARD_CONTRACT_ID=$ORACLE_GUARD_ID"

if [ -n "${D5_PYTH_SECONDARY_ORACLE_CONTRACT_ID:-}" ] \
  && [ "${FORCE_REDEPLOY_PYTH_SECONDARY_ORACLE:-0}" != "1" ]; then
  PYTH_SECONDARY_ID="$D5_PYTH_SECONDARY_ORACLE_CONTRACT_ID"
  echo "-> Reusing D5 Pyth secondary oracle: $PYTH_SECONDARY_ID"
else
  echo "-> Deploying D5 Pyth secondary oracle (Pyth verifier: $PYTH_LAZER_VERIFIER_ID)..."
  PYTH_SECONDARY_ID="$(
    stellar contract deploy \
      --wasm "$WASM_DIR/d5_pyth_secondary_oracle.wasm" \
      --source-account "$DEPLOYER_IDENTITY" \
      --network "$NETWORK" \
      --alias d5_pyth_secondary_oracle \
      -- \
      --verifier "$PYTH_LAZER_VERIFIER_ID"
  )"
fi
echo "   D5_PYTH_SECONDARY_ORACLE_CONTRACT_ID=$PYTH_SECONDARY_ID"

if [ -n "${D5_SECONDARY_ORACLE_ROUTER_CONTRACT_ID:-}" ] \
  && [ "${FORCE_REDEPLOY_SECONDARY_ORACLE_ROUTER:-0}" != "1" ]; then
  SECONDARY_ROUTER_ID="$D5_SECONDARY_ORACLE_ROUTER_CONTRACT_ID"
  echo "-> Reusing D5 secondary oracle router: $SECONDARY_ROUTER_ID"
else
  echo "-> Deploying D5 secondary oracle router..."
  SECONDARY_ROUTER_ID="$(
    stellar contract deploy \
      --wasm "$WASM_DIR/d5_secondary_oracle_router.wasm" \
      --source-account "$DEPLOYER_IDENTITY" \
      --network "$NETWORK" \
      --alias d5_secondary_oracle_router \
      -- \
      --pyth "$PYTH_SECONDARY_ID" \
      --reflector "$PRIMARY_ORACLE_ID"
  )"
fi
echo "   D5_SECONDARY_ORACLE_ROUTER_CONTRACT_ID=$SECONDARY_ROUTER_ID"

if [ -n "${D5_MARKET_SETTLEMENT_CONTRACT_ID:-}" ] \
  && [ "${FORCE_REDEPLOY:-0}" != "1" ] \
  && [ "${FORCE_REDEPLOY_MARKET_SETTLEMENT:-0}" != "1" ]; then
  MARKET_ID="$D5_MARKET_SETTLEMENT_CONTRACT_ID"
  echo "-> Reusing MarketSettlement: $MARKET_ID"
else
  echo "-> Deploying MarketSettlement..."
  MARKET_ID="$(
    stellar contract deploy \
      --wasm "$WASM_DIR/d5_market_settlement.wasm" \
      --source-account "$DEPLOYER_IDENTITY" \
      --network "$NETWORK" \
      --alias d5_market_settlement
  )"
fi
echo "   D5_MARKET_SETTLEMENT_CONTRACT_ID=$MARKET_ID"

echo ""
echo "=== Initializing contracts ==="

echo "-> Initializing D5Vault..."
retry_invoke stellar contract invoke \
  --id "$VAULT_ID" \
  --source-account "$DEPLOYER_IDENTITY" \
  --network "$NETWORK" \
  -- \
  initialize \
  --admin "$ADMIN_PUBLIC_KEY" \
  --usdc_token "$USDC_SAC_CONTRACT_ID" \
  --fee_collector "$FEE_COLLECTOR_PUBLIC_KEY"

echo "-> Initializing OracleGuard..."
if [ "$ORACLE_GUARD_REUSED" = "1" ] && [ -n "${SECONDARY_ORACLE_ID:-}" ]; then
  echo "   Updating secondary oracle on the existing OracleGuard..."
  retry_invoke stellar contract invoke \
    --id "$ORACLE_GUARD_ID" \
    --source-account "$DEPLOYER_IDENTITY" \
    --network "$NETWORK" \
    -- \
    update_guard_params \
    --secondary_oracle "$SECONDARY_ORACLE_ID" \
    --max_staleness_secs "$ORACLE_MAX_STALENESS_SECS" \
    --max_deviation_bps "$ORACLE_MAX_DEVIATION_BPS" \
    --window_secs "$ORACLE_WINDOW_SECS" \
    --min_samples 1 \
    --lookback_records 20
elif [ "$ORACLE_GUARD_REUSED" = "1" ]; then
  echo "   Existing OracleGuard kept unchanged (SECONDARY_ORACLE_ID is unset)."
elif [ -n "${SECONDARY_ORACLE_ID:-}" ]; then
  retry_invoke stellar contract invoke \
    --id "$ORACLE_GUARD_ID" \
    --source-account "$DEPLOYER_IDENTITY" \
    --network "$NETWORK" \
    -- \
    initialize \
    --admin "$ADMIN_PUBLIC_KEY" \
    --primary_oracle "$PRIMARY_ORACLE_ID" \
    --secondary_oracle "$SECONDARY_ORACLE_ID" \
    --max_staleness_secs "$ORACLE_MAX_STALENESS_SECS" \
    --max_deviation_bps "$ORACLE_MAX_DEVIATION_BPS"
else
  retry_invoke stellar contract invoke \
    --id "$ORACLE_GUARD_ID" \
    --source-account "$DEPLOYER_IDENTITY" \
    --network "$NETWORK" \
    -- \
    initialize \
    --admin "$ADMIN_PUBLIC_KEY" \
    --primary_oracle "$PRIMARY_ORACLE_ID" \
    --max_staleness_secs "$ORACLE_MAX_STALENESS_SECS" \
    --max_deviation_bps "$ORACLE_MAX_DEVIATION_BPS"
fi

echo "-> Initializing MarketSettlement..."
retry_invoke stellar contract invoke \
  --id "$MARKET_ID" \
  --source-account "$DEPLOYER_IDENTITY" \
  --network "$NETWORK" \
  -- \
  initialize \
  --admin "$ADMIN_PUBLIC_KEY" \
  --vault "$VAULT_ID" \
  --oracle_guard "$ORACLE_GUARD_ID"

echo ""
echo "=== Wiring roles, Reflector feeds, and initial market series ==="

echo "-> Granting settler role on D5Vault to MarketSettlement..."
retry_invoke stellar contract invoke \
  --id "$VAULT_ID" \
  --source-account "$DEPLOYER_IDENTITY" \
  --network "$NETWORK" \
  -- \
  grant_settler \
  --settler "$MARKET_ID"

echo "-> Granting operator role on MarketSettlement to $OPERATOR_PUBLIC_KEY..."
retry_invoke stellar contract invoke \
  --id "$MARKET_ID" \
  --source-account "$DEPLOYER_IDENTITY" \
  --network "$NETWORK" \
  -- \
  grant_operator \
  --operator "$OPERATOR_PUBLIC_KEY"

for sym in BTC ETH SOL XLM; do
  echo "-> Configuring Reflector feed: $sym"
  retry_invoke stellar contract invoke \
    --id "$ORACLE_GUARD_ID" \
    --source-account "$DEPLOYER_IDENTITY" \
    --network "$NETWORK" \
    -- \
    configure_feed \
    --symbol "$sym" \
    --oracle_asset "{\"Other\":\"$sym\"}" \
    --agg_mode Twap \
    --target_decimals 4
done

create_series() {
  local series_id="$1"
  local feed_sym="$2"
  local cadence="$3"
  echo "-> Creating series: $series_id ($feed_sym, ${cadence}s)"
  retry_invoke stellar contract invoke \
    --id "$MARKET_ID" \
    --source-account "$DEPLOYER_IDENTITY" \
    --network "$NETWORK" \
    -- \
    create_series \
    --series_id "$series_id" \
    --feed_symbol "$feed_sym" \
    --cadence_secs "$cadence"
}

create_series "BTC5M"  "BTC" 300
create_series "BTC15M" "BTC" 900
create_series "ETH5M"  "ETH" 300
create_series "SOL5M"  "SOL" 300
create_series "XLM5M"  "XLM" 300

OPERATOR_SECRET="$(stellar keys secret "$OPERATOR_IDENTITY" 2>/dev/null || true)"
DEPLOYED_FILE="$ROOT_DIR/.env.testnet.deployed"

cat << EOF > "$DEPLOYED_FILE"
# Auto-generated by scripts/deploy-testnet.sh on $(date -u +"%Y-%m-%dT%H:%M:%SZ")
D5_VAULT_CONTRACT_ID=$VAULT_ID
D5_ORACLE_GUARD_CONTRACT_ID=$ORACLE_GUARD_ID
D5_PYTH_SECONDARY_ORACLE_CONTRACT_ID=$PYTH_SECONDARY_ID
D5_SECONDARY_ORACLE_ROUTER_CONTRACT_ID=$SECONDARY_ROUTER_ID
D5_MARKET_SETTLEMENT_CONTRACT_ID=$MARKET_ID
NEXT_PUBLIC_D5_VAULT_CONTRACT_ID=$VAULT_ID
NEXT_PUBLIC_D5_ORACLE_GUARD_CONTRACT_ID=$ORACLE_GUARD_ID
NEXT_PUBLIC_D5_PYTH_SECONDARY_ORACLE_CONTRACT_ID=$PYTH_SECONDARY_ID
NEXT_PUBLIC_D5_MARKET_SETTLEMENT_CONTRACT_ID=$MARKET_ID
ADMIN_PUBLIC_KEY=$ADMIN_PUBLIC_KEY
OPERATOR_PUBLIC_KEY=$OPERATOR_PUBLIC_KEY
FEE_COLLECTOR_PUBLIC_KEY=$FEE_COLLECTOR_PUBLIC_KEY
EOF

if [ -n "$OPERATOR_SECRET" ]; then
  echo "OPERATOR_SECRET_KEY=$OPERATOR_SECRET" >> "$DEPLOYED_FILE"
  echo "X402_PAY_TO_ADDRESS=$FEE_COLLECTOR_PUBLIC_KEY" >> "$DEPLOYED_FILE"
fi

upsert_env_var() {
  local file="$1"
  local key="$2"
  local val="$3"
  if grep -qE "^${key}=" "$file"; then
    sed -i "s|^${key}=.*|${key}=${val}|" "$file"
  else
    printf '%s=%s\n' "$key" "$val" >> "$file"
  fi
}

# Ensure .env, apps/api/.env, and apps/web/.env.local exist from templates and sync deployed values
[ -f "$ROOT_DIR/.env" ] || cp "$ROOT_DIR/.env.example" "$ROOT_DIR/.env"
[ -f "$ROOT_DIR/apps/api/.env" ] || cp "$ROOT_DIR/apps/api/.env.example" "$ROOT_DIR/apps/api/.env"
[ -f "$ROOT_DIR/apps/web/.env.local" ] || cp "$ROOT_DIR/apps/web/.env.example" "$ROOT_DIR/apps/web/.env.local"

for env_file in "$ROOT_DIR/.env" "$ROOT_DIR/apps/api/.env"; do
  upsert_env_var "$env_file" "D5_VAULT_CONTRACT_ID" "$VAULT_ID"
  upsert_env_var "$env_file" "D5_ORACLE_GUARD_CONTRACT_ID" "$ORACLE_GUARD_ID"
  upsert_env_var "$env_file" "D5_PYTH_SECONDARY_ORACLE_CONTRACT_ID" "$PYTH_SECONDARY_ID"
  upsert_env_var "$env_file" "D5_SECONDARY_ORACLE_ROUTER_CONTRACT_ID" "$SECONDARY_ROUTER_ID"
  upsert_env_var "$env_file" "D5_MARKET_SETTLEMENT_CONTRACT_ID" "$MARKET_ID"
  upsert_env_var "$env_file" "ADMIN_PUBLIC_KEY" "$ADMIN_PUBLIC_KEY"
  upsert_env_var "$env_file" "OPERATOR_PUBLIC_KEY" "$OPERATOR_PUBLIC_KEY"
  upsert_env_var "$env_file" "FEE_COLLECTOR_PUBLIC_KEY" "$FEE_COLLECTOR_PUBLIC_KEY"
  upsert_env_var "$env_file" "X402_PAY_TO_ADDRESS" "$FEE_COLLECTOR_PUBLIC_KEY"
  if [ -n "$OPERATOR_SECRET" ]; then
    upsert_env_var "$env_file" "OPERATOR_SECRET_KEY" "$OPERATOR_SECRET"
  fi
done

for web_env in "$ROOT_DIR/.env" "$ROOT_DIR/apps/web/.env.local"; do
  upsert_env_var "$web_env" "NEXT_PUBLIC_D5_VAULT_CONTRACT_ID" "$VAULT_ID"
  upsert_env_var "$web_env" "NEXT_PUBLIC_D5_ORACLE_GUARD_CONTRACT_ID" "$ORACLE_GUARD_ID"
  upsert_env_var "$web_env" "NEXT_PUBLIC_D5_PYTH_SECONDARY_ORACLE_CONTRACT_ID" "$PYTH_SECONDARY_ID"
  upsert_env_var "$web_env" "NEXT_PUBLIC_D5_MARKET_SETTLEMENT_CONTRACT_ID" "$MARKET_ID"
done

echo ""
echo "=== Deployment Complete ==="
echo "Saved contract IDs to: $DEPLOYED_FILE"
echo "Synced into: .env, apps/api/.env, and apps/web/.env.local"
echo "  D5_VAULT_CONTRACT_ID=$VAULT_ID"
echo "  D5_ORACLE_GUARD_CONTRACT_ID=$ORACLE_GUARD_ID"
echo "  D5_PYTH_SECONDARY_ORACLE_CONTRACT_ID=$PYTH_SECONDARY_ID"
echo "  D5_SECONDARY_ORACLE_ROUTER_CONTRACT_ID=$SECONDARY_ROUTER_ID"
echo "  D5_MARKET_SETTLEMENT_CONTRACT_ID=$MARKET_ID"
