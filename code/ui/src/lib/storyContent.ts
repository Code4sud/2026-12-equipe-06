/**
 * Text of the ClawBot story presentation, kept apart from its navigation (lib/story.ts) and its rendering
 * (components/story/). Every fact comes from the project itself (projet.json, README, scenarios): nothing invented,
 * no role, portrait or biography attributed to anyone. Organisations, schools and team profiles live in
 * storyCredits.ts.
 */

export type StoryVisual = "hook" | "problem" | "ambition" | "hackathon" | "team" | "how" | "outro";

export interface StorySlide {
  id: StoryVisual;
  /** short label above the title */
  kicker: string;
  title: string;
  /** one or two short sentences */
  body?: string;
  /** second paragraph: who entrusted the project to the team */
  origin?: string;
}

export const STORY_SLIDES: readonly StorySlide[] = [
  {
    id: "hook",
    kicker: "Intelligence artificielle × robotique",
    title: "Et si un robot pouvait comprendre ce que vous lui demandez ?",
    body: "ClawBot est un agent d'intelligence artificielle qui pilote le bras robotisé SO-101 à partir de simples instructions en français.",
    origin: "Iqanto nous a confié la mission de répondre à une problématique précise, avec pour objectif de développer une solution qu'elle pourra ensuite récupérer et utiliser pour ses propres besoins.",
  },
  {
    id: "problem",
    kicker: "Le problème",
    title: "Et si piloter un robot devenait aussi simple que lui parler ?",
    body: "Traditionnellement, un robot exécute des séquences programmées à l'avance. Dès que la scène ou la consigne change, il faut souvent reprendre sa programmation. ClawBot propose une autre approche : le langage naturel.",
  },
  {
    id: "ambition",
    kicker: "Notre ambition",
    title: "Une phrase suffit. ClawBot s'occupe du reste.",
    body: "Vous formulez une instruction en français courant. L'agent observe son environnement, comprend l'objectif, planifie les gestes nécessaires et vérifie le résultat.",
  },
  {
    id: "hackathon",
    kicker: "Une aventure née d'un hackathon",
    title: "Trois jours. Une équipe. Un défi : rendre la robotique plus intuitive.",
    body: "Concevoir en trois jours un agent capable de comprendre des instructions, d'observer une scène et de piloter un bras robotisé.",
  },
  {
    id: "team",
    kicker: "L'équipe 06",
    title: "L'équipe derrière ClawBot",
  },
  {
    id: "how",
    kicker: "Comment fonctionne ClawBot ?",
    title: "Il ne se contente pas d'exécuter. Il observe, réfléchit et vérifie.",
  },
  {
    id: "outro",
    kicker: "À vous de jouer",
    title: "ClawBot : de vos mots aux gestes du robot.",
    body: "Donnez votre première instruction et regardez le bras passer à l'action.",
  },
];

/** slide 2: what a pre-programmed sequence looks like, against one sentence (scenario S2 of the challenge) */
export const PROGRAMMED_STEPS = ["Aller au point A", "Descendre", "Fermer la pince", "Aller au point B", "Ouvrir la pince"];
export const PROBLEM_INSTRUCTION = "Dépose le grand cube jaune sur le plateau de droite.";

/** slide 3 */
export const AMBITION_INSTRUCTION = "Range les cubes selon leur couleur.";
export const AMBITION_PHASES = ["Observe", "Comprend", "Planifie", "Agit", "Vérifie"];

/** slide 4: the real context of the hackathon */
export const HACKATHON = {
  name: "Hackathon IA Code4Sud × Oreus",
  team: "Équipe 06",
  place: "L'Épopée, Marseille",
  dates: "16 – 18 décembre 2026",
};

/** slide 6: the agent's loop, without architecture details */
export type HowIcon = "ask" | "understand" | "observe" | "plan" | "act" | "verify";
export const HOW_STEPS: readonly { icon: HowIcon; title: string; text: string }[] = [
  { icon: "ask", title: "Vous demandez", text: "Une instruction en français courant." },
  { icon: "understand", title: "Il comprend", text: "Il interprète votre objectif." },
  { icon: "observe", title: "Il observe", text: "Les caméras lui montrent la scène." },
  { icon: "plan", title: "Il planifie", text: "Il détermine les gestes nécessaires." },
  { icon: "act", title: "Il agit", text: "Il pilote le bras robotisé." },
  { icon: "verify", title: "Il vérifie", text: "Il contrôle le résultat obtenu." },
];
/** a real question asked by the agent when the scene made the instruction ambiguous (captures/clawbot-question.jpg) */
export const AMBIGUITY_QUESTION = "Je ne trouve pas de plateau pour le petit cube vert. Où dois-je le mettre ?";

export const STORY_NEXT = "Suivant";
export const STORY_SKIP = "Passer la présentation";
export const STORY_FINISH = "Découvrir ClawBot";
export const STORY_REPLAY_HINT = "Vous pourrez revoir cette présentation à tout moment depuis les Paramètres.";
