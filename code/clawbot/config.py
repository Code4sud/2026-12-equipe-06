"""Configuration : variables d'environnement IQ_API_URL / IQ_OREUS_KEY / IQ_OREUS_ASR_KEY / IQ_RUNS_DIR / IQ_CALIBRATION_FILE, ou fichier JSON (IQ_CONFIG, défaut code/config.json).

Ne contient que des réglages du matériel et de l'agent, jamais de position d'objet d'un scénario.
"""
from __future__ import annotations

import json
import os
from dataclasses import dataclass, field
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


@dataclass
class Config:
    api_url: str = "http://paiper-sandox.tail21cccc.ts.net:3013"
    runs_dir: str = str(ROOT / "runs")
    calibration_file: str = str(ROOT / "calibration.json")
    # tailles de cube données par l'organisation (m)
    cube_small: float = 0.025
    cube_large: float = 0.035
    # pose repliée du bras (articulations en degrés), tournée le long du bord avant : dégage la vue du dessus
    park_joints: dict = field(default_factory=lambda: dict(
        shoulder_pan=100.0, shoulder_lift=-86.0, elbow_flex=38.7, wrist_flex=62.6, wrist_roll=0.0))
    z_table: float = -0.02       # surface de la table dans le repère de base (PDF, annexe C)
    gripper_open: float = 60.0   # degrés
    gripper_closed: float = 0.0
    # agent Oreus de compréhension des consignes (API compatible OpenAI) ; sans clé : analyse par règles
    oreus_url: str = "https://app.oreus.ai/api/v1/external/inference"
    oreus_agent: str = "hackathon-team-6.iqclawbot-compr-hension-des-consignes.1"
    oreus_api_key: str = ""
    # chat dictation (clawbot/transcription.py): Qwen3-ASR-1.7B through a Oreus *model* API key, distinct from the
    # agent key above (an agent key cannot call a model). Without a key the microphone button stays hidden.
    oreus_asr_api_key: str = ""
    oreus_asr_model: str = "qwen3-asr"
    oreus_asr_input: str = "audio_url"   # "audio_url" (base64 data URL) or "file" (POST /files then file_id)
    oreus_asr_timeout: float = 60.0


def config_path() -> Path:
    """Fichier de configuration JSON : IQ_CONFIG, sinon code/config.json (ignoré par git)."""
    return Path(os.environ.get("IQ_CONFIG") or (ROOT / "config.json"))


def load_config() -> Config:
    cfg = Config()
    path = config_path()
    if path.exists():
        for k, v in json.loads(Path(path).read_text(encoding="utf-8")).items():
            if hasattr(cfg, k):
                setattr(cfg, k, v)
    cfg.api_url = os.environ.get("IQ_API_URL", cfg.api_url)
    cfg.oreus_api_key = os.environ.get("IQ_OREUS_KEY", cfg.oreus_api_key)
    cfg.oreus_asr_api_key = os.environ.get("IQ_OREUS_ASR_KEY", cfg.oreus_asr_api_key)
    cfg.oreus_asr_model = os.environ.get("IQ_OREUS_ASR_MODEL", cfg.oreus_asr_model)
    cfg.oreus_asr_input = os.environ.get("IQ_OREUS_ASR_INPUT", cfg.oreus_asr_input)
    cfg.runs_dir = os.environ.get("IQ_RUNS_DIR", cfg.runs_dir)  # conteneur : volume de données
    cfg.calibration_file = os.environ.get("IQ_CALIBRATION_FILE", cfg.calibration_file)
    return cfg


def save_config(updates: dict, path: Path | None = None) -> None:
    """Écrit des réglages dans le fichier de configuration JSON, en gardant les autres clés (dont la clé API).

    Écriture atomique (fichier temporaire puis remplacement) : un échec laisse l'ancien fichier intact.
    """
    path = Path(path or config_path())
    data = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
    data.update(updates)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    os.replace(tmp, path)
