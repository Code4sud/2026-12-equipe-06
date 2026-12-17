import type { CSSProperties } from "react";
import type { RobotState } from "../lib/types";
import { formatEur, formatTokens, formatWh, type ComputeSummary } from "../lib/telemetry";
import {
  colorLabel,
  colorVar,
  entries,
  formatCount,
  percent,
  sameCounts,
  shapeLabel,
  sizeLabel,
  sortingByColor,
  sortingSegments,
  type SceneStatsInput,
  type SortState,
} from "../lib/statsView";
import { Donut, ProgressBar, StackedBar, StatCard, StatLine, StatSubhead, StatTile } from "./StatCharts";

interface StatsPanelProps {
  robot: RobotState | null;
  compute: ComputeSummary;
  online: boolean;
  /** scene statistics from the latest Vision snapshot; absent or null before the first perception */
  scene?: SceneStatsInput | null;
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

const SORT_STATES: Record<SortState, { label: string; color: string; icon: "check" | "cross" | "clock"; tone: "ok" | "bad" | "warn" }> = {
  sorted: { label: "Correctement rangés", color: "var(--ok)", icon: "check", tone: "ok" },
  misplaced: { label: "Mal rangés", color: "var(--bad)", icon: "cross", tone: "bad" },
  pending: { label: "À ranger", color: "var(--warn)", icon: "clock", tone: "warn" },
};

const SHAPE_ORDER = ["cube", "boule"];
const SIZE_ORDER = ["petit", "grand"];
const shapeTone = (shape: string) => (shape === "boule" ? "var(--muted)" : "var(--faint)");

/** Sorting progress: the percentage first, then the split of the objects concerned by a rule. */
function SortingCard({ sorting }: { sorting: NonNullable<SceneStatsInput["sorting"]> }) {
  const segments = sortingSegments(sorting);
  const byColor = sortingByColor(sorting);
  const pct = Math.round(sorting.percent);
  return (
    <StatCard icon="check" title="État du rangement" id="stats-sorting">
      <div className="stat-progress">
        <span className="stat-progress__value" style={{ color: pct >= 100 ? "var(--ok)" : undefined }}>
          {pct}
          <span className="stat-progress__unit">%</span>
        </span>
        <span className="stat-progress__caption">
          {formatCount(sorting.sorted)} sur {formatCount(sorting.eligible)} objet{sorting.eligible > 1 ? "s" : ""} rangé
          {sorting.eligible > 1 ? "s" : ""}
        </span>
      </div>
      <StackedBar
        label="Progression du rangement"
        progress={pct}
        segments={segments.map((s) => ({
          key: s.key,
          width: s.width,
          color: SORT_STATES[s.key].color,
          title: `${SORT_STATES[s.key].label} : ${s.value}`,
        }))}
      />

      <div className="stat-lines">
        {(Object.keys(SORT_STATES) as SortState[]).map((k) => (
          <StatLine
            key={k}
            marker={{ icon: SORT_STATES[k].icon, tone: SORT_STATES[k].tone }}
            label={SORT_STATES[k].label}
            value={formatCount(sorting[k])}
          />
        ))}
        {sorting.excluded != null && sorting.excluded > 0 && (
          <StatLine
            marker={{ icon: "minus", tone: "muted" }}
            label="Hors règles de rangement"
            value={formatCount(sorting.excluded)}
            title="Objets auxquels aucune règle ne s'applique : ils ne comptent pas dans la progression"
          />
        )}
      </div>

      {byColor.length > 0 && (
        <>
          <StatSubhead>Par couleur</StatSubhead>
          <div className="stat-color-bars">
            {byColor.map((c) => (
              <div className="stat-color-bar" key={c.color}>
                <StatLine
                  marker={{ swatch: colorVar(c.color), round: true }}
                  label={colorLabel(c.color)}
                  value={`${formatCount(c.sorted)} / ${formatCount(c.eligible)}`}
                />
                <ProgressBar value={c.percent} size="s" label={`Rangement ${colorLabel(c.color)}`} />
              </div>
            ))}
          </div>
        </>
      )}
    </StatCard>
  );
}

/** What the scene holds: key figures, colours, categories. */
function SceneCard({ scene }: { scene: SceneStatsInput }) {
  const { objects, balls } = scene;
  const colors = entries(objects.byColor);
  const shapes = entries(objects.byShape, SHAPE_ORDER);
  const sizes = entries(objects.bySize, SIZE_ORDER);
  const ballColors = entries(balls.byColor);
  // when the balls are all the objects, their colours are already the objects' colours
  const showBallDonut = balls.total > 0 && ballColors.length > 0 && !sameCounts(objects.byColor, balls.byColor);
  const allBalls = balls.total > 0 && balls.total === objects.total;

  return (
    <StatCard icon="layers" title="Contenu de la scène" id="stats-scene">
      <div className="stat-tiles">
        <StatTile icon="layers" value={formatCount(objects.total)} label="Objets" />
        <StatTile icon="ball" value={formatCount(balls.total)} label="Balles" />
        <StatTile icon="pin" value={formatCount(scene.onTray)} label="Sur plateau" title="Objets posés sur un plateau, quelle que soit sa couleur" />
      </div>

      {colors.length > 0 && (
        <>
          <StatSubhead>{allBalls ? "Balles par couleur" : "Objets par couleur"}</StatSubhead>
          <Donut
            data={colors}
            color={colorVar}
            label={allBalls ? "Balles par couleur" : "Objets par couleur"}
            centerLabel={allBalls ? "balles" : "objets"}
            itemLabel={(k) => colorLabel(k, allBalls ? "f" : "m")}
          />
        </>
      )}

      {showBallDonut && (
        <>
          <StatSubhead>Balles par couleur</StatSubhead>
          <Donut data={ballColors} color={colorVar} label="Balles par couleur" centerLabel="balles" itemLabel={(k) => colorLabel(k, "f")} />
        </>
      )}

      {shapes.length > 0 && (
        <>
          <StatSubhead>Par catégorie</StatSubhead>
          {shapes.length > 1 && (
            <StackedBar
              label={`Catégories : ${shapes.map((s) => `${shapeLabel(s.key, s.value)} ${s.value}`).join(", ")}`}
              segments={shapes.map((s) => ({ key: s.key, width: (s.value / objects.total) * 100, color: shapeTone(s.key) }))}
            />
          )}
          <div className="stat-lines">
            {shapes.map((s) => (
              <StatLine
                key={s.key}
                marker={{ icon: s.key === "boule" ? "ball" : "cube", color: shapeTone(s.key) }}
                label={shapeLabel(s.key, s.value)}
                value={formatCount(s.value)}
                share={shapes.length > 1 ? percent(s.value, objects.total) : undefined}
              />
            ))}
          </div>
        </>
      )}

      {sizes.length > 0 && (
        <>
          <StatSubhead>Par taille</StatSubhead>
          <div className="stat-lines">
            {sizes.map((s) => (
              <StatLine key={s.key} marker={{ icon: "size" }} label={sizeLabel(s.key)} value={formatCount(s.value)} share={percent(s.value, objects.total)} />
            ))}
          </div>
        </>
      )}
    </StatCard>
  );
}

/** The trays: how many, of which colour, how many hold an object. */
function TraysCard({ trays }: { trays: SceneStatsInput["trays"] }) {
  const colors = entries(trays.byColor);
  return (
    <StatCard icon="tray" title="Plateaux" id="stats-trays" aside={formatCount(trays.total)}>
      {colors.length > 0 && (
        <div className="stat-chips">
          {colors.map((c) => (
            <span className="stat-chip" key={c.key} title={`Plateaux ${colorLabel(c.key).toLowerCase()} : ${c.value}`}>
              <span className="stat-swatch" style={{ "--swatch": colorVar(c.key) } as CSSProperties} aria-hidden="true" />
              <span className="stat-chip__label">{colorLabel(c.key, "m", c.value > 1)}</span>
              <span className="stat-chip__value">{formatCount(c.value)}</span>
            </span>
          ))}
        </div>
      )}
      {trays.occupied != null && trays.total > 0 && (
        <div className="stat-color-bar">
          <StatLine
            marker={{ icon: "pin" }}
            label="Plateaux occupés"
            value={`${formatCount(trays.occupied)} / ${formatCount(trays.total)}`}
          />
          <ProgressBar value={percent(trays.occupied, trays.total)} size="s" tone="accent" label="Plateaux occupés" />
        </div>
      )}
    </StatCard>
  );
}

/**
 * Statistics panel, grouped by theme: sorting progress and scene content (from Vision, when a snapshot
 * exists), trays, robot and gripper (API units: metres, degrees), and the agent's consumption.
 */
export function StatsPanel({ robot, compute, online, scene }: StatsPanelProps) {
  const emptyScene = scene != null && scene.objects.total === 0 && scene.trays.total === 0;
  return (
    <section className="drawer" id="stats-panel" aria-label="Statistiques de l'agent">
      <div className="stats">
        {scene && emptyScene && (
          <StatCard icon="layers" title="Contenu de la scène" id="stats-scene">
            <p className="stat-empty">Aucun objet ni plateau détecté dans la scène.</p>
          </StatCard>
        )}

        {scene && !emptyScene && (
          <>
            {scene.sorting ? (
              <SortingCard sorting={scene.sorting} />
            ) : (
              scene.objects.total > 0 && (
                <StatCard icon="check" title="État du rangement" id="stats-sorting">
                  <p className="stat-empty">Aucun objet n'est concerné par une règle de rangement.</p>
                </StatCard>
              )
            )}
            {scene.objects.total > 0 && <SceneCard scene={scene} />}
            {scene.trays.total > 0 && <TraysCard trays={scene.trays} />}
          </>
        )}

        <StatCard
          icon="arm"
          title="Robot"
          id="stats-robot"
          aside={
            <span className={`stat-status${online ? " stat-status--on" : ""}`}>
              <span className="stat-status__dot" aria-hidden="true" />
              {online ? "En ligne" : "Hors ligne"}
            </span>
          }
        >
          <div className="stat-lines">
            <StatLine marker={{ icon: "mode" }} label="Mode" value={robot?.mode || "—"} />
            <StatLine
              marker={{ icon: "arm", tone: robot?.moving ? "accent" : undefined }}
              label="Bras"
              value={robot ? (robot.moving ? "En mouvement" : "Immobile") : "—"}
            />
          </div>

          <StatSubhead>Position de la pince</StatSubhead>
          <div className="stat-axes">
            {AXES.map((axis) => (
              <div className="axis" key={axis.key}>
                <span className="axis__name">{axis.label}</span>
                <span className="axis__val">
                  {robot ? meters(robot[axis.key]) : "—"}
                  <span className="axis__unit">m</span>
                </span>
              </div>
            ))}
          </div>
          <div className="stat-lines">
            <StatLine
              marker={{ icon: "angle" }}
              label="Angle de la pince"
              value={robot?.gripper == null ? "—" : degrees(robot.gripper)}
              unit={robot?.gripper == null ? undefined : "°"}
            />
            <StatLine
              marker={{ icon: "orientation" }}
              label="Orientation"
              title="Roulis · tangage · lacet"
              value={robot ? [robot.roll, robot.pitch, robot.yaw].map((a) => (a == null ? "—" : degrees(a))).join(" · ") : "—"}
              unit={robot ? "°" : undefined}
            />
          </div>
        </StatCard>

        <StatCard icon="token" title="Agent" id="stats-agent">
          <div className="stat-tiles stat-tiles--2">
            <StatTile icon="token" value={formatTokens(compute.totalTokens)} label="Tokens Oreus" />
            <StatTile icon="call" value={formatCount(compute.oreusCalls)} label="Appels Oreus" />
          </div>
          <div className="stat-lines">
            <StatLine
              marker={{ icon: "euro" }}
              label="Coût estimé"
              value={formatEur(compute.totalEur)}
              title="Coût de la conversation. Tarif public Mistral Small 4 : 0,15 par million de tokens en entrée, 0,60 en sortie"
            />
            <StatLine
              marker={{ icon: "energy" }}
              label="Énergie estimée"
              value={formatWh(compute.totalWh)}
              title="Énergie de la conversation. Méthode EcoLogits, GPU seuls : estimation basse"
            />
          </div>
          <StatSubhead>Activité</StatSubhead>
          <div className="stat-tiles">
            <StatTile icon="eye" value={formatCount(compute.perceptions)} label="Perceptions" />
            <StatTile icon="plan" value={formatCount(compute.planifications)} label="Plans" />
            <StatTile icon="verify" value={formatCount(compute.verifications)} label="Vérifications" />
          </div>
          <span className="stat-note">Unités de l'API : mètres, degrés.</span>
        </StatCard>
      </div>
    </section>
  );
}
