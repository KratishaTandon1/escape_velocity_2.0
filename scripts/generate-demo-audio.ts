import fs from "node:fs";
import path from "node:path";
import { DEMO_MEETING_SCRIPT } from "../src/server/stt/demo-script";

const SAMPLE_RATE = 16000;
const CHANNELS = 2;
const DURATION_MS = 39000;
const TOTAL_SAMPLES = Math.floor((SAMPLE_RATE * DURATION_MS) / 1000);

function writeWavHeader(dataBytes: number, sampleRate: number, channels: number): Buffer {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + dataBytes, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16); // PCM
  header.writeUInt16LE(1, 20); // Linear PCM
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * channels * 2, 28);
  header.writeUInt16LE(channels * 2, 32);
  header.writeUInt16LE(16, 34); // 16-bit
  header.write("data", 36);
  header.writeUInt32LE(dataBytes, 40);
  return header;
}

export function generateDemoWavFile(outPath: string): void {
  const pcm = Buffer.alloc(TOTAL_SAMPLES * CHANNELS * 2);

  // Subtle room tone (-55 dB)
  for (let i = 0; i < TOTAL_SAMPLES; i++) {
    const noise = Math.round((Math.sin(i * 0.13) + Math.cos(i * 0.07)) * 14);
    pcm.writeInt16LE(noise, i * 4);
    pcm.writeInt16LE(noise, i * 4 + 2);
  }

  for (const turn of DEMO_MEETING_SCRIPT) {
    const startSample = Math.floor((turn.startMs / 1000) * SAMPLE_RATE);
    const endSample = Math.min(TOTAL_SAMPLES, Math.floor((turn.endMs / 1000) * SAMPLE_RATE));
    // Distinct fundamental frequencies per speaker for realistic meter + acoustic variation
    const baseFreq = turn.channel === 0 ? 135 : turn.speakerId === "ch1-spk1" ? 195 : 160;

    for (let s = startSample; s < endSample; s++) {
      const t = (s - startSample) / SAMPLE_RATE;
      const turnDur = (endSample - startSample) / SAMPLE_RATE;
      // Speech syllable cadence envelope (~4.5 syllables/sec)
      const syllableEnv = Math.max(0.15, Math.abs(Math.sin(2 * Math.PI * 4.2 * t)));
      const fadeIn = Math.min(1, t / 0.08);
      const fadeOut = Math.min(1, (turnDur - t) / 0.08);
      const env = syllableEnv * fadeIn * fadeOut;

      const f0 = baseFreq + 12 * Math.sin(2 * Math.PI * 1.5 * t);
      const wave =
        0.55 * Math.sin(2 * Math.PI * f0 * t) +
        0.25 * Math.sin(2 * Math.PI * f0 * 2 * t) +
        0.12 * Math.sin(2 * Math.PI * f0 * 3 * t);

      const sampleVal = Math.max(-28000, Math.min(28000, Math.round(wave * env * 9000)));
      const offset = s * 4 + turn.channel * 2;
      const existing = pcm.readInt16LE(offset);
      pcm.writeInt16LE(Math.max(-32768, Math.min(32767, existing + sampleVal)), offset);
    }
  }

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const header = writeWavHeader(pcm.length, SAMPLE_RATE, CHANNELS);
  fs.writeFileSync(outPath, Buffer.concat([header, pcm]));
}

if (require.main === module) {
  const target = path.resolve(process.cwd(), "public", "demo", "sample-meeting.wav");
  generateDemoWavFile(target);
  console.log(`Generated demo audio at ${target}`);
}
