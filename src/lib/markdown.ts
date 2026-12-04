import { formatTimestamp, sanitizeText } from "./sanitize";
import type {
  ActionItemDTO,
  HighlightDTO,
  MeetingDTO,
  NotesDTO,
  TranscriptSegmentDTO,
} from "./types";

export function buildMeetingMarkdown(params: {
  meeting: MeetingDTO;
  notes: NotesDTO | null;
  actionItems: ActionItemDTO[];
  highlights: HighlightDTO[];
  segments: TranscriptSegmentDTO[];
  includeTranscript?: boolean;
}): string {
  const { meeting, notes, actionItems, highlights, segments, includeTranscript = true } = params;
  const title = sanitizeText(notes?.title || meeting.title || "Untitled Meeting");
  const lines: string[] = [];

  lines.push(`# ${title}`);
  lines.push("");
  lines.push(
    `- **Date:** ${new Date(meeting.startedAt).toLocaleString()} | **Duration:** ${formatTimestamp(
      meeting.durationMs
    )} | **Host:** ${sanitizeText(meeting.hostName)}`
  );
  lines.push("");

  if (notes?.summary?.length) {
    lines.push("## Summary");
    for (const bullet of notes.summary) {
      lines.push(`- ${sanitizeText(bullet)}`);
    }
    lines.push("");
  }

  if (notes?.decisions?.length) {
    lines.push("## Decisions");
    for (const d of notes.decisions) {
      lines.push(`- **[${sanitizeText(d.timestamp)}]** ${sanitizeText(d.text)}`);
    }
    lines.push("");
  }

  if (actionItems.length) {
    lines.push("## Action Items");
    for (const item of actionItems) {
      const check = item.completed ? "x" : " ";
      const due = item.dueDate ? ` (Due: ${sanitizeText(item.dueDate)})` : "";
      lines.push(
        `- [${check}] ${sanitizeText(item.task)} — **${sanitizeText(item.owner)}**${due} _[${item.timestampLabel}]_`
      );
    }
    lines.push("");
  }

  if (notes?.topics?.length) {
    lines.push("## Topics");
    lines.push(notes.topics.map((t) => `\`${sanitizeText(t)}\``).join(" · "));
    lines.push("");
  }

  if (notes?.openQuestions?.length) {
    lines.push("## Open Questions");
    for (const q of notes.openQuestions) {
      lines.push(`- ${sanitizeText(q)}`);
    }
    lines.push("");
  }

  if (highlights.length) {
    lines.push("## Highlights");
    for (const h of highlights) {
      const noteText = h.note ? ` — ${sanitizeText(h.note)}` : "";
      lines.push(
        `- **[${formatTimestamp(h.timestampMs)}]** "${sanitizeText(h.excerpt)}"${noteText}`
      );
    }
    lines.push("");
  }

  if (includeTranscript && segments.length) {
    lines.push("## Transcript");
    for (const seg of segments) {
      if (!seg.isFinal) continue;
      lines.push(
        `- **[${formatTimestamp(seg.startMs)}] ${sanitizeText(seg.speakerLabel)}:** ${sanitizeText(
          seg.text
        )}`
      );
    }
    lines.push("");
  }

  return lines.join("\n");
}
