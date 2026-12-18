import { useState } from "react";
import { foldedCount, planProgress, planStatus, settleSteps, STEP_STATE_LABEL, stepVisual, type StepVisual } from "../lib/plan";
import type { PlanStep } from "../lib/types";

interface ActionPlanProps {
  /** the latest "steps" event of the mission (clawbot Context.step): the only source of the states shown */
  steps: PlanStep[];
  /** the mission is still streaming: a running step is really running */
  live: boolean;
  /** what the agent is doing right now (latest journal entry), shown under the running step */
  activity?: string;
  /** tutorial anchor (`data-tour`) when this plan belongs to ClawBot's latest answer */
  anchor?: string;
}

const STATUS_TEXT = {
  running: "En cours",
  done: "Terminé",
  failed: "Échec",
  stopped: "Interrompu",
  pending: "En attente",
} as const;

/**
 * The agent's action plan: one row per step, each in one of five visual states (pending, running, done, failed,
 * cancelled). The running step carries the only looping animation; done and failed play a short one-off transition
 * when they arrive. Everything follows the backend's step events.
 */
export function ActionPlan({ steps: raw, live, activity, anchor }: ActionPlanProps) {
  const steps = settleSteps(raw, live);
  const [unfolded, setUnfolded] = useState(false);
  const { done, total, pct } = planProgress(steps);
  const status = planStatus(steps);
  const folded = unfolded ? 0 : foldedCount(steps);

  return (
    <section className={`plan plan--${status}`} aria-label="Plan d'action" data-tour={anchor}>
      <div className="plan__head">
        <span className="plan__title">Plan d'action</span>
        <span className="plan__status" aria-live="polite">
          <span className="sr-only">{STATUS_TEXT[status]}, </span>
          <span className="plan__count">
            {done}/{total}
          </span>
        </span>
      </div>
      <ol className="plan__list">
        {folded > 0 && (
          <li className="plan__fold">
            <button type="button" className="plan__foldbtn" onClick={() => setUnfolded(true)}>
              <StepIcon visual="done" />
              <span>{folded} étapes terminées</span>
              <svg width="10" height="10" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path d="M4 6l4 4 4-4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
          </li>
        )}
        {steps.slice(folded).map((s, j) => {
          const i = j + folded;
          const visual = stepVisual(s.state);
          const sub = visual === "running" ? activity : s.detail;
          return (
            <li
              key={i}
              className={`plan__step plan__step--${visual}`}
              aria-current={visual === "running" ? "step" : undefined}
            >
              {/* keyed by state: the icon remounts on each change, so its arrival transition plays once */}
              <StepIcon key={visual} visual={visual} />
              <span className="plan__text">
                <span className="plan__label">{s.label}</span>
                <span className="sr-only"> ({STEP_STATE_LABEL[s.state]})</span>
                <span className={`plan__sub ${sub ? "plan__sub--on" : ""}`} aria-hidden={!sub}>
                  <span key={sub} className="plan__subtext" title={sub}>
                    {sub}
                  </span>
                </span>
              </span>
            </li>
          );
        })}
      </ol>
      <div
        className="plan__bar"
        role="progressbar"
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label="Avancement"
      >
        <span style={{ width: `${pct}%` }} />
      </div>
    </section>
  );
}

/** One icon per visual state, all on the same 16 px circle so rows never change height or alignment. */
function StepIcon({ visual }: { visual: StepVisual }) {
  return (
    <span className={`plan__mark plan__mark--${visual}`} aria-hidden="true">
      {visual === "done" && (
        <svg width="10" height="10" viewBox="0 0 16 16" fill="none">
          <path className="plan__tick" d="M3.5 8.5l3 3 6-7" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )}
      {visual === "failed" && (
        <svg width="8" height="8" viewBox="0 0 16 16" fill="none">
          <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" />
        </svg>
      )}
      {(visual === "cancelled" || visual === "skipped") && (
        <svg width="8" height="8" viewBox="0 0 16 16" fill="none">
          <path d="M3.5 8h9" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
        </svg>
      )}
    </span>
  );
}
