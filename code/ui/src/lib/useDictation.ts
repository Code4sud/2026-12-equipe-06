import { useCallback, useEffect, useRef, useState } from "react";
import { MIN_SECONDS, SILENCE_PEAK, micErrorMessage, pickMimeType, recordingToWav } from "./audio";

/** idle → requesting (permission prompt) → recording → transcribing → idle */
export type DictationState = "idle" | "requesting" | "recording" | "transcribing";

interface Options {
  /** receives the recognized text, ready to insert in the composer */
  onText: (text: string) => void;
  /** recording stops by itself after this many seconds */
  maxSeconds?: number;
  /** transcription endpoint on the agent server (the Oreus key stays there) */
  endpoint?: string;
  /** client-side limit for the transcription request */
  timeoutMs?: number;
}

/**
 * Dictation is hidden from the interface for now: the microphone button is not rendered and the settings window
 * does not mention it. Everything else stays in place (this hook, audio.ts, POST /transcribe, the ASR settings), so
 * setting this to true brings the feature back as it was, still only when the server has an ASR key.
 */
export const DICTATION_UI_ENABLED = false;

export function dictationSupported(): boolean {
  return (
    typeof navigator !== "undefined" &&
    Boolean(navigator.mediaDevices?.getUserMedia) &&
    typeof MediaRecorder !== "undefined" &&
    typeof AudioContext !== "undefined"
  );
}

/**
 * Microphone dictation: records the operator's voice, sends it to the agent
 * server for transcription (Qwen3-ASR on Oreus) and hands back the text.
 * The microphone is released as soon as recording stops, on cancel and on
 * unmount; a pending transcription request is aborted on cancel and unmount.
 */
export function useDictation({ onText, maxSeconds = 120, endpoint = "/transcribe", timeoutMs = 90_000 }: Options) {
  const [state, setState] = useState<DictationState>("idle");
  const [error, setError] = useState<string | null>(null);
  const [elapsed, setElapsed] = useState(0);

  const onTextRef = useRef(onText);
  useEffect(() => {
    onTextRef.current = onText;
  }, [onText]);

  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const tickRef = useRef<number | undefined>(undefined);
  const abortRef = useRef<AbortController | null>(null);
  const cancelledRef = useRef(false);
  const mountedRef = useRef(true);
  const busyRef = useRef(false); // guards against double starts before React re-renders

  const release = useCallback(() => {
    if (tickRef.current !== undefined) window.clearInterval(tickRef.current);
    tickRef.current = undefined;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  }, []);

  const finish = useCallback(
    async (mimeType: string) => {
      release();
      recorderRef.current = null;
      const chunks = chunksRef.current;
      chunksRef.current = [];
      if (cancelledRef.current || !mountedRef.current) {
        busyRef.current = false;
        if (mountedRef.current) setState("idle");
        return;
      }
      setState("transcribing");
      const controller = new AbortController();
      abortRef.current = controller;
      const timer = window.setTimeout(() => controller.abort(), timeoutMs);
      try {
        const blob = new Blob(chunks, { type: mimeType });
        if (blob.size === 0) throw new Error("Enregistrement vide : réessayez.");
        let rec;
        try {
          rec = await recordingToWav(blob);
        } catch {
          throw new Error("Enregistrement illisible (vide ou format non pris en charge par ce navigateur).");
        }
        if (rec.seconds < MIN_SECONDS) throw new Error("Enregistrement trop court : maintenez la dictée un peu plus longtemps.");
        if (rec.peak < SILENCE_PEAK) throw new Error("Aucun son capté : vérifiez le micro.");
        let res: Response;
        try {
          res = await fetch(endpoint, {
            method: "POST",
            headers: { "Content-Type": "audio/wav" },
            body: rec.wav,
            signal: controller.signal,
          });
        } catch (err) {
          if (controller.signal.aborted && !cancelledRef.current) {
            throw new Error("La transcription a pris trop de temps : réessayez.");
          }
          throw err instanceof DOMException && err.name === "AbortError" ? err : new Error("Serveur de dictée injoignable.");
        }
        const data = await res.json().catch(() => null);
        if (!res.ok) throw new Error(data?.detail ?? `Transcription impossible (HTTP ${res.status}).`);
        const text = typeof data?.text === "string" ? data.text.trim() : "";
        if (!text) throw new Error("Aucune parole reconnue.");
        if (mountedRef.current && !cancelledRef.current) onTextRef.current(text);
      } catch (err) {
        const aborted = err instanceof DOMException && err.name === "AbortError";
        if (mountedRef.current && !(aborted && cancelledRef.current)) {
          setError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        window.clearTimeout(timer);
        abortRef.current = null;
        busyRef.current = false;
        if (mountedRef.current) setState("idle");
      }
    },
    [endpoint, release, timeoutMs],
  );

  const stop = useCallback(() => {
    const rec = recorderRef.current;
    if (rec && rec.state !== "inactive") rec.stop(); // onstop → finish → transcription
  }, []);

  const start = useCallback(async () => {
    if (busyRef.current) return;
    setError(null);
    if (!dictationSupported()) {
      setError("La dictée n'est pas prise en charge par ce navigateur.");
      return;
    }
    busyRef.current = true;
    cancelledRef.current = false;
    setState("requesting");
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
      });
    } catch (err) {
      busyRef.current = false;
      if (mountedRef.current) {
        setError(micErrorMessage(err));
        setState("idle");
      }
      return;
    }
    if (!mountedRef.current || cancelledRef.current) {
      stream.getTracks().forEach((t) => t.stop());
      busyRef.current = false;
      if (mountedRef.current) setState("idle");
      return;
    }
    streamRef.current = stream;
    let recorder: MediaRecorder;
    try {
      const mimeType = pickMimeType((t) => MediaRecorder.isTypeSupported(t));
      recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
    } catch (err) {
      release();
      busyRef.current = false;
      setError(micErrorMessage(err));
      setState("idle");
      return;
    }
    recorderRef.current = recorder;
    chunksRef.current = [];
    recorder.ondataavailable = (e) => {
      if (e.data.size > 0) chunksRef.current.push(e.data);
    };
    recorder.onstop = () => void finish(recorder.mimeType);
    recorder.onerror = () => {
      cancelledRef.current = true;
      setError("L'enregistrement a été interrompu.");
      if (recorder.state !== "inactive") recorder.stop();
      else void finish(recorder.mimeType);
    };
    // a microphone unplugged mid-recording ends the track: stop and transcribe what was captured
    stream.getAudioTracks().forEach((t) => t.addEventListener("ended", () => stop()));
    const startedAt = performance.now();
    setElapsed(0);
    tickRef.current = window.setInterval(() => {
      const s = (performance.now() - startedAt) / 1000;
      setElapsed(s);
      if (s >= maxSeconds) stop();
    }, 250);
    recorder.start();
    setState("recording");
  }, [finish, maxSeconds, release, stop]);

  /** Drops the recording (or the pending transcription) without inserting anything. */
  const cancel = useCallback(() => {
    cancelledRef.current = true;
    abortRef.current?.abort();
    const rec = recorderRef.current;
    if (rec && rec.state !== "inactive") rec.stop();
    else release();
  }, [release]);

  const clearError = useCallback(() => setError(null), []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      cancelledRef.current = true;
      abortRef.current?.abort();
      const rec = recorderRef.current;
      if (rec && rec.state !== "inactive") {
        rec.onstop = null;
        rec.stop();
      }
      recorderRef.current = null;
      release();
    };
  }, [release]);

  return { state, error, elapsed, start, stop, cancel, clearError };
}
