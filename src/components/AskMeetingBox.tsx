"use client";

import { useState } from "react";
import { Loader2, MessageSquare, Send } from "lucide-react";
import { parseTimestampToMs, sanitizeText } from "@/lib/sanitize";

interface Citation {
  timestamp: string;
  excerpt: string;
  meetingId?: string;
  meetingTitle?: string;
}

interface QaTurn {
  question: string;
  answer: string;
  citations: Citation[];
  scope: "single" | "all";
}

export function AskMeetingBox({
  meetingId,
  onJumpToTimestamp,
}: {
  meetingId: string;
  onJumpToTimestamp?: (ms: number) => void;
}) {
  const [question, setQuestion] = useState("");
  const [scope, setScope] = useState<"single" | "all">("single");
  const [loading, setLoading] = useState(false);
  const [history, setHistory] = useState<QaTurn[]>([]);
  const [error, setError] = useState<string | null>(null);

  const ask = async (promptText?: string) => {
    const q = (promptText ?? question).trim();
    if (q.length < 2) return;
    setLoading(true);
    setError(null);

    try {
      const res = await fetch(`/api/meetings/${meetingId}/ask`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: q, scope }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not answer question");
      setHistory((prev) => [
        ...prev,
        {
          question: q,
          answer: data.answer,
          citations: data.citations || [],
          scope,
        },
      ]);
      if (!promptText) setQuestion("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to query meeting");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <MessageSquare className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
            Ask the Meeting
          </h3>
        </div>

        <div className="inline-flex rounded-lg border border-slate-200 p-0.5 text-xs dark:border-slate-700">
          <button
            type="button"
            onClick={() => setScope("single")}
            className={`rounded-md px-2.5 py-1 font-medium transition ${
              scope === "single"
                ? "bg-indigo-600 text-white"
                : "text-slate-600 hover:text-slate-900 dark:text-slate-300"
            }`}
          >
            This meeting
          </button>
          <button
            type="button"
            onClick={() => setScope("all")}
            className={`rounded-md px-2.5 py-1 font-medium transition ${
              scope === "all"
                ? "bg-indigo-600 text-white"
                : "text-slate-600 hover:text-slate-900 dark:text-slate-300"
            }`}
          >
            All meetings
          </button>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap gap-1.5">
        {[
          "What did we decide on pricing?",
          "Who owns the next action items?",
          "Any open questions or risks?",
        ].map((suggestion) => (
          <button
            key={suggestion}
            type="button"
            onClick={() => void ask(suggestion)}
            disabled={loading}
            className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
          >
            {suggestion}
          </button>
        ))}
      </div>

      {history.length > 0 && (
        <div className="mt-4 max-h-64 space-y-3 overflow-y-auto pr-1">
          {history.map((turn, idx) => (
            <div
              key={idx}
              className="rounded-xl border border-slate-100 bg-slate-50/70 p-3 text-sm dark:border-slate-800 dark:bg-slate-950/60"
            >
              <p className="text-xs font-semibold text-indigo-700 dark:text-indigo-300">
                Q: {sanitizeText(turn.question)}
              </p>
              <p className="mt-1 text-slate-800 dark:text-slate-200">
                {sanitizeText(turn.answer)}
              </p>
              {turn.citations.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {turn.citations.map((c, cIdx) => (
                    <button
                      key={cIdx}
                      type="button"
                      onClick={() => onJumpToTimestamp?.(parseTimestampToMs(c.timestamp))}
                      className="inline-flex items-center gap-1 rounded-md bg-indigo-50 px-2 py-0.5 font-mono text-[11px] font-medium text-indigo-700 hover:bg-indigo-100 dark:bg-indigo-950/60 dark:text-indigo-300"
                    >
                      [{sanitizeText(c.timestamp)}]
                      {c.meetingTitle ? ` ${sanitizeText(c.meetingTitle)}` : ""}
                    </button>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {error && (
        <p className="mt-2 text-xs text-rose-600 dark:text-rose-400">{error}</p>
      )}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void ask();
        }}
        className="mt-3 flex gap-2"
      >
        <input
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder={
            scope === "single"
              ? "Ask anything about this transcript..."
              : "Search across all past meetings..."
          }
          className="flex-1 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
        />
        <button
          type="submit"
          disabled={loading || question.trim().length < 2}
          className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
        >
          {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
          Ask
        </button>
      </form>
    </div>
  );
}
