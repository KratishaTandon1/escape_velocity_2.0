"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.runPreflightChecks = runPreflightChecks;
const browser_support_1 = require("./browser-support");
async function measureWsLatency() {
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
                    const data = JSON.parse(String(ev.data));
                    if (data.type === "pong") {
                        clearTimeout(timeout);
                        const rtt = Math.max(1, Math.round(performance.now() - started));
                        ws.close();
                        resolve(rtt);
                    }
                }
                catch {
                    // ignore
                }
            };
            ws.onerror = () => {
                clearTimeout(timeout);
                resolve(null);
            };
        }
        catch {
            resolve(null);
        }
    });
}
async function runPreflightChecks(demoMode) {
    const browser = (0, browser_support_1.detectBrowserSupport)();
    let micPermission = "unknown";
    try {
        if (navigator.permissions?.query) {
            const perm = await navigator.permissions.query({
                name: "microphone",
            });
            micPermission = perm.state;
        }
    }
    catch {
        micPermission = "unknown";
    }
    let micDeviceCount = 0;
    try {
        const devices = await navigator.mediaDevices?.enumerateDevices();
        micDeviceCount = devices?.filter((d) => d.kind === "audioinput").length ?? 0;
    }
    catch {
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
