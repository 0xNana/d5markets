export const CURVE_BUCKET_COUNT = 21;
export const CURVE_INTERIOR_BUCKETS = 19;
export const CURVE_LMSR_LIQUIDITY = 40;
export const CURVE_STAKE_MIN_DOLLARS = 1;
export const CURVE_STAKE_MAX_DOLLARS = 100;

export interface CurveBucket {
  index: number;
  low: number | null;
  high: number | null;
  mid: number;
  tail: "left" | "right" | null;
}

export interface CurveQuoteInput {
  seriesTicker: string;
  cadenceSecs: number;
  openPrice: number;
  mean: number;
  sigma: number;
  stakeDollars: number;
  poolQuantities?: number[];
  liquidityB?: number;
}

export interface CurveQuote {
  buckets: CurveBucket[];
  user_weights: number[];
  consensus_weights: number[];
  shares: number[];
  payouts: number[];
  stake: string;
  mean: string;
  sigma: string;
  confidence_band_pct: string;
  breakeven_low: string;
  breakeven_high: string;
  max_payout: string;
  multiplier: string;
  cost: string;
  liquidity_b: number;
}

const HALF_WIDTH_BY_SERIES: Record<string, number> = {
  "btc-5m": 0.008,
  "btc-15m": 0.014,
  "eth-5m": 0.01,
  "sol-5m": 0.016,
  "xlm-5m": 0.012,
};

export function curveHalfWidthFraction(seriesTicker: string, cadenceSecs: number): number {
  const known = HALF_WIDTH_BY_SERIES[seriesTicker];
  if (known) return known;
  return cadenceSecs >= 900 ? 0.014 : 0.01;
}

export function defaultCurveSigma(openPrice: number, seriesTicker: string, cadenceSecs: number): number {
  return Math.max(openPrice * curveHalfWidthFraction(seriesTicker, cadenceSecs) * 0.28, openPrice * 0.0004);
}

export function buildCurveBuckets(
  openPrice: number,
  seriesTicker: string,
  cadenceSecs: number,
): CurveBucket[] {
  const halfWidth = Math.max(openPrice * curveHalfWidthFraction(seriesTicker, cadenceSecs), 1e-8);
  const low = openPrice - halfWidth;
  const high = openPrice + halfWidth;
  const width = (high - low) / CURVE_INTERIOR_BUCKETS;
  const buckets: CurveBucket[] = [
    {
      index: 0,
      low: null,
      high: low,
      mid: low - width / 2,
      tail: "left",
    },
  ];
  for (let i = 0; i < CURVE_INTERIOR_BUCKETS; i++) {
    const bucketLow = low + i * width;
    const bucketHigh = bucketLow + width;
    buckets.push({
      index: i + 1,
      low: bucketLow,
      high: bucketHigh,
      mid: (bucketLow + bucketHigh) / 2,
      tail: null,
    });
  }
  buckets.push({
    index: CURVE_BUCKET_COUNT - 1,
    low: high,
    high: null,
    mid: high + width / 2,
    tail: "right",
  });
  return buckets;
}

export function bucketIndexForPrice(buckets: CurveBucket[], price: number): number {
  for (const bucket of buckets) {
    const aboveLow = bucket.low === null || price >= bucket.low;
    const belowHigh = bucket.high === null || price < bucket.high || (bucket.tail === "right" && price >= (bucket.low ?? price));
    if (bucket.tail === "left" && bucket.high !== null && price < bucket.high) return bucket.index;
    if (bucket.tail === "right" && bucket.low !== null && price >= bucket.low) return bucket.index;
    if (!bucket.tail && aboveLow && bucket.high !== null && price < bucket.high) return bucket.index;
  }
  return price < (buckets[1]?.low ?? price) ? 0 : buckets.length - 1;
}

function erf(x: number): number {
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * ax);
  const y =
    1 -
    ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) *
      t *
      Math.exp(-ax * ax);
  return sign * y;
}

function normalCdf(x: number, mean: number, sigma: number): number {
  if (sigma <= 0) return x >= mean ? 1 : 0;
  return 0.5 * (1 + erf((x - mean) / (sigma * Math.SQRT2)));
}

function normalize(weights: number[]): number[] {
  const sum = weights.reduce((acc, value) => acc + value, 0);
  if (sum <= 0) return weights.map(() => 1 / weights.length);
  return weights.map((value) => value / sum);
}

export function gaussianBucketWeights(buckets: CurveBucket[], mean: number, sigma: number): number[] {
  const safeSigma = Math.max(sigma, 1e-9);
  const raw = buckets.map((bucket) => {
    if (bucket.tail === "left" && bucket.high !== null) {
      return Math.max(normalCdf(bucket.high, mean, safeSigma), 1e-12);
    }
    if (bucket.tail === "right" && bucket.low !== null) {
      return Math.max(1 - normalCdf(bucket.low, mean, safeSigma), 1e-12);
    }
    const low = bucket.low ?? bucket.mid;
    const high = bucket.high ?? bucket.mid;
    return Math.max(normalCdf(high, mean, safeSigma) - normalCdf(low, mean, safeSigma), 1e-12);
  });
  return normalize(raw);
}

export function consensusGaussianWeights(
  buckets: CurveBucket[],
  openPrice: number,
  seriesTicker: string,
  cadenceSecs: number,
): number[] {
  const sigma = Math.max(openPrice * curveHalfWidthFraction(seriesTicker, cadenceSecs) * 0.42, openPrice * 0.0006);
  return gaussianBucketWeights(buckets, openPrice, sigma);
}

function logSumExp(values: number[]): number {
  const max = Math.max(...values);
  let sum = 0;
  for (const value of values) sum += Math.exp(value - max);
  return max + Math.log(sum);
}

export function lmsrCost(quantities: number[], liquidityB: number): number {
  const b = Math.max(liquidityB, 1e-6);
  return b * logSumExp(quantities.map((q) => q / b));
}

export function lmsrPrices(quantities: number[], liquidityB: number): number[] {
  const b = Math.max(liquidityB, 1e-6);
  const logs = quantities.map((q) => q / b);
  const lse = logSumExp(logs);
  return logs.map((value) => Math.exp(value - lse));
}

export function seedLmsrQuantities(weights: number[], liquidityB: number): number[] {
  const b = Math.max(liquidityB, 1e-6);
  return weights.map((weight) => b * Math.log(Math.max(weight, 1e-12)));
}

function tradeCost(quantities: number[], shares: number[], liquidityB: number): number {
  const next = quantities.map((q, i) => q + (shares[i] ?? 0));
  return lmsrCost(next, liquidityB) - lmsrCost(quantities, liquidityB);
}

export function solveShareScale(
  quantities: number[],
  unitShares: number[],
  stakeDollars: number,
  liquidityB: number,
): number {
  let lo = 0;
  let hi = Math.max(stakeDollars * 8, 8);
  while (tradeCost(quantities, unitShares.map((share) => share * hi), liquidityB) < stakeDollars && hi < 1e9) {
    hi *= 2;
  }
  for (let i = 0; i < 48; i++) {
    const mid = (lo + hi) / 2;
    const cost = tradeCost(quantities, unitShares.map((share) => share * mid), liquidityB);
    if (cost > stakeDollars) hi = mid;
    else lo = mid;
  }
  return (lo + hi) / 2;
}

function formatPrice(value: number, digits = 4): string {
  return value.toFixed(digits);
}

export function quoteCurveTrade(input: CurveQuoteInput): CurveQuote {
  const buckets = buildCurveBuckets(input.openPrice, input.seriesTicker, input.cadenceSecs);
  const liquidityB = input.liquidityB ?? CURVE_LMSR_LIQUIDITY;
  const consensus = consensusGaussianWeights(
    buckets,
    input.openPrice,
    input.seriesTicker,
    input.cadenceSecs,
  );
  const quantities = input.poolQuantities ?? seedLmsrQuantities(consensus, liquidityB);
  const userWeights = gaussianBucketWeights(buckets, input.mean, input.sigma);
  const scale = solveShareScale(quantities, userWeights, input.stakeDollars, liquidityB);
  const shares = userWeights.map((weight) => weight * scale);
  const cost = tradeCost(quantities, shares, liquidityB);
  const payouts = shares.map((share) => share);
  const peakIndex = buckets.reduce((best, bucket) => {
    const dist = Math.abs(bucket.mid - input.mean);
    return dist < best.dist ? { dist, index: bucket.index } : best;
  }, { dist: Number.POSITIVE_INFINITY, index: 0 }).index;
  const maxPayout = payouts[peakIndex] ?? Math.max(...payouts);
  const breakevenIdx = payouts
    .map((payout, index) => ({ payout, index }))
    .filter((row) => row.payout + 1e-9 >= input.stakeDollars)
    .map((row) => row.index);
  const first = breakevenIdx[0] ?? 0;
  const last = breakevenIdx[breakevenIdx.length - 1] ?? buckets.length - 1;
  const low = buckets[first]?.low ?? buckets[first]?.mid ?? input.mean;
  const high = buckets[last]?.high ?? buckets[last]?.mid ?? input.mean;
  const confidenceBandPct = input.mean > 0 ? (input.sigma / input.mean) * 100 : 0;
  const liveConsensus = lmsrPrices(quantities, liquidityB);

  return {
    buckets,
    user_weights: userWeights,
    consensus_weights: liveConsensus,
    shares,
    payouts,
    stake: input.stakeDollars.toFixed(2),
    mean: formatPrice(input.mean, 6),
    sigma: formatPrice(input.sigma, 6),
    confidence_band_pct: confidenceBandPct.toFixed(2),
    breakeven_low: formatPrice(low, 6),
    breakeven_high: formatPrice(high, 6),
    max_payout: maxPayout.toFixed(2),
    multiplier: (maxPayout / Math.max(input.stakeDollars, 1e-9)).toFixed(2),
    cost: cost.toFixed(4),
    liquidity_b: liquidityB,
  };
}

export function applyCurveTrade(quantities: number[], shares: number[]): number[] {
  return quantities.map((q, i) => q + (shares[i] ?? 0));
}

export function settleCurvePayout(shares: number[], winningBucket: number): number {
  return Math.max(0, shares[winningBucket] ?? 0);
}
