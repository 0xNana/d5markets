export function curvePoolsForPersist<T extends { marketTicker: string }>(
  pools: T[],
  windowTickers: ReadonlySet<string>,
): T[] {
  return pools.filter((pool) => windowTickers.has(pool.marketTicker));
}