"""Ligne de commande.

  python -m clawbot calibrate                      calibration auto caméra -> robot
  python -m clawbot run S1 [--seed 3] [--consigne "..."]
  python -m clawbot run-all [--seeds 1 2 3]        tous les scénarios du défi Manipulation
  python -m clawbot serve [--port 8100] [--host 127.0.0.1]   interface web
"""
from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path

from .config import load_config
from .scenarios import SCENARIOS


def main() -> int:
    p = argparse.ArgumentParser(prog="clawbot")
    sub = p.add_subparsers(dest="cmd", required=True)
    sub.add_parser("calibrate")
    r = sub.add_parser("run")
    r.add_argument("scenario", choices=sorted(SCENARIOS))
    r.add_argument("--seed", type=int)
    r.add_argument("--consigne")
    a = sub.add_parser("run-all")
    a.add_argument("--seeds", type=int, nargs="+", default=[1, 2, 3])
    a.add_argument("--scenarios", nargs="+", choices=sorted(SCENARIOS), default=sorted(SCENARIOS))
    s = sub.add_parser("serve")
    s.add_argument("--port", type=int, default=int(os.environ.get("IQ_PORT", 8100)))
    s.add_argument("--host", default=os.environ.get("IQ_HOST", "127.0.0.1"),
                   help="adresse d'écoute (0.0.0.0 dans un conteneur)")
    args = p.parse_args()
    cfg = load_config()

    if args.cmd == "calibrate":
        from .calibration import run_calibration
        run_calibration(cfg)
        return 0
    if args.cmd == "serve":
        from .server import serve
        serve(cfg, args.port, args.host)
        return 0

    from .run import run_scenario
    if args.cmd == "run":
        rep = run_scenario(cfg, args.scenario, args.seed, args.consigne)
        print(json.dumps(rep, ensure_ascii=False, indent=1))
        return 0 if rep["ok"] else 1

    jobs = [(sid, seed) for sid in args.scenarios for seed in args.seeds]
    reports = []
    for i, (sid, seed) in enumerate(jobs, 1):
        reports.append(run_scenario(cfg, sid, seed))
        print(f"PROGRESS {i}/{len(jobs)} {sid} seed {seed} {'OK' if reports[-1]['ok'] else 'ECHEC'}", flush=True)
    lines = ["# Bilan", "", "| Scénario | Seed | Résultat | Écart (m) ou cubes rangés | Cause |", "|---|---|---|---|---|"]
    for rep in reports:
        v = rep.get("verification", {})
        lines.append(f"| {rep['scenario']} | {rep['seed']} | {'réussi' if rep['ok'] else 'échoué'} | "
                     f"{v.get('ecart_centre_plateau_m', rep.get('agent', {}).get('moved', ''))} | {rep.get('cause', '')} |")
    ok = sum(r["ok"] for r in reports)
    lines += ["", f"**{ok}/{len(reports)} réussis**"]
    out = Path(cfg.runs_dir) / "bilan.md"
    out.write_text("\n".join(lines) + "\n", encoding="utf-8")
    print("\n".join(lines))
    return 0 if ok == len(reports) else 1


if __name__ == "__main__":
    sys.exit(main())
