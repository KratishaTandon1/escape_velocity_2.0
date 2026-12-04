"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.attachTranscribeWebSocket = attachTranscribeWebSocket;
const ws_1 = require("ws");
const repository_1 = require("../db/repository");
const stt_1 = require("./stt");
const MAGIC = Buffer.from("CN01", "ascii");
function unwrapAudioFrame(buf) {
    if (buf.length >= 12 && buf.subarray(0, 4).equals(MAGIC)) {
        const clientSentMs = buf.readDoubleLE(4);
        return { pcm: buf.subarray(12), clientSentMs };
    }
    return { pcm: buf };
}
function attachTranscribeWebSocket(upgradeTarget) {
    const wss = new ws_1.WebSocketServer({ noServer: true });
    upgradeTarget.on("upgrade", (req, socket, head) => {
        const urlPath = (req.url || "").split("?")[0];
        if (urlPath !== "/ws/transcribe") {
            // Allow Next.js HMR / other upgrade listeners to handle non-transcribe paths
            return;
        }
        wss.handleUpgrade(req, socket, head, (ws) => {
            wss.emit("connection", ws, req);
        });
    });
    wss.on("connection", (ws) => {
        let sttSession = null;
        let activeMeetingId = null;
        let speakerAliases = {};
        let closed = false;
        const sendJson = (obj) => {
            if (ws.readyState === ws_1.WebSocket.OPEN) {
                ws.send(JSON.stringify(obj));
            }
        };
        ws.on("message", async (rawData, isBinary) => {
            if (closed)
                return;
            if (isBinary) {
                if (!sttSession)
                    return;
                const buf = Buffer.isBuffer(rawData)
                    ? rawData
                    : Buffer.from(rawData);
                const { pcm, clientSentMs } = unwrapAudioFrame(buf);
                if (pcm.length > 0) {
                    sttSession.pushAudio(pcm, clientSentMs);
                }
                return;
            }
            let msg;
            try {
                msg = JSON.parse(rawData.toString());
            }
            catch {
                sendJson({
                    type: "error",
                    code: "BAD_JSON",
                    message: "Invalid JSON control message",
                    recoverable: true,
                });
                return;
            }
            const type = String(msg.type || "");
            if (type === "ping") {
                sendJson({
                    type: "pong",
                    clientTs: msg.clientTs ?? Date.now(),
                    serverTs: Date.now(),
                });
                return;
            }
            if (type === "update_speaker") {
                const spkId = String(msg.speakerId || "");
                const label = String(msg.label || "").trim();
                if (spkId && label) {
                    speakerAliases[spkId] = label;
                }
                return;
            }
            if (type === "start") {
                try {
                    if (sttSession) {
                        await sttSession.close();
                        sttSession = null;
                    }
                    const meetingId = String(msg.meetingId || "").trim() || `mtg_${Date.now()}`;
                    const sampleRate = Number(msg.sampleRate) || 16000;
                    const channels = Number(msg.channels) === 2 ? 2 : 1;
                    const language = String(msg.language || "en");
                    const hostName = String(msg.hostName || "You").trim() || "You";
                    const demoMode = Boolean(msg.demoMode);
                    const providerOverride = demoMode
                        ? "mock"
                        : typeof msg.provider === "string"
                            ? msg.provider
                            : undefined;
                    activeMeetingId = meetingId;
                    let existing = await (0, repository_1.getMeetingById)(meetingId);
                    if (!existing) {
                        existing = await (0, repository_1.createMeeting)({
                            id: meetingId,
                            hostName,
                            sourceMode: channels === 2 ? "both" : "mic",
                            language,
                        });
                    }
                    speakerAliases = { ...existing.speakerAliases };
                    const provider = (0, stt_1.createSttProvider)(providerOverride);
                    sttSession = provider.createSession({
                        meetingId,
                        sampleRate,
                        channels,
                        language,
                        hostName,
                    }, {
                        onReady: () => {
                            sendJson({
                                type: "ready",
                                provider: provider.name,
                                meetingId,
                                serverTs: Date.now(),
                            });
                        },
                        onTranscript: (ev) => {
                            const resolvedLabel = speakerAliases[ev.speakerId] || ev.speakerLabel;
                            sendJson({
                                type: "transcript",
                                seq: ev.seq,
                                channel: ev.channel,
                                speakerId: ev.speakerId,
                                speakerLabel: resolvedLabel,
                                text: ev.text,
                                startMs: ev.startMs,
                                endMs: ev.endMs,
                                isFinal: ev.isFinal,
                                confidence: ev.confidence,
                                clientSentMs: ev.clientSentMs,
                                serverEmittedMs: Date.now(),
                                detectedLanguage: ev.detectedLanguage,
                            });
                            if (ev.isFinal && activeMeetingId) {
                                void (0, repository_1.addTranscriptSegment)({
                                    meetingId: activeMeetingId,
                                    seq: ev.seq,
                                    speakerId: ev.speakerId,
                                    speakerLabel: resolvedLabel,
                                    channel: ev.channel,
                                    text: ev.text,
                                    startMs: ev.startMs,
                                    endMs: ev.endMs,
                                    isFinal: true,
                                    confidence: ev.confidence,
                                }).catch((dbErr) => {
                                    console.error("[ws/transcribe] Failed to persist segment:", dbErr);
                                });
                            }
                        },
                        onError: (err) => {
                            sendJson({
                                type: "error",
                                code: "STT_STREAM_ERROR",
                                message: err.message || "STT provider error",
                                recoverable: true,
                            });
                        },
                    });
                    await sttSession.start();
                }
                catch (err) {
                    sendJson({
                        type: "error",
                        code: "START_FAILED",
                        message: err instanceof Error ? err.message : "Failed to start transcription",
                        recoverable: false,
                    });
                }
                return;
            }
            if (type === "stop") {
                try {
                    await sttSession?.finish();
                    sttSession = null;
                    sendJson({ type: "stopped", meetingId: activeMeetingId, serverTs: Date.now() });
                }
                catch (err) {
                    sendJson({
                        type: "error",
                        code: "STOP_FAILED",
                        message: err instanceof Error ? err.message : "Failed to stop transcription",
                        recoverable: true,
                    });
                }
            }
        });
        ws.on("close", () => {
            closed = true;
            if (sttSession) {
                void sttSession.close();
                sttSession = null;
            }
        });
    });
    return wss;
}
