import { GeneratedNotesSchema, type GeneratedNotes, type NotesDTO } from "../../lib/types";
import type { LlmAskResult, LlmProvider, TranscriptLineInput } from "./types";

const KNOWN_DATE_RE =
  /\b(?:by\s+)?((?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)(?:,\s*[A-Z][a-z]+\s+\d{1,2}(?:st|nd|rd|th)?)?|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{1,2}(?:st|nd|rd|th)?|tomorrow(?:\s+morning)?|next\s+\w+)\b/i;

function inferTitle(transcript: TranscriptLineInput[]): string {
  const joined = transcript.map((t) => t.text).join(" ");
  if (/pricing|launch|beta|callnotes/i.test(joined)) {
    return "Q2 Pricing & Public Beta Launch Sync";
  }
  const firstMeaningful = transcript.find((t) => t.text.split(" ").length >= 4);
  if (!firstMeaningful) return "Meeting Summary";
  const words = firstMeaningful.text.replace(/[.!?]+$/, "").split(/\s+/).slice(0, 7);
  return words.join(" ") || "Meeting Summary";
}

function inferTopics(transcript: TranscriptLineInput[]): string[] {
  const joined = transcript.map((t) => t.text.toLowerCase()).join(" ");
  const candidates: Array<[RegExp, string]> = [
    [/pricing|tier|seat|dollar|\$/, "Pricing"],
    [/launch|beta|checklist|tuesday/, "Beta Launch"],
    [/benchmark|latency|deepgram|azure/, "Speech Latency & Providers"],
    [/jira|webhook|tracker/, "Tracker Webhooks"],
    [/security|soc2|legal|pilot/, "Security & Compliance"],
  ];
  const found = candidates.filter(([re]) => re.test(joined)).map(([, label]) => label);
  return found.length > 0 ? found.slice(0, 5) : ["Team Discussion", "Next Steps"];
}

export class MockLlmProvider implements LlmProvider {
  readonly name = "mock";

  isConfigured(): boolean {
    return true;
  }

  async generateNotes(params: {
    transcript: TranscriptLineInput[];
    rollingSummary?: string;
    language: string;
    hostName: string;
  }): Promise<GeneratedNotes> {
    const { transcript } = params;
    if (transcript.length === 0) {
      return GeneratedNotesSchema.parse({
        title: "Empty Recording",
        summary: ["No finalized speech segments were captured during this recording."],
        decisions: [],
        actionItems: [],
        topics: [],
        openQuestions: [],
      });
    }

    const decisions: Array<{ text: string; timestamp: string }> = [];
    const actionItems: Array<{
      task: string;
      owner: string;
      dueDate: string | null;
      timestamp: string;
    }> = [];
    const openQuestions: string[] = [];
    const summary: string[] = [];

    for (const line of transcript) {
      const sentences = line.text
        .split(/(?<=[.!?])\s+/)
        .map((s) => s.trim())
        .filter(Boolean);

      for (const s of sentences) {
        if (/\b(decided|decision|lock|agreed|keep pro)\b/i.test(s)) {
          decisions.push({ text: s, timestamp: line.timestamp });
        }
        if (/\b(i will|i'll|action item|let's check|follow up|publish|send)\b/i.test(s)) {
          const dateMatch = KNOWN_DATE_RE.exec(s);
          const owner = /\b(i will|i'll|for me)\b/i.test(s)
            ? line.speakerLabel
            : "Unassigned";
          actionItems.push({
            task: s.replace(/^One action item for me:\s*/i, ""),
            owner,
            dueDate: dateMatch ? dateMatch[1] : null,
            timestamp: line.timestamp,
          });
        }
        if (s.endsWith("?")) {
          openQuestions.push(`${s} (${line.timestamp})`);
        }
      }
    }

    // Build 5-8 concise summary bullets grounded in the transcript
    for (const line of transcript.slice(0, 7)) {
      summary.push(`[${line.timestamp}] ${line.speakerLabel}: ${line.text}`);
    }

    const candidate = {
      title: inferTitle(transcript),
      summary: summary.slice(0, 7),
      decisions: decisions.slice(0, 6),
      actionItems: actionItems.slice(0, 8),
      topics: inferTopics(transcript),
      openQuestions: openQuestions.slice(0, 5),
    };

    return GeneratedNotesSchema.parse(candidate);
  }

  async generateRollingSummary(params: {
    transcript: TranscriptLineInput[];
    previousSummary: string;
  }): Promise<string> {
    if (params.transcript.length === 0) return params.previousSummary;
    const recent = params.transcript.slice(-4);
    return recent.map((l) => `[${l.timestamp}] ${l.speakerLabel}: ${l.text}`).join(" ");
  }

  async askQuestion(params: {
    question: string;
    chunks: Array<{
      meetingId?: string;
      meetingTitle?: string;
      speakerLabel: string;
      timestamp: string;
      text: string;
    }>;
  }): Promise<LlmAskResult> {
    const terms = params.question
      .toLowerCase()
      .split(/[^a-z0-9\u0900-\u097f]+/i)
      .filter((t) => t.length >= 3);

    const ranked = params.chunks
      .map((chunk) => {
        const lower = chunk.text.toLowerCase();
        const score = terms.reduce((acc, term) => acc + (lower.includes(term) ? 1 : 0), 0);
        return { chunk, score };
      })
      .sort((a, b) => b.score - a.score);

    const best = ranked.filter((r) => r.score > 0).slice(0, 3);
    const chosen = best.length > 0 ? best.map((b) => b.chunk) : params.chunks.slice(0, 2);

    if (chosen.length === 0) {
      return {
        answer: "I couldn't find any transcript segments relevant to that question.",
        citations: [],
      };
    }

    const answerParts = chosen.map(
      (c) =>
        `At [${c.timestamp}]${c.meetingTitle ? ` (${c.meetingTitle})` : ""}, ${c.speakerLabel} noted: "${c.text}"`
    );

    return {
      answer: answerParts.join(" "),
      citations: chosen.map((c) => ({
        timestamp: c.timestamp,
        excerpt: c.text,
        meetingId: c.meetingId,
        meetingTitle: c.meetingTitle,
      })),
    };
  }

  async translateNotes(params: {
    notes: NotesDTO;
    targetLanguage: string;
  }) {
    const tag = params.targetLanguage.toUpperCase();
    return {
      title: `[${tag}] ${params.notes.title}`,
      summary: params.notes.summary.map((s) => `[${tag}] ${s}`),
      decisions: params.notes.decisions.map((d) => ({
        text: `[${tag}] ${d.text}`,
        timestamp: d.timestamp,
      })),
      topics: params.notes.topics,
      openQuestions: params.notes.openQuestions.map((q) => `[${tag}] ${q}`),
    };
  }
}
