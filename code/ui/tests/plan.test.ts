import { test } from "node:test";
import assert from "node:assert/strict";
import { foldedCount, planProgress, planStatus, settleSteps, stepVisual } from "../src/lib/plan.ts";
import { canConfirm, runRequest, selectionText, toggleChoice } from "../src/lib/selection.ts";
import type { PlanStep, StepState } from "../src/lib/types.ts";

const plan = (...states: StepState[]): PlanStep[] => states.map((state, i) => ({ label: `étape ${i + 1}`, state }));

test("every backend state has its own visual state, a stop never reads as a success", () => {
  assert.equal(stepVisual("todo"), "pending");
  assert.equal(stepVisual("doing"), "running");
  assert.equal(stepVisual("done"), "done");
  assert.equal(stepVisual("failed"), "failed");
  assert.equal(stepVisual("cancelled"), "cancelled");
  assert.equal(stepVisual("interrupted"), "cancelled");
  assert.equal(stepVisual("skipped"), "skipped");
});

test("a live plan is shown as the backend sent it; an ended one never keeps a running step", () => {
  const steps = plan("done", "doing", "todo");
  assert.deepEqual(settleSteps(steps, true), steps);
  assert.deepEqual(settleSteps(steps, false).map((s) => s.state), ["done", "interrupted", "cancelled"]);
});

test("progress and status follow the real states", () => {
  assert.deepEqual(planProgress(plan("done", "doing", "todo", "todo")), { done: 1, total: 4, pct: 25 });
  assert.equal(planProgress(plan("done", "done", "skipped")).pct, 100);
  assert.equal(planStatus(plan("done", "doing", "todo")), "running");
  assert.equal(planStatus(plan("done", "failed", "cancelled")), "failed");
  assert.equal(planStatus(plan("done", "interrupted", "cancelled")), "stopped");
  assert.equal(planStatus(plan("done", "done", "skipped")), "done");
});

test("long plans fold only finished steps, keeping the two before the active one", () => {
  assert.equal(foldedCount(plan("done", "done", "doing")), 0);
  assert.equal(foldedCount(plan("done", "done", "done", "done", "done", "doing", "todo", "todo")), 3);
  assert.equal(foldedCount(plan("done", "done", "doing", "todo", "todo", "todo", "todo", "todo")), 0);
  assert.equal(foldedCount(plan(...Array<StepState>(9).fill("done"))), 7);
});

test("single choice behaves like a radio, multiple like checkboxes bounded by max", () => {
  const single = { mode: "single" as const, max: 1 };
  assert.deepEqual(toggleChoice([], "a", single), ["a"]);
  assert.deepEqual(toggleChoice(["a"], "b", single), ["b"]); // the previous one is deselected
  const multi = { mode: "multiple" as const, max: 2 };
  assert.deepEqual(toggleChoice(["a"], "b", multi), ["a", "b"]);
  assert.deepEqual(toggleChoice(["a", "b"], "c", multi), ["a", "b"]); // max reached
  assert.deepEqual(toggleChoice(["a", "b"], "a", multi), ["b"]);
});

test("confirmation needs a valid choice among the cards, and sends the real identifiers", () => {
  const options = [{ id: "cube-bleu-0", label: "Le petit cube bleu le plus à gauche" }, { id: "cube-bleu-1", label: "Le grand cube bleu" }];
  const kind = { min: 1, max: 1, required: true };
  assert.equal(canConfirm([], options, kind), false);
  assert.equal(canConfirm(["cube-bleu-1"], options, kind), true);
  assert.equal(canConfirm(["cube-rouge-9"], options, kind), false);
  assert.equal(canConfirm(["cube-bleu-0", "cube-bleu-1"], options, kind), false);
  assert.equal(canConfirm(["cube-bleu-0", "cube-bleu-1"], options, { min: 1, max: 2, required: true }), true);
  assert.equal(selectionText(["cube-bleu-0", "cube-bleu-1"], options), "Le petit cube bleu le plus à gauche et le grand cube bleu");
  assert.deepEqual(runRequest("Le grand cube bleu", "http://s", "manual", ["cube-bleu-1"]), {
    instruction: "Le grand cube bleu", robot_url: "http://s", selection_mode: "manual", selection: ["cube-bleu-1"],
  });
  assert.equal("selection" in runRequest("Bonjour", "http://s", "manual"), false);
});
