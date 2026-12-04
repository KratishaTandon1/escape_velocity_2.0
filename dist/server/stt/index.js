"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createSttProvider = createSttProvider;
exports.getConfiguredSttName = getConfiguredSttName;
exports.checkSttHealth = checkSttHealth;
const azure_1 = require("./azure");
const deepgram_1 = require("./deepgram");
const mock_1 = require("./mock");
function createSttProvider(overrideName) {
    const configured = (overrideName || process.env.STT_PROVIDER || "deepgram")
        .trim()
        .toLowerCase();
    if (configured === "mock") {
        return new mock_1.MockSttProvider();
    }
    if (configured === "azure") {
        const azure = new azure_1.AzureSpeechSttProvider();
        return azure.isConfigured() ? azure : new mock_1.MockSttProvider();
    }
    const deepgram = new deepgram_1.DeepgramSttProvider();
    if (configured === "deepgram" && deepgram.isConfigured()) {
        return deepgram;
    }
    // Graceful fallback to MockProvider when no API key is configured
    return new mock_1.MockSttProvider();
}
function getConfiguredSttName() {
    return (process.env.STT_PROVIDER || "deepgram").trim().toLowerCase();
}
async function checkSttHealth(overrideProvider) {
    const requested = (overrideProvider || getConfiguredSttName()).toLowerCase();
    if (requested === "mock") {
        return new mock_1.MockSttProvider().checkHealth();
    }
    if (requested === "azure") {
        return new azure_1.AzureSpeechSttProvider().checkHealth();
    }
    if (requested === "deepgram") {
        const dg = new deepgram_1.DeepgramSttProvider();
        if (!dg.isConfigured()) {
            return {
                ok: true,
                provider: "mock (fallback)",
                latencyMs: 1,
                detail: "DEEPGRAM_API_KEY not set — Demo/MockProvider available for offline use",
            };
        }
        return dg.checkHealth();
    }
    return new mock_1.MockSttProvider().checkHealth();
}
