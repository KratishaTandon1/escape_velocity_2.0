"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.detectBrowserSupport = detectBrowserSupport;
function detectBrowserSupport() {
    if (typeof navigator === "undefined") {
        return { supported: true, browserName: "Desktop Browser", isMobile: false };
    }
    const ua = navigator.userAgent || "";
    const isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
    const isEdge = /\bEdg\//.test(ua);
    const isChrome = /\bChrome\//.test(ua) && !/\bOPR\/|\bOpera\//.test(ua) && !isEdge;
    const isFirefox = /\bFirefox\//.test(ua);
    const isSafari = /\bSafari\//.test(ua) && !/\bChrome\//.test(ua) && !isEdge;
    let browserName = "Unknown Browser";
    if (isEdge)
        browserName = "Microsoft Edge";
    else if (isChrome)
        browserName = "Google Chrome";
    else if (isFirefox)
        browserName = "Mozilla Firefox";
    else if (isSafari)
        browserName = "Apple Safari";
    if (isMobile) {
        return {
            supported: false,
            browserName,
            isMobile: true,
            reason: "Tab audio capture (getDisplayMedia with audio) and AudioWorklet streaming are supported on desktop Chrome and Microsoft Edge only.",
        };
    }
    if (!isChrome && !isEdge) {
        return {
            supported: false,
            browserName,
            isMobile: false,
            reason: `${browserName} does not reliably support shared browser tab audio capture with AudioWorklet streaming. Please open CallNotes in desktop Google Chrome or Microsoft Edge.`,
        };
    }
    const hasAudioWorklet = typeof AudioWorkletNode !== "undefined";
    const hasMediaDevices = typeof navigator.mediaDevices?.getUserMedia === "function";
    if (!hasAudioWorklet || !hasMediaDevices) {
        return {
            supported: false,
            browserName,
            isMobile: false,
            reason: "This browser context is missing AudioWorklet or MediaDevices APIs (ensure you are on HTTPS or localhost).",
        };
    }
    return {
        supported: true,
        browserName,
        isMobile: false,
    };
}
