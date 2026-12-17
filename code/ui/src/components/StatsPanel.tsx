import type { RobotState } from "../lib/types";
import { formatEur, formatTokens, formatWh, type ComputeSummary } from "../lib/telemetry";
import { capitalize, colorPlural, orderedEntries, shapeLabel, type SceneStats } from "../lib/scene";

interface StatsPanelProps {
  robot: RobotState | null;
  compute: ComputeSummary;
  online: boolean;
  /** scene content and sorting progress from the latest perception; null before the first one */
  scene?: SceneStats | null;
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

function Row({ label, value, color, hint }: { label: string; value: number | string; color?: string; hint?: string }) {
  return (
    <div className="stat-row" title={hint}>
      <span className="stat-row__key">
        {color && <span className="stat-dot" style={{ background: `var(--obj-${color}, var(--faint))` }} aria-hidden="true" />}
        {label}
      </span>
      <span className="stat-row__val">{value}</span>
    </div>
  );
}

/** Scene content (what Vision sees) and sorting progress (judged by the agent's rules), only what the data holds. */
function SceneGroups({ scene }: { scene: SceneStats }) {
  const { objects, balls, trays, sorting } = scene;
  return (
    <>
      <div className="stat-group" aria-label="Contenu de la scène">
        <h3 className="stat-group__title">Contenu de la scène</h3>
        <Row label="Objets détectés" value={objects.total} />
        {orderedEntries(objects.byShape).map(([shape, n]) => (
          <Row key={shape} label={shapeLabel(shape, 2)} value={n} />
        ))}
        {balls.total > 0 &&
          orderedEntries(balls.byColor).map(([color, n]) => (
            <Row key={color} label={`Balles ${colorPlural(color, true)}`} value={n} color={color} />
          ))}
        {orderedEntries(objects.byColor).map(([color, n]) => (
          <Row key={color} label={`Objets ${colorPlural(color)}`} value={n} color={color} />
        ))}
        {orderedEntries(objects.bySize ?? {}).map(([size, n]) => (
          <Row key={size} label={`${capitalize(size)}s objets`} value={n} />
        ))}
        <Row label="Plateaux détectés" value={trays.total} />
        {orderedEntries(trays.byColor).map(([color, n]) => (
          <Row key={color} label={`Plateaux ${colorPlural(color)}`} value={n} color={color} />
        ))}
        {trays.occupied !== undefined && trays.total > 0 && (
          <Row label="Plateaux occupés" value={`${trays.occupied} / ${trays.total}`} />
        )}
        <Row label="Objets posés sur un plateau" value={scene.onTray} />
      </div>

      <div className="stat-group" aria-label="Progression du rangement">
        <h3 className="stat-group__title">Rangement</h3>
        {sorting ? (
          <>
            <div className="sort-progress">
              <div
                className="sort-progress__track"
                role="progressbar"
                aria-label="Progression du rangement"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={sorting.percent}
              >
                <div className="sort-progress__fill" style={{ width: `${sorting.percent}%` }} />
              </div>
              <span className="sort-progress__pct">{sorting.percent} %</span>
            </div>
            <Row label="Correctement rangés" value={`${sorting.sorted} / ${sorting.eligible}`} />
            <Row label="Restant à ranger" value={sorting.pending} />
            <Row label="Mal rangés (mauvais plateau)" value={sorting.misplaced} />
            {orderedEntries(sorting.byColor ?? {}).map(([color, c]) => (
              <Row key={color} label={`Objets ${colorPlural(color)} rangés`} value={`${c.sorted} / ${c.eligible}`} color={color} />
            ))}
            {!!sorting.excluded && <Row
                label="Hors rangement"
                value={sorting.excluded}
                hint="Objets qu'aucune règle ne vise ou sans plateau correspondant : exclus du pourcentage"
              />}
          </>
        ) : (
          <span className="stat-note">
            {objects.total === 0 ? "Aucun objet à ranger dans la scène." : "Aucun objet ne peut être rangé : pas de plateau correspondant."}
          </span>
        )}
      </div>
    </>
  );
}

/**
 * Telemetry: grouped by category (robot, gripper, agent), API units
 * (metres for positions, degrees for angles and gripper).
 */
export function StatsPanel({ robot, compute, online, scene }: StatsPanelProps) {
  return (
    <section className="drawer" id="stats-panel" aria-label="Statistiques de l'agent">
      <div className="stats">
        {scene ? (
          <SceneGroups scene={scene} />
        ) : (
          <div className="stat-group">
            <h3 className="stat-group__title">Contenu de la scène</h3>
            <span className="stat-note">En attente d'une perception de la scène.</span>
          </div>
        )}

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
