"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowDown, Check, Pencil, Sparkles } from "lucide-react";
import { formatTimestamp, sanitizeText } from "@/lib/sanitize";
import type { TranscriptSegmentDTO } from "@/lib/types";

const SPEAKER_COLORS = [
  "bg-indigo-100 text-indigo-800 border-indigo-200 dark:bg-indigo-950/70 dark:text-indigo-300 dark:border-indigo-800",
  "bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-950/70 dark:text-emerald-300 dark:border-emerald-800",
  "bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-950/70 dark:text-amber-300 dark:border-amber-800",
  "bg-sky-100 text-sky-800 border-sky-200 dark:bg-sky-950/70 dark:text-sky-300 dark:border-sky-800",
  "bg-rose-100 text-rose-800 border-rose-200 dark:bg-rose-950/70 dark:text-rose-300 dark:border-rose-800",
];

function getSpeakerBadgeClass(speakerId: string): string {
  let hash = 0;
  for (let i = 0; i < speakerId.length; i++) {
    hash = (hash * 31 + speakerId.charCodeAt(i)) >>> 0;
  }
  return SPEAKER_COLORS[hash % SPEAKER_COLORS.length];
}

export interface InterimTranscriptItem {
  speakerId: string;
  speakerLabel: string;
  channel: number;
  text: string;
  startMs: number;
}

export function TranscriptView({
  segments,
  interim,
  isRecording,
  readOnly = false,
  flashSegmentId,
  highlightTimestamps = [],
  onRenameSpeaker,
  onTimestampClick,
}: {
  segments: TranscriptSegmentDTO[];
  interim?: InterimTranscriptItem | null;
  isRecording?: boolean;
  readOnly?: boolean;
  flashSegmentId?: string | null;
  highlightTimestamps?: number[];
  onRenameSpeaker?: (speakerId: string, newName: string) => Promise<void>;
  onTimestampClick?: (ms: number) => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [autoScroll, setAutoScroll] = useState(true);
  const [editingSpeakerId, setEditingSpeakerId] = useState<string | null>(null);
  const [editingDraft, setEditingDraft] = useState("");
  const [savingSpeaker, setSavingSpeaker] = useState(false);

  const handleScroll = () => {
    const el = containerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    setAutoScroll(distanceFromBottom < 64);
  };

  useEffect(() => {
    if (autoScroll && containerRef.current) {
      containerRef.current.scrollTop = containerRef.current.scrollHeight;
    }
  }, [segments.length, interim?.text, autoScroll]);

  const jumpToLive = () => {
    const el = containerRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    setAutoScroll(true);
  };

  const startEditSpeaker = (speakerId: string, currentLabel: string) => {
    if (readOnly || !onRenameSpeaker) return;
    setEditingSpeakerId(speakerId);
    setEditingDraft(currentLabel);
  };

  const commitSpeakerRename = async () => {
    if (!editingSpeakerId || !onRenameSpeaker) {
      setEditingSpeakerId(null);
      return;
    }
    const clean = editingDraft.trim();
    if (!clean) {
      setEditingSpeakerId(null);
      return;
    }
    setSavingSpeaker(true);
    try {
      await onRenameSpeaker(editingSpeakerId, clean);
    } finally {
      setSavingSpeaker(false);
      setEditingSpeakerId(null);
    }
  };

  return (
    <div className="relative flex flex-col">
      <div
        ref={containerRef}
        onScroll={handleScroll}
        aria-live="polite"
        aria-label="Meeting transcript"
        className="max-h-[460px] min-h-[260px] space-y-3 overflow-y-auto pr-2"
      >
        {segments.length === 0 && !interim && (
          <div className="flex flex-col items-center justify-center py-16 text-center text-sm text-slate-500 dark:text-slate-400">
            <p className="font-medium">
              {isRecording ? "Listening for speech..." : "No transcript segments recorded."}
            </p>
            <p className="mt-1 text-xs">
              {isRecording
                ? "Speak clearly or play audio in your shared tab. Words stream here under 2 seconds."
                : "Transcript lines will appear here with timestamps and speaker labels."}
            </p>
          </div>
        )}

        {segments.map((seg) => {
          const isFlashed = flashSegmentId === seg.id;
          const isHighlighted = highlightTimestamps.some(
            (ts) => Math.abs(ts - seg.startMs) <= 4500
          );

          return (
            <div
              key={seg.id}
              id={`seg-${seg.id}`}
              data-start-ms={seg.startMs}
              className={`group rounded-xl border border-transparent p-2.5 transition ${
                isFlashed
                  ? "animate-flash-highlight border-amber-300 dark:border-amber-700"
                  : isHighlighted
                  ? "border-amber-200/80 bg-amber-50/40 dark:border-amber-900/50 dark:bg-amber-950/20"
                  : "hover:bg-slate-50 dark:hover:bg-slate-800/50"
              }`}
            >
              <div className="mb-1 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => onTimestampClick?.(seg.startMs)}
                  title={onTimestampClick ? "Jump audio to timestamp" : undefined}
                  className={`rounded-md px-1.5 py-0.5 font-mono text-[11px] font-medium ${
                    onTimestampClick
                      ? "bg-slate-100 text-slate-700 hover:bg-indigo-100 hover:text-indigo-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-indigo-950 dark:hover:text-indigo-300"
                      : "bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400"
                  }`}
                >
                  {formatTimestamp(seg.startMs)}
                </button>

                {editingSpeakerId === seg.speakerId ? (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void commitSpeakerRename();
                    }}
                    className="inline-flex items-center gap-1"
                  >
                    <input
                      autoFocus
                      value={editingDraft}
                      onChange={(e) => setEditingDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Escape") setEditingSpeakerId(null);
                      }}
                      disabled={savingSpeaker}
                      aria-label="Rename speaker"
                      className="w-32 rounded-md border border-indigo-400 bg-white px-2 py-0.5 text-xs font-medium text-slate-900 focus:outline-none dark:bg-slate-900 dark:text-white"
                    />
                    <button
                      type="submit"
                      disabled={savingSpeaker}
                      aria-label="Save speaker name"
                      className="rounded bg-indigo-600 p-1 text-white hover:bg-indigo-700"
                    >
                      <Check className="h-3 w-3" />
                    </button>
                  </form>
                ) : (
                  <button
                    type="button"
                    disabled={readOnly || !onRenameSpeaker}
                    onClick={() => startEditSpeaker(seg.speakerId, seg.speakerLabel)}
                    title={readOnly ? undefined : "Click to rename speaker across transcript & notes"}
                    className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium ${getSpeakerBadgeClass(
                      seg.speakerId
                    )} ${readOnly || !onRenameSpeaker ? "cursor-default" : "hover:opacity-85"}`}
                  >
                    <span>{sanitizeText(seg.speakerLabel)}</span>
                    {!readOnly && onRenameSpeaker && (
                      <Pencil className="h-2.5 w-2.5 opacity-60 transition group-hover:opacity-100" />
                    )}
                  </button>
                )}

                {isHighlighted && (
                  <span className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-600 dark:text-amber-400">
                    <Sparkles className="h-3 w-3" />
                    Highlighted
                  </span>
                )}
              </div>

              <p className="text-sm leading-relaxed text-slate-800 dark:text-slate-200">
                {sanitizeText(seg.text)}
              </p>
            </div>
          );
        })}

        {interim && interim.text && (
          <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/50 p-2.5 dark:border-slate-800 dark:bg-slate-900/40">
            <div className="mb-1 flex items-center gap-2">
              <span className="rounded-md bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                {formatTimestamp(interim.startMs)}
              </span>
              <span
                className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium opacity-80 ${getSpeakerBadgeClass(
                  interim.speakerId
                )}`}
              >
                {sanitizeText(interim.speakerLabel)}
              </span>
              <span className="text-[11px] text-slate-400">live</span>
            </div>
            <p className="text-sm italic leading-relaxed text-slate-400 dark:text-slate-500">
              {sanitizeText(interim.text)}
            </p>
          </div>
        )}
      </div>

      {!autoScroll && isRecording && (
        <button
          type="button"
          onClick={jumpToLive}
          className="absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-1.5 rounded-full bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-lg transition hover:bg-indigo-700"
        >
          <ArrowDown className="h-3.5 w-3.5" />
          Jump to live
        </button>
      )}
    </div>
  );
}
