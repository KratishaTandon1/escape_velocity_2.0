import fs from "node:fs";
import path from "node:path";
import express, { type Request, type Response } from "express";
import { z } from "zod";
import {
  addHighlight,
  createMeeting,
  generateOrGetShareToken,
  getActionItems,
  getFullMeetingBundle,
  getMeetingById,
  getMeetingByShareToken,
  getNotesByMeetingId,
  getSettings,
  getTranscriptSegments,
  listMeetings,
  recordWebhookLog,
  renameSpeaker,
  revokeShareToken,
  saveGeneratedNotes,
  searchAllMeetingChunks,
  updateActionItem,
  updateMeeting,
  updateNotesPartial,
  updateSettings,
} from "../db/repository";
import { llmRateLimiter, shareRateLimiter } from "../lib/rate-limit";
import { formatTimestamp } from "../lib/sanitize";
import type { ActionItemDTO, SourceMode, WebhookFormat } from "../lib/types";
import { buildWebhookPayload } from "../lib/webhooks";
import { createLlmProvider } from "./llm";
import { checkSttHealth, getConfiguredSttName } from "./stt";

function getClientIp(req: Request): string {
  const fwd = req.headers["x-forwarded-for"];
  if (typeof fwd === "string" && fwd.length > 0) {
    return fwd.split(",")[0].trim();
  }
  return req.socket.remoteAddress || "local";
}

function getAudioDir(): string {
  const dir = path.resolve(process.cwd(), "data", "audio");
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

async function dispatchWebhookWithRetry(params: {
  url: string;
  format: WebhookFormat;
  payload: Record<string, unknown>;
  maxAttempts?: number;
}): Promise<{ statusCode: number | null; success: boolean; responseBody: string; attempts: number }> {
  const maxAttempts = params.maxAttempts ?? 3;
  const contentType =
    params.format === "azure_devops" ? "application/json-patch+json" : "application/json";
  const bodyObj =
    params.format === "azure_devops" && Array.isArray(params.payload.operations)
      ? params.payload.operations
      : params.payload;
  const bodyStr = JSON.stringify(bodyObj);

  let lastStatus: number | null = null;
  let lastResponse = "";

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const res = await fetch(params.url, {
        method: "POST",
        headers: { "Content-Type": contentType, "User-Agent": "CallNotes-Webhook/1.0" },
        body: bodyStr,
        signal: AbortSignal.timeout(6000),
      });
      lastStatus = res.status;
      lastResponse = await res.text().catch(() => "");
      if (res.ok) {
        return { statusCode: lastStatus, success: true, responseBody: lastResponse, attempts: attempt };
      }
    } catch (err) {
      lastResponse = err instanceof Error ? err.message : "Network error";
    }
    if (attempt < maxAttempts) {
      await new Promise((r) => setTimeout(r, 250 * attempt));
    }
  }

  return {
    statusCode: lastStatus,
    success: false,
    responseBody: lastResponse,
    attempts: maxAttempts,
  };
}

export function createApiRouter() {
  const router = express.Router();

  // Raw binary upload route for recorded WebM audio (mounted before express.json)
  router.post(
    "/meetings/:id/audio",
    express.raw({ type: ["audio/*", "application/octet-stream"], limit: "80mb" }),
    async (req: Request, res: Response) => {
      try {
        const meetingId = String(req.params.id);
        const meeting = await getMeetingById(meetingId);
        if (!meeting) {
          res.status(404).json({ error: "Meeting not found" });
          return;
        }
        const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body || "");
        if (buf.length === 0) {
          res.status(400).json({ error: "Empty audio payload" });
          return;
        }
        const safeId = meetingId.replace(/[^a-zA-Z0-9_-]/g, "");
        const filePath = path.join(getAudioDir(), `${safeId}.webm`);
        fs.writeFileSync(filePath, buf);
        await updateMeeting(meetingId, { audioPath: filePath });
        res.json({ ok: true, audioUrl: `/api/meetings/${meetingId}/audio`, sizeBytes: buf.length });
      } catch (err) {
        res.status(500).json({ error: err instanceof Error ? err.message : "Audio upload failed" });
      }
    }
  );

  // Stream saved meeting WebM audio with HTTP Range support for instant seeking
  router.get("/meetings/:id/audio", async (req: Request, res: Response) => {
    const meetingId = String(req.params.id);
    const safeId = meetingId.replace(/[^a-zA-Z0-9_-]/g, "");
    const filePath = path.join(getAudioDir(), `${safeId}.webm`);
    if (!fs.existsSync(filePath)) {
      res.status(404).json({ error: "Audio recording not available" });
      return;
    }

    const stat = fs.statSync(filePath);
    const total = stat.size;
    const range = req.headers.range;
    res.setHeader("Accept-Ranges", "bytes");
    res.setHeader("Content-Type", "audio/webm");

    if (range) {
      const parts = range.replace(/bytes=/, "").split("-");
      const start = parseInt(parts[0], 10) || 0;
      const end = parts[1] ? Math.min(total - 1, parseInt(parts[1], 10)) : total - 1;
      const chunkSize = end - start + 1;
      res.writeHead(206, {
        "Content-Range": `bytes ${start}-${end}/${total}`,
        "Content-Length": chunkSize,
        "Content-Type": "audio/webm",
      });
      fs.createReadStream(filePath, { start, end }).pipe(res);
    } else {
      res.writeHead(200, { "Content-Length": total, "Content-Type": "audio/webm" });
      fs.createReadStream(filePath).pipe(res);
    }
  });

  router.use(express.json({ limit: "4mb" }));

  router.get("/health", async (req, res) => {
    const providerParam =
      typeof req.query.provider === "string" ? req.query.provider : undefined;
    const stt = await checkSttHealth(providerParam);
    res.json({
      ok: true,
      service: "callnotes",
      sttProviderConfigured: getConfiguredSttName(),
      stt,
      llmProviderConfigured: (process.env.LLM_PROVIDER || "gemini").toLowerCase(),
      llmConfigured: Boolean(process.env.LLM_API_KEY?.trim()),
      timestamp: new Date().toISOString(),
    });
  });

  router.get("/meetings", async (req, res) => {
    const q = typeof req.query.q === "string" ? req.query.q : undefined;
    const items = await listMeetings(q);
    res.json({ meetings: items });
  });

  router.post("/meetings", async (req, res) => {
    const schema = z.object({
      title: z.string().optional(),
      hostName: z.string().optional(),
      sourceMode: z.enum(["mic", "tab", "both"]).optional(),
      language: z.string().optional(),
    });
    const parsed = schema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }
    const meeting = await createMeeting({
      title: parsed.data.title,
      hostName: parsed.data.hostName,
      sourceMode: parsed.data.sourceMode as SourceMode | undefined,
      language: parsed.data.language,
    });
    res.status(201).json({ meeting });
  });

  router.get("/meetings/:id", async (req, res) => {
    const bundle = await getFullMeetingBundle(String(req.params.id));
    if (!bundle) {
      res.status(404).json({ error: "Meeting not found" });
      return;
    }
    res.json(bundle);
  });

  router.patch("/meetings/:id", async (req, res) => {
    const schema = z.object({
      title: z.string().optional(),
      status: z.enum(["recording", "processing", "ready"]).optional(),
      durationMs: z.number().optional(),
      endedAt: z.string().nullable().optional(),
      language: z.string().optional(),
    });
    const parsed = schema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }
    const updated = await updateMeeting(String(req.params.id), parsed.data);
    if (!updated) {
      res.status(404).json({ error: "Meeting not found" });
      return;
    }
    res.json({ meeting: updated });
  });

  router.post("/meetings/:id/speakers", async (req, res) => {
    const schema = z.object({
      speakerId: z.string().min(1),
      label: z.string().min(1).max(48),
    });
    const parsed = schema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: "speakerId and label are required" });
      return;
    }
    try {
      const result = await renameSpeaker(
        String(req.params.id),
        parsed.data.speakerId,
        parsed.data.label
      );
      res.json(result);
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : "Rename failed" });
    }
  });

  router.post("/meetings/:id/highlights", async (req, res) => {
    const schema = z.object({
      timestampMs: z.number().min(0),
      note: z.string().optional(),
      excerpt: z.string().optional(),
      segmentId: z.string().nullable().optional(),
    });
    const parsed = schema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }
    const meeting = await getMeetingById(String(req.params.id));
    if (!meeting) {
      res.status(404).json({ error: "Meeting not found" });
      return;
    }
    const highlight = await addHighlight({
      meetingId: meeting.id,
      ...parsed.data,
    });
    res.status(201).json({ highlight });
  });

  router.post("/meetings/:id/rolling-summary", async (req, res) => {
    const rl = llmRateLimiter.check(`rolling:${getClientIp(req)}`);
    if (!rl.allowed) {
      res.status(429).json({ error: "Rate limit exceeded" });
      return;
    }
    const meeting = await getMeetingById(String(req.params.id));
    if (!meeting) {
      res.status(404).json({ error: "Meeting not found" });
      return;
    }
    const segments = await getTranscriptSegments(meeting.id);
    const finals = segments.filter((s) => s.isFinal);
    const llm = createLlmProvider();
    const summary = await llm.generateRollingSummary({
      transcript: finals.map((s) => ({
        speakerLabel: s.speakerLabel,
        timestamp: formatTimestamp(s.startMs),
        startMs: s.startMs,
        text: s.text,
      })),
      previousSummary: meeting.rollingSummary,
      language: meeting.language,
    });
    await updateMeeting(meeting.id, { rollingSummary: summary });
    res.json({ rollingSummary: summary });
  });

  router.post("/meetings/:id/notes", async (req, res) => {
    const rl = llmRateLimiter.check(`notes:${getClientIp(req)}`);
    if (!rl.allowed) {
      res.status(429).json({ error: "Rate limit exceeded for notes generation" });
      return;
    }

    const meetingId = String(req.params.id);
    const meeting = await getMeetingById(meetingId);
    if (!meeting) {
      res.status(404).json({ error: "Meeting not found" });
      return;
    }

    const wantsStream =
      req.query.stream === "1" ||
      String(req.headers.accept || "").includes("text/event-stream");

    const durationMs =
      typeof req.body?.durationMs === "number" ? req.body.durationMs : meeting.durationMs;

    await updateMeeting(meetingId, {
      status: "processing",
      endedAt: meeting.endedAt || new Date().toISOString(),
      durationMs,
    });

    const segments = await getTranscriptSegments(meetingId);
    const finals = segments.filter((s) => s.isFinal);
    const transcriptLines = finals.map((s) => ({
      speakerLabel: s.speakerLabel,
      timestamp: formatTimestamp(s.startMs),
      startMs: s.startMs,
      text: s.text,
    }));

    if (wantsStream) {
      res.setHeader("Content-Type", "text/event-stream");
      res.setHeader("Cache-Control", "no-cache");
      res.setHeader("Connection", "keep-alive");
      const sendEvent = (event: string, data: unknown) => {
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      };

      try {
        sendEvent("stage", { stage: "analyzing", segmentCount: finals.length });
        const llm = createLlmProvider();
        const generated = await llm.generateNotes({
          transcript: transcriptLines,
          rollingSummary: meeting.rollingSummary,
          language: meeting.language,
          hostName: meeting.hostName,
        });

        sendEvent("partial", {
          title: generated.title,
          summary: generated.summary,
          topics: generated.topics,
        });
        await new Promise((r) => setTimeout(r, 80));

        const saved = await saveGeneratedNotes(meetingId, generated, meeting.language);
        sendEvent("partial", {
          decisions: saved.notes.decisions,
          actionItems: saved.actionItems,
          openQuestions: saved.notes.openQuestions,
        });

        sendEvent("done", {
          notes: saved.notes,
          actionItems: saved.actionItems,
        });
        res.end();
      } catch (err) {
        sendEvent("error", {
          message: err instanceof Error ? err.message : "Notes generation failed",
        });
        res.end();
      }
      return;
    }

    try {
      const llm = createLlmProvider();
      const generated = await llm.generateNotes({
        transcript: transcriptLines,
        rollingSummary: meeting.rollingSummary,
        language: meeting.language,
        hostName: meeting.hostName,
      });
      const saved = await saveGeneratedNotes(meetingId, generated, meeting.language);
      res.json(saved);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : "Notes generation failed",
      });
    }
  });

  router.patch("/meetings/:id/notes", async (req, res) => {
    const schema = z.object({
      title: z.string().min(1).optional(),
      summary: z.array(z.string()).optional(),
      decisions: z.array(z.object({ text: z.string(), timestamp: z.string() })).optional(),
      topics: z.array(z.string()).optional(),
      openQuestions: z.array(z.string()).optional(),
    });
    const parsed = schema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }
    const updated = await updateNotesPartial(String(req.params.id), parsed.data);
    if (!updated) {
      res.status(404).json({ error: "Notes not found" });
      return;
    }
    res.json({ notes: updated });
  });

  router.post("/meetings/:id/notes/translate", async (req, res) => {
    const rl = llmRateLimiter.check(`translate:${getClientIp(req)}`);
    if (!rl.allowed) {
      res.status(429).json({ error: "Rate limit exceeded" });
      return;
    }
    const targetLanguage = String(req.body?.targetLanguage || "").trim();
    if (!targetLanguage) {
      res.status(400).json({ error: "targetLanguage is required" });
      return;
    }
    const existing = await getNotesByMeetingId(String(req.params.id));
    if (!existing) {
      res.status(404).json({ error: "Notes not found" });
      return;
    }
    const llm = createLlmProvider();
    const translated = await llm.translateNotes({
      notes: existing,
      targetLanguage,
    });
    const updated = await updateNotesPartial(String(req.params.id), {
      ...translated,
      language: targetLanguage,
    });
    res.json({ notes: updated });
  });

  router.patch("/action-items/:id", async (req, res) => {
    const schema = z.object({
      task: z.string().min(1).optional(),
      owner: z.string().optional(),
      dueDate: z.string().nullable().optional(),
      completed: z.boolean().optional(),
    });
    const parsed = schema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }
    const updated = await updateActionItem(String(req.params.id), parsed.data);
    if (!updated) {
      res.status(404).json({ error: "Action item not found" });
      return;
    }
    res.json({ actionItem: updated });
  });

  router.post("/meetings/:id/share", async (req, res) => {
    const rl = shareRateLimiter.check(`share-create:${getClientIp(req)}`);
    if (!rl.allowed) {
      res.status(429).json({ error: "Rate limit exceeded" });
      return;
    }
    try {
      const token = await generateOrGetShareToken(String(req.params.id));
      const baseUrl =
        process.env.PUBLIC_BASE_URL?.trim() || `${req.protocol}://${req.get("host")}`;
      res.json({
        token,
        sharePath: `/n/${token}`,
        shareUrl: `${baseUrl.replace(/\/$/, "")}/n/${token}`,
      });
    } catch {
      res.status(404).json({ error: "Meeting not found" });
    }
  });

  router.delete("/meetings/:id/share", async (req, res) => {
    await revokeShareToken(String(req.params.id));
    res.json({ ok: true, revoked: true });
  });

  router.get("/share/:token", async (req, res) => {
    const rl = shareRateLimiter.check(`share-read:${getClientIp(req)}`);
    if (!rl.allowed) {
      res.status(429).json({ error: "Rate limit exceeded" });
      return;
    }
    const meeting = await getMeetingByShareToken(String(req.params.token));
    if (!meeting) {
      res.status(404).json({ error: "Shared notes not found or link was revoked" });
      return;
    }
    const bundle = await getFullMeetingBundle(meeting.id);
    res.setHeader("X-Robots-Tag", "noindex, nofollow");
    res.json(bundle);
  });

  router.post("/meetings/:id/ask", async (req, res) => {
    const rl = llmRateLimiter.check(`ask:${getClientIp(req)}`);
    if (!rl.allowed) {
      res.status(429).json({ error: "Rate limit exceeded" });
      return;
    }
    const schema = z.object({
      question: z.string().min(2).max(500),
      scope: z.enum(["single", "all"]).default("single"),
    });
    const parsed = schema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }

    const meetingId = String(req.params.id);
    const llm = createLlmProvider();

    if (parsed.data.scope === "all") {
      const chunks = await searchAllMeetingChunks(parsed.data.question, 18);
      const result = await llm.askQuestion({
        question: parsed.data.question,
        chunks,
      });
      res.json(result);
      return;
    }

    const meeting = await getMeetingById(meetingId);
    if (!meeting) {
      res.status(404).json({ error: "Meeting not found" });
      return;
    }
    const segments = await getTranscriptSegments(meetingId);
    const chunks = segments
      .filter((s) => s.isFinal)
      .map((s) => ({
        meetingId: meeting.id,
        meetingTitle: meeting.title,
        speakerLabel: s.speakerLabel,
        timestamp: formatTimestamp(s.startMs),
        text: s.text,
      }));
    const result = await llm.askQuestion({
      question: parsed.data.question,
      chunks,
    });
    res.json(result);
  });

  router.get("/settings", async (_req, res) => {
    const s = await getSettings();
    res.json({ settings: s });
  });

  router.put("/settings", async (req, res) => {
    const schema = z.object({
      webhookUrl: z.string().optional(),
      webhookFormat: z.enum(["generic", "jira", "azure_devops"]).optional(),
      defaultLanguage: z.string().optional(),
      defaultName: z.string().optional(),
    });
    const parsed = schema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }
    const updated = await updateSettings(parsed.data);
    res.json({ settings: updated });
  });

  router.post("/webhooks/test", async (req, res) => {
    const current = await getSettings();
    const url = String(req.body?.webhookUrl || current.webhookUrl || "").trim();
    const format = (req.body?.format || current.webhookFormat || "generic") as WebhookFormat;
    if (!url) {
      res.status(400).json({ error: "Webhook URL is required" });
      return;
    }
    const sampleItem: ActionItemDTO = {
      id: "ai_test_01",
      meetingId: "mtg_test",
      task: "CallNotes webhook connectivity verification",
      owner: "Team Lead",
      dueDate: null,
      timestampMs: 12000,
      timestampLabel: "00:12",
      completed: false,
    };
    const payload = buildWebhookPayload(format, {
      meetingId: "mtg_test",
      meetingTitle: "CallNotes Test Ping",
      actionItem: sampleItem,
    });
    const result = await dispatchWebhookWithRetry({
      url,
      format,
      payload,
      maxAttempts: 2,
    });
    res.json({ ...result, payload });
  });

  router.post("/meetings/:id/webhooks/send", async (req, res) => {
    const meetingId = String(req.params.id);
    const meeting = await getMeetingById(meetingId);
    if (!meeting) {
      res.status(404).json({ error: "Meeting not found" });
      return;
    }

    const currentSettings = await getSettings();
    const url = String(req.body?.webhookUrl || currentSettings.webhookUrl || "").trim();
    const format = (req.body?.format || currentSettings.webhookFormat || "generic") as WebhookFormat;
    if (!url) {
      res.status(400).json({ error: "No webhook URL configured. Set one in Settings." });
      return;
    }

    const allItems = await getActionItems(meetingId);
    const targetId = typeof req.body?.actionItemId === "string" ? req.body.actionItemId : null;
    const targets = targetId ? allItems.filter((i) => i.id === targetId) : allItems;

    if (targets.length === 0) {
      res.status(404).json({ error: "No matching action items to send" });
      return;
    }

    const baseUrl =
      process.env.PUBLIC_BASE_URL?.trim() || `${req.protocol}://${req.get("host")}`;
    const meetingUrl =
      meeting.shareToken && !meeting.shareRevoked
        ? `${baseUrl.replace(/\/$/, "")}/n/${meeting.shareToken}`
        : undefined;

    const logs = [];
    for (const item of targets) {
      const payload = buildWebhookPayload(format, {
        meetingId: meeting.id,
        meetingTitle: meeting.title,
        meetingUrl,
        actionItem: item,
      });
      const result = await dispatchWebhookWithRetry({
        url,
        format,
        payload,
        maxAttempts: 3,
      });
      const log = await recordWebhookLog({
        meetingId: meeting.id,
        actionItemId: item.id,
        format,
        url,
        statusCode: result.statusCode,
        success: result.success,
        payloadJson: JSON.stringify(payload),
        responseBody: result.responseBody,
        attempts: result.attempts,
      });
      logs.push(log);
    }

    res.json({ logs });
  });

  return router;
}
