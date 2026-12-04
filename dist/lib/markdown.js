"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.buildMeetingMarkdown = buildMeetingMarkdown;
const sanitize_1 = require("./sanitize");
function buildMeetingMarkdown(params) {
    const { meeting, notes, actionItems, highlights, segments, includeTranscript = true } = params;
    const title = (0, sanitize_1.sanitizeText)(notes?.title || meeting.title || "Untitled Meeting");
    const lines = [];
    lines.push(`# ${title}`);
    lines.push("");
    lines.push(`- **Date:** ${new Date(meeting.startedAt).toLocaleString()} | **Duration:** ${(0, sanitize_1.formatTimestamp)(meeting.durationMs)} | **Host:** ${(0, sanitize_1.sanitizeText)(meeting.hostName)}`);
    lines.push("");
    if (notes?.summary?.length) {
        lines.push("## Summary");
        for (const bullet of notes.summary) {
            lines.push(`- ${(0, sanitize_1.sanitizeText)(bullet)}`);
        }
        lines.push("");
    }
    if (notes?.decisions?.length) {
        lines.push("## Decisions");
        for (const d of notes.decisions) {
            lines.push(`- **[${(0, sanitize_1.sanitizeText)(d.timestamp)}]** ${(0, sanitize_1.sanitizeText)(d.text)}`);
        }
        lines.push("");
    }
    if (actionItems.length) {
        lines.push("## Action Items");
        for (const item of actionItems) {
            const check = item.completed ? "x" : " ";
            const due = item.dueDate ? ` (Due: ${(0, sanitize_1.sanitizeText)(item.dueDate)})` : "";
            lines.push(`- [${check}] ${(0, sanitize_1.sanitizeText)(item.task)} — **${(0, sanitize_1.sanitizeText)(item.owner)}**${due} _[${item.timestampLabel}]_`);
        }
        lines.push("");
    }
    if (notes?.topics?.length) {
        lines.push("## Topics");
        lines.push(notes.topics.map((t) => `\`${(0, sanitize_1.sanitizeText)(t)}\``).join(" · "));
        lines.push("");
    }
    if (notes?.openQuestions?.length) {
        lines.push("## Open Questions");
        for (const q of notes.openQuestions) {
            lines.push(`- ${(0, sanitize_1.sanitizeText)(q)}`);
        }
        lines.push("");
    }
    if (highlights.length) {
        lines.push("## Highlights");
        for (const h of highlights) {
            const noteText = h.note ? ` — ${(0, sanitize_1.sanitizeText)(h.note)}` : "";
            lines.push(`- **[${(0, sanitize_1.formatTimestamp)(h.timestampMs)}]** "${(0, sanitize_1.sanitizeText)(h.excerpt)}"${noteText}`);
        }
        lines.push("");
    }
    if (includeTranscript && segments.length) {
        lines.push("## Transcript");
        for (const seg of segments) {
            if (!seg.isFinal)
                continue;
            lines.push(`- **[${(0, sanitize_1.formatTimestamp)(seg.startMs)}] ${(0, sanitize_1.sanitizeText)(seg.speakerLabel)}:** ${(0, sanitize_1.sanitizeText)(seg.text)}`);
        }
        lines.push("");
    }
    return lines.join("\n");
}
