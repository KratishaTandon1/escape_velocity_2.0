"use client";

import { useCallback, useRef, useState } from "react";
import Link from "next/link";
import { CheckCircle2, FileAudio, Link2 } from "lucide-react";
import type {
  ActionItemDTO,
  HighlightDTO,
  MeetingDTO,
  NotesDTO,
  TranscriptSegmentDTO,
} from "@/lib/types";
import { NotesPanel } from "./NotesPanel";
import { TranscriptView } from "./TranscriptView";

export function SharedNotesClient({
  bundle,
}: {
  bundle: {
    meeting: MeetingDTO;
    notes: NotesDTO | null;
    actionItems: ActionItemDTO[];
    highlights: HighlightDTO[];
    segments: TranscriptSegmentDTO[];
  };
}) {
  const [flashSegmentId, setFlashSegmentId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((curr) => (curr === msg ? null : curr)), 2800);
  }, []);

  const jumpToTimestamp = useCallback(
    (ms: number) => {
      let closest: TranscriptSegmentDTO | null = null;
      let bestDiff = Infinity;
      for (const seg of bundle.segments) {
        const diff = Math.abs(seg.startMs - ms);
        if (diff < bestDiff) {
          bestDiff = diff;
          closest = seg;
        }
      }
      if (closest) {
        setFlashSegmentId(closest.id);
        document.getElementById(`seg-${closest.id}`)?.scrollIntoView({
          behavior: "smooth",
          block: "center",
        });
        setTimeout(() => setFlashSegmentId((c) => (c === closest?.id ? null : c)), 2300);
      }
      if (audioRef.current) {
        audioRef.current.currentTime = Math.max(0, ms / 1000);
        void audioRef.current.play().catch(() => {});
      }
    },
    [bundle.segments]
  );

  const copyShareUrl = async () => {
    await navigator.clipboard?.writeText(window.location.href);
    showToast("Link copied to clipboard");
  };

  return (
    <div className="min-h-screen bg-[var(--bg-page)]">
      <header className="border-b border-slate-200 bg-white/90 backdrop-blur dark:border-slate-800 dark:bg-slate-950/90 print:hidden">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-4 sm:px-6">
          <Link href="/" className="flex items-center gap-2 font-semibold">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-indigo-600 text-white">
              <FileAudio className="h-4 w-4" />
            </span>
            <span className="text-sm text-slate-900 dark:text-white">CallNotes</span>
            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
              Read-only Notes
            </span>
          </Link>

          <button
            type="button"
            onClick={copyShareUrl}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Link2 className="h-3.5 w-3.5" />
            Copy link
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6">
        {bundle.meeting.audioUrl && (
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900 print:hidden">
            <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-500">
              Call Recording Playback
            </p>
            <audio
              ref={audioRef}
              controls
              src={bundle.meeting.audioUrl}
              className="h-10 w-full"
            />
          </div>
        )}

        <div className="grid gap-6 lg:grid-cols-12">
          <div className="lg:col-span-7">
            <NotesPanel
              meeting={bundle.meeting}
              notes={bundle.notes}
              actionItems={bundle.actionItems}
              highlights={bundle.highlights}
              segments={bundle.segments}
              readOnly={true}
              onJumpToTimestamp={jumpToTimestamp}
              onToast={showToast}
            />
          </div>

          <div className="lg:col-span-5">
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
              <h3 className="mb-3 text-sm font-semibold text-slate-900 dark:text-white">
                Transcript ({bundle.segments.length})
              </h3>
              <TranscriptView
                segments={bundle.segments}
                readOnly={true}
                flashSegmentId={flashSegmentId}
                highlightTimestamps={bundle.highlights.map((h) => h.timestampMs)}
                onTimestampClick={jumpToTimestamp}
              />
            </div>
          </div>
        </div>
      </main>

      {toast && (
        <div
          role="status"
          className="fixed bottom-5 left-1/2 z-50 flex -translate-x-1/2 items-center gap-2 rounded-full bg-slate-900 px-4 py-2 text-xs font-medium text-white shadow-xl"
        >
          <CheckCircle2 className="h-4 w-4 text-emerald-400" />
          {toast}
        </div>
      )}
    </div>
  );
}
