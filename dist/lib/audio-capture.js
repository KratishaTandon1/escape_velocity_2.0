"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.TabAudioMissingError = void 0;
exports.startAudioCapture = startAudioCapture;
class TabAudioMissingError extends Error {
    constructor() {
        super("No tab audio was shared. In the browser share picker, choose a Chrome/Edge tab and check 'Also share tab audio' before clicking Share.");
        this.name = "TabAudioMissingError";
    }
}
exports.TabAudioMissingError = TabAudioMissingError;
async function startAudioCapture(opts) {
    const { sourceMode, demoMode, onPcmFrame, onLevels, onShareEndedByBrowser } = opts;
    const audioCtx = new AudioContext({ sampleRate: 48000 });
    await audioCtx.resume();
    await audioCtx.audioWorklet.addModule("/worklets/pcm-processor.js");
    const channels = demoMode ? 2 : sourceMode === "both" ? 2 : 1;
    const workletNode = new AudioWorkletNode(audioCtx, "pcm16-downsample-processor", {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        channelCount: channels,
        channelCountMode: "explicit",
        processorOptions: {
            targetSampleRate: 16000,
            channels,
        },
    });
    workletNode.port.onmessage = (event) => {
        const data = event.data;
        if (data?.type === "pcm" && data.buffer) {
            onPcmFrame(data.buffer);
            if (demoMode || sourceMode === "both") {
                onLevels({ mic: data.rmsLeft ?? 0, tab: data.rmsRight ?? 0 });
            }
            else if (sourceMode === "mic") {
                onLevels({ mic: data.rmsLeft ?? 0, tab: 0 });
            }
            else {
                onLevels({ mic: 0, tab: data.rmsLeft ?? 0 });
            }
        }
    };
    // Silent sink keeps AudioWorklet graph active without echoing mic audio to speakers
    const silentGain = audioCtx.createGain();
    silentGain.gain.value = 0;
    workletNode.connect(silentGain);
    silentGain.connect(audioCtx.destination);
    const mediaDest = audioCtx.createMediaStreamDestination();
    const activeStreams = [];
    let demoSourceNode = null;
    let demoMonitorGain = null;
    let stopped = false;
    const cleanupStreams = () => {
        for (const s of activeStreams) {
            for (const track of s.getTracks()) {
                track.stop();
            }
        }
    };
    try {
        if (demoMode) {
            const response = await fetch("/demo/sample-meeting.wav");
            if (!response.ok) {
                throw new Error("Could not load bundled demo audio (/demo/sample-meeting.wav)");
            }
            const arrayBuf = await response.arrayBuffer();
            const decoded = await audioCtx.decodeAudioData(arrayBuf);
            demoSourceNode = audioCtx.createBufferSource();
            demoSourceNode.buffer = decoded;
            demoSourceNode.loop = true;
            demoMonitorGain = audioCtx.createGain();
            demoMonitorGain.gain.value = 0.0; // Muted by default so demos don't feedback in quiet rooms; toggleable in UI
            demoSourceNode.connect(workletNode);
            demoSourceNode.connect(mediaDest);
            demoSourceNode.connect(demoMonitorGain);
            demoMonitorGain.connect(audioCtx.destination);
            demoSourceNode.start(0);
        }
        else {
            let micStream = null;
            let tabStream = null;
            if (sourceMode === "mic" || sourceMode === "both") {
                micStream = await navigator.mediaDevices.getUserMedia({
                    audio: {
                        echoCancellation: true,
                        noiseSuppression: true,
                        autoGainControl: true,
                    },
                    video: false,
                });
                activeStreams.push(micStream);
            }
            if (sourceMode === "tab" || sourceMode === "both") {
                tabStream = await navigator.mediaDevices.getDisplayMedia({
                    video: true,
                    audio: true,
                });
                activeStreams.push(tabStream);
                // Stop & discard video tracks immediately as required
                for (const vTrack of tabStream.getVideoTracks()) {
                    vTrack.stop();
                    tabStream.removeTrack(vTrack);
                }
                const tabAudioTracks = tabStream.getAudioTracks();
                if (tabAudioTracks.length === 0) {
                    cleanupStreams();
                    throw new TabAudioMissingError();
                }
                // End recording gracefully if user clicks "Stop sharing" in Chrome/Edge bar
                tabAudioTracks[0].addEventListener("ended", () => {
                    if (!stopped) {
                        onShareEndedByBrowser();
                    }
                });
            }
            if (sourceMode === "both" && micStream && tabStream) {
                const merger = audioCtx.createChannelMerger(2);
                const micSource = audioCtx.createMediaStreamSource(micStream);
                const tabSource = audioCtx.createMediaStreamSource(tabStream);
                // Channel 0 = Mic (You), Channel 1 = Shared tab (Remote speakers)
                micSource.connect(merger, 0, 0);
                tabSource.connect(merger, 0, 1);
                merger.connect(workletNode);
                micSource.connect(mediaDest);
                tabSource.connect(mediaDest);
            }
            else if (sourceMode === "mic" && micStream) {
                const micSource = audioCtx.createMediaStreamSource(micStream);
                micSource.connect(workletNode);
                micSource.connect(mediaDest);
            }
            else if (sourceMode === "tab" && tabStream) {
                const tabSource = audioCtx.createMediaStreamSource(tabStream);
                tabSource.connect(workletNode);
                tabSource.connect(mediaDest);
            }
        }
    }
    catch (err) {
        cleanupStreams();
        await audioCtx.close().catch(() => { });
        throw err;
    }
    // Record WebM audio in parallel for playback & highlight seeking
    const recordedChunks = [];
    let mediaRecorder = null;
    try {
        const mimeType = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
            ? "audio/webm;codecs=opus"
            : "audio/webm";
        mediaRecorder = new MediaRecorder(mediaDest.stream, { mimeType });
        mediaRecorder.ondataavailable = (e) => {
            if (e.data && e.data.size > 0) {
                recordedChunks.push(e.data);
            }
        };
        mediaRecorder.start(500);
    }
    catch {
        mediaRecorder = null;
    }
    return {
        channels,
        setDemoAudioMuted(muted) {
            if (demoMonitorGain) {
                demoMonitorGain.gain.value = muted ? 0 : 0.25;
            }
        },
        async stop() {
            stopped = true;
            let audioBlob = null;
            if (mediaRecorder && mediaRecorder.state !== "inactive") {
                audioBlob = await new Promise((resolve) => {
                    const recorder = mediaRecorder;
                    const timeout = setTimeout(() => {
                        resolve(recordedChunks.length > 0
                            ? new Blob(recordedChunks, { type: "audio/webm" })
                            : null);
                    }, 1200);
                    recorder.onstop = () => {
                        clearTimeout(timeout);
                        resolve(recordedChunks.length > 0
                            ? new Blob(recordedChunks, { type: "audio/webm" })
                            : null);
                    };
                    recorder.stop();
                });
            }
            try {
                demoSourceNode?.stop();
            }
            catch {
                // ignore
            }
            workletNode.disconnect();
            cleanupStreams();
            await audioCtx.close().catch(() => { });
            return audioBlob;
        },
    };
}
