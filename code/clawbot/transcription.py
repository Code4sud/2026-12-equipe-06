"""Speech-to-text for the chat composer: Qwen3-ASR-1.7B served by the Oreus Inference API.

The browser records the operator's voice, converts it to 16-bit PCM WAV and posts it to the ClawBot server
(`POST /transcribe`). This module validates the audio and forwards it to Oreus with a *model* API key, which never
leaves the server. Oreus exposes models behind OpenAI-compatible routes (`/chat/completions`, `/files`) and proxies
model-key requests untouched to the provider, so two ways of attaching the audio are supported:

- "audio_url" (default): the WAV is inlined as a base64 data URL in an `audio_url` message part, the format the
  Qwen3-ASR serving stack (vLLM) documents for chat completions. One request, nothing stored on Oreus.
- "file": the WAV is first uploaded with `POST /files` (purpose `user_data`, WAV is a documented audio type), then
  referenced by its id in a `file` message part, as described in the Oreus "Files" guide.

Qwen3-ASR answers with the transcript, optionally prefixed by the detected language (`language French<asr_text>…`);
`clean_transcript` keeps only the text.
"""
from __future__ import annotations

import base64
import io
import re
import wave

import requests

from .config import Config

MAX_AUDIO_BYTES = 8 * 1024 * 1024   # ~4 min of 16 kHz mono 16-bit PCM; the UI stops recording well before
MIN_DURATION_S = 0.3                # shorter clips are accidental clicks
MAX_DURATION_S = 180.0
WAV_TYPES = {"audio/wav", "audio/x-wav", "audio/wave", "audio/vnd.wave"}


class TranscriptionError(Exception):
    """Failure with the HTTP status the ClawBot server should answer and a message safe to show the operator."""

    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status
        self.message = message


def wav_duration(data: bytes) -> float:
    """Duration of a PCM WAV file in seconds. Raises TranscriptionError on empty, silent or unsupported audio."""
    if not data:
        raise TranscriptionError(400, "Enregistrement vide.")
    try:
        with wave.open(io.BytesIO(data), "rb") as w:
            frames, rate, width = w.getnframes(), w.getframerate(), w.getsampwidth()
            pcm = w.readframes(frames)
    except (wave.Error, EOFError) as e:
        raise TranscriptionError(415, f"Format audio non pris en charge (WAV PCM attendu) : {e}") from None
    if rate <= 0 or width not in (1, 2, 3, 4):
        raise TranscriptionError(415, "Format audio non pris en charge (WAV PCM attendu).")
    duration = frames / rate
    if duration < MIN_DURATION_S:
        raise TranscriptionError(400, "Enregistrement trop court : parlez au moins une demi-seconde.")
    if duration > MAX_DURATION_S:
        raise TranscriptionError(413, f"Enregistrement trop long (plus de {MAX_DURATION_S:.0f} s).")
    silent = 128 if width == 1 else 0  # 8-bit WAV is unsigned; digital silence = every byte at the midpoint
    if pcm.count(silent) == len(pcm):
        raise TranscriptionError(400, "Aucun son capté : vérifiez le micro.")
    return duration


_LANG_PREFIX = re.compile(r"^\s*language\s+[^<]*<asr_text>", re.IGNORECASE)


def clean_transcript(text: str) -> str:
    """Qwen3-ASR raw output -> plain transcript (drops the `language X<asr_text>` header and closing tags)."""
    text = _LANG_PREFIX.sub("", text or "")
    text = text.replace("<asr_text>", "").replace("</asr_text>", "")
    return re.sub(r"\s+", " ", text).strip()


def _raise_for_upstream(r: requests.Response) -> None:
    if r.ok:
        return
    if r.status_code in (401, 403):
        raise TranscriptionError(502, "Clé Oreus de transcription refusée : vérifier IQ_OREUS_ASR_KEY.")
    if r.status_code == 429:
        raise TranscriptionError(429, "Quota Oreus atteint : réessayez plus tard.")
    if r.status_code in (400, 404, 415, 422):
        raise TranscriptionError(502, f"Requête de transcription refusée par Oreus (HTTP {r.status_code}).")
    raise TranscriptionError(502, f"Service de transcription indisponible (HTTP {r.status_code}).")


def transcribe(cfg: Config, audio: bytes, http: requests.Session | None = None) -> str:
    """WAV bytes -> transcript, through Qwen3-ASR on Oreus. Raises TranscriptionError for every failure."""
    if not cfg.oreus_asr_api_key:
        raise TranscriptionError(503, "Dictée non configurée sur le serveur (IQ_OREUS_ASR_KEY).")
    if len(audio) > MAX_AUDIO_BYTES:
        raise TranscriptionError(413, "Enregistrement trop volumineux.")
    wav_duration(audio)

    http = http or requests.Session()
    base = cfg.oreus_url.rstrip("/")
    headers = {"Authorization": f"Bearer {cfg.oreus_asr_api_key}"}
    timeout = cfg.oreus_asr_timeout
    try:
        if cfg.oreus_asr_input == "file":
            up = http.post(f"{base}/files", headers=headers, timeout=timeout,
                           data={"purpose": "user_data"}, files={"file": ("dictee.wav", audio, "audio/wav")})
            _raise_for_upstream(up)
            file_id = up.json().get("id")
            if not file_id:
                raise TranscriptionError(502, "Réponse Oreus inattendue (fichier sans identifiant).")
            part = {"type": "file", "file": {"file_id": file_id}}
        else:
            url = "data:audio/wav;base64," + base64.b64encode(audio).decode("ascii")
            part = {"type": "audio_url", "audio_url": {"url": url}}
        r = http.post(f"{base}/chat/completions", headers=headers, timeout=timeout, json={
            "model": cfg.oreus_asr_model, "stream": False,
            "messages": [{"role": "user", "content": [part]}]})
        _raise_for_upstream(r)
        content = r.json()["choices"][0]["message"]["content"]
    except TranscriptionError:
        raise
    except requests.Timeout:
        raise TranscriptionError(504, "La transcription a pris trop de temps : réessayez.") from None
    except requests.RequestException:
        raise TranscriptionError(502, "Service de transcription injoignable.") from None
    except (ValueError, KeyError, IndexError, TypeError):
        raise TranscriptionError(502, "Réponse Oreus inattendue.") from None
    if isinstance(content, list):  # OpenAI content parts
        content = " ".join(p.get("text", "") for p in content if isinstance(p, dict))
    text = clean_transcript(content if isinstance(content, str) else "")
    if not text:
        raise TranscriptionError(422, "Aucune parole reconnue : réessayez en parlant plus près du micro.")
    return text
