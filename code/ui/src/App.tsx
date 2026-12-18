import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type CSSProperties } from "react";
import { Logo } from "./charte/Logo";
import { CameraFeed } from "./components/CameraFeed";
import { CameraModal, type CameraTarget } from "./components/CameraModal";
import { ChatPanel } from "./components/ChatPanel";
import { InfoTip } from "./components/InfoTip";
import { SettingsIcon, SettingsModal } from "./components/SettingsModal";
import { StatsPanel } from "./components/StatsPanel";
import { Tutorial } from "./components/tutorial/Tutorial";
import { tourSteps } from "./components/tutorial/steps";
import { StoryPresentation } from "./components/story/StoryPresentation";
import {
  activePreset,
  ALL_FEEDS,
  checkCommand,
  DEFAULT_FEEDS,
  DEFAULT_LAYOUT_PRESET,
  describeDisplayChange,
  displayReducer,
  hasStatistics,
  initialDisplay,
  isLayoutPreset,
  layoutLabel,
  visibleLayout,
  type DisplayCommand,
  type DisplayState,
} from "./lib/layout";
import { isExecStatus, nextStatus, requestCancel, stoppableRuns, stopPending } from "./lib/execution";
import { DEFAULT_SELECTION_MODE, runRequest, selectionText, type SelectionMode } from "./lib/selection";
import { confirmInterfaceAction, runInterfaceAction, type InterfaceHost } from "./lib/interfaceActions";
import { summarizeCompute } from "./lib/telemetry";
import { latestSnapshot, sceneStats } from "./lib/scene";
import { markTutorialSeen, scheduleFirstVisit } from "./lib/tutorial";
import { finishStory, shouldAutoOpen, type StoryEnd } from "./lib/story";
import type { CameraId, ChatMessage, LogEntry, PendingConfirmation, RobotState, RunResult, Scenario, StreamLine } from "./lib/types";
import { useCameraFrames } from "./lib/useCameraFrames";

type Theme = "light" | "dark";

const THEME_KEY = "clawbot:theme";
// layout preset chosen in the settings window, remembered by the browser like the theme
const LAYOUT_KEY = "clawbot:layout";
const URL_KEY = "clawbot:robot";
// v2: the old key saved every camera on each load, it would override the new default
const CAMS_KEY = "clawbot:cameras:v2";
function initialFeeds(): CameraId[] {
  try {
    const saved = JSON.parse(localStorage.getItem(CAMS_KEY) ?? "null");
    if (Array.isArray(saved)) return ALL_FEEDS.filter((c) => saved.includes(c));
  } catch {
    /* corrupted value: fall back to the default */
  }
  return DEFAULT_FEEDS;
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

/** At load: the default layout saved from the settings (never a temporary change made during a conversation). */
function initialDisplayState(): DisplayState {
  const saved = localStorage.getItem(LAYOUT_KEY);
  return initialDisplay(isLayoutPreset(saved) ? saved : DEFAULT_LAYOUT_PRESET, initialFeeds());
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
  // story presentation: opens by itself on the first visit only (read synchronously, so it is there on the first
  // render); a replay from the settings mounts it again from the first slide, whatever the cookie says
  const [storyOpen, setStoryOpen] = useState(shouldAutoOpen);
  const [storyRound, setStoryRound] = useState(0);
  const endStory = useCallback((reason: StoryEnd) => {
    setStoryOpen(false);
    finishStory(reason);
  }, []);
  const replayStory = useCallback(() => {
    setSettingsOpen(false);
    setStoryRound((r) => r + 1);
    setStoryOpen(true);
  }, []);
  // single source of truth for what is wanted on screen: settings cards, ClawBot and the statistics tab all go
  // through this reducer (lib/layout.ts); a ref mirrors it so a command can be confirmed from the state it produced
  const [display, dispatchDisplay] = useReducer(displayReducer, undefined, initialDisplayState);
  const displayRef = useRef(display);
  useLayoutEffect(() => {
    displayRef.current = display;
  }, [display]);
  // how the agent server reads instructions (Oreus agent or keywords): no provider detail reaches the browser
  const [understanding, setUnderstanding] = useState<"oreus" | "rules" | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  // read by the stop button: the executions to stop are the ones on screen when it is clicked
  const messagesRef = useRef(messages);
  useLayoutEffect(() => {
    messagesRef.current = messages;
  }, [messages]);
  // missions sent and not finished yet: the operator may keep sending, the server queues the arm's work
  const [active, setActive] = useState(0);
  const busy = active > 0;
  // last answer of the existing state polling, tied to the address it was for (settings pill, offline banners)
  const [link, setLink] = useState<{ url: string; online: boolean } | null>(null);
  const [robot, setRobot] = useState<RobotState | null>(null);
  const [camera, setCamera] = useState<CameraTarget | null>(null);
  const [scenarios, setScenarios] = useState<Scenario[]>([]);
  // speech-to-text available on the agent server (Oreus ASR key configured)
  const [dictation, setDictation] = useState(false);
  // object selection mode, chosen in the settings window and kept for the whole conversation until the operator
  // changes it (a reload starts a new conversation, back to the default Manual Selection)
  const [selectionMode, setSelectionMode] = useState<SelectionMode>(DEFAULT_SELECTION_MODE);
  // documentation dialog, owned here so that the « ? » button and ClawBot open it the same way
  const docRef = useRef<HTMLDialogElement>(null);
  // state really in force, read back after an interface action asked by ClawBot (lib/interfaceActions.ts)
  const selectionModeRef = useRef(selectionMode);
  const robotUrlRef = useRef(robotUrl);
  useLayoutEffect(() => {
    selectionModeRef.current = selectionMode;
    robotUrlRef.current = robotUrl;
  }, [selectionMode, robotUrl]);
  // interactive tutorial: null when closed, otherwise the run number (a replay starts again from the introduction)
  const [tutorialRun, setTutorialRun] = useState<number | null>(null);
  const startTutorial = useCallback(() => setTutorialRun((n) => (n ?? 0) + 1), []);
  const endTutorial = useCallback(() => {
    // finished, skipped or closed: no longer offered automatically (the user's settings are left untouched)
    markTutorialSeen();
    setTutorialRun(null);
  }, []);

  // first visit: offered once, after the story presentation when it is on screen
  useEffect(() => scheduleFirstVisit(startTutorial), [startTutorial]);

  /**
   * ClawBot's interface actions go through the same handlers as the interface's own controls: the theme toggle, the
   * settings selector and sandbox field, the « ? » button. No second state: the observed state is read from them.
   * Tutorial and story launchers are added here when this build of the interface has them (restartTutorial,
   * restartStory); without them the action is reported as unavailable and ClawBot says so.
   */
  const interfaceHost = useMemo<InterfaceHost>(
    () => ({
      // same as the « ? » button (no-op when the documentation is already open)
      openDocs: () => {
        const dialog = docRef.current;
        if (dialog && !dialog.open) dialog.showModal();
      },
      setTheme,
      setSelectionMode,
      setRobotUrl,
      // this build has both launchers: the tutorial and the story, restarted from the beginning
      restartTutorial: () => {
        startTutorial();
        return true;
      },
      restartStory: () => {
        replayStory();
        return true;
      },
      readState: () => ({
        docs_open: docRef.current?.open ?? false,
        theme: document.documentElement.dataset.theme,
        selection_mode: selectionModeRef.current,
        robot_url: robotUrlRef.current,
      }),
    }),
    [replayStory, startTutorial],
  );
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

  // only the default layout is saved (a card chosen in the settings); ClawBot's changes stay for the session
  useEffect(() => {
    localStorage.setItem(LAYOUT_KEY, display.preset);
  }, [display.preset]);

  // camera feeds chosen by asking ClawBot (« Masque la caméra pince »), remembered as before
  useEffect(() => {
    localStorage.setItem(CAMS_KEY, JSON.stringify(display.feeds));
  }, [display.feeds]);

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
        setLink({ url: robotUrl, online: Boolean(so?.status?.connected ?? true) });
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
          setLink({ url: robotUrl, online: ok });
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
  // a new address is unknown until the polling answers for it: never « connected » just because it is filled in
  const linkChecking = Boolean(robotUrl) && link?.url !== robotUrl;
  const connected = Boolean(robotUrl) && link?.url === robotUrl && link.online;

  const allLogs = useMemo<LogEntry[]>(
    () => messages.flatMap((m) => m.log ?? []),
    [messages],
  );
  const compute = useMemo(() => summarizeCompute(allLogs), [allLogs]);
  // scene content and sorting progress, from the latest perception (Vision data, no extra request)
  const scene = useMemo(() => {
    const snap = latestSnapshot(allLogs);
    return snap ? sceneStats(snap) : null;
  }, [allLogs]);

  const feeds: Record<CameraId, { title: string; subtitle: string; src: string; grip?: boolean }> = useMemo(
    () => ({
      top: { title: "Dessus", subtitle: "vue de dessus · couleur", src: `/camera/top?robot_url=${encodeURIComponent(robotUrl)}` },
      gripper: { title: "Pince", subtitle: "vue de la pince · couleur", src: `/camera/gripper?robot_url=${encodeURIComponent(robotUrl)}`, grip: true },
      depth: { title: "Profondeur", subtitle: "carte de profondeur · palette viridis", src: `/depth-preview?robot_url=${encodeURIComponent(robotUrl)}` },
    }),
    [robotUrl],
  );

  // layout from real availability: a camera counts once it delivered a frame, statistics once there is data
  // feeds keep being fetched while the section is hidden, so showing it again is immediate and availability stays true
  const srcs = useMemo(() => display.feeds.map((id) => feeds[id].src), [display.feeds, feeds]);
  const { frames, lost } = useCameraFrames(srcs, connected);
  const shownCameras = useMemo(() => display.feeds.filter((id) => frames[feeds[id].src]), [display.feeds, feeds, frames]);
  const statsAvailable = useMemo(() => hasStatistics(robot, compute), [robot, compute]);
  // wanted (display) crossed with available: no empty area, no placeholder
  const layout = visibleLayout(display, shownCameras.length > 0, statsAvailable);
  const showStats = display.stats && statsAvailable;
  const tutorialSteps = useMemo(() => tourSteps({ cameras: shownCameras }), [shownCameras]);
  const statsPanel = layout === "cameras" && showStats;
  const availableRef = useRef({ cameras: false, stats: false });
  useLayoutEffect(() => {
    availableRef.current = { cameras: shownCameras.length > 0, stats: statsAvailable };
  }, [shownCameras, statsAvailable]);

  /**
   * Applies a display command (ClawBot or the statistics tab) to the central state and returns the confirmation of
   * what really changed. An invalid command changes nothing and says so.
   */
  const applyDisplay = useCallback((raw: unknown, source: "agent" | "tab"): { ok: boolean; text: string } => {
    let command: DisplayCommand;
    try {
      command = checkCommand(raw);
    } catch (err) {
      return { ok: false, text: `Je n'ai pas pu modifier l'affichage (${(err as Error).message}) : il reste tel quel.` };
    }
    const before = displayRef.current;
    const after = displayReducer(before, { type: "command", command, source });
    dispatchDisplay({ type: "command", command, source });
    displayRef.current = after; // successive commands before the next render build on this one
    return { ok: true, text: describeDisplayChange(before, after, availableRef.current) };
  }, []);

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
          if (item.type === "status") {
            // first line of an arm mission: its id (for the stop button) and its status
            patch((m) => ({ ...m, runId: item.run_id, status: nextStatus(m.status, item.status) }));
          } else if (item.type === "log") {
            // a stopped command never grows again, even if a late line arrives
            patch((m) => (m.status === "cancelled" ? m : { ...m, log: [...(m.log ?? []), item.entry] }));
          } else result = item;
        }
      }
      if (!result) throw new Error("flux interrompu avant la fin de la mission");
      const final = result;
      const finalStatus = isExecStatus(final.status) ? final.status : undefined;
      if (finalStatus === "cancelled") {
        // stopped on request: neither a success nor a failure, the plan keeps what was done and what was not
        patch((m) => ({ ...m, live: false, at: Date.now(), choices: undefined, status: "cancelled", kind: "stopped",
          text: final.verification ?? "Commande arrêtée à votre demande." }));
        return;
      }
      const iface = final.interface;
      if (iface && "id" in iface && !iface.confirm && !final.question) {
        // interface action: run by the interface itself, confirmed only once the server has its report
        const done = await runInterfaceAction(iface, interfaceHost);
        patch((m) => ({ ...m, live: false, at: Date.now(), kind: done.ok ? "ok" : "bad", text: done.text }));
        return;
      }
      const confirm: PendingConfirmation | undefined =
        iface && "id" in iface && iface.confirm && typeof iface.args.url === "string"
          ? { id: iface.id, url: iface.args.url, state: "pending" }
          : undefined;
      // display command: applied to the dashboard first, then confirmed from the state it really produced
      const shown = final.ui && !final.question ? applyDisplay(final.ui, "agent") : null;
      patch((m) => ({
        ...m,
        live: false,
        status: finalStatus ? nextStatus(m.status, finalStatus) : m.status,
        at: Date.now(),
        choices: final.question ? final.choices : undefined,
        options: final.question ? final.options : undefined,
        selection: final.question ? final.selection : undefined,
        confirm,
        kind: final.error ? "bad" : final.question ? "ask" : shown ? (shown.ok ? "ok" : "bad") : final.ok ? "ok" : "bad",
        text:
          final.error ??
          final.question ??
          shown?.text ??
          final.verification ??
          (final.ok ? "Mission terminée." : "Mission interrompue."),
      }));
    } catch (err) {
      patch((m) => ({ ...m, live: false, at: Date.now(), kind: "bad", text: `Serveur d'agent inaccessible : ${String(err)}` }));
    } finally {
      setActive((n) => n - 1);
    }
  }, [applyDisplay, interfaceHost]);

  /**
   * Operator's answer on a confirmation card (new sandbox address). Confirmed: the server validates the address
   * again, the interface applies it through the settings' own setter and reports it; only then is it confirmed.
   */
  const answerConfirmation = useCallback(
    async (messageId: number, decision: "confirm" | "cancel") => {
      const card = messagesRef.current.find((m) => m.id === messageId)?.confirm;
      if (!card || card.state !== "pending") return;
      const setCard = (state: PendingConfirmation["state"]) =>
        setMessages((prev) => prev.map((m) => (m.id === messageId && m.confirm ? { ...m, confirm: { ...m.confirm, state } } : m)));
      const say = (kind: ChatMessage["kind"], text: string) =>
        setMessages((prev) => [...prev, { id: nextMessageId++, role: "agent", kind, text, at: Date.now() }]);
      setCard("sending");
      setMessages((prev) => [
        ...prev,
        { id: nextMessageId++, role: "user", text: decision === "confirm" ? "Oui, applique cette adresse." : "Non, annule." },
      ]);
      try {
        const answer = await confirmInterfaceAction(card.id, decision);
        if (answer.status === "ready" && answer.action) {
          const done = await runInterfaceAction(answer.action, interfaceHost);
          setCard(done.ok ? "confirmed" : "failed");
          say(done.ok ? "ok" : "bad", done.text);
        } else {
          setCard(answer.status === "cancelled" ? "cancelled" : "failed");
          say(answer.status === "cancelled" ? "info" : "bad", answer.text ?? "Rien n'a été changé.");
        }
      } catch (err) {
        setCard("failed");
        say("bad", `La réponse n'a pas pu être transmise (${(err as Error).message}) : l'adresse de la sandbox reste inchangée.`);
      }
    },
    [interfaceHost],
  );

  /**
   * Stop button: stops every command started from this window that is still queued or running, each by its own
   * run_id (other operators' commands are never touched). « Annulation en cours » shows at once; « Arrêtée » only
   * once the server confirms that the execution really ended (stream result or stop answer).
   */
  const stop = useCallback(async () => {
    const ids = stoppableRuns(messagesRef.current);
    if (!ids.length) return;
    const byRun = (id: string, fn: (m: ChatMessage) => ChatMessage) =>
      setMessages((prev) => prev.map((m) => (m.runId === id ? fn(m) : m)));
    for (const id of ids) byRun(id, (m) => ({ ...m, status: nextStatus(m.status, "cancelling"), stopError: undefined }));
    await Promise.all(
      ids.map(async (id) => {
        try {
          const answer = await requestCancel(id);
          // "cancelling" until the mission has really stopped; a command that ended just before keeps its result
          if (answer.status !== "cancelled") byRun(id, (m) => ({ ...m, status: nextStatus(m.status, answer.status) }));
        } catch (err) {
          // the stop did not reach the server: say so, the command may still be running
          byRun(id, (m) => (m.status === "cancelling"
            ? { ...m, status: "running", stopError: `La demande d'arrêt n'a pas abouti (${(err as Error).message}).` }
            : m));
        }
      }),
    );
  }, []);
  const stoppable = stoppableRuns(messages).length > 0;
  const stopping = stopPending(messages);

  const send = useCallback(
    (text: string, selection?: string[]) => {
      setMessages((prev) => [...prev, { id: nextMessageId++, role: "user", text }]);
      // sandbox offline: ClawBot can still check it or change its address, but launches no mission
      const body = { ...runRequest(text, robotUrl, selectionMode, selection), ...(connected ? {} : { interface_only: true }) };
      return stream("/run", body);
    },
    [robotUrl, selectionMode, stream, connected],
  );

  /** Confirmed selection cards: the question keeps the choice, the agent resumes with the real identifiers. */
  const select = useCallback(
    (messageId: number, ids: string[]) => {
      const question = messages.find((m) => m.id === messageId);
      if (!question?.options) return;
      setMessages((prev) => prev.map((m) => (m.id === messageId ? { ...m, selected: ids } : m)));
      return send(selectionText(ids, question.options), ids);
    },
    [messages, send],
  );

  // examples: each scenario's instruction, plus the agent's own commands (load a scenario, toggle a camera)
  const suggestions = useMemo(() => {
    const list = scenarios.map((s) => s.consigne);
    if (scenarios.length) list.splice(1, 0, `Charge le scénario ${scenarios[0].id}`);
    // display commands for the layout in force: the same state as the settings cards
    const preset = activePreset(display);
    if (preset === "chat") list.push("Affiche les caméras", "Affiche les caméras et les statistiques");
    else {
      if (display.cameras) list.push(display.feeds.includes("gripper") ? "Masque la caméra pince" : "Affiche la caméra pince");
      list.push(display.stats ? "Masque les statistiques" : "Affiche les statistiques", "Affiche uniquement le chatbot");
    }
    return list;
  }, [scenarios, display]);

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <Logo size={26} />
          <span className="brand__name">ClawBot</span>
        </div>
        <span className="brand__tag">Agent de manipulation robotique</span>

        <span className="topbar__spacer" />

        <span className="statusline" data-tour="status">
          <span className={`dot ${connected ? "dot--ok" : "dot--bad"}`} />
          <span>{connected ? "Connecté" : "Hors ligne"}</span>
        </span>

        <div className="topbar__actions">
          <button
            type="button"
            className="iconbtn"
            data-tour="settings"
            onClick={() => setSettingsOpen(true)}
            aria-label="Ouvrir les paramètres de ClawBot"
            aria-haspopup="dialog"
            aria-expanded={settingsOpen}
            title="Paramètres"
          >
            <SettingsIcon />
          </button>
          <InfoTip dialogRef={docRef} />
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

      <main className={`layout layout--${layout} ${statsPanel ? "layout--stats" : ""}`} data-tour="dashboard">
        <ChatPanel
          messages={messages}
          busy={busy}
          online={connected}
          checking={linkChecking}
          onSend={send}
          onSelect={select}
          onConfirm={answerConfirmation}
          stoppable={stoppable}
          stopping={stopping}
          onStop={stop}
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
            {layout === "cameras" && statsAvailable && (
              <button
                type="button"
                className={`drawer-toggle ${display.stats ? "drawer-toggle--open" : ""}`}
                data-tour="statistics-toggle"
                onClick={() => applyDisplay({ stats: !display.stats }, "tab")}
                aria-expanded={display.stats}
                aria-controls="stats-panel"
                aria-label={display.stats ? "Masquer les statistiques" : "Afficher les statistiques"}
                title={display.stats ? "Masquer les statistiques" : "Afficher les statistiques"}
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
                <div className="side__stats" data-tour="statistics">
                  <StatsPanel robot={robot} compute={compute} online={connected} scene={scene} />
                </div>
              )}

              {layout === "cameras" && (
                <div className="side__cams" data-tour="cameras">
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

      {storyOpen && <StoryPresentation key={storyRound} onEnd={endStory} />}
      <CameraModal target={camera} online={connected} onClose={() => setCamera(null)} />
      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        robotUrl={robotUrl}
        onRobotUrlChange={setRobotUrl}
        connected={connected}
        linkChecking={linkChecking}
        activeLayout={activePreset(display)}
        defaultLayout={display.preset}
        onLayoutPresetChange={(preset) => dispatchDisplay({ type: "preset", preset })}
        customLayout={layoutLabel(display)}
        selectionMode={selectionMode}
        onSelectionModeChange={setSelectionMode}
        understanding={understanding}
        onReplayTutorial={() => {
          setSettingsOpen(false);
          startTutorial();
        }}
        onReplayStory={replayStory}
      />
      {tutorialRun !== null && <Tutorial key={tutorialRun} steps={tutorialSteps} onEnd={endTutorial} />}
    </div>
  );
}
