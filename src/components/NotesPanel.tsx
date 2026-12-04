"use client";

import { useState } from "react";
import {
  Check,
  CheckSquare,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Globe,
  Link2,
  Loader2,
  Plus,
  Send,
  Share2,
  Sparkles,
  Square,
  Trash2,
  XCircle,
} from "lucide-react";
import { buildMeetingMarkdown } from "@/lib/markdown";
import { formatTimestamp, parseTimestampToMs, sanitizeText } from "@/lib/sanitize";
import {
  SUPPORTED_LANGUAGES,
  type ActionItemDTO,
  type HighlightDTO,
  type MeetingDTO,
  type NotesDTO,
  type TranscriptSegmentDTO,
  type WebhookLogDTO,
} from "@/lib/types";

export interface NotesPartialStream {
  stage?: string;
  title?: string;
  summary?: string[];
  topics?: string[];
  decisions?: NotesDTO["decisions"];
  actionItems?: ActionItemDTO[];
  openQuestions?: string[];
}

export function NotesPanel({
  meeting,
  notes,
  partialNotes,
  isGenerating,
  actionItems,
  highlights,
  segments,
  webhookLogs = [],
  readOnly = false,
  onJumpToTimestamp,
  onNotesUpdated,
  onActionItemUpdated,
  onShareChanged,
  onWebhookLogsAdded,
  onToast,
}: {
  meeting: MeetingDTO;
  notes: NotesDTO | null;
  partialNotes?: NotesPartialStream | null;
  isGenerating?: boolean;
  actionItems: ActionItemDTO[];
  highlights: HighlightDTO[];
  segments: TranscriptSegmentDTO[];
  webhookLogs?: WebhookLogDTO[];
  readOnly?: boolean;
  onJumpToTimestamp?: (ms: number) => void;
  onNotesUpdated?: (notes: NotesDTO) => void;
  onActionItemUpdated?: (item: ActionItemDTO) => void;
  onShareChanged?: (shareToken: string | null, shareRevoked: boolean) => void;
  onWebhookLogsAdded?: (logs: WebhookLogDTO[]) => void;
  onToast?: (message: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draftTitle, setDraftTitle] = useState("");
  const [draftSummary, setDraftSummary] = useState<string[]>([]);
  const [draftOpenQuestions, setDraftOpenQuestions] = useState<string[]>([]);
  const [savingEdits, setSavingEdits] = useState(false);

  const [shareBusy, setShareBusy] = useState(false);
  const [translateLang, setTranslateLang] = useState(notes?.language || meeting.language || "en");
  const [translating, setTranslating] = useState(false);
  const [sendingItemId, setSendingItemId] = useState<string | null>(null);
  const [sendingAll, setSendingAll] = useState(false);

  const activeTitle = notes?.title || partialNotes?.title || meeting.title;
  const activeSummary = notes?.summary || partialNotes?.summary || [];
  const activeDecisions = notes?.decisions || partialNotes?.decisions || [];
  const activeTopics = notes?.topics || partialNotes?.topics || [];
  const activeQuestions = notes?.openQuestions || partialNotes?.openQuestions || [];
  const activeItems = actionItems.length > 0 ? actionItems : partialNotes?.actionItems || [];

  const shareUrl =
    meeting.shareToken && !meeting.shareRevoked && typeof window !== "undefined"
      ? `${window.location.origin}/n/${meeting.shareToken}`
      : null;

  const startEditing = () => {
    setDraftTitle(activeTitle);
    setDraftSummary([...activeSummary]);
    setDraftOpenQuestions([...activeQuestions]);
    setEditing(true);
  };

  const saveEdits = async () => {
    setSavingEdits(true);
    try {
      const res = await fetch(`/api/meetings/${meeting.id}/notes`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: draftTitle,
          summary: draftSummary.filter((s) => s.trim().length > 0),
          openQuestions: draftOpenQuestions.filter((q) => q.trim().length > 0),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Save failed");
      onNotesUpdated?.(data.notes);
      setEditing(false);
      onToast?.("Notes saved");
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : "Failed to save edits");
    } finally {
      setSavingEdits(false);
    }
  };

  const toggleActionItem = async (item: ActionItemDTO) => {
    if (readOnly) return;
    const res = await fetch(`/api/action-items/${item.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ completed: !item.completed }),
    });
    if (res.ok) {
      const data = await res.json();
      onActionItemUpdated?.(data.actionItem);
    }
  };

  const updateActionItemOwnerOrDate = async (
    item: ActionItemDTO,
    patch: { owner?: string; dueDate?: string | null; task?: string }
  ) => {
    if (readOnly) return;
    const res = await fetch(`/api/action-items/${item.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    if (res.ok) {
      const data = await res.json();
      onActionItemUpdated?.(data.actionItem);
      onToast?.("Action item updated");
    }
  };

  const handleShare = async () => {
    setShareBusy(true);
    try {
      const res = await fetch(`/api/meetings/${meeting.id}/share`, { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to generate share link");
      onShareChanged?.(data.token, false);
      const url = `${window.location.origin}/n/${data.token}`;
      await navigator.clipboard?.writeText(url).catch(() => {});
      onToast?.("Share link created and copied to clipboard");
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : "Share failed");
    } finally {
      setShareBusy(false);
    }
  };

  const handleCopyLink = async () => {
    if (!shareUrl) return;
    await navigator.clipboard?.writeText(shareUrl);
    onToast?.("Share link copied to clipboard");
  };

  const handleRevokeShare = async () => {
    setShareBusy(true);
    try {
      await fetch(`/api/meetings/${meeting.id}/share`, { method: "DELETE" });
      onShareChanged?.(meeting.shareToken, true);
      onToast?.("Share link revoked");
    } finally {
      setShareBusy(false);
    }
  };

  const handleCopyMarkdown = async () => {
    const md = buildMeetingMarkdown({
      meeting,
      notes,
      actionItems: activeItems,
      highlights,
      segments,
      includeTranscript: true,
    });
    await navigator.clipboard?.writeText(md);
    onToast?.("Copied meeting notes as Markdown");
  };

  const handleDownloadMarkdown = () => {
    const md = buildMeetingMarkdown({
      meeting,
      notes,
      actionItems: activeItems,
      highlights,
      segments,
      includeTranscript: true,
    });
    const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${(activeTitle || "callnotes").toLowerCase().replace(/[^a-z0-9]+/g, "-")}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleTranslate = async () => {
    if (!notes) return;
    setTranslating(true);
    try {
      const res = await fetch(`/api/meetings/${meeting.id}/notes/translate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetLanguage: translateLang }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Translation failed");
      onNotesUpdated?.(data.notes);
      onToast?.(`Notes translated to ${translateLang.toUpperCase()}`);
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : "Translation failed");
    } finally {
      setTranslating(false);
    }
  };

  const sendWebhook = async (actionItemId?: string) => {
    if (actionItemId) setSendingItemId(actionItemId);
    else setSendingAll(true);
    try {
      const res = await fetch(`/api/meetings/${meeting.id}/webhooks/send`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(actionItemId ? { actionItemId } : {}),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Webhook delivery failed");
      onWebhookLogsAdded?.(data.logs);
      const okCount = (data.logs as WebhookLogDTO[]).filter((l) => l.success).length;
      onToast?.(
        okCount === data.logs.length
          ? `Sent ${okCount} item(s) to tracker webhook`
          : `Webhook completed with ${data.logs.length - okCount} failure(s)`
      );
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : "Webhook error");
    } finally {
      setSendingItemId(null);
      setSendingAll(false);
    }
  };

  if (isGenerating && activeSummary.length === 0) {
    return (
      <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-2 text-sm font-medium text-indigo-600 dark:text-indigo-400">
          <Loader2 className="h-4 w-4 animate-spin" />
          <span>Synthesizing summary, decisions &amp; action items...</span>
        </div>
        <div className="animate-pulse space-y-3">
          <div className="h-6 w-2/3 rounded bg-slate-200 dark:bg-slate-800" />
          <div className="h-4 w-full rounded bg-slate-100 dark:bg-slate-800/70" />
          <div className="h-4 w-5/6 rounded bg-slate-100 dark:bg-slate-800/70" />
          <div className="h-4 w-4/5 rounded bg-slate-100 dark:bg-slate-800/70" />
          <div className="mt-4 grid gap-2 sm:grid-cols-2">
            <div className="h-16 rounded-xl bg-slate-100 dark:bg-slate-800/70" />
            <div className="h-16 rounded-xl bg-slate-100 dark:bg-slate-800/70" />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6 dark:border-slate-800 dark:bg-slate-900">
      {/* Header & Actions */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-4 dark:border-slate-800">
        <div className="min-w-0 flex-1">
          {editing ? (
            <input
              value={draftTitle}
              onChange={(e) => setDraftTitle(e.target.value)}
              aria-label="Meeting title"
              className="w-full rounded-lg border border-indigo-400 bg-white px-3 py-1.5 text-xl font-bold text-slate-900 focus:outline-none dark:bg-slate-950 dark:text-white"
            />
          ) : (
            <h2 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
              {sanitizeText(activeTitle)}
            </h2>
          )}
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {new Date(meeting.startedAt).toLocaleString()} · Duration{" "}
            {formatTimestamp(meeting.durationMs)} · Host: {sanitizeText(meeting.hostName)}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 print:hidden">
          {!readOnly && notes && !editing && (
            <button
              type="button"
              onClick={startEditing}
              className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              Edit notes
            </button>
          )}
          {!readOnly && editing && (
            <>
              <button
                type="button"
                onClick={saveEdits}
                disabled={savingEdits}
                className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
              >
                <Check className="h-3.5 w-3.5" />
                Save edits
              </button>
              <button
                type="button"
                onClick={() => setEditing(false)}
                className="rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                Cancel
              </button>
            </>
          )}

          <button
            type="button"
            onClick={handleCopyMarkdown}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Copy className="h-3.5 w-3.5" />
            Copy Markdown
          </button>
          <button
            type="button"
            onClick={handleDownloadMarkdown}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Download className="h-3.5 w-3.5" />
            .md
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <FileText className="h-3.5 w-3.5" />
            PDF
          </button>

          {!readOnly && !shareUrl && (
            <button
              type="button"
              onClick={handleShare}
              disabled={shareBusy}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-indigo-700 disabled:opacity-50"
            >
              <Share2 className="h-3.5 w-3.5" />
              Share
            </button>
          )}
        </div>
      </div>

      {/* Share link bar */}
      {!readOnly && shareUrl && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-indigo-200 bg-indigo-50/70 px-3.5 py-2.5 text-xs dark:border-indigo-900/60 dark:bg-indigo-950/30 print:hidden">
          <div className="flex min-w-0 items-center gap-2">
            <Link2 className="h-4 w-4 shrink-0 text-indigo-600 dark:text-indigo-400" />
            <a
              href={shareUrl}
              target="_blank"
              rel="noreferrer"
              className="truncate font-mono text-indigo-700 underline dark:text-indigo-300"
            >
              {shareUrl}
            </a>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleCopyLink}
              className="inline-flex items-center gap-1 rounded-lg bg-white px-2.5 py-1 font-medium text-slate-700 shadow-sm hover:bg-slate-50 dark:bg-slate-900 dark:text-slate-200"
            >
              <Copy className="h-3 w-3" />
              Copy link
            </button>
            <a
              href={shareUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 rounded-lg bg-white px-2.5 py-1 font-medium text-slate-700 shadow-sm hover:bg-slate-50 dark:bg-slate-900 dark:text-slate-200"
            >
              <ExternalLink className="h-3 w-3" />
              Open
            </a>
            <button
              type="button"
              onClick={handleRevokeShare}
              disabled={shareBusy}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 font-medium text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/40"
            >
              <XCircle className="h-3 w-3" />
              Revoke link
            </button>
          </div>
        </div>
      )}

      {/* Topics & Translate row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5">
          {activeTopics.map((topic, idx) => (
            <span
              key={`${topic}-${idx}`}
              className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-300"
            >
              {sanitizeText(topic)}
            </span>
          ))}
        </div>

        {!readOnly && notes && (
          <div className="flex items-center gap-1.5 print:hidden">
            <Globe className="h-3.5 w-3.5 text-slate-400" />
            <select
              value={translateLang}
              onChange={(e) => setTranslateLang(e.target.value)}
              aria-label="Translate notes language"
              className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
            >
              {SUPPORTED_LANGUAGES.filter((l) => l.code !== "auto").map((l) => (
                <option key={l.code} value={l.code}>
                  {l.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={handleTranslate}
              disabled={translating}
              className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              {translating ? "Translating..." : "Translate"}
            </button>
          </div>
        )}
      </div>

      {/* Summary */}
      <section>
        <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
          Summary
        </h3>
        {editing ? (
          <div className="mt-2 space-y-2">
            {draftSummary.map((line, i) => (
              <div key={i} className="flex items-center gap-2">
                <input
                  value={line}
                  onChange={(e) => {
                    const next = [...draftSummary];
                    next[i] = e.target.value;
                    setDraftSummary(next);
                  }}
                  className="flex-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-950"
                />
                <button
                  type="button"
                  onClick={() => setDraftSummary(draftSummary.filter((_, idx) => idx !== i))}
                  aria-label="Remove bullet"
                  className="rounded p-1 text-slate-400 hover:text-rose-500"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
            <button
              type="button"
              onClick={() => setDraftSummary([...draftSummary, ""])}
              className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 dark:text-indigo-400"
            >
              <Plus className="h-3.5 w-3.5" />
              Add summary bullet
            </button>
          </div>
        ) : (
          <ul className="mt-2 list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-slate-700 dark:text-slate-300">
            {activeSummary.map((bullet, idx) => (
              <li key={idx}>{sanitizeText(bullet)}</li>
            ))}
          </ul>
        )}
      </section>

      {/* Decisions */}
      {activeDecisions.length > 0 && (
        <section>
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Decisions
          </h3>
          <ul className="mt-2 space-y-2">
            {activeDecisions.map((d, idx) => (
              <li
                key={idx}
                className="flex items-start gap-2.5 rounded-xl border border-emerald-200/70 bg-emerald-50/50 p-3 text-sm dark:border-emerald-900/50 dark:bg-emerald-950/20"
              >
                <button
                  type="button"
                  onClick={() => onJumpToTimestamp?.(parseTimestampToMs(d.timestamp))}
                  className="mt-0.5 shrink-0 rounded bg-emerald-100 px-1.5 py-0.5 font-mono text-[11px] font-medium text-emerald-800 hover:bg-emerald-200 dark:bg-emerald-900/60 dark:text-emerald-300"
                >
                  {sanitizeText(d.timestamp)}
                </button>
                <span className="text-slate-800 dark:text-slate-200">{sanitizeText(d.text)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Action Items */}
      <section>
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Action Items ({activeItems.length})
          </h3>
          {!readOnly && activeItems.length > 0 && (
            <button
              type="button"
              onClick={() => sendWebhook()}
              disabled={sendingAll}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 print:hidden"
            >
              <Send className="h-3 w-3" />
              {sendingAll ? "Sending..." : "Send all to tracker"}
            </button>
          )}
        </div>

        {activeItems.length === 0 ? (
          <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
            No explicit action items detected.
          </p>
        ) : (
          <div className="mt-2 space-y-2">
            {activeItems.map((item) => {
              const itemLogs = webhookLogs.filter((l) => l.actionItemId === item.id);
              const latestLog = itemLogs[0];
              return (
                <div
                  key={item.id}
                  className="flex flex-wrap items-start justify-between gap-2 rounded-xl border border-slate-200 p-3 dark:border-slate-800"
                >
                  <div className="flex min-w-0 flex-1 items-start gap-2.5">
                    <button
                      type="button"
                      disabled={readOnly}
                      onClick={() => toggleActionItem(item)}
                      aria-label={`Mark "${item.task}" complete`}
                      className="mt-0.5 text-indigo-600 disabled:opacity-60 dark:text-indigo-400"
                    >
                      {item.completed ? (
                        <CheckSquare className="h-4 w-4" />
                      ) : (
                        <Square className="h-4 w-4" />
                      )}
                    </button>
                    <div className="min-w-0 flex-1">
                      <p
                        className={`text-sm font-medium ${
                          item.completed
                            ? "text-slate-400 line-through"
                            : "text-slate-900 dark:text-slate-100"
                        }`}
                      >
                        {sanitizeText(item.task)}
                      </p>
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                        {editing && !readOnly ? (
                          <input
                            defaultValue={item.owner}
                            onBlur={(e) =>
                              updateActionItemOwnerOrDate(item, { owner: e.target.value })
                            }
                            aria-label="Action item owner"
                            className="w-28 rounded border border-slate-300 px-1.5 py-0.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                          />
                        ) : (
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                            {sanitizeText(item.owner)}
                          </span>
                        )}
                        {item.dueDate && (
                          <span className="rounded bg-amber-50 px-1.5 py-0.5 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300">
                            Due {sanitizeText(item.dueDate)}
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => onJumpToTimestamp?.(item.timestampMs)}
                          className="font-mono text-[11px] text-indigo-600 hover:underline dark:text-indigo-400"
                        >
                          [{item.timestampLabel}]
                        </button>
                        {latestLog && (
                          <span
                            className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${
                              latestLog.success
                                ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300"
                                : "bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300"
                            }`}
                          >
                            {latestLog.success
                              ? `Sent (${latestLog.format})`
                              : `Failed (${latestLog.statusCode ?? "err"})`}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {!readOnly && (
                    <button
                      type="button"
                      onClick={() => sendWebhook(item.id)}
                      disabled={sendingItemId === item.id}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 print:hidden"
                    >
                      <Send className="h-3 w-3" />
                      {sendingItemId === item.id ? "..." : "Send to tracker"}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Open Questions */}
      {(activeQuestions.length > 0 || editing) && (
        <section>
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Open Questions
          </h3>
          {editing ? (
            <div className="mt-2 space-y-2">
              {draftOpenQuestions.map((q, i) => (
                <input
                  key={i}
                  value={q}
                  onChange={(e) => {
                    const next = [...draftOpenQuestions];
                    next[i] = e.target.value;
                    setDraftOpenQuestions(next);
                  }}
                  className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-950"
                />
              ))}
            </div>
          ) : (
            <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-slate-700 dark:text-slate-300">
              {activeQuestions.map((q, idx) => (
                <li key={idx}>{sanitizeText(q)}</li>
              ))}
            </ul>
          )}
        </section>
      )}

      {/* Highlights */}
      {highlights.length > 0 && (
        <section>
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Highlights ({highlights.length})
          </h3>
          <div className="mt-2 space-y-2">
            {highlights.map((hl) => (
              <button
                key={hl.id}
                type="button"
                onClick={() => onJumpToTimestamp?.(hl.timestampMs)}
                className="flex w-full items-start gap-2.5 rounded-xl border border-amber-200/80 bg-amber-50/40 p-3 text-left transition hover:bg-amber-50 dark:border-amber-900/50 dark:bg-amber-950/20 dark:hover:bg-amber-950/40"
              >
                <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="rounded bg-amber-100 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-amber-800 dark:bg-amber-900/60 dark:text-amber-200">
                      {formatTimestamp(hl.timestampMs)}
                    </span>
                    {hl.note && (
                      <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        {sanitizeText(hl.note)}
                      </span>
                    )}
                  </div>
                  {hl.excerpt && (
                    <p className="mt-1 truncate text-xs text-slate-600 dark:text-slate-400">
                      &ldquo;{sanitizeText(hl.excerpt)}&rdquo;
                    </p>
                  )}
                </div>
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
