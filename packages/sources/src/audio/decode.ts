/** Target analysis sample rate for preview alignment (11025 Hz mono). */
export const ANALYSIS_RATE = 11025;

export type Decoder = (data: ArrayBuffer) => Promise<Float32Array>;

/** Browser / extension side panel: Web Audio decodes AAC/M4A and resamples to the context rate. */
export const decodeBrowser: Decoder = async (data) => {
  const Ctx: typeof OfflineAudioContext = (globalThis as any).OfflineAudioContext ?? (globalThis as any).webkitOfflineAudioContext;
  const ctx = new Ctx(1, ANALYSIS_RATE * 31, ANALYSIS_RATE);
  const buf = await ctx.decodeAudioData(data.slice(0));
  const n = buf.length;
  const out = new Float32Array(n);
  const ch = buf.numberOfChannels;
  for (let c = 0; c < ch; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < n; i++) out[i] += d[i] / ch;
  }
  return out;
};
