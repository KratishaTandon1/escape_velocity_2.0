import { z } from "zod";
import {
  GeneratedNotesSchema,
  type GeneratedNotes,
  type LlmProviderName,
  type NotesDTO,
} from "../../lib/types";
import { MockLlmProvider } from "./mock-llm";
import type { LlmAskResult, LlmProvider, TranscriptLineInput } from "./types";

function extractJsonBlock(raw: string): string {
  const trimmed = raw.trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  if (fenced?.[1]) return fenced[1].trim();
  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return trimmed.slice(firstBrace, lastBrace + 1);
  }
  return trimmed;
}

const AskResponseSchema = z.object({
  answer: z.string().min(1),
  citations: z
    .array(
      z.object({
        timestamp: z.string().min(1),
        excerpt: z.string().min(1),
        meetingId: z.string().optional(),
        meetingTitle: z.string().optional(),
      })
    )
    .default([]),
});

const TranslateResponseSchema = z.object({
  title: z.string().min(1),
  summary: z.array(z.string()).default([]),
  decisions: z.array(z.object({ text: z.string(), timestamp: z.string() })).default([]),
  topics: z.array(z.string()).default([]),
  openQuestions: z.array(z.string()).default([]),
});

abstract class BaseJsonLlmProvider implements LlmProvider {
  abstract readonly name: string;
  abstract isConfigured(): boolean;
  protected abstract completeJson(systemPrompt: string, userPrompt: string): Promise<string>;

  private formatTranscript(transcript: TranscriptLineInput[]): string {
    return transcript
      .map((line) => `[${line.timestamp}] ${line.speakerLabel}: ${line.text}`)
      .join("\n");
  }

  async generateNotes(params: {
    transcript: TranscriptLineInput[];
    rollingSummary?: string;
    language: string;
    hostName: string;
  }): Promise<GeneratedNotes> {
    if (params.transcript.length === 0) {
      return new MockLlmProvider().generateNotes(params);
    }

    const systemPrompt = [
      "You are CallNotes, a precise meeting note assistant.",
      "Produce STRICT JSON matching this schema:",
      `{ "title": string, "summary": string[] (5-8 concise bullets), "decisions": [{ "text": string, "timestamp": "mm:ss" }], "actionItems": [{ "task": string, "owner": string, "dueDate": string | null, "timestamp": "mm:ss" }], "topics": string[], "openQuestions": string[] }`,
      "CRITICAL RULES:",
      "1. NEVER invent owners or due dates that are not explicitly stated in the transcript. Use 'Unassigned' if no owner is named, and null if no due date is mentioned.",
      "2. Every decision and action item MUST cite an accurate mm:ss timestamp from the transcript.",
      `3. Write all note text in language code '${params.language === "auto" ? "same language as the transcript" : params.language}'.`,
      "4. Output ONLY valid JSON, no markdown prose outside JSON.",
    ].join("\n");

    const baseUserPrompt = [
      params.rollingSummary
        ? `Previous rolling summary context:\n${params.rollingSummary}\n`
        : "",
      `Meeting Host ("You"): ${params.hostName}`,
      "Transcript:",
      this.formatTranscript(params.transcript),
    ]
      .filter(Boolean)
      .join("\n\n");

    let lastError = "";
    for (let attempt = 0; attempt < 2; attempt++) {
      const prompt =
        attempt === 0
          ? baseUserPrompt
          : `${baseUserPrompt}\n\nPrevious JSON failed validation (${lastError}). Fix and return ONLY valid JSON matching the exact schema.`;

      const raw = await this.completeJson(systemPrompt, prompt);
      try {
        const parsed = JSON.parse(extractJsonBlock(raw));
        return GeneratedNotesSchema.parse(parsed);
      } catch (err) {
        lastError = err instanceof Error ? err.message : "Invalid JSON";
      }
    }

    throw new Error(`LLM failed structured notes validation after retry: ${lastError}`);
  }

  async generateRollingSummary(params: {
    transcript: TranscriptLineInput[];
    previousSummary: string;
    language: string;
  }): Promise<string> {
    if (params.transcript.length === 0) return params.previousSummary;
    const systemPrompt =
      "Summarize the ongoing meeting concisely in 3-4 sentences as plain JSON: {\"summary\": \"...\"}. Cite key timestamps [mm:ss].";
    const userPrompt = `Previous summary:\n${params.previousSummary}\n\nRecent transcript:\n${this.formatTranscript(
      params.transcript.slice(-25)
    )}`;
    try {
      const raw = await this.completeJson(systemPrompt, userPrompt);
      const parsed = JSON.parse(extractJsonBlock(raw)) as { summary?: string };
      return parsed.summary?.trim() || params.previousSummary;
    } catch {
      return params.previousSummary;
    }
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
    const systemPrompt = [
      "Answer the user's question strictly from the provided meeting transcript excerpts.",
      "Cite exact [mm:ss] timestamps in the answer text and in the citations array.",
      "If the answer is not in the transcript, state that clearly.",
      'Return JSON: { "answer": string, "citations": [{ "timestamp": "mm:ss", "excerpt": string, "meetingId"?: string, "meetingTitle"?: string }] }',
    ].join("\n");

    const context = params.chunks
      .map(
        (c) =>
          `${c.meetingTitle ? `[Meeting: ${c.meetingTitle} | id:${c.meetingId}] ` : ""}[${
            c.timestamp
          }] ${c.speakerLabel}: ${c.text}`
      )
      .join("\n");

    const raw = await this.completeJson(
      systemPrompt,
      `Question: ${params.question}\n\nExcerpts:\n${context}`
    );
    const parsed = JSON.parse(extractJsonBlock(raw));
    return AskResponseSchema.parse(parsed);
  }

  async translateNotes(params: { notes: NotesDTO; targetLanguage: string }) {
    const systemPrompt = `Translate the provided meeting notes JSON values into language '${params.targetLanguage}'. Preserve all timestamps and JSON structure exactly.`;
    const raw = await this.completeJson(
      systemPrompt,
      JSON.stringify({
        title: params.notes.title,
        summary: params.notes.summary,
        decisions: params.notes.decisions,
        topics: params.notes.topics,
        openQuestions: params.notes.openQuestions,
      })
    );
    const parsed = JSON.parse(extractJsonBlock(raw));
    return TranslateResponseSchema.parse(parsed);
  }
}

class GeminiLlmProvider extends BaseJsonLlmProvider {
  readonly name = "gemini";

  private getApiKey() {
    return process.env.LLM_API_KEY?.trim() || "";
  }

  private getModel() {
    return process.env.LLM_MODEL?.trim() || "gemini-2.5-flash";
  }

  isConfigured(): boolean {
    return this.getApiKey().length > 0;
  }

  protected async completeJson(systemPrompt: string, userPrompt: string): Promise<string> {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      this.getModel()
    )}:generateContent`;
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": this.getApiKey(),
      },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: "user", parts: [{ text: userPrompt }] }],
        generationConfig: {
          temperature: 0.2,
          responseMimeType: "application/json",
        },
      }),
      signal: AbortSignal.timeout(20000),
    });

    if (!res.ok) {
      throw new Error(`Gemini API HTTP ${res.status}`);
    }
    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) throw new Error("Gemini returned empty content");
    return text;
  }
}

class OpenAiLlmProvider extends BaseJsonLlmProvider {
  readonly name = "openai";

  private getApiKey() {
    return process.env.LLM_API_KEY?.trim() || "";
  }

  private getModel() {
    return process.env.LLM_MODEL?.trim() || "gpt-4o-mini";
  }

  isConfigured(): boolean {
    return this.getApiKey().length > 0;
  }

  protected async completeJson(systemPrompt: string, userPrompt: string): Promise<string> {
    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${this.getApiKey()}`,
      },
      body: JSON.stringify({
        model: this.getModel(),
        temperature: 0.2,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt },
        ],
      }),
      signal: AbortSignal.timeout(20000),
    });

    if (!res.ok) throw new Error(`OpenAI API HTTP ${res.status}`);
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    return data.choices?.[0]?.message?.content || "";
  }
}

class AnthropicLlmProvider extends BaseJsonLlmProvider {
  readonly name = "anthropic";

  private getApiKey() {
    return process.env.LLM_API_KEY?.trim() || "";
  }

  private getModel() {
    return process.env.LLM_MODEL?.trim() || "claude-3-5-sonnet-latest";
  }

  isConfigured(): boolean {
    return this.getApiKey().length > 0;
  }

  protected async completeJson(systemPrompt: string, userPrompt: string): Promise<string> {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": this.getApiKey(),
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: this.getModel(),
        max_tokens: 2048,
        temperature: 0.2,
        system: systemPrompt,
        messages: [{ role: "user", content: userPrompt }],
      }),
      signal: AbortSignal.timeout(20000),
    });

    if (!res.ok) throw new Error(`Anthropic API HTTP ${res.status}`);
    const data = (await res.json()) as {
      content?: Array<{ text?: string }>;
    };
    return data.content?.[0]?.text || "";
  }
}

class AzureOpenAiLlmProvider extends BaseJsonLlmProvider {
  readonly name = "azure-openai";

  private getApiKey() {
    return process.env.LLM_API_KEY?.trim() || "";
  }

  isConfigured(): boolean {
    return (
      this.getApiKey().length > 0 &&
      Boolean(process.env.AZURE_OPENAI_ENDPOINT?.trim()) &&
      Boolean(process.env.AZURE_OPENAI_DEPLOYMENT?.trim())
    );
  }

  protected async completeJson(systemPrompt: string, userPrompt: string): Promise<string> {
    const endpoint = (process.env.AZURE_OPENAI_ENDPOINT || "").replace(/\/$/, "");
    const deployment = process.env.AZURE_OPENAI_DEPLOYMENT || "";
    const url = `${endpoint}/openai/deployments/${encodeURIComponent(
      deployment
    )}/chat/completions?api-version=2024-08-01-preview`;

    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "api-key": this.getApiKey(),
      },
      body: JSON.stringify({
        temperature: 0.2,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt },
        ],
      }),
      signal: AbortSignal.timeout(20000),
    });

    if (!res.ok) throw new Error(`Azure OpenAI API HTTP ${res.status}`);
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    return data.choices?.[0]?.message?.content || "";
  }
}

export function createLlmProvider(override?: LlmProviderName): LlmProvider {
  const configured = (override || process.env.LLM_PROVIDER || "gemini")
    .trim()
    .toLowerCase();

  if (configured === "mock") return new MockLlmProvider();

  let provider: LlmProvider;
  switch (configured) {
    case "openai":
      provider = new OpenAiLlmProvider();
      break;
    case "anthropic":
      provider = new AnthropicLlmProvider();
      break;
    case "azure-openai":
      provider = new AzureOpenAiLlmProvider();
      break;
    case "gemini":
    default:
      provider = new GeminiLlmProvider();
      break;
  }

  return provider.isConfigured() ? provider : new MockLlmProvider();
}

export { MockLlmProvider, BaseJsonLlmProvider };
