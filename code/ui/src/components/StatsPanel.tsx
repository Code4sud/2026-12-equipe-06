import type { RobotState } from "../lib/types";
import { formatEur, formatTokens, formatWh, type ComputeSummary } from "../lib/telemetry";

interface StatsPanelProps {
  robot: RobotState | null;
  compute: ComputeSummary;
  online: boolean;
}

const AXES = [
  { key: "x", label: "X" },
  { key: "y", label: "Y" },
  { key: "z", label: "Z" },
] as const;

function meters(value: number): string {
  return value.toFixed(3).replace(".", ",");
}

function degrees(value: number): string {
  return value.toFixed(1).replace(".", ",");
}

/**
 * Telemetry: grouped by category (robot, gripper, agent), API units
 * (metres for positions, degrees for angles and gripper).
 */
export function StatsPanel({ robot, compute, online }: StatsPanelProps) {
  return (
    <section className="drawer" id="stats-panel" aria-label="Statistiques de l'agent">
      <div className="stats">
        <div className="stat-group">
          <h3 className="stat-group__title">Robot</h3>
          <div className="stat-row">
            <span className="stat-row__key">Liaison</span>
            <span className="stat-row__val">{online ? "En ligne" : "Hors ligne"}</span>
          </div>
          <div className="stat-row">
            <span className="stat-row__key">Mode</span>
            <span className="stat-row__val">{robot?.mode ?? "—"}</span>
          </div>
          <div className="stat-row">
            <span className="stat-row__key">Bras</span>
            <span className="stat-row__val">{robot ? (robot.moving ? "En mouvement" : "Immobile") : "—"}</span>
          </div>
        </div>

        <div className="stat-group">
          <h3 className="stat-group__title">Position de la pince</h3>
          <div className="stat-axes">
            {AXES.map((axis) => (
              <div className="axis" key={axis.key}>
                <span className="axis__name">{axis.label}</span>
                <span className="axis__val">
                  {robot ? meters(robot[axis.key]) : "—"} <span className="axis__unit">m</span>
                </span>
              </div>
            ))}
          </div>
          <div className="stat-row">
            <span className="stat-row__key">Angle de la pince</span>
            <span className="stat-row__val">
              {robot?.gripper == null ? "—" : `${degrees(robot.gripper)} °`}
            </span>
          </div>
          <div className="stat-row">
            <span className="stat-row__key">Orientation (roulis · tangage · lacet)</span>
            <span className="stat-row__val">
              {robot
                ? [robot.roll, robot.pitch, robot.yaw]
                    .map((a) => (a == null ? "—" : degrees(a)))
                    .join(" · ") + " °"
                : "—"}
            </span>
          </div>
        </div>

        <div className="stat-group">
          <h3 className="stat-group__title">Agent</h3>
          <div className="stat-row">
            <span className="stat-row__key">Tokens Oreus consommés</span>
            <span className="stat-row__val">{formatTokens(compute.totalTokens)}</span>
          </div>
          <div className="stat-row">
            <span className="stat-row__key">Appels à l'agent Oreus</span>
            <span className="stat-row__val">{compute.oreusCalls}</span>
          </div>
          <div className="stat-row" title="Tarif public Mistral Small 4 : 0,15 par million de tokens en entrée, 0,60 en sortie">
            <span className="stat-row__key">Coût de la conversation (estimé)</span>
            <span className="stat-row__val">{formatEur(compute.totalEur)}</span>
          </div>
          <div className="stat-row" title="Méthode EcoLogits, GPU seuls : estimation basse">
            <span className="stat-row__key">Énergie de la conversation (estimée)</span>
            <span className="stat-row__val">{formatWh(compute.totalWh)}</span>
          </div>
          <div className="stat-row">
            <span className="stat-row__key">Perceptions</span>
            <span className="stat-row__val">{compute.perceptions}</span>
          </div>
          <div className="stat-row">
            <span className="stat-row__key">Plans</span>
            <span className="stat-row__val">{compute.planifications}</span>
          </div>
          <div className="stat-row">
            <span className="stat-row__key">Vérifications</span>
            <span className="stat-row__val">{compute.verifications}</span>
          </div>
          <span className="stat-note">Unités de l'API : mètres, degrés.</span>
        </div>
      </div>
    </section>
  );
}
