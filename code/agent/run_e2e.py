"""Runner end-to-end : simulateur en sous-processus + les 9 scénarios.

Le simulateur est lancé par Popen (code à jour garanti), tué à la fin.
Résultat toujours écrit dans e2e_result.txt.
"""
import sys
import json
import subprocess
import time
import traceback
import urllib.request

sys.path.insert(0, ".")
sys.path.insert(0, "sim")

PYTHON = sys.executable
PORT = 8010
BASE = f"http://127.0.0.1:{PORT}"

lines = []


def start_server() -> subprocess.Popen:
    proc = subprocess.Popen([PYTHON, "-m", "sim.server", "--port", str(PORT), "--scenario", "s1"],
                            cwd=".", stdout=subprocess.DEVNULL, stderr=subprocess.STDOUT)
    for _ in range(60):
        try:
            urllib.request.urlopen(f"{BASE}/state/manipulator", timeout=1)
            return proc
        except Exception:
            if proc.poll() is not None:
                raise RuntimeError("simulateur arrêté au démarrage")
            time.sleep(0.25)
    proc.terminate()
    raise RuntimeError("simulateur non démarré en 15 s")


def main() -> None:
    proc = start_server()
    try:
        from agent.agent import Agent
        from agent.config import AgentConfig

        def post(path, payload):
            req = urllib.request.Request(BASE + path, data=json.dumps(payload).encode(),
                                         method="POST", headers={"Content-Type": "application/json"})
            return urllib.request.urlopen(req, timeout=5).read()

        def run(scenario, instruction):
            try:
                post(f"/simulation/scenario/{scenario}", {})
                st = json.loads(urllib.request.urlopen(BASE + "/state/platform", timeout=5).read())
                rules = st.get("rules") or None
                agent = Agent(AgentConfig(base_url=BASE))
                res = agent.run(instruction, rules=rules)
                if res["question"]:
                    lines.append(f"{scenario}: OK (demande de précision)")
                    lines.append(f"   ? {res['question']}")
                elif res["ok"]:
                    lines.append(f"{scenario}: OK verif={res['verification']}")
                else:
                    lines.append(f"{scenario}: ECHEC verif={res['verification']}")
                    for m in res["steps"]:
                        lines.append(f"   - {m}")
            except Exception:
                lines.append(f"{scenario}: ERREUR\n{traceback.format_exc()}")

        run("s1", "Dépose le cube bleu sur le plateau bleu.")
        run("s2", "Dépose le grand cube jaune sur le plateau de droite.")
        run("s3", "Range tous les cubes sur les plateaux de même couleur.")
        run("s4", "Mets les grands cubes sur le plateau rouge et les petits sur le bleu.")
        run("s5", "Prends le cube bleu situé le plus près du cube jaune.")
        run("s6", "Prends le troisième cube bleu à gauche du dernier jaune.")
        run("s7", "Range les petits cubes par couleur, sauf le bleu le plus à droite qui va sur le plateau jaune.")
        run("s8", "Range la scène selon les règles annoncées, puis vérifie le résultat.")
        run("s9", "Exécute le rangement. Si la consigne est ambiguë, demande une précision avant d'agir.")
    finally:
        proc.terminate()

    with open("e2e_result.txt", "w", encoding="utf-8") as f:
        f.write("\n".join(lines))


if __name__ == "__main__":
    try:
        main()
    except Exception:
        with open("e2e_result.txt", "w", encoding="utf-8") as f:
            f.write("CRASH RUNNER\n" + traceback.format_exc())
        raise
