import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import gripperView from "../../assets/story/gripper-view.webp";
import sandboxAfter from "../../assets/story/sandbox-after.webp";
import sandboxTop from "../../assets/story/sandbox-top.webp";
import {
  AMBIGUITY_QUESTION,
  AMBITION_INSTRUCTION,
  AMBITION_PHASES,
  HACKATHON,
  HOW_STEPS,
  PROBLEM_INSTRUCTION,
  PROGRAMMED_STEPS,
  SCHOOLS,
  STORY_REPLAY_HINT,
  TEAM,
  type HowIcon,
  type StorySlide as Slide,
} from "../../lib/storyContent";

/**
 * Rendering of one slide: the shared text block, then the visual of that slide. All the motion is CSS (story.css):
 * one entrance (`.sr`, staggered with --i) reused everywhere, and a few looping details per visual.
 */
export function StorySlide({ slide }: { slide: Slide }) {
  const Visual = VISUALS[slide.id];
  return (
    <article className={`slide slide--${slide.id}`}>
      <div className="slide__text">
        <Reveal i={0}>
          <p className="slide__kicker">{slide.kicker}</p>
        </Reveal>
        {slide.id === "hook" && (
          <Reveal i={1}>
            <BrandReveal />
          </Reveal>
        )}
        <Reveal i={slide.id === "hook" ? 3 : 1}>
          <h2 className="slide__title" id={`story-title-${slide.id}`}>
            {slide.title}
          </h2>
        </Reveal>
        {slide.body && (
          <Reveal i={slide.id === "hook" ? 4 : 2}>
            <p className="slide__body">{slide.body}</p>
          </Reveal>
        )}
      </div>
      <div className="slide__visual">
        <Visual />
      </div>
    </article>
  );
}

/** staggered entrance shared by every element of every slide */
function Reveal({ i, children, as: Tag = "div", className = "" }: { i: number; children: ReactNode; as?: "div" | "li"; className?: string }) {
  return (
    <Tag className={`sr ${className}`} style={{ "--i": i } as CSSProperties}>
      {children}
    </Tag>
  );
}

/** the ClawBot pictogram, animated: the gripper fingers draw themselves, then the cube drops in between them */
function AnimatedLogo({ size }: { size: number }) {
  return (
    <svg className="alogo" width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <path className="alogo__finger" d="M8 5.5 V13.5 L13.2 19.2" />
      <path className="alogo__finger alogo__finger--r" d="M24 5.5 V13.5 L18.8 19.2" />
      <rect className="alogo__cube" x="10.8" y="20.4" width="10.4" height="8" rx="2.2" />
    </svg>
  );
}

function BrandReveal() {
  return (
    <div className="brandrev" aria-label="ClawBot" role="img">
      <AnimatedLogo size={56} />
      <span className="brandrev__name" aria-hidden="true">
        {"ClawBot".split("").map((ch, i) => (
          <span key={i} style={{ "--c": i } as CSSProperties}>
            {ch}
          </span>
        ))}
      </span>
    </div>
  );
}

/* ---------- visuals, one per slide ---------- */

const VISUALS: Record<Slide["id"], () => ReactNode> = {
  hook: HookVisual,
  problem: ProblemVisual,
  ambition: AmbitionVisual,
  hackathon: HackathonVisual,
  team: TeamVisual,
  how: HowVisual,
  outro: OutroVisual,
};

/** a real frame of the SO-101 sandbox, framed like a camera of the dashboard */
function CamFrame({ src, label, className = "", children }: { src: string; label: string; className?: string; children?: ReactNode }) {
  return (
    <figure className={`camframe ${className}`}>
      <img src={src} alt="" decoding="async" />
      <span className="camframe__corners" aria-hidden="true" />
      <figcaption className="camframe__label">
        <span className="camframe__rec" aria-hidden="true" />
        {label}
      </figcaption>
      {children}
    </figure>
  );
}

function HookVisual() {
  return (
    <Reveal i={2} className="hook">
      <CamFrame src={sandboxTop} label="Bras SO-101 · vue de dessus" className="hook__cam">
        <span className="camframe__scan" aria-hidden="true" />
      </CamFrame>
      <CamFrame src={gripperView} label="Pince" className="hook__grip" />
    </Reveal>
  );
}

function ProblemVisual() {
  return (
    <div className="versus">
      <Reveal i={3} className="versus__card versus__card--old">
        <p className="versus__label">Séquence programmée</p>
        <ol className="versus__steps">
          {PROGRAMMED_STEPS.map((s, i) => (
            <li key={s} style={{ "--k": i } as CSSProperties}>
              <span className="versus__num">{String(i + 1).padStart(2, "0")}</span>
              {s}
            </li>
          ))}
        </ol>
        <p className="versus__warn">
          <Icon name="alert" />
          La scène change : tout est à reprogrammer.
        </p>
      </Reveal>
      <Reveal i={4} className="versus__card versus__card--new">
        <p className="versus__label">
          <span className="versus__mini">
            <AnimatedLogo size={16} />
          </span>
          Avec ClawBot
        </p>
        <p className="bubble bubble--user">{PROBLEM_INSTRUCTION}</p>
        <p className="versus__ok">
          <Icon name="verify" />
          Compris, je m'en occupe.
        </p>
      </Reveal>
    </div>
  );
}

/** types a sentence once, character by character (instant with reduced motion) */
function useTyped(text: string, delay = 500, speed = 38): string {
  const [n, setN] = useState(() => (window.matchMedia("(prefers-reduced-motion: reduce)").matches ? text.length : 0));
  useEffect(() => {
    if (n >= text.length) return;
    const t = window.setTimeout(() => setN((k) => k + 1), n === 0 ? delay : speed);
    return () => window.clearTimeout(t);
  }, [n, text, delay, speed]);
  return text.slice(0, n);
}

/** trays and cubes of an illustrative scene: each cube slides onto the tray of its colour */
const TRAYS = [
  { color: "rouge", x: 28 },
  { color: "vert", x: 130 },
  { color: "bleu", x: 232 },
] as const;
const CUBES = [
  { color: "bleu", x: 70, y: 108 },
  { color: "rouge", x: 236, y: 116 },
  { color: "vert", x: 160, y: 98 },
  { color: "rouge", x: 118, y: 124 },
] as const;

function AmbitionVisual() {
  const typed = useTyped(AMBITION_INSTRUCTION, 700);
  const placed: Record<string, number> = {};
  return (
    <div className="ambition">
      <Reveal i={3}>
        <p className="bubble bubble--user bubble--typing" aria-label={AMBITION_INSTRUCTION}>
          <span aria-hidden="true">{typed}</span>
          <span className="caret" aria-hidden="true" />
        </p>
      </Reveal>
      <Reveal i={4} className="ambition__flow">
        <ol className="phases" aria-label="Ce que fait ClawBot">
          {AMBITION_PHASES.map((p, i) => (
            <li key={p} style={{ "--k": i } as CSSProperties}>
              {p}
            </li>
          ))}
        </ol>
        <svg className="scene" viewBox="0 0 320 156" role="img" aria-label="Les cubes rejoignent le plateau de leur couleur">
          <rect className="scene__table" x="4" y="4" width="312" height="148" rx="14" />
          {TRAYS.map((t) => (
            <rect key={t.color} className={`scene__tray scene__tray--${t.color}`} x={t.x} y="28" width="60" height="44" rx="6" />
          ))}
          {CUBES.map((c, i) => {
            const tray = TRAYS.find((t) => t.color === c.color)!;
            const slot = (placed[c.color] = (placed[c.color] ?? -1) + 1);
            const tx = tray.x + 12 + slot * 22;
            const ty = 41;
            return (
              <rect
                key={i}
                className={`scene__cube scene__cube--${c.color}`}
                x={c.x}
                y={c.y}
                width="16"
                height="16"
                rx="3"
                style={{ "--dx": `${tx - c.x}px`, "--dy": `${ty - c.y}px`, "--k": i } as CSSProperties}
              />
            );
          })}
          <g className="scene__done">
            <circle cx="290" cy="128" r="14" />
            <path d="M283 128.5l4.5 4.5 8.5-9" />
          </g>
        </svg>
      </Reveal>
    </div>
  );
}

function HackathonVisual() {
  return (
    <div className="hack">
      <Reveal i={3} className="hack__days">
        <span className="hack__big">3</span>
        <span className="hack__unit">jours</span>
        <ol className="hack__cal" aria-label={HACKATHON.dates}>
          {["16", "17", "18"].map((d, i) => (
            <li key={d} style={{ "--k": i } as CSSProperties}>
              <span>{d}</span>
              <small>déc.</small>
            </li>
          ))}
        </ol>
      </Reveal>
      <ul className="facts">
        <Reveal as="li" i={4}>
          <Icon name="trophy" />
          {HACKATHON.name}
        </Reveal>
        <Reveal as="li" i={5}>
          <Icon name="pin" />
          {HACKATHON.place}
        </Reveal>
        <Reveal as="li" i={6}>
          <Icon name="calendar" />
          {HACKATHON.dates}
        </Reveal>
        <Reveal as="li" i={7}>
          <Icon name="team" />
          {HACKATHON.team}
        </Reveal>
      </ul>
      <Reveal i={8}>
        <p className="hack__orgs">{HACKATHON.organizers}</p>
      </Reveal>
    </div>
  );
}

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter((w) => /^[A-ZÀ-Ý]/.test(w))
    .map((w) => w[0])
    .join("")
    .slice(0, 2);
}

function TeamVisual() {
  return (
    <div className="team">
      <ul className="team__grid">
        {TEAM.map((name, i) => (
          <Reveal as="li" key={name} i={2 + i} className="member">
            <span className="member__mono" aria-hidden="true">
              {initials(name)}
            </span>
            <span className="member__name">{name}</span>
          </Reveal>
        ))}
      </ul>
      <Reveal i={7} className="team__schools">
        <span className="team__from">Étudiants issus de</span>
        {SCHOOLS.map((s) => (
          <span key={s} className="chip">
            <Icon name="school" />
            {s}
          </span>
        ))}
      </Reveal>
    </div>
  );
}

function HowVisual() {
  return (
    <div className="how">
      <ol className="how__steps">
        {HOW_STEPS.map((s, i) => (
          <Reveal as="li" key={s.icon} i={2 + i} className="step">
            <span className="step__icon" style={{ "--k": i } as CSSProperties}>
              <Icon name={s.icon} />
            </span>
            <span className="step__num">{i + 1}</span>
            <span className="step__title">{s.title}</span>
            <span className="step__text">{s.text}</span>
          </Reveal>
        ))}
      </ol>
      <Reveal i={9} className="how__ask">
        <p className="how__asklabel">
          <Icon name="ask" />
          Consigne ambiguë ? ClawBot demande une précision au lieu de choisir au hasard.
        </p>
        <p className="bubble bubble--agent">
          <span className="versus__mini">
            <AnimatedLogo size={16} />
          </span>
          {AMBIGUITY_QUESTION}
        </p>
      </Reveal>
    </div>
  );
}

function OutroVisual() {
  return (
    <div className="outro">
      <Reveal i={3}>
        <CamFrame src={sandboxAfter} label="Résultat vérifié" className="outro__cam" />
      </Reveal>
      <Reveal i={4}>
        <div className="outro__input" aria-hidden="true">
          <span>Donnez un ordre au bras…</span>
          <span className="caret" />
          <span className="outro__send">
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
              <path d="M8 13V3.5M3.8 7.5 8 3.3l4.2 4.2" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </span>
        </div>
      </Reveal>
      <Reveal i={5}>
        <p className="outro__hint">{STORY_REPLAY_HINT}</p>
      </Reveal>
    </div>
  );
}

/* ---------- icons: same 16px grid and 1.4 stroke as the dashboard's ---------- */

type IconName = HowIcon | "alert" | "trophy" | "pin" | "calendar" | "team" | "school";

const PATHS: Record<IconName, ReactNode> = {
  ask: <path d="M2.5 4.5a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2v4.5a2 2 0 0 1-2 2H7l-3 2.5v-2.5h0.5a2 2 0 0 1-2-2Z" />,
  understand: (
    <>
      <path d="M8 2.2a4.3 4.3 0 0 0-2.6 7.7c.5.4.8 1 .8 1.6v.7h3.6v-.7c0-.6.3-1.2.8-1.6A4.3 4.3 0 0 0 8 2.2Z" />
      <path d="M6.4 14h3.2" />
    </>
  ),
  observe: (
    <>
      <path d="M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8 12.1 12.5 8 12.5 1.5 8 1.5 8Z" />
      <circle cx="8" cy="8" r="2" />
    </>
  ),
  plan: (
    <>
      <circle cx="3.5" cy="4" r="1.5" />
      <circle cx="12.5" cy="12" r="1.5" />
      <path d="M5 4h4.5a2.5 2.5 0 0 1 0 5h-3a2.5 2.5 0 0 0 0 5" transform="translate(0 -1)" />
    </>
  ),
  act: (
    <>
      <path d="M3 14h6M6 14V9.5l4-3.5" />
      <path d="M10 6l1.5-3M10 6l3 1" />
      <circle cx="6" cy="9.5" r="1.2" />
    </>
  ),
  verify: (
    <>
      <circle cx="8" cy="8" r="6" />
      <path d="M5.3 8.2l1.9 1.9 3.6-4" />
    </>
  ),
  alert: (
    <>
      <path d="M8 2.2 14.2 13H1.8Z" />
      <path d="M8 6.5v3M8 11.2v.1" />
    </>
  ),
  trophy: (
    <>
      <path d="M5 2.5h6v3.5a3 3 0 0 1-6 0Z" />
      <path d="M5 4H3a2 2 0 0 0 2 2.6M11 4h2a2 2 0 0 1-2 2.6M8 9v3M5.5 13.5h5" />
    </>
  ),
  pin: (
    <>
      <path d="M8 14.2s4.5-4.1 4.5-7.7a4.5 4.5 0 0 0-9 0c0 3.6 4.5 7.7 4.5 7.7Z" />
      <circle cx="8" cy="6.5" r="1.6" />
    </>
  ),
  calendar: (
    <>
      <rect x="2.5" y="3.5" width="11" height="10" rx="2" />
      <path d="M2.5 6.8h11M5.5 2v3M10.5 2v3" />
    </>
  ),
  team: (
    <>
      <circle cx="6" cy="5.5" r="2.2" />
      <path d="M2 13.5a4 4 0 0 1 8 0" />
      <path d="M10.5 3.5a2.2 2.2 0 0 1 0 4.2M12 9.8a4 4 0 0 1 2 3.7" />
    </>
  ),
  school: (
    <>
      <path d="M1.5 6 8 3l6.5 3L8 9Z" />
      <path d="M4.2 7.4v3.3c1 1 2.4 1.6 3.8 1.6s2.8-.6 3.8-1.6V7.4" />
    </>
  ),
};

function Icon({ name }: { name: IconName }) {
  return (
    <svg className="sicon" width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      {PATHS[name]}
    </svg>
  );
}
