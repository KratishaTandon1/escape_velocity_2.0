"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.DeepgramSttProvider = void 0;
const ws_1 = __importDefault(require("ws"));
class DeepgramSttProvider {
    name = "deepgram";
    getApiKey() {
        return process.env.DEEPGRAM_API_KEY?.trim() || "";
    }
    isConfigured() {
        return this.getApiKey().length > 0;
    }
    async checkHealth() {
        const start = Date.now();
        const apiKey = this.getApiKey();
        if (!apiKey) {
            return {
                ok: false,
                provider: this.name,
                latencyMs: 0,
                detail: "DEEPGRAM_API_KEY is not configured",
            };
        }
        try {
            const res = await fetch("https://api.deepgram.com/v1/projects", {
                method: "GET",
                headers: { Authorization: `Token ${apiKey}` },
                signal: AbortSignal.timeout(4000),
            });
            const latencyMs = Date.now() - start;
            if (!res.ok) {
                return {
                    ok: false,
                    provider: this.name,
                    latencyMs,
                    detail: `Deepgram API returned HTTP ${res.status}`,
                };
            }
            return {
                ok: true,
                provider: this.name,
                latencyMs,
                detail: "Deepgram Nova-2 streaming reachable",
            };
        }
        catch (err) {
            return {
                ok: false,
                provider: this.name,
                latencyMs: Date.now() - start,
                detail: err instanceof Error ? err.message : "Deepgram health check failed",
            };
        }
    }
    createSession(config, handlers) {
        return new DeepgramSttSession(this.getApiKey(), config, handlers);
    }
}
exports.DeepgramSttProvider = DeepgramSttProvider;
class DeepgramSttSession {
    apiKey;
    config;
    handlers;
    ws = null;
    seqCounter = 0;
    keepAliveTimer = null;
    lastClientSentMs;
    pendingFrames = [];
    isOpen = false;
    closed = false;
    constructor(apiKey, config, handlers) {
        this.apiKey = apiKey;
        this.config = config;
        this.handlers = handlers;
    }
    async start() {
        if (!this.apiKey) {
            throw new Error("DEEPGRAM_API_KEY is required for Deepgram STT");
        }
        const params = new URLSearchParams({
            model: "nova-2",
            encoding: "linear16",
            sample_rate: String(this.config.sampleRate || 16000),
            channels: String(this.config.channels || 1),
            interim_results: "true",
            diarize: "true",
            punctuate: "true",
            smart_format: "true",
            endpointing: "300",
            utterance_end_ms: "1000",
        });
        if (this.config.channels === 2) {
            params.set("multichannel", "true");
        }
        if (!this.config.language || this.config.language === "auto") {
            params.set("detect_language", "true");
        }
        else {
            params.set("language", this.config.language);
        }
        const url = `wss://api.deepgram.com/v1/listen?${params.toString()}`;
        await new Promise((resolve, reject) => {
            const ws = new ws_1.default(url, {
                headers: { Authorization: `Token ${this.apiKey}` },
            });
            this.ws = ws;
            const connectTimeout = setTimeout(() => {
                if (!this.isOpen) {
                    ws.terminate();
                    reject(new Error("Deepgram WebSocket connection timeout"));
                }
            }, 6000);
            ws.on("open", () => {
                clearTimeout(connectTimeout);
                this.isOpen = true;
                for (const frame of this.pendingFrames) {
                    ws.send(frame);
                }
                this.pendingFrames = [];
                this.keepAliveTimer = setInterval(() => {
                    if (ws.readyState === ws_1.default.OPEN) {
                        ws.send(JSON.stringify({ type: "KeepAlive" }));
                    }
                }, 8000);
                this.handlers.onReady?.();
                resolve();
            });
            ws.on("message", (data) => {
                try {
                    const payload = JSON.parse(data.toString());
                    if (payload.type === "Results") {
                        this.handleResults(payload);
                    }
                }
                catch {
                    // Ignore malformed keepalive/metadata messages
                }
            });
            ws.on("error", (err) => {
                clearTimeout(connectTimeout);
                if (!this.isOpen) {
                    reject(err);
                }
                else {
                    this.handlers.onError(err);
                }
            });
            ws.on("close", () => {
                this.isOpen = false;
                if (this.keepAliveTimer) {
                    clearInterval(this.keepAliveTimer);
                    this.keepAliveTimer = null;
                }
            });
        });
    }
    handleResults(payload) {
        const alt = payload.channel?.alternatives?.[0];
        const transcript = alt?.transcript?.trim();
        if (!transcript)
            return;
        const channelIndex = payload.channel_index?.[0] ?? 0;
        const words = alt?.words ?? [];
        const speakerNum = words[0]?.speaker ?? 0;
        let speakerId;
        let speakerLabel;
        if (this.config.channels === 2 && channelIndex === 0) {
            speakerId = "ch0-spk0";
            speakerLabel = this.config.hostName || "You";
        }
        else if (this.config.channels === 2 && channelIndex === 1) {
            speakerId = `ch1-spk${speakerNum + 1}`;
            speakerLabel = `Speaker ${speakerNum + 1}`;
        }
        else {
            speakerId = `ch0-spk${speakerNum}`;
            speakerLabel = speakerNum === 0 ? this.config.hostName || "You" : `Speaker ${speakerNum}`;
        }
        const startMs = Math.max(0, Math.floor((payload.start ?? 0) * 1000));
        const endMs = Math.max(startMs, Math.floor(((payload.start ?? 0) + (payload.duration ?? 0)) * 1000));
        this.seqCounter += 1;
        this.handlers.onTranscript({
            seq: this.seqCounter,
            channel: channelIndex,
            speakerId,
            speakerLabel,
            text: transcript,
            startMs,
            endMs,
            isFinal: Boolean(payload.is_final),
            confidence: alt?.confidence ?? 0.9,
            clientSentMs: this.lastClientSentMs,
            detectedLanguage: payload.channel?.detected_language,
        });
    }
    pushAudio(pcm16Buffer, clientSentMs) {
        if (this.closed)
            return;
        if (clientSentMs !== undefined) {
            this.lastClientSentMs = clientSentMs;
        }
        if (this.ws && this.isOpen && this.ws.readyState === ws_1.default.OPEN) {
            this.ws.send(pcm16Buffer);
        }
        else if (this.pendingFrames.length < 300) {
            this.pendingFrames.push(pcm16Buffer);
        }
    }
    async finish() {
        if (this.closed)
            return;
        if (this.ws && this.ws.readyState === ws_1.default.OPEN) {
            this.ws.send(JSON.stringify({ type: "CloseStream" }));
            await new Promise((r) => setTimeout(r, 350));
        }
        await this.close();
    }
    async close() {
        this.closed = true;
        if (this.keepAliveTimer) {
            clearInterval(this.keepAliveTimer);
            this.keepAliveTimer = null;
        }
        if (this.ws && this.ws.readyState === ws_1.default.OPEN) {
            this.ws.close();
        }
        this.ws = null;
    }
}
