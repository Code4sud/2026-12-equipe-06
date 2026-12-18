/**
 * Content of the interactive tutorial: what each step says and which interface element it points at.
 * The navigation, the spotlight and the persistence live elsewhere (lib/tutorial.ts, Tutorial.tsx): this file
 * only describes the tour, so a step can be reworded, reordered or added without touching the engine.
 *
 * Only features really present in the dashboard are described. Anchors are `data-tour` attributes set by the
 * components (App.tsx, ChatPanel.tsx, InfoTip.tsx, DocModal.tsx, SettingsModal.tsx); a step whose anchors are all
 * absent in the current layout falls back to its next variant, or is skipped.
 *
 * Each step answers, in a few short lines: what it is for (lead), where it is (where + the spotlight), how to use
 * it (how, numbered when it is a sequence of actions), a concrete example, and when it helps (when).
 *
 * The documentation and the settings are real windows: their steps carry a scene, and the tutorial opens the
 * window through its own button when the first of them is entered (see lib/tutorial.ts).
 */
import type { ReactNode } from "react";
import { LAYOUT_PRESETS } from "../../lib/layout";
import { SELECTION_MODES } from "../../lib/selection";
import type { StepDefinition, TourScene } from "../../lib/tutorial";
import type { CameraId } from "../../lib/types";
import type { StatIconName } from "../StatIcons";

export type TourIconName = StatIconName | "chat" | "settings" | "dashboard" | "doc" | "mic" | "replay";

export interface StepContent {
  icon: TourIconName;
  title: string;
  /** where the feature is, in a few words, shown above the title */
  where?: string;
  /** what it is for: one or two sentences */
  lead: ReactNode;
  /** how to use it: short items */
  how?: ReactNode[];
  /** the items of `how` are successive actions: shown numbered */
  numbered?: boolean;
  /** a concrete case */
  example?: ReactNode;
  /** when it is useful */
  when?: ReactNode;
  /** a small illustration of the execution follow-up, shown before the first instruction */
  preview?: "execution";
  /** label of the main button instead of « Suivant » (« Ouvrir la documentation ») */
  action?: string;
  /** a secondary button that skips the window this step opens (« Passer cette visite ») */
  skip?: string;
}

export interface TourContext {
  /** cameras actually shown on the dashboard, in order */
  cameras: CameraId[];
}

/** The two windows the tour walks through: opened for real by their own buttons in the top bar. */
export const DOCS_SCENE: TourScene = { id: "docs", opener: "docs", dialog: "docs-dialog" };
export const SETTINGS_SCENE: TourScene = { id: "settings", opener: "settings", dialog: "settings-dialog" };

export const TOUR_INTRO = {
  title: "Découvrez comment piloter ClawBot",
  text:
    "Votre assistant robotique possède plusieurs outils pour observer, comprendre et agir sur la scène. " +
    "Ce guide vous les montre un par un, directement dans l'interface : à quoi ils servent, comment les utiliser " +
    "et quand ils vous seront utiles. Il ouvrira aussi pour vous la documentation et les paramètres.",
  start: "Commencer le tutoriel",
  skip: "Passer le tutoriel",
};

export const TOUR_OUTRO = {
  title: "Vous êtes prêt à piloter ClawBot !",
  text: "Donnez votre première instruction et laissez ClawBot s'occuper du reste.",
  tips: [
    { label: "Revoir ce guide", text: "Paramètres → Tutoriel de ClawBot → Recommencer le tutoriel." },
    { label: "Approfondir", text: "le bouton ? de l'en-tête ouvre la documentation." },
  ],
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

const layoutLabel = (id: string) => LAYOUT_PRESETS.find((p) => p.id === id)?.label ?? id;
const selection = (id: string) => SELECTION_MODES.find((m) => m.id === id);
/** a settings hint continued after a colon: « Manual Selection : si plusieurs objets… » */
const continued = (text = "") => text.charAt(0).toLowerCase() + text.slice(1);

export function tourSteps({ cameras }: TourContext): StepDefinition<StepContent>[] {
  const manual = selection("manual");
  const bypass = selection("bypass");
  return [
    /* ---------- the dashboard ---------- */
    {
      id: "dashboard",
      variants: [
        {
          targets: ["dashboard"],
          content: {
            icon: "dashboard",
            title: "Votre poste de pilotage",
            where: "Tout l'écran",
            lead: "Tout ce qu'il faut pour donner des consignes au bras robotique et suivre son travail est regroupé ici.",
            how: [
              <>
                <b>La conversation</b> : vous écrivez, ClawBot répond et agit.
              </>,
              <>
                <b>Les caméras</b> et <b>les statistiques</b> à côté, selon la disposition choisie.
              </>,
              <>
                <b>L'en-tête</b> : état de la connexion, paramètres, documentation et thème.
              </>,
            ],
            when: "Les prochaines étapes vous montrent chaque zone. Une zone absente de votre écran est simplement passée.",
          },
        },
      ],
    },
    {
      id: "status",
      variants: [
        {
          targets: ["status"],
          content: {
            icon: "link",
            title: "L'état de la connexion",
            where: "En haut à droite",
            lead: "Ce voyant indique si ClawBot joint la sandbox, l'environnement où se trouvent le bras et ses caméras.",
            how: [
              <>
                <span className="tour__dot tour__dot--ok" /> <b>Connecté</b> : vous pouvez envoyer des consignes.
              </>,
              <>
                <span className="tour__dot tour__dot--bad" /> <b>Hors ligne</b> : le champ de saisie est désactivé.
              </>,
            ],
            when: (
              <>
                Hors ligne ? Vérifiez l'adresse de la sandbox dans <b>Paramètres → Sandbox</b>.
              </>
            ),
          },
        },
      ],
    },

    /* ---------- the conversation ---------- */
    {
      id: "chat",
      variants: [
        {
          targets: ["composer"],
          content: {
            icon: "chat",
            title: "Parlez-lui simplement",
            where: "En bas de la conversation",
            lead: "Décrivez ce que vous voulez en français courant : ClawBot prépare lui-même les gestes du bras.",
            numbered: true,
            how: [
              <>
                Écrivez votre consigne dans le champ <q>Demandez à ClawBot…</q>
              </>,
              <>
                <kbd>Entrée</kbd> l'envoie, <kbd>Maj</kbd> + <kbd>Entrée</kbd> passe à la ligne.
              </>,
              <>
                <kbd>↑</kbd> <kbd>↓</kbd> rappellent vos consignes précédentes pour les renvoyer ou les corriger.
              </>,
            ],
            example: <q>Dépose le grand cube jaune sur le plateau de droite.</q>,
            when: "Pendant qu'il travaille, vous pouvez déjà écrire la suite : la nouvelle consigne attendra son tour.",
          },
        },
      ],
    },
    {
      id: "examples",
      variants: [
        {
          targets: ["suggestions"],
          content: {
            icon: "layers",
            title: "Partez d'un exemple",
            where: "En tête de la conversation",
            lead: "Ces boutons proposent des consignes prêtes à l'emploi, adaptées aux scénarios et à votre affichage.",
            numbered: true,
            how: [
              "Touchez un exemple : il remplit le champ, sans rien envoyer.",
              "Adaptez le texte si besoin, puis envoyez-le avec Entrée.",
            ],
            example: (
              <>
                <q>Charge le scénario …</q> remet la scène dans son état de départ.
              </>
            ),
            when: "Pour une première prise en main, ou pour repartir d'une scène propre avant un essai.",
          },
        },
      ],
    },
    {
      id: "dictation",
      variants: [
        {
          targets: ["dictation"],
          content: {
            icon: "mic",
            title: "Dictez plutôt qu'écrire",
            where: "Dans le champ de saisie",
            lead: "Le micro transforme votre voix en texte dans le champ de saisie.",
            numbered: true,
            how: [
              "Touchez le micro et autorisez son accès si le navigateur le demande.",
              <>
                Parlez, puis touchez-le à nouveau pour arrêter (<kbd>Échap</kbd> annule).
              </>,
              "Relisez le texte transcrit : rien n'est envoyé sans votre validation.",
            ],
            when: "Quand vos mains sont occupées, ou pour une consigne longue.",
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
            where: "Sous chacune de vos consignes",
            lead: "ClawBot montre ce qu'il voit, ce qu'il décide et ce qu'il vérifie, en direct.",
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
              <>
                Le bouton <b>■</b> à côté d'Envoyer arrête la commande en cours.
              </>,
            ],
            example: "Si plusieurs cubes correspondent à votre demande, il vous propose des cartes pour choisir le bon.",
            when: "Pour comprendre une décision, vérifier le résultat ou interrompre un geste.",
          },
        },
        {
          // before the first instruction: the thread where the answers will appear, with a small illustration
          targets: ["thread"],
          content: {
            icon: "plan",
            title: "Suivez son raisonnement",
            where: "Dans la conversation",
            lead: "Sous chaque consigne, ClawBot affichera ici ce qu'il voit, ce qu'il décide et ce qu'il vérifie.",
            how: [
              <>
                <b>Plan d'action</b> : les étapes annoncées, cochées au fil de l'exécution.
              </>,
              <>
                <b>Raisonnement</b> et <b>journal détaillé</b> : ce qu'il observe, ses commandes et ses contrôles.
              </>,
              <>
                Pendant une exécution, un bouton <b>■</b> à côté d'Envoyer l'arrête.
              </>,
            ],
            when: "Pour comprendre une décision et vérifier le résultat.",
            preview: "execution",
          },
        },
      ],
    },

    /* ---------- cameras and statistics ---------- */
    {
      id: "cameras",
      variants: [
        {
          targets: ["cameras"],
          content: {
            icon: "eye",
            title: "Ses yeux sur la scène",
            where: "À côté de la conversation",
            lead: "Les caméras permettent à ClawBot de repérer les objets et de suivre chaque geste du bras.",
            how: [...cameras.map((id) => CAMERA_TEXT[id]), "Touchez une vue pour l'afficher en grand."],
            example: (
              <>
                <q>Affiche la caméra pince</q> ou <q>Masque la caméra pince</q>, directement dans la conversation.
              </>
            ),
            when: "Pour suivre une manipulation en direct ou contrôler la scène vous-même.",
          },
        },
        {
          targets: ["settings"],
          content: {
            icon: "eye",
            title: "Les caméras",
            where: "Masquées pour l'instant",
            lead: "Aucune caméra n'est affichée : votre disposition les masque, ou la sandbox ne les transmet pas encore.",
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
            where: "À côté des caméras",
            lead: "Une vue synthétique de la scène et de l'avancement de vos opérations, mise à jour à chaque observation.",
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
            example: "Après « Range les cubes selon leur couleur », la jauge de rangement montre ce qu'il reste à faire.",
            when: "Pour suivre l'avancement d'un rangement ou vérifier ce que ClawBot a détecté.",
          },
        },
        {
          targets: ["statistics-toggle"],
          content: {
            icon: "layers",
            title: "Les statistiques",
            where: "Repliées, à côté des caméras",
            lead: "Les statistiques sont repliées : cet onglet les ouvre à côté des caméras, et les replie.",
            how: ["Rangement, objets détectés, état du robot et consommation de l'agent."],
            when: "Pour suivre l'avancement d'un rangement ou vérifier ce que ClawBot a détecté.",
          },
        },
        {
          targets: ["settings"],
          content: {
            icon: "layers",
            title: "Les statistiques",
            where: "Masquées pour l'instant",
            lead: "Les statistiques apparaissent dès que ClawBot a des données sur la scène, si votre disposition les inclut.",
            how: [
              <>
                Paramètres → <b>Disposition</b> : <q>{layoutLabel("full")}</q>.
              </>,
              <>
                Ou demandez à ClawBot : <q>Affiche les statistiques</q>.
              </>,
            ],
          },
        },
      ],
    },

    /* ---------- the documentation, opened for real ---------- */
    {
      id: "docs-open",
      opens: DOCS_SCENE,
      variants: [
        {
          targets: ["docs"],
          content: {
            icon: "doc",
            title: "La documentation",
            where: "En haut à droite, le bouton ?",
            lead: "Le bouton ? ouvre la documentation de ClawBot : comment il passe de votre consigne aux gestes du bras.",
            how: ["Touchez ? vous-même, ou le bouton ci-dessous : nous en faisons le tour ensemble."],
            action: "Ouvrir la documentation",
            skip: "Passer cette visite",
          },
        },
      ],
    },
    {
      id: "docs-tabs",
      scene: DOCS_SCENE,
      variants: [
        {
          targets: ["docs-tabs"],
          content: {
            icon: "doc",
            title: "Six rubriques",
            where: "En haut de la documentation",
            lead: "Chaque onglet traite d'un aspect de ClawBot. Touchez-en un pour l'ouvrir (← → au clavier).",
            how: [
              <>
                <b>Architecture</b> : la vue d'ensemble, en un schéma.
              </>,
              <>
                <b>Front</b> et <b>Back</b> : l'interface et le serveur qui pilote les missions.
              </>,
              <>
                <b>Agent IA</b> : comprendre, percevoir, planifier, agir, vérifier.
              </>,
              <>
                <b>Robot et API</b> : les contrôles pendant chaque geste.
              </>,
              <>
                <b>Lancer</b> : installer ClawBot et des consignes à essayer.
              </>,
            ],
          },
        },
      ],
    },
    {
      id: "docs-body",
      scene: DOCS_SCENE,
      variants: [
        {
          targets: ["docs-body"],
          content: {
            icon: "doc",
            title: "Lire une rubrique",
            where: "Au centre de la documentation",
            lead: "Le contenu de l'onglet choisi s'affiche ici, avec des schémas et des exemples.",
            how: [
              "Faites défiler pour lire la suite.",
              <>
                Sur <b>Architecture</b>, touchez un bloc du schéma pour ouvrir sa rubrique.
              </>,
            ],
            example: (
              <>
                <b>Agent IA</b> montre pourquoi ClawBot pose une question plutôt que de deviner.
              </>
            ),
          },
        },
      ],
    },
    {
      id: "docs-close",
      scene: DOCS_SCENE,
      variants: [
        {
          targets: ["docs-close"],
          content: {
            icon: "doc",
            title: "Revenir au tutoriel",
            where: "En haut à droite de la documentation",
            lead: "Ce bouton referme la documentation, comme Échap ou un clic à côté. Le tutoriel reprend là où vous en étiez.",
            when: "Consultez-la quand vous découvrez ClawBot, quand une réponse vous surprend, ou pour l'installer (Lancer).",
            action: "Fermer et continuer",
          },
        },
      ],
    },

    /* ---------- the settings, opened for real ---------- */
    {
      id: "settings-open",
      opens: SETTINGS_SCENE,
      variants: [
        {
          targets: ["settings"],
          content: {
            icon: "settings",
            title: "Les paramètres",
            where: "En haut à droite",
            lead: "Ce bouton ouvre les paramètres : connexion à la sandbox, disposition de l'écran, choix des objets.",
            how: ["Touchez-le vous-même, ou le bouton ci-dessous : nous les parcourons ensemble."],
            action: "Ouvrir les paramètres",
            skip: "Passer cette visite",
          },
        },
      ],
    },
    {
      id: "settings-sandbox",
      scene: SETTINGS_SCENE,
      variants: [
        {
          targets: ["settings-sandbox"],
          content: {
            icon: "link",
            title: "L'adresse de la sandbox",
            where: "Paramètres → Sandbox",
            lead: "L'adresse où ClawBot rejoint le bras et ses caméras. Votre navigateur la retient.",
            numbered: true,
            how: [
              "Saisissez une adresse complète, en http:// ou https://.",
              <>
                Touchez <b>Enregistrer</b>, qui n'apparaît que si l'adresse a changé.
              </>,
              <>
                La pastille passe à <b>Vérification…</b>, puis <b>Connectée</b> ou <b>Hors ligne</b>.
              </>,
            ],
            when: "Quand l'en-tête affiche Hors ligne, ou pour passer sur une autre sandbox.",
          },
        },
      ],
    },
    {
      id: "settings-layout",
      scene: SETTINGS_SCENE,
      variants: [
        {
          targets: ["settings-layout"],
          content: {
            icon: "dashboard",
            title: "Trois dispositions",
            where: "Paramètres → Disposition",
            lead: "Choisissez ce que l'écran affiche à côté de la conversation.",
            how: [
              <>
                <b>{layoutLabel("chat")}</b> : la conversation seule, sur tout l'écran.
              </>,
              <>
                <b>{layoutLabel("cameras")}</b> : les vues de la scène à côté.
              </>,
              <>
                <b>{layoutLabel("full")}</b> : en plus, l'avancement et l'état du robot.
              </>,
            ],
            when: "Une zone sans données (aucune image reçue, aucune statistique) reste masquée, même si la disposition la prévoit.",
          },
        },
      ],
    },
    {
      id: "settings-layout-apply",
      scene: SETTINGS_SCENE,
      variants: [
        {
          targets: ["settings-layout"],
          content: {
            icon: "dashboard",
            title: "Appliquer, puis revenir en arrière",
            where: "Paramètres → Disposition",
            lead: "Pas de bouton à valider : une disposition s'applique dès que vous la touchez.",
            numbered: true,
            how: [
              <>
                Touchez une carte : l'écran change aussitôt et la carte devient celle <b>Par défaut</b>.
              </>,
              "Pour revenir, touchez la carte précédente : votre conversation est conservée.",
              <>
                Une disposition demandée dans la conversation (<q>Affiche uniquement le chatbot</q>) ne dure que la
                session.
              </>,
            ],
            example: (
              <>
                Pour une démonstration, passez sur <q>{layoutLabel("full")}</q>, puis revenez à <q>{layoutLabel("chat")}</q>.
              </>
            ),
          },
        },
      ],
    },
    {
      id: "settings-selection",
      scene: SETTINGS_SCENE,
      variants: [
        {
          targets: ["settings-selection"],
          content: {
            icon: "cube",
            title: "Le choix des objets",
            where: "Paramètres → Sélection des objets",
            lead: "Que faire quand plusieurs objets correspondent à votre consigne ?",
            how: [
              <>
                <b>{manual?.label}</b> : {continued(manual?.help)}
              </>,
              <>
                <b>{bypass?.label}</b> : {continued(bypass?.help)}
              </>,
              "Le mode choisi vaut pour les consignes suivantes, jusqu'au rechargement de la page.",
            ],
            example: (
              <>
                <q>Prends le cube rouge</q> avec deux cubes rouges : en {manual?.label}, des cartes vous laissent
                choisir.
              </>
            ),
            when: `${manual?.label} pour garder la main, ${bypass?.label} pour enchaîner sans interruption.`,
          },
        },
      ],
    },
    {
      id: "settings-agent",
      scene: SETTINGS_SCENE,
      variants: [
        {
          targets: ["settings-agent"],
          content: {
            icon: "mode",
            title: "L'agent IA",
            where: "Paramètres → Agent IA",
            lead: "Indique comment vos consignes sont comprises : par l'agent Oreus, ou par mots-clés si aucun agent n'est configuré.",
            how: [
              "Cette section se consulte seulement : rien ne s'y modifie.",
              <>
                Les clés et le fournisseur restent sur le serveur, dans son fichier <code>.env</code>.
              </>,
            ],
            when: "Pour comprendre pourquoi une consigne formulée librement n'est pas reconnue.",
          },
        },
      ],
    },
    {
      // present once the story presentation is in the dashboard: its replay entry sits in the settings
      id: "settings-story",
      scene: SETTINGS_SCENE,
      variants: [
        {
          targets: ["settings-story"],
          content: {
            icon: "replay",
            title: "Revoir la présentation",
            where: "Paramètres → Présentation de ClawBot",
            lead: "La présentation raconte l'histoire de ClawBot : son origine et son ambition.",
            how: [
              <>
                <b>Revoir la présentation</b> la relance depuis sa première diapositive.
              </>,
            ],
            when: "Pour présenter le projet à quelqu'un, avant de lui montrer ce tutoriel.",
          },
        },
      ],
    },
    {
      id: "settings-tutorial",
      scene: SETTINGS_SCENE,
      variants: [
        {
          targets: ["settings-tutorial"],
          content: {
            icon: "replay",
            title: "Revoir ce tutoriel",
            where: "Paramètres → Tutoriel de ClawBot",
            lead: "Recommencer le tutoriel le relance depuis le début, sans toucher à vos réglages.",
            when: "Pour retrouver un outil, ou pour montrer ClawBot à quelqu'un.",
          },
        },
      ],
    },
    {
      id: "settings-close",
      scene: SETTINGS_SCENE,
      variants: [
        {
          targets: ["settings-close"],
          content: {
            icon: "settings",
            title: "Enregistrer et fermer",
            where: "En haut à droite des paramètres",
            lead: "Vos choix sont déjà pris en compte : il n'y a rien d'autre à valider.",
            how: [
              <>
                Disposition et sélection : appliquées dès que vous les touchez.
              </>,
              <>
                Adresse de la sandbox : appliquée avec <b>Enregistrer</b>.
              </>,
              <>
                Ce bouton, <kbd>Échap</kbd> ou un clic à côté referment la fenêtre.
              </>,
            ],
            action: "Fermer les paramètres",
          },
        },
      ],
    },
  ];
}
