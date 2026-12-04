import type { WsTranscriptMessage } from "./types";

export type WsConnectionStatus =
  | "idle"
  | "connecting"
  | "connected"
  | "reconnecting"
  | "disconnected"
  | "error";

export interface LatencyStats {
  lastMs: number | null;
  p50Ms: number | null;
  p95Ms: number | null;
  sampleCount: number;
  bufferedFrames: number;
  reconnectCount: number;
}

export interface TranscribeWsStartPayload {
  meetingId: string;
  sampleRate: number;
  channels: 1 | 2;
  language: string;
  hostName: string;
  demoMode?: boolean;
  provider?: string;
}

const MAX_BUFFERED_FRAMES = 300; // 30 seconds at 100ms/frame

export function wrapPcmFrame(pcmBuffer: ArrayBuffer, clientSentMs: number): ArrayBuffer {
  const out = new Uint8Array(12 + pcmBuffer.byteLength);
  // Magic "CN01"
  out[0] = 0x43;
  out[1] = 0x4e;
  out[2] = 0x30;
  out[3] = 0x31;
  const view = new DataView(out.buffer);
  view.setFloat64(4, clientSentMs, true);
  out.set(new Uint8Array(pcmBuffer), 12);
  return out.buffer;
}

function computePercentile(sorted: number[], p: number): number | null {
  if (sorted.length === 0) return null;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * p) - 1));
  return Math.round(sorted[idx]);
}

export class TranscribeWsClient {
  private ws: WebSocket | null = null;
  private status: WsConnectionStatus = "idle";
  private startPayload: TranscribeWsStartPayload | null = null;
  private audioBufferQueue: ArrayBuffer[] = [];
  private isReady = false;
  private manuallyStopped = false;
  private reconnectAttempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private latencySamples: number[] = [];
  private lastLogAt = 0;

  constructor(
    private readonly callbacks: {
      onStatusChange?: (status: WsConnectionStatus) => void;
      onTranscript?: (msg: WsTranscriptMessage) => void;
      onLatencyUpdate?: (stats: LatencyStats) => void;
      onError?: (message: string, recoverable: boolean) => void;
      onStopped?: () => void;
    }
  ) {}

  private setStatus(status: WsConnectionStatus) {
    this.status = status;
    this.callbacks.onStatusChange?.(status);
  }

  private getWsUrl(): string {
    const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
    return `${proto}//${window.location.host}/ws/transcribe`;
  }

  connect(payload: TranscribeWsStartPayload): void {
    this.startPayload = payload;
    this.manuallyStopped = false;
    this.reconnectAttempts = 0;
    this.openSocket(false);
  }

  private openSocket(isReconnect: boolean): void {
    if (this.manuallyStopped || !this.startPayload) return;
    this.isReady = false;
    this.setStatus(isReconnect ? "reconnecting" : "connecting");

    const ws = new WebSocket(this.getWsUrl());
    ws.binaryType = "arraybuffer";
    this.ws = ws;

    ws.onopen = () => {
      this.reconnectAttempts = 0;
      ws.send(JSON.stringify({ type: "start", ...this.startPayload }));
    };

    ws.onmessage = (event) => {
      if (typeof event.data !== "string") return;
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(event.data) as Record<string, unknown>;
      } catch {
        return;
      }

      if (msg.type === "ready") {
        this.isReady = true;
        this.setStatus("connected");
        this.flushBufferedAudio();
        return;
      }

      if (msg.type === "transcript") {
        const transcriptMsg = msg as unknown as WsTranscriptMessage;
        if (typeof transcriptMsg.clientSentMs === "number") {
          const lag = Math.max(0, Date.now() - transcriptMsg.clientSentMs);
          this.recordLatency(lag);
        }
        this.callbacks.onTranscript?.(transcriptMsg);
        return;
      }

      if (msg.type === "stopped") {
        this.callbacks.onStopped?.();
        return;
      }

      if (msg.type === "error") {
        this.callbacks.onError?.(
          String(msg.message || "Transcription error"),
          Boolean(msg.recoverable)
        );
      }
    };

    ws.onerror = () => {
      if (!this.manuallyStopped) {
        this.setStatus("reconnecting");
      }
    };

    ws.onclose = () => {
      this.isReady = false;
      if (this.manuallyStopped) {
        this.setStatus("disconnected");
        return;
      }
      this.scheduleReconnect();
    };
  }

  private scheduleReconnect(): void {
    if (this.manuallyStopped) return;
    this.reconnectAttempts += 1;
    const baseDelay = Math.min(8000, 500 * Math.pow(2, this.reconnectAttempts - 1));
    const jitter = Math.floor(Math.random() * 250);
    const delay = baseDelay + jitter;

    this.setStatus("reconnecting");
    this.emitLatencyStats();

    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => {
      this.openSocket(true);
    }, delay);
  }

  private flushBufferedAudio(): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.isReady) return;
    while (this.audioBufferQueue.length > 0) {
      const frame = this.audioBufferQueue.shift();
      if (frame) {
        this.ws.send(frame);
      }
    }
    this.emitLatencyStats();
  }

  sendAudio(pcmBuffer: ArrayBuffer): void {
    const framed = wrapPcmFrame(pcmBuffer, Date.now());
    if (this.ws && this.ws.readyState === WebSocket.OPEN && this.isReady) {
      this.ws.send(framed);
      return;
    }

    // Buffer up to 30s of PCM frames during transient disconnects
    if (this.audioBufferQueue.length >= MAX_BUFFERED_FRAMES) {
      this.audioBufferQueue.shift();
    }
    this.audioBufferQueue.push(framed);
    this.emitLatencyStats();
  }

  sendSpeakerUpdate(speakerId: string, label: string): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: "update_speaker", speakerId, label }));
    }
  }

  private recordLatency(lagMs: number): void {
    this.latencySamples.push(lagMs);
    if (this.latencySamples.length > 200) {
      this.latencySamples.shift();
    }
    const stats = this.getLatencyStats(lagMs);
    this.callbacks.onLatencyUpdate?.(stats);

    const now = Date.now();
    if (now - this.lastLogAt >= 5000 && stats.p50Ms !== null) {
      this.lastLogAt = now;
      console.info(
        `[CallNotes Latency] last=${stats.lastMs}ms p50=${stats.p50Ms}ms p95=${stats.p95Ms}ms (n=${stats.sampleCount})`
      );
    }
  }

  getLatencyStats(lastMs: number | null = null): LatencyStats {
    const sorted = [...this.latencySamples].sort((a, b) => a - b);
    return {
      lastMs: lastMs ?? (this.latencySamples[this.latencySamples.length - 1] ?? null),
      p50Ms: computePercentile(sorted, 0.5),
      p95Ms: computePercentile(sorted, 0.95),
      sampleCount: this.latencySamples.length,
      bufferedFrames: this.audioBufferQueue.length,
      reconnectCount: this.reconnectAttempts,
    };
  }

  private emitLatencyStats(): void {
    this.callbacks.onLatencyUpdate?.(this.getLatencyStats());
  }

  async stop(): Promise<void> {
    this.manuallyStopped = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.flushBufferedAudio();
      await new Promise<void>((resolve) => {
        const timeout = setTimeout(resolve, 1200);
        const prevOnStopped = this.callbacks.onStopped;
        this.callbacks.onStopped = () => {
          clearTimeout(timeout);
          prevOnStopped?.();
          resolve();
        };
        this.ws?.send(JSON.stringify({ type: "stop" }));
      });
    }

    this.ws?.close();
    this.ws = null;
    this.audioBufferQueue = [];
    this.setStatus("disconnected");
  }
}
