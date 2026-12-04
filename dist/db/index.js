"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.getRawDb = getRawDb;
exports.getDb = getDb;
exports.resetDbForTests = resetDbForTests;
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const node_sqlite_1 = require("node:sqlite");
const sqlite_proxy_1 = require("drizzle-orm/sqlite-proxy");
const schema = __importStar(require("./schema"));
let rawDbInstance = null;
let drizzleInstance = null;
let initializedPath = null;
function resolveDbPath() {
    const envUrl = process.env.DATABASE_URL?.trim() || "./data/callnotes.db";
    if (envUrl === ":memory:")
        return ":memory:";
    const cleaned = envUrl.replace(/^file:/, "");
    return node_path_1.default.isAbsolute(cleaned) ? cleaned : node_path_1.default.resolve(process.cwd(), cleaned);
}
function runMigrations(sqlite) {
    sqlite.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS meetings (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL DEFAULT 'Untitled Meeting',
      host_name TEXT NOT NULL DEFAULT 'You',
      source_mode TEXT NOT NULL DEFAULT 'mic',
      language TEXT NOT NULL DEFAULT 'en',
      status TEXT NOT NULL DEFAULT 'recording',
      started_at TEXT NOT NULL,
      ended_at TEXT,
      duration_ms INTEGER NOT NULL DEFAULT 0,
      audio_path TEXT,
      share_token TEXT,
      share_revoked INTEGER NOT NULL DEFAULT 0,
      speaker_aliases_json TEXT NOT NULL DEFAULT '{}',
      rolling_summary TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_meetings_share_token ON meetings(share_token);
    CREATE INDEX IF NOT EXISTS idx_meetings_created_at ON meetings(created_at DESC);

    CREATE TABLE IF NOT EXISTS transcript_segments (
      id TEXT PRIMARY KEY,
      meeting_id TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
      seq INTEGER NOT NULL,
      speaker_id TEXT NOT NULL,
      speaker_label TEXT NOT NULL,
      channel INTEGER NOT NULL DEFAULT 0,
      text TEXT NOT NULL,
      start_ms INTEGER NOT NULL,
      end_ms INTEGER NOT NULL,
      is_final INTEGER NOT NULL DEFAULT 1,
      confidence REAL NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_segments_meeting_seq ON transcript_segments(meeting_id, seq);

    CREATE TABLE IF NOT EXISTS highlights (
      id TEXT PRIMARY KEY,
      meeting_id TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
      timestamp_ms INTEGER NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      excerpt TEXT NOT NULL DEFAULT '',
      segment_id TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_highlights_meeting ON highlights(meeting_id, timestamp_ms);

    CREATE TABLE IF NOT EXISTS notes (
      id TEXT PRIMARY KEY,
      meeting_id TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      summary_json TEXT NOT NULL DEFAULT '[]',
      decisions_json TEXT NOT NULL DEFAULT '[]',
      topics_json TEXT NOT NULL DEFAULT '[]',
      open_questions_json TEXT NOT NULL DEFAULT '[]',
      language TEXT NOT NULL DEFAULT 'en',
      raw_json TEXT NOT NULL DEFAULT '{}',
      updated_at TEXT NOT NULL
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_notes_meeting ON notes(meeting_id);

    CREATE TABLE IF NOT EXISTS action_items (
      id TEXT PRIMARY KEY,
      meeting_id TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
      task TEXT NOT NULL,
      owner TEXT NOT NULL DEFAULT 'Unassigned',
      due_date TEXT,
      timestamp_ms INTEGER NOT NULL DEFAULT 0,
      completed INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_action_items_meeting ON action_items(meeting_id, timestamp_ms);

    CREATE TABLE IF NOT EXISTS webhook_logs (
      id TEXT PRIMARY KEY,
      meeting_id TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
      action_item_id TEXT,
      format TEXT NOT NULL,
      url TEXT NOT NULL,
      status_code INTEGER,
      success INTEGER NOT NULL DEFAULT 0,
      payload_json TEXT NOT NULL,
      response_body TEXT NOT NULL DEFAULT '',
      attempts INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_webhook_logs_meeting ON webhook_logs(meeting_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS settings (
      id TEXT PRIMARY KEY,
      webhook_url TEXT NOT NULL DEFAULT '',
      webhook_format TEXT NOT NULL DEFAULT 'generic',
      default_language TEXT NOT NULL DEFAULT 'en',
      default_name TEXT NOT NULL DEFAULT 'You',
      updated_at TEXT NOT NULL
    );
  `);
}
function normalizeParam(val) {
    if (val === undefined || val === null)
        return null;
    if (typeof val === "boolean")
        return val ? 1 : 0;
    if (val instanceof Date)
        return val.toISOString();
    if (typeof val === "number" || typeof val === "string" || typeof val === "bigint") {
        return val;
    }
    if (val instanceof Uint8Array)
        return val;
    return String(val);
}
function getRawDb() {
    const targetPath = resolveDbPath();
    if (rawDbInstance && initializedPath === targetPath) {
        return rawDbInstance;
    }
    if (rawDbInstance) {
        rawDbInstance.close();
        rawDbInstance = null;
        drizzleInstance = null;
    }
    if (targetPath !== ":memory:") {
        node_fs_1.default.mkdirSync(node_path_1.default.dirname(targetPath), { recursive: true });
    }
    const sqlite = new node_sqlite_1.DatabaseSync(targetPath);
    runMigrations(sqlite);
    rawDbInstance = sqlite;
    initializedPath = targetPath;
    return sqlite;
}
function getDb() {
    const sqlite = getRawDb();
    if (drizzleInstance)
        return drizzleInstance;
    drizzleInstance = (0, sqlite_proxy_1.drizzle)(async (sqlStr, params, method) => {
        const boundParams = (params ?? []).map(normalizeParam);
        const stmt = sqlite.prepare(sqlStr);
        if (method === "run") {
            stmt.run(...boundParams);
            return { rows: [] };
        }
        stmt.setReturnArrays(true);
        if (method === "get") {
            const row = stmt.get(...boundParams);
            return { rows: row };
        }
        const rows = stmt.all(...boundParams);
        return { rows };
    }, { schema });
    return drizzleInstance;
}
function resetDbForTests() {
    if (rawDbInstance) {
        rawDbInstance.close();
        rawDbInstance = null;
    }
    drizzleInstance = null;
    initializedPath = null;
}
