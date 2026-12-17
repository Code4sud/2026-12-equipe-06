/**
 * Audio helpers for chat dictation.
 *
 * Browsers record compressed audio (WebM/Opus in Chrome and Firefox, MP4/AAC
 * in Safari) and Oreus does not accept WebM. The recording is therefore
 * decoded and re-encoded as 16 kHz mono 16-bit PCM WAV, the input rate of
 * Qwen3-ASR: one format for every browser, small enough to upload quickly.
 */

/** Sample rate sent to the speech model. */
export const TARGET_RATE = 16000;
/** Clips shorter than this are accidental clicks, not speech. */
export const MIN_SECONDS = 0.3;
/** Below this peak amplitude (0..1) the microphone captured nothing usable. */
export const SILENCE_PEAK = 0.01;

/** Recorder formats in order of preference; the browser default is used if none is supported. */
const MIME_TYPES = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"];

export function pickMimeType(isSupported: (type: string) => boolean): string | undefined {
  return MIME_TYPES.find((t) => {
    try {
      return isSupported(t);
    } catch {
      return false;
    }
  });
}

/** Highest absolute sample value (0 for silence, 1 for full scale). */
export function peakLevel(samples: Float32Array): number {
  let peak = 0;
  for (let i = 0; i < samples.length; i++) {
    const v = Math.abs(samples[i]);
    if (v > peak) peak = v;
  }
  return peak;
}

/** Mono float samples (-1..1) -> 16-bit PCM WAV file. */
export function encodeWav(samples: Float32Array, sampleRate: number): ArrayBuffer {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const text = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };
  text(0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  text(8, "WAVE");
  text(12, "fmt ");
  view.setUint32(16, 16, true); // fmt chunk size
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  text(36, "data");
  view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return buffer;
}

/** Appends dictated text to what is already typed, with one space between. */
export function joinTranscript(draft: string, text: string): string {
  const t = text.trim();
  if (!t) return draft;
  if (!draft.trim()) return t;
  return /\s$/.test(draft) ? draft + t : `${draft} ${t}`;
}

/** getUserMedia / MediaRecorder failure -> message for the operator. */
export function micErrorMessage(err: unknown): string {
  const name = typeof err === "object" && err !== null && "name" in err ? String(err.name) : "";
  switch (name) {
    case "NotAllowedError":
    case "SecurityError":
      return "Accès au micro refusé. Autorisez le micro dans les réglages du navigateur pour dicter.";
    case "NotFoundError":
    case "OverconstrainedError":
      return "Aucun micro détecté.";
    case "NotReadableError":
    case "AbortError":
      return "Le micro est indisponible (déjà utilisé par une autre application ?).";
    default:
      return "Impossible de démarrer l'enregistrement.";
  }
}

export interface Recording {
  wav: Blob;
  seconds: number;
  peak: number;
}

/** Browser recording (any format the browser can decode) -> 16 kHz mono WAV. */
export async function recordingToWav(blob: Blob): Promise<Recording> {
  const ctx = new AudioContext();
  let decoded: AudioBuffer;
  try {
    decoded = await ctx.decodeAudioData(await blob.arrayBuffer());
  } finally {
    void ctx.close();
  }
  // resampling and downmixing in one pass: a mono offline context at the target rate
  const length = Math.max(1, Math.ceil(decoded.duration * TARGET_RATE));
  const offline = new OfflineAudioContext(1, length, TARGET_RATE);
  const source = offline.createBufferSource();
  source.buffer = decoded;
  source.connect(offline.destination);
  source.start();
  const rendered = await offline.startRendering();
  const samples = rendered.getChannelData(0);
  return {
    wav: new Blob([encodeWav(samples, TARGET_RATE)], { type: "audio/wav" }),
    seconds: decoded.duration,
    peak: peakLevel(samples),
  };
}
