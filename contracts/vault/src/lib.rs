#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error,
    token::TokenClient, Address, Env, Symbol,
};
use stellar_access::access_control::{self, grant_role_no_auth, revoke_role_no_auth, set_admin};
use stellar_contract_utils::pausable;
use stellar_macros::{only_admin, only_role};

const DAY_IN_LEDGERS: u32 = 17_280;
const INSTANCE_TTL_THRESHOLD: u32 = 7 * DAY_IN_LEDGERS;
const INSTANCE_TTL_EXTEND: u32 = 30 * DAY_IN_LEDGERS;
const PERSISTENT_TTL_THRESHOLD: u32 = 14 * DAY_IN_LEDGERS;
const PERSISTENT_TTL_EXTEND: u32 = 60 * DAY_IN_LEDGERS;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum VaultError {
    AlreadyInitialized = 1,
    NotInitialized = 2,
    InvalidAmount = 3,
    InsufficientAvailableBalance = 4,
    InsufficientPoolBalance = 5,
    InsufficientFees = 6,
    InvalidRebate = 7,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct UserBalance {
    pub available: i128,
}

#[contracttype]
#[derive(Clone)]
enum DataKey {
    Token,
    FeeCollector,
    CollectedFees,
    Balance(Address),
    Pool(Symbol),
}

#[contractevent]
pub struct Deposited {
    #[topic]
    pub user: Address,
    pub amount: i128,
}

#[contractevent]
pub struct Withdrawn {
    #[topic]
    pub user: Address,
    #[topic]
    pub to: Address,
    pub amount: i128,
}

#[contractevent]
pub struct PoolLocked {
    #[topic]
    pub pool_id: Symbol,
    #[topic]
    pub user: Address,
    pub amount: i128,
}

#[contractevent]
pub struct PoolPaidOut {
    #[topic]
    pub pool_id: Symbol,
    #[topic]
    pub recipient: Address,
    pub amount: i128,
}

#[contractevent]
pub struct FeeDistributed {
    #[topic]
    pub taker: Address,
    #[topic]
    pub maker: Address,
    pub total_fee: i128,
    pub rebate: i128,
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

fn settler_role(env: &Env) -> Symbol {
    Symbol::new(env, "settler")
}

#[contract]
pub struct D5Vault;

#[contractimpl]
impl D5Vault {
    pub fn initialize(env: Env, admin: Address, usdc_token: Address, fee_collector: Address) {
        if env.storage().instance().has(&DataKey::Token) {
            panic_with_error!(&env, VaultError::AlreadyInitialized);
        }
        set_admin(&env, &admin);
        env.storage().instance().set(&DataKey::Token, &usdc_token);
        env.storage()
            .instance()
            .set(&DataKey::FeeCollector, &fee_collector);
        env.storage().instance().set(&DataKey::CollectedFees, &0i128);
        bump_instance(&env);
    }

    #[only_admin]
    pub fn grant_settler(env: Env, settler: Address) {
        let admin = access_control::get_admin(&env)
            .unwrap_or_else(|| panic_with_error!(&env, VaultError::NotInitialized));
        let role = settler_role(&env);
        grant_role_no_auth(&env, &settler, &role, &admin);
        bump_instance(&env);
    }

    #[only_admin]
    pub fn revoke_settler(env: Env, settler: Address) {
        let admin = access_control::get_admin(&env)
            .unwrap_or_else(|| panic_with_error!(&env, VaultError::NotInitialized));
        let role = settler_role(&env);
        revoke_role_no_auth(&env, &settler, &role, &admin);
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

    pub fn deposit(env: Env, user: Address, amount: i128) {
        pausable::when_not_paused(&env);
        if amount <= 0 {
            panic_with_error!(&env, VaultError::InvalidAmount);
        }
        user.require_auth();

        let token_addr: Address = env
            .storage()
            .instance()
            .get(&DataKey::Token)
            .unwrap_or_else(|| panic_with_error!(&env, VaultError::NotInitialized));
        let token = TokenClient::new(&env, &token_addr);
        token.transfer(&user, &env.current_contract_address(), &amount);

        let key = DataKey::Balance(user.clone());
        let prev = Self::read_available(&env, &user);
        let next = prev
            .checked_add(amount)
            .unwrap_or_else(|| panic_with_error!(&env, VaultError::InvalidAmount));
        env.storage().persistent().set(&key, &next);
        bump_persistent(&env, &key);
        bump_instance(&env);

        Deposited { user, amount }.publish(&env);
    }

    pub fn withdraw(env: Env, user: Address, to: Address, amount: i128) {
        pausable::when_not_paused(&env);
        if amount <= 0 {
            panic_with_error!(&env, VaultError::InvalidAmount);
        }
        user.require_auth();

        let prev = Self::read_available(&env, &user);
        if prev < amount {
            panic_with_error!(&env, VaultError::InsufficientAvailableBalance);
        }

        let key = DataKey::Balance(user.clone());
        env.storage().persistent().set(&key, &(prev - amount));
        bump_persistent(&env, &key);

        let token_addr: Address = env
            .storage()
            .instance()
            .get(&DataKey::Token)
            .unwrap_or_else(|| panic_with_error!(&env, VaultError::NotInitialized));
        let token = TokenClient::new(&env, &token_addr);
        token.transfer(&env.current_contract_address(), &to, &amount);
        bump_instance(&env);

        Withdrawn { user, to, amount }.publish(&env);
    }

    #[only_role(settler, "settler")]
    pub fn lock_to_pool(env: Env, settler: Address, user: Address, pool_id: Symbol, amount: i128) {
        pausable::when_not_paused(&env);
        if amount <= 0 {
            panic_with_error!(&env, VaultError::InvalidAmount);
        }

        let prev = Self::read_available(&env, &user);
        if prev < amount {
            panic_with_error!(&env, VaultError::InsufficientAvailableBalance);
        }

        let user_key = DataKey::Balance(user.clone());
        env.storage().persistent().set(&user_key, &(prev - amount));
        bump_persistent(&env, &user_key);

        let pool_key = DataKey::Pool(pool_id.clone());
        let pool_prev: i128 = env.storage().persistent().get(&pool_key).unwrap_or(0);
        let pool_next = pool_prev
            .checked_add(amount)
            .unwrap_or_else(|| panic_with_error!(&env, VaultError::InvalidAmount));
        env.storage().persistent().set(&pool_key, &pool_next);
        bump_persistent(&env, &pool_key);
        bump_instance(&env);

        PoolLocked {
            pool_id,
            user,
            amount,
        }
        .publish(&env);
    }

    #[only_role(settler, "settler")]
    pub fn payout_from_pool(
        env: Env,
        settler: Address,
        pool_id: Symbol,
        recipient: Address,
        amount: i128,
    ) {
        if amount <= 0 {
            panic_with_error!(&env, VaultError::InvalidAmount);
        }

        let pool_key = DataKey::Pool(pool_id.clone());
        let pool_prev: i128 = env.storage().persistent().get(&pool_key).unwrap_or(0);
        if pool_prev < amount {
            panic_with_error!(&env, VaultError::InsufficientPoolBalance);
        }
        env.storage()
            .persistent()
            .set(&pool_key, &(pool_prev - amount));
        bump_persistent(&env, &pool_key);

        let user_key = DataKey::Balance(recipient.clone());
        let prev = Self::read_available(&env, &recipient);
        let next = prev
            .checked_add(amount)
            .unwrap_or_else(|| panic_with_error!(&env, VaultError::InvalidAmount));
        env.storage().persistent().set(&user_key, &next);
        bump_persistent(&env, &user_key);
        bump_instance(&env);

        PoolPaidOut {
            pool_id,
            recipient,
            amount,
        }
        .publish(&env);
    }

    #[only_role(settler, "settler")]
    pub fn transfer_available(
        env: Env,
        settler: Address,
        from: Address,
        to: Address,
        amount: i128,
    ) {
        pausable::when_not_paused(&env);
        if amount <= 0 {
            panic_with_error!(&env, VaultError::InvalidAmount);
        }

        let from_prev = Self::read_available(&env, &from);
        if from_prev < amount {
            panic_with_error!(&env, VaultError::InsufficientAvailableBalance);
        }

        let from_key = DataKey::Balance(from);
        env.storage()
            .persistent()
            .set(&from_key, &(from_prev - amount));
        bump_persistent(&env, &from_key);

        let to_key = DataKey::Balance(to.clone());
        let to_prev = Self::read_available(&env, &to);
        let to_next = to_prev
            .checked_add(amount)
            .unwrap_or_else(|| panic_with_error!(&env, VaultError::InvalidAmount));
        env.storage().persistent().set(&to_key, &to_next);
        bump_persistent(&env, &to_key);
        bump_instance(&env);
    }

    #[only_role(settler, "settler")]
    pub fn distribute_fee_and_rebate(
        env: Env,
        settler: Address,
        taker: Address,
        maker: Address,
        total_fee: i128,
        rebate: i128,
    ) {
        pausable::when_not_paused(&env);
        if total_fee < 0 || rebate < 0 || rebate > total_fee {
            panic_with_error!(&env, VaultError::InvalidRebate);
        }
        if total_fee == 0 {
            return;
        }

        let taker_prev = Self::read_available(&env, &taker);
        if taker_prev < total_fee {
            panic_with_error!(&env, VaultError::InsufficientAvailableBalance);
        }

        let taker_key = DataKey::Balance(taker.clone());
        env.storage()
            .persistent()
            .set(&taker_key, &(taker_prev - total_fee));
        bump_persistent(&env, &taker_key);

        if rebate > 0 {
            let maker_key = DataKey::Balance(maker.clone());
            let maker_prev = Self::read_available(&env, &maker);
            let maker_next = maker_prev
                .checked_add(rebate)
                .unwrap_or_else(|| panic_with_error!(&env, VaultError::InvalidAmount));
            env.storage().persistent().set(&maker_key, &maker_next);
            bump_persistent(&env, &maker_key);
        }

        let protocol_fee = total_fee - rebate;
        if protocol_fee > 0 {
            let fees_prev: i128 = env
                .storage()
                .instance()
                .get(&DataKey::CollectedFees)
                .unwrap_or(0);
            env.storage()
                .instance()
                .set(&DataKey::CollectedFees, &(fees_prev + protocol_fee));
        }
        bump_instance(&env);

        FeeDistributed {
            taker,
            maker,
            total_fee,
            rebate,
        }
        .publish(&env);
    }

    #[only_admin]
    pub fn withdraw_fees(env: Env, amount: i128) {
        if amount <= 0 {
            panic_with_error!(&env, VaultError::InvalidAmount);
        }
        let fees_prev: i128 = env
            .storage()
            .instance()
            .get(&DataKey::CollectedFees)
            .unwrap_or(0);
        if fees_prev < amount {
            panic_with_error!(&env, VaultError::InsufficientFees);
        }
        env.storage()
            .instance()
            .set(&DataKey::CollectedFees, &(fees_prev - amount));

        let collector: Address = env
            .storage()
            .instance()
            .get(&DataKey::FeeCollector)
            .unwrap_or_else(|| panic_with_error!(&env, VaultError::NotInitialized));
        let token_addr: Address = env
            .storage()
            .instance()
            .get(&DataKey::Token)
            .unwrap_or_else(|| panic_with_error!(&env, VaultError::NotInitialized));

        TokenClient::new(&env, &token_addr).transfer(
            &env.current_contract_address(),
            &collector,
            &amount,
        );
        bump_instance(&env);
    }

    pub fn balance_of(env: Env, user: Address) -> i128 {
        Self::read_available(&env, &user)
    }

    pub fn pool_balance(env: Env, pool_id: Symbol) -> i128 {
        let key = DataKey::Pool(pool_id);
        env.storage().persistent().get(&key).unwrap_or(0)
    }

    pub fn collected_fees(env: Env) -> i128 {
        env.storage()
            .instance()
            .get(&DataKey::CollectedFees)
            .unwrap_or(0)
    }

    pub fn token(env: Env) -> Address {
        env.storage()
            .instance()
            .get(&DataKey::Token)
            .unwrap_or_else(|| panic_with_error!(&env, VaultError::NotInitialized))
    }

    fn read_available(env: &Env, user: &Address) -> i128 {
        let key = DataKey::Balance(user.clone());
        env.storage().persistent().get(&key).unwrap_or(0)
    }
}

#[cfg(test)]
mod test {
    use super::*;
    use soroban_sdk::{
        testutils::Address as _,
        token::{StellarAssetClient, TokenClient},
    };

    fn setup<'a>(
        env: &'a Env,
    ) -> (
        D5VaultClient<'a>,
        TokenClient<'a>,
        StellarAssetClient<'a>,
        Address,
        Address,
        Address,
    ) {
        let admin = Address::generate(env);
        let fee_collector = Address::generate(env);
        let token_admin = Address::generate(env);
        let sac = env.register_stellar_asset_contract_v2(token_admin);
        let token_id = sac.address();

        let vault_id = env.register(D5Vault, ());
        let vault = D5VaultClient::new(env, &vault_id);
        vault.initialize(&admin, &token_id, &fee_collector);

        let token = TokenClient::new(env, &token_id);
        let sac_admin = StellarAssetClient::new(env, &token_id);
        (vault, token, sac_admin, admin, fee_collector, vault_id)
    }

    #[test]
    fn test_deposit_pool_payout_fee_and_withdraw_invariant() {
        let env = Env::default();
        env.mock_all_auths();

        let (vault, token, sac_admin, _admin, fee_collector, vault_id) = setup(&env);
        let settler = Address::generate(&env);
        let alice = Address::generate(&env);
        let bob = Address::generate(&env);

        vault.grant_settler(&settler);

        sac_admin.mint(&alice, &100_000_000); // $10.00
        sac_admin.mint(&bob, &100_000_000); // $10.00

        vault.deposit(&alice, &50_000_000); // $5.00
        vault.deposit(&bob, &50_000_000); // $5.00
        assert_eq!(vault.balance_of(&alice), 50_000_000);
        assert_eq!(token.balance(&vault_id), 100_000_000);

        // Lock $0.60 from Alice and $0.40 from Bob into window pool
        let pool = Symbol::new(&env, "btc5m1");
        vault.lock_to_pool(&settler, &alice, &pool, &6_000_000);
        vault.lock_to_pool(&settler, &bob, &pool, &4_000_000);
        assert_eq!(vault.pool_balance(&pool), 10_000_000);

        // Charge $0.05 taker fee from Alice, rebate $0.02 to Bob
        vault.distribute_fee_and_rebate(&settler, &alice, &bob, &500_000, &200_000);
        assert_eq!(vault.balance_of(&alice), 43_500_000);
        assert_eq!(vault.balance_of(&bob), 46_200_000);
        assert_eq!(vault.collected_fees(), 300_000);

        // Alice wins $1.00 from pool
        vault.payout_from_pool(&settler, &pool, &alice, &10_000_000);
        assert_eq!(vault.pool_balance(&pool), 0);
        assert_eq!(vault.balance_of(&alice), 53_500_000);

        // Admin withdraws protocol fees, Alice & Bob withdraw all funds
        vault.withdraw_fees(&300_000);
        vault.withdraw(&alice, &alice, &53_500_000);
        vault.withdraw(&bob, &bob, &46_200_000);

        assert_eq!(token.balance(&fee_collector), 300_000);
        assert_eq!(token.balance(&alice), 103_500_000);
        assert_eq!(token.balance(&bob), 96_200_000);
        assert_eq!(token.balance(&vault_id), 0);
    }

    #[test]
    #[should_panic(expected = "Error(Contract, #4)")]
    fn test_withdraw_insufficient_panics() {
        let env = Env::default();
        env.mock_all_auths();
        let (vault, _token, sac_admin, _admin, _collector, _vault_id) = setup(&env);
        let alice = Address::generate(&env);
        sac_admin.mint(&alice, &10_000_000);
        vault.deposit(&alice, &10_000_000);
        vault.withdraw(&alice, &alice, &10_000_001);
    }
}
