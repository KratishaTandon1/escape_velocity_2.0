"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.GeneratedNotesSchema = exports.ActionItemSchema = exports.DecisionSchema = exports.SUPPORTED_LANGUAGES = void 0;
const zod_1 = require("zod");
exports.SUPPORTED_LANGUAGES = [
    { code: "auto", label: "Auto-detect" },
    { code: "en", label: "English" },
    { code: "hi", label: "Hindi" },
    { code: "es", label: "Spanish" },
    { code: "fr", label: "French" },
    { code: "de", label: "German" },
    { code: "pt", label: "Portuguese" },
    { code: "ja", label: "Japanese" },
];
exports.DecisionSchema = zod_1.z.object({
    text: zod_1.z.string().min(1),
    timestamp: zod_1.z.string().regex(/^\d{2}:\d{2}$/).or(zod_1.z.string().min(1)),
});
exports.ActionItemSchema = zod_1.z.object({
    task: zod_1.z.string().min(1),
    owner: zod_1.z.string().min(1).nullable().optional().transform((v) => v ?? "Unassigned"),
    dueDate: zod_1.z.string().nullable().optional().transform((v) => v ?? null),
    timestamp: zod_1.z.string().regex(/^\d{2}:\d{2}$/).or(zod_1.z.string().min(1)),
});
exports.GeneratedNotesSchema = zod_1.z.object({
    title: zod_1.z.string().min(1).max(160),
    summary: zod_1.z.union([
        zod_1.z.array(zod_1.z.string().min(1)).min(1).max(10),
        zod_1.z.string().min(1),
    ]).transform((val) => (Array.isArray(val) ? val : val.split(/\n+/).map((s) => s.replace(/^[-•*]\s*/, "").trim()).filter(Boolean))),
    decisions: zod_1.z.array(exports.DecisionSchema).default([]),
    actionItems: zod_1.z.array(exports.ActionItemSchema).default([]),
    topics: zod_1.z.array(zod_1.z.string().min(1)).default([]),
    openQuestions: zod_1.z.array(zod_1.z.string().min(1)).default([]),
});
