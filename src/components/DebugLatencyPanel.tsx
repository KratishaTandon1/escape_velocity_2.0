"use client";

import type { LatencyStats, WsConnectionStatus } from "@/lib/ws-client";

export function DebugLatencyPanel({
  visible,
  status,
  stats,
}: {
  visible: boolean;
  status: WsConnectionStatus;
  stats: LatencyStats;
}) {
  if (!visible) return null;

  return (
    <aside
      aria-label="Latency debug panel"
      className="fixed bottom-4 right-4 z-40 w-72 rounded-xl border border-slate-300 bg-slate-950/95 p-3.5 font-mono text-xs text-slate-100 shadow-2xl backdrop-blur"
    >
      <div className="mb-2 flex items-center justify-between border-b border-slate-800 pb-1.5">
        <span className="font-semibold text-indigo-400">WS &amp; STT Latency (?debug=1)</span>
        <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] uppercase">{status}</span>
      </div>
      <dl className="grid grid-cols-2 gap-y-1.5 text-[11px]">
        <dt className="text-slate-400">Last lag</dt>
        <dd className="text-right font-semibold">
          {stats.lastMs !== null ? `${stats.lastMs} ms` : "—"}
        </dd>
        <dt className="text-slate-400">p50 lag</dt>
        <dd
          className={`text-right font-semibold ${
            stats.p50Ms !== null && stats.p50Ms < 2000 ? "text-emerald-400" : "text-amber-400"
          }`}
        >
          {stats.p50Ms !== null ? `${stats.p50Ms} ms` : "—"}
        </dd>
        <dt className="text-slate-400">p95 lag</dt>
        <dd
          className={`text-right font-semibold ${
            stats.p95Ms !== null && stats.p95Ms < 2000 ? "text-emerald-400" : "text-amber-400"
          }`}
        >
          {stats.p95Ms !== null ? `${stats.p95Ms} ms` : "—"}
        </dd>
        <dt className="text-slate-400">Samples</dt>
        <dd className="text-right">{stats.sampleCount}</dd>
        <dt className="text-slate-400">Buffered frames</dt>
        <dd className="text-right">{stats.bufferedFrames} / 300</dd>
        <dt className="text-slate-400">Reconnects</dt>
        <dd className="text-right">{stats.reconnectCount}</dd>
      </dl>
    </aside>
  );
}
