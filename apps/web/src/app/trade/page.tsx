import { Suspense } from "react";
import { MarketTerminal } from "@/components/MarketTerminal";

export default function TradePage() {
  return (
    <Suspense fallback={null}>
      <MarketTerminal seriesTicker="btc-5m" />
    </Suspense>
  );
}
