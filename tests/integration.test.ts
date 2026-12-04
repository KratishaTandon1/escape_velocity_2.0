import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getDb, resetDbForTests } from "../src/db";
import {
  addHighlight,
  addTranscriptSegment,
  createMeeting,
  generateOrGetShareToken,
  getFullMeetingBundle,
  getMeetingByShareToken,
  renameSpeaker,
  revokeShareToken,
  saveGeneratedNotes,
} from "../src/db/repository";
import { formatTimestamp } from "../src/lib/sanitize";
import { createLlmProvider } from "../src/server/llm";
import { MockSttProvider } from "../src/server/stt/mock";
import type { SttTranscriptEvent } from "../src/server/stt/types";

describe("End-to-end sample audio -> MockProvider -> persistence -> notes -> share integration", () => {
  beforeAll(() => {
    process.env.DATABASE_URL = ":memory:";
    resetDbForTests();
    getDb();
  });

  afterAll(() => {
    resetDbForTests();
  });

  it("streams bundled sample WAV through MockProvider and produces transcript segments, notes, and share bundle", async () => {
    const wavPath = path.resolve(process.cwd(), "public", "demo", "sample-meeting.wav");
    expect(fs.existsSync(wavPath)).toBe(true);
    const wav = fs.readFileSync(wavPath).subarray(44); // skip 44-byte RIFF header

    const meeting = await createMeeting({
      title: "Integration Sync",
      hostName: "Team Lead",
      sourceMode: "both",
      language: "en",
    });

    const stt = new MockSttProvider();
    const events: SttTranscriptEvent[] = [];

    const session = stt.createSession(
      {
        meetingId: meeting.id,
        sampleRate: 16000,
        channels: 2,
        language: "en",
        hostName: "Team Lead",
      },
      {
        onTranscript: (ev) => events.push(ev),
        onError: (err) => {
          throw err;
        },
      }
    );

    await session.start();
    const frameBytes = 6400; // 100ms stereo 16kHz PCM16
    for (let offset = 0; offset < wav.length; offset += frameBytes) {
      session.pushAudio(wav.subarray(offset, offset + frameBytes), Date.now());
    }
    await session.finish();

    const finals = events.filter((e) => e.isFinal);
    expect(finals.length).toBeGreaterThanOrEqual(7);
    expect(events.some((e) => !e.isFinal)).toBe(true);

    for (const seg of finals) {
      await addTranscriptSegment({
        meetingId: meeting.id,
        seq: seg.seq,
        speakerId: seg.speakerId,
        speakerLabel: seg.speakerLabel,
        channel: seg.channel,
        text: seg.text,
        startMs: seg.startMs,
        endMs: seg.endMs,
        isFinal: true,
        confidence: seg.confidence,
      });
    }

    await addHighlight({
      meetingId: meeting.id,
      timestampMs: 5200,
      note: "Pricing decision",
    });

    const llm = createLlmProvider("mock");
    const generated = await llm.generateNotes({
      transcript: finals.map((s) => ({
        speakerLabel: s.speakerLabel,
        timestamp: formatTimestamp(s.startMs),
        startMs: s.startMs,
        text: s.text,
      })),
      language: "en",
      hostName: "Team Lead",
    });

    const saved = await saveGeneratedNotes(meeting.id, generated, "en");
    expect(saved.notes.summary.length).toBeGreaterThanOrEqual(3);
    expect(saved.notes.decisions.length).toBeGreaterThanOrEqual(1);
    expect(saved.actionItems.length).toBeGreaterThanOrEqual(1);

    // Verify retroactive speaker rename across transcript + action items
    const renamed = await renameSpeaker(meeting.id, "ch1-spk1", "Priya");
    expect(renamed.segments.some((s) => s.speakerLabel === "Priya")).toBe(true);
    expect(renamed.actionItems.some((a) => a.owner === "Priya")).toBe(true);

    // Verify share link creation & revocation
    const token = await generateOrGetShareToken(meeting.id);
    expect(token.length).toBeGreaterThanOrEqual(21);

    const sharedMeeting = await getMeetingByShareToken(token);
    expect(sharedMeeting?.id).toBe(meeting.id);

    const bundle = await getFullMeetingBundle(meeting.id);
    expect(bundle?.highlights).toHaveLength(1);
    expect(bundle?.segments.length).toBe(finals.length);

    await revokeShareToken(meeting.id);
    const afterRevoke = await getMeetingByShareToken(token);
    expect(afterRevoke).toBeNull();
  });
});
