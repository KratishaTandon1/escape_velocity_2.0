# CallNotes

**CallNotes** is a zero-install, production-ready web application for live meeting transcription, speaker attribution, and instant structured notes with shareable read-only links. Built for desktop **Google Chrome** and **Microsoft Edge**, it lets a team lead open a link, record from their microphone and/or a shared browser tab, watch a live diarized transcript under 2 seconds lag, and share clean notes the moment the call ends.

---

## Architecture

```mermaid
flowchart LR
  subgraph Browser["Browser (Desktop Chrome / Edge)"]
    Capture["Audio Capture (Mic / getDisplayMedia / Stereo Mixer)"]
    Worklet["AudioWorklet (16 kHz PCM16, ~100ms frames)"]
    Buffer["30s Ring Buffer + Exponential Reconnect"]
    Recorder["MediaRecorder (WebM playback chunks)"]
    UI["Next.js App Router UI"]
    Capture --> Worklet --> Buffer
    Capture --> Recorder
  end

  subgraph Server["Custom Node Server (Express + ws + Next.js)"]
    WS["/ws/transcribe Proxy"]
    API["/api/* REST & SSE Endpoints"]
    SttMgr["SttProvider (Deepgram / Azure / Mock)"]
    LlmMgr["LlmProvider (Gemini / OpenAI / Anthropic / Azure / Mock)"]
    DB[("SQLite (Drizzle ORM + node:sqlite)")]
  end

  Buffer -- "CN01 Timestamped Binary PCM16" --> WS
  WS --> SttMgr
  UI -- "HTTP / SSE" --> API
  API --> LlmMgr
  API --> DB
```

---

## Quick Start

### 1. Install & Configure
```bash
npm install
cp .env.example .env
```
Edit `.env` with your STT and LLM keys (or leave blank to run with `MockProvider` & **Demo Mode** offline).

### 2. Development
```bash
npm run dev
```
Open [http://localhost:3000](http://localhost:3000) in desktop Chrome or Edge.
- Append `?debug=1` to view the live WebSocket & STT lag panel (`last`, `p50`, `p95`).
- Toggle **Demo mode** on the landing card (or visit `/?demo=1`) to run the bundled sample meeting audio through the full AudioWorklet -> WebSocket -> SQLite -> Notes -> Share pipeline without a microphone or external API keys.

### 3. Production Build & Start
```bash
npm run build
npm start
```

### 4. Docker
```bash
docker build -t callnotes .
docker run -p 3000:3000 --env-file .env -v $(pwd)/data:/app/data callnotes
```

---

## Environment Variables

| Variable | Default | Description |
| :--- | :--- | :--- |
| `STT_PROVIDER` | `deepgram` | Speech-to-text backend: `deepgram`, `azure`, or `mock` |
| `DEEPGRAM_API_KEY` | — | Deepgram API key (`nova-2`, `interim_results`, `diarize`, `multichannel`) |
| `AZURE_SPEECH_KEY` | — | Azure Speech subscription key (for `STT_PROVIDER=azure`) |
| `AZURE_SPEECH_REGION` | — | Azure Speech region (e.g. `eastus`) |
| `LLM_PROVIDER` | `gemini` | Notes & Q&A LLM: `gemini`, `openai`, `anthropic`, `azure-openai`, or `mock` |
| `LLM_API_KEY` | — | API key for the selected LLM provider (falls back to grounded `MockLlmProvider` if unset) |
| `LLM_MODEL` | `gemini-2.5-flash` | Model name for the selected LLM provider |
| `AZURE_OPENAI_ENDPOINT` | — | Required when `LLM_PROVIDER=azure-openai` |
| `AZURE_OPENAI_DEPLOYMENT` | — | Required when `LLM_PROVIDER=azure-openai` |
| `PUBLIC_BASE_URL` | `http://localhost:3000` | Base URL used when generating shareable `/n/[token]` links |
| `DATABASE_URL` | `./data/callnotes.db` | SQLite file path (or `:memory:` for tests) |
| `WEBHOOK_URL` | — | Optional default webhook URL for action items |
| `PORT` | `3000` | Server HTTP & WebSocket port |

---

## How Browser Tab-Audio Sharing Works

1. **Tab Audio Capture**: When **Shared Tab** or **Both (Stereo)** is selected, CallNotes invokes `navigator.mediaDevices.getDisplayMedia({ video: true, audio: true })` (Chrome/Edge require `video: true` for tab capture).
2. **Video Track Disposal**: Immediately after permission is granted, all video tracks are stopped and removed so only the tab audio stream remains active—no video frames are ever encoded or uploaded.
3. **Missing Audio Detection**: If the user forgets to tick **"Also share tab audio"** in the browser picker, `displayStream.getAudioTracks()` is empty. CallNotes stops any video tracks and presents a clear step-by-step error prompt.
4. **Browser Stop-Sharing Bar**: Listening to `audioTrack.onended` lets CallNotes detect when the user clicks Chrome's floating **"Stop sharing"** button, gracefully ending the recording and generating notes.
5. **Stereo Multichannel Mixing**: In **Both** mode, the Web Audio API `ChannelMergerNode(2)` places your microphone on **Channel 0 (`You`)** and the shared tab on **Channel 1 (`Speaker 1`, `Speaker 2`, ...)** before sending stereo 16 kHz PCM16 frames to Deepgram (`multichannel=true`).
6. **AudioWorklet & Resilience**: `public/worklets/pcm-processor.js` downsamples 48 kHz audio to 16 kHz Int16 PCM in ~100 ms chunks. If the WebSocket temporarily disconnects, `TranscribeWsClient` buffers up to 30 seconds (300 frames) in memory and flushes them in order upon exponential-backoff reconnect.

---

## Latency Benchmark

Measured with `npm run measure-latency` (streaming `public/demo/sample-meeting.wav` over `/ws/transcribe` to `MockSttProvider` with `CN01` frame timestamps):

```json
{
  "framesMeasured": 132,
  "interimEvents": 124,
  "finalEvents": 8,
  "minMs": 0,
  "p50Ms": 1,
  "p95Ms": 3,
  "maxMs": 21,
  "targetUnder2000Ms": true
}
```

- **Proxy overhead**: p50 **1 ms**, p95 **3 ms**, well below the 2,000 ms end-to-end target (leaving >1.9 s budget for cloud STT network round-trip in live Deepgram/Azure sessions).

---

## Tests

```bash
npm test
```

Includes:
- `tests/unit.test.ts`: Zod structured notes schema validation, retroactive speaker rename logic, XSS sanitization, `nanoid` (>=21 char) token generation, and Generic/Jira/Azure DevOps webhook payload builders.
- `tests/integration.test.ts`: Streams the bundled `public/demo/sample-meeting.wav` through `MockSttProvider`, persists segments, generates structured notes, tests retroactive speaker renaming, and verifies share token creation & revocation.

---

## Known Limitations
- **Browser compatibility**: Tab audio sharing via `getDisplayMedia` is supported reliably only on desktop **Chrome** and **Edge** (Safari, Firefox, and mobile browsers display a compatibility notice; read-only `/n/[token]` share pages work on all browsers and mobile devices).
- **In-memory rate limiter**: Rate limiting on share and LLM endpoints uses an in-process sliding window; deploy behind a shared store (e.g. Redis) if running multiple replicas.
- **SQLite single-node persistence**: Uses Node 24's built-in `node:sqlite` + Drizzle ORM (`sqlite-proxy`), ideal for single-instance deployments; swap the Drizzle dialect in `src/db/index.ts` for multi-region Postgres.

---

## 3-Minute Live Stage Demo Script

**Setup**: Presenter laptop running Chrome (logged into CallNotes) + a second phone/tablet ready to open the share link.

1. **0:00 – 0:30 | Open & Configure**
   - Open `http://localhost:3000/?debug=1` on the presenter laptop.
   - Show the clean landing screen: type your name (`Alex`), pick **Both (Stereo)** (or **Microphone**), click **Run pre-flight audio & latency check** to verify green checkmarks for browser, mic, WebSocket latency, and STT provider.
2. **0:30 – 1:45 | Live Two-Person Conversation**
   - Hit **Start Recording** and have a natural 60-second conversation with a co-presenter (e.g., *"Let's lock Pro pricing at $19/seat, Alex will send the security packet by Friday, and we'll launch public beta Tuesday."*).
   - Point out **grey italic interim words** snapping into **finalized diarized lines** under 2 seconds lag, plus the live audio meters and `?debug=1` p50/p95 latency panel.
   - Press **`H`** on the keyboard to drop a live **Highlight** on the pricing decision.
   - Click `Speaker 1` inline and rename them to your co-presenter's real name (`Priya`) — watch every line update immediately.
3. **1:45 – 2:30 | Stop & Instant Notes**
   - Click **Stop & Generate Notes**.
   - Within seconds, show the structured **Summary**, **Decisions** (with `[mm:ss]` citations), **Action Items** (with owners & due dates), and **Ask the Meeting** (*"What did we decide on pricing?"*). Click a highlight to scroll/flash the transcript and seek the WebM audio playback.
4. **2:30 – 3:00 | Share to Second Device**
   - Click **Share** to generate an unguessable `/n/[token]` link and copy it.
   - Open the `/n/[token]` URL on the second device (mobile or second browser), demonstrating the clean, read-only, mobile-responsive notes, action items, highlights, and full transcript.
