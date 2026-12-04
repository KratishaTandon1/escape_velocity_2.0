import { detectBrowserSupport } from "./browser-support";

export interface PreflightResult {
  browserOk: boolean;
  browserDetail: string;
  micPermission: "granted" | "prompt" | "denied" | "unknown";
  micDeviceCount: number;
  tabShareSupported: boolean;
  wsLatencyMs: number | null;
  providerOk: boolean;
  providerName: string;
  providerDetail: string;
}

async function measureWsLatency(): Promise<number | null> {
  return new Promise((resolve) => {
    try {
      const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
      const ws = new WebSocket(`${proto}//${window.location.host}/ws/transcribe`);
      const started = performance.now();
      const timeout = setTimeout(() => {
        ws.close();
        resolve(null);
      }, 3000);

      ws.onopen = () => {
        ws.send(JSON.stringify({ type: "ping", clientTs: Date.now() }));
      };
      ws.onmessage = (ev) => {
        try {
          const data = JSON.parse(String(ev.data)) as { type?: string };
          if (data.type === "pong") {
            clearTimeout(timeout);
            const rtt = Math.max(1, Math.round(performance.now() - started));
            ws.close();
            resolve(rtt);
          }
        } catch {
          // ignore
        }
      };
      ws.onerror = () => {
        clearTimeout(timeout);
        resolve(null);
      };
    } catch {
      resolve(null);
    }
  });
}

export async function runPreflightChecks(demoMode: boolean): Promise<PreflightResult> {
  const browser = detectBrowserSupport();

  let micPermission: PreflightResult["micPermission"] = "unknown";
  try {
    if (navigator.permissions?.query) {
      const perm = await navigator.permissions.query({
        name: "microphone" as PermissionName,
      });
      micPermission = perm.state;
    }
  } catch {
    micPermission = "unknown";
  }

  let micDeviceCount = 0;
  try {
    const devices = await navigator.mediaDevices?.enumerateDevices();
    micDeviceCount = devices?.filter((d) => d.kind === "audioinput").length ?? 0;
  } catch {
    micDeviceCount = 0;
  }

  const tabShareSupported = typeof navigator.mediaDevices?.getDisplayMedia === "function";

  const [wsLatencyMs, health] = await Promise.all([
    measureWsLatency(),
    fetch(`/api/health${demoMode ? "?provider=mock" : ""}`)
      .then((r) => r.json())
      .catch(() => null),
  ]);

  return {
    browserOk: browser.supported,
    browserDetail: browser.supported
      ? `${browser.browserName} Desktop (supported)`
      : browser.reason || browser.browserName,
    micPermission,
    micDeviceCount,
    tabShareSupported,
    wsLatencyMs,
    providerOk: Boolean(health?.stt?.ok),
    providerName: String(health?.stt?.provider || "unknown"),
    providerDetail: String(health?.stt?.detail || "Health check unavailable"),
  };
}
