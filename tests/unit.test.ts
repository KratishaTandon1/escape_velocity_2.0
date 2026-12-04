import { describe, expect, it } from "vitest";
import {
  applySpeakerRenameToSegments,
  replaceSpeakerNameInText,
  sanitizeText,
} from "../src/lib/sanitize";
import { createShareToken } from "../src/lib/tokens";
import { GeneratedNotesSchema } from "../src/lib/types";
import { buildWebhookPayload } from "../src/lib/webhooks";

describe("GeneratedNotesSchema validation", () => {
  it("validates well-formed structured notes and preserves null dueDate", () => {
    const parsed = GeneratedNotesSchema.parse({
      title: "Pricing Review",
      summary: [
        "Confirmed Pro tier remains $19/seat monthly.",
        "Agreed to launch public beta next Tuesday.",
      ],
      decisions: [{ text: "Keep Pro tier at $19/seat", timestamp: "00:05" }],
      actionItems: [
        {
          task: "Send security packet",
          owner: "Priya",
          dueDate: null,
          timestamp: "00:22",
        },
      ],
      topics: ["Pricing", "Launch"],
      openQuestions: ["Do we need SOC2 wording on the footer?"],
    });

    expect(parsed.title).toBe("Pricing Review");
    expect(parsed.summary).toHaveLength(2);
    expect(parsed.actionItems[0].dueDate).toBeNull();
  });

  it("defaults missing owner to Unassigned and normalizes string summary", () => {
    const parsed = GeneratedNotesSchema.parse({
      title: "Quick Sync",
      summary: "- First point\n- Second point",
      actionItems: [{ task: "Follow up with legal", owner: null, timestamp: "00:33" }],
    });

    expect(parsed.summary).toEqual(["First point", "Second point"]);
    expect(parsed.actionItems[0].owner).toBe("Unassigned");
    expect(parsed.actionItems[0].dueDate).toBeNull();
  });

  it("rejects empty title or missing summary", () => {
    expect(() =>
      GeneratedNotesSchema.parse({
        title: "",
        summary: [],
      })
    ).toThrow();
  });
});

describe("Speaker rename & sanitization logic", () => {
  it("renames matching speakerId across all transcript segments", () => {
    const segs = [
      { id: "1", speakerId: "ch1-spk1", speakerLabel: "Speaker 1", text: "Hello" },
      { id: "2", speakerId: "ch0-spk0", speakerLabel: "You", text: "Hi there" },
      { id: "3", speakerId: "ch1-spk1", speakerLabel: "Speaker 1", text: "Let's start" },
    ];
    const updated = applySpeakerRenameToSegments(segs, "ch1-spk1", "Priya");
    expect(updated[0].speakerLabel).toBe("Priya");
    expect(updated[1].speakerLabel).toBe("You");
    expect(updated[2].speakerLabel).toBe("Priya");
  });

  it("replaces speaker references inside summary/notes text on whole word boundaries", () => {
    const out = replaceSpeakerNameInText(
      "Speaker 1 agreed to send the packet; Speaker 10 disagreed.",
      "Speaker 1",
      "Priya"
    );
    expect(out).toBe("Priya agreed to send the packet; Speaker 10 disagreed.");
  });

  it("strips script tags and HTML tags to prevent XSS", () => {
    const dirty = 'Hello <script>alert("xss")</script><b>world</b>!';
    expect(sanitizeText(dirty)).toBe("Hello world!");
  });
});

describe("Share token generation", () => {
  it("generates unique URL-safe tokens of at least 21 characters", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 500; i++) {
      const token = createShareToken();
      expect(token.length).toBeGreaterThanOrEqual(21);
      expect(token).toMatch(/^[A-Za-z0-9_-]+$/);
      expect(seen.has(token)).toBe(false);
      seen.add(token);
    }
  });
});

describe("Webhook payload builders", () => {
  const ctx = {
    meetingId: "mtg_abc123",
    meetingTitle: "Q2 Launch Sync",
    meetingUrl: "https://callnotes.app/n/token123",
    actionItem: {
      id: "ai_1",
      meetingId: "mtg_abc123",
      task: "Publish benchmarks",
      owner: "Alex",
      dueDate: "2026-05-14",
      timestampMs: 10500,
      timestampLabel: "00:10",
      completed: false,
    },
  };

  it("builds Generic JSON payload", () => {
    const payload = buildWebhookPayload("generic", ctx) as Record<string, unknown>;
    expect(payload.event).toBe("callnotes.action_item");
    expect(payload.meetingId).toBe("mtg_abc123");
  });

  it("builds Jira issue create payload", () => {
    const payload = buildWebhookPayload("jira", ctx) as {
      fields: { summary: string; duedate?: string; issuetype: { name: string } };
    };
    expect(payload.fields.summary).toBe("Publish benchmarks");
    expect(payload.fields.duedate).toBe("2026-05-14");
    expect(payload.fields.issuetype.name).toBe("Task");
  });

  it("builds Azure DevOps JSON-patch operations", () => {
    const payload = buildWebhookPayload("azure_devops", ctx) as {
      contentType: string;
      operations: Array<{ op: string; path: string; value: unknown }>;
    };
    expect(payload.contentType).toBe("application/json-patch+json");
    expect(payload.operations.some((op) => op.path === "/fields/System.Title")).toBe(true);
    expect(payload.operations.some((op) => op.path === "/fields/System.AssignedTo")).toBe(true);
  });
});
