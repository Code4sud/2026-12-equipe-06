"""Serveur de l'UI : sert la page React et lance les missions de l'agent.

  POST /run  {"instruction": "...", "scenario": "s1", "robot_url": "http://..."}
  GET  /health
  GET  /            -> la page (ui/index.html)
  GET  /static/...  -> le bundle compilé (ui/static/)

Lancement : python -m agent_server [--port 8100] [--robot http://127.0.0.1:8000]
Le simulateur (ou la sandbox via Tailscale) tourne à robot_url, séparément.
"""
from __future__ import annotations

import argparse
import json

import urllib.request

from fastapi import FastAPI, Response
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

from agent.agent import Agent
from agent.config import AgentConfig

app = FastAPI(title="UI de l'agent équipe 06")
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])

DEFAULT_ROBOT = "http://127.0.0.1:8000"


class RunRequest(BaseModel):
    instruction: str
    scenario: str | None = None
    robot_url: str = DEFAULT_ROBOT


@app.get("/health")
def health():
    return {"status": "ok"}


@app.post("/run")
def run(req: RunRequest):
    if req.scenario:
        try:
            r = urllib.request.Request(f"{req.robot_url}/simulation/scenario/{req.scenario}",
                                       data=b"{}", method="POST",
                                       headers={"Content-Type": "application/json"})
            urllib.request.urlopen(r, timeout=10)
        except Exception as e:
            return {"ok": False, "error": f"scénario inaccessible ({e})", "steps": [],
                    "verification": None, "question": None, "log": []}
    rules = None
    try:
        st = json.loads(urllib.request.urlopen(f"{req.robot_url}/state/platform", timeout=5).read())
        rules = st.get("rules") or None
    except Exception:
        pass
    agent = Agent(AgentConfig(base_url=req.robot_url))
    return agent.run(req.instruction, rules=rules)


@app.get("/")
def index():
    with open("ui/index.html", "rb") as f:
        return Response(content=f.read(), media_type="text/html")


@app.get("/static/{path}")
def static_file(path: str):
    mime = "application/javascript" if path.endswith(".js") else "text/css"
    with open(f"ui/static/{path}", "rb") as f:
        return Response(content=f.read(), media_type=mime)


def main() -> None:
    parser = argparse.ArgumentParser(description="UI de l'agent équipe 06")
    parser.add_argument("--port", type=int, default=8100)
    parser.add_argument("--robot", default=DEFAULT_ROBOT)
    args = parser.parse_args()
    import uvicorn
    print(f"UI de l'agent sur http://127.0.0.1:{args.port} (robot : {args.robot})")
    uvicorn.run(app, host="127.0.0.1", port=args.port, log_level="warning")


if __name__ == "__main__":
    main()
