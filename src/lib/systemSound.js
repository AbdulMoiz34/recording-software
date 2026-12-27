// The computer's sound (the student's voice in Teams), shared together with the screen.

// Record it exactly as it is played. Without this, Chrome treats it like a microphone: its automatic
// gain can turn the whole computer sound down until the student is practically silent, and its noise
// suppression cuts into the voice. The track still looks live and not muted.
export const SYSTEM_AUDIO = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };

const TONE_HZ = 7000;
const TONE_GAIN = 0.003; // about -50 dB: too quiet to notice
const toDb = (x) => 20 * Math.log10(Math.max(x, 1e-10));

export function createMeter(ctx) {
  const a = ctx.createAnalyser();
  a.fftSize = 32768; // the last 0.7 s
  a.smoothingTimeConstant = 0;
  return a;
}

// How loud the last 0.7 s were, in dB (speech is around -25, silence below -100)
export function loudness(meter) {
  const buf = new Float32Array(meter.fftSize);
  meter.getFloatTimeDomainData(buf);
  return toDb(Math.sqrt(buf.reduce((sum, x) => sum + x * x, 0) / buf.length));
}
export const HEARD_DB = -60;
export const TALKING_DB = -45; // the teacher's microphone while somebody talks

// Does the shared sound really arrive? Plays a very quiet tone on the computer and looks for it in the
// shared sound (any other sound there is just as good). Resolves within 5 s.
export async function soundArrives(ctx, meter) {
  const tone = ctx.createOscillator(), gain = ctx.createGain();
  tone.frequency.value = TONE_HZ;
  gain.gain.value = TONE_GAIN;
  tone.connect(gain).connect(ctx.destination);
  tone.start();
  const bin = Math.round((TONE_HZ * meter.fftSize) / ctx.sampleRate);
  const levels = new Float32Array(meter.frequencyBinCount);
  let ok = false, toneDb = -200;
  for (let i = 0; i < 20 && !ok; i++) {
    await new Promise((r) => setTimeout(r, 250));
    if (ctx.state === 'closed') break;
    meter.getFloatFrequencyData(levels);
    toneDb = Math.max(toneDb, levels[bin - 1], levels[bin], levels[bin + 1]);
    ok = toneDb > -95 || loudness(meter) > HEARD_DB;
  }
  try { tone.stop(); } catch { /* the recording was stopped meanwhile */ }
  return { ok, toneDb: Math.round(toneDb) };
}
