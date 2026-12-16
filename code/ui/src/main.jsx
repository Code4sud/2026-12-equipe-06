import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";

const SCENARIOS = [
  { id: "s1", label: "S1 · cube bleu → plateau bleu", instruction: "Dépose le cube bleu sur le plateau bleu." },
  { id: "s2", label: "S2 · grand jaune → plateau de droite", instruction: "Dépose le grand cube jaune sur le plateau de droite." },
  { id: "s3", label: "S3 · tous → même couleur", instruction: "Range tous les cubes sur les plateaux de même couleur." },
  { id: "s4", label: "S4 · grands → rouge, petits → bleu", instruction: "Mets les grands cubes sur le plateau rouge et les petits sur le bleu." },
  { id: "s5", label: "S5 · le bleu le plus près du jaune", instruction: "Prends le cube bleu situé le plus près du cube jaune." },
  { id: "s6", label: "S6 · le troisième bleu à gauche du dernier jaune", instruction: "Prends le troisième cube bleu à gauche du dernier jaune." },
  { id: "s7", label: "S7 · par couleur, sauf le bleu à droite", instruction: "Range les petits cubes par couleur, sauf le bleu le plus à droite qui va sur le plateau jaune." },
  { id: "s8", label: "S8 · règles annoncées, puis vérifier", instruction: "Range la scène selon les règles annoncées, puis vérifie le résultat." },
  { id: "s9", label: "S9 · ambiguïté → demander une précision", instruction: "Exécute le rangement. Si la consigne est ambiguë, demande une précision avant d'agir." },
];

const EVENTS = {
  perception: "Perception",
  intent: "Intention",
  plan: "Plan",
  command: "Commande",
  verification: "Vérification",
  status: "État",
  failure: "Échec",
  question: "Question",
};

function App() {
  const [robotUrl, setRobotUrl] = useState("http://127.0.0.1:8020");
  const [selected, setSelected] = useState("s1");
  const [instruction, setInstruction] = useState(SCENARIOS[0].instruction);
  const [busy, setBusy] = useState(false);
  const [log, setLog] = useState([]);
  const [verdict, setVerdict] = useState(null);
  const [robotState, setRobotState] = useState({ busy: false, collisions: 0 });
  const chatRef = useRef(null);

  // état du robot (busy, collisions) en polling léger
  useEffect(() => {
    const t = setInterval(() => {
      fetch(`${robotUrl}/state/manipulator`)
        .then((r) => r.json())
        .then((s) => setRobotState((p) => ({ ...p, busy: !!s.busy })))
        .catch(() => setRobotState((p) => ({ ...p, busy: false })));
      fetch(`${robotUrl}/debug/state`)
        .then((r) => r.json())
        .then((s) => setRobotState((p) => ({ ...p, collisions: s.collisions ?? 0 })))
        .catch(() => {});
    }, 1500);
    return () => clearInterval(t);
  }, [robotUrl]);

  useEffect(() => { chatRef.current?.scrollTo(0, chatRef.current.scrollHeight); }, [log]);

  function pickScenario(id) {
    setSelected(id);
    const sc = SCENARIOS.find((s) => s.id === id);
    if (sc) setInstruction(sc.instruction);
  }

  async function send() {
    if (busy || !instruction.trim()) return;
    setBusy(true);
    setLog([{ ts: Date.now() / 1000, event: "user", detail: instruction }]);
    setVerdict(null);
    try {
      const res = await fetch("/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ instruction, scenario: selected, robot_url: robotUrl }),
      });
      const data = await res.json();
      if (data.error) {
        setLog((l) => [...l, { ts: Date.now() / 1000, event: "failure", detail: data.error }]);
        setVerdict({ ok: false, text: data.error });
      } else {
        setLog((l) => [...l, ...(data.log || [])]);
        setVerdict({ ok: !!data.ok, text: data.verification || (data.question ? "Question posée à l'opérateur." : "Mission terminée.") });
        if (data.question) {
          setLog((l) => [...l, { ts: Date.now() / 1000, event: "question", detail: data.question }]);
        }
      }
    } catch (e) {
      setVerdict({ ok: false, text: `serveur UI inaccessible : ${e}` });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <header>
        <h1>Agent robotique — équipe 06</h1>
        <span className="sub">iQANTO SO101F · consigne → perception → plan → action → vérification</span>
      </header>
      <main>
        <section className="panel">
          <h2>L'échange avec l'agent</h2>
          <div className="chat" ref={chatRef}>
            {log.map((e, i) => {
              if (e.event === "user") return <div key={i} className="msg user">{e.detail}</div>;
              if (e.event === "question") return <div key={i} className="msg agent ask"><span className="tag">Demande de précision</span>{e.detail}</div>;
              if (e.event === "failure") return <div key={i} className="msg agent bad"><span className="tag">Échec</span>{e.detail}</div>;
              const label = EVENTS[e.event] || e.event;
              return (
                <div key={i} className="logline">
                  <b>{label} :</b> {e.detail}
                </div>
              );
            })}
            {verdict && (
              <div className={`msg agent ${verdict.ok ? "ok" : "bad"}`}>
                <span className="tag">Verdict</span>{verdict.text}
              </div>
            )}
          </div>
          <div className="composer">
            <select value={selected} onChange={(e) => pickScenario(e.target.value)} disabled={busy}>
              {SCENARIOS.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
            </select>
            <input
              value={instruction}
              onChange={(e) => setInstruction(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && send()}
              placeholder="Consigne en français"
              disabled={busy}
            />
            <button onClick={send} disabled={busy}>{busy ? "En mission…" : "Lancer"}</button>
          </div>
        </section>
        <section className="panel">
          <h2>Le robot (vue de dessus, carte de profondeur, pince)</h2>
          <div className="composer robotbar">
            <input
              value={robotUrl}
              onChange={(e) => setRobotUrl(e.target.value)}
              placeholder="http://127.0.0.1:8020"
              aria-label="Adresse du robot"
            />
          </div>
          <div className="views">
            <img src={`${robotUrl}/image/top/rgb`} alt="vue de dessus" />
            <div className="cap">Caméra couleur au-dessus de la scène</div>
            <img src={`${robotUrl}/image/gripper/rgb`} alt="vue pince" />
            <div className="cap">Caméra sur la pince</div>
          </div>
          <div className="state">
            <span className={`chip ${robotState.busy ? "busy" : "ok"}`}>
              {robotState.busy ? "Bras en mouvement" : "Bras immobile"}
            </span>
            <span className={`chip ${robotState.collisions > 0 ? "bad" : "ok"}`}>
              Collisions : {robotState.collisions}
            </span>
          </div>
        </section>
      </main>
    </>
  );
}

createRoot(document.getElementById("root")).render(<App />);
