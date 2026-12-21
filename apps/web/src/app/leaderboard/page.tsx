"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Award, Trophy } from "lucide-react";
import { d5Api } from "@/lib/api";

export default function LeaderboardPage() {
  const [mode, setMode] = useState<"elo" | "pnl" | "tournament">("elo");

  const { data: boardData } = useQuery({
    queryKey: ["leaderboard", mode],
    queryFn: () => d5Api.getLeaderboard(mode),
    refetchInterval: 10_000,
  });

  const { data: tournData } = useQuery({
    queryKey: ["tournament"],
    queryFn: () => d5Api.getTournament(),
    refetchInterval: 15_000,
  });

  const rows = boardData?.leaderboard ?? [];
  const tourn = tournData?.tournament;

  return (
    <div className="max-w-5xl mx-auto px-4 py-6 space-y-6">
      {tourn && (
        <div className="rounded-2xl bg-gradient-to-r from-[#5b9dff]/20 via-[#c678dd]/15 to-[#00bf63]/15 border border-[#5b9dff]/30 p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Trophy className="h-5 w-5 text-[var(--ph-warn)]" />
              <h2 className="text-lg font-bold">{tourn.title}</h2>
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-[var(--ph-up)]/20 text-[var(--ph-profit)]">
                LIVE
              </span>
            </div>
            <p className="text-xs text-[var(--ph-muted)]">
              Ranked by demo-cash ROI on settled windows from{" "}
              {new Date(tourn.starts_ts_ms).toLocaleString()} to{" "}
              {new Date(tourn.ends_ts_ms).toLocaleString()}. Min $
              {tourn.min_volume_dollars} settled demo volume to qualify. No cash prize pool.
            </p>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight flex items-center gap-2">
            <Award className="h-5 w-5 text-[var(--ph-accent)]" />
            Trader Leaderboards
          </h1>
          <p className="text-xs text-[var(--ph-dim)]">
            Rankings include only traders with real volume or settled results. Record counts binary and Boost outcomes; P&amp;L is net realized demo cash.
          </p>
        </div>

        <div className="flex items-center rounded-xl bg-[var(--ph-surface)] border border-[var(--ph-border)] p-1 text-xs">
          {(
            [
              ["elo", "All-Time ELO"],
              ["pnl", "Realized P&L"],
              ["tournament", "7-day ROI"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setMode(id)}
              className={`px-3 py-1.5 rounded-lg font-medium transition ${
                mode === id
                  ? "bg-[var(--ph-active)] text-[var(--ph-text)]"
                  : "text-[var(--ph-dim)]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="rounded-2xl bg-[var(--ph-surface)] border border-[var(--ph-border-panel)] overflow-hidden">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-[var(--ph-border)] text-[var(--ph-dim)] bg-[var(--ph-raised)]">
            <tr>
              <th className="py-3 px-4">#</th>
              <th className="py-3 px-4">Trader</th>
              <th className="py-3 px-4">Tier</th>
              <th className="py-3 px-4 text-right">Record</th>
              <th className="py-3 px-4 text-right">P&amp;L</th>
              <th className="py-3 px-4 text-right">
                {mode === "tournament" ? "ROI" : "ELO"}
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-8 px-4 text-center text-[var(--ph-dim)]">
                  {mode === "tournament"
                    ? "No traders have $50+ settled demo volume in the last 7 days yet."
                    : "No ranked traders yet."}
                </td>
              </tr>
            ) : (
              rows.map((r) => (
                <tr
                  key={r.user_id}
                  className="border-b border-[var(--ph-border)] last:border-0 hover:bg-[var(--ph-hover)]"
                >
                  <td className="py-3 px-4 font-bold tabular-nums">{r.rank}</td>
                  <td className="py-3 px-4 font-semibold">{r.username}</td>
                  <td className="py-3 px-4">
                    <span className="px-2 py-0.5 rounded bg-[var(--ph-raised)] border border-[var(--ph-border)] text-[11px]">
                      {r.elo_tier}
                    </span>
                  </td>
                  <td className="py-3 px-4 text-right tabular-nums text-[var(--ph-muted)]">
                    {r.wins}–{r.losses}
                  </td>
                  <td
                    className={`py-3 px-4 text-right font-semibold tabular-nums ${
                      Number(r.pnl) >= 0 ? "text-[var(--ph-profit)]" : "text-[var(--ph-down)]"
                    }`}
                  >
                    {Number(r.pnl) >= 0 ? `+$${r.pnl}` : `-$${Math.abs(Number(r.pnl)).toFixed(2)}`}
                  </td>
                  <td className="py-3 px-4 text-right font-bold tabular-nums">
                    {mode === "tournament" ? `${r.roi_pct ?? "0.0"}%` : r.elo}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
