#![no_std]

use soroban_sdk::{
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype,
    panic_with_error, Address, Env, Symbol, Vec,
};
use stellar_access::access_control::{self, grant_role_no_auth, revoke_role_no_auth, set_admin};
use stellar_contract_utils::pausable;
use stellar_macros::{only_admin, only_role};

const DAY_IN_LEDGERS: u32 = 17_280;
const INSTANCE_TTL_THRESHOLD: u32 = 7 * DAY_IN_LEDGERS;
const INSTANCE_TTL_EXTEND: u32 = 30 * DAY_IN_LEDGERS;
const PERSISTENT_TTL_THRESHOLD: u32 = 14 * DAY_IN_LEDGERS;
const PERSISTENT_TTL_EXTEND: u32 = 60 * DAY_IN_LEDGERS;

/// 0.01 contract pays $0.01 = 100,000 stroops (USDC has 7 decimals on Stellar).
const PAYOUT_PER_CENTI_STROOPS: i128 = 100_000;
/// 1 cent per 0.01 contract = 1,000 stroops ($0.0001).
const STROOPS_PER_CENT_PER_CENTI: i128 = 1_000;
const BOOST_MIN_STAKE_STROOPS: i128 = 10_000_000; // $1.00
const BOOST_MAX_STAKE_STROOPS: i128 = 1_000_000_000; // $100.00
const BOOST_CUTOFF_SECS: u64 = 60;

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct GuardedPrice {
    pub price: i128,
    pub decimals: u32,
    pub timestamp: u64,
    pub is_fallback: bool,
}

#[contractclient(name = "VaultClient")]
pub trait VaultInterface {
    fn lock_to_pool(env: Env, settler: Address, user: Address, pool_id: Symbol, amount: i128);
    fn payout_from_pool(
        env: Env,
        settler: Address,
        pool_id: Symbol,
        recipient: Address,
        amount: i128,
    );
    fn transfer_available(env: Env, settler: Address, from: Address, to: Address, amount: i128);
    fn distribute_fee_and_rebate(
        env: Env,
        settler: Address,
        taker: Address,
        maker: Address,
        total_fee: i128,
        rebate: i128,
    );
}

#[contractclient(name = "OracleGuardClient")]
pub trait OracleGuardInterface {
    fn compute_window_price(env: Env, symbol: Symbol, boundary_ts: u64) -> GuardedPrice;
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum MarketError {
    AlreadyInitialized = 1,
    NotInitialized = 2,
    SeriesAlreadyExists = 3,
    SeriesNotFound = 4,
    SeriesInactive = 5,
    WindowAlreadyExists = 6,
    WindowNotFound = 7,
    WindowNotOpen = 8,
    WindowNotExpired = 9,
    WindowNotSettled = 10,
    InvalidPrice = 11,
    InvalidAmount = 12,
    InsufficientPosition = 13,
    AlreadyClaimed = 14,
    BoostClosedWindow = 15,
    InvalidBoostParams = 16,
    BoostNotFound = 17,
    BoostAlreadySettled = 18,
    InvalidWindowTiming = 19,
}

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
pub enum Side {
    Up,
    Down,
}

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
pub enum WindowOutcome {
    Pending,
    Up,
    Down,
}

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
pub enum WindowStatus {
    Open,
    Settled,
    Refunded,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Series {
    pub series_id: Symbol,
    pub feed_symbol: Symbol,
    pub cadence_secs: u64,
    pub active: bool,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Window {
    pub window_id: Symbol,
    pub series_id: Symbol,
    pub open_ts: u64,
    pub close_ts: u64,
    pub price_to_beat: i128,
    pub final_price: Option<i128>,
    pub outcome: WindowOutcome,
    pub status: WindowStatus,
    pub total_up_centi: i128,
    pub total_down_centi: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Position {
    pub up_centi: i128,
    pub down_centi: i128,
    pub claimed: bool,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BoostOrder {
    pub boost_id: u64,
    pub window_id: Symbol,
    pub user: Address,
    pub underwriter: Address,
    pub side: Side,
    pub stake_stroops: i128,
    pub strike_price: i128,
    pub step_size: i128,
    pub rate_per_step_stroops: i128,
    pub max_payout_stroops: i128,
    pub settled: bool,
}

#[contracttype]
#[derive(Clone)]
enum DataKey {
    Vault,
    OracleGuard,
    NextBoostId,
    Series(Symbol),
    Window(Symbol),
    Position(Symbol, Address),
    Boost(u64),
}

#[contractevent]
pub struct WindowOpened {
    #[topic]
    pub series_id: Symbol,
    #[topic]
    pub window_id: Symbol,
    pub open_ts: u64,
    pub close_ts: u64,
    pub price_to_beat: i128,
}

#[contractevent]
pub struct PairMinted {
    #[topic]
    pub window_id: Symbol,
    pub up_buyer: Address,
    pub down_buyer: Address,
    pub centi_contracts: i128,
    pub up_price_cents: u32,
}

#[contractevent]
pub struct WindowSettled {
    #[topic]
    pub window_id: Symbol,
    pub final_price: i128,
    pub winner: Side,
}

#[contractevent]
pub struct PayoutClaimed {
    #[topic]
    pub window_id: Symbol,
    #[topic]
    pub user: Address,
    pub amount: i128,
}

#[contractevent]
pub struct BoostPlaced {
    #[topic]
    pub boost_id: u64,
    #[topic]
    pub window_id: Symbol,
    pub user: Address,
    pub side: Side,
    pub stake_stroops: i128,
    pub max_payout_stroops: i128,
}

#[contractevent]
pub struct BoostSettled {
    #[topic]
    pub boost_id: u64,
    #[topic]
    pub user: Address,
    pub payout_stroops: i128,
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

fn operator_role(env: &Env) -> Symbol {
    Symbol::new(env, "operator")
}

fn boost_pool_id(env: &Env) -> Symbol {
    Symbol::new(env, "boost_escrow")
}

#[contract]
pub struct MarketSettlement;

#[contractimpl]
impl MarketSettlement {
    pub fn initialize(env: Env, admin: Address, vault: Address, oracle_guard: Address) {
        if env.storage().instance().has(&DataKey::Vault) {
            panic_with_error!(&env, MarketError::AlreadyInitialized);
        }
        set_admin(&env, &admin);
        env.storage().instance().set(&DataKey::Vault, &vault);
        env.storage()
            .instance()
            .set(&DataKey::OracleGuard, &oracle_guard);
        env.storage().instance().set(&DataKey::NextBoostId, &1u64);
        bump_instance(&env);
    }

    #[only_admin]
    pub fn grant_operator(env: Env, operator: Address) {
        let admin = access_control::get_admin(&env)
            .unwrap_or_else(|| panic_with_error!(&env, MarketError::NotInitialized));
        let role = operator_role(&env);
        grant_role_no_auth(&env, &operator, &role, &admin);
        bump_instance(&env);
    }

    #[only_admin]
    pub fn revoke_operator(env: Env, operator: Address) {
        let admin = access_control::get_admin(&env)
            .unwrap_or_else(|| panic_with_error!(&env, MarketError::NotInitialized));
        let role = operator_role(&env);
        revoke_role_no_auth(&env, &operator, &role, &admin);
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

    #[only_admin]
    pub fn create_series(env: Env, series_id: Symbol, feed_symbol: Symbol, cadence_secs: u64) {
        if cadence_secs == 0 {
            panic_with_error!(&env, MarketError::InvalidWindowTiming);
        }
        let key = DataKey::Series(series_id.clone());
        if env.storage().persistent().has(&key) {
            panic_with_error!(&env, MarketError::SeriesAlreadyExists);
        }
        let series = Series {
            series_id,
            feed_symbol,
            cadence_secs,
            active: true,
        };
        env.storage().persistent().set(&key, &series);
        bump_persistent(&env, &key);
        bump_instance(&env);
    }

    #[only_role(operator, "operator")]
    pub fn open_window(
        env: Env,
        operator: Address,
        series_id: Symbol,
        window_id: Symbol,
        open_ts: u64,
        close_ts: u64,
        prev_window_id: Option<Symbol>,
    ) -> Window {
        pausable::when_not_paused(&env);
        let series = Self::read_series(&env, &series_id);
        if !series.active {
            panic_with_error!(&env, MarketError::SeriesInactive);
        }
        if close_ts <= open_ts || (close_ts - open_ts) != series.cadence_secs {
            panic_with_error!(&env, MarketError::InvalidWindowTiming);
        }
        let win_key = DataKey::Window(window_id.clone());
        if env.storage().persistent().has(&win_key) {
            panic_with_error!(&env, MarketError::WindowAlreadyExists);
        }

        // Chain opening price directly from previous window's final_price when settled, else query OracleGuard.
        let price_to_beat = if let Some(prev_id) = prev_window_id {
            let prev = Self::read_window(&env, &prev_id);
            if prev.status == WindowStatus::Settled {
                prev.final_price.unwrap()
            } else {
                Self::oracle_client(&env)
                    .compute_window_price(&series.feed_symbol, &open_ts)
                    .price
            }
        } else {
            Self::oracle_client(&env)
                .compute_window_price(&series.feed_symbol, &open_ts)
                .price
        };

        let window = Window {
            window_id: window_id.clone(),
            series_id: series_id.clone(),
            open_ts,
            close_ts,
            price_to_beat,
            final_price: None,
            outcome: WindowOutcome::Pending,
            status: WindowStatus::Open,
            total_up_centi: 0,
            total_down_centi: 0,
        };
        env.storage().persistent().set(&win_key, &window);
        bump_persistent(&env, &win_key);
        bump_instance(&env);

        WindowOpened {
            series_id,
            window_id,
            open_ts,
            close_ts,
            price_to_beat,
        }
        .publish(&env);

        window
    }

    /// Mints a fully collateralized pair of Up and Down positions ($1.00 total locked per 1.00 contract).
    pub fn mint_pair(
        env: Env,
        window_id: Symbol,
        up_buyer: Address,
        down_buyer: Address,
        centi_contracts: i128,
        up_price_cents: u32,
        taker_side: Side,
        taker_fee_stroops: i128,
        maker_rebate_stroops: i128,
    ) {
        pausable::when_not_paused(&env);
        up_buyer.require_auth();
        down_buyer.require_auth();

        if centi_contracts <= 0 {
            panic_with_error!(&env, MarketError::InvalidAmount);
        }
        if up_price_cents < 1 || up_price_cents > 99 {
            panic_with_error!(&env, MarketError::InvalidPrice);
        }

        let mut window = Self::read_window(&env, &window_id);
        let now = env.ledger().timestamp();
        if window.status != WindowStatus::Open || now >= window.close_ts {
            panic_with_error!(&env, MarketError::WindowNotOpen);
        }

        let down_price_cents = 100 - up_price_cents;
        let up_cost = centi_contracts * (up_price_cents as i128) * STROOPS_PER_CENT_PER_CENTI;
        let down_cost = centi_contracts * (down_price_cents as i128) * STROOPS_PER_CENT_PER_CENTI;

        let self_addr = env.current_contract_address();
        let vault = Self::vault_client(&env);
        vault.lock_to_pool(&self_addr, &up_buyer, &window_id, &up_cost);
        vault.lock_to_pool(&self_addr, &down_buyer, &window_id, &down_cost);

        if taker_fee_stroops > 0 {
            let (taker, maker) = match taker_side {
                Side::Up => (&up_buyer, &down_buyer),
                Side::Down => (&down_buyer, &up_buyer),
            };
            vault.distribute_fee_and_rebate(
                &self_addr,
                taker,
                maker,
                &taker_fee_stroops,
                &maker_rebate_stroops,
            );
        }

        Self::add_position(&env, &window_id, &up_buyer, Side::Up, centi_contracts);
        Self::add_position(&env, &window_id, &down_buyer, Side::Down, centi_contracts);

        window.total_up_centi += centi_contracts;
        window.total_down_centi += centi_contracts;
        let win_key = DataKey::Window(window_id.clone());
        env.storage().persistent().set(&win_key, &window);
        bump_persistent(&env, &win_key);
        bump_instance(&env);

        PairMinted {
            window_id,
            up_buyer,
            down_buyer,
            centi_contracts,
            up_price_cents,
        }
        .publish(&env);
    }

    /// Secondary orderbook transfer (early sell): buyer pays seller directly while pool collateral stays $1.00/pair.
    pub fn transfer_position(
        env: Env,
        window_id: Symbol,
        seller: Address,
        buyer: Address,
        side: Side,
        centi_contracts: i128,
        price_cents: u32,
        taker_is_buyer: bool,
        taker_fee_stroops: i128,
        maker_rebate_stroops: i128,
    ) {
        pausable::when_not_paused(&env);
        seller.require_auth();
        buyer.require_auth();

        if centi_contracts <= 0 {
            panic_with_error!(&env, MarketError::InvalidAmount);
        }
        if price_cents < 1 || price_cents > 99 {
            panic_with_error!(&env, MarketError::InvalidPrice);
        }

        let window = Self::read_window(&env, &window_id);
        let now = env.ledger().timestamp();
        if window.status != WindowStatus::Open || now >= window.close_ts {
            panic_with_error!(&env, MarketError::WindowNotOpen);
        }

        let mut seller_pos = Self::read_position(&env, &window_id, &seller);
        match side {
            Side::Up => {
                if seller_pos.up_centi < centi_contracts {
                    panic_with_error!(&env, MarketError::InsufficientPosition);
                }
                seller_pos.up_centi -= centi_contracts;
            }
            Side::Down => {
                if seller_pos.down_centi < centi_contracts {
                    panic_with_error!(&env, MarketError::InsufficientPosition);
                }
                seller_pos.down_centi -= centi_contracts;
            }
        }
        let seller_key = DataKey::Position(window_id.clone(), seller.clone());
        env.storage().persistent().set(&seller_key, &seller_pos);
        bump_persistent(&env, &seller_key);

        Self::add_position(&env, &window_id, &buyer, side, centi_contracts);

        let payment = centi_contracts * (price_cents as i128) * STROOPS_PER_CENT_PER_CENTI;
        let self_addr = env.current_contract_address();
        let vault = Self::vault_client(&env);
        vault.transfer_available(&self_addr, &buyer, &seller, &payment);

        if taker_fee_stroops > 0 {
            let (taker, maker) = if taker_is_buyer {
                (&buyer, &seller)
            } else {
                (&seller, &buyer)
            };
            vault.distribute_fee_and_rebate(
                &self_addr,
                taker,
                maker,
                &taker_fee_stroops,
                &maker_rebate_stroops,
            );
        }
        bump_instance(&env);
    }

    /// Places a capped Boost order (up to 100x stake), closed in the window's final 60 seconds.
    pub fn place_boost(
        env: Env,
        window_id: Symbol,
        user: Address,
        underwriter: Address,
        side: Side,
        stake_stroops: i128,
        strike_price: i128,
        step_size: i128,
        rate_per_step_stroops: i128,
        max_payout_stroops: i128,
    ) -> u64 {
        pausable::when_not_paused(&env);
        user.require_auth();
        underwriter.require_auth();

        if stake_stroops < BOOST_MIN_STAKE_STROOPS
            || stake_stroops > BOOST_MAX_STAKE_STROOPS
            || strike_price <= 0
            || step_size <= 0
            || rate_per_step_stroops <= 0
            || max_payout_stroops < stake_stroops
            || max_payout_stroops > stake_stroops * 100
        {
            panic_with_error!(&env, MarketError::InvalidBoostParams);
        }

        let window = Self::read_window(&env, &window_id);
        let now = env.ledger().timestamp();
        if window.status != WindowStatus::Open || now >= window.close_ts {
            panic_with_error!(&env, MarketError::WindowNotOpen);
        }
        if now + BOOST_CUTOFF_SECS > window.close_ts {
            panic_with_error!(&env, MarketError::BoostClosedWindow);
        }

        let underwriter_collateral = max_payout_stroops - stake_stroops;
        let self_addr = env.current_contract_address();
        let pool_id = boost_pool_id(&env);
        let vault = Self::vault_client(&env);
        vault.lock_to_pool(&self_addr, &user, &pool_id, &stake_stroops);
        if underwriter_collateral > 0 {
            vault.lock_to_pool(&self_addr, &underwriter, &pool_id, &underwriter_collateral);
        }

        let boost_id: u64 = env
            .storage()
            .instance()
            .get(&DataKey::NextBoostId)
            .unwrap_or(1);
        env.storage()
            .instance()
            .set(&DataKey::NextBoostId, &(boost_id + 1));

        let order = BoostOrder {
            boost_id,
            window_id: window_id.clone(),
            user: user.clone(),
            underwriter,
            side,
            stake_stroops,
            strike_price,
            step_size,
            rate_per_step_stroops,
            max_payout_stroops,
            settled: false,
        };
        let key = DataKey::Boost(boost_id);
        env.storage().persistent().set(&key, &order);
        bump_persistent(&env, &key);
        bump_instance(&env);

        BoostPlaced {
            boost_id,
            window_id,
            user,
            side,
            stake_stroops,
            max_payout_stroops,
        }
        .publish(&env);

        boost_id
    }

    /// Early cash-out of a Boost order before the final-minute cutoff.
    pub fn cash_out_boost(env: Env, boost_id: u64, payout_to_user: i128) {
        pausable::when_not_paused(&env);
        let mut order = Self::read_boost(&env, boost_id);
        if order.settled {
            panic_with_error!(&env, MarketError::BoostAlreadySettled);
        }
        order.user.require_auth();
        order.underwriter.require_auth();

        let window = Self::read_window(&env, &order.window_id);
        let now = env.ledger().timestamp();
        if window.status != WindowStatus::Open || now + BOOST_CUTOFF_SECS > window.close_ts {
            panic_with_error!(&env, MarketError::BoostClosedWindow);
        }
        if payout_to_user < 0 || payout_to_user > order.max_payout_stroops {
            panic_with_error!(&env, MarketError::InvalidBoostParams);
        }

        order.settled = true;
        let key = DataKey::Boost(boost_id);
        env.storage().persistent().set(&key, &order);
        bump_persistent(&env, &key);

        let self_addr = env.current_contract_address();
        let pool_id = boost_pool_id(&env);
        let vault = Self::vault_client(&env);
        if payout_to_user > 0 {
            vault.payout_from_pool(&self_addr, &pool_id, &order.user, &payout_to_user);
        }
        let remainder = order.max_payout_stroops - payout_to_user;
        if remainder > 0 {
            vault.payout_from_pool(&self_addr, &pool_id, &order.underwriter, &remainder);
        }
        bump_instance(&env);

        BoostSettled {
            boost_id,
            user: order.user,
            payout_stroops: payout_to_user,
        }
        .publish(&env);
    }

    /// Permissionless window settlement using OracleGuard's 60-second boundary price and the Up tie rule.
    pub fn settle_window(env: Env, window_id: Symbol) -> Window {
        let mut window = Self::read_window(&env, &window_id);
        if window.status != WindowStatus::Open {
            panic_with_error!(&env, MarketError::WindowNotOpen);
        }
        if env.ledger().timestamp() < window.close_ts {
            panic_with_error!(&env, MarketError::WindowNotExpired);
        }

        let series = Self::read_series(&env, &window.series_id);
        let close_data =
            Self::oracle_client(&env).compute_window_price(&series.feed_symbol, &window.close_ts);

        let (winner, outcome) = if Self::resolves_up(window.price_to_beat, close_data.price) {
            (Side::Up, WindowOutcome::Up)
        } else {
            (Side::Down, WindowOutcome::Down)
        };

        window.final_price = Some(close_data.price);
        window.outcome = outcome;
        window.status = WindowStatus::Settled;

        let win_key = DataKey::Window(window_id.clone());
        env.storage().persistent().set(&win_key, &window);
        bump_persistent(&env, &win_key);
        bump_instance(&env);

        WindowSettled {
            window_id,
            final_price: close_data.price,
            winner,
        }
        .publish(&env);

        window
    }

    /// Permissionless payout settlement for a user on a settled window ($1.00 per winning contract, 0 fee).
    pub fn claim_payout(env: Env, window_id: Symbol, user: Address) -> i128 {
        let window = Self::read_window(&env, &window_id);
        if window.status != WindowStatus::Settled {
            panic_with_error!(&env, MarketError::WindowNotSettled);
        }
        let mut pos = Self::read_position(&env, &window_id, &user);
        if pos.claimed {
            panic_with_error!(&env, MarketError::AlreadyClaimed);
        }

        let winning_centi = match window.outcome {
            WindowOutcome::Up => pos.up_centi,
            WindowOutcome::Down => pos.down_centi,
            WindowOutcome::Pending => panic_with_error!(&env, MarketError::WindowNotSettled),
        };
        pos.claimed = true;
        let pos_key = DataKey::Position(window_id.clone(), user.clone());
        env.storage().persistent().set(&pos_key, &pos);
        bump_persistent(&env, &pos_key);

        let payout = winning_centi * PAYOUT_PER_CENTI_STROOPS;
        if payout > 0 {
            let self_addr = env.current_contract_address();
            Self::vault_client(&env).payout_from_pool(&self_addr, &window_id, &user, &payout);
        }
        bump_instance(&env);

        PayoutClaimed {
            window_id,
            user,
            amount: payout,
        }
        .publish(&env);

        payout
    }

    /// Batch-distributes payouts for multiple users in a single transaction for automatic settlement UX.
    pub fn settle_payout_batch(env: Env, window_id: Symbol, users: Vec<Address>) -> i128 {
        let window = Self::read_window(&env, &window_id);
        if window.status != WindowStatus::Settled {
            panic_with_error!(&env, MarketError::WindowNotSettled);
        }
        let outcome = window.outcome;
        let self_addr = env.current_contract_address();
        let vault = Self::vault_client(&env);
        let mut total_paid: i128 = 0;

        for user in users.iter() {
            let mut pos = Self::read_position(&env, &window_id, &user);
            if pos.claimed {
                continue;
            }
            let winning_centi = match outcome {
                WindowOutcome::Up => pos.up_centi,
                WindowOutcome::Down => pos.down_centi,
                WindowOutcome::Pending => panic_with_error!(&env, MarketError::WindowNotSettled),
            };
            pos.claimed = true;
            let pos_key = DataKey::Position(window_id.clone(), user.clone());
            env.storage().persistent().set(&pos_key, &pos);
            bump_persistent(&env, &pos_key);

            let payout = winning_centi * PAYOUT_PER_CENTI_STROOPS;
            if payout > 0 {
                vault.payout_from_pool(&self_addr, &window_id, &user, &payout);
                total_paid += payout;
            }
            PayoutClaimed {
                window_id: window_id.clone(),
                user,
                amount: payout,
            }
            .publish(&env);
        }
        bump_instance(&env);
        total_paid
    }

    /// Permissionless settlement of a Boost order once its window has settled.
    pub fn claim_boost(env: Env, boost_id: u64) -> i128 {
        let mut order = Self::read_boost(&env, boost_id);
        if order.settled {
            panic_with_error!(&env, MarketError::BoostAlreadySettled);
        }
        let window = Self::read_window(&env, &order.window_id);
        if window.status != WindowStatus::Settled {
            panic_with_error!(&env, MarketError::WindowNotSettled);
        }

        let final_price = window.final_price.unwrap();
        let winner = match window.outcome {
            WindowOutcome::Up => Side::Up,
            WindowOutcome::Down => Side::Down,
            WindowOutcome::Pending => panic_with_error!(&env, MarketError::WindowNotSettled),
        };

        let contract_payout = if order.side == winner {
            order.stake_stroops
        } else {
            0
        };

        let distance = match order.side {
            Side::Up if final_price > order.strike_price => final_price - order.strike_price,
            Side::Down if final_price < order.strike_price => order.strike_price - final_price,
            _ => 0,
        };
        let option_payout = (distance / order.step_size)
            .checked_mul(order.rate_per_step_stroops)
            .unwrap_or(order.max_payout_stroops);

        let raw_total = contract_payout
            .checked_add(option_payout)
            .unwrap_or(order.max_payout_stroops);
        let payout_to_user = raw_total.min(order.max_payout_stroops);

        order.settled = true;
        let key = DataKey::Boost(boost_id);
        env.storage().persistent().set(&key, &order);
        bump_persistent(&env, &key);

        let self_addr = env.current_contract_address();
        let pool_id = boost_pool_id(&env);
        let vault = Self::vault_client(&env);
        if payout_to_user > 0 {
            vault.payout_from_pool(&self_addr, &pool_id, &order.user, &payout_to_user);
        }
        let remainder = order.max_payout_stroops - payout_to_user;
        if remainder > 0 {
            vault.payout_from_pool(&self_addr, &pool_id, &order.underwriter, &remainder);
        }
        bump_instance(&env);

        BoostSettled {
            boost_id,
            user: order.user,
            payout_stroops: payout_to_user,
        }
        .publish(&env);

        payout_to_user
    }

    pub fn resolves_up(price_to_beat: i128, final_price: i128) -> bool {
        // Tie rule: an unchanged close settles Up; Down requires a strictly lower close.
        final_price >= price_to_beat
    }

    pub fn get_window(env: Env, window_id: Symbol) -> Window {
        Self::read_window(&env, &window_id)
    }

    pub fn get_position(env: Env, window_id: Symbol, user: Address) -> Position {
        Self::read_position(&env, &window_id, &user)
    }

    pub fn get_boost(env: Env, boost_id: u64) -> BoostOrder {
        Self::read_boost(&env, boost_id)
    }

    fn vault_client(env: &Env) -> VaultClient<'_> {
        let addr: Address = env
            .storage()
            .instance()
            .get(&DataKey::Vault)
            .unwrap_or_else(|| panic_with_error!(env, MarketError::NotInitialized));
        VaultClient::new(env, &addr)
    }

    fn oracle_client(env: &Env) -> OracleGuardClient<'_> {
        let addr: Address = env
            .storage()
            .instance()
            .get(&DataKey::OracleGuard)
            .unwrap_or_else(|| panic_with_error!(env, MarketError::NotInitialized));
        OracleGuardClient::new(env, &addr)
    }

    fn read_series(env: &Env, series_id: &Symbol) -> Series {
        let key = DataKey::Series(series_id.clone());
        env.storage()
            .persistent()
            .get(&key)
            .unwrap_or_else(|| panic_with_error!(env, MarketError::SeriesNotFound))
    }

    fn read_window(env: &Env, window_id: &Symbol) -> Window {
        let key = DataKey::Window(window_id.clone());
        env.storage()
            .persistent()
            .get(&key)
            .unwrap_or_else(|| panic_with_error!(env, MarketError::WindowNotFound))
    }

    fn read_position(env: &Env, window_id: &Symbol, user: &Address) -> Position {
        let key = DataKey::Position(window_id.clone(), user.clone());
        env.storage().persistent().get(&key).unwrap_or(Position {
            up_centi: 0,
            down_centi: 0,
            claimed: false,
        })
    }

    fn read_boost(env: &Env, boost_id: u64) -> BoostOrder {
        let key = DataKey::Boost(boost_id);
        env.storage()
            .persistent()
            .get(&key)
            .unwrap_or_else(|| panic_with_error!(env, MarketError::BoostNotFound))
    }

    fn add_position(env: &Env, window_id: &Symbol, user: &Address, side: Side, delta: i128) {
        let mut pos = Self::read_position(env, window_id, user);
        match side {
            Side::Up => pos.up_centi += delta,
            Side::Down => pos.down_centi += delta,
        }
        let key = DataKey::Position(window_id.clone(), user.clone());
        env.storage().persistent().set(&key, &pos);
        bump_persistent(env, &key);
    }
}

#[cfg(test)]
mod test {
    use super::*;
    use soroban_sdk::{
        testutils::{Address as _, Ledger as _},
        token::{StellarAssetClient, TokenClient},
        vec,
    };

    // Register real compiled WASMs or test structs? Wait: in workspace unit tests we can register
    // lightweight mocks or use `d5_vault::D5Vault` / `d5_oracle_guard::OracleGuard` if imported as dev-deps!
    // Here we define faithful SEP-40 + Vault + OracleGuard test contracts or import them;
    // even better, let's add d5-vault and d5-oracle-guard as [dev-dependencies] or keep self-contained test mocks!
    #[contract]
    pub struct MockSep40;

    #[contracttype]
    #[derive(Clone)]
    pub enum Sep40Asset {
        Stellar(Address),
        Other(Symbol),
    }

    #[contracttype]
    #[derive(Clone)]
    pub struct PriceData {
        pub price: i128,
        pub timestamp: u64,
    }

    #[contracttype]
    #[derive(Clone)]
    enum MockKey {
        History(Symbol),
    }

    #[contractimpl]
    impl MockSep40 {
        pub fn set_price(env: Env, sym: Symbol, price: i128, ts: u64) {
            env.storage()
                .instance()
                .set(&MockKey::History(sym), &(price, ts));
        }
        pub fn compute_window_price(env: Env, symbol: Symbol, boundary_ts: u64) -> GuardedPrice {
            let (price, _): (i128, u64) = env
                .storage()
                .instance()
                .get(&MockKey::History(symbol))
                .unwrap();
            GuardedPrice {
                price,
                decimals: 4,
                timestamp: boundary_ts,
                is_fallback: false,
            }
        }
    }

    #[test]
    fn test_end_to_end_window_settlement_and_boost() {
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().with_mut(|l| l.timestamp = 1_000);

        let admin = Address::generate(&env);
        let operator = Address::generate(&env);
        let fee_collector = Address::generate(&env);
        let alice = Address::generate(&env);
        let bob = Address::generate(&env);
        let charlie = Address::generate(&env);
        let underwriter = Address::generate(&env);

        // Deploy real SAC USDC
        let sac_admin_addr = Address::generate(&env);
        let sac = env.register_stellar_asset_contract_v2(sac_admin_addr);
        let usdc_id = sac.address();
        let sac_admin = StellarAssetClient::new(&env, &usdc_id);
        let usdc = TokenClient::new(&env, &usdc_id);

        // Deploy real D5Vault WASM
        mod vault_wasm {
            soroban_sdk::contractimport!(
                file = "../target/wasm32v1-none/release/d5_vault.wasm"
            );
        }
        let vault_id = env.register(vault_wasm::WASM, ());
        let vault = vault_wasm::Client::new(&env, &vault_id);
        vault.initialize(&admin, &usdc_id, &fee_collector);

        // Deploy mock OracleGuard (with exact compute_window_price interface)
        let oracle_id = env.register(MockSep40, ());
        let oracle = MockSep40Client::new(&env, &oracle_id);

        // Deploy MarketSettlement
        let market_id = env.register(MarketSettlement, ());
        let market = MarketSettlementClient::new(&env, &market_id);
        market.initialize(&admin, &vault_id, &oracle_id);

        // Wire permissions
        vault.grant_settler(&market_id);
        market.grant_operator(&operator);

        // Fund accounts
        sac_admin.mint(&alice, &100_000_000); // $10
        sac_admin.mint(&bob, &100_000_000); // $10
        sac_admin.mint(&charlie, &100_000_000); // $10
        sac_admin.mint(&underwriter, &10_000_000_000); // $1000
        vault.deposit(&alice, &100_000_000);
        vault.deposit(&bob, &100_000_000);
        vault.deposit(&charlie, &100_000_000);
        vault.deposit(&underwriter, &10_000_000_000);

        let series_id = Symbol::new(&env, "BTC5M");
        let btc_sym = Symbol::new(&env, "BTC");
        market.create_series(&series_id, &btc_sym, &300);

        // Window 1: 1000 -> 1300, price_to_beat = $100,000.0000
        oracle.set_price(&btc_sym, &1_000_000_000, &1_000);
        let win_id = Symbol::new(&env, "btc5m_1");
        let win = market.open_window(&operator, &series_id, &win_id, &1_000, &1_300, &None);
        assert_eq!(win.price_to_beat, 1_000_000_000);

        // Alice buys 10.00 Up @ 60c ($6.00), Bob buys 10.00 Down @ 40c ($4.00)
        // Taker (Alice) pays $0.10 fee, Maker (Bob) gets $0.03 rebate
        market.mint_pair(
            &win_id,
            &alice,
            &bob,
            &1_000, // 10.00 contracts
            &60,
            &Side::Up,
            &1_000_000,
            &300_000,
        );
        assert_eq!(vault.balance_of(&alice), 39_000_000); // 10 - 6 - 0.10 = $3.90
        assert_eq!(vault.balance_of(&bob), 60_300_000); // 10 - 4 + 0.03 = $6.03

        // Alice sells 4.00 Up early to Charlie @ 70c ($2.80)
        market.transfer_position(
            &win_id,
            &alice,
            &charlie,
            &Side::Up,
            &400,
            &70,
            &true,
            &0,
            &0,
        );
        assert_eq!(vault.balance_of(&alice), 67_000_000); // $3.90 + $2.80 = $6.70
        assert_eq!(vault.balance_of(&charlie), 72_000_000); // $10 - $2.80 = $7.20

        // Charlie places a $5 Boost on Up at strike $100,000.0000, +$1.00 per $100 climb, max $500
        let boost_id = market.place_boost(
            &win_id,
            &charlie,
            &underwriter,
            &Side::Up,
            &50_000_000,     // $5 stake
            &1_000_000_000,  // strike $100,000.0000
            &1_000_000,      // step $100.0000 (at 4 decimals)
            &10_000_000,     // +$1.00 per step
            &5_000_000_000,  // max $500
        );

        // Advance to close and settle at $100,250.0000 (+2.5 steps -> 2 steps = +$2.00 + $5.00 stake = $7.00)
        env.ledger().with_mut(|l| l.timestamp = 1_300);
        oracle.set_price(&btc_sym, &1_002_500_000, &1_300);
        let settled = market.settle_window(&win_id);
        assert_eq!(settled.status, WindowStatus::Settled);
        assert_eq!(settled.outcome, WindowOutcome::Up);

        // Batch settle Alice, Bob, Charlie
        let paid = market.settle_payout_batch(&win_id, &vec![&env, alice.clone(), bob.clone(), charlie.clone()]);
        assert_eq!(paid, 100_000_000); // 6.00 + 4.00 = 10.00 contracts = $10.00
        assert_eq!(vault.balance_of(&alice), 127_000_000); // $6.70 + $6.00 = $12.70
        assert_eq!(vault.balance_of(&bob), 60_300_000); // $6.03 (Down expired worthless)
        assert_eq!(vault.balance_of(&charlie), 62_000_000); // $7.20 - $5 + $4.00 = $6.20

        // Claim Boost: $5 stake + 2 steps * $1 = $7.00
        let boost_paid = market.claim_boost(&boost_id);
        assert_eq!(boost_paid, 70_000_000);
        assert_eq!(vault.balance_of(&charlie), 132_000_000); // $6.20 + $7.00 = $13.20

        // Window 2 chains price_to_beat from Window 1's final_price ($100,250.0000)
        let win2_id = Symbol::new(&env, "btc5m_2");
        let win2 = market.open_window(
            &operator,
            &series_id,
            &win2_id,
            &1_300,
            &1_600,
            &Some(win_id),
        );
        assert_eq!(win2.price_to_beat, 1_002_500_000);

        // Verify vault USDC balance still covers all remaining balances + fees
        vault.withdraw_fees(&700_000);
        assert_eq!(usdc.balance(&fee_collector), 700_000);
    }
}
