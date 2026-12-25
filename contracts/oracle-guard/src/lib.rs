#![no_std]

use soroban_sdk::{
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype,
    panic_with_error, Address, Env, Symbol, Vec,
};
use stellar_access::access_control::set_admin;
use stellar_contract_utils::pausable;
use stellar_macros::only_admin;

const DAY_IN_LEDGERS: u32 = 17_280;
const INSTANCE_TTL_THRESHOLD: u32 = 7 * DAY_IN_LEDGERS;
const INSTANCE_TTL_EXTEND: u32 = 30 * DAY_IN_LEDGERS;
const PERSISTENT_TTL_THRESHOLD: u32 = 14 * DAY_IN_LEDGERS;
const PERSISTENT_TTL_EXTEND: u32 = 60 * DAY_IN_LEDGERS;

/// SEP-40 Asset enum compatible with Reflector & standard Stellar price feeds.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Sep40Asset {
    Stellar(Address),
    Other(Symbol),
}

/// SEP-40 PriceData struct.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PriceData {
    pub price: i128,
    pub timestamp: u64,
}

#[contractclient(name = "Sep40OracleClient")]
pub trait Sep40Oracle {
    fn lastprice(env: Env, asset: Sep40Asset) -> Option<PriceData>;
    fn prices(env: Env, asset: Sep40Asset, records: u32) -> Option<Vec<PriceData>>;
    fn decimals(env: Env) -> u32;
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum OracleError {
    AlreadyInitialized = 1,
    NotInitialized = 2,
    FeedNotConfigured = 3,
    PriceUnavailable = 4,
    StalePrice = 5,
    PriceDeviationTooHigh = 6,
    InsufficientWindowSamples = 7,
    InvalidConfig = 8,
}

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
pub enum AggMode {
    Twap,
    Median,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct GuardConfig {
    pub primary_oracle: Address,
    pub secondary_oracle: Option<Address>,
    pub max_staleness_secs: u64,
    pub max_deviation_bps: u32,
    pub window_secs: u64,
    pub min_samples: u32,
    pub lookback_records: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct FeedConfig {
    pub oracle_asset: Sep40Asset,
    pub agg_mode: AggMode,
    pub target_decimals: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct GuardedPrice {
    pub price: i128,
    pub decimals: u32,
    pub timestamp: u64,
    pub is_fallback: bool,
}

#[contracttype]
#[derive(Clone)]
enum DataKey {
    Config,
    Feed(Symbol),
    WindowPrice(Symbol, u64),
}

#[contractevent]
pub struct WindowPriceRecorded {
    #[topic]
    pub symbol: Symbol,
    #[topic]
    pub boundary_ts: u64,
    pub price: i128,
    pub is_fallback: bool,
}

fn bump_instance(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(INSTANCE_TTL_THRESHOLD, INSTANCE_TTL_EXTEND);
}

fn bump_persistent(env: &Env, key: &DataKey) {
    if env.storage().persistent().has(key) {
        env.storage()
            .persistent()
            .extend_ttl(key, PERSISTENT_TTL_THRESHOLD, PERSISTENT_TTL_EXTEND);
    }
}

fn scale_price(env: &Env, price: i128, from_decimals: u32, to_decimals: u32) -> i128 {
    if price <= 0 {
        panic_with_error!(env, OracleError::PriceUnavailable);
    }
    if from_decimals == to_decimals {
        price
    } else if from_decimals < to_decimals {
        let factor = 10i128.pow(to_decimals - from_decimals);
        price
            .checked_mul(factor)
            .unwrap_or_else(|| panic_with_error!(env, OracleError::InvalidConfig))
    } else {
        let factor = 10i128.pow(from_decimals - to_decimals);
        price / factor
    }
}

fn check_deviation(env: &Env, primary_price: i128, secondary_price: i128, max_deviation_bps: u32) {
    if primary_price <= 0 || secondary_price <= 0 {
        panic_with_error!(env, OracleError::PriceUnavailable);
    }
    let diff = (primary_price - secondary_price).abs();
    let deviation_bps = diff
        .checked_mul(10_000)
        .unwrap_or_else(|| panic_with_error!(env, OracleError::PriceDeviationTooHigh))
        / primary_price;
    if deviation_bps > max_deviation_bps as i128 {
        panic_with_error!(env, OracleError::PriceDeviationTooHigh);
    }
}

fn sort_i128(samples: &mut Vec<i128>) {
    let len = samples.len();
    for i in 1..len {
        let key = samples.get(i).unwrap();
        let mut j = i;
        while j > 0 {
            let prev = samples.get(j - 1).unwrap();
            if prev > key {
                samples.set(j, prev);
                j -= 1;
            } else {
                break;
            }
        }
        samples.set(j, key);
    }
}

#[contract]
pub struct OracleGuard;

#[contractimpl]
impl OracleGuard {
    pub fn initialize(
        env: Env,
        admin: Address,
        primary_oracle: Address,
        secondary_oracle: Option<Address>,
        max_staleness_secs: u64,
        max_deviation_bps: u32,
    ) {
        if env.storage().instance().has(&DataKey::Config) {
            panic_with_error!(&env, OracleError::AlreadyInitialized);
        }
        if max_staleness_secs == 0 || max_deviation_bps == 0 {
            panic_with_error!(&env, OracleError::InvalidConfig);
        }
        set_admin(&env, &admin);
        let cfg = GuardConfig {
            primary_oracle,
            secondary_oracle,
            max_staleness_secs,
            max_deviation_bps,
            // Reflector publishes every five minutes. Include the previous
            // boundary sample while the current sample is still arriving.
            window_secs: 300,
            min_samples: 1,
            lookback_records: 20,
        };
        env.storage().instance().set(&DataKey::Config, &cfg);
        bump_instance(&env);
    }

    #[only_admin]
    pub fn configure_feed(
        env: Env,
        symbol: Symbol,
        oracle_asset: Sep40Asset,
        agg_mode: AggMode,
        target_decimals: u32,
    ) {
        let key = DataKey::Feed(symbol);
        let feed = FeedConfig {
            oracle_asset,
            agg_mode,
            target_decimals,
        };
        env.storage().persistent().set(&key, &feed);
        bump_persistent(&env, &key);
        bump_instance(&env);
    }

    #[only_admin]
    pub fn update_guard_params(
        env: Env,
        secondary_oracle: Option<Address>,
        max_staleness_secs: u64,
        max_deviation_bps: u32,
        window_secs: u64,
        min_samples: u32,
        lookback_records: u32,
    ) {
        if max_staleness_secs == 0
            || max_deviation_bps == 0
            || window_secs == 0
            || min_samples == 0
            || lookback_records < min_samples
        {
            panic_with_error!(&env, OracleError::InvalidConfig);
        }
        let mut cfg = Self::read_config(&env);
        cfg.secondary_oracle = secondary_oracle;
        cfg.max_staleness_secs = max_staleness_secs;
        cfg.max_deviation_bps = max_deviation_bps;
        cfg.window_secs = window_secs;
        cfg.min_samples = min_samples;
        cfg.lookback_records = lookback_records;
        env.storage().instance().set(&DataKey::Config, &cfg);
        bump_instance(&env);
    }

    #[only_admin]
    pub fn pause(env: Env) {
        pausable::pause(&env);
        bump_instance(&env);
    }

    #[only_admin]
    pub fn unpause(env: Env) {
        pausable::unpause(&env);
        bump_instance(&env);
    }

    pub fn paused(env: Env) -> bool {
        pausable::paused(&env)
    }

    /// Returns the latest guarded spot price, checking staleness and optional secondary oracle deviation.
    pub fn get_guarded_spot(env: Env, symbol: Symbol) -> GuardedPrice {
        pausable::when_not_paused(&env);
        let cfg = Self::read_config(&env);
        let feed = Self::read_feed(&env, &symbol);
        let now = env.ledger().timestamp();

        let primary = Sep40OracleClient::new(&env, &cfg.primary_oracle);
        let p_dec = primary.decimals();
        let p_data = primary
            .lastprice(&feed.oracle_asset)
            .unwrap_or_else(|| panic_with_error!(&env, OracleError::PriceUnavailable));

        if now > p_data.timestamp && (now - p_data.timestamp) > cfg.max_staleness_secs {
            panic_with_error!(&env, OracleError::StalePrice);
        }
        let p_scaled = scale_price(&env, p_data.price, p_dec, feed.target_decimals);

        if let Some(sec_addr) = cfg.secondary_oracle {
            let secondary = Sep40OracleClient::new(&env, &sec_addr);
            let s_dec = secondary.decimals();
            let s_data = secondary
                .lastprice(&feed.oracle_asset)
                .unwrap_or_else(|| panic_with_error!(&env, OracleError::PriceUnavailable));
            if now > s_data.timestamp && (now - s_data.timestamp) > cfg.max_staleness_secs {
                panic_with_error!(&env, OracleError::StalePrice);
            }
            let s_scaled = scale_price(&env, s_data.price, s_dec, feed.target_decimals);
            check_deviation(&env, p_scaled, s_scaled, cfg.max_deviation_bps);
        }

        GuardedPrice {
            price: p_scaled,
            decimals: feed.target_decimals,
            timestamp: p_data.timestamp,
            is_fallback: false,
        }
    }

    /// Computes and caches the configured boundary-window average or median from SEP-40 history.
    /// If already cached (including an admin fallback price), returns the cached record deterministically.
    pub fn compute_window_price(env: Env, symbol: Symbol, boundary_ts: u64) -> GuardedPrice {
        pausable::when_not_paused(&env);
        let cache_key = DataKey::WindowPrice(symbol.clone(), boundary_ts);
        if let Some(cached) = env
            .storage()
            .persistent()
            .get::<DataKey, GuardedPrice>(&cache_key)
        {
            bump_persistent(&env, &cache_key);
            return cached;
        }

        let cfg = Self::read_config(&env);
        let feed = Self::read_feed(&env, &symbol);
        let window_start = boundary_ts.saturating_sub(cfg.window_secs);

        let primary = Sep40OracleClient::new(&env, &cfg.primary_oracle);
        let p_dec = primary.decimals();
        let history = primary
            .prices(&feed.oracle_asset, &cfg.lookback_records)
            .unwrap_or_else(|| panic_with_error!(&env, OracleError::PriceUnavailable));

        let mut samples: Vec<i128> = Vec::new(&env);
        let mut sum: i128 = 0;

        for rec in history.iter() {
            if rec.timestamp >= window_start && rec.timestamp <= boundary_ts {
                let scaled = scale_price(&env, rec.price, p_dec, feed.target_decimals);
                sum = sum
                    .checked_add(scaled)
                    .unwrap_or_else(|| panic_with_error!(&env, OracleError::InvalidConfig));
                samples.push_back(scaled);
            }
        }

        let count = samples.len();
        if count < cfg.min_samples {
            panic_with_error!(&env, OracleError::InsufficientWindowSamples);
        }

        let agg_price = match feed.agg_mode {
            AggMode::Twap => sum / (count as i128),
            AggMode::Median => {
                sort_i128(&mut samples);
                let mid = count / 2;
                if count % 2 == 1 {
                    samples.get(mid).unwrap()
                } else {
                    (samples.get(mid - 1).unwrap() + samples.get(mid).unwrap()) / 2
                }
            }
        };

        // A configured secondary must be available and fresh at the window boundary.
        if let Some(sec_addr) = cfg.secondary_oracle {
            let secondary = Sep40OracleClient::new(&env, &sec_addr);
            let s_dec = secondary.decimals();
            let s_data = secondary
                .lastprice(&feed.oracle_asset)
                .unwrap_or_else(|| panic_with_error!(&env, OracleError::PriceUnavailable));
            let age = boundary_ts.abs_diff(s_data.timestamp);
            if age > cfg.max_staleness_secs {
                panic_with_error!(&env, OracleError::StalePrice);
            }
            let s_scaled = scale_price(&env, s_data.price, s_dec, feed.target_decimals);
            check_deviation(&env, agg_price, s_scaled, cfg.max_deviation_bps);
        }

        let result = GuardedPrice {
            price: agg_price,
            decimals: feed.target_decimals,
            timestamp: boundary_ts,
            is_fallback: false,
        };
        env.storage().persistent().set(&cache_key, &result);
        bump_persistent(&env, &cache_key);
        bump_instance(&env);

        WindowPriceRecorded {
            symbol,
            boundary_ts,
            price: agg_price,
            is_fallback: false,
        }
        .publish(&env);

        result
    }

    /// Emergency admin fallback for a boundary timestamp if the primary oracle stalled past grace period.
    #[only_admin]
    pub fn record_fallback_price(
        env: Env,
        symbol: Symbol,
        boundary_ts: u64,
        price: i128,
    ) -> GuardedPrice {
        let feed = Self::read_feed(&env, &symbol);
        if price <= 0 {
            panic_with_error!(&env, OracleError::InvalidConfig);
        }
        let cfg = Self::read_config(&env);
        if let Some(sec_addr) = cfg.secondary_oracle {
            let secondary = Sep40OracleClient::new(&env, &sec_addr);
            let s_data = secondary
                .lastprice(&feed.oracle_asset)
                .unwrap_or_else(|| panic_with_error!(&env, OracleError::PriceUnavailable));
            if boundary_ts.abs_diff(s_data.timestamp) > cfg.max_staleness_secs {
                panic_with_error!(&env, OracleError::StalePrice);
            }
            let s_scaled = scale_price(
                &env,
                s_data.price,
                secondary.decimals(),
                feed.target_decimals,
            );
            check_deviation(&env, price, s_scaled, cfg.max_deviation_bps);
        }
        let cache_key = DataKey::WindowPrice(symbol.clone(), boundary_ts);
        let result = GuardedPrice {
            price,
            decimals: feed.target_decimals,
            timestamp: boundary_ts,
            is_fallback: true,
        };
        env.storage().persistent().set(&cache_key, &result);
        bump_persistent(&env, &cache_key);
        bump_instance(&env);

        WindowPriceRecorded {
            symbol,
            boundary_ts,
            price,
            is_fallback: true,
        }
        .publish(&env);

        result
    }

    pub fn get_window_price(env: Env, symbol: Symbol, boundary_ts: u64) -> Option<GuardedPrice> {
        let key = DataKey::WindowPrice(symbol, boundary_ts);
        env.storage().persistent().get(&key)
    }

    pub fn oracle(env: Env) -> Address {
        Self::read_config(&env).primary_oracle
    }

    fn read_config(env: &Env) -> GuardConfig {
        env.storage()
            .instance()
            .get(&DataKey::Config)
            .unwrap_or_else(|| panic_with_error!(env, OracleError::NotInitialized))
    }

    fn read_feed(env: &Env, symbol: &Symbol) -> FeedConfig {
        let key = DataKey::Feed(symbol.clone());
        env.storage()
            .persistent()
            .get(&key)
            .unwrap_or_else(|| panic_with_error!(env, OracleError::FeedNotConfigured))
    }
}

#[cfg(test)]
mod test {
    use super::*;
    use soroban_sdk::{
        contract, contractimpl,
        testutils::{Address as _, Ledger as _},
        vec,
    };

    #[contract]
    pub struct MockSep40Oracle;

    #[contracttype]
    #[derive(Clone)]
    enum MockKey {
        Decimals,
        Last(Sep40Asset),
        History(Sep40Asset),
    }

    #[contractimpl]
    impl MockSep40Oracle {
        pub fn set_decimals(env: Env, dec: u32) {
            env.storage().instance().set(&MockKey::Decimals, &dec);
        }
        pub fn set_last(env: Env, asset: Sep40Asset, price: i128, timestamp: u64) {
            env.storage()
                .instance()
                .set(&MockKey::Last(asset), &PriceData { price, timestamp });
        }
        pub fn set_history(env: Env, asset: Sep40Asset, history: Vec<PriceData>) {
            env.storage()
                .instance()
                .set(&MockKey::History(asset), &history);
        }
        pub fn lastprice(env: Env, asset: Sep40Asset) -> Option<PriceData> {
            env.storage().instance().get(&MockKey::Last(asset))
        }
        pub fn prices(env: Env, asset: Sep40Asset, records: u32) -> Option<Vec<PriceData>> {
            let full: Vec<PriceData> = env.storage().instance().get(&MockKey::History(asset))?;
            let mut out = Vec::new(&env);
            let count = full.len().min(records);
            for i in 0..count {
                out.push_back(full.get(i).unwrap());
            }
            Some(out)
        }
        pub fn decimals(env: Env) -> u32 {
            env.storage()
                .instance()
                .get(&MockKey::Decimals)
                .unwrap_or(8)
        }
    }

    #[test]
    fn test_twap_and_median_with_deviation_guard() {
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().with_mut(|l| l.timestamp = 1_000);

        let primary_id = env.register(MockSep40Oracle, ());
        let primary = MockSep40OracleClient::new(&env, &primary_id);
        primary.set_decimals(&8);

        let secondary_id = env.register(MockSep40Oracle, ());
        let secondary = MockSep40OracleClient::new(&env, &secondary_id);
        secondary.set_decimals(&8);

        let admin = Address::generate(&env);
        let guard_id = env.register(OracleGuard, ());
        let guard = OracleGuardClient::new(&env, &guard_id);
        guard.initialize(&admin, &primary_id, &Some(secondary_id.clone()), &120, &200);

        let btc_sym = Symbol::new(&env, "BTC");
        let btc_asset = Sep40Asset::Other(btc_sym.clone());
        guard.configure_feed(&btc_sym, &btc_asset, &AggMode::Twap, &4);

        let openai_sym = Symbol::new(&env, "OPENAI");
        let openai_asset = Sep40Asset::Other(openai_sym.clone());
        guard.configure_feed(&openai_sym, &openai_asset, &AggMode::Median, &4);

        // Window [700, 1000] BTC samples (8 decimals): 100_000, 100_020, 100_040 -> mean 100_020.0000
        primary.set_history(
            &btc_asset,
            &vec![
                &env,
                PriceData {
                    price: 99_000_0000_0000,
                    timestamp: 699,
                }, // outside 300s window
                PriceData {
                    price: 100_000_0000_0000,
                    timestamp: 950,
                },
                PriceData {
                    price: 100_020_0000_0000,
                    timestamp: 975,
                },
                PriceData {
                    price: 100_040_0000_0000,
                    timestamp: 1000,
                },
            ],
        );
        secondary.set_last(&btc_asset, &100_050_0000_0000, &998);

        let btc_price = guard.compute_window_price(&btc_sym, &1_000);
        assert_eq!(btc_price.price, 1_000_200_000); // 100,020.0000 at 4 decimals
        assert!(!btc_price.is_fallback);

        // Median test for Pre-IPO (outlier spike ignored by median!)
        primary.set_history(
            &openai_asset,
            &vec![
                &env,
                PriceData {
                    price: 1_680_0000_0000,
                    timestamp: 945,
                },
                PriceData {
                    price: 1_690_0000_0000,
                    timestamp: 960,
                },
                PriceData {
                    price: 9_999_0000_0000,
                    timestamp: 980,
                }, // spike
                PriceData {
                    price: 1_685_0000_0000,
                    timestamp: 990,
                },
                PriceData {
                    price: 1_688_0000_0000,
                    timestamp: 1000,
                },
            ],
        );
        secondary.set_last(&openai_asset, &1_688_0000_0000, &1000);
        let openai_price = guard.compute_window_price(&openai_sym, &1_000);
        assert_eq!(openai_price.price, 16_880_000); // 1,688.0000 (median of 5 sorted samples)
    }

    #[test]
    fn test_five_minute_reflector_sample_is_available_at_boundary() {
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().with_mut(|l| l.timestamp = 1_000);

        let primary_id = env.register(MockSep40Oracle, ());
        let primary = MockSep40OracleClient::new(&env, &primary_id);
        primary.set_decimals(&8);
        let secondary_id = env.register(MockSep40Oracle, ());
        let secondary = MockSep40OracleClient::new(&env, &secondary_id);
        secondary.set_decimals(&8);

        let admin = Address::generate(&env);
        let guard_id = env.register(OracleGuard, ());
        let guard = OracleGuardClient::new(&env, &guard_id);
        guard.initialize(&admin, &primary_id, &Some(secondary_id.clone()), &300, &200);

        let btc_sym = Symbol::new(&env, "BTC");
        let btc_asset = Sep40Asset::Other(btc_sym.clone());
        guard.configure_feed(&btc_sym, &btc_asset, &AggMode::Twap, &4);
        primary.set_history(
            &btc_asset,
            &vec![
                &env,
                PriceData {
                    price: 100_000_0000_0000,
                    timestamp: 700,
                },
            ],
        );
        secondary.set_last(&btc_asset, &100_000_0000_0000, &1_000);

        let boundary_price = guard.compute_window_price(&btc_sym, &1_000);
        assert_eq!(boundary_price.price, 1_000_000_000);
        assert!(!boundary_price.is_fallback);
    }

    #[test]
    #[should_panic(expected = "Error(Contract, #6)")]
    fn test_deviation_guard_rejects_dislocation() {
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().with_mut(|l| l.timestamp = 1_000);

        let primary_id = env.register(MockSep40Oracle, ());
        let primary = MockSep40OracleClient::new(&env, &primary_id);
        let secondary_id = env.register(MockSep40Oracle, ());
        let secondary = MockSep40OracleClient::new(&env, &secondary_id);

        let admin = Address::generate(&env);
        let guard_id = env.register(OracleGuard, ());
        let guard = OracleGuardClient::new(&env, &guard_id);
        guard.initialize(&admin, &primary_id, &Some(secondary_id.clone()), &120, &100); // 1% max deviation

        let sym = Symbol::new(&env, "ETH");
        let asset = Sep40Asset::Other(sym.clone());
        guard.configure_feed(&sym, &asset, &AggMode::Twap, &4);

        primary.set_last(&asset, &3_000_0000_0000, &995);
        secondary.set_last(&asset, &3_200_0000_0000, &995); // > 6% off

        guard.get_guarded_spot(&sym);
    }
}
