export const STROOPS_PER_DOLLAR = 10_000_000n;
export const STROOPS_PER_CENT = 100_000n;
export const STROOPS_PER_CENT_PER_CENTI = 1_000n;

/** Per-series Boost price-step sizes used by the matching engine and docs. */
export const BOOST_STEP_DOLLARS = {
  "btc-5m": 100,
  "btc-15m": 100,
  "eth-5m": 10,
  "sol-5m": 1,
  "xlm-5m": 0.01,
  "aapl-15m": 1,
  "nvda-15m": 1,
  "openai-15m": 10,
} as const;

export const BOOST_MAX_MULTIPLIER = 100;
export const BOOST_STAKE_MIN_DOLLARS = 1;
export const BOOST_STAKE_MAX_DOLLARS = 100;
export const SLIDING_TOURNAMENT_WINDOW_MS = 7 * 24 * 3600_000;
export const SLIDING_TOURNAMENT_MIN_VOLUME_DOLLARS = 50;
export const COPY_TRADE_AMOUNT_DOLLARS = 5;
export const COPY_TRADE_REWARD_POINTS = 5;

export const TAKER_TIERS = [
  { tier: 1, minVolumeDollars: 0, rate: 0.095 },
  { tier: 2, minVolumeDollars: 10_000, rate: 0.085 },
  { tier: 3, minVolumeDollars: 50_000, rate: 0.075 },
  { tier: 4, minVolumeDollars: 250_000, rate: 0.0695 },
] as const;

export const MAKER_TIERS = [
  { tier: 0, label: "Base", minContracts: 0, cryptoRebatePct: 15, otherRebatePct: 20 },
  { tier: 1, label: "Tier 1", minContracts: 1_000, cryptoRebatePct: 30, otherRebatePct: 40 },
  { tier: 2, label: "Tier 2", minContracts: 10_000, cryptoRebatePct: 40, otherRebatePct: 50 },
  { tier: 3, label: "Tier 3", minContracts: 50_000, cryptoRebatePct: 50, otherRebatePct: 60 },
  { tier: 4, label: "Tier 4", minContracts: 250_000, cryptoRebatePct: 60, otherRebatePct: 70 },
] as const;

export function priceStrToCents(price: string): number {
  const num = Number(price);
  if (!Number.isFinite(num)) throw new Error(`Invalid price: ${price}`);
  const cents = Math.round(num * 100);
  if (cents < 1 || cents > 99) {
    throw new Error(`Price out of 0.01..0.99 range: ${price}`);
  }
  return cents;
}

export function centsToPriceStr(cents: number): string {
  return (cents / 100).toFixed(2);
}

export function contractsStrToCenti(count: string): number {
  const num = Number(count);
  if (!Number.isFinite(num)) throw new Error(`Invalid contract count: ${count}`);
  const centi = Math.round(num * 100);
  if (centi < 1 || centi > 1_000_000) {
    throw new Error(`Contract count out of 0.01..10000 range: ${count}`);
  }
  return centi;
}

export function centiToContractsStr(centi: number): string {
  return (centi / 100).toFixed(2);
}

export function dollarsToStroops(amount: string | number): bigint {
  const num = typeof amount === "number" ? amount : Number(amount);
  if (!Number.isFinite(num) || num < 0) {
    throw new Error(`Invalid dollar amount: ${amount}`);
  }
  return BigInt(Math.round(num * 10_000_000));
}

export function stroopsToDollarsStr(stroops: bigint, decimals = 2): string {
  const sign = stroops < 0n ? "-" : "";
  const abs = stroops < 0n ? -stroops : stroops;
  const whole = abs / STROOPS_PER_DOLLAR;
  const frac = abs % STROOPS_PER_DOLLAR;
  const fullFrac = frac.toString().padStart(7, "0");
  if (decimals <= 0) return `${sign}${whole}`;
  return `${sign}${whole}.${fullFrac.slice(0, decimals)}`;
}

/**
 * Computes exact taker fee in stroops using updown's formula:
 * fee_dollars = contracts * effective_rate * p * (1 - p)
 */
export function calculateTakerFeeStroops(
  centiContracts: number,
  priceCents: number,
  takerRate = 0.095,
): bigint {
  const contracts = centiContracts / 100;
  const p = priceCents / 100;
  const feeDollars = contracts * takerRate * p * (1 - p);
  return BigInt(Math.floor(feeDollars * 10_000_000));
}

export function calculateMakerRebateStroops(
  takerFeeStroops: bigint,
  rebatePct: number,
): bigint {
  if (takerFeeStroops <= 0n || rebatePct <= 0) return 0n;
  return (takerFeeStroops * BigInt(rebatePct)) / 100n;
}

export interface BoostQuoteComputation {
  betContractsCenti: number;
  betCostStroops: bigint;
  takerFeeStroops: bigint;
  rideStakeStroops: bigint;
  maxPayoutStroops: bigint;
  multiplier: number;
  ratePerStepDollars: number;
}

export function computeBoostQuote(params: {
  totalStakeStroops: bigint;
  contractAskCents: number;
  stepDollars: number;
  spotPrice: number;
  secondsLeft: number;
  annualVol?: number;
  takerRate?: number;
}): BoostQuoteComputation {
  const {
    totalStakeStroops,
    contractAskCents,
    stepDollars,
    spotPrice,
    secondsLeft,
    annualVol = 0.65,
    takerRate = 0.095,
  } = params;

  const totalStakeDollars = Number(totalStakeStroops) / 10_000_000;
  // Regular contract part buys enough contracts so a right call pays the total stake back.
  const betContractsCenti = Math.round(totalStakeDollars * 100);
  const rawBetCostStroops = BigInt(betContractsCenti) * BigInt(contractAskCents) * STROOPS_PER_CENT_PER_CENTI;
  const takerFeeStroops = calculateTakerFeeStroops(betContractsCenti, contractAskCents, takerRate);
  const betCostStroops = rawBetCostStroops + takerFeeStroops;

  const rideStakeStroops = totalStakeStroops - betCostStroops;
  if (rideStakeStroops <= 0n) {
    throw new Error("Contract ask too high for Boost option leg");
  }

  const rideStakeDollars = Number(rideStakeStroops) / 10_000_000;
  const timeYears = Math.max(secondsLeft, 15) / (365 * 24 * 3600);
  const expectedMoveDollars = Math.max(spotPrice * annualVol * Math.sqrt(timeYears), stepDollars * 0.25);
  // Option-spread pricing heuristic: higher expected move -> lower leverage per step, capped at 100x total stake.
  const ratePerStepDollars = Math.max(
    0.05,
    Number(((rideStakeDollars / expectedMoveDollars) * stepDollars * 1.45).toFixed(2)),
  );
  const maxPayoutStroops = totalStakeStroops * 100n;
  const rideMaxStroops = maxPayoutStroops - totalStakeStroops;
  const multiplier = Number((Number(rideMaxStroops) / Number(rideStakeStroops)).toFixed(2));

  return {
    betContractsCenti,
    betCostStroops,
    takerFeeStroops,
    rideStakeStroops,
    maxPayoutStroops,
    multiplier,
    ratePerStepDollars,
  };
}

export function getEloTier(elo: number): { tier: string; division: string; label: string } {
  if (elo >= 2000) return { tier: "Prophet", division: "", label: "Prophet" };
  if (elo >= 1840) return { tier: "Diamond", division: "3", label: "Diamond 3" };
  if (elo >= 1670) return { tier: "Diamond", division: "2", label: "Diamond 2" };
  if (elo >= 1500) return { tier: "Diamond", division: "1", label: "Diamond 1" };
  if (elo >= 1350) return { tier: "Emerald", division: "3", label: "Emerald 3" };
  if (elo >= 1200) return { tier: "Emerald", division: "2", label: "Emerald 2" };
  if (elo >= 1050) return { tier: "Emerald", division: "1", label: "Emerald 1" };
  if (elo >= 925) return { tier: "Platinum", division: "3", label: "Platinum 3" };
  if (elo >= 800) return { tier: "Platinum", division: "2", label: "Platinum 2" };
  if (elo >= 675) return { tier: "Platinum", division: "1", label: "Platinum 1" };
  if (elo >= 575) return { tier: "Gold", division: "3", label: "Gold 3" };
  if (elo >= 475) return { tier: "Gold", division: "2", label: "Gold 2" };
  if (elo >= 375) return { tier: "Gold", division: "1", label: "Gold 1" };
  if (elo >= 300) return { tier: "Silver", division: "3", label: "Silver 3" };
  if (elo >= 225) return { tier: "Silver", division: "2", label: "Silver 2" };
  if (elo >= 150) return { tier: "Silver", division: "1", label: "Silver 1" };
  if (elo >= 100) return { tier: "Bronze", division: "3", label: "Bronze 3" };
  if (elo >= 50) return { tier: "Bronze", division: "2", label: "Bronze 2" };
  return { tier: "Bronze", division: "1", label: "Bronze 1" };
}

export function calculateEloDelta(params: {
  entryPriceCents: number;
  won: boolean;
  costDollars: number;
  settledCount: number;
}): number {
  const { entryPriceCents, won, costDollars, settledCount } = params;
  const p = Math.min(Math.max(entryPriceCents / 100, 0.01), 0.99);
  const kFactor = Math.max(12, 42 - Math.min(settledCount, 30));
  const sizeMult = Math.min(2.2, Math.max(0.4, Math.sqrt(costDollars / 10)));
  const outcomeScore = won ? 1 : 0;
  return Math.round(kFactor * sizeMult * (outcomeScore - p));
}
