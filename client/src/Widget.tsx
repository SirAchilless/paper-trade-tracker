import { useQuery } from "@tanstack/react-query";
import { api } from "./api";
import { widgetId, widgetSize } from "./spaceTarget";

const fmtPnl = (n: number) =>
  `${n >= 0 ? "+" : "−"}₹${Math.abs(n).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;

export function Widget() {
  const live = useQuery({
    queryKey: ["widget-live"],
    queryFn: () => api.refreshValuation({}),
    refetchInterval: 60_000,
  });
  // The widget stays scoped to the Bank Nifty pots (A–D); the NIFTY research
  // programme (Pots E–H) lives in the full app's own section.
  const positions = (live.data?.positions ?? []).filter((p) => ["a", "b", "c", "d"].includes(p.trade.pot));
  const firstSnap = positions.find((p) => p.snapshot)?.snapshot ?? null;
  const totalPnl = positions.reduce((sum, p) => sum + (p.snapshot?.netPnl ?? 0), 0);
  const positive = totalPnl >= 0;
  const small = widgetSize === "small" || widgetSize === "watch" || widgetSize === "watch_round";

  return (
    <div
      className={`flex h-screen w-screen flex-col justify-center bg-[var(--bg)] text-[var(--text)] ${small ? "p-3" : "p-4"}`}
      data-widget={widgetId ?? "default"}
      data-widget-size={widgetSize ?? "small"}
    >
      <p className="whitespace-nowrap text-[11px] font-bold tracking-wide text-[#b7791f]">
        {small ? "PAPER · BANK NIFTY" : `PAPER TRADES · BANK NIFTY${positions.length > 0 ? ` · ${positions.length} OPEN` : ""}`}
      </p>
      {live.isPending ? (
        <p className="mt-2 text-sm text-[var(--dim)]">Loading live P&L…</p>
      ) : positions.length > 0 && firstSnap ? (
        <>
          <p
            className={`mt-1 font-extrabold tabular-nums ${small ? "text-3xl" : "text-4xl"}`}
            style={{ color: positive ? "#0e7a3d" : "#c62f2f" }}
          >
            {fmtPnl(totalPnl)}
          </p>
          <p className="mt-0.5 whitespace-nowrap text-xs tabular-nums text-[var(--dim)]">
            {small ? "" : "Combined live P&L · "}Spot {firstSnap.spot.toLocaleString("en-IN", { maximumFractionDigits: 0 })}
          </p>
          <div className="mt-0.5 space-y-0.5">
            {positions.map((p) => (
              <p key={p.trade.id} className="whitespace-nowrap text-[11px] tabular-nums text-[var(--dim)]">
                {p.trade.sellExpiry ? "Diagonal" : p.trade.spreadKind === "backspread" ? "Backspread" : p.trade.optionType === "CE" ? "Call spread" : "Put spread"}:{" "}
                {p.snapshot ? (
                  <span className="font-semibold" style={{ color: p.snapshot.netPnl >= 0 ? "#0e7a3d" : "#c62f2f" }}>
                    {fmtPnl(p.snapshot.netPnl)}
                  </span>
                ) : (
                  "—"
                )}
                {!small && <> · Target {fmtPnl(p.trade.targetPnl)}</>}
              </p>
            ))}
          </div>
          <p className="mt-0.5 whitespace-nowrap text-[11px] text-[var(--dim)]">
            {small ? "Modelled · simulated only" : "Modelled premiums · simulated only"}
          </p>
        </>
      ) : (
        <>
          <p className="mt-1 text-lg font-bold">No open positions</p>
          <p className="mt-1 text-xs text-[var(--dim)]">
            Capital {live.data ? `₹${live.data.capitalCurrent.toLocaleString("en-IN")}` : "—"} · Last trades settled
          </p>
        </>
      )}
    </div>
  );
}
