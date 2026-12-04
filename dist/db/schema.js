"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.settings = exports.webhookLogs = exports.actionItems = exports.notes = exports.highlights = exports.transcriptSegments = exports.meetings = void 0;
const sqlite_core_1 = require("drizzle-orm/sqlite-core");
exports.meetings = (0, sqlite_core_1.sqliteTable)("meetings", {
    id: (0, sqlite_core_1.text)("id").primaryKey(),
    title: (0, sqlite_core_1.text)("title").notNull().default("Untitled Meeting"),
    hostName: (0, sqlite_core_1.text)("host_name").notNull().default("You"),
    sourceMode: (0, sqlite_core_1.text)("source_mode").notNull().default("mic"), // mic | tab | both
    language: (0, sqlite_core_1.text)("language").notNull().default("en"),
    status: (0, sqlite_core_1.text)("status").notNull().default("recording"), // recording | processing | ready
    startedAt: (0, sqlite_core_1.text)("started_at").notNull(),
    endedAt: (0, sqlite_core_1.text)("ended_at"),
    durationMs: (0, sqlite_core_1.integer)("duration_ms").notNull().default(0),
    audioPath: (0, sqlite_core_1.text)("audio_path"),
    shareToken: (0, sqlite_core_1.text)("share_token"),
    shareRevoked: (0, sqlite_core_1.integer)("share_revoked", { mode: "boolean" }).notNull().default(false),
    speakerAliasesJson: (0, sqlite_core_1.text)("speaker_aliases_json").notNull().default("{}"),
    rollingSummary: (0, sqlite_core_1.text)("rolling_summary").notNull().default(""),
    createdAt: (0, sqlite_core_1.text)("created_at").notNull(),
});
exports.transcriptSegments = (0, sqlite_core_1.sqliteTable)("transcript_segments", {
    id: (0, sqlite_core_1.text)("id").primaryKey(),
    meetingId: (0, sqlite_core_1.text)("meeting_id")
        .notNull()
        .references(() => exports.meetings.id, { onDelete: "cascade" }),
    seq: (0, sqlite_core_1.integer)("seq").notNull(),
    speakerId: (0, sqlite_core_1.text)("speaker_id").notNull(),
    speakerLabel: (0, sqlite_core_1.text)("speaker_label").notNull(),
    channel: (0, sqlite_core_1.integer)("channel").notNull().default(0),
    text: (0, sqlite_core_1.text)("text").notNull(),
    startMs: (0, sqlite_core_1.integer)("start_ms").notNull(),
    endMs: (0, sqlite_core_1.integer)("end_ms").notNull(),
    isFinal: (0, sqlite_core_1.integer)("is_final", { mode: "boolean" }).notNull().default(true),
    confidence: (0, sqlite_core_1.real)("confidence").notNull().default(1),
    createdAt: (0, sqlite_core_1.text)("created_at").notNull(),
});
exports.highlights = (0, sqlite_core_1.sqliteTable)("highlights", {
    id: (0, sqlite_core_1.text)("id").primaryKey(),
    meetingId: (0, sqlite_core_1.text)("meeting_id")
        .notNull()
        .references(() => exports.meetings.id, { onDelete: "cascade" }),
    timestampMs: (0, sqlite_core_1.integer)("timestamp_ms").notNull(),
    note: (0, sqlite_core_1.text)("note").notNull().default(""),
    excerpt: (0, sqlite_core_1.text)("excerpt").notNull().default(""),
    segmentId: (0, sqlite_core_1.text)("segment_id"),
    createdAt: (0, sqlite_core_1.text)("created_at").notNull(),
});
exports.notes = (0, sqlite_core_1.sqliteTable)("notes", {
    id: (0, sqlite_core_1.text)("id").primaryKey(),
    meetingId: (0, sqlite_core_1.text)("meeting_id")
        .notNull()
        .references(() => exports.meetings.id, { onDelete: "cascade" }),
    title: (0, sqlite_core_1.text)("title").notNull(),
    summaryJson: (0, sqlite_core_1.text)("summary_json").notNull().default("[]"),
    decisionsJson: (0, sqlite_core_1.text)("decisions_json").notNull().default("[]"),
    topicsJson: (0, sqlite_core_1.text)("topics_json").notNull().default("[]"),
    openQuestionsJson: (0, sqlite_core_1.text)("open_questions_json").notNull().default("[]"),
    language: (0, sqlite_core_1.text)("language").notNull().default("en"),
    rawJson: (0, sqlite_core_1.text)("raw_json").notNull().default("{}"),
    updatedAt: (0, sqlite_core_1.text)("updated_at").notNull(),
});
exports.actionItems = (0, sqlite_core_1.sqliteTable)("action_items", {
    id: (0, sqlite_core_1.text)("id").primaryKey(),
    meetingId: (0, sqlite_core_1.text)("meeting_id")
        .notNull()
        .references(() => exports.meetings.id, { onDelete: "cascade" }),
    task: (0, sqlite_core_1.text)("task").notNull(),
    owner: (0, sqlite_core_1.text)("owner").notNull().default("Unassigned"),
    dueDate: (0, sqlite_core_1.text)("due_date"),
    timestampMs: (0, sqlite_core_1.integer)("timestamp_ms").notNull().default(0),
    completed: (0, sqlite_core_1.integer)("completed", { mode: "boolean" }).notNull().default(false),
    createdAt: (0, sqlite_core_1.text)("created_at").notNull(),
});
exports.webhookLogs = (0, sqlite_core_1.sqliteTable)("webhook_logs", {
    id: (0, sqlite_core_1.text)("id").primaryKey(),
    meetingId: (0, sqlite_core_1.text)("meeting_id")
        .notNull()
        .references(() => exports.meetings.id, { onDelete: "cascade" }),
    actionItemId: (0, sqlite_core_1.text)("action_item_id"),
    format: (0, sqlite_core_1.text)("format").notNull(), // generic | jira | azure_devops
    url: (0, sqlite_core_1.text)("url").notNull(),
    statusCode: (0, sqlite_core_1.integer)("status_code"),
    success: (0, sqlite_core_1.integer)("success", { mode: "boolean" }).notNull().default(false),
    payloadJson: (0, sqlite_core_1.text)("payload_json").notNull(),
    responseBody: (0, sqlite_core_1.text)("response_body").notNull().default(""),
    attempts: (0, sqlite_core_1.integer)("attempts").notNull().default(1),
    createdAt: (0, sqlite_core_1.text)("created_at").notNull(),
});
exports.settings = (0, sqlite_core_1.sqliteTable)("settings", {
    id: (0, sqlite_core_1.text)("id").primaryKey(),
    webhookUrl: (0, sqlite_core_1.text)("webhook_url").notNull().default(""),
    webhookFormat: (0, sqlite_core_1.text)("webhook_format").notNull().default("generic"),
    defaultLanguage: (0, sqlite_core_1.text)("default_language").notNull().default("en"),
    defaultName: (0, sqlite_core_1.text)("default_name").notNull().default("You"),
    updatedAt: (0, sqlite_core_1.text)("updated_at").notNull(),
});
