"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.createApiRouter = createApiRouter;
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const express_1 = __importDefault(require("express"));
const zod_1 = require("zod");
const repository_1 = require("../db/repository");
const rate_limit_1 = require("../lib/rate-limit");
const sanitize_1 = require("../lib/sanitize");
const webhooks_1 = require("../lib/webhooks");
const llm_1 = require("./llm");
const stt_1 = require("./stt");
function getClientIp(req) {
    const fwd = req.headers["x-forwarded-for"];
    if (typeof fwd === "string" && fwd.length > 0) {
        return fwd.split(",")[0].trim();
    }
    return req.socket.remoteAddress || "local";
}
function getAudioDir() {
    const dir = node_path_1.default.resolve(process.cwd(), "data", "audio");
    node_fs_1.default.mkdirSync(dir, { recursive: true });
    return dir;
}
async function dispatchWebhookWithRetry(params) {
    const maxAttempts = params.maxAttempts ?? 3;
    const contentType = params.format === "azure_devops" ? "application/json-patch+json" : "application/json";
    const bodyObj = params.format === "azure_devops" && Array.isArray(params.payload.operations)
        ? params.payload.operations
        : params.payload;
    const bodyStr = JSON.stringify(bodyObj);
    let lastStatus = null;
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
        }
        catch (err) {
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
function createApiRouter() {
    const router = express_1.default.Router();
    // Raw binary upload route for recorded WebM audio (mounted before express.json)
    router.post("/meetings/:id/audio", express_1.default.raw({ type: ["audio/*", "application/octet-stream"], limit: "80mb" }), async (req, res) => {
        try {
            const meetingId = String(req.params.id);
            const meeting = await (0, repository_1.getMeetingById)(meetingId);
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
            const filePath = node_path_1.default.join(getAudioDir(), `${safeId}.webm`);
            node_fs_1.default.writeFileSync(filePath, buf);
            await (0, repository_1.updateMeeting)(meetingId, { audioPath: filePath });
            res.json({ ok: true, audioUrl: `/api/meetings/${meetingId}/audio`, sizeBytes: buf.length });
        }
        catch (err) {
            res.status(500).json({ error: err instanceof Error ? err.message : "Audio upload failed" });
        }
    });
    // Stream saved meeting WebM audio with HTTP Range support for instant seeking
    router.get("/meetings/:id/audio", async (req, res) => {
        const meetingId = String(req.params.id);
        const safeId = meetingId.replace(/[^a-zA-Z0-9_-]/g, "");
        const filePath = node_path_1.default.join(getAudioDir(), `${safeId}.webm`);
        if (!node_fs_1.default.existsSync(filePath)) {
            res.status(404).json({ error: "Audio recording not available" });
            return;
        }
        const stat = node_fs_1.default.statSync(filePath);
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
            node_fs_1.default.createReadStream(filePath, { start, end }).pipe(res);
        }
        else {
            res.writeHead(200, { "Content-Length": total, "Content-Type": "audio/webm" });
            node_fs_1.default.createReadStream(filePath).pipe(res);
        }
    });
    router.use(express_1.default.json({ limit: "4mb" }));
    router.get("/health", async (req, res) => {
        const providerParam = typeof req.query.provider === "string" ? req.query.provider : undefined;
        const stt = await (0, stt_1.checkSttHealth)(providerParam);
        res.json({
            ok: true,
            service: "callnotes",
            sttProviderConfigured: (0, stt_1.getConfiguredSttName)(),
            stt,
            llmProviderConfigured: (process.env.LLM_PROVIDER || "gemini").toLowerCase(),
            llmConfigured: Boolean(process.env.LLM_API_KEY?.trim()),
            timestamp: new Date().toISOString(),
        });
    });
    router.get("/meetings", async (req, res) => {
        const q = typeof req.query.q === "string" ? req.query.q : undefined;
        const items = await (0, repository_1.listMeetings)(q);
        res.json({ meetings: items });
    });
    router.post("/meetings", async (req, res) => {
        const schema = zod_1.z.object({
            title: zod_1.z.string().optional(),
            hostName: zod_1.z.string().optional(),
            sourceMode: zod_1.z.enum(["mic", "tab", "both"]).optional(),
            language: zod_1.z.string().optional(),
        });
        const parsed = schema.safeParse(req.body ?? {});
        if (!parsed.success) {
            res.status(400).json({ error: parsed.error.message });
            return;
        }
        const meeting = await (0, repository_1.createMeeting)({
            title: parsed.data.title,
            hostName: parsed.data.hostName,
            sourceMode: parsed.data.sourceMode,
            language: parsed.data.language,
        });
        res.status(201).json({ meeting });
    });
    router.get("/meetings/:id", async (req, res) => {
        const bundle = await (0, repository_1.getFullMeetingBundle)(String(req.params.id));
        if (!bundle) {
            res.status(404).json({ error: "Meeting not found" });
            return;
        }
        res.json(bundle);
    });
    router.patch("/meetings/:id", async (req, res) => {
        const schema = zod_1.z.object({
            title: zod_1.z.string().optional(),
            status: zod_1.z.enum(["recording", "processing", "ready"]).optional(),
            durationMs: zod_1.z.number().optional(),
            endedAt: zod_1.z.string().nullable().optional(),
            language: zod_1.z.string().optional(),
        });
        const parsed = schema.safeParse(req.body ?? {});
        if (!parsed.success) {
            res.status(400).json({ error: parsed.error.message });
            return;
        }
        const updated = await (0, repository_1.updateMeeting)(String(req.params.id), parsed.data);
        if (!updated) {
            res.status(404).json({ error: "Meeting not found" });
            return;
        }
        res.json({ meeting: updated });
    });
    router.post("/meetings/:id/speakers", async (req, res) => {
        const schema = zod_1.z.object({
            speakerId: zod_1.z.string().min(1),
            label: zod_1.z.string().min(1).max(48),
        });
        const parsed = schema.safeParse(req.body ?? {});
        if (!parsed.success) {
            res.status(400).json({ error: "speakerId and label are required" });
            return;
        }
        try {
            const result = await (0, repository_1.renameSpeaker)(String(req.params.id), parsed.data.speakerId, parsed.data.label);
            res.json(result);
        }
        catch (err) {
            res.status(404).json({ error: err instanceof Error ? err.message : "Rename failed" });
        }
    });
    router.post("/meetings/:id/highlights", async (req, res) => {
        const schema = zod_1.z.object({
            timestampMs: zod_1.z.number().min(0),
            note: zod_1.z.string().optional(),
            excerpt: zod_1.z.string().optional(),
            segmentId: zod_1.z.string().nullable().optional(),
        });
        const parsed = schema.safeParse(req.body ?? {});
        if (!parsed.success) {
            res.status(400).json({ error: parsed.error.message });
            return;
        }
        const meeting = await (0, repository_1.getMeetingById)(String(req.params.id));
        if (!meeting) {
            res.status(404).json({ error: "Meeting not found" });
            return;
        }
        const highlight = await (0, repository_1.addHighlight)({
            meetingId: meeting.id,
            ...parsed.data,
        });
        res.status(201).json({ highlight });
    });
    router.post("/meetings/:id/rolling-summary", async (req, res) => {
        const rl = rate_limit_1.llmRateLimiter.check(`rolling:${getClientIp(req)}`);
        if (!rl.allowed) {
            res.status(429).json({ error: "Rate limit exceeded" });
            return;
        }
        const meeting = await (0, repository_1.getMeetingById)(String(req.params.id));
        if (!meeting) {
            res.status(404).json({ error: "Meeting not found" });
            return;
        }
        const segments = await (0, repository_1.getTranscriptSegments)(meeting.id);
        const finals = segments.filter((s) => s.isFinal);
        const llm = (0, llm_1.createLlmProvider)();
        const summary = await llm.generateRollingSummary({
            transcript: finals.map((s) => ({
                speakerLabel: s.speakerLabel,
                timestamp: (0, sanitize_1.formatTimestamp)(s.startMs),
                startMs: s.startMs,
                text: s.text,
            })),
            previousSummary: meeting.rollingSummary,
            language: meeting.language,
        });
        await (0, repository_1.updateMeeting)(meeting.id, { rollingSummary: summary });
        res.json({ rollingSummary: summary });
    });
    router.post("/meetings/:id/notes", async (req, res) => {
        const rl = rate_limit_1.llmRateLimiter.check(`notes:${getClientIp(req)}`);
        if (!rl.allowed) {
            res.status(429).json({ error: "Rate limit exceeded for notes generation" });
            return;
        }
        const meetingId = String(req.params.id);
        const meeting = await (0, repository_1.getMeetingById)(meetingId);
        if (!meeting) {
            res.status(404).json({ error: "Meeting not found" });
            return;
        }
        const wantsStream = req.query.stream === "1" ||
            String(req.headers.accept || "").includes("text/event-stream");
        const durationMs = typeof req.body?.durationMs === "number" ? req.body.durationMs : meeting.durationMs;
        await (0, repository_1.updateMeeting)(meetingId, {
            status: "processing",
            endedAt: meeting.endedAt || new Date().toISOString(),
            durationMs,
        });
        const segments = await (0, repository_1.getTranscriptSegments)(meetingId);
        const finals = segments.filter((s) => s.isFinal);
        const transcriptLines = finals.map((s) => ({
            speakerLabel: s.speakerLabel,
            timestamp: (0, sanitize_1.formatTimestamp)(s.startMs),
            startMs: s.startMs,
            text: s.text,
        }));
        if (wantsStream) {
            res.setHeader("Content-Type", "text/event-stream");
            res.setHeader("Cache-Control", "no-cache");
            res.setHeader("Connection", "keep-alive");
            const sendEvent = (event, data) => {
                res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
            };
            try {
                sendEvent("stage", { stage: "analyzing", segmentCount: finals.length });
                const llm = (0, llm_1.createLlmProvider)();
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
                const saved = await (0, repository_1.saveGeneratedNotes)(meetingId, generated, meeting.language);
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
            }
            catch (err) {
                sendEvent("error", {
                    message: err instanceof Error ? err.message : "Notes generation failed",
                });
                res.end();
            }
            return;
        }
        try {
            const llm = (0, llm_1.createLlmProvider)();
            const generated = await llm.generateNotes({
                transcript: transcriptLines,
                rollingSummary: meeting.rollingSummary,
                language: meeting.language,
                hostName: meeting.hostName,
            });
            const saved = await (0, repository_1.saveGeneratedNotes)(meetingId, generated, meeting.language);
            res.json(saved);
        }
        catch (err) {
            res.status(500).json({
                error: err instanceof Error ? err.message : "Notes generation failed",
            });
        }
    });
    router.patch("/meetings/:id/notes", async (req, res) => {
        const schema = zod_1.z.object({
            title: zod_1.z.string().min(1).optional(),
            summary: zod_1.z.array(zod_1.z.string()).optional(),
            decisions: zod_1.z.array(zod_1.z.object({ text: zod_1.z.string(), timestamp: zod_1.z.string() })).optional(),
            topics: zod_1.z.array(zod_1.z.string()).optional(),
            openQuestions: zod_1.z.array(zod_1.z.string()).optional(),
        });
        const parsed = schema.safeParse(req.body ?? {});
        if (!parsed.success) {
            res.status(400).json({ error: parsed.error.message });
            return;
        }
        const updated = await (0, repository_1.updateNotesPartial)(String(req.params.id), parsed.data);
        if (!updated) {
            res.status(404).json({ error: "Notes not found" });
            return;
        }
        res.json({ notes: updated });
    });
    router.post("/meetings/:id/notes/translate", async (req, res) => {
        const rl = rate_limit_1.llmRateLimiter.check(`translate:${getClientIp(req)}`);
        if (!rl.allowed) {
            res.status(429).json({ error: "Rate limit exceeded" });
            return;
        }
        const targetLanguage = String(req.body?.targetLanguage || "").trim();
        if (!targetLanguage) {
            res.status(400).json({ error: "targetLanguage is required" });
            return;
        }
        const existing = await (0, repository_1.getNotesByMeetingId)(String(req.params.id));
        if (!existing) {
            res.status(404).json({ error: "Notes not found" });
            return;
        }
        const llm = (0, llm_1.createLlmProvider)();
        const translated = await llm.translateNotes({
            notes: existing,
            targetLanguage,
        });
        const updated = await (0, repository_1.updateNotesPartial)(String(req.params.id), {
            ...translated,
            language: targetLanguage,
        });
        res.json({ notes: updated });
    });
    router.patch("/action-items/:id", async (req, res) => {
        const schema = zod_1.z.object({
            task: zod_1.z.string().min(1).optional(),
            owner: zod_1.z.string().optional(),
            dueDate: zod_1.z.string().nullable().optional(),
            completed: zod_1.z.boolean().optional(),
        });
        const parsed = schema.safeParse(req.body ?? {});
        if (!parsed.success) {
            res.status(400).json({ error: parsed.error.message });
            return;
        }
        const updated = await (0, repository_1.updateActionItem)(String(req.params.id), parsed.data);
        if (!updated) {
            res.status(404).json({ error: "Action item not found" });
            return;
        }
        res.json({ actionItem: updated });
    });
    router.post("/meetings/:id/share", async (req, res) => {
        const rl = rate_limit_1.shareRateLimiter.check(`share-create:${getClientIp(req)}`);
        if (!rl.allowed) {
            res.status(429).json({ error: "Rate limit exceeded" });
            return;
        }
        try {
            const token = await (0, repository_1.generateOrGetShareToken)(String(req.params.id));
            const baseUrl = process.env.PUBLIC_BASE_URL?.trim() || `${req.protocol}://${req.get("host")}`;
            res.json({
                token,
                sharePath: `/n/${token}`,
                shareUrl: `${baseUrl.replace(/\/$/, "")}/n/${token}`,
            });
        }
        catch {
            res.status(404).json({ error: "Meeting not found" });
        }
    });
    router.delete("/meetings/:id/share", async (req, res) => {
        await (0, repository_1.revokeShareToken)(String(req.params.id));
        res.json({ ok: true, revoked: true });
    });
    router.get("/share/:token", async (req, res) => {
        const rl = rate_limit_1.shareRateLimiter.check(`share-read:${getClientIp(req)}`);
        if (!rl.allowed) {
            res.status(429).json({ error: "Rate limit exceeded" });
            return;
        }
        const meeting = await (0, repository_1.getMeetingByShareToken)(String(req.params.token));
        if (!meeting) {
            res.status(404).json({ error: "Shared notes not found or link was revoked" });
            return;
        }
        const bundle = await (0, repository_1.getFullMeetingBundle)(meeting.id);
        res.setHeader("X-Robots-Tag", "noindex, nofollow");
        res.json(bundle);
    });
    router.post("/meetings/:id/ask", async (req, res) => {
        const rl = rate_limit_1.llmRateLimiter.check(`ask:${getClientIp(req)}`);
        if (!rl.allowed) {
            res.status(429).json({ error: "Rate limit exceeded" });
            return;
        }
        const schema = zod_1.z.object({
            question: zod_1.z.string().min(2).max(500),
            scope: zod_1.z.enum(["single", "all"]).default("single"),
        });
        const parsed = schema.safeParse(req.body ?? {});
        if (!parsed.success) {
            res.status(400).json({ error: parsed.error.message });
            return;
        }
        const meetingId = String(req.params.id);
        const llm = (0, llm_1.createLlmProvider)();
        if (parsed.data.scope === "all") {
            const chunks = await (0, repository_1.searchAllMeetingChunks)(parsed.data.question, 18);
            const result = await llm.askQuestion({
                question: parsed.data.question,
                chunks,
            });
            res.json(result);
            return;
        }
        const meeting = await (0, repository_1.getMeetingById)(meetingId);
        if (!meeting) {
            res.status(404).json({ error: "Meeting not found" });
            return;
        }
        const segments = await (0, repository_1.getTranscriptSegments)(meetingId);
        const chunks = segments
            .filter((s) => s.isFinal)
            .map((s) => ({
            meetingId: meeting.id,
            meetingTitle: meeting.title,
            speakerLabel: s.speakerLabel,
            timestamp: (0, sanitize_1.formatTimestamp)(s.startMs),
            text: s.text,
        }));
        const result = await llm.askQuestion({
            question: parsed.data.question,
            chunks,
        });
        res.json(result);
    });
    router.get("/settings", async (_req, res) => {
        const s = await (0, repository_1.getSettings)();
        res.json({ settings: s });
    });
    router.put("/settings", async (req, res) => {
        const schema = zod_1.z.object({
            webhookUrl: zod_1.z.string().optional(),
            webhookFormat: zod_1.z.enum(["generic", "jira", "azure_devops"]).optional(),
            defaultLanguage: zod_1.z.string().optional(),
            defaultName: zod_1.z.string().optional(),
        });
        const parsed = schema.safeParse(req.body ?? {});
        if (!parsed.success) {
            res.status(400).json({ error: parsed.error.message });
            return;
        }
        const updated = await (0, repository_1.updateSettings)(parsed.data);
        res.json({ settings: updated });
    });
    router.post("/webhooks/test", async (req, res) => {
        const current = await (0, repository_1.getSettings)();
        const url = String(req.body?.webhookUrl || current.webhookUrl || "").trim();
        const format = (req.body?.format || current.webhookFormat || "generic");
        if (!url) {
            res.status(400).json({ error: "Webhook URL is required" });
            return;
        }
        const sampleItem = {
            id: "ai_test_01",
            meetingId: "mtg_test",
            task: "CallNotes webhook connectivity verification",
            owner: "Team Lead",
            dueDate: null,
            timestampMs: 12000,
            timestampLabel: "00:12",
            completed: false,
        };
        const payload = (0, webhooks_1.buildWebhookPayload)(format, {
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
        const meeting = await (0, repository_1.getMeetingById)(meetingId);
        if (!meeting) {
            res.status(404).json({ error: "Meeting not found" });
            return;
        }
        const currentSettings = await (0, repository_1.getSettings)();
        const url = String(req.body?.webhookUrl || currentSettings.webhookUrl || "").trim();
        const format = (req.body?.format || currentSettings.webhookFormat || "generic");
        if (!url) {
            res.status(400).json({ error: "No webhook URL configured. Set one in Settings." });
            return;
        }
        const allItems = await (0, repository_1.getActionItems)(meetingId);
        const targetId = typeof req.body?.actionItemId === "string" ? req.body.actionItemId : null;
        const targets = targetId ? allItems.filter((i) => i.id === targetId) : allItems;
        if (targets.length === 0) {
            res.status(404).json({ error: "No matching action items to send" });
            return;
        }
        const baseUrl = process.env.PUBLIC_BASE_URL?.trim() || `${req.protocol}://${req.get("host")}`;
        const meetingUrl = meeting.shareToken && !meeting.shareRevoked
            ? `${baseUrl.replace(/\/$/, "")}/n/${meeting.shareToken}`
            : undefined;
        const logs = [];
        for (const item of targets) {
            const payload = (0, webhooks_1.buildWebhookPayload)(format, {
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
            const log = await (0, repository_1.recordWebhookLog)({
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
