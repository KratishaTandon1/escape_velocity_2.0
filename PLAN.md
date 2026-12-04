# CallNotes — Engineering Plan

## 1. Overview
**CallNotes** is a zero-install, production-ready web application for live meeting transcription, speaker attribution, and instant structured notes generation with shareable read-only links. Built for desktop Chrome and Edge, it captures audio from the user's microphone, a shared browser tab (`getDisplayMedia`), or both (stereo multichannel), streams 16 kHz PCM16 frames over a WebSocket proxy to a speech-to-text provider, generates structured notes on stop (with background rolling summaries during the call), and supports live highlights, Q&A ("Ask the meeting"), tracker webhooks (Generic, Jira, Azure DevOps), and multi-language transcription & translation.

---

## 2. System Architecture

```mermaid
flowchart LR
  subgraph Browser["Browser (Chrome / Edge Desktop)"]
    UI["Next.js App Router UI"]
    Capture["Audio Capture (Mic / getDisplayMedia / Stereo Merger)"]
    Worklet["AudioWorklet (16kHz PCM16 ~100ms frames)"]
    Recorder["MediaRecorder (WebM playback chunks)"]
    Buffer["30s Ring Buffer + Exponential Reconnect"]
    Capture --> Worklet --> Buffer
    Capture --> Recorder
  end

  subgraph Server["Custom Node Server (Express + ws + Next.js)"]
    NextHandler["Next.js App Router & API Routes"]
    WS["/ws/transcribe WebSocket Proxy"]
    SttMgr["SttProvider Interface"]
    LlmMgr["LlmProvider Interface"]
    DB[("SQLite via Drizzle ORM")]
    Webhooks["Webhook Dispatcher"]
  end

  subgraph Providers["External / Mock Providers"]
    DG["Deepgram Nova-2 Streaming"]
    AZ["Azure Speech Conversation"]
    MockSTT["MockProvider (Demo Audio Replay)"]
    LLM["Gemini / OpenAI / Anthropic / Azure OpenAI"]
  end

  Buffer -- "Binary PCM16 + JSON Control" --> WS
  WS --> SttMgr
  SttMgr --> DG & AZ & MockSTT
  UI -- "REST / SSE" --> NextHandler
  NextHandler --> LlmMgr --> LLM
  NextHandler --> DB
  NextHandler --> Webhooks
```

---

## 3. Tech Stack & Key Technical Decisions
- **Frontend**: Next.js 15 (App Router), React 19, TypeScript, Tailwind CSS v4. Dark/light mode via CSS variables + class toggle.
- **Custom Server**: Express + `ws` hosting Next.js programmatically (`src/server/index.ts`). Compiles via `tsx` in dev and `tsc` / `tsup` for production `npm start`.
- **Database**: SQLite via `drizzle-orm` + Node 24 built-in `node:sqlite` (`DatabaseSync`) — zero native C++ build dependencies on Windows or Linux Docker, easily swappable to Postgres via Drizzle schema dialect.
- **STT Abstraction (`SttProvider`)**:
  - `DeepgramProvider`: WebSocket streaming to `wss://api.deepgram.com/v1/listen` (`model=nova-2`, `interim_results=true`, `diarize=true`, `punctuate=true`, `smart_format=true`, `endpointing=300`, `multichannel` when channels=2, `language` / `detect_language`).
  - `AzureSpeechProvider`: Streaming recognition with diarization (`microsoft-cognitiveservices-speech-sdk` push audio stream + `ConversationTranscriber`).
  - `MockProvider`: Deterministic PCM-clocked replay engine synced to bundled `/public/demo/sample-meeting.wav` (supports multichannel, interim + final segments, diarization, simulated realistic latency, and multi-language variants for offline testing & Demo mode).
- **LLM Abstraction (`LlmProvider`)**:
  - `GeminiProvider` (default), `OpenAiProvider`, `AnthropicProvider`, `AzureOpenAiProvider`, plus a grounded `MockLlmProvider` fallback when no `LLM_API_KEY` is configured or during Demo/offline tests.
  - Strict Zod schema validation with 1 automatic retry on malformed JSON.
  - Background rolling summary every ~60 s during active recording so finalization completes within ~5 s.
- **Security & Hardening**:
  - API keys remain strictly server-side.
  - Sliding-window rate limiter on `/api/share`, `/api/meetings/*/notes`, and `/api/meetings/*/ask`.
  - Transcript rendering uses React escaping + explicit sanitization helper (no `dangerouslySetInnerHTML`) to prevent XSS.
  - Unguessable 21+ char `nanoid` share tokens; `X-Robots-Tag: noindex, nofollow` and `<meta name="robots" content="noindex, nofollow">` on `/n/[token]`.

---

## 4. Database Schema (`src/db/schema.ts`)
1. `meetings`: `id`, `title`, `hostName`, `sourceMode` (`mic` | `tab` | `both`), `language`, `status` (`recording` | `processing` | `ready`), `startedAt`, `endedAt`, `durationMs`, `audioPath`, `shareToken`, `shareRevoked`, `speakerAliasesJson`, `rollingSummary`, `createdAt`.
2. `transcript_segments`: `id`, `meetingId`, `seq`, `speakerId`, `speakerLabel`, `channel`, `text`, `startMs`, `endMs`, `isFinal`, `confidence`, `createdAt`.
3. `highlights`: `id`, `meetingId`, `timestampMs`, `note`, `excerpt`, `segmentId`, `createdAt`.
4. `notes`: `id`, `meetingId`, `title`, `summaryJson`, `decisionsJson`, `topicsJson`, `openQuestionsJson`, `language`, `rawJson`, `updatedAt`.
5. `action_items`: `id`, `meetingId`, `task`, `owner`, `dueDate`, `timestampMs`, `completed`, `createdAt`.
6. `webhook_logs`: `id`, `meetingId`, `actionItemId`, `format` (`generic` | `jira` | `azure_devops`), `url`, `statusCode`, `success`, `payloadJson`, `responseBody`, `attempts`, `createdAt`.
7. `settings`: `id`, `webhookUrl`, `webhookFormat`, `defaultLanguage`, `defaultName`, `updatedAt`.

---

## 5. WebSocket Protocol (`/ws/transcribe`)
- **Client -> Server**:
  - JSON `start`: `{ type: "start", meetingId, sampleRate: 16000, channels: 1 | 2, language, hostName, demoMode?, provider? }`
  - Binary PCM16 frames: `[8-byte float64 clientTimestampMs header?]` or JSON `ping` + raw PCM16 frames. To measure exact per-frame latency cleanly while keeping binary frames standard PCM16: send a lightweight JSON `sync` `{ type: "sync", seq, clientTs }` or embed 8-byte little-endian timestamp header? Actually, sending a compact header OR tracking chunk send timestamps in an ordered FIFO queue / sequence marker (`frame_meta` + raw binary) avoids modifying PCM bytes and keeps frames clean. Better yet: send a tiny binary framing protocol `[4-byte magic "CN01"][8-byte float64 clientSentMs][PCM16 bytes]` so every single audio frame carries its exact origin timestamp!
  - JSON `stop`: `{ type: "stop" }`
  - JSON `ping`: `{ type: "ping", clientTs }`
- **Server -> Client**:
  - JSON `ready`: `{ type: "ready", provider, sessionId, serverTs }`
  - JSON `transcript`: `{ type: "transcript", seq, channel, speakerId, speakerLabel, text, startMs, endMs, isFinal, clientSentMs, serverEmittedMs, detectedLanguage? }`
  - JSON `pong`: `{ type: "pong", clientTs, serverTs }`
  - JSON `error`: `{ type: "error", code, message, recoverable }`

---

## 6. Milestone Checklist
- [ ] **M1 — Bootstrap, Custom Server, WS Proxy & MockProvider**: Initialize Next.js + Tailwind + TypeScript, Drizzle + `node:sqlite`, `SttProvider` interface, `MockProvider`, `DeepgramProvider`, `AzureSpeechProvider`, `/ws/transcribe`, sample audio generator (`/public/demo/sample-meeting.wav`), health/preflight endpoint. Verify server boots and WS streams mock transcripts.
- [ ] **M2 — Audio Capture & AudioWorklet**: Browser support guard (Chrome/Edge check), `public/worklets/pcm-processor.js` (downsample to 16 kHz PCM16, ~100ms frames), Mic / Shared Tab (`getDisplayMedia` video+audio, discard video, detect missing tab audio, handle browser stop bar) / Both (Web Audio stereo merger ch0=You, ch1=Remote), live audio level meters, MediaRecorder WebM capture, Pre-flight check screen, Demo mode audio pipeline.
- [ ] **M3 — Live Transcript UI**: Recording workspace with pulsing status, elapsed timer, connection status pill, exponential-backoff auto-reconnect + 30s client audio ring buffer, interim (grey italic) vs finalized segments, auto-scroll + "Jump to live" button, inline speaker rename (retroactive), `?debug=1` latency panel (p50/p95 + console logs), accessibility (`aria-live`, keyboard shortcuts).
- [ ] **M4 — Persistence & Notes Generation**: SQLite CRUD APIs, rolling 60s background summary during recording, `LlmProvider` (Gemini, OpenAI, Anthropic, Azure OpenAI, Mock fallback), Zod schema validation + 1 retry, streaming/progressive notes generation on stop (<5s target), inline editable notes, audio file upload & playback endpoint.
- [ ] **M5 — Share Link Page**: `nanoid(24)` token generation, `/n/[token]` read-only mobile-responsive page, OG tags, `noindex`, Copy link + toast, Revoke link, Copy as Markdown, Download Markdown / Print-to-PDF.
- [ ] **M6 — Stretch Goals**:
  1. Live Highlights (`H` shortcut & button during recording, clickable highlights that scroll/flash transcript and seek WebM audio player).
  2. Ask the Meeting (single-meeting full context & multi-meeting retrieval Q&A with clickable timestamp citations) + `/meetings` searchable archive page.
  3. Webhook integration (`/settings` page, Generic/Jira/Azure DevOps formatters, Test webhook, Send single/all with retries, `webhook_logs` UI).
  4. Multi-language (language selector + auto-detect + translate notes action).
- [ ] **M7 — Polish, Tests, Latency Script, Docker & Docs**: Theme toggle (dark/light), rate limiting, XSS sanitization audit, unit & integration tests (`vitest`), `scripts/measure-latency.ts`, `Dockerfile`, `.env.example`, `README.md` (with mermaid architecture, latency results, and 3-min stage demo script).
- [ ] **M8 — Final Verification**: Build production bundle, run all unit/integration tests, run latency benchmark, run full end-to-end Demo mode verification in live Chrome browser via browser subagent.
