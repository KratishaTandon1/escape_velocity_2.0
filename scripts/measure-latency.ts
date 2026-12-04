import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import WebSocket from "ws";
import { getDb } from "../src/db";
import { attachTranscribeWebSocket } from "../src/server/ws-transcribe";

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * p) - 1));
  return sorted[idx];
}

async function run() {
  process.env.DATABASE_URL = process.env.DATABASE_URL || ":memory:";
  getDb();

  const server = http.createServer();
  attachTranscribeWebSocket(server);

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 3099;
  const wsUrl = `ws://127.0.0.1:${port}/ws/transcribe`;

  const wavPath = path.resolve(process.cwd(), "public", "demo", "sample-meeting.wav");
  const wav = fs.readFileSync(wavPath).subarray(44);
  const latencies: number[] = [];
  let interimCount = 0;
  let finalCount = 0;

  await new Promise<void>((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    ws.on("error", reject);
    ws.on("open", () => {
      ws.send(
        JSON.stringify({
          type: "start",
          meetingId: `mtg_lat_${Date.now()}`,
          sampleRate: 16000,
          channels: 2,
          language: "en",
          hostName: "Benchmark",
          demoMode: true,
        })
      );
    });

    ws.on("message", async (raw) => {
      const msg = JSON.parse(raw.toString()) as {
        type: string;
        isFinal?: boolean;
        clientSentMs?: number;
      };

      if (msg.type === "ready") {
        // Stream 100ms frames at accelerated pace (10ms interval) to benchmark WS + STT round-trip
        const frameSize = 6400; // 100ms stereo 16kHz PCM16
        for (let off = 0; off < wav.length; off += frameSize) {
          const hdr = Buffer.alloc(12);
          hdr.write("CN01", 0, "ascii");
          hdr.writeDoubleLE(Date.now(), 4);
          ws.send(Buffer.concat([hdr, wav.subarray(off, off + frameSize)]));
          await new Promise((r) => setTimeout(r, 3));
        }
        ws.send(JSON.stringify({ type: "stop" }));
      } else if (msg.type === "transcript") {
        if (typeof msg.clientSentMs === "number") {
          latencies.push(Math.max(0, Date.now() - msg.clientSentMs));
        }
        if (msg.isFinal) finalCount += 1;
        else interimCount += 1;
      } else if (msg.type === "stopped") {
        ws.close();
        resolve();
      }
    });
  });

  server.close();
  latencies.sort((a, b) => a - b);

  const summary = {
    framesMeasured: latencies.length,
    interimEvents: interimCount,
    finalEvents: finalCount,
    minMs: latencies[0] ?? 0,
    p50Ms: percentile(latencies, 0.5),
    p95Ms: percentile(latencies, 0.95),
    maxMs: latencies[latencies.length - 1] ?? 0,
    targetUnder2000Ms: percentile(latencies, 0.95) < 2000,
  };

  console.log("CallNotes WS -> MockProvider Latency Benchmark:");
  console.log(JSON.stringify(summary, null, 2));
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
