#![no_std]

use pyth_lazer_stellar_sdk::PythLazerClient;
use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, Address, Bytes, Env, Symbol, Vec,
};

const TARGET_DECIMALS: u32 = 8;
const MAX_UPDATE_AGE_SECS: u64 = 120;
const MAX_FUTURE_SKEW_SECS: u64 = 5;
const INSTANCE_TTL_THRESHOLD: u32 = 120_960;
const INSTANCE_TTL_EXTEND: u32 = 518_400;
const PERSISTENT_TTL_THRESHOLD: u32 = 120_960;
const PERSISTENT_TTL_EXTEND: u32 = 518_400;

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Sep40Asset {
    Stellar(Address),
    Other(Symbol),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PriceData {
    pub price: i128,
    pub timestamp: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
struct StoredPrice {
    price: i128,
    timestamp: u64,
    publish_time_us: u64,
}

#[contracttype]
#[derive(Clone)]
enum DataKey {
    Verifier,
    Price(Symbol),
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum AdapterError {
    InvalidSignedPayload = 1,
    MissingExpectedFeed = 2,
    MissingPriceProperty = 3,
    InvalidPrice = 4,
    UnsupportedExponent = 5,
    StaleUpdate = 6,
    FutureUpdate = 7,
    ReplayOrOutOfOrderUpdate = 8,
}

fn bump_instance(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(INSTANCE_TTL_THRESHOLD, INSTANCE_TTL_EXTEND);
}

fn bump_price(env: &Env, key: &DataKey) {
    if env.storage().persistent().has(key) {
        env.storage()
            .persistent()
            .extend_ttl(key, PERSISTENT_TTL_THRESHOLD, PERSISTENT_TTL_EXTEND);
    }
}

fn expected_feeds() -> [(u32, &'static str); 3] {
    [(1, "BTC"), (2, "ETH"), (6, "SOL")]
}

fn scale_to_target(price: i64, exponent: i16) -> Option<i128> {
    if price <= 0 || !(-18..=0).contains(&exponent) {
        return None;
    }
    let shift = i32::from(exponent) + TARGET_DECIMALS as i32;
    if shift >= 0 {
        (price as i128).checked_mul(10i128.checked_pow(shift as u32)?)
    } else {
        Some((price as i128) / 10i128.checked_pow((-shift) as u32)?)
    }
}

#[contract]
pub struct D5PythSecondaryOracle;

#[contractimpl]
impl D5PythSecondaryOracle {
    /// The verifier address is immutable after deployment.
    pub fn __constructor(env: Env, verifier: Address) {
        env.storage().instance().set(&DataKey::Verifier, &verifier);
        bump_instance(&env);
    }

    /// Verify a Pyth Lazer signature on-chain, then store fresh BTC, ETH, and SOL prices.
    pub fn update_prices(env: Env, payload: Bytes) -> Result<(), AdapterError> {
        let verifier: Address = env
            .storage()
            .instance()
            .get(&DataKey::Verifier)
            .ok_or(AdapterError::InvalidSignedPayload)?;
        let update = PythLazerClient::new(&env, &verifier)
            .verify_update(&payload)
            .map_err(|_| AdapterError::InvalidSignedPayload)?;
        let now = env.ledger().timestamp();

        for (feed_id, symbol_text) in expected_feeds() {
            let feed = update
                .feeds
                .iter()
                .find(|feed| feed.feed_id == feed_id)
                .ok_or(AdapterError::MissingExpectedFeed)?;
            let raw_price = feed.price.ok_or(AdapterError::MissingPriceProperty)?;
            let exponent = feed.exponent.ok_or(AdapterError::MissingPriceProperty)?;
            let publish_time_us = feed
                .feed_update_timestamp
                .ok_or(AdapterError::MissingPriceProperty)?;
            let timestamp = publish_time_us / 1_000_000;

            if timestamp > now.saturating_add(MAX_FUTURE_SKEW_SECS) {
                return Err(AdapterError::FutureUpdate);
            }
            if now.saturating_sub(timestamp) > MAX_UPDATE_AGE_SECS {
                return Err(AdapterError::StaleUpdate);
            }
            let price = scale_to_target(raw_price, exponent).ok_or_else(|| {
                if raw_price <= 0 {
                    AdapterError::InvalidPrice
                } else {
                    AdapterError::UnsupportedExponent
                }
            })?;
            if price <= 0 {
                return Err(AdapterError::InvalidPrice);
            }

            let symbol = Symbol::new(&env, symbol_text);
            let key = DataKey::Price(symbol);
            if let Some(previous) = env.storage().persistent().get::<DataKey, StoredPrice>(&key) {
                if publish_time_us <= previous.publish_time_us {
                    return Err(AdapterError::ReplayOrOutOfOrderUpdate);
                }
            }
            let stored = StoredPrice {
                price,
                timestamp,
                publish_time_us,
            };
            env.storage().persistent().set(&key, &stored);
            bump_price(&env, &key);
        }
        bump_instance(&env);
        Ok(())
    }

    /// SEP-40-compatible latest price for D5's BTC, ETH, or SOL `Other` asset.
    pub fn lastprice(env: Env, asset: Sep40Asset) -> Option<PriceData> {
        let symbol = match asset {
            Sep40Asset::Other(symbol) => symbol,
            Sep40Asset::Stellar(_) => return None,
        };
        let key = DataKey::Price(symbol);
        let stored = env.storage().persistent().get::<DataKey, StoredPrice>(&key)?;
        bump_price(&env, &key);
        Some(PriceData {
            price: stored.price,
            timestamp: stored.timestamp,
        })
    }

    /// Exposes the cached latest point as the single available history record.
    pub fn prices(env: Env, asset: Sep40Asset, records: u32) -> Option<Vec<PriceData>> {
        if records == 0 {
            return Some(Vec::new(&env));
        }
        let data = Self::lastprice(env.clone(), asset)?;
        let mut result = Vec::new(&env);
        result.push_back(data);
        Some(result)
    }

    pub fn decimals(_env: Env) -> u32 {
        TARGET_DECIMALS
    }
}
