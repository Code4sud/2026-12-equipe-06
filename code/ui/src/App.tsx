import { useCallback, useEffect, useMemo, useState } from "react";
import { Logo } from "./charte/Logo";
import { CameraFeed } from "./components/CameraFeed";
import { CameraModal, type CameraTarget } from "./components/CameraModal";
import { ChatPanel } from "./components/ChatPanel";
import { StatsPanel } from "./components/StatsPanel";
import { summarizeCompute } from "./lib/telemetry";
import type { ChatMessage, LogEntry, RobotState, RunResult, Scenario, StreamLine } from "./lib/types";

type Theme = "light" | "dark";

const THEME_KEY = "clawbot:theme";
const URL_KEY = "clawbot:robot";

let nextMessageId = 1;

/** Checks whether an image loads (`<img>` tags are not subject to CORS). */
function probeImage(url: string): Promise<boolean> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(true);
    img.onerror = () => resolve(false);
    img.src = `${url}${url.includes("?") ? "&" : "?"}t=${Date.now()}`;
  });
}

function initialTheme(): Theme {
  const saved = localStorage.getItem(THEME_KEY);
  if (saved === "light" || saved === "dark") return saved;
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export default function App() {
  const [theme, setTheme] = useState<Theme>(initialTheme);
  const [robotUrl, setRobotUrl] = useState(() => localStorage.getItem(URL_KEY) ?? "");
  const [inputUrl, setInputUrl] = useState(robotUrl);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [busy, setBusy] = useState(false);
  const [online, setOnline] = useState(false);
  const [robot, setRobot] = useState<RobotState | null>(null);
  const [statsOpen, setStatsOpen] = useState(false);
  const [camera, setCamera] = useState<CameraTarget | null>(null);
  const [scenarios, setScenarios] = useState<Scenario[]>([]);
  const [scenario, setScenario] = useState("");

  // the agent server knows its sandbox address and the loadable scenarios
  useEffect(() => {
    fetch("/health")
      .then((r) => r.json())
      .then((h: { robot_url?: string; scenarios?: Scenario[] }) => {
        setScenarios(h.scenarios ?? []);
        setScenario((cur) => cur || h.scenarios?.[0]?.id || "");
        if (h.robot_url) {
          setRobotUrl((cur) => cur || (h.robot_url as string));
          setInputUrl((cur) => cur || (h.robot_url as string));
        }
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem(THEME_KEY, theme);
  }, [theme]);

  // remembers the last robot URL typed by the operator
  useEffect(() => {
    localStorage.setItem(URL_KEY, robotUrl);
  }, [robotUrl]);

  // sandbox state (connection, motion): sequential polling, never stacked
  useEffect(() => {
    if (!robotUrl) return;
    let alive = true;
    let timer: number | undefined;
    let consecutiveFailures = 0;

    async function poll() {
      try {
        // proxied through the agent server: the sandbox sends no CORS headers
        const res = await fetch(`/robot-state?robot_url=${encodeURIComponent(robotUrl)}`);
        if (!res.ok) throw new Error("indisponible");
        const data = await res.json();
        if (data?.error) throw new Error(data.error);
        const so = data?.so101f;
        if (!alive) return;
        consecutiveFailures = 0;
        setOnline(Boolean(so?.status?.connected ?? true));
        const pose = so?.pose?.data ?? {};
        const jnt = so?.joints?.data ?? {};
        setRobot({
          connected: Boolean(so?.status?.connected ?? true),
          mode: String(so?.status?.mode ?? "sandbox"),
          moving: Boolean(so?.move?.data?.moving ?? so?.move?.data?.executing ?? false),
          state: String(so?.move?.data?.state ?? ""),
          x: Number(pose.x ?? 0),
          y: Number(pose.y ?? 0),
          z: Number(pose.z ?? 0),
          roll: typeof pose.roll === "number" ? pose.roll : null,
          pitch: typeof pose.pitch === "number" ? pose.pitch : null,
          yaw: typeof pose.yaw === "number" ? pose.yaw : null,
          gripper: typeof jnt.gripper === "number" ? jnt.gripper : null,
        });
      } catch {
        // a slow sandbox must not switch the UI offline on the first failure:
        // go offline only after three consecutive failures, keeping the last
        // known pose on screen
        consecutiveFailures += 1;
        if (!alive) return;
        if (consecutiveFailures >= 3) {
          // state unreadable (the sandbox answers 500 when the arm rests): probe the camera relay
          const ok = await probeImage(`/camera/top?robot_url=${encodeURIComponent(robotUrl)}`);
          if (!alive) return;
          setOnline(ok);
          if (!ok) setRobot(null);
        }
      } finally {
        // schedule the next round AFTER the response: no request ever stacks up
        if (alive) timer = window.setTimeout(poll, 2000);
      }
    }

    poll();
    return () => {
      alive = false;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [robotUrl]);

  // without an address, the sandbox is offline by definition
  const connected = Boolean(robotUrl) && online;

  const allLogs = useMemo<LogEntry[]>(
    () => messages.flatMap((m) => m.log ?? []),
    [messages],
  );
  const compute = useMemo(() => summarizeCompute(allLogs), [allLogs]);

  /**
   * Runs a mission on the agent server and follows it live: the server streams
   * one NDJSON line per journal step (the agent's reasoning included), then the
   * result. The agent message is created at once and grows with each step.
   */
  const stream = useCallback(async (path: string, body: object) => {
    setBusy(true);
    const id = nextMessageId++;
    const patch = (fn: (m: ChatMessage) => ChatMessage) =>
      setMessages((prev) => prev.map((m) => (m.id === id ? fn(m) : m)));
    setMessages((prev) => [...prev, { id, role: "agent", kind: "info", text: "", log: [], live: true }]);

    try {
      const res = await fetch(path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok || !res.body) {
        const detail = await res.json().catch(() => null);
        throw new Error(detail?.detail ?? `HTTP ${res.status}`);
      }
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = "";
      let result: RunResult | null = null;
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += value;
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          if (!line.trim()) continue;
          const item = JSON.parse(line) as StreamLine;
          if (item.type === "log") patch((m) => ({ ...m, log: [...(m.log ?? []), item.entry] }));
          else result = item;
        }
      }
      if (!result) throw new Error("flux interrompu avant la fin de la mission");
      const final = result;
      patch((m) => ({
        ...m,
        live: false,
        kind: final.error ? "bad" : final.question ? "ask" : final.ok ? "ok" : "bad",
        text: final.error ?? final.question ?? final.verification ?? (final.ok ? "Mission terminée." : "Mission interrompue."),
      }));
    } catch (err) {
      patch((m) => ({ ...m, live: false, kind: "bad", text: `Serveur d'agent inaccessible : ${String(err)}` }));
    } finally {
      setBusy(false);
    }
  }, []);

  const send = useCallback(
    (text: string) => {
      setMessages((prev) => [...prev, { id: nextMessageId++, role: "user", text }]);
      return stream("/run", { instruction: text, robot_url: robotUrl });
    },
    [robotUrl, stream],
  );

  const loadScenario = useCallback(
    (scenario: string) => {
      setMessages((prev) => [...prev, { id: nextMessageId++, role: "user", text: `Charger le scénario ${scenario}` }]);
      return stream("/scenario", { scenario, robot_url: robotUrl });
    },
    [robotUrl, stream],
  );

  function applyRobotUrl() {
    setRobotUrl(inputUrl.trim().replace(/\/$/, ""));
  }

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <Logo size={26} />
          <span className="brand__name">ClawBot</span>
        </div>
        <span className="brand__tag">Agent de manipulation robotique</span>

        <span className="topbar__spacer" />

        <label className="address">
          <input
            value={inputUrl}
            onChange={(e) => setInputUrl(e.target.value)}
            onBlur={applyRobotUrl}
            onKeyDown={(e) => e.key === "Enter" && applyRobotUrl()}
            placeholder="Adresse de la sandbox (http://…)"
            aria-label="Adresse de la sandbox"
            spellCheck={false}
          />
        </label>

        {scenarios.length > 0 && (
          <span className="scenario">
            <select
              value={scenario}
              onChange={(e) => setScenario(e.target.value)}
              aria-label="Scénario de la sandbox"
              title={scenarios.find((s) => s.id === scenario)?.consigne}
            >
              {scenarios.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.id}
                </option>
              ))}
            </select>
            <button
              className="scenario__load"
              onClick={() => loadScenario(scenario)}
              disabled={busy || !connected || !scenario}
              title="Recharge ce scénario : la scène revient à son état initial"
            >
              Charger
            </button>
          </span>
        )}

        <span className="statusline">
          <span className={`dot ${connected ? "dot--ok" : "dot--bad"}`} />
          <span>{connected ? "Connecté" : "Hors ligne"}</span>
        </span>

        <button
          className="iconbtn"
          onClick={() => setTheme(theme === "light" ? "dark" : "light")}
          aria-label={theme === "light" ? "Passer au thème sombre" : "Passer au thème clair"}
          title={theme === "light" ? "Thème sombre" : "Thème clair"}
        >
          {theme === "light" ? (
            <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path d="M13.5 9.5A6 6 0 1 1 6.5 2.5a4.5 4.5 0 0 0 7 7Z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
            </svg>
          ) : (
            <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <circle cx="8" cy="8" r="3" stroke="currentColor" strokeWidth="1.4" />
              <path d="M8 1.5v1.6M8 12.9v1.6M1.5 8h1.6M12.9 8h1.6M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M12.6 3.4l-1.1 1.1M4.5 11.5l-1.1 1.1" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
            </svg>
          )}
        </button>
      </header>

      <main className={`layout ${statsOpen ? "layout--stats" : ""}`}>
        <ChatPanel
          messages={messages}
          busy={busy}
          online={connected}
          onSend={send}
          suggestions={scenarios.map((s) => s.consigne)}
        />

        <aside className={`side ${statsOpen ? "side--stats" : ""}`}>
          <button
            className={`drawer-toggle ${statsOpen ? "drawer-toggle--open" : ""}`}
            onClick={() => setStatsOpen((v) => !v)}
            aria-expanded={statsOpen}
            aria-controls="stats-panel"
            aria-label={statsOpen ? "Masquer les statistiques" : "Afficher les statistiques"}
            title={statsOpen ? "Masquer les statistiques" : "Afficher les statistiques"}
          >
            <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path
                d={statsOpen ? "M6 3l5 5-5 5" : "M10 3L5 8l5 5"}
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>

          <div className="side__body">
            {statsOpen && (
              <div className="side__stats">
                <StatsPanel robot={robot} compute={compute} online={connected} />
              </div>
            )}

            <div className="side__cams">
              <div className="cams">
                <CameraFeed
                  title="Dessus"
                  src={`/camera/top?robot_url=${encodeURIComponent(robotUrl)}`}
                  online={connected}
                  main
                  onOpen={() =>
                    setCamera({
                      title: "Dessus",
                      subtitle: "vue de dessus · couleur",
                      src: `/camera/top?robot_url=${encodeURIComponent(robotUrl)}`,
                    })
                  }
                />
                <CameraFeed
                  title="Pince"
                  src={`/camera/gripper?robot_url=${encodeURIComponent(robotUrl)}`}
                  grip
                  online={connected}
                  onOpen={() =>
                    setCamera({
                      title: "Pince",
                      subtitle: "vue de la pince · couleur",
                      src: `/camera/gripper?robot_url=${encodeURIComponent(robotUrl)}`,
                      grip: true,
                    })
                  }
                />
                <CameraFeed
                  title="Profondeur"
                  src={`/depth-preview?robot_url=${encodeURIComponent(robotUrl)}`}
                  online={connected}
                  onOpen={() =>
                    setCamera({
                      title: "Profondeur",
                      subtitle: "carte de profondeur · palette viridis",
                      src: `/depth-preview?robot_url=${encodeURIComponent(robotUrl)}`,
                    })
                  }
                />
              </div>
            </div>
          </div>
        </aside>
      </main>

      <CameraModal target={camera} online={connected} onClose={() => setCamera(null)} />
    </div>
  );
}
