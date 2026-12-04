"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.AzureSpeechSttProvider = void 0;
const sdk = __importStar(require("microsoft-cognitiveservices-speech-sdk"));
const AZURE_LOCALE_MAP = {
    en: "en-US",
    hi: "hi-IN",
    es: "es-ES",
    fr: "fr-FR",
    de: "de-DE",
    pt: "pt-BR",
    ja: "ja-JP",
};
class AzureSpeechSttProvider {
    name = "azure";
    getKey() {
        return process.env.AZURE_SPEECH_KEY?.trim() || "";
    }
    getRegion() {
        return process.env.AZURE_SPEECH_REGION?.trim() || "";
    }
    isConfigured() {
        return this.getKey().length > 0 && this.getRegion().length > 0;
    }
    async checkHealth() {
        const start = Date.now();
        const key = this.getKey();
        const region = this.getRegion();
        if (!key || !region) {
            return {
                ok: false,
                provider: this.name,
                latencyMs: 0,
                detail: "AZURE_SPEECH_KEY or AZURE_SPEECH_REGION is not configured",
            };
        }
        try {
            const res = await fetch(`https://${region}.api.cognitive.microsoft.com/sts/v1.0/issueToken`, {
                method: "POST",
                headers: { "Ocp-Apim-Subscription-Key": key },
                signal: AbortSignal.timeout(4000),
            });
            const latencyMs = Date.now() - start;
            if (!res.ok) {
                return {
                    ok: false,
                    provider: this.name,
                    latencyMs,
                    detail: `Azure STS returned HTTP ${res.status}`,
                };
            }
            return {
                ok: true,
                provider: this.name,
                latencyMs,
                detail: `Azure Speech (${region}) reachable`,
            };
        }
        catch (err) {
            return {
                ok: false,
                provider: this.name,
                latencyMs: Date.now() - start,
                detail: err instanceof Error ? err.message : "Azure Speech health check failed",
            };
        }
    }
    createSession(config, handlers) {
        return new AzureSpeechSttSession(this.getKey(), this.getRegion(), config, handlers);
    }
}
exports.AzureSpeechSttProvider = AzureSpeechSttProvider;
class AzureSpeechSttSession {
    key;
    region;
    config;
    handlers;
    pushStream = null;
    transcriber = null;
    seqCounter = 0;
    lastClientSentMs;
    closed = false;
    constructor(key, region, config, handlers) {
        this.key = key;
        this.region = region;
        this.config = config;
        this.handlers = handlers;
    }
    async start() {
        if (!this.key || !this.region) {
            throw new Error("AZURE_SPEECH_KEY and AZURE_SPEECH_REGION are required");
        }
        const speechConfig = sdk.SpeechConfig.fromSubscription(this.key, this.region);
        const locale = AZURE_LOCALE_MAP[this.config.language] ||
            (this.config.language === "auto" ? "en-US" : this.config.language);
        speechConfig.speechRecognitionLanguage = locale;
        const format = sdk.AudioStreamFormat.getWaveFormatPCM(this.config.sampleRate || 16000, 16, 1);
        const pushStream = sdk.AudioInputStream.createPushStream(format);
        this.pushStream = pushStream;
        const audioConfig = sdk.AudioConfig.fromStreamInput(pushStream);
        const transcriber = new sdk.ConversationTranscriber(speechConfig, audioConfig);
        this.transcriber = transcriber;
        const emitResult = (result, isFinal) => {
            if (!result || !result.text?.trim())
                return;
            const rawSpeaker = result.speakerId || "Guest-1";
            const speakerId = rawSpeaker.toLowerCase().includes("unknown")
                ? "ch0-spk1"
                : `az-${rawSpeaker}`;
            const speakerLabel = rawSpeaker === "Guest-1"
                ? this.config.hostName || "You"
                : rawSpeaker.replace("Guest-", "Speaker ");
            const startMs = Math.max(0, Math.floor((result.offset ?? 0) / 10000));
            const endMs = Math.max(startMs, startMs + Math.floor((result.duration ?? 0) / 10000));
            this.seqCounter += 1;
            this.handlers.onTranscript({
                seq: this.seqCounter,
                channel: 0,
                speakerId,
                speakerLabel,
                text: result.text.trim(),
                startMs,
                endMs,
                isFinal,
                confidence: 0.92,
                clientSentMs: this.lastClientSentMs,
            });
        };
        transcriber.transcribing = (_s, e) => emitResult(e.result, false);
        transcriber.transcribed = (_s, e) => {
            if (e.result.reason === sdk.ResultReason.RecognizedSpeech) {
                emitResult(e.result, true);
            }
        };
        transcriber.canceled = (_s, e) => {
            if (e.reason === sdk.CancellationReason.Error) {
                this.handlers.onError(new Error(e.errorDetails || "Azure Speech canceled"));
            }
        };
        await new Promise((resolve, reject) => {
            transcriber.startTranscribingAsync(() => {
                this.handlers.onReady?.();
                resolve();
            }, (err) => reject(new Error(err)));
        });
    }
    pushAudio(pcm16Buffer, clientSentMs) {
        if (this.closed || !this.pushStream)
            return;
        if (clientSentMs !== undefined) {
            this.lastClientSentMs = clientSentMs;
        }
        // If client sends stereo PCM16 (mic L + tab R), downmix to mono for Azure ConversationTranscriber
        let monoBuffer = pcm16Buffer;
        if (this.config.channels === 2 && pcm16Buffer.length >= 4) {
            const samplePairs = Math.floor(pcm16Buffer.length / 4);
            monoBuffer = Buffer.allocUnsafe(samplePairs * 2);
            for (let i = 0; i < samplePairs; i++) {
                const left = pcm16Buffer.readInt16LE(i * 4);
                const right = pcm16Buffer.readInt16LE(i * 4 + 2);
                const mixed = Math.max(-32768, Math.min(32767, Math.round((left + right) / 2)));
                monoBuffer.writeInt16LE(mixed, i * 2);
            }
        }
        const arrayBuffer = monoBuffer.buffer.slice(monoBuffer.byteOffset, monoBuffer.byteOffset + monoBuffer.byteLength);
        this.pushStream.write(arrayBuffer);
    }
    async finish() {
        if (this.closed)
            return;
        this.pushStream?.close();
        if (this.transcriber) {
            await new Promise((resolve) => {
                this.transcriber.stopTranscribingAsync(() => resolve(), () => resolve());
            });
        }
        await this.close();
    }
    async close() {
        this.closed = true;
        try {
            this.pushStream?.close();
        }
        catch {
            // ignore
        }
        try {
            this.transcriber?.close();
        }
        catch {
            // ignore
        }
        this.pushStream = null;
        this.transcriber = null;
    }
}
