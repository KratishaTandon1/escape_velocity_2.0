/**
 * Sanitizes untrusted text (transcripts, speaker labels, user notes) before rendering
 * or exporting, neutralizing HTML/script injection vectors while preserving readable punctuation.
 */
export function sanitizeText(input: string | null | undefined): string {
  if (!input) return "";
  return input
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, "")
    .replace(/<\/?[a-z][^>]*>/gi, "")
    .trim();
}

export function formatTimestamp(ms: number): string {
  const safeMs = Math.max(0, Math.floor(ms));
  const totalSeconds = Math.floor(safeMs / 1000);
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function parseTimestampToMs(ts: string): number {
  const match = /^(\d{1,3}):(\d{2})$/.exec(ts.trim());
  if (!match) return 0;
  const mins = Number(match[1]);
  const secs = Number(match[2]);
  return (mins * 60 + secs) * 1000;
}

/**
 * Applies speaker alias overrides consistently across transcript segments and notes.
 */
export function applySpeakerRenameToSegments<
  T extends { speakerId: string; speakerLabel: string }
>(segments: T[], speakerId: string, newName: string): T[] {
  const cleanName = sanitizeText(newName).slice(0, 48);
  if (!cleanName) return segments;
  return segments.map((seg) =>
    seg.speakerId === speakerId ? { ...seg, speakerLabel: cleanName } : seg
  );
}

export function replaceSpeakerNameInText(
  text: string,
  oldName: string,
  newName: string
): string {
  const cleanOld = oldName.trim();
  const cleanNew = sanitizeText(newName).slice(0, 48);
  if (!cleanOld || !cleanNew || cleanOld === cleanNew) return text;
  const escaped = cleanOld.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(`\\b${escaped}\\b`, "g");
  return text.replace(pattern, cleanNew);
}
