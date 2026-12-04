/**
 * AudioWorkletProcessor that downsamples incoming audio (typically 44.1kHz or 48kHz)
 * to 16kHz Int16 PCM in ~100ms frames (1600 samples per channel) and computes
 * per-channel RMS levels for live meters.
 */
class Pcm16DownsampleProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const opts = options?.processorOptions || {};
    this.targetSampleRate = opts.targetSampleRate || 16000;
    this.targetChannels = opts.channels === 2 ? 2 : 1;
    this.chunkSamples = Math.floor(this.targetSampleRate * 0.1); // 100ms = 1600 frames

    this.ratio = sampleRate / this.targetSampleRate;
    this.phase = 0;
    this.prevL = 0;
    this.prevR = 0;

    this.outBuffer = new Int16Array(this.chunkSamples * this.targetChannels);
    this.outOffset = 0;

    this.sqSumL = 0;
    this.sqSumR = 0;
    this.rmsCount = 0;
  }

  static clampToInt16(sample) {
    const s = Math.max(-1, Math.min(1, sample));
    return s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff);
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || input.length === 0) {
      return true;
    }

    const ch0 = input[0];
    if (!ch0 || ch0.length === 0) {
      return true;
    }
    const ch1 = input.length > 1 && input[1]?.length ? input[1] : ch0;
    const len = ch0.length;

    // Accumulate RMS on native input samples
    for (let i = 0; i < len; i++) {
      const l = ch0[i];
      const r = ch1[i];
      this.sqSumL += l * l;
      this.sqSumR += r * r;
    }
    this.rmsCount += len;

    // Linear-interpolated resampling from `sampleRate` to `targetSampleRate`
    while (this.phase < len) {
      const idx = Math.floor(this.phase);
      const frac = this.phase - idx;

      const sL0 = idx === 0 ? this.prevL : ch0[idx - 1];
      const sL1 = ch0[idx];
      const valL = sL0 + (sL1 - sL0) * frac;

      if (this.targetChannels === 2) {
        const sR0 = idx === 0 ? this.prevR : ch1[idx - 1];
        const sR1 = ch1[idx];
        const valR = sR0 + (sR1 - sR0) * frac;

        this.outBuffer[this.outOffset * 2] = Pcm16DownsampleProcessor.clampToInt16(valL);
        this.outBuffer[this.outOffset * 2 + 1] = Pcm16DownsampleProcessor.clampToInt16(valR);
      } else {
        this.outBuffer[this.outOffset] = Pcm16DownsampleProcessor.clampToInt16(valL);
      }

      this.outOffset += 1;

      if (this.outOffset >= this.chunkSamples) {
        const rmsLeft = this.rmsCount > 0 ? Math.sqrt(this.sqSumL / this.rmsCount) : 0;
        const rmsRight = this.rmsCount > 0 ? Math.sqrt(this.sqSumR / this.rmsCount) : 0;
        const copy = new Int16Array(this.outBuffer);
        this.port.postMessage(
          {
            type: "pcm",
            buffer: copy.buffer,
            rmsLeft: Math.min(1, rmsLeft * 2.5),
            rmsRight: Math.min(1, rmsRight * 2.5),
          },
          [copy.buffer]
        );
        this.outOffset = 0;
        this.sqSumL = 0;
        this.sqSumR = 0;
        this.rmsCount = 0;
      }

      this.phase += this.ratio;
    }

    this.phase -= len;
    this.prevL = ch0[len - 1];
    this.prevR = ch1[len - 1];

    return true;
  }
}

registerProcessor("pcm16-downsample-processor", Pcm16DownsampleProcessor);
