import { integer, real, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const meetings = sqliteTable("meetings", {
  id: text("id").primaryKey(),
  title: text("title").notNull().default("Untitled Meeting"),
  hostName: text("host_name").notNull().default("You"),
  sourceMode: text("source_mode").notNull().default("mic"), // mic | tab | both
  language: text("language").notNull().default("en"),
  status: text("status").notNull().default("recording"), // recording | processing | ready
  startedAt: text("started_at").notNull(),
  endedAt: text("ended_at"),
  durationMs: integer("duration_ms").notNull().default(0),
  audioPath: text("audio_path"),
  shareToken: text("share_token"),
  shareRevoked: integer("share_revoked", { mode: "boolean" }).notNull().default(false),
  speakerAliasesJson: text("speaker_aliases_json").notNull().default("{}"),
  rollingSummary: text("rolling_summary").notNull().default(""),
  createdAt: text("created_at").notNull(),
});

export const transcriptSegments = sqliteTable("transcript_segments", {
  id: text("id").primaryKey(),
  meetingId: text("meeting_id")
    .notNull()
    .references(() => meetings.id, { onDelete: "cascade" }),
  seq: integer("seq").notNull(),
  speakerId: text("speaker_id").notNull(),
  speakerLabel: text("speaker_label").notNull(),
  channel: integer("channel").notNull().default(0),
  text: text("text").notNull(),
  startMs: integer("start_ms").notNull(),
  endMs: integer("end_ms").notNull(),
  isFinal: integer("is_final", { mode: "boolean" }).notNull().default(true),
  confidence: real("confidence").notNull().default(1),
  createdAt: text("created_at").notNull(),
});

export const highlights = sqliteTable("highlights", {
  id: text("id").primaryKey(),
  meetingId: text("meeting_id")
    .notNull()
    .references(() => meetings.id, { onDelete: "cascade" }),
  timestampMs: integer("timestamp_ms").notNull(),
  note: text("note").notNull().default(""),
  excerpt: text("excerpt").notNull().default(""),
  segmentId: text("segment_id"),
  createdAt: text("created_at").notNull(),
});

export const notes = sqliteTable("notes", {
  id: text("id").primaryKey(),
  meetingId: text("meeting_id")
    .notNull()
    .references(() => meetings.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  summaryJson: text("summary_json").notNull().default("[]"),
  decisionsJson: text("decisions_json").notNull().default("[]"),
  topicsJson: text("topics_json").notNull().default("[]"),
  openQuestionsJson: text("open_questions_json").notNull().default("[]"),
  language: text("language").notNull().default("en"),
  rawJson: text("raw_json").notNull().default("{}"),
  updatedAt: text("updated_at").notNull(),
});

export const actionItems = sqliteTable("action_items", {
  id: text("id").primaryKey(),
  meetingId: text("meeting_id")
    .notNull()
    .references(() => meetings.id, { onDelete: "cascade" }),
  task: text("task").notNull(),
  owner: text("owner").notNull().default("Unassigned"),
  dueDate: text("due_date"),
  timestampMs: integer("timestamp_ms").notNull().default(0),
  completed: integer("completed", { mode: "boolean" }).notNull().default(false),
  createdAt: text("created_at").notNull(),
});

export const webhookLogs = sqliteTable("webhook_logs", {
  id: text("id").primaryKey(),
  meetingId: text("meeting_id")
    .notNull()
    .references(() => meetings.id, { onDelete: "cascade" }),
  actionItemId: text("action_item_id"),
  format: text("format").notNull(), // generic | jira | azure_devops
  url: text("url").notNull(),
  statusCode: integer("status_code"),
  success: integer("success", { mode: "boolean" }).notNull().default(false),
  payloadJson: text("payload_json").notNull(),
  responseBody: text("response_body").notNull().default(""),
  attempts: integer("attempts").notNull().default(1),
  createdAt: text("created_at").notNull(),
});

export const settings = sqliteTable("settings", {
  id: text("id").primaryKey(),
  webhookUrl: text("webhook_url").notNull().default(""),
  webhookFormat: text("webhook_format").notNull().default("generic"),
  defaultLanguage: text("default_language").notNull().default("en"),
  defaultName: text("default_name").notNull().default("You"),
  updatedAt: text("updated_at").notNull(),
});
