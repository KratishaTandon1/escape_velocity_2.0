"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.MockSttProvider = void 0;
const demo_script_1 = require("./demo-script");
/**
 * Deterministic PCM-clocked Mock STT provider.
 * Tracks audio duration from incoming 16-bit PCM byte counts so that:
 * - Real-time browser Demo mode stays 1:1 synced with sample audio playback.
 * - Offline integration tests and latency benchmarks execute instantaneously when fed PCM frames.
 */
class MockSttProvider {
    name = "mock";
    isConfigured() {
        return true;
    }
    async checkHealth() {
        const start = Date.now();
        return {
            ok: true,
            provider: this.name,
            latencyMs: Math.max(1, Date.now() - start),
            detail: "MockProvider ready (offline demo audio replay)",
        };
    }
    createSession(config, handlers) {
        return new MockSttSession(config, handlers);
    }
}
exports.MockSttProvider = MockSttProvider;
class MockSttSession {
    config;
    handlers;
    totalBytes = 0;
    emittedInterimSteps = new Map();
    finalizedTurns = new Set();
    seqCounter = 0;
    closed = false;
    lastClientSentMs;
    constructor(config, handlers) {
        this.config = config;
        this.handlers = handlers;
    }
    async start() {
        this.handlers.onReady?.();
    }
    getTurnText(turn) {
        const lang = this.config.language;
        if (lang && lang !== "en" && lang !== "auto" && turn.translations?.[lang]) {
            return turn.translations[lang];
        }
        return turn.text;
    }
    resolveSpeakerLabel(turn) {
        if (turn.channel === 0) {
            return this.config.hostName || "You";
        }
        return turn.defaultLabel;
    }
    resolveChannel(turn) {
        return this.config.channels === 2 ? turn.channel : 0;
    }
    pushAudio(pcm16Buffer, clientSentMs) {
        if (this.closed)
            return;
        this.totalBytes += pcm16Buffer.length;
        if (clientSentMs !== undefined) {
            this.lastClientSentMs = clientSentMs;
        }
        const bytesPerSecond = this.config.sampleRate * 2 * this.config.channels;
        const elapsedMs = (this.totalBytes / bytesPerSecond) * 1000;
        const loopDurationMs = 38500;
        const cycleIndex = Math.floor(elapsedMs / loopDurationMs);
        const cycleMs = elapsedMs % loopDurationMs;
        for (const turn of demo_script_1.DEMO_MEETING_SCRIPT) {
            const turnKey = cycleIndex * 100 + turn.id;
            const offsetMs = cycleIndex * loopDurationMs;
            if (this.finalizedTurns.has(turnKey))
                continue;
            const fullText = this.getTurnText(turn);
            const words = fullText.split(" ");
            if (cycleMs >= turn.endMs) {
                this.finalizedTurns.add(turnKey);
                this.seqCounter += 1;
                this.handlers.onTranscript({
                    seq: this.seqCounter,
                    channel: this.resolveChannel(turn),
                    speakerId: turn.speakerId,
                    speakerLabel: this.resolveSpeakerLabel(turn),
                    text: fullText,
                    startMs: offsetMs + turn.startMs,
                    endMs: offsetMs + turn.endMs,
                    isFinal: true,
                    confidence: 0.98,
                    clientSentMs: this.lastClientSentMs,
                    detectedLanguage: this.config.language === "auto" ? "en" : this.config.language,
                });
            }
            else if (cycleMs >= turn.startMs) {
                const progress = Math.min(0.92, Math.max(0.15, (cycleMs - turn.startMs) / Math.max(1, turn.endMs - turn.startMs)));
                const wordCount = Math.max(2, Math.floor(words.length * progress));
                const prevWordCount = this.emittedInterimSteps.get(turnKey) ?? 0;
                if (wordCount > prevWordCount) {
                    this.emittedInterimSteps.set(turnKey, wordCount);
                    this.seqCounter += 1;
                    this.handlers.onTranscript({
                        seq: this.seqCounter,
                        channel: this.resolveChannel(turn),
                        speakerId: turn.speakerId,
                        speakerLabel: this.resolveSpeakerLabel(turn),
                        text: words.slice(0, wordCount).join(" "),
                        startMs: offsetMs + turn.startMs,
                        endMs: offsetMs + Math.floor(cycleMs),
                        isFinal: false,
                        confidence: 0.89,
                        clientSentMs: this.lastClientSentMs,
                        detectedLanguage: this.config.language === "auto" ? "en" : this.config.language,
                    });
                }
            }
        }
    }
    async finish() {
        if (this.closed)
            return;
        // Flush any turn that started with an interim result so no trailing phrase is dropped on Stop
        const bytesPerSecond = this.config.sampleRate * 2 * this.config.channels;
        const elapsedMs = (this.totalBytes / bytesPerSecond) * 1000;
        const loopDurationMs = 38500;
        const cycleIndex = Math.floor(elapsedMs / loopDurationMs);
        const offsetMs = cycleIndex * loopDurationMs;
        for (const turn of demo_script_1.DEMO_MEETING_SCRIPT) {
            const turnKey = cycleIndex * 100 + turn.id;
            if (!this.finalizedTurns.has(turnKey) && this.emittedInterimSteps.has(turnKey)) {
                this.finalizedTurns.add(turnKey);
                this.seqCounter += 1;
                this.handlers.onTranscript({
                    seq: this.seqCounter,
                    channel: this.resolveChannel(turn),
                    speakerId: turn.speakerId,
                    speakerLabel: this.resolveSpeakerLabel(turn),
                    text: this.getTurnText(turn),
                    startMs: offsetMs + turn.startMs,
                    endMs: offsetMs + Math.max(turn.startMs + 500, Math.floor(elapsedMs)),
                    isFinal: true,
                    confidence: 0.96,
                    clientSentMs: this.lastClientSentMs,
                    detectedLanguage: this.config.language === "auto" ? "en" : this.config.language,
                });
            }
        }
        this.closed = true;
    }
    async close() {
        this.closed = true;
    }
}
