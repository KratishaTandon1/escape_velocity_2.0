import { AzureSpeechSttProvider } from "./azure";
import { DeepgramSttProvider } from "./deepgram";
import { MockSttProvider } from "./mock";
import type { SttProvider } from "./types";

export function createSttProvider(overrideName?: string): SttProvider {
  const configured = (overrideName || process.env.STT_PROVIDER || "deepgram")
    .trim()
    .toLowerCase();

  if (configured === "mock") {
    return new MockSttProvider();
  }
  if (configured === "azure") {
    const azure = new AzureSpeechSttProvider();
    return azure.isConfigured() ? azure : new MockSttProvider();
  }
  const deepgram = new DeepgramSttProvider();
  if (configured === "deepgram" && deepgram.isConfigured()) {
    return deepgram;
  }

  // Graceful fallback to MockProvider when no API key is configured
  return new MockSttProvider();
}

export function getConfiguredSttName(): string {
  return (process.env.STT_PROVIDER || "deepgram").trim().toLowerCase();
}

export async function checkSttHealth(overrideProvider?: string) {
  const requested = (overrideProvider || getConfiguredSttName()).toLowerCase();
  if (requested === "mock") {
    return new MockSttProvider().checkHealth();
  }
  if (requested === "azure") {
    return new AzureSpeechSttProvider().checkHealth();
  }
  if (requested === "deepgram") {
    const dg = new DeepgramSttProvider();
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
  return new MockSttProvider().checkHealth();
}
