import type { GeneratedNotes, NotesDTO } from "../../lib/types";

export interface TranscriptLineInput {
  speakerLabel: string;
  timestamp: string;
  startMs: number;
  text: string;
}

export interface LlmAskResult {
  answer: string;
  citations: Array<{ timestamp: string; excerpt: string; meetingId?: string; meetingTitle?: string }>;
}

export interface LlmProvider {
  readonly name: string;
  isConfigured(): boolean;
  generateNotes(params: {
    transcript: TranscriptLineInput[];
    rollingSummary?: string;
    language: string;
    hostName: string;
  }): Promise<GeneratedNotes>;
  generateRollingSummary(params: {
    transcript: TranscriptLineInput[];
    previousSummary: string;
    language: string;
  }): Promise<string>;
  askQuestion(params: {
    question: string;
    chunks: Array<{
      meetingId?: string;
      meetingTitle?: string;
      speakerLabel: string;
      timestamp: string;
      text: string;
    }>;
  }): Promise<LlmAskResult>;
  translateNotes(params: {
    notes: NotesDTO;
    targetLanguage: string;
  }): Promise<{
    title: string;
    summary: string[];
    decisions: Array<{ text: string; timestamp: string }>;
    topics: string[];
    openQuestions: string[];
  }>;
}
