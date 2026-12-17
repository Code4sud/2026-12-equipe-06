import { useCallback, useEffect, useMemo, useState, type CSSProperties } from "react";
import { Logo } from "./charte/Logo";
import { CameraFeed } from "./components/CameraFeed";
import { CameraModal, type CameraTarget } from "./components/CameraModal";
import { ChatPanel } from "./components/ChatPanel";
import { InfoTip } from "./components/InfoTip";
import { SettingsIcon, SettingsModal } from "./components/SettingsModal";
import { StatsPanel } from "./components/StatsPanel";
import {
  applyStatsCommand,
  DEFAULT_LAYOUT_PRESET,
  hasStatistics,
  isLayoutPreset,
  presetAfterCommand,
  presetAllowsStats,
  presetLayout,
  statsVisible,
  type LayoutPreset,
} from "./lib/layout";
import { DEFAULT_SELECTION_MODE, runRequest, type SelectionMode } from "./lib/selection";
import { summarizeCompute } from "./lib/telemetry";
import type { CameraId, ChatMessage, LogEntry, RobotState, RunResult, Scenario, StreamLine } from "./lib/types";
import { useCameraFrames } from "./lib/useCameraFrames";

type Theme = "light" | "dark";

const THEME_KEY = "clawbot:theme";
// layout preset chosen in the settings window, remembered by the browser like the theme
const LAYOUT_KEY = "clawbot:layout";
const URL_KEY = "clawbot:robot";
// v2: the old key saved every camera on each load, it would override the new default
const CAMS_KEY = "clawbot:cameras:v2";
const ALL_CAMS: CameraId[] = ["top", "gripper", "depth"];
const DEFAULT_CAMS: CameraId[] = ["top"];

function initialCameras(): CameraId[] {
  try {
    const saved = JSON.parse(localStorage.getItem(CAMS_KEY) ?? "null");
    if (Array.isArray(saved)) return ALL_CAMS.filter((c) => saved.includes(c));
  } catch {
    /* corrupted value: fall back to the default */
  }
  return DEFAULT_CAMS;
}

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

function initialLayoutPreset(): LayoutPreset {
  const saved = localStorage.getItem(LAYOUT_KEY);
  return isLayoutPreset(saved) ? saved : DEFAULT_LAYOUT_PRESET;
}

function initialTheme(): Theme {
  const saved = localStorage.getItem(THEME_KEY);
  if (saved === "light" || saved === "dark") return saved;
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export default function App() {
  const [theme, setTheme] = useState<Theme>(initialTheme);
  const [robotUrl, setRobotUrl] = useState(() => localStorage.getItem(URL_KEY) ?? "");
  const [settingsOpen, setSettingsOpen] = useState(false);
  // presentation preference: what the dashboard may show (never what is available)
  const [layoutPreset, setLayoutPreset] = useState<LayoutPreset>(initialLayoutPreset);
  // how the agent server reads instructions (Oreus agent or keywords): no provider detail reaches the browser
  const [understanding, setUnderstanding] = useState<"oreus" | "rules" | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  // missions sent and not finished yet: the operator may keep sending, the server queues the arm's work
  const [active, setActive] = useState(0);
  const busy = active > 0;
  const [online, setOnline] = useState(false);
  const [robot, setRobot] = useState<RobotState | null>(null);
  // statistics panel preference (tab or agent command): open by default when cameras are on screen
  const [statsOpen, setStatsOpen] = useState(true);
  const [camera, setCamera] = useState<CameraTarget | null>(null);
  const [scenarios, setScenarios] = useState<Scenario[]>([]);
  // speech-to-text available on the agent server (Oreus ASR key configured)
  const [dictation, setDictation] = useState(false);
  // visible camera feeds, toggled by asking the agent ("Masque la caméra pince"); a hidden feed is not fetched
  const [cameras, setCameras] = useState<CameraId[]>(initialCameras);
  // object selection mode, chosen in the settings window and kept for the whole conversation until the operator
  // changes it (a reload starts a new conversation, back to the default Manual Selection)
  const [selectionMode, setSelectionMode] = useState<SelectionMode>(DEFAULT_SELECTION_MODE);

  // the agent server knows its sandbox address and the loadable scenarios
  useEffect(() => {
    fetch("/health")
      .then((r) => r.json())
      .then((h: { robot_url?: string; scenarios?: Scenario[]; transcription?: boolean; understanding?: string }) => {
        setScenarios(h.scenarios ?? []);
        setDictation(h.transcription === true);
        if (h.understanding === "oreus" || h.understanding === "rules") setUnderstanding(h.understanding);
        if (h.robot_url) {
          setRobotUrl((cur) => cur || (h.robot_url as string));
        }
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem(THEME_KEY, theme);
  }, [theme]);

  useEffect(() => {
    localStorage.setItem(LAYOUT_KEY, layoutPreset);
  }, [layoutPreset]);

  useEffect(() => {
    localStorage.setItem(CAMS_KEY, JSON.stringify(cameras));
  }, [cameras]);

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

  const feeds: Record<CameraId, { title: string; subtitle: string; src: string; grip?: boolean }> = useMemo(
    () => ({
      top: { title: "Dessus", subtitle: "vue de dessus · couleur", src: `/camera/top?robot_url=${encodeURIComponent(robotUrl)}` },
      gripper: { title: "Pince", subtitle: "vue de la pince · couleur", src: `/camera/gripper?robot_url=${encodeURIComponent(robotUrl)}`, grip: true },
      depth: { title: "Profondeur", subtitle: "carte de profondeur · palette viridis", src: `/depth-preview?robot_url=${encodeURIComponent(robotUrl)}` },
    }),
    [robotUrl],
  );

  // layout from real availability: a camera counts once it delivered a frame, statistics once there is data
  const srcs = useMemo(() => cameras.map((id) => feeds[id].src), [cameras, feeds]);
  const { frames, lost } = useCameraFrames(srcs, connected);
  const shownCameras = useMemo(() => cameras.filter((id) => frames[feeds[id].src]), [cameras, feeds, frames]);
  const statsAvailable = useMemo(() => hasStatistics(robot, compute), [robot, compute]);
  // the preset decides what may be shown; availability still decides what can be (no empty area, no placeholder)
  const statsAllowed = statsAvailable && presetAllowsStats(layoutPreset);
  const layout = presetLayout(layoutPreset, shownCameras.length > 0, statsAvailable);
  const showStats = statsVisible(layout, statsAllowed, statsOpen);
  const statsPanel = layout === "cameras" && showStats;
  const camerasShown = layout === "cameras";

  /**
   * Runs a mission on the agent server and follows it live: the server streams
   * one NDJSON line per journal step (the agent's reasoning included), then the
   * result. The agent message is created at once and grows with each step.
   */
  const stream = useCallback(async (path: string, body: object) => {
    setActive((n) => n + 1);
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
      const ui = final.ui;
      if (ui?.cameras) {
        const named = ui.cameras.includes("all") ? ALL_CAMS : (ui.cameras as CameraId[]);
        setCameras((cur) => ALL_CAMS.filter((c) => (named.includes(c) ? ui.show === true : cur.includes(c))));
      }
      // statistics command: a UI state change, not only a text confirmation
      if (ui) setStatsOpen((cur) => applyStatsCommand(cur, ui));
      // asking to show something the layout preset hides brings it on screen
      if (ui) setLayoutPreset((cur) => presetAfterCommand(cur, ui));
      patch((m) => ({
        ...m,
        live: false,
        choices: final.question ? final.choices : undefined,
        kind: final.error ? "bad" : final.question ? "ask" : final.ok ? "ok" : "bad",
        text: final.error ?? final.question ?? final.verification ?? (final.ok ? "Mission terminée." : "Mission interrompue."),
      }));
    } catch (err) {
      patch((m) => ({ ...m, live: false, kind: "bad", text: `Serveur d'agent inaccessible : ${String(err)}` }));
    } finally {
      setActive((n) => n - 1);
    }
  }, []);

  const send = useCallback(
    (text: string) => {
      setMessages((prev) => [...prev, { id: nextMessageId++, role: "user", text }]);
      // the dashboard as the operator sees it, so a display command is answered for the real layout
      // what the dashboard can show: a « show » command switches the preset to a layout that includes it
      const display = { cameras: shownCameras.length > 0, stats: statsAvailable };
      return stream("/run", { ...runRequest(text, robotUrl, selectionMode), display });
    },
    [robotUrl, selectionMode, stream, shownCameras, statsAvailable],
  );

  // examples: each scenario's instruction, plus the agent's own commands (load a scenario, toggle a camera)
  const suggestions = useMemo(() => {
    const list = scenarios.map((s) => s.consigne);
    if (scenarios.length) list.splice(1, 0, `Charge le scénario ${scenarios[0].id}`);
    list.push(cameras.includes("gripper") ? "Masque la caméra pince" : "Affiche la caméra pince");
    // the statistics tab only exists next to the cameras
    if (camerasShown && statsAllowed) {
      list.push(statsOpen ? "Masque les statistiques" : "Affiche les statistiques");
    }
    return list;
  }, [scenarios, cameras, camerasShown, statsAllowed, statsOpen]);

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <Logo size={26} />
          <span className="brand__name">ClawBot</span>
        </div>
        <span className="brand__tag">Agent de manipulation robotique</span>

        <span className="topbar__spacer" />

        <span className="statusline">
          <span className={`dot ${connected ? "dot--ok" : "dot--bad"}`} />
          <span>{connected ? "Connecté" : "Hors ligne"}</span>
        </span>

        <div className="topbar__actions">
          <button
            type="button"
            className="iconbtn"
            onClick={() => setSettingsOpen(true)}
            aria-label="Ouvrir les paramètres de ClawBot"
            aria-haspopup="dialog"
            aria-expanded={settingsOpen}
            title="Paramètres"
          >
            <SettingsIcon />
          </button>
          <InfoTip />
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
        </div>
      </header>

      <main className={`layout layout--${layout} ${statsPanel ? "layout--stats" : ""}`}>
        <ChatPanel
          messages={messages}
          busy={busy}
          online={connected}
          onSend={send}
          suggestions={suggestions}
          dictation={dictation}
        />

        {/* no camera and no statistics: no side area at all, the conversation takes the whole dashboard */}
        {layout !== "chat" && (
          <aside
            className={`side ${statsPanel ? "side--stats" : ""} ${layout === "statistics" ? "side--direct" : ""}`}
            aria-label={layout === "statistics" ? "Statistiques" : "Caméras"}
          >
            {/* the tab only exists next to the cameras, and only when there are statistics to show */}
            {layout === "cameras" && statsAllowed && (
              <button
                type="button"
                className={`drawer-toggle ${statsOpen ? "drawer-toggle--open" : ""}`}
                onClick={() => setStatsOpen((v) => !v)}
                aria-expanded={statsOpen}
                aria-controls="stats-panel"
                aria-label={statsOpen ? "Masquer les statistiques" : "Afficher les statistiques"}
                title={statsOpen ? "Masquer les statistiques" : "Afficher les statistiques"}
              >
                <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <path
                    d="M10 3L5 8l5 5"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </button>
            )}

            <div className="side__body">
              {showStats && (
                <div className="side__stats">
                  <StatsPanel robot={robot} compute={compute} online={connected} />
                </div>
              )}

              {layout === "cameras" && (
                <div className="side__cams">
                  {/* the count lets narrow screens size the strip to the cameras really shown */}
                  <div className="cams" style={{ "--cams": shownCameras.length } as CSSProperties}>
                    {shownCameras.map((id, i) => (
                      <CameraFeed
                        key={id}
                        title={feeds[id].title}
                        src={feeds[id].src}
                        grip={feeds[id].grip}
                        main={i === 0}
                        online={connected}
                        initialUrl={frames[feeds[id].src]}
                        onLost={() => lost(feeds[id].src)}
                        onOpen={() => setCamera(feeds[id])}
                      />
                    ))}
                  </div>
                </div>
              )}
            </div>
          </aside>
        )}
      </main>

      <CameraModal target={camera} online={connected} onClose={() => setCamera(null)} />
      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        robotUrl={robotUrl}
        onRobotUrlChange={setRobotUrl}
        layoutPreset={layoutPreset}
        onLayoutPresetChange={setLayoutPreset}
        selectionMode={selectionMode}
        onSelectionModeChange={setSelectionMode}
        understanding={understanding}
      />
    </div>
  );
}
