"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createMeeting = createMeeting;
exports.getMeetingById = getMeetingById;
exports.getMeetingByShareToken = getMeetingByShareToken;
exports.listMeetings = listMeetings;
exports.updateMeeting = updateMeeting;
exports.addTranscriptSegment = addTranscriptSegment;
exports.getTranscriptSegments = getTranscriptSegments;
exports.renameSpeaker = renameSpeaker;
exports.addHighlight = addHighlight;
exports.getHighlights = getHighlights;
exports.getNotesByMeetingId = getNotesByMeetingId;
exports.getActionItems = getActionItems;
exports.saveGeneratedNotes = saveGeneratedNotes;
exports.updateNotesPartial = updateNotesPartial;
exports.updateActionItem = updateActionItem;
exports.generateOrGetShareToken = generateOrGetShareToken;
exports.revokeShareToken = revokeShareToken;
exports.getFullMeetingBundle = getFullMeetingBundle;
exports.getSettings = getSettings;
exports.updateSettings = updateSettings;
exports.recordWebhookLog = recordWebhookLog;
exports.getWebhookLogs = getWebhookLogs;
exports.searchAllMeetingChunks = searchAllMeetingChunks;
const drizzle_orm_1 = require("drizzle-orm");
const index_1 = require("./index");
const schema_1 = require("./schema");
const sanitize_1 = require("../lib/sanitize");
const tokens_1 = require("../lib/tokens");
function parseJsonSafe(raw, fallback) {
    try {
        return JSON.parse(raw);
    }
    catch {
        return fallback;
    }
}
function mapMeeting(row) {
    return {
        id: row.id,
        title: row.title,
        hostName: row.hostName,
        sourceMode: row.sourceMode || "mic",
        language: row.language,
        status: row.status || "recording",
        startedAt: row.startedAt,
        endedAt: row.endedAt ?? null,
        durationMs: row.durationMs,
        audioUrl: row.audioPath ? `/api/meetings/${row.id}/audio` : null,
        shareToken: row.shareToken ?? null,
        shareRevoked: Boolean(row.shareRevoked),
        speakerAliases: parseJsonSafe(row.speakerAliasesJson, {}),
        rollingSummary: row.rollingSummary,
    };
}
function mapSegment(row) {
    return {
        id: row.id,
        meetingId: row.meetingId,
        seq: row.seq,
        speakerId: row.speakerId,
        speakerLabel: row.speakerLabel,
        channel: row.channel,
        text: row.text,
        startMs: row.startMs,
        endMs: row.endMs,
        isFinal: Boolean(row.isFinal),
        confidence: row.confidence,
    };
}
function mapHighlight(row) {
    return {
        id: row.id,
        meetingId: row.meetingId,
        timestampMs: row.timestampMs,
        note: row.note,
        excerpt: row.excerpt,
        segmentId: row.segmentId ?? null,
        createdAt: row.createdAt,
    };
}
function mapActionItem(row) {
    return {
        id: row.id,
        meetingId: row.meetingId,
        task: row.task,
        owner: row.owner,
        dueDate: row.dueDate ?? null,
        timestampMs: row.timestampMs,
        timestampLabel: (0, sanitize_1.formatTimestamp)(row.timestampMs),
        completed: Boolean(row.completed),
    };
}
function mapNotes(row) {
    return {
        id: row.id,
        meetingId: row.meetingId,
        title: row.title,
        summary: parseJsonSafe(row.summaryJson, []),
        decisions: parseJsonSafe(row.decisionsJson, []),
        topics: parseJsonSafe(row.topicsJson, []),
        openQuestions: parseJsonSafe(row.openQuestionsJson, []),
        language: row.language,
        updatedAt: row.updatedAt,
    };
}
function mapWebhookLog(row) {
    return {
        id: row.id,
        meetingId: row.meetingId,
        actionItemId: row.actionItemId ?? null,
        format: row.format || "generic",
        url: row.url,
        statusCode: row.statusCode ?? null,
        success: Boolean(row.success),
        payloadJson: row.payloadJson,
        responseBody: row.responseBody,
        attempts: row.attempts,
        createdAt: row.createdAt,
    };
}
async function createMeeting(input) {
    const db = (0, index_1.getDb)();
    const now = new Date().toISOString();
    const id = input.id || (0, tokens_1.createEntityId)("mtg");
    const hostName = (0, sanitize_1.sanitizeText)(input.hostName || "You") || "You";
    const initialAliases = {
        "ch0-spk0": hostName,
        "spk-you": hostName,
    };
    await db.insert(schema_1.meetings).values({
        id,
        title: (0, sanitize_1.sanitizeText)(input.title || "Live Meeting") || "Live Meeting",
        hostName,
        sourceMode: input.sourceMode || "mic",
        language: input.language || "en",
        status: "recording",
        startedAt: now,
        endedAt: null,
        durationMs: 0,
        audioPath: null,
        shareToken: null,
        shareRevoked: false,
        speakerAliasesJson: JSON.stringify(initialAliases),
        rollingSummary: "",
        createdAt: now,
    });
    const created = await getMeetingById(id);
    if (!created)
        throw new Error("Failed to create meeting");
    return created;
}
async function getMeetingById(id) {
    const db = (0, index_1.getDb)();
    const rows = await db.select().from(schema_1.meetings).where((0, drizzle_orm_1.eq)(schema_1.meetings.id, id)).limit(1);
    return rows[0] ? mapMeeting(rows[0]) : null;
}
async function getMeetingByShareToken(token) {
    const db = (0, index_1.getDb)();
    const rows = await db.select().from(schema_1.meetings).where((0, drizzle_orm_1.eq)(schema_1.meetings.shareToken, token)).limit(1);
    if (!rows[0] || rows[0].shareRevoked)
        return null;
    return mapMeeting(rows[0]);
}
async function listMeetings(searchQuery) {
    const db = (0, index_1.getDb)();
    const allMeetings = await db.select().from(schema_1.meetings).orderBy((0, drizzle_orm_1.desc)(schema_1.meetings.createdAt));
    const allNotes = await db.select().from(schema_1.notes);
    const allSegments = await db.select().from(schema_1.transcriptSegments);
    const allItems = await db.select().from(schema_1.actionItems);
    const allHighlights = await db.select().from(schema_1.highlights);
    const notesByMeeting = new Map(allNotes.map((n) => [n.meetingId, mapNotes(n)]));
    const segsByMeeting = new Map();
    for (const seg of allSegments) {
        const arr = segsByMeeting.get(seg.meetingId) ?? [];
        arr.push(seg);
        segsByMeeting.set(seg.meetingId, arr);
    }
    const itemsCount = new Map();
    for (const item of allItems) {
        itemsCount.set(item.meetingId, (itemsCount.get(item.meetingId) ?? 0) + 1);
    }
    const hlCount = new Map();
    for (const hl of allHighlights) {
        hlCount.set(hl.meetingId, (hlCount.get(hl.meetingId) ?? 0) + 1);
    }
    const q = searchQuery?.trim().toLowerCase() ?? "";
    const mapped = allMeetings.map((m) => {
        const dto = mapMeeting(m);
        const n = notesByMeeting.get(m.id);
        const segs = segsByMeeting.get(m.id) ?? [];
        const preview = n?.summary?.[0] ?? m.rollingSummary ?? segs[0]?.text ?? "";
        return {
            ...dto,
            title: n?.title || dto.title,
            segmentCount: segs.length,
            actionItemCount: itemsCount.get(m.id) ?? 0,
            highlightCount: hlCount.get(m.id) ?? 0,
            summaryPreview: preview,
            _searchHaystack: `${n?.title || dto.title} ${preview} ${segs.map((s) => s.text).join(" ")}`.toLowerCase(),
        };
    });
    const filtered = q ? mapped.filter((m) => m._searchHaystack.includes(q)) : mapped;
    return filtered.map(({ _searchHaystack: _, ...rest }) => rest);
}
async function updateMeeting(id, patch) {
    const db = (0, index_1.getDb)();
    const updateObj = {};
    if (patch.title !== undefined)
        updateObj.title = (0, sanitize_1.sanitizeText)(patch.title);
    if (patch.status !== undefined)
        updateObj.status = patch.status;
    if (patch.endedAt !== undefined)
        updateObj.endedAt = patch.endedAt;
    if (patch.durationMs !== undefined)
        updateObj.durationMs = Math.max(0, Math.floor(patch.durationMs));
    if (patch.audioPath !== undefined)
        updateObj.audioPath = patch.audioPath;
    if (patch.rollingSummary !== undefined)
        updateObj.rollingSummary = patch.rollingSummary;
    if (patch.language !== undefined)
        updateObj.language = patch.language;
    if (Object.keys(updateObj).length > 0) {
        await db.update(schema_1.meetings).set(updateObj).where((0, drizzle_orm_1.eq)(schema_1.meetings.id, id));
    }
    return getMeetingById(id);
}
async function addTranscriptSegment(input) {
    const db = (0, index_1.getDb)();
    const meeting = await getMeetingById(input.meetingId);
    const resolvedLabel = meeting?.speakerAliases[input.speakerId] || (0, sanitize_1.sanitizeText)(input.speakerLabel) || "Speaker";
    const id = input.id || (0, tokens_1.createEntityId)("seg");
    const now = new Date().toISOString();
    const cleanText = (0, sanitize_1.sanitizeText)(input.text);
    await db.insert(schema_1.transcriptSegments).values({
        id,
        meetingId: input.meetingId,
        seq: input.seq,
        speakerId: input.speakerId,
        speakerLabel: resolvedLabel,
        channel: input.channel,
        text: cleanText,
        startMs: Math.max(0, Math.floor(input.startMs)),
        endMs: Math.max(0, Math.floor(input.endMs)),
        isFinal: input.isFinal,
        confidence: input.confidence ?? 1,
        createdAt: now,
    });
    return {
        id,
        meetingId: input.meetingId,
        seq: input.seq,
        speakerId: input.speakerId,
        speakerLabel: resolvedLabel,
        channel: input.channel,
        text: cleanText,
        startMs: Math.max(0, Math.floor(input.startMs)),
        endMs: Math.max(0, Math.floor(input.endMs)),
        isFinal: input.isFinal,
        confidence: input.confidence ?? 1,
    };
}
async function getTranscriptSegments(meetingId) {
    const db = (0, index_1.getDb)();
    const rows = await db
        .select()
        .from(schema_1.transcriptSegments)
        .where((0, drizzle_orm_1.eq)(schema_1.transcriptSegments.meetingId, meetingId))
        .orderBy((0, drizzle_orm_1.asc)(schema_1.transcriptSegments.startMs), (0, drizzle_orm_1.asc)(schema_1.transcriptSegments.seq));
    return rows.map(mapSegment);
}
async function renameSpeaker(meetingId, speakerId, newLabel) {
    const db = (0, index_1.getDb)();
    const cleanNew = (0, sanitize_1.sanitizeText)(newLabel).slice(0, 48);
    if (!cleanNew) {
        throw new Error("Speaker name cannot be empty");
    }
    const meeting = await getMeetingById(meetingId);
    if (!meeting)
        throw new Error("Meeting not found");
    const existingSegs = await getTranscriptSegments(meetingId);
    const oldLabels = new Set();
    for (const s of existingSegs) {
        if (s.speakerId === speakerId)
            oldLabels.add(s.speakerLabel);
    }
    if (meeting.speakerAliases[speakerId]) {
        oldLabels.add(meeting.speakerAliases[speakerId]);
    }
    const updatedAliases = { ...meeting.speakerAliases, [speakerId]: cleanNew };
    await db
        .update(schema_1.meetings)
        .set({ speakerAliasesJson: JSON.stringify(updatedAliases) })
        .where((0, drizzle_orm_1.eq)(schema_1.meetings.id, meetingId));
    // Update all existing transcript segments for this speakerId
    for (const seg of existingSegs) {
        if (seg.speakerId === speakerId) {
            await db
                .update(schema_1.transcriptSegments)
                .set({ speakerLabel: cleanNew })
                .where((0, drizzle_orm_1.eq)(schema_1.transcriptSegments.id, seg.id));
        }
    }
    // Retroactively update notes (summary, decisions, openQuestions) and actionItems owners
    const existingNotes = await getNotesByMeetingId(meetingId);
    if (existingNotes) {
        let summary = existingNotes.summary;
        let decisions = existingNotes.decisions;
        let openQuestions = existingNotes.openQuestions;
        for (const oldName of oldLabels) {
            summary = summary.map((b) => (0, sanitize_1.replaceSpeakerNameInText)(b, oldName, cleanNew));
            decisions = decisions.map((d) => ({
                ...d,
                text: (0, sanitize_1.replaceSpeakerNameInText)(d.text, oldName, cleanNew),
            }));
            openQuestions = openQuestions.map((q) => (0, sanitize_1.replaceSpeakerNameInText)(q, oldName, cleanNew));
        }
        await db
            .update(schema_1.notes)
            .set({
            summaryJson: JSON.stringify(summary),
            decisionsJson: JSON.stringify(decisions),
            openQuestionsJson: JSON.stringify(openQuestions),
            updatedAt: new Date().toISOString(),
        })
            .where((0, drizzle_orm_1.eq)(schema_1.notes.meetingId, meetingId));
    }
    const items = await getActionItems(meetingId);
    for (const item of items) {
        let updatedOwner = item.owner;
        let updatedTask = item.task;
        for (const oldName of oldLabels) {
            if (updatedOwner.toLowerCase() === oldName.toLowerCase()) {
                updatedOwner = cleanNew;
            }
            updatedTask = (0, sanitize_1.replaceSpeakerNameInText)(updatedTask, oldName, cleanNew);
        }
        if (updatedOwner !== item.owner || updatedTask !== item.task) {
            await db
                .update(schema_1.actionItems)
                .set({ owner: updatedOwner, task: updatedTask })
                .where((0, drizzle_orm_1.eq)(schema_1.actionItems.id, item.id));
        }
    }
    return {
        speakerAliases: updatedAliases,
        segments: await getTranscriptSegments(meetingId),
        notes: await getNotesByMeetingId(meetingId),
        actionItems: await getActionItems(meetingId),
    };
}
async function addHighlight(input) {
    const db = (0, index_1.getDb)();
    const id = (0, tokens_1.createEntityId)("hl");
    const now = new Date().toISOString();
    const cleanNote = (0, sanitize_1.sanitizeText)(input.note || "");
    let excerpt = (0, sanitize_1.sanitizeText)(input.excerpt || "");
    let segmentId = input.segmentId ?? null;
    if (!excerpt) {
        const segs = await getTranscriptSegments(input.meetingId);
        const nearby = segs
            .filter((s) => Math.abs(s.startMs - input.timestampMs) <= 15000 || s.startMs <= input.timestampMs)
            .slice(-2);
        if (nearby.length > 0) {
            excerpt = nearby.map((s) => `${s.speakerLabel}: ${s.text}`).join(" ");
            segmentId = segmentId ?? nearby[nearby.length - 1].id;
        }
    }
    await db.insert(schema_1.highlights).values({
        id,
        meetingId: input.meetingId,
        timestampMs: Math.max(0, Math.floor(input.timestampMs)),
        note: cleanNote,
        excerpt,
        segmentId,
        createdAt: now,
    });
    return {
        id,
        meetingId: input.meetingId,
        timestampMs: Math.max(0, Math.floor(input.timestampMs)),
        note: cleanNote,
        excerpt,
        segmentId,
        createdAt: now,
    };
}
async function getHighlights(meetingId) {
    const db = (0, index_1.getDb)();
    const rows = await db
        .select()
        .from(schema_1.highlights)
        .where((0, drizzle_orm_1.eq)(schema_1.highlights.meetingId, meetingId))
        .orderBy((0, drizzle_orm_1.asc)(schema_1.highlights.timestampMs));
    return rows.map(mapHighlight);
}
async function getNotesByMeetingId(meetingId) {
    const db = (0, index_1.getDb)();
    const rows = await db.select().from(schema_1.notes).where((0, drizzle_orm_1.eq)(schema_1.notes.meetingId, meetingId)).limit(1);
    return rows[0] ? mapNotes(rows[0]) : null;
}
async function getActionItems(meetingId) {
    const db = (0, index_1.getDb)();
    const rows = await db
        .select()
        .from(schema_1.actionItems)
        .where((0, drizzle_orm_1.eq)(schema_1.actionItems.meetingId, meetingId))
        .orderBy((0, drizzle_orm_1.asc)(schema_1.actionItems.timestampMs));
    return rows.map(mapActionItem);
}
async function saveGeneratedNotes(meetingId, generated, language = "en") {
    const db = (0, index_1.getDb)();
    const now = new Date().toISOString();
    const existing = await getNotesByMeetingId(meetingId);
    const title = (0, sanitize_1.sanitizeText)(generated.title) || "Meeting Notes";
    const summary = generated.summary.map((s) => (0, sanitize_1.sanitizeText)(s)).filter(Boolean);
    const decisions = generated.decisions.map((d) => ({
        text: (0, sanitize_1.sanitizeText)(d.text),
        timestamp: (0, sanitize_1.sanitizeText)(d.timestamp),
    }));
    const topics = generated.topics.map((t) => (0, sanitize_1.sanitizeText)(t)).filter(Boolean);
    const openQuestions = generated.openQuestions.map((q) => (0, sanitize_1.sanitizeText)(q)).filter(Boolean);
    if (existing) {
        await db
            .update(schema_1.notes)
            .set({
            title,
            summaryJson: JSON.stringify(summary),
            decisionsJson: JSON.stringify(decisions),
            topicsJson: JSON.stringify(topics),
            openQuestionsJson: JSON.stringify(openQuestions),
            language,
            rawJson: JSON.stringify(generated),
            updatedAt: now,
        })
            .where((0, drizzle_orm_1.eq)(schema_1.notes.meetingId, meetingId));
    }
    else {
        await db.insert(schema_1.notes).values({
            id: (0, tokens_1.createEntityId)("note"),
            meetingId,
            title,
            summaryJson: JSON.stringify(summary),
            decisionsJson: JSON.stringify(decisions),
            topicsJson: JSON.stringify(topics),
            openQuestionsJson: JSON.stringify(openQuestions),
            language,
            rawJson: JSON.stringify(generated),
            updatedAt: now,
        });
    }
    // Replace action items cleanly
    await db.delete(schema_1.actionItems).where((0, drizzle_orm_1.eq)(schema_1.actionItems.meetingId, meetingId));
    for (const item of generated.actionItems) {
        await db.insert(schema_1.actionItems).values({
            id: (0, tokens_1.createEntityId)("ai"),
            meetingId,
            task: (0, sanitize_1.sanitizeText)(item.task),
            owner: (0, sanitize_1.sanitizeText)(item.owner || "Unassigned") || "Unassigned",
            dueDate: item.dueDate ? (0, sanitize_1.sanitizeText)(item.dueDate) : null,
            timestampMs: (0, sanitize_1.parseTimestampToMs)(item.timestamp),
            completed: false,
            createdAt: now,
        });
    }
    await db
        .update(schema_1.meetings)
        .set({ title, status: "ready" })
        .where((0, drizzle_orm_1.eq)(schema_1.meetings.id, meetingId));
    const savedNotes = await getNotesByMeetingId(meetingId);
    if (!savedNotes)
        throw new Error("Failed to persist notes");
    return {
        notes: savedNotes,
        actionItems: await getActionItems(meetingId),
    };
}
async function updateNotesPartial(meetingId, patch) {
    const db = (0, index_1.getDb)();
    const existing = await getNotesByMeetingId(meetingId);
    if (!existing)
        return null;
    const updateObj = {
        updatedAt: new Date().toISOString(),
    };
    if (patch.title !== undefined) {
        const cleanTitle = (0, sanitize_1.sanitizeText)(patch.title);
        updateObj.title = cleanTitle;
        await db.update(schema_1.meetings).set({ title: cleanTitle }).where((0, drizzle_orm_1.eq)(schema_1.meetings.id, meetingId));
    }
    if (patch.summary !== undefined) {
        updateObj.summaryJson = JSON.stringify(patch.summary.map((s) => (0, sanitize_1.sanitizeText)(s)).filter(Boolean));
    }
    if (patch.decisions !== undefined) {
        updateObj.decisionsJson = JSON.stringify(patch.decisions.map((d) => ({
            text: (0, sanitize_1.sanitizeText)(d.text),
            timestamp: (0, sanitize_1.sanitizeText)(d.timestamp),
        })));
    }
    if (patch.topics !== undefined) {
        updateObj.topicsJson = JSON.stringify(patch.topics.map((t) => (0, sanitize_1.sanitizeText)(t)).filter(Boolean));
    }
    if (patch.openQuestions !== undefined) {
        updateObj.openQuestionsJson = JSON.stringify(patch.openQuestions.map((q) => (0, sanitize_1.sanitizeText)(q)).filter(Boolean));
    }
    if (patch.language !== undefined) {
        updateObj.language = patch.language;
    }
    await db.update(schema_1.notes).set(updateObj).where((0, drizzle_orm_1.eq)(schema_1.notes.meetingId, meetingId));
    return getNotesByMeetingId(meetingId);
}
async function updateActionItem(actionItemId, patch) {
    const db = (0, index_1.getDb)();
    const updateObj = {};
    if (patch.task !== undefined)
        updateObj.task = (0, sanitize_1.sanitizeText)(patch.task);
    if (patch.owner !== undefined)
        updateObj.owner = (0, sanitize_1.sanitizeText)(patch.owner) || "Unassigned";
    if (patch.dueDate !== undefined)
        updateObj.dueDate = patch.dueDate ? (0, sanitize_1.sanitizeText)(patch.dueDate) : null;
    if (patch.completed !== undefined)
        updateObj.completed = patch.completed;
    if (Object.keys(updateObj).length > 0) {
        await db.update(schema_1.actionItems).set(updateObj).where((0, drizzle_orm_1.eq)(schema_1.actionItems.id, actionItemId));
    }
    const rows = await db.select().from(schema_1.actionItems).where((0, drizzle_orm_1.eq)(schema_1.actionItems.id, actionItemId)).limit(1);
    return rows[0] ? mapActionItem(rows[0]) : null;
}
async function generateOrGetShareToken(meetingId) {
    const db = (0, index_1.getDb)();
    const meeting = await getMeetingById(meetingId);
    if (!meeting)
        throw new Error("Meeting not found");
    if (meeting.shareToken && !meeting.shareRevoked) {
        return meeting.shareToken;
    }
    const token = (0, tokens_1.createShareToken)(24);
    await db
        .update(schema_1.meetings)
        .set({ shareToken: token, shareRevoked: false })
        .where((0, drizzle_orm_1.eq)(schema_1.meetings.id, meetingId));
    return token;
}
async function revokeShareToken(meetingId) {
    const db = (0, index_1.getDb)();
    await db
        .update(schema_1.meetings)
        .set({ shareRevoked: true })
        .where((0, drizzle_orm_1.eq)(schema_1.meetings.id, meetingId));
}
async function getFullMeetingBundle(meetingId) {
    const meeting = await getMeetingById(meetingId);
    if (!meeting)
        return null;
    const [segments, meetingHighlights, meetingNotes, items, logs] = await Promise.all([
        getTranscriptSegments(meetingId),
        getHighlights(meetingId),
        getNotesByMeetingId(meetingId),
        getActionItems(meetingId),
        getWebhookLogs(meetingId),
    ]);
    return {
        meeting,
        segments,
        highlights: meetingHighlights,
        notes: meetingNotes,
        actionItems: items,
        webhookLogs: logs,
    };
}
async function getSettings() {
    const db = (0, index_1.getDb)();
    const rows = await db.select().from(schema_1.settings).where((0, drizzle_orm_1.eq)(schema_1.settings.id, "default")).limit(1);
    if (rows[0]) {
        return {
            webhookUrl: rows[0].webhookUrl,
            webhookFormat: rows[0].webhookFormat || "generic",
            defaultLanguage: rows[0].defaultLanguage,
            defaultName: rows[0].defaultName,
            updatedAt: rows[0].updatedAt,
        };
    }
    const now = new Date().toISOString();
    const defaults = {
        id: "default",
        webhookUrl: process.env.WEBHOOK_URL?.trim() || "",
        webhookFormat: "generic",
        defaultLanguage: "en",
        defaultName: "You",
        updatedAt: now,
    };
    await db.insert(schema_1.settings).values(defaults);
    return {
        webhookUrl: defaults.webhookUrl,
        webhookFormat: defaults.webhookFormat,
        defaultLanguage: defaults.defaultLanguage,
        defaultName: defaults.defaultName,
        updatedAt: defaults.updatedAt,
    };
}
async function updateSettings(patch) {
    const db = (0, index_1.getDb)();
    await getSettings();
    const updateObj = { updatedAt: new Date().toISOString() };
    if (patch.webhookUrl !== undefined)
        updateObj.webhookUrl = patch.webhookUrl.trim();
    if (patch.webhookFormat !== undefined)
        updateObj.webhookFormat = patch.webhookFormat;
    if (patch.defaultLanguage !== undefined)
        updateObj.defaultLanguage = patch.defaultLanguage;
    if (patch.defaultName !== undefined)
        updateObj.defaultName = (0, sanitize_1.sanitizeText)(patch.defaultName) || "You";
    await db.update(schema_1.settings).set(updateObj).where((0, drizzle_orm_1.eq)(schema_1.settings.id, "default"));
    return getSettings();
}
async function recordWebhookLog(input) {
    const db = (0, index_1.getDb)();
    const id = (0, tokens_1.createEntityId)("wh");
    const now = new Date().toISOString();
    await db.insert(schema_1.webhookLogs).values({
        id,
        meetingId: input.meetingId,
        actionItemId: input.actionItemId ?? null,
        format: input.format,
        url: input.url,
        statusCode: input.statusCode,
        success: input.success,
        payloadJson: input.payloadJson,
        responseBody: input.responseBody.slice(0, 2000),
        attempts: input.attempts,
        createdAt: now,
    });
    return {
        id,
        meetingId: input.meetingId,
        actionItemId: input.actionItemId ?? null,
        format: input.format,
        url: input.url,
        statusCode: input.statusCode,
        success: input.success,
        payloadJson: input.payloadJson,
        responseBody: input.responseBody.slice(0, 2000),
        attempts: input.attempts,
        createdAt: now,
    };
}
async function getWebhookLogs(meetingId) {
    const db = (0, index_1.getDb)();
    const rows = await db
        .select()
        .from(schema_1.webhookLogs)
        .where((0, drizzle_orm_1.eq)(schema_1.webhookLogs.meetingId, meetingId))
        .orderBy((0, drizzle_orm_1.desc)(schema_1.webhookLogs.createdAt));
    return rows.map(mapWebhookLog);
}
/**
 * Retrieves relevant transcript chunks across all past meetings for multi-meeting Q&A.
 */
async function searchAllMeetingChunks(query, limit = 18) {
    const db = (0, index_1.getDb)();
    const allMeetings = await db.select().from(schema_1.meetings);
    const meetingMap = new Map(allMeetings.map((m) => [m.id, mapMeeting(m)]));
    const allSegments = await db
        .select()
        .from(schema_1.transcriptSegments)
        .orderBy((0, drizzle_orm_1.asc)(schema_1.transcriptSegments.meetingId), (0, drizzle_orm_1.asc)(schema_1.transcriptSegments.startMs));
    const terms = query
        .toLowerCase()
        .split(/[^a-z0-9\u0900-\u097f]+/i)
        .filter((t) => t.length >= 2);
    const scored = allSegments
        .filter((s) => s.isFinal)
        .map((s) => {
        const lower = s.text.toLowerCase();
        let score = 0;
        for (const term of terms) {
            if (lower.includes(term))
                score += 2;
        }
        const m = meetingMap.get(s.meetingId);
        if (m && terms.some((t) => m.title.toLowerCase().includes(t))) {
            score += 1;
        }
        return {
            meetingId: s.meetingId,
            meetingTitle: m?.title ?? "Meeting",
            speakerLabel: s.speakerLabel,
            startMs: s.startMs,
            timestamp: (0, sanitize_1.formatTimestamp)(s.startMs),
            text: s.text,
            score,
        };
    })
        .filter((c) => (terms.length > 0 ? c.score > 0 : true))
        .sort((a, b) => b.score - a.score || a.startMs - b.startMs)
        .slice(0, limit);
    // Fallback to most recent segments if no exact term match
    if (scored.length === 0) {
        return allSegments
            .filter((s) => s.isFinal)
            .slice(-limit)
            .map((s) => ({
            meetingId: s.meetingId,
            meetingTitle: meetingMap.get(s.meetingId)?.title ?? "Meeting",
            speakerLabel: s.speakerLabel,
            startMs: s.startMs,
            timestamp: (0, sanitize_1.formatTimestamp)(s.startMs),
            text: s.text,
            score: 0,
        }));
    }
    return scored;
}
