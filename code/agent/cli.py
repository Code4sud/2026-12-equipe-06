"""CLI de l'agent : mission sur un scénario, ou consigne libre.

Usage :
  python -m agent.cli --base-url http://127.0.0.1:8000 --scenario s1 --instruction "Dépose le cube bleu sur le plateau bleu."
  python -m agent.cli --base-url http://127.0.0.1:8000 --instruction "Range tous les cubes sur les plateaux de même couleur."

La base_url désigne la sandbox iQANTO (via Tailscale) ou le simulateur local :
le client est identique, seul l'adresse change.
"""
from __future__ import annotations

import argparse
import json

import urllib.request

from agent.agent import Agent
from agent.config import AgentConfig


def main() -> None:
    parser = argparse.ArgumentParser(description="Agent robotique iQANTO (équipe 06)")
    parser.add_argument("--base-url", default="http://127.0.0.1:8000", help="API du bras (sandbox ou simulateur)")
    parser.add_argument("--instruction", required=True, help="consigne en français")
    parser.add_argument("--scenario", default=None, help="charger un scénario avant la mission (s1..s9)")
    parser.add_argument("--log", default=None, help="écrire le journal explicatif dans un fichier JSON")
    args = parser.parse_args()

    if args.scenario:
        req = urllib.request.Request(f"{args.base_url}/simulation/scenario/{args.scenario}",
                                     data=b"{}", method="POST", headers={"Content-Type": "application/json"})
        urllib.request.urlopen(req, timeout=10)

    # les règles de la scène (S8/S9) sont lues sur la plateforme si elle les expose
    rules = None
    try:
        st = json.loads(urllib.request.urlopen(f"{args.base_url}/state/platform", timeout=5).read())
        rules = st.get("rules") or None
    except Exception:
        pass

    agent = Agent(AgentConfig(base_url=args.base_url))
    result = agent.run(args.instruction, rules=rules)

    print(f"== Mission ==")
    print(f"consigne : {args.instruction}")
    if result["question"]:
        print(f"DEMANDE DE PRECISION : {result['question']}")
    for step in result["steps"]:
        print(f"  - {step}")
    print(f"verdict  : {result['verification']}")
    if args.log:
        with open(args.log, "w", encoding="utf-8") as f:
            json.dump(result, f, ensure_ascii=False, indent=1)
        print(f"journal  : {args.log}")


if __name__ == "__main__":
    main()
