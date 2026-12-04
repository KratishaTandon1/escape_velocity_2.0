import { asc, desc, eq } from "drizzle-orm";
import { getDb } from "./index";
import {
  actionItems,
  highlights,
  meetings,
  notes,
  settings,
  transcriptSegments,
  webhookLogs,
} from "./schema";
import {
  formatTimestamp,
  parseTimestampToMs,
  replaceSpeakerNameInText,
  sanitizeText,
} from "../lib/sanitize";
import { createEntityId, createShareToken } from "../lib/tokens";
import type {
  ActionItemDTO,
  GeneratedNotes,
  HighlightDTO,
  MeetingDTO,
  NotesDTO,
  SourceMode,
  TranscriptSegmentDTO,
  WebhookFormat,
  WebhookLogDTO,
} from "../lib/types";

function parseJsonSafe<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function mapMeeting(row: typeof meetings.$inferSelect): MeetingDTO {
  return {
    id: row.id,
    title: row.title,
    hostName: row.hostName,
    sourceMode: (row.sourceMode as SourceMode) || "mic",
    language: row.language,
    status: (row.status as MeetingDTO["status"]) || "recording",
    startedAt: row.startedAt,
    endedAt: row.endedAt ?? null,
    durationMs: row.durationMs,
    audioUrl: row.audioPath ? `/api/meetings/${row.id}/audio` : null,
    shareToken: row.shareToken ?? null,
    shareRevoked: Boolean(row.shareRevoked),
    speakerAliases: parseJsonSafe<Record<string, string>>(row.speakerAliasesJson, {}),
    rollingSummary: row.rollingSummary,
  };
}

function mapSegment(row: typeof transcriptSegments.$inferSelect): TranscriptSegmentDTO {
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

function mapHighlight(row: typeof highlights.$inferSelect): HighlightDTO {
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

function mapActionItem(row: typeof actionItems.$inferSelect): ActionItemDTO {
  return {
    id: row.id,
    meetingId: row.meetingId,
    task: row.task,
    owner: row.owner,
    dueDate: row.dueDate ?? null,
    timestampMs: row.timestampMs,
    timestampLabel: formatTimestamp(row.timestampMs),
    completed: Boolean(row.completed),
  };
}

function mapNotes(row: typeof notes.$inferSelect): NotesDTO {
  return {
    id: row.id,
    meetingId: row.meetingId,
    title: row.title,
    summary: parseJsonSafe<string[]>(row.summaryJson, []),
    decisions: parseJsonSafe<NotesDTO["decisions"]>(row.decisionsJson, []),
    topics: parseJsonSafe<string[]>(row.topicsJson, []),
    openQuestions: parseJsonSafe<string[]>(row.openQuestionsJson, []),
    language: row.language,
    updatedAt: row.updatedAt,
  };
}

function mapWebhookLog(row: typeof webhookLogs.$inferSelect): WebhookLogDTO {
  return {
    id: row.id,
    meetingId: row.meetingId,
    actionItemId: row.actionItemId ?? null,
    format: (row.format as WebhookFormat) || "generic",
    url: row.url,
    statusCode: row.statusCode ?? null,
    success: Boolean(row.success),
    payloadJson: row.payloadJson,
    responseBody: row.responseBody,
    attempts: row.attempts,
    createdAt: row.createdAt,
  };
}

export async function createMeeting(input: {
  id?: string;
  title?: string;
  hostName?: string;
  sourceMode?: SourceMode;
  language?: string;
}): Promise<MeetingDTO> {
  const db = getDb();
  const now = new Date().toISOString();
  const id = input.id || createEntityId("mtg");
  const hostName = sanitizeText(input.hostName || "You") || "You";
  const initialAliases: Record<string, string> = {
    "ch0-spk0": hostName,
    "spk-you": hostName,
  };

  await db.insert(meetings).values({
    id,
    title: sanitizeText(input.title || "Live Meeting") || "Live Meeting",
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
  if (!created) throw new Error("Failed to create meeting");
  return created;
}

export async function getMeetingById(id: string): Promise<MeetingDTO | null> {
  const db = getDb();
  const rows = await db.select().from(meetings).where(eq(meetings.id, id)).limit(1);
  return rows[0] ? mapMeeting(rows[0]) : null;
}

export async function getMeetingByShareToken(token: string): Promise<MeetingDTO | null> {
  const db = getDb();
  const rows = await db.select().from(meetings).where(eq(meetings.shareToken, token)).limit(1);
  if (!rows[0] || rows[0].shareRevoked) return null;
  return mapMeeting(rows[0]);
}

export async function listMeetings(searchQuery?: string): Promise<
  Array<
    MeetingDTO & {
      segmentCount: number;
      actionItemCount: number;
      highlightCount: number;
      summaryPreview: string;
    }
  >
> {
  const db = getDb();
  const allMeetings = await db.select().from(meetings).orderBy(desc(meetings.createdAt));
  const allNotes = await db.select().from(notes);
  const allSegments = await db.select().from(transcriptSegments);
  const allItems = await db.select().from(actionItems);
  const allHighlights = await db.select().from(highlights);

  const notesByMeeting = new Map(allNotes.map((n) => [n.meetingId, mapNotes(n)]));
  const segsByMeeting = new Map<string, typeof allSegments>();
  for (const seg of allSegments) {
    const arr = segsByMeeting.get(seg.meetingId) ?? [];
    arr.push(seg);
    segsByMeeting.set(seg.meetingId, arr);
  }
  const itemsCount = new Map<string, number>();
  for (const item of allItems) {
    itemsCount.set(item.meetingId, (itemsCount.get(item.meetingId) ?? 0) + 1);
  }
  const hlCount = new Map<string, number>();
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

export async function updateMeeting(
  id: string,
  patch: Partial<{
    title: string;
    status: MeetingDTO["status"];
    endedAt: string | null;
    durationMs: number;
    audioPath: string | null;
    rollingSummary: string;
    language: string;
  }>
): Promise<MeetingDTO | null> {
  const db = getDb();
  const updateObj: Record<string, unknown> = {};
  if (patch.title !== undefined) updateObj.title = sanitizeText(patch.title);
  if (patch.status !== undefined) updateObj.status = patch.status;
  if (patch.endedAt !== undefined) updateObj.endedAt = patch.endedAt;
  if (patch.durationMs !== undefined) updateObj.durationMs = Math.max(0, Math.floor(patch.durationMs));
  if (patch.audioPath !== undefined) updateObj.audioPath = patch.audioPath;
  if (patch.rollingSummary !== undefined) updateObj.rollingSummary = patch.rollingSummary;
  if (patch.language !== undefined) updateObj.language = patch.language;

  if (Object.keys(updateObj).length > 0) {
    await db.update(meetings).set(updateObj).where(eq(meetings.id, id));
  }
  return getMeetingById(id);
}

export async function addTranscriptSegment(input: {
  id?: string;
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
}): Promise<TranscriptSegmentDTO> {
  const db = getDb();
  const meeting = await getMeetingById(input.meetingId);
  const resolvedLabel =
    meeting?.speakerAliases[input.speakerId] || sanitizeText(input.speakerLabel) || "Speaker";
  const id = input.id || createEntityId("seg");
  const now = new Date().toISOString();
  const cleanText = sanitizeText(input.text);

  await db.insert(transcriptSegments).values({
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

export async function getTranscriptSegments(meetingId: string): Promise<TranscriptSegmentDTO[]> {
  const db = getDb();
  const rows = await db
    .select()
    .from(transcriptSegments)
    .where(eq(transcriptSegments.meetingId, meetingId))
    .orderBy(asc(transcriptSegments.startMs), asc(transcriptSegments.seq));
  return rows.map(mapSegment);
}

export async function renameSpeaker(
  meetingId: string,
  speakerId: string,
  newLabel: string
): Promise<{
  speakerAliases: Record<string, string>;
  segments: TranscriptSegmentDTO[];
  notes: NotesDTO | null;
  actionItems: ActionItemDTO[];
}> {
  const db = getDb();
  const cleanNew = sanitizeText(newLabel).slice(0, 48);
  if (!cleanNew) {
    throw new Error("Speaker name cannot be empty");
  }

  const meeting = await getMeetingById(meetingId);
  if (!meeting) throw new Error("Meeting not found");

  const existingSegs = await getTranscriptSegments(meetingId);
  const oldLabels = new Set<string>();
  for (const s of existingSegs) {
    if (s.speakerId === speakerId) oldLabels.add(s.speakerLabel);
  }
  if (meeting.speakerAliases[speakerId]) {
    oldLabels.add(meeting.speakerAliases[speakerId]);
  }

  const updatedAliases = { ...meeting.speakerAliases, [speakerId]: cleanNew };

  await db
    .update(meetings)
    .set({ speakerAliasesJson: JSON.stringify(updatedAliases) })
    .where(eq(meetings.id, meetingId));

  // Update all existing transcript segments for this speakerId
  for (const seg of existingSegs) {
    if (seg.speakerId === speakerId) {
      await db
        .update(transcriptSegments)
        .set({ speakerLabel: cleanNew })
        .where(eq(transcriptSegments.id, seg.id));
    }
  }

  // Retroactively update notes (summary, decisions, openQuestions) and actionItems owners
  const existingNotes = await getNotesByMeetingId(meetingId);
  if (existingNotes) {
    let summary = existingNotes.summary;
    let decisions = existingNotes.decisions;
    let openQuestions = existingNotes.openQuestions;
    for (const oldName of oldLabels) {
      summary = summary.map((b) => replaceSpeakerNameInText(b, oldName, cleanNew));
      decisions = decisions.map((d) => ({
        ...d,
        text: replaceSpeakerNameInText(d.text, oldName, cleanNew),
      }));
      openQuestions = openQuestions.map((q) => replaceSpeakerNameInText(q, oldName, cleanNew));
    }
    await db
      .update(notes)
      .set({
        summaryJson: JSON.stringify(summary),
        decisionsJson: JSON.stringify(decisions),
        openQuestionsJson: JSON.stringify(openQuestions),
        updatedAt: new Date().toISOString(),
      })
      .where(eq(notes.meetingId, meetingId));
  }

  const items = await getActionItems(meetingId);
  for (const item of items) {
    let updatedOwner = item.owner;
    let updatedTask = item.task;
    for (const oldName of oldLabels) {
      if (updatedOwner.toLowerCase() === oldName.toLowerCase()) {
        updatedOwner = cleanNew;
      }
      updatedTask = replaceSpeakerNameInText(updatedTask, oldName, cleanNew);
    }
    if (updatedOwner !== item.owner || updatedTask !== item.task) {
      await db
        .update(actionItems)
        .set({ owner: updatedOwner, task: updatedTask })
        .where(eq(actionItems.id, item.id));
    }
  }

  return {
    speakerAliases: updatedAliases,
    segments: await getTranscriptSegments(meetingId),
    notes: await getNotesByMeetingId(meetingId),
    actionItems: await getActionItems(meetingId),
  };
}

export async function addHighlight(input: {
  meetingId: string;
  timestampMs: number;
  note?: string;
  excerpt?: string;
  segmentId?: string | null;
}): Promise<HighlightDTO> {
  const db = getDb();
  const id = createEntityId("hl");
  const now = new Date().toISOString();
  const cleanNote = sanitizeText(input.note || "");
  let excerpt = sanitizeText(input.excerpt || "");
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

  await db.insert(highlights).values({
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

export async function getHighlights(meetingId: string): Promise<HighlightDTO[]> {
  const db = getDb();
  const rows = await db
    .select()
    .from(highlights)
    .where(eq(highlights.meetingId, meetingId))
    .orderBy(asc(highlights.timestampMs));
  return rows.map(mapHighlight);
}

export async function getNotesByMeetingId(meetingId: string): Promise<NotesDTO | null> {
  const db = getDb();
  const rows = await db.select().from(notes).where(eq(notes.meetingId, meetingId)).limit(1);
  return rows[0] ? mapNotes(rows[0]) : null;
}

export async function getActionItems(meetingId: string): Promise<ActionItemDTO[]> {
  const db = getDb();
  const rows = await db
    .select()
    .from(actionItems)
    .where(eq(actionItems.meetingId, meetingId))
    .orderBy(asc(actionItems.timestampMs));
  return rows.map(mapActionItem);
}

export async function saveGeneratedNotes(
  meetingId: string,
  generated: GeneratedNotes,
  language = "en"
): Promise<{ notes: NotesDTO; actionItems: ActionItemDTO[] }> {
  const db = getDb();
  const now = new Date().toISOString();
  const existing = await getNotesByMeetingId(meetingId);
  const title = sanitizeText(generated.title) || "Meeting Notes";
  const summary = generated.summary.map((s) => sanitizeText(s)).filter(Boolean);
  const decisions = generated.decisions.map((d) => ({
    text: sanitizeText(d.text),
    timestamp: sanitizeText(d.timestamp),
  }));
  const topics = generated.topics.map((t) => sanitizeText(t)).filter(Boolean);
  const openQuestions = generated.openQuestions.map((q) => sanitizeText(q)).filter(Boolean);

  if (existing) {
    await db
      .update(notes)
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
      .where(eq(notes.meetingId, meetingId));
  } else {
    await db.insert(notes).values({
      id: createEntityId("note"),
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
  await db.delete(actionItems).where(eq(actionItems.meetingId, meetingId));
  for (const item of generated.actionItems) {
    await db.insert(actionItems).values({
      id: createEntityId("ai"),
      meetingId,
      task: sanitizeText(item.task),
      owner: sanitizeText(item.owner || "Unassigned") || "Unassigned",
      dueDate: item.dueDate ? sanitizeText(item.dueDate) : null,
      timestampMs: parseTimestampToMs(item.timestamp),
      completed: false,
      createdAt: now,
    });
  }

  await db
    .update(meetings)
    .set({ title, status: "ready" })
    .where(eq(meetings.id, meetingId));

  const savedNotes = await getNotesByMeetingId(meetingId);
  if (!savedNotes) throw new Error("Failed to persist notes");
  return {
    notes: savedNotes,
    actionItems: await getActionItems(meetingId),
  };
}

export async function updateNotesPartial(
  meetingId: string,
  patch: Partial<{
    title: string;
    summary: string[];
    decisions: NotesDTO["decisions"];
    topics: string[];
    openQuestions: string[];
    language: string;
  }>
): Promise<NotesDTO | null> {
  const db = getDb();
  const existing = await getNotesByMeetingId(meetingId);
  if (!existing) return null;

  const updateObj: Record<string, unknown> = {
    updatedAt: new Date().toISOString(),
  };
  if (patch.title !== undefined) {
    const cleanTitle = sanitizeText(patch.title);
    updateObj.title = cleanTitle;
    await db.update(meetings).set({ title: cleanTitle }).where(eq(meetings.id, meetingId));
  }
  if (patch.summary !== undefined) {
    updateObj.summaryJson = JSON.stringify(patch.summary.map((s) => sanitizeText(s)).filter(Boolean));
  }
  if (patch.decisions !== undefined) {
    updateObj.decisionsJson = JSON.stringify(
      patch.decisions.map((d) => ({
        text: sanitizeText(d.text),
        timestamp: sanitizeText(d.timestamp),
      }))
    );
  }
  if (patch.topics !== undefined) {
    updateObj.topicsJson = JSON.stringify(patch.topics.map((t) => sanitizeText(t)).filter(Boolean));
  }
  if (patch.openQuestions !== undefined) {
    updateObj.openQuestionsJson = JSON.stringify(
      patch.openQuestions.map((q) => sanitizeText(q)).filter(Boolean)
    );
  }
  if (patch.language !== undefined) {
    updateObj.language = patch.language;
  }

  await db.update(notes).set(updateObj).where(eq(notes.meetingId, meetingId));
  return getNotesByMeetingId(meetingId);
}

export async function updateActionItem(
  actionItemId: string,
  patch: Partial<{ task: string; owner: string; dueDate: string | null; completed: boolean }>
): Promise<ActionItemDTO | null> {
  const db = getDb();
  const updateObj: Record<string, unknown> = {};
  if (patch.task !== undefined) updateObj.task = sanitizeText(patch.task);
  if (patch.owner !== undefined) updateObj.owner = sanitizeText(patch.owner) || "Unassigned";
  if (patch.dueDate !== undefined) updateObj.dueDate = patch.dueDate ? sanitizeText(patch.dueDate) : null;
  if (patch.completed !== undefined) updateObj.completed = patch.completed;

  if (Object.keys(updateObj).length > 0) {
    await db.update(actionItems).set(updateObj).where(eq(actionItems.id, actionItemId));
  }
  const rows = await db.select().from(actionItems).where(eq(actionItems.id, actionItemId)).limit(1);
  return rows[0] ? mapActionItem(rows[0]) : null;
}

export async function generateOrGetShareToken(meetingId: string): Promise<string> {
  const db = getDb();
  const meeting = await getMeetingById(meetingId);
  if (!meeting) throw new Error("Meeting not found");
  if (meeting.shareToken && !meeting.shareRevoked) {
    return meeting.shareToken;
  }
  const token = createShareToken(24);
  await db
    .update(meetings)
    .set({ shareToken: token, shareRevoked: false })
    .where(eq(meetings.id, meetingId));
  return token;
}

export async function revokeShareToken(meetingId: string): Promise<void> {
  const db = getDb();
  await db
    .update(meetings)
    .set({ shareRevoked: true })
    .where(eq(meetings.id, meetingId));
}

export async function getFullMeetingBundle(meetingId: string) {
  const meeting = await getMeetingById(meetingId);
  if (!meeting) return null;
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

export async function getSettings() {
  const db = getDb();
  const rows = await db.select().from(settings).where(eq(settings.id, "default")).limit(1);
  if (rows[0]) {
    return {
      webhookUrl: rows[0].webhookUrl,
      webhookFormat: (rows[0].webhookFormat as WebhookFormat) || "generic",
      defaultLanguage: rows[0].defaultLanguage,
      defaultName: rows[0].defaultName,
      updatedAt: rows[0].updatedAt,
    };
  }
  const now = new Date().toISOString();
  const defaults = {
    id: "default",
    webhookUrl: process.env.WEBHOOK_URL?.trim() || "",
    webhookFormat: "generic" as WebhookFormat,
    defaultLanguage: "en",
    defaultName: "You",
    updatedAt: now,
  };
  await db.insert(settings).values(defaults);
  return {
    webhookUrl: defaults.webhookUrl,
    webhookFormat: defaults.webhookFormat,
    defaultLanguage: defaults.defaultLanguage,
    defaultName: defaults.defaultName,
    updatedAt: defaults.updatedAt,
  };
}

export async function updateSettings(patch: Partial<{
  webhookUrl: string;
  webhookFormat: WebhookFormat;
  defaultLanguage: string;
  defaultName: string;
}>) {
  const db = getDb();
  await getSettings();
  const updateObj: Record<string, unknown> = { updatedAt: new Date().toISOString() };
  if (patch.webhookUrl !== undefined) updateObj.webhookUrl = patch.webhookUrl.trim();
  if (patch.webhookFormat !== undefined) updateObj.webhookFormat = patch.webhookFormat;
  if (patch.defaultLanguage !== undefined) updateObj.defaultLanguage = patch.defaultLanguage;
  if (patch.defaultName !== undefined) updateObj.defaultName = sanitizeText(patch.defaultName) || "You";
  await db.update(settings).set(updateObj).where(eq(settings.id, "default"));
  return getSettings();
}

export async function recordWebhookLog(input: {
  meetingId: string;
  actionItemId?: string | null;
  format: WebhookFormat;
  url: string;
  statusCode: number | null;
  success: boolean;
  payloadJson: string;
  responseBody: string;
  attempts: number;
}): Promise<WebhookLogDTO> {
  const db = getDb();
  const id = createEntityId("wh");
  const now = new Date().toISOString();
  await db.insert(webhookLogs).values({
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

export async function getWebhookLogs(meetingId: string): Promise<WebhookLogDTO[]> {
  const db = getDb();
  const rows = await db
    .select()
    .from(webhookLogs)
    .where(eq(webhookLogs.meetingId, meetingId))
    .orderBy(desc(webhookLogs.createdAt));
  return rows.map(mapWebhookLog);
}

/**
 * Retrieves relevant transcript chunks across all past meetings for multi-meeting Q&A.
 */
export async function searchAllMeetingChunks(query: string, limit = 18) {
  const db = getDb();
  const allMeetings = await db.select().from(meetings);
  const meetingMap = new Map(allMeetings.map((m) => [m.id, mapMeeting(m)]));
  const allSegments = await db
    .select()
    .from(transcriptSegments)
    .orderBy(asc(transcriptSegments.meetingId), asc(transcriptSegments.startMs));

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
        if (lower.includes(term)) score += 2;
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
        timestamp: formatTimestamp(s.startMs),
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
        timestamp: formatTimestamp(s.startMs),
        text: s.text,
        score: 0,
      }));
  }

  return scored;
}
