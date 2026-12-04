import "dotenv/config";
import http from "node:http";
import express from "express";
import next from "next";
import { getDb } from "../db";
import { createApiRouter } from "./api";
import { attachTranscribeWebSocket } from "./ws-transcribe";

const dev = process.env.NODE_ENV !== "production";
const hostname = process.env.HOST || "0.0.0.0";
const port = Number(process.env.PORT || 3000);

async function bootstrap() {
  // Initialize SQLite database & migrations before accepting traffic
  getDb();

  const app = next({ dev, hostname, port });
  const handle = app.getRequestHandler();

  await app.prepare();

  const expressApp = express();
  expressApp.disable("x-powered-by");

  // Mount API routes on /api without touching Next.js request bodies
  expressApp.use("/api", createApiRouter());

  // Delegate all page and static requests to Next.js
  expressApp.all("*", (req, res) => {
    return handle(req, res);
  });

  const server = http.createServer(expressApp);
  attachTranscribeWebSocket(server);

  server.listen(port, hostname, () => {
    console.log(
      `> CallNotes ready on http://localhost:${port} (${dev ? "development" : "production"})`
    );
  });
}

bootstrap().catch((err) => {
  console.error("Fatal server startup error:", err);
  process.exit(1);
});
