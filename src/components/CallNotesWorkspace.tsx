"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Headphones,
  Mic,
  MonitorSpeaker,
  Radio,
  ShieldCheck,
  Sparkles,
  Square,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
} from "lucide-react";
import {
  startAudioCapture,
  TabAudioMissingError,
  type AudioCaptureHandle,
} from "@/lib/audio-capture";
import { detectBrowserSupport, type BrowserSupportResult } from "@/lib/browser-support";
import { formatTimestamp, sanitizeText } from "@/lib/sanitize";
import {
  SUPPORTED_LANGUAGES,
  type ActionItemDTO,
  type HighlightDTO,
  type MeetingDTO,
  type NotesDTO,
  type SourceMode,
  type TranscriptSegmentDTO,
  type WebhookLogDTO,
  type WsTranscriptMessage,
} from "@/lib/types";
import {
  TranscribeWsClient,
  type LatencyStats,
  type WsConnectionStatus,
} from "@/lib/ws-client";
import { AskMeetingBox } from "./AskMeetingBox";
import { DebugLatencyPanel } from "./DebugLatencyPanel";
import { Navbar } from "./Navbar";
import { NotesPanel, type NotesPartialStream } from "./NotesPanel";
import { PreflightModal } from "./PreflightModal";
import { TranscriptView, type InterimTranscriptItem } from "./TranscriptView";

type WorkspacePhase = "idle" | "recording" | "review";

function AudioMeter({ label, level }: { label: string; level: number }) {
  const pct = Math.min(100, Math.round(level * 100));
  return (
    <div className="flex flex-1 items-center gap-2.5 rounded-xl border border-slate-200 bg-slate-50/80 px-3 py-2 dark:border-slate-800 dark:bg-slate-950/60">
      <span className="w-24 shrink-0 text-xs font-medium text-slate-600 dark:text-slate-300">
        {label}
      </span>
      <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
        <div
          className="h-full rounded-full bg-gradient-to-r from-emerald-500 via-indigo-500 to-amber-500 transition-[width] duration-75"
          style={{ width: `${Math.max(4, pct)}%` }}
        />
      </div>
    </div>
  );
}

export function CallNotesWorkspace({
  initialMeetingId,
}: {
  initialMeetingId?: string;
}) {
  const [phase, setPhase] = useState<WorkspacePhase>(initialMeetingId ? "review" : "idle");
  const [browserSupport, setBrowserSupport] = useState<BrowserSupportResult>({
    supported: true,
    browserName: "Chrome",
    isMobile: false,
  });
  const [debugVisible, setDebugVisible] = useState(false);

  // Landing configuration
  const [sourceMode, setSourceMode] = useState<SourceMode>("both");
  const [language, setLanguage] = useState("en");
  const [hostName, setHostName] = useState("You");
  const [demoMode, setDemoMode] = useState(false);
  const [demoMuted, setDemoMuted] = useState(true);
  const [preflightOpen, setPreflightOpen] = useState(false);

  // Active recording / review state
  const [meeting, setMeeting] = useState<MeetingDTO | null>(null);
  const [segments, setSegments] = useState<TranscriptSegmentDTO[]>([]);
  const [interim, setInterim] = useState<InterimTranscriptItem | null>(null);
  const [highlights, setHighlights] = useState<HighlightDTO[]>([]);
  const [notes, setNotes] = useState<NotesDTO | null>(null);
  const [partialNotes, setPartialNotes] = useState<NotesPartialStream | null>(null);
  const [isGeneratingNotes, setIsGeneratingNotes] = useState(false);
  const [actionItems, setActionItems] = useState<ActionItemDTO[]>([]);
  const [webhookLogs, setWebhookLogs] = useState<WebhookLogDTO[]>([]);

  const [elapsedMs, setElapsedMs] = useState(0);
  const [levels, setLevels] = useState({ mic: 0, tab: 0 });
  const [wsStatus, setWsStatus] = useState<WsConnectionStatus>("idle");
  const [latencyStats, setLatencyStats] = useState<LatencyStats>({
    lastMs: null,
    p50Ms: null,
    p95Ms: null,
    sampleCount: 0,
    bufferedFrames: 0,
    reconnectCount: 0,
  });

  const [highlightNote, setHighlightNote] = useState("");
  const [flashSegmentId, setFlashSegmentId] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<{
    title: string;
    detail: string;
    isTabAudioError?: boolean;
  } | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [localAudioUrl, setLocalAudioUrl] = useState<string | null>(null);

  const captureRef = useRef<AudioCaptureHandle | null>(null);
  const wsClientRef = useRef<TranscribeWsClient | null>(null);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const recordingStartRef = useRef<number>(0);
  const stoppingRef = useRef(false);
  const activeMeetingIdRef = useRef<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((curr) => (curr === msg ? null : curr));
    }, 3200);
  }, []);

  useEffect(() => {
    setBrowserSupport(detectBrowserSupport());
    const params = new URLSearchParams(window.location.search);
    if (params.get("debug") === "1") {
      setDebugVisible(true);
    }
    if (params.get("demo") === "1") {
      setDemoMode(true);
    }

    // Load default settings
    fetch("/api/settings")
      .then((r) => r.json())
      .then((data) => {
        if (data?.settings && !initialMeetingId) {
          if (data.settings.defaultName) setHostName(data.settings.defaultName);
          if (data.settings.defaultLanguage) setLanguage(data.settings.defaultLanguage);
        }
      })
      .catch(() => {});
  }, [initialMeetingId]);

  // Load existing meeting if initialMeetingId is provided (/meetings/[id])
  useEffect(() => {
    if (!initialMeetingId) return;
    fetch(`/api/meetings/${initialMeetingId}`)
      .then((r) => {
        if (!r.ok) throw new Error("Meeting not found");
        return r.json();
      })
      .then((bundle) => {
        setMeeting(bundle.meeting);
        setSegments(bundle.segments || []);
        setHighlights(bundle.highlights || []);
        setNotes(bundle.notes || null);
        setActionItems(bundle.actionItems || []);
        setWebhookLogs(bundle.webhookLogs || []);
        setPhase("review");
      })
      .catch((err) => {
        setErrorBanner({
          title: "Could not load meeting",
          detail: err instanceof Error ? err.message : "Meeting unavailable",
        });
      });
  }, [initialMeetingId]);

  // Elapsed recording timer
  useEffect(() => {
    if (phase !== "recording") return;
    const timer = setInterval(() => {
      setElapsedMs(Date.now() - recordingStartRef.current);
    }, 250);
    return () => clearInterval(timer);
  }, [phase]);

  // Rolling background summary every ~60s while recording
  useEffect(() => {
    if (phase !== "recording" || !meeting?.id) return;
    const interval = setInterval(() => {
      fetch(`/api/meetings/${meeting.id}/rolling-summary`, { method: "POST" })
        .then((r) => r.json())
        .then((data) => {
          if (data?.rollingSummary) {
            setMeeting((prev) =>
              prev ? { ...prev, rollingSummary: data.rollingSummary } : prev
            );
          }
        })
        .catch(() => {});
    }, 60_000);
    return () => clearInterval(interval);
  }, [phase, meeting?.id]);

  const stopRecording = useCallback(async () => {
    if (stoppingRef.current) return;
    stoppingRef.current = true;
    const finalDurationMs = Math.max(0, Date.now() - recordingStartRef.current);
    const mtgId = activeMeetingIdRef.current;

    setPhase("review");
    setInterim(null);
    setIsGeneratingNotes(true);
    setPartialNotes({ stage: "analyzing" });

    try {
      const audioBlob = await captureRef.current?.stop();
      captureRef.current = null;
      await wsClientRef.current?.stop();
      wsClientRef.current = null;

      if (audioBlob && audioBlob.size > 0 && mtgId) {
        const objectUrl = URL.createObjectURL(audioBlob);
        setLocalAudioUrl(objectUrl);
        // Upload recorded WebM in background for persistence & shared link playback
        void fetch(`/api/meetings/${mtgId}/audio`, {
          method: "POST",
          headers: { "Content-Type": audioBlob.type || "audio/webm" },
          body: audioBlob,
        })
          .then((r) => r.json())
          .then((data) => {
            if (data?.audioUrl) {
              setMeeting((prev) => (prev ? { ...prev, audioUrl: data.audioUrl } : prev));
            }
          })
          .catch(() => {});
      }

      if (!mtgId) return;

      // Refresh finalized segments persisted during WS stream
      const bundleRes = await fetch(`/api/meetings/${mtgId}`);
      if (bundleRes.ok) {
        const bundle = await bundleRes.json();
        if (bundle.segments?.length) {
          setSegments(bundle.segments);
        }
        setHighlights(bundle.highlights || []);
      }

      // Stream progressive structured notes generation via SSE
      const notesRes = await fetch(`/api/meetings/${mtgId}/notes?stream=1`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "text/event-stream",
        },
        body: JSON.stringify({ durationMs: finalDurationMs }),
      });

      if (!notesRes.ok || !notesRes.body) {
        throw new Error("Failed to generate meeting notes");
      }

      const reader = notesRes.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const events = buffer.split("\n\n");
        buffer = events.pop() || "";

        for (const rawEvent of events) {
          const lines = rawEvent.split("\n");
          let eventType = "message";
          let dataStr = "";
          for (const line of lines) {
            if (line.startsWith("event:")) eventType = line.slice(6).trim();
            if (line.startsWith("data:")) dataStr += line.slice(5).trim();
          }
          if (!dataStr) continue;
          const payload = JSON.parse(dataStr);

          if (eventType === "partial") {
            setPartialNotes((prev) => ({ ...(prev || {}), ...payload }));
          } else if (eventType === "done") {
            setNotes(payload.notes);
            setActionItems(payload.actionItems || []);
            setMeeting((prev) =>
              prev
                ? {
                    ...prev,
                    title: payload.notes.title,
                    status: "ready",
                    durationMs: finalDurationMs,
                  }
                : prev
            );
          } else if (eventType === "error") {
            throw new Error(payload.message || "Notes generation failed");
          }
        }
      }
    } catch (err) {
      setErrorBanner({
        title: "Notes generation issue",
        detail: err instanceof Error ? err.message : "Could not finalize notes",
      });
    } finally {
      setIsGeneratingNotes(false);
      stoppingRef.current = false;
    }
  }, []);

  const handleHighlight = useCallback(async () => {
    const mtgId = activeMeetingIdRef.current;
    if (!mtgId || phase !== "recording") return;
    const timestampMs = Math.max(0, Date.now() - recordingStartRef.current);
    const recentSeg = segments[segments.length - 1];
    const excerpt = recentSeg
      ? `${recentSeg.speakerLabel}: ${recentSeg.text}`
      : interim?.text || "";
    const noteText = highlightNote.trim();

    try {
      const res = await fetch(`/api/meetings/${mtgId}/highlights`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          timestampMs,
          note: noteText,
          excerpt,
          segmentId: recentSeg?.id ?? null,
        }),
      });
      if (res.ok) {
        const data = await res.json();
        setHighlights((prev) => [...prev, data.highlight]);
        setHighlightNote("");
        showToast(`Highlight saved at ${formatTimestamp(timestampMs)}`);
      }
    } catch {
      showToast("Failed to save highlight");
    }
  }, [phase, segments, interim, highlightNote, showToast]);

  // Keyboard shortcut 'H' for Highlight Moment during recording
  useEffect(() => {
    if (phase !== "recording") return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.tagName === "SELECT" ||
        target?.isContentEditable;
      if (isTyping) return;
      if (e.key === "h" || e.key === "H") {
        e.preventDefault();
        void handleHighlight();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [phase, handleHighlight]);

  const startRecording = async () => {
    setErrorBanner(null);
    stoppingRef.current = false;
    setSegments([]);
    setInterim(null);
    setHighlights([]);
    setNotes(null);
    setPartialNotes(null);
    setActionItems([]);
    setWebhookLogs([]);
    setLocalAudioUrl(null);
    setElapsedMs(0);

    try {
      const createRes = await fetch("/api/meetings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: demoMode ? "Demo Product Sync" : "Live Meeting",
          hostName: hostName.trim() || "You",
          sourceMode: demoMode ? "both" : sourceMode,
          language,
        }),
      });
      if (!createRes.ok) throw new Error("Failed to initialize meeting session");
      const { meeting: createdMeeting } = (await createRes.json()) as {
        meeting: MeetingDTO;
      };

      activeMeetingIdRef.current = createdMeeting.id;
      setMeeting(createdMeeting);

      const wsClient = new TranscribeWsClient({
        onStatusChange: setWsStatus,
        onLatencyUpdate: setLatencyStats,
        onError: (msg, recoverable) => {
          if (!recoverable) {
            setErrorBanner({ title: "Transcription connection error", detail: msg });
          }
        },
        onTranscript: (msg: WsTranscriptMessage) => {
          if (msg.isFinal) {
            setInterim(null);
            setSegments((prev) => {
              const id = `live_${msg.seq}_${msg.startMs}`;
              if (prev.some((s) => s.seq === msg.seq && s.startMs === msg.startMs)) {
                return prev;
              }
              return [
                ...prev,
                {
                  id,
                  meetingId: createdMeeting.id,
                  seq: msg.seq,
                  speakerId: msg.speakerId,
                  speakerLabel: msg.speakerLabel,
                  channel: msg.channel,
                  text: msg.text,
                  startMs: msg.startMs,
                  endMs: msg.endMs,
                  isFinal: true,
                  confidence: msg.confidence,
                },
              ];
            });
          } else {
            setInterim({
              speakerId: msg.speakerId,
              speakerLabel: msg.speakerLabel,
              channel: msg.channel,
              text: msg.text,
              startMs: msg.startMs,
            });
          }
        },
      });
      wsClientRef.current = wsClient;

      const capture = await startAudioCapture({
        sourceMode,
        demoMode,
        onPcmFrame: (pcm) => wsClient.sendAudio(pcm),
        onLevels: setLevels,
        onShareEndedByBrowser: () => {
          showToast("Tab sharing stopped — finalizing your notes...");
          void stopRecording();
        },
      });
      captureRef.current = capture;
      capture.setDemoAudioMuted(demoMuted);

      wsClient.connect({
        meetingId: createdMeeting.id,
        sampleRate: 16000,
        channels: capture.channels,
        language,
        hostName: hostName.trim() || "You",
        demoMode,
      });

      recordingStartRef.current = Date.now();
      setPhase("recording");
    } catch (err) {
      await captureRef.current?.stop().catch(() => {});
      captureRef.current = null;
      await wsClientRef.current?.stop().catch(() => {});
      wsClientRef.current = null;

      if (err instanceof TabAudioMissingError) {
        setErrorBanner({
          title: "Tab audio wasn't shared",
          detail: err.message,
          isTabAudioError: true,
        });
      } else {
        setErrorBanner({
          title: "Could not start recording",
          detail: err instanceof Error ? err.message : "Microphone or browser error",
        });
      }
      setPhase("idle");
    }
  };

  const handleRenameSpeaker = async (speakerId: string, newName: string) => {
    const mtgId = meeting?.id || activeMeetingIdRef.current;
    if (!mtgId) return;

    wsClientRef.current?.sendSpeakerUpdate(speakerId, newName);

    // Optimistic update during live recording + backend retroactive update
    setSegments((prev) =>
      prev.map((s) => (s.speakerId === speakerId ? { ...s, speakerLabel: newName } : s))
    );
    setInterim((prev) =>
      prev && prev.speakerId === speakerId ? { ...prev, speakerLabel: newName } : prev
    );

    const res = await fetch(`/api/meetings/${mtgId}/speakers`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ speakerId, label: newName }),
    });
    if (res.ok) {
      const data = await res.json();
      if (data.segments?.length && phase === "review") {
        setSegments(data.segments);
      }
      if (data.notes) setNotes(data.notes);
      if (data.actionItems) setActionItems(data.actionItems);
      showToast(`Renamed speaker to "${sanitizeText(newName)}"`);
    }
  };

  const jumpToTimestamp = useCallback(
    (ms: number) => {
      // Find closest transcript segment
      let closest: TranscriptSegmentDTO | null = null;
      let bestDiff = Infinity;
      for (const seg of segments) {
        const diff = Math.abs(seg.startMs - ms);
        if (diff < bestDiff) {
          bestDiff = diff;
          closest = seg;
        }
      }
      if (closest) {
        setFlashSegmentId(closest.id);
        const el = document.getElementById(`seg-${closest.id}`);
        el?.scrollIntoView({ behavior: "smooth", block: "center" });
        setTimeout(() => {
          setFlashSegmentId((curr) => (curr === closest?.id ? null : curr));
        }, 2300);
      }

      if (audioElRef.current) {
        audioElRef.current.currentTime = Math.max(0, ms / 1000);
        void audioElRef.current.play().catch(() => {});
      }
    },
    [segments]
  );

  const audioPlaybackSrc = localAudioUrl || meeting?.audioUrl || null;

  return (
    <div className="min-h-screen bg-[var(--bg-page)]">
      <Navbar demoMode={demoMode} />

      <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
        {/* Browser Compatibility Banner */}
        {!browserSupport.supported && (
          <div className="mb-6 flex items-start gap-3 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
            <div>
              <p className="font-semibold">
                Limited browser compatibility ({browserSupport.browserName})
              </p>
              <p className="mt-0.5 text-xs opacity-90">{browserSupport.reason}</p>
            </div>
          </div>
        )}

        {/* Error Banner */}
        {errorBanner && (
          <div className="mb-6 rounded-2xl border border-rose-300 bg-rose-50 p-4 text-rose-900 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-200">
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-start gap-3">
                <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" />
                <div>
                  <h3 className="text-sm font-semibold">{errorBanner.title}</h3>
                  <p className="mt-1 text-xs leading-relaxed">{errorBanner.detail}</p>
                  {errorBanner.isTabAudioError && (
                    <ol className="mt-2 list-decimal space-y-0.5 pl-4 text-xs">
                      <li>Click <strong>Record</strong> again.</li>
                      <li>Select the <strong>Chrome/Edge Tab</strong> with your meeting.</li>
                      <li>
                        Toggle <strong>&ldquo;Also share tab audio&rdquo;</strong> at the bottom of the picker.
                      </li>
                    </ol>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setErrorBanner(null)}
                className="text-xs font-medium underline"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        {/* PHASE 1: LANDING SCREEN */}
        {phase === "idle" && (
          <section className="mx-auto max-w-2xl py-6 sm:py-10">
            <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-xl shadow-slate-200/40 sm:p-8 dark:border-slate-800 dark:bg-slate-900 dark:shadow-none">
              <div className="text-center">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300">
                  Zero-install · Live Diarized Transcripts · Instant Share Link
                </span>
                <h1 className="mt-3 text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl dark:text-white">
                  Notes ready before your next call
                </h1>
                <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
                  Capture your mic, a shared browser tab, or both in stereo. Get live transcripts
                  under 2s and structured decisions &amp; action items the instant you stop.
                </p>
              </div>

              <div className="mt-7 space-y-5">
                {/* Audio Source Selector */}
                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Audio Source
                  </label>
                  <div className="mt-2 grid grid-cols-3 gap-2.5">
                    {(
                      [
                        { id: "mic", label: "Microphone", sub: "Your voice", Icon: Mic },
                        { id: "tab", label: "Shared Tab", sub: "Call audio", Icon: MonitorSpeaker },
                        { id: "both", label: "Both (Stereo)", sub: "You + Remote", Icon: Headphones },
                      ] as const
                    ).map(({ id, label, sub, Icon }) => {
                      const active = sourceMode === id;
                      return (
                        <button
                          key={id}
                          type="button"
                          onClick={() => setSourceMode(id)}
                          disabled={demoMode}
                          className={`flex flex-col items-center rounded-2xl border p-3.5 text-center transition ${
                            active
                              ? "border-indigo-600 bg-indigo-50/70 text-indigo-900 ring-1 ring-indigo-600 dark:border-indigo-500 dark:bg-indigo-950/40 dark:text-indigo-100"
                              : "border-slate-200 bg-slate-50/40 text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-950/40 dark:text-slate-300 dark:hover:bg-slate-800/60"
                          } ${demoMode ? "opacity-60" : ""}`}
                        >
                          <Icon className="h-5 w-5" />
                          <span className="mt-1.5 text-xs font-semibold">{label}</span>
                          <span className="text-[11px] opacity-75">{sub}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Name + Language */}
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="host-name-input"
                      className="block text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400"
                    >
                      Your Name (Channel 0)
                    </label>
                    <input
                      id="host-name-input"
                      value={hostName}
                      onChange={(e) => setHostName(e.target.value)}
                      placeholder="You"
                      className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="language-select"
                      className="block text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400"
                    >
                      Transcript &amp; Notes Language
                    </label>
                    <select
                      id="language-select"
                      value={language}
                      onChange={(e) => setLanguage(e.target.value)}
                      className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    >
                      {SUPPORTED_LANGUAGES.map((l) => (
                        <option key={l.code} value={l.code}>
                          {l.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Demo mode toggle */}
                <div className="flex items-center justify-between rounded-2xl border border-slate-200 bg-slate-50/70 px-4 py-3 dark:border-slate-800 dark:bg-slate-950/60">
                  <div>
                    <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                      Demo mode (offline sample call)
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Plays bundled sample call audio through AudioWorklet + WebSocket pipeline.
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={demoMode}
                    aria-label="Toggle Demo mode"
                    onClick={() => setDemoMode((v) => !v)}
                    className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
                      demoMode ? "bg-indigo-600" : "bg-slate-300 dark:bg-slate-700"
                    }`}
                  >
                    <span
                      className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition ${
                        demoMode ? "translate-x-5" : "translate-x-0"
                      }`}
                    />
                  </button>
                </div>

                {/* Big Record + Pre-flight */}
                <div className="flex flex-col items-center gap-3 pt-2">
                  <button
                    type="button"
                    onClick={startRecording}
                    className="flex w-full items-center justify-center gap-3 rounded-2xl bg-indigo-600 px-6 py-4 text-base font-semibold text-white shadow-lg shadow-indigo-600/25 transition hover:bg-indigo-700 active:scale-[0.99]"
                  >
                    <span className="flex h-3.5 w-3.5 rounded-full bg-rose-400 ring-4 ring-rose-400/30" />
                    {demoMode ? "Start Demo Recording" : "Start Recording"}
                  </button>

                  <button
                    type="button"
                    onClick={() => setPreflightOpen(true)}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-indigo-600 dark:text-slate-400 dark:hover:text-indigo-400"
                  >
                    <ShieldCheck className="h-4 w-4" />
                    Run pre-flight audio &amp; latency check
                  </button>
                </div>
              </div>
            </div>
          </section>
        )}

        {/* PHASE 2: LIVE RECORDING */}
        {phase === "recording" && (
          <section className="space-y-4">
            {/* Live Control Bar */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-center gap-4">
                <div className="flex items-center gap-2">
                  <span className="relative flex h-3 w-3">
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-rose-500 opacity-75" />
                    <span className="relative inline-flex h-3 w-3 rounded-full bg-rose-600" />
                  </span>
                  <span className="text-sm font-semibold text-slate-900 dark:text-white">
                    Recording
                  </span>
                </div>

                <span className="rounded-lg bg-slate-100 px-2.5 py-1 font-mono text-sm font-semibold text-slate-800 dark:bg-slate-800 dark:text-slate-100">
                  {formatTimestamp(elapsedMs)}
                </span>

                {/* Connection status pill */}
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ${
                    wsStatus === "connected"
                      ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300"
                      : wsStatus === "reconnecting" || wsStatus === "connecting"
                      ? "bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300"
                      : "bg-rose-50 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300"
                  }`}
                >
                  {wsStatus === "connected" ? (
                    <Wifi className="h-3.5 w-3.5" />
                  ) : (
                    <WifiOff className="h-3.5 w-3.5" />
                  )}
                  {wsStatus === "connected"
                    ? latencyStats.lastMs !== null
                      ? `Live (${latencyStats.lastMs}ms)`
                      : "Connected"
                    : wsStatus === "reconnecting"
                    ? `Reconnecting · Buffering (${(latencyStats.bufferedFrames * 0.1).toFixed(1)}s)`
                    : wsStatus}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {demoMode && (
                  <button
                    type="button"
                    onClick={() => {
                      const nextMuted = !demoMuted;
                      setDemoMuted(nextMuted);
                      captureRef.current?.setDemoAudioMuted(nextMuted);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                  >
                    {demoMuted ? (
                      <VolumeX className="h-3.5 w-3.5" />
                    ) : (
                      <Volume2 className="h-3.5 w-3.5" />
                    )}
                    {demoMuted ? "Unmute demo audio" : "Mute demo audio"}
                  </button>
                )}

                <button
                  type="button"
                  onClick={stopRecording}
                  className="inline-flex items-center gap-2 rounded-xl bg-rose-600 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-rose-700"
                >
                  <Square className="h-3.5 w-3.5 fill-current" />
                  Stop &amp; Generate Notes
                </button>
              </div>
            </div>

            {/* Audio Level Meters */}
            <div className="flex flex-col gap-3 sm:flex-row">
              {(demoMode || sourceMode === "mic" || sourceMode === "both") && (
                <AudioMeter label={`Mic (${sanitizeText(hostName)})`} level={levels.mic} />
              )}
              {(demoMode || sourceMode === "tab" || sourceMode === "both") && (
                <AudioMeter label="Tab Audio" level={levels.tab} />
              )}
            </div>

            {/* Highlight Bar */}
            <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-amber-200/80 bg-amber-50/50 p-3 dark:border-amber-900/50 dark:bg-amber-950/20">
              <button
                type="button"
                onClick={handleHighlight}
                className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-3.5 py-2 text-xs font-semibold text-white shadow-sm hover:bg-amber-600"
              >
                <Sparkles className="h-3.5 w-3.5" />
                Highlight moment (H)
              </button>
              <input
                value={highlightNote}
                onChange={(e) => setHighlightNote(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void handleHighlight();
                  }
                }}
                placeholder="Optional quick note for highlight (press Enter)..."
                className="flex-1 rounded-xl border border-amber-200 bg-white px-3 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-amber-400 focus:outline-none dark:border-amber-900 dark:bg-slate-950 dark:text-white"
              />
              {highlights.length > 0 && (
                <span className="text-xs font-medium text-amber-800 dark:text-amber-300">
                  {highlights.length} saved
                </span>
              )}
            </div>

            {/* Live Transcript Card */}
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
              <div className="mb-3 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Radio className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                    Live Transcript
                  </h2>
                  <span className="text-xs text-slate-400">
                    Click any speaker name to rename inline
                  </span>
                </div>
                {meeting?.rollingSummary && (
                  <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-[11px] font-medium text-indigo-700 dark:bg-indigo-950/50 dark:text-indigo-300">
                    Rolling summary active
                  </span>
                )}
              </div>

              <TranscriptView
                segments={segments}
                interim={interim}
                isRecording={true}
                highlightTimestamps={highlights.map((h) => h.timestampMs)}
                onRenameSpeaker={handleRenameSpeaker}
              />
            </div>
          </section>
        )}

        {/* PHASE 3: NOTES & REVIEW */}
        {phase === "review" && meeting && (
          <section className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
              <button
                type="button"
                onClick={() => {
                  setPhase("idle");
                  setMeeting(null);
                }}
                className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                + New Recording
              </button>

              {audioPlaybackSrc && (
                <div className="flex flex-1 items-center justify-end gap-3 sm:max-w-md">
                  <audio
                    ref={audioElRef}
                    controls
                    src={audioPlaybackSrc}
                    className="h-9 w-full"
                  />
                </div>
              )}
            </div>

            <div className="grid gap-6 lg:grid-cols-12">
              <div className="space-y-6 lg:col-span-7">
                <NotesPanel
                  meeting={meeting}
                  notes={notes}
                  partialNotes={partialNotes}
                  isGenerating={isGeneratingNotes}
                  actionItems={actionItems}
                  highlights={highlights}
                  segments={segments}
                  webhookLogs={webhookLogs}
                  onJumpToTimestamp={jumpToTimestamp}
                  onNotesUpdated={setNotes}
                  onActionItemUpdated={(updated) =>
                    setActionItems((prev) =>
                      prev.map((i) => (i.id === updated.id ? updated : i))
                    )
                  }
                  onShareChanged={(shareToken, shareRevoked) =>
                    setMeeting((prev) =>
                      prev ? { ...prev, shareToken, shareRevoked } : prev
                    )
                  }
                  onWebhookLogsAdded={(newLogs) =>
                    setWebhookLogs((prev) => [...newLogs, ...prev])
                  }
                  onToast={showToast}
                />

                <div className="print:hidden">
                  <AskMeetingBox
                    meetingId={meeting.id}
                    onJumpToTimestamp={jumpToTimestamp}
                  />
                </div>
              </div>

              <div className="lg:col-span-5">
                <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
                  <div className="mb-3 flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                      Full Transcript ({segments.length})
                    </h3>
                    <span className="text-xs text-slate-400">Click speaker to rename</span>
                  </div>
                  <TranscriptView
                    segments={segments}
                    isRecording={false}
                    flashSegmentId={flashSegmentId}
                    highlightTimestamps={highlights.map((h) => h.timestampMs)}
                    onRenameSpeaker={handleRenameSpeaker}
                    onTimestampClick={jumpToTimestamp}
                  />
                </div>
              </div>
            </div>
          </section>
        )}
      </main>

      <PreflightModal
        open={preflightOpen}
        demoMode={demoMode}
        onClose={() => setPreflightOpen(false)}
        onStartRecording={startRecording}
      />

      <DebugLatencyPanel visible={debugVisible} status={wsStatus} stats={latencyStats} />

      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-5 left-1/2 z-50 flex -translate-x-1/2 items-center gap-2 rounded-full bg-slate-900 px-4 py-2 text-xs font-medium text-white shadow-xl dark:bg-white dark:text-slate-900"
        >
          <CheckCircle2 className="h-4 w-4 text-emerald-400 dark:text-emerald-600" />
          {toast}
        </div>
      )}
    </div>
  );
}
