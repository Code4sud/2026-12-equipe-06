/** Types shared between the agent server, the sandbox and the UI. */

export interface LogEntry {
  ts: number;
  event: string;
  detail: string;
  /** Oreus tokens really consumed by this step (usage.total_tokens), when it called the agent */
  tokens?: number;
  /** of which prompt (usage.prompt_tokens) and completion (usage.completion_tokens) */
  tokens_in?: number;
  tokens_out?: number;
  /** event "steps": the whole action plan, ticked as the mission goes (the latest entry is the current state) */
  steps?: PlanStep[];
}

/**
 * One step of the agent's action plan (clawbot Context.step), as the backend reports it:
 * todo (not started), doing (running), done, failed, skipped (left out because the mission already succeeded),
 * interrupted (running when the mission stopped without failing: a question to the operator, a stop),
 * cancelled (never started because the mission stopped before it).
 */
export type StepState = "todo" | "doing" | "done" | "failed" | "skipped" | "interrupted" | "cancelled";

export interface PlanStep {
  label: string;
  state: StepState;
  /** short explanation shown under the step (cause of a failure, « En attente de votre réponse ») */
  detail?: string;
}

/** One selection card of a clarification: a perceived object, by its real identifier (clawbot choice_card). */
export interface ChoiceOption {
  id: string;
  label: string;
  kind: "cube" | "boule" | "plateau";
  color?: string;
  size?: string;
  description?: string;
  /** already placed in a tray */
  placed?: boolean;
  /** perceived position, robot frame (m) */
  xyz?: [number, number];
}

/** Single choice (radio) or several objects (checkbox), decided by the agent from the instruction and the action. */
export interface SelectionKind {
  mode: "single" | "multiple";
  min: number;
  max: number;
  required: boolean;
}

export interface RunResult {
  ok: boolean;
  question: string | null;
  /** clickable answers to the question: one per candidate object */
  choices?: string[];
  /** selection cards for those answers, with the real object identifiers */
  options?: ChoiceOption[];
  selection?: SelectionKind;
  steps: string[];
  verification: string | null;
  log: LogEntry[];
  error?: string;
  /**
   * display command from the agent: which camera feeds, shown or hidden ("Masque la caméra pince"),
   * or the statistics panel preference ("Masque les statistiques" -> {stats: false})
   */
  ui?: { cameras?: boolean; stats?: boolean; feeds?: { names: (CameraId | "all")[]; show: boolean } };
}

export type CameraId = "top" | "gripper" | "depth";

/**
 * iQANTO sandbox state (GET /state/robot), reduced to what the UI shows.
 * API units: x/y/z in metres, roll/pitch/yaw and gripper angle in degrees.
 * A null field means "not provided by the source": the UI shows "—"
 * rather than a made-up zero.
 */
export interface RobotState {
  connected: boolean;
  mode: string;
  moving: boolean;
  state: string;
  x: number;
  y: number;
  z: number;
  roll: number | null;
  pitch: number | null;
  yaw: number | null;
  /** gripper angle in degrees (0 to ~95), not an opening ratio */
  gripper: number | null;
}

/** One message in the conversation thread (operator or agent). */
export interface ChatMessage {
  id: number;
  role: "user" | "agent";
  kind?: "ok" | "bad" | "ask" | "info";
  text: string;
  /** reasoning log attached to this message */
  log?: LogEntry[];
  /** answers offered with a question, sent back as a message when clicked */
  choices?: string[];
  /** selection cards offered with the question (real object identifiers) and the kind of choice */
  options?: ChoiceOption[];
  selection?: SelectionKind;
  /** identifiers confirmed by the operator on those cards */
  selected?: string[];
  /** mission still running: the log grows as the agent acts */
  live?: boolean;
}

/** One line of the NDJSON stream sent by POST /run. */
export type StreamLine = ({ type: "log"; entry: LogEntry }) | ({ type: "result" } & RunResult);

/** Sandbox scenario the agent server can load (GET /health). */
export interface Scenario {
  id: string;
  consigne: string;
}

/** Labels for the agent log events. */
export const EVENTS: Record<string, string> = {
  reasoning: "Raisonnement",
  perception: "Perception",
  intent: "Intention",
  plan: "Plan",
  command: "Commande",
  observation: "Observation",
  verification: "Vérification",
  status: "État",
  failure: "Échec",
  question: "Question",
  queue: "File d'attente",
  steps: "Plan d'action",
};
