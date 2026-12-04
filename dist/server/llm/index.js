"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.BaseJsonLlmProvider = exports.MockLlmProvider = void 0;
exports.createLlmProvider = createLlmProvider;
const zod_1 = require("zod");
const types_1 = require("../../lib/types");
const mock_llm_1 = require("./mock-llm");
Object.defineProperty(exports, "MockLlmProvider", { enumerable: true, get: function () { return mock_llm_1.MockLlmProvider; } });
function extractJsonBlock(raw) {
    const trimmed = raw.trim();
    const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
    if (fenced?.[1])
        return fenced[1].trim();
    const firstBrace = trimmed.indexOf("{");
    const lastBrace = trimmed.lastIndexOf("}");
    if (firstBrace !== -1 && lastBrace > firstBrace) {
        return trimmed.slice(firstBrace, lastBrace + 1);
    }
    return trimmed;
}
const AskResponseSchema = zod_1.z.object({
    answer: zod_1.z.string().min(1),
    citations: zod_1.z
        .array(zod_1.z.object({
        timestamp: zod_1.z.string().min(1),
        excerpt: zod_1.z.string().min(1),
        meetingId: zod_1.z.string().optional(),
        meetingTitle: zod_1.z.string().optional(),
    }))
        .default([]),
});
const TranslateResponseSchema = zod_1.z.object({
    title: zod_1.z.string().min(1),
    summary: zod_1.z.array(zod_1.z.string()).default([]),
    decisions: zod_1.z.array(zod_1.z.object({ text: zod_1.z.string(), timestamp: zod_1.z.string() })).default([]),
    topics: zod_1.z.array(zod_1.z.string()).default([]),
    openQuestions: zod_1.z.array(zod_1.z.string()).default([]),
});
class BaseJsonLlmProvider {
    formatTranscript(transcript) {
        return transcript
            .map((line) => `[${line.timestamp}] ${line.speakerLabel}: ${line.text}`)
            .join("\n");
    }
    async generateNotes(params) {
        if (params.transcript.length === 0) {
            return new mock_llm_1.MockLlmProvider().generateNotes(params);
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
            const prompt = attempt === 0
                ? baseUserPrompt
                : `${baseUserPrompt}\n\nPrevious JSON failed validation (${lastError}). Fix and return ONLY valid JSON matching the exact schema.`;
            const raw = await this.completeJson(systemPrompt, prompt);
            try {
                const parsed = JSON.parse(extractJsonBlock(raw));
                return types_1.GeneratedNotesSchema.parse(parsed);
            }
            catch (err) {
                lastError = err instanceof Error ? err.message : "Invalid JSON";
            }
        }
        throw new Error(`LLM failed structured notes validation after retry: ${lastError}`);
    }
    async generateRollingSummary(params) {
        if (params.transcript.length === 0)
            return params.previousSummary;
        const systemPrompt = "Summarize the ongoing meeting concisely in 3-4 sentences as plain JSON: {\"summary\": \"...\"}. Cite key timestamps [mm:ss].";
        const userPrompt = `Previous summary:\n${params.previousSummary}\n\nRecent transcript:\n${this.formatTranscript(params.transcript.slice(-25))}`;
        try {
            const raw = await this.completeJson(systemPrompt, userPrompt);
            const parsed = JSON.parse(extractJsonBlock(raw));
            return parsed.summary?.trim() || params.previousSummary;
        }
        catch {
            return params.previousSummary;
        }
    }
    async askQuestion(params) {
        const systemPrompt = [
            "Answer the user's question strictly from the provided meeting transcript excerpts.",
            "Cite exact [mm:ss] timestamps in the answer text and in the citations array.",
            "If the answer is not in the transcript, state that clearly.",
            'Return JSON: { "answer": string, "citations": [{ "timestamp": "mm:ss", "excerpt": string, "meetingId"?: string, "meetingTitle"?: string }] }',
        ].join("\n");
        const context = params.chunks
            .map((c) => `${c.meetingTitle ? `[Meeting: ${c.meetingTitle} | id:${c.meetingId}] ` : ""}[${c.timestamp}] ${c.speakerLabel}: ${c.text}`)
            .join("\n");
        const raw = await this.completeJson(systemPrompt, `Question: ${params.question}\n\nExcerpts:\n${context}`);
        const parsed = JSON.parse(extractJsonBlock(raw));
        return AskResponseSchema.parse(parsed);
    }
    async translateNotes(params) {
        const systemPrompt = `Translate the provided meeting notes JSON values into language '${params.targetLanguage}'. Preserve all timestamps and JSON structure exactly.`;
        const raw = await this.completeJson(systemPrompt, JSON.stringify({
            title: params.notes.title,
            summary: params.notes.summary,
            decisions: params.notes.decisions,
            topics: params.notes.topics,
            openQuestions: params.notes.openQuestions,
        }));
        const parsed = JSON.parse(extractJsonBlock(raw));
        return TranslateResponseSchema.parse(parsed);
    }
}
exports.BaseJsonLlmProvider = BaseJsonLlmProvider;
class GeminiLlmProvider extends BaseJsonLlmProvider {
    name = "gemini";
    getApiKey() {
        return process.env.LLM_API_KEY?.trim() || "";
    }
    getModel() {
        return process.env.LLM_MODEL?.trim() || "gemini-2.5-flash";
    }
    isConfigured() {
        return this.getApiKey().length > 0;
    }
    async completeJson(systemPrompt, userPrompt) {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(this.getModel())}:generateContent`;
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
        const data = (await res.json());
        const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
        if (!text)
            throw new Error("Gemini returned empty content");
        return text;
    }
}
class OpenAiLlmProvider extends BaseJsonLlmProvider {
    name = "openai";
    getApiKey() {
        return process.env.LLM_API_KEY?.trim() || "";
    }
    getModel() {
        return process.env.LLM_MODEL?.trim() || "gpt-4o-mini";
    }
    isConfigured() {
        return this.getApiKey().length > 0;
    }
    async completeJson(systemPrompt, userPrompt) {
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
        if (!res.ok)
            throw new Error(`OpenAI API HTTP ${res.status}`);
        const data = (await res.json());
        return data.choices?.[0]?.message?.content || "";
    }
}
class AnthropicLlmProvider extends BaseJsonLlmProvider {
    name = "anthropic";
    getApiKey() {
        return process.env.LLM_API_KEY?.trim() || "";
    }
    getModel() {
        return process.env.LLM_MODEL?.trim() || "claude-3-5-sonnet-latest";
    }
    isConfigured() {
        return this.getApiKey().length > 0;
    }
    async completeJson(systemPrompt, userPrompt) {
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
        if (!res.ok)
            throw new Error(`Anthropic API HTTP ${res.status}`);
        const data = (await res.json());
        return data.content?.[0]?.text || "";
    }
}
class AzureOpenAiLlmProvider extends BaseJsonLlmProvider {
    name = "azure-openai";
    getApiKey() {
        return process.env.LLM_API_KEY?.trim() || "";
    }
    isConfigured() {
        return (this.getApiKey().length > 0 &&
            Boolean(process.env.AZURE_OPENAI_ENDPOINT?.trim()) &&
            Boolean(process.env.AZURE_OPENAI_DEPLOYMENT?.trim()));
    }
    async completeJson(systemPrompt, userPrompt) {
        const endpoint = (process.env.AZURE_OPENAI_ENDPOINT || "").replace(/\/$/, "");
        const deployment = process.env.AZURE_OPENAI_DEPLOYMENT || "";
        const url = `${endpoint}/openai/deployments/${encodeURIComponent(deployment)}/chat/completions?api-version=2024-08-01-preview`;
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
        if (!res.ok)
            throw new Error(`Azure OpenAI API HTTP ${res.status}`);
        const data = (await res.json());
        return data.choices?.[0]?.message?.content || "";
    }
}
function createLlmProvider(override) {
    const configured = (override || process.env.LLM_PROVIDER || "gemini")
        .trim()
        .toLowerCase();
    if (configured === "mock")
        return new mock_llm_1.MockLlmProvider();
    let provider;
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
    return provider.isConfigured() ? provider : new mock_llm_1.MockLlmProvider();
}
