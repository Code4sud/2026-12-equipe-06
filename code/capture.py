"""Captures du projet : vues du simulateur avant/après la mission S1.

Écrit dans captures/ à la racine du projet :
  s1-avant.jpg : la scène chargée, cube sur la table
  s1-apres.jpg : après la mission, le cube bleu dans le plateau bleu
"""
from __future__ import annotations

import os
import subprocess
import sys
import time
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
CAPTURES = os.path.join(ROOT, "captures")
PORT = 8030
BASE = f"http://127.0.0.1:{PORT}"


def start_sim() -> subprocess.Popen:
    proc = subprocess.Popen([sys.executable, "-m", "sim.server", "--port", str(PORT), "--scenario", "s1"],
                            cwd=HERE, stdout=subprocess.DEVNULL, stderr=subprocess.STDOUT)
    for _ in range(60):
        try:
            urllib.request.urlopen(f"{BASE}/state/manipulator", timeout=1)
            return proc
        except Exception:
            time.sleep(0.25)
    proc.terminate()
    raise RuntimeError("simulateur non démarré")


def save(url: str, path: str) -> None:
    data = urllib.request.urlopen(url, timeout=5).read()
    with open(path, "wb") as f:
        f.write(data)


def main() -> None:
    import argparse
    parser = argparse.ArgumentParser(description="Captures du simulateur avant/après mission")
    parser.add_argument("--scenario", default="s1")
    parser.add_argument("--prefix", default="s1")
    parser.add_argument("--instruction", default="Dépose le cube bleu sur le plateau bleu.")
    args = parser.parse_args()

    os.makedirs(CAPTURES, exist_ok=True)
    proc = subprocess.Popen(
        [sys.executable, "-m", "sim.server", "--port", str(PORT), "--scenario", args.scenario],
        cwd=HERE, stdout=subprocess.DEVNULL, stderr=subprocess.STDOUT)
    try:
        for _ in range(60):
            try:
                urllib.request.urlopen(f"{BASE}/state/manipulator", timeout=1)
                break
            except Exception:
                time.sleep(0.25)
        save(f"{BASE}/image/top/rgb", os.path.join(CAPTURES, f"{args.prefix}-avant.jpg"))
        from agent.agent import Agent
        from agent.config import AgentConfig
        agent = Agent(AgentConfig(base_url=BASE))
        res = agent.run(args.instruction)
        save(f"{BASE}/image/top/rgb", os.path.join(CAPTURES, f"{args.prefix}-apres.jpg"))
        print(f"captures OK ({args.prefix}), mission ok={res['ok']} verif={res['verification']}")
    finally:
        proc.terminate()


if __name__ == "__main__":
    main()
