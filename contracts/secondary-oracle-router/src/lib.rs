#![no_std]

use soroban_sdk::{
    contract, contractclient, contractimpl, contracttype, Address, Env, Symbol, Vec,
};

const DECIMALS: u32 = 8;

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

#[contractclient(name = "PythOracleClient")]
pub trait PythOracle {
    fn lastprice(env: Env, asset: Sep40Asset) -> Option<PriceData>;
}

#[contractclient(name = "ReflectorOracleClient")]
pub trait ReflectorOracle {
    fn lastprice(env: Env, asset: Sep40Asset) -> Option<PriceData>;
    fn decimals(env: Env) -> u32;
}

#[contracttype]
#[derive(Clone)]
enum DataKey {
    Pyth,
    Reflector,
}

fn scale_price(price: i128, from_decimals: u32, to_decimals: u32) -> Option<i128> {
    if price <= 0 {
        return None;
    }
    if from_decimals == to_decimals {
        return Some(price);
    }
    if from_decimals < to_decimals {
        let factor = 10i128.checked_pow(to_decimals - from_decimals)?;
        return price.checked_mul(factor);
    }
    let factor = 10i128.checked_pow(from_decimals - to_decimals)?;
    Some(price / factor)
}

#[contract]
pub struct D5SecondaryOracleRouter;

#[contractimpl]
impl D5SecondaryOracleRouter {
    /// Pyth verifies BTC/ETH/SOL. XLM is passed through from Reflector because Pyth access
    /// for XLM is not included in the current credential; this preserves XLM availability
    /// while making its single-source status explicit at the API layer.
    pub fn __constructor(env: Env, pyth: Address, reflector: Address) {
        env.storage().instance().set(&DataKey::Pyth, &pyth);
        env.storage()
            .instance()
            .set(&DataKey::Reflector, &reflector);
    }

    pub fn lastprice(env: Env, asset: Sep40Asset) -> Option<PriceData> {
        let symbol = match &asset {
            Sep40Asset::Other(symbol) => symbol,
            Sep40Asset::Stellar(_) => return None,
        };
        let btc = Symbol::new(&env, "BTC");
        let eth = Symbol::new(&env, "ETH");
        let sol = Symbol::new(&env, "SOL");
        let xlm = Symbol::new(&env, "XLM");

        if *symbol == btc || *symbol == eth || *symbol == sol {
            let pyth: Address = env.storage().instance().get(&DataKey::Pyth)?;
            return PythOracleClient::new(&env, &pyth).lastprice(&asset);
        }
        if *symbol == xlm {
            let reflector: Address = env.storage().instance().get(&DataKey::Reflector)?;
            let client = ReflectorOracleClient::new(&env, &reflector);
            let data = client.lastprice(&asset)?;
            let price = scale_price(data.price, client.decimals(), DECIMALS)?;
            return Some(PriceData {
                price,
                timestamp: data.timestamp,
            });
        }
        None
    }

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
        DECIMALS
    }
}
