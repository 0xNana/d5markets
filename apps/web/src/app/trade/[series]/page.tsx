"use client";

import { Suspense } from "react";
import { useParams } from "next/navigation";
import { MarketTerminal } from "@/components/MarketTerminal";

export default function TradeSeriesPage() {
  const params = useParams<{ series: string }>();
  const seriesTicker = typeof params?.series === "string" ? params.series : "btc-5m";
  return (
    <Suspense fallback={null}>
      <MarketTerminal seriesTicker={seriesTicker} />
    </Suspense>
  );
}
