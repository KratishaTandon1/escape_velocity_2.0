"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
require("dotenv/config");
const node_http_1 = __importDefault(require("node:http"));
const express_1 = __importDefault(require("express"));
const next_1 = __importDefault(require("next"));
const db_1 = require("../db");
const api_1 = require("./api");
const ws_transcribe_1 = require("./ws-transcribe");
const dev = process.env.NODE_ENV !== "production";
const hostname = process.env.HOST || "0.0.0.0";
const port = Number(process.env.PORT || 3000);
async function bootstrap() {
    // Initialize SQLite database & migrations before accepting traffic
    (0, db_1.getDb)();
    const app = (0, next_1.default)({ dev, hostname, port });
    const handle = app.getRequestHandler();
    await app.prepare();
    const expressApp = (0, express_1.default)();
    expressApp.disable("x-powered-by");
    // Mount API routes on /api without touching Next.js request bodies
    expressApp.use("/api", (0, api_1.createApiRouter)());
    // Delegate all page and static requests to Next.js
    expressApp.all("*", (req, res) => {
        return handle(req, res);
    });
    const server = node_http_1.default.createServer(expressApp);
    (0, ws_transcribe_1.attachTranscribeWebSocket)(server);
    server.listen(port, hostname, () => {
        console.log(`> CallNotes ready on http://localhost:${port} (${dev ? "development" : "production"})`);
    });
}
bootstrap().catch((err) => {
    console.error("Fatal server startup error:", err);
    process.exit(1);
});
