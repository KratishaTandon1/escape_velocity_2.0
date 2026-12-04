"use client";

import { useEffect, useState } from "react";
import { CheckCircle2, Loader2, RefreshCw, ShieldAlert, X, XCircle } from "lucide-react";
import { runPreflightChecks, type PreflightResult } from "@/lib/preflight";

export function PreflightModal({
  open,
  demoMode,
  onClose,
  onStartRecording,
}: {
  open: boolean;
  demoMode: boolean;
  onClose: () => void;
  onStartRecording: () => void;
}) {
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<PreflightResult | null>(null);

  const runChecks = async () => {
    setLoading(true);
    try {
      const res = await runPreflightChecks(demoMode);
      setResult(res);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open) {
      void runChecks();
    }
  }, [open, demoMode]);

  if (!open) return null;

  const Row = ({
    label,
    ok,
    warn,
    detail,
  }: {
    label: string;
    ok: boolean;
    warn?: boolean;
    detail: string;
  }) => (
    <div className="flex items-start justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-900/60">
      <div className="flex items-start gap-2.5">
        {ok ? (
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
        ) : warn ? (
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
        ) : (
          <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
        )}
        <div>
          <p className="text-sm font-medium text-slate-900 dark:text-slate-100">{label}</p>
          <p className="text-xs text-slate-500 dark:text-slate-400">{detail}</p>
        </div>
      </div>
    </div>
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="preflight-title"
    >
      <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between">
          <div>
            <h2 id="preflight-title" className="text-lg font-semibold text-slate-900 dark:text-white">
              Pre-flight Audio &amp; Connection Check
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Verifies browser support, audio permissions, WebSocket RTT, and speech provider.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close pre-flight check"
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-5 space-y-2.5">
          {loading || !result ? (
            <div className="flex items-center justify-center py-10 text-sm text-slate-500">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              Running pre-flight diagnostics...
            </div>
          ) : (
            <>
              <Row
                label="Desktop Browser Support"
                ok={result.browserOk}
                detail={result.browserDetail}
              />
              <Row
                label="Microphone Permission & Hardware"
                ok={result.micPermission === "granted" || (demoMode && result.micPermission !== "denied")}
                warn={result.micPermission === "prompt" || result.micPermission === "unknown"}
                detail={
                  demoMode
                    ? `Demo Mode bypasses mic requirement (${result.micDeviceCount} audio input device(s) detected)`
                    : `Permission: ${result.micPermission} · ${result.micDeviceCount} audio input device(s)`
                }
              />
              <Row
                label="Tab Audio Capture API"
                ok={result.tabShareSupported}
                detail={
                  result.tabShareSupported
                    ? "getDisplayMedia available (remember to tick 'Share tab audio')"
                    : "getDisplayMedia unavailable in this browser context"
                }
              />
              <Row
                label="WebSocket Proxy Latency"
                ok={result.wsLatencyMs !== null && result.wsLatencyMs < 500}
                warn={result.wsLatencyMs !== null && result.wsLatencyMs >= 500}
                detail={
                  result.wsLatencyMs !== null
                    ? `${result.wsLatencyMs} ms round-trip to /ws/transcribe`
                    : "Could not reach /ws/transcribe"
                }
              />
              <Row
                label={`STT Provider (${result.providerName})`}
                ok={result.providerOk}
                detail={result.providerDetail}
              />
            </>
          )}
        </div>

        <div className="mt-6 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={runChecks}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            Re-check
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl px-3.5 py-2 text-sm font-medium text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              Close
            </button>
            <button
              type="button"
              onClick={() => {
                onClose();
                onStartRecording();
              }}
              disabled={loading || !result?.providerOk}
              className="rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-indigo-700 disabled:opacity-50"
            >
              Start Recording
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
