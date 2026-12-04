"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Calendar, Clock, FileText, Link2, Search, Sparkles } from "lucide-react";
import { Navbar } from "@/components/Navbar";
import { formatTimestamp, sanitizeText } from "@/lib/sanitize";
import type { MeetingDTO } from "@/lib/types";

type MeetingListItem = MeetingDTO & {
  segmentCount: number;
  actionItemCount: number;
  highlightCount: number;
  summaryPreview: string;
};

export default function MeetingsPage() {
  const [query, setQuery] = useState("");
  const [meetings, setMeetings] = useState<MeetingListItem[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setLoading(true);
      const url = query.trim()
        ? `/api/meetings?q=${encodeURIComponent(query.trim())}`
        : "/api/meetings";
      fetch(url, { signal: controller.signal })
        .then((r) => r.json())
        .then((data) => {
          setMeetings(data.meetings || []);
        })
        .catch(() => {})
        .finally(() => setLoading(false));
    }, 180);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query]);

  return (
    <div className="min-h-screen bg-[var(--bg-page)]">
      <Navbar />
      <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
              Past Meetings
            </h1>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              Search transcripts, revisit highlights, ask questions, or share notes.
            </p>
          </div>
          <Link
            href="/"
            className="rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-indigo-700"
          >
            + New Recording
          </Link>
        </div>

        <div className="relative mt-6">
          <Search className="pointer-events-none absolute left-3.5 top-3 h-4 w-4 text-slate-400" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search by meeting title, summary, or spoken words..."
            aria-label="Search meetings"
            className="w-full rounded-2xl border border-slate-200 bg-white py-2.5 pl-10 pr-4 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none dark:border-slate-800 dark:bg-slate-900 dark:text-white"
          />
        </div>

        <div className="mt-6 space-y-3">
          {loading ? (
            <div className="space-y-3">
              {[1, 2, 3].map((n) => (
                <div
                  key={n}
                  className="h-24 animate-pulse rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900"
                />
              ))}
            </div>
          ) : meetings.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-12 text-center dark:border-slate-700 dark:bg-slate-900">
              <FileText className="mx-auto h-8 w-8 text-slate-400" />
              <p className="mt-3 text-sm font-medium text-slate-800 dark:text-slate-200">
                {query ? "No meetings match your search" : "No meetings recorded yet"}
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Start a live call or try Demo Mode from the Record tab.
              </p>
            </div>
          ) : (
            meetings.map((m) => (
              <Link
                key={m.id}
                href={`/meetings/${m.id}`}
                className="block rounded-2xl border border-slate-200 bg-white p-4 transition hover:border-indigo-300 hover:shadow-md dark:border-slate-800 dark:bg-slate-900 dark:hover:border-indigo-700"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                      {sanitizeText(m.title)}
                    </h2>
                    {m.summaryPreview && (
                      <p className="mt-1 line-clamp-2 text-xs text-slate-600 dark:text-slate-400">
                        {sanitizeText(m.summaryPreview)}
                      </p>
                    )}
                  </div>
                  <div className="flex items-center gap-2 text-xs">
                    {m.shareToken && !m.shareRevoked && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2 py-0.5 font-medium text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300">
                        <Link2 className="h-3 w-3" />
                        Shared
                      </span>
                    )}
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 font-medium capitalize text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                      {m.status}
                    </span>
                  </div>
                </div>

                <div className="mt-3 flex flex-wrap items-center gap-4 text-xs text-slate-500 dark:text-slate-400">
                  <span className="inline-flex items-center gap-1">
                    <Calendar className="h-3.5 w-3.5" />
                    {new Date(m.startedAt).toLocaleDateString()}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Clock className="h-3.5 w-3.5" />
                    {formatTimestamp(m.durationMs)}
                  </span>
                  <span>{m.segmentCount} transcript lines</span>
                  <span>{m.actionItemCount} action items</span>
                  {m.highlightCount > 0 && (
                    <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400">
                      <Sparkles className="h-3.5 w-3.5" />
                      {m.highlightCount} highlights
                    </span>
                  )}
                </div>
              </Link>
            ))
          )}
        </div>
      </main>
    </div>
  );
}
