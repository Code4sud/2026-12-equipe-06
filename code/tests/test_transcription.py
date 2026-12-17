"""Offline tests for chat dictation (Qwen3-ASR on Oreus). Every Oreus call is replaced by a fake HTTP session:
no request ever leaves the machine."""
import base64
import io
import math
import struct
import wave

import pytest
import requests
from fastapi.testclient import TestClient

from clawbot import transcription
from clawbot.config import Config
from clawbot.server import create_app
from clawbot.transcription import TranscriptionError, clean_transcript, transcribe, wav_duration


def make_wav(seconds=1.0, rate=16000, silent=False, width=2):
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(width)
        w.setframerate(rate)
        n = int(seconds * rate)
        if width == 2:
            samples = [0 if silent else int(8000 * math.sin(2 * math.pi * 440 * i / rate)) for i in range(n)]
            w.writeframes(struct.pack(f"<{n}h", *samples))
        else:
            w.writeframes(bytes([128] * n))
    return buf.getvalue()


class FakeResponse:
    def __init__(self, status=200, body=None):
        self.status_code = status
        self.ok = 200 <= status < 300
        self._body = body

    def json(self):
        if isinstance(self._body, Exception):
            raise self._body
        return self._body


class FakeHTTP:
    """Records the calls and answers from a queue (a response, or an exception to raise)."""

    def __init__(self, *answers):
        self.answers = list(answers)
        self.calls = []

    def post(self, url, **kw):
        self.calls.append((url, kw))
        a = self.answers.pop(0)
        if isinstance(a, Exception):
            raise a
        return a


def completion(text):
    return FakeResponse(200, {"choices": [{"message": {"role": "assistant", "content": text}}]})


def cfg(**kw):
    base = dict(oreus_url="https://oreus.invalid/api/v1/external/inference", oreus_asr_api_key="sk-test-model-key")
    return Config(**{**base, **kw})


# ---------- audio validation ----------

def test_wav_duration_accepts_speech_and_rejects_bad_audio():
    assert wav_duration(make_wav(1.5)) == pytest.approx(1.5)
    with pytest.raises(TranscriptionError) as e:
        wav_duration(b"")
    assert e.value.status == 400
    with pytest.raises(TranscriptionError) as e:
        wav_duration(b"OggS not a wav file at all")
    assert e.value.status == 415
    with pytest.raises(TranscriptionError) as e:
        wav_duration(make_wav(0.1))
    assert e.value.status == 400
    with pytest.raises(TranscriptionError) as e:
        wav_duration(make_wav(1.0, silent=True))
    assert e.value.status == 400 and "micro" in e.value.message
    with pytest.raises(TranscriptionError):
        wav_duration(make_wav(1.0, width=1))  # 8-bit digital silence (unsigned midpoint)


def test_clean_transcript_strips_qwen3_asr_language_header():
    assert clean_transcript("language French<asr_text>Dépose le cube bleu.") == "Dépose le cube bleu."
    assert clean_transcript("  Prends le cube   jaune \n") == "Prends le cube jaune"
    assert clean_transcript("language None<asr_text>") == ""
    assert clean_transcript("<asr_text>bonjour</asr_text>") == "bonjour"


# ---------- Oreus request ----------

def test_transcribe_sends_audio_url_with_model_key():
    http = FakeHTTP(completion("language French<asr_text>Dépose le cube bleu sur le plateau bleu."))
    audio = make_wav(1.0)
    assert transcribe(cfg(), audio, http) == "Dépose le cube bleu sur le plateau bleu."
    (url, kw), = http.calls
    assert url == "https://oreus.invalid/api/v1/external/inference/chat/completions"
    assert kw["headers"] == {"Authorization": "Bearer sk-test-model-key"}
    body = kw["json"]
    assert body["model"] == "Qwen3-ASR-1.7B" and body["stream"] is False
    part, = body["messages"][0]["content"]
    assert part["type"] == "audio_url"
    prefix = "data:audio/wav;base64,"
    assert part["audio_url"]["url"].startswith(prefix)
    assert base64.b64decode(part["audio_url"]["url"][len(prefix):]) == audio


def test_transcribe_file_mode_uploads_then_references_file():
    http = FakeHTTP(FakeResponse(200, {"id": "file-abc123", "object": "file"}), completion("Prends le cube jaune"))
    assert transcribe(cfg(oreus_asr_input="file", oreus_asr_model="qwen3-asr"), make_wav(), http) == \
        "Prends le cube jaune"
    (up_url, up), (chat_url, chat) = http.calls
    assert up_url.endswith("/files") and up["data"] == {"purpose": "user_data"}
    assert up["files"]["file"][2] == "audio/wav"
    assert chat_url.endswith("/chat/completions")
    assert chat["json"]["model"] == "qwen3-asr"
    assert chat["json"]["messages"][0]["content"] == [{"type": "file", "file": {"file_id": "file-abc123"}}]


def test_transcribe_accepts_content_parts():
    http = FakeHTTP(FakeResponse(200, {"choices": [{"message": {"content": [{"type": "text", "text": "bonjour"}]}}]}))
    assert transcribe(cfg(), make_wav(), http) == "bonjour"


@pytest.mark.parametrize("answer, status", [
    (FakeResponse(401, {}), 502),
    (FakeResponse(429, {}), 429),
    (FakeResponse(500, {}), 502),
    (FakeResponse(400, {}), 502),
    (FakeResponse(200, ValueError("not json")), 502),
    (FakeResponse(200, {"choices": []}), 502),
    (completion("language None<asr_text>"), 422),
    (requests.Timeout("slow"), 504),
    (requests.ConnectionError("down"), 502),
])
def test_transcribe_maps_failures(answer, status):
    with pytest.raises(TranscriptionError) as e:
        transcribe(cfg(), make_wav(), FakeHTTP(answer))
    assert e.value.status == status
    assert "sk-test-model-key" not in e.value.message


def test_transcribe_without_key_or_with_oversized_audio_never_calls_oreus():
    http = FakeHTTP()
    with pytest.raises(TranscriptionError) as e:
        transcribe(cfg(oreus_asr_api_key=""), make_wav(), http)
    assert e.value.status == 503
    with pytest.raises(TranscriptionError) as e:
        transcribe(cfg(), b"0" * (transcription.MAX_AUDIO_BYTES + 1), http)
    assert e.value.status == 413
    with pytest.raises(TranscriptionError):
        transcribe(cfg(), make_wav(1.0, silent=True), http)
    assert http.calls == []


# ---------- server route ----------

@pytest.fixture
def client(monkeypatch, tmp_path):
    fake = FakeHTTP()
    monkeypatch.setattr(transcription.requests, "Session", lambda: fake)
    app = create_app(cfg(runs_dir=str(tmp_path)))
    c = TestClient(app)
    c.fake = fake
    return c


def test_route_returns_text(client):
    client.fake.answers.append(completion("language French<asr_text>Charge le scénario S3"))
    r = client.post("/transcribe", content=make_wav(), headers={"Content-Type": "audio/wav"})
    assert r.status_code == 200 and r.json() == {"text": "Charge le scénario S3"}


def test_route_rejects_bad_requests_before_oreus(client):
    r = client.post("/transcribe", content=b"x" * 100, headers={"Content-Type": "audio/webm"})
    assert r.status_code == 415
    r = client.post("/transcribe", content=b"", headers={"Content-Type": "audio/wav"})
    assert r.status_code == 400
    r = client.post("/transcribe", content=b"0" * (transcription.MAX_AUDIO_BYTES + 10),
                    headers={"Content-Type": "audio/wav"})
    assert r.status_code == 413
    assert client.fake.calls == []


def test_route_reports_upstream_failure_and_health_flag(client, monkeypatch, tmp_path):
    client.fake.answers.append(requests.ConnectionError("down"))
    r = client.post("/transcribe", content=make_wav(), headers={"Content-Type": "audio/wav"})
    assert r.status_code == 502 and r.json()["detail"] == "Service de transcription injoignable."
    assert client.get("/health").json()["transcription"] is True
    off = TestClient(create_app(cfg(oreus_asr_api_key="", runs_dir=str(tmp_path))))
    assert off.get("/health").json()["transcription"] is False
    r = off.post("/transcribe", content=make_wav(), headers={"Content-Type": "audio/wav"})
    assert r.status_code == 503


def test_config_reads_asr_env(monkeypatch, tmp_path):
    from clawbot.config import load_config
    monkeypatch.setenv("IQ_CONFIG", str(tmp_path / "missing.json"))
    monkeypatch.setenv("IQ_OREUS_ASR_KEY", "sk-env")
    monkeypatch.setenv("IQ_OREUS_ASR_MODEL", "qwen3-asr-1.7b")
    monkeypatch.setenv("IQ_OREUS_ASR_INPUT", "file")
    c = load_config()
    assert (c.oreus_asr_api_key, c.oreus_asr_model, c.oreus_asr_input) == ("sk-env", "qwen3-asr-1.7b", "file")
