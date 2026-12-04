"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.sanitizeText = sanitizeText;
exports.formatTimestamp = formatTimestamp;
exports.parseTimestampToMs = parseTimestampToMs;
exports.applySpeakerRenameToSegments = applySpeakerRenameToSegments;
exports.replaceSpeakerNameInText = replaceSpeakerNameInText;
/**
 * Sanitizes untrusted text (transcripts, speaker labels, user notes) before rendering
 * or exporting, neutralizing HTML/script injection vectors while preserving readable punctuation.
 */
function sanitizeText(input) {
    if (!input)
        return "";
    return input
        .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
        .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, "")
        .replace(/<\/?[a-z][^>]*>/gi, "")
        .trim();
}
function formatTimestamp(ms) {
    const safeMs = Math.max(0, Math.floor(ms));
    const totalSeconds = Math.floor(safeMs / 1000);
    const mins = Math.floor(totalSeconds / 60);
    const secs = totalSeconds % 60;
    return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}
function parseTimestampToMs(ts) {
    const match = /^(\d{1,3}):(\d{2})$/.exec(ts.trim());
    if (!match)
        return 0;
    const mins = Number(match[1]);
    const secs = Number(match[2]);
    return (mins * 60 + secs) * 1000;
}
/**
 * Applies speaker alias overrides consistently across transcript segments and notes.
 */
function applySpeakerRenameToSegments(segments, speakerId, newName) {
    const cleanName = sanitizeText(newName).slice(0, 48);
    if (!cleanName)
        return segments;
    return segments.map((seg) => seg.speakerId === speakerId ? { ...seg, speakerLabel: cleanName } : seg);
}
function replaceSpeakerNameInText(text, oldName, newName) {
    const cleanOld = oldName.trim();
    const cleanNew = sanitizeText(newName).slice(0, 48);
    if (!cleanOld || !cleanNew || cleanOld === cleanNew)
        return text;
    const escaped = cleanOld.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const pattern = new RegExp(`\\b${escaped}\\b`, "g");
    return text.replace(pattern, cleanNew);
}
