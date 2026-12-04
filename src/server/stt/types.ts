export interface SttSessionConfig {
  meetingId: string;
  sampleRate: number;
  channels: 1 | 2;
  language: string;
  hostName: string;
}

export interface SttTranscriptEvent {
  seq: number;
  channel: number;
  speakerId: string;
  speakerLabel: string;
  text: string;
  startMs: number;
  endMs: number;
  isFinal: boolean;
  confidence: number;
  clientSentMs?: number;
  detectedLanguage?: string;
}

export interface SttSessionHandlers {
  onTranscript: (event: SttTranscriptEvent) => void;
  onError: (err: Error) => void;
  onReady?: () => void;
}

export interface SttSession {
  start(): Promise<void>;
  pushAudio(pcm16Buffer: Buffer, clientSentMs?: number): void;
  finish(): Promise<void>;
  close(): Promise<void>;
}

export interface SttProvider {
  readonly name: string;
  isConfigured(): boolean;
  checkHealth(): Promise<{ ok: boolean; provider: string; latencyMs: number; detail: string }>;
  createSession(config: SttSessionConfig, handlers: SttSessionHandlers): SttSession;
}
