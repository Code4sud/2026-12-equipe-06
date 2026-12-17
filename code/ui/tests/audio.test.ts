/**
 * Unit tests for the dictation audio helpers (pure functions, no browser needed).
 * Run with `npm test` (Node's built-in test runner, TypeScript types stripped by Node).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { encodeWav, joinTranscript, micErrorMessage, peakLevel, pickMimeType, TARGET_RATE } from "../src/lib/audio.ts";

test("encodeWav writes a 16-bit mono PCM WAV header and clamped samples", () => {
  const samples = new Float32Array([0, 0.5, -0.5, 1, -1, 2, -2]);
  const buf = encodeWav(samples, TARGET_RATE);
  const view = new DataView(buf);
  const text = (o: number, n: number) => String.fromCharCode(...new Uint8Array(buf, o, n));
  assert.equal(buf.byteLength, 44 + samples.length * 2);
  assert.equal(text(0, 4), "RIFF");
  assert.equal(view.getUint32(4, true), 36 + samples.length * 2);
  assert.equal(text(8, 4), "WAVE");
  assert.equal(text(12, 4), "fmt ");
  assert.equal(view.getUint16(20, true), 1); // PCM
  assert.equal(view.getUint16(22, true), 1); // mono
  assert.equal(view.getUint32(24, true), 16000);
  assert.equal(view.getUint32(28, true), 32000);
  assert.equal(view.getUint16(34, true), 16);
  assert.equal(text(36, 4), "data");
  assert.equal(view.getUint32(40, true), samples.length * 2);
  const pcm = Array.from({ length: samples.length }, (_, i) => view.getInt16(44 + i * 2, true));
  assert.deepEqual(pcm, [0, 16383, -16384, 32767, -32768, 32767, -32768]);
});

test("encodeWav handles an empty recording", () => {
  assert.equal(encodeWav(new Float32Array(0), TARGET_RATE).byteLength, 44);
});

test("peakLevel detects silence", () => {
  assert.equal(peakLevel(new Float32Array(100)), 0);
  assert.equal(peakLevel(new Float32Array([0.1, -0.4, 0.2])), Float32Array.from([0.4])[0]);
});

test("joinTranscript appends dictated text to the draft for editing", () => {
  assert.equal(joinTranscript("", "Dépose le cube bleu."), "Dépose le cube bleu.");
  assert.equal(joinTranscript("   ", "Prends le cube"), "Prends le cube");
  assert.equal(joinTranscript("Dépose le cube bleu", "sur le plateau bleu."), "Dépose le cube bleu sur le plateau bleu.");
  assert.equal(joinTranscript("Ligne 1\n", "ligne 2"), "Ligne 1\nligne 2");
  assert.equal(joinTranscript("texte", "   "), "texte");
});

test("pickMimeType prefers Opus WebM, falls back, and survives a throwing check", () => {
  assert.equal(pickMimeType(() => true), "audio/webm;codecs=opus");
  assert.equal(pickMimeType((t) => t === "audio/mp4"), "audio/mp4");
  assert.equal(pickMimeType(() => false), undefined);
  assert.equal(pickMimeType(() => { throw new Error("unsupported"); }), undefined);
});

test("micErrorMessage explains permission and device errors", () => {
  const err = (name: string) => Object.assign(new Error(name), { name });
  assert.match(micErrorMessage(err("NotAllowedError")), /refusé/);
  assert.match(micErrorMessage(err("SecurityError")), /refusé/);
  assert.match(micErrorMessage(err("NotFoundError")), /Aucun micro/);
  assert.match(micErrorMessage(err("NotReadableError")), /indisponible/);
  assert.match(micErrorMessage("weird"), /Impossible/);
  assert.match(micErrorMessage(null), /Impossible/);
});
