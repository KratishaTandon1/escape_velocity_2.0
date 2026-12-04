import { z } from "zod";

export type SourceMode = "mic" | "tab" | "both";
export type SttProviderName = "deepgram" | "azure" | "mock";
export type LlmProviderName = "gemini" | "openai" | "anthropic" | "azure-openai" | "mock";
export type WebhookFormat = "generic" | "jira" | "azure_devops";

export const SUPPORTED_LANGUAGES = [
  { code: "auto", label: "Auto-detect" },
  { code: "en", label: "English" },
  { code: "hi", label: "Hindi" },
  { code: "es", label: "Spanish" },
  { code: "fr", label: "French" },
  { code: "de", label: "German" },
  { code: "pt", label: "Portuguese" },
  { code: "ja", label: "Japanese" },
] as const;

export const DecisionSchema = z.object({
  text: z.string().min(1),
  timestamp: z.string().regex(/^\d{2}:\d{2}$/).or(z.string().min(1)),
});

export const ActionItemSchema = z.object({
  task: z.string().min(1),
  owner: z.string().min(1).nullable().optional().transform((v) => v ?? "Unassigned"),
  dueDate: z.string().nullable().optional().transform((v) => v ?? null),
  timestamp: z.string().regex(/^\d{2}:\d{2}$/).or(z.string().min(1)),
});

export const GeneratedNotesSchema = z.object({
  title: z.string().min(1).max(160),
  summary: z.union([
    z.array(z.string().min(1)).min(1).max(10),
    z.string().min(1),
  ]).transform((val) => (Array.isArray(val) ? val : val.split(/\n+/).map((s) => s.replace(/^[-•*]\s*/, "").trim()).filter(Boolean))),
  decisions: z.array(DecisionSchema).default([]),
  actionItems: z.array(ActionItemSchema).default([]),
  topics: z.array(z.string().min(1)).default([]),
  openQuestions: z.array(z.string().min(1)).default([]),
});

export type GeneratedNotes = z.infer<typeof GeneratedNotesSchema>;
export type DecisionItem = z.infer<typeof DecisionSchema>;
export type ActionItemInput = z.infer<typeof ActionItemSchema>;

export interface TranscriptSegmentDTO {
  id: string;
  meetingId: string;
  seq: number;
  speakerId: string;
  speakerLabel: string;
  channel: number;
  text: string;
  startMs: number;
  endMs: number;
  isFinal: boolean;
  confidence?: number;
}

export interface HighlightDTO {
  id: string;
  meetingId: string;
  timestampMs: number;
  note: string;
  excerpt: string;
  segmentId?: string | null;
  createdAt: string;
}

export interface ActionItemDTO {
  id: string;
  meetingId: string;
  task: string;
  owner: string;
  dueDate: string | null;
  timestampMs: number;
  timestampLabel: string;
  completed: boolean;
}

export interface NotesDTO {
  id: string;
  meetingId: string;
  title: string;
  summary: string[];
  decisions: DecisionItem[];
  topics: string[];
  openQuestions: string[];
  language: string;
  updatedAt: string;
}

export interface WebhookLogDTO {
  id: string;
  meetingId: string;
  actionItemId: string | null;
  format: WebhookFormat;
  url: string;
  statusCode: number | null;
  success: boolean;
  payloadJson: string;
  responseBody: string;
  attempts: number;
  createdAt: string;
}

export interface MeetingDTO {
  id: string;
  title: string;
  hostName: string;
  sourceMode: SourceMode;
  language: string;
  status: "recording" | "processing" | "ready";
  startedAt: string;
  endedAt: string | null;
  durationMs: number;
  audioUrl: string | null;
  shareToken: string | null;
  shareRevoked: boolean;
  speakerAliases: Record<string, string>;
  rollingSummary: string;
}

export interface WsTranscriptMessage {
  type: "transcript";
  seq: number;
  channel: number;
  speakerId: string;
  speakerLabel: string;
  text: string;
  startMs: number;
  endMs: number;
  isFinal: boolean;
  confidence?: number;
  clientSentMs?: number;
  serverEmittedMs: number;
  detectedLanguage?: string;
}
