/**
 * Content of the interactive tutorial: what each step says and which interface element it points at.
 * The navigation, the spotlight and the persistence live elsewhere (lib/tutorial.ts, Tutorial.tsx): this file
 * only describes the tour, so a step can be reworded, reordered or added without touching the engine.
 *
 * Only features really present in the dashboard are described. Anchors are `data-tour` attributes set by the
 * components (App.tsx); a step whose anchors are all absent in the current layout falls back to its next variant,
 * or is skipped.
 */
import type { ReactNode } from "react";
import type { StepDefinition } from "../../lib/tutorial";
import type { CameraId } from "../../lib/types";
import type { StatIconName } from "../StatIcons";

export interface StepContent {
  icon: StatIconName | "chat" | "settings" | "dashboard";
  title: string;
  lead: ReactNode;
  /** how to use it: short items */
  how?: ReactNode[];
  /** when it is useful */
  when?: ReactNode;
  /** a small illustration of the execution follow-up, shown before the first instruction */
  preview?: "execution";
}

export interface TourContext {
  /** cameras actually shown on the dashboard, in order */
  cameras: CameraId[];
}

export const TOUR_INTRO = {
  title: "Découvrez comment piloter ClawBot",
  text:
    "Votre assistant robotique possède plusieurs fonctionnalités pour observer, comprendre et agir sur la scène. " +
    "Ce guide vous accompagne pour découvrir comment utiliser ClawBot et tirer le meilleur de ses outils.",
  start: "Commencer le tutoriel",
  skip: "Passer le tutoriel",
};

export const TOUR_OUTRO = {
  title: "Vous êtes prêt à piloter ClawBot !",
  text: "Donnez votre première instruction et laissez ClawBot s'occuper du reste.",
  finish: "Terminer",
};

const CAMERA_TEXT: Record<CameraId, ReactNode> = {
  top: (
    <>
      <b>Dessus</b> : toute la scène, cubes et plateaux.
    </>
  ),
  gripper: (
    <>
      <b>Pince</b> : ce que la pince tient ou s'apprête à saisir.
    </>
  ),
  depth: (
    <>
      <b>Profondeur</b> : la distance des objets, en couleurs.
    </>
  ),
};

export function tourSteps({ cameras }: TourContext): StepDefinition<StepContent>[] {
  return [
    {
      id: "dashboard",
      variants: [
        {
          targets: ["dashboard"],
          content: {
            icon: "dashboard",
            title: "Votre poste de pilotage",
            lead: "Tout ce dont vous avez besoin pour piloter et suivre ClawBot est regroupé ici.",
            how: [
              "La conversation avec ClawBot, au centre de tout.",
              "Selon votre disposition, ses caméras et ses statistiques à côté.",
              "En haut à droite, l'état de la sandbox : Connecté ou Hors ligne.",
            ],
          },
        },
      ],
    },
    {
      id: "chat",
      variants: [
        {
          targets: ["composer"],
          content: {
            icon: "chat",
            title: "Parlez-lui simplement",
            lead: (
              <>
                Décrivez ce que vous voulez en français courant. ClawBot comprend votre demande et prépare les actions
                nécessaires, sans programmer chaque mouvement du bras.
              </>
            ),
            how: [
              <>
                Une manipulation : <q>Dépose le grand cube jaune sur le plateau de droite.</q>
              </>,
              <>
                Un rangement : <q>Range les cubes selon leur couleur.</q>
              </>,
              <>
                Une vérification : <q>Range la zone de travail et vérifie le résultat.</q>
              </>,
              <>
                <kbd>Entrée</kbd> envoie, <kbd>↑</kbd> <kbd>↓</kbd> rappellent vos consignes précédentes.
              </>,
            ],
            when: "Si ClawBot vous pose une question, répondez dans la conversation ou touchez une de ses propositions.",
          },
        },
      ],
    },
    {
      id: "execution",
      variants: [
        {
          // the latest answer of ClawBot, once there is one
          targets: ["execution"],
          content: {
            icon: "plan",
            title: "Suivez son raisonnement",
            lead: "Suivez ce que ClawBot voit, décide et vérifie : chaque étape montre comment votre demande est traitée.",
            how: [
              <>
                <b>Plan d'action</b> : les étapes annoncées, cochées au fil de l'exécution.
              </>,
              <>
                <b>Raisonnement</b> : ce qu'il observe et pourquoi il agit ainsi.
              </>,
              <>
                <b>Journal détaillé</b> : perception, commandes et contrôles, un clic plus loin.
              </>,
            ],
            when: "Pour comprendre une décision et vérifier le résultat. Pendant une exécution, le bouton d'arrêt stoppe la commande.",
          },
        },
        {
          // before the first instruction: the thread where the answers will appear, with a small illustration
          targets: ["thread"],
          content: {
            icon: "plan",
            title: "Suivez son raisonnement",
            lead: "Sous chaque consigne, ClawBot affiche ici ce qu'il voit, ce qu'il décide et ce qu'il vérifie.",
            how: [
              <>
                <b>Plan d'action</b> : les étapes annoncées, cochées au fil de l'exécution.
              </>,
              <>
                <b>Raisonnement</b> et <b>journal détaillé</b> : ce qu'il observe, ses commandes et ses contrôles.
              </>,
            ],
            when: "Pour comprendre une décision et vérifier le résultat.",
            preview: "execution",
          },
        },
      ],
    },
    {
      id: "cameras",
      variants: [
        {
          targets: ["cameras"],
          content: {
            icon: "eye",
            title: "Ses yeux sur la scène",
            lead: "Les caméras permettent à ClawBot de comprendre son environnement et de suivre les manipulations du bras.",
            how: [...cameras.map((id) => CAMERA_TEXT[id]), "Touchez une vue pour l'agrandir."],
            when: "Pour suivre une manipulation en direct ou contrôler la scène vous-même.",
          },
        },
        {
          targets: ["settings"],
          content: {
            icon: "eye",
            title: "Les caméras",
            lead: "Aucune caméra n'est affichée pour l'instant : votre disposition les masque, ou la sandbox ne les transmet pas encore.",
            how: [
              <>
                Paramètres → <b>Disposition</b> : choisissez une disposition avec caméras.
              </>,
              <>
                Ou demandez à ClawBot : <q>Affiche les caméras</q>.
              </>,
            ],
          },
        },
      ],
    },
    {
      id: "statistics",
      variants: [
        {
          targets: ["statistics"],
          content: {
            icon: "layers",
            title: "La scène en un coup d'œil",
            lead: "Retrouvez ici une vue synthétique de la scène et de l'état de vos opérations.",
            how: [
              <>
                <b>État du rangement</b> : la part des objets bien placés.
              </>,
              <>
                <b>Contenu de la scène</b> : les objets détectés, par couleur, forme et taille.
              </>,
              <>
                <span className="tour__dot tour__dot--ok" /> rangé, <span className="tour__dot tour__dot--bad" /> mal
                rangé, <span className="tour__dot tour__dot--warn" /> à ranger.
              </>,
              <>
                <b>Robot</b> et <b>Agent</b> : position du bras, tokens, coût et énergie estimés.
              </>,
            ],
            when: "Pour suivre l'avancement d'un rangement ou vérifier ce que ClawBot a détecté.",
          },
        },
        {
          targets: ["statistics-toggle"],
          content: {
            icon: "layers",
            title: "Les statistiques",
            lead: "Les statistiques sont repliées : cet onglet les ouvre à côté des caméras.",
            how: ["Rangement, objets détectés, état du robot et consommation de l'agent."],
            when: "Pour suivre l'avancement d'un rangement ou vérifier ce que ClawBot a détecté.",
          },
        },
        {
          targets: ["settings"],
          content: {
            icon: "layers",
            title: "Les statistiques",
            lead: "Les statistiques apparaissent dès que ClawBot a des données sur la scène, si votre disposition les inclut.",
            how: [
              <>
                Paramètres → <b>Disposition</b> : <q>Chatbot + caméras + statistiques</q>.
              </>,
              <>
                Ou demandez à ClawBot : <q>Affiche les statistiques</q>.
              </>,
            ],
          },
        },
      ],
    },
    {
      id: "settings",
      variants: [
        {
          targets: ["settings"],
          content: {
            icon: "settings",
            title: "Votre espace, vos réglages",
            lead: "Personnalisez votre espace et retrouvez vos guides quand vous en avez besoin.",
            how: [
              <>
                <b>Disposition</b> du dashboard, adresse de la <b>sandbox</b> et <b>sélection des objets</b>.
              </>,
              "Les informations sur l'agent IA utilisé.",
              <>
                Vos guides, dont ce tutoriel : <b>Recommencer le tutoriel</b>.
              </>,
            ],
            when: "Le bouton ? ouvre la documentation, celui d'à côté change de thème.",
          },
        },
      ],
    },
  ];
}
