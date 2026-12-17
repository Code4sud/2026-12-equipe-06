/**
 * QA page for the statistics panel: renders StatsPanel with the simulated scenes of fixtures.ts.
 * Query: ?scene=<name>&theme=light|dark&width=<px>&online=0|1&agent=0|1
 * Served by `npx vite` at /qa/stats-panel/ ; offline, no request leaves the page.
 * window.__setScene(name) swaps the scene in place, as a new Vision snapshot would after an object moved.
 */
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { StatsPanel } from "../../src/components/StatsPanel";
import "../../src/styles/tokens.css";
import "../../src/styles/app.css";
import { compute, noCompute, robot, SCENES } from "./fixtures";

const q = new URLSearchParams(location.search);
const scene = q.get("scene") ?? "mixed";
document.documentElement.dataset.theme = q.get("theme") ?? "light";
const width = q.get("width");

declare global {
  interface Window {
    __setScene?: (name: string) => void;
  }
}

export function Preview() {
  const [current, setCurrent] = useState(scene);
  useEffect(() => {
    window.__setScene = setCurrent;
  }, []);
  return (
    <div style={{ background: "var(--surface)", padding: 16, width: width ? `${width}px` : undefined, boxSizing: "content-box" }}>
      <StatsPanel
        robot={q.get("robot") === "0" ? null : robot}
        compute={q.get("agent") === "0" ? noCompute : compute}
        online={q.get("online") !== "0"}
        scene={SCENES[current] ?? null}
      />
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<Preview />);
