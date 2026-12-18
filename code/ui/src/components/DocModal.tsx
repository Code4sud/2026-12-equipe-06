import { useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { Logo } from "../charte/Logo";
import { Diagram } from "./Diagram";
import "../styles/doc.css";

type TabId = "archi" | "front" | "serveur" | "agent" | "robot" | "lancer";

const TABS: { id: TabId; label: string }[] = [
  { id: "archi", label: "Architecture" },
  { id: "front", label: "Front" },
  { id: "serveur", label: "Back" },
  { id: "agent", label: "Agent IA" },
  { id: "robot", label: "Robot et API" },
  { id: "lancer", label: "Lancer" },
];

/** Documentation du projet, dans une grande modale en verre. */
export function DocModal({ dialogRef }: { dialogRef: RefObject<HTMLDialogElement | null> }) {
  const [tab, setTab] = useState<TabId>("archi");
  const tabsRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const [lens, setLens] = useState({ left: 0, width: 0 });

  // la pastille de verre suit l'onglet actif (remesurée à l'ouverture et au redimensionnement)
  useLayoutEffect(() => {
    const list = tabsRef.current;
    if (!list) return;
    const measure = () => {
      const active = list.querySelector<HTMLElement>('[aria-selected="true"]');
      if (active) setLens({ left: active.offsetLeft, width: active.offsetWidth });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(list);
    return () => observer.disconnect();
  }, [tab]);

  function select(id: TabId) {
    setTab(id);
    bodyRef.current?.scrollTo({ top: 0 });
    const list = tabsRef.current;
    const button = document.getElementById(`doc-tab-${id}`);
    if (list && button) {
      list.scrollTo({ left: button.offsetLeft - (list.clientWidth - button.offsetWidth) / 2, behavior: "smooth" });
    }
  }

  function onTabKey(e: KeyboardEvent) {
    const index = TABS.findIndex((t) => t.id === tab);
    const target =
      e.key === "ArrowRight" ? (index + 1) % TABS.length
      : e.key === "ArrowLeft" ? (index + TABS.length - 1) % TABS.length
      : e.key === "Home" ? 0
      : e.key === "End" ? TABS.length - 1
      : -1;
    if (target < 0) return;
    e.preventDefault();
    select(TABS[target].id);
    document.getElementById(`doc-tab-${TABS[target].id}`)?.focus();
  }

  return (
    <dialog
      ref={dialogRef}
      className="doc"
      data-tour="docs-dialog"
      aria-labelledby="doc-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) e.currentTarget.close();
      }}
    >
      <span className="doc__glow doc__glow--a" aria-hidden="true" />
      <span className="doc__glow doc__glow--b" aria-hidden="true" />

      <div className="doc__panel">
        <header className="doc__head">
          <Logo size={26} />
          <h2 className="doc__title" id="doc-title">Comprendre ClawBot</h2>
          <button
            type="button"
            className="iconbtn doc__close"
            data-tour="docs-close"
            onClick={() => dialogRef.current?.close()}
            aria-label="Fermer la documentation"
            title="Fermer"
          >
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
            </svg>
          </button>
        </header>

        <div className="doc__tabs" data-tour="docs-tabs" role="tablist" aria-label="Rubriques" ref={tabsRef} onKeyDown={onTabKey}>
          <span className="doc__lens" style={{ width: lens.width, transform: `translateX(${lens.left}px)` }} aria-hidden="true" />
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              id={`doc-tab-${t.id}`}
              aria-selected={t.id === tab}
              aria-controls="doc-body"
              tabIndex={t.id === tab ? 0 : -1}
              className="doc__tab"
              onClick={() => select(t.id)}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="doc__body" data-tour="docs-body" id="doc-body" role="tabpanel" aria-labelledby={`doc-tab-${tab}`} tabIndex={0} ref={bodyRef}>
          <div className="doc__page" key={tab}>
            {tab === "archi" && <Archi go={select} />}
            {tab === "front" && <Front />}
            {tab === "serveur" && <Serveur />}
            {tab === "agent" && <Agent />}
            {tab === "robot" && <Robot />}
            {tab === "lancer" && <Lancer />}
          </div>
        </div>
      </div>
    </dialog>
  );
}

/* ---------- briques de mise en page ---------- */

function Table({ head, rows, code }: { head: string[]; rows: string[][]; /** colonne affichée en code */ code?: number }) {
  return (
    <div className="doc__tablewrap">
      <table className="doc__table">
        <thead>
          <tr>{head.map((h) => <th key={h} scope="col">{h}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i}>{row.map((cell, j) => <td key={j}>{j === code ? <code>{cell}</code> : cell}</td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* ---------- onglets ---------- */

function Archi({ go }: { go: (id: TabId) => void }) {
  return (
    <>
      <p className="doc__lead">
        ClawBot transforme une consigne en français en gestes d'un bras robotique. Il observe la
        scène, planifie, agit, vérifie le résultat et explique chacune de ses décisions.
      </p>

      <Diagram
        label="Architecture : le navigateur parle au serveur, le serveur lance l'agent, l'agent pilote le robot"
        width={920}
        height={480}
        nodes={[
          { x: 20, y: 20, w: 200, h: 92, title: "Front", lines: ["React + TypeScript", "dans le navigateur"], onClick: () => go("front") },
          { x: 360, y: 20, w: 200, h: 92, title: "Back", lines: ["clawbot/server.py", "FastAPI, port 8100"], onClick: () => go("serveur") },
          { x: 700, y: 20, w: 200, h: 92, title: "Robot", lines: ["sandbox iQANTO", "bras et caméras"], onClick: () => go("robot") },
          { x: 20, y: 206, w: 880, h: 136, title: "Agent IA", tone: "zone", onClick: () => go("agent") },
          { x: 40, y: 248, w: 152, h: 76, title: "Comprendre", lines: ["consigne → objectif"], tone: "accent" },
          { x: 212, y: 248, w: 152, h: 76, title: "Percevoir", lines: ["images → objets"], tone: "accent" },
          { x: 384, y: 248, w: 152, h: 76, title: "Planifier", lines: ["quel cube, où"], tone: "accent" },
          { x: 556, y: 248, w: 152, h: 76, title: "Agir", lines: ["gestes du bras"], tone: "accent" },
          { x: 728, y: 248, w: 152, h: 76, title: "Vérifier", lines: ["attendu = observé ?"], tone: "accent" },
          { x: 20, y: 404, w: 192, h: 60, title: "Oreus", lines: ["modèle de langage"] },
        ]}
        edges={[
          { d: "M224 56H354", label: { x: 289, y: 46, text: "consigne" } },
          { d: "M356 80H226", label: { x: 291, y: 98, text: "journal en direct" } },
          { d: "M694 66H566", label: { x: 630, y: 56, text: "caméras, état" } },
          { d: "M460 116V200", both: true, label: { x: 472, y: 163, text: "une mission à la fois", anchor: "start" } },
          { d: "M800 202V118", both: true, label: { x: 790, y: 163, text: "API REST", anchor: "end" } },
          { d: "M194 286H208" },
          { d: "M366 286H380" },
          { d: "M538 286H552" },
          { d: "M710 286H724" },
          { d: "M116 330V398", both: true, label: { x: 128, y: 378, text: "lecture de la consigne", anchor: "start" } },
        ]}
      />
      <p className="doc__note">Cliquez sur Front, Back, Robot ou Agent IA pour ouvrir son onglet.</p>

      <h3>Les trois choix qui structurent le projet</h3>
      <div className="doc__cards">
        <section>
          <h4>L'IA lit, le code décide</h4>
          <p>Le modèle de langage traduit la consigne en objectif. Le choix du cube et les gestes restent calculés par des règles.</p>
        </section>
        <section>
          <h4>Aucune position en dur</h4>
          <p>Cubes et plateaux sont repérés par les caméras à chaque mission. La scène peut changer sans toucher au code.</p>
        </section>
        <section>
          <h4>Demander plutôt que deviner</h4>
          <p>Si la consigne est ambiguë ou impossible sur la scène vue, l'agent pose une question avant de bouger.</p>
        </section>
      </div>
    </>
  );
}

function Front() {
  return (
    <>
      <p className="doc__lead">
        Le front est une page unique en React et TypeScript, compilée par Vite. Il envoie les
        consignes et affiche le travail de l'agent, mais ne pilote jamais le bras lui-même.
      </p>

      <Diagram
        label="Composants du front : App détient l'état et le passe aux panneaux"
        width={920}
        height={300}
        nodes={[
          { x: 345, y: 20, w: 230, h: 84, title: "App.tsx", lines: ["messages, caméras visibles,", "connexion, thème"], tone: "accent" },
          { x: 20, y: 190, w: 200, h: 84, title: "ChatPanel", lines: ["conversation,", "exemples, dictée"] },
          { x: 247, y: 190, w: 200, h: 84, title: "CameraFeed", lines: ["dessus, pince,", "profondeur"] },
          { x: 474, y: 190, w: 200, h: 84, title: "StatsPanel", lines: ["position du bras,", "calcul estimé"] },
          { x: 700, y: 190, w: 200, h: 84, title: "CameraModal", lines: ["une caméra", "en grand"] },
        ]}
        edges={[
          { d: "M345 62H138Q120 62 120 80V184" },
          { d: "M410 108V129Q410 147 392 147H365Q347 147 347 165V184" },
          { d: "M510 108V129Q510 147 528 147H556Q574 147 574 165V184" },
          { d: "M575 62H782Q800 62 800 80V184" },
        ]}
      />

      <h3>Ce qui se passe quand on envoie une consigne</h3>
      <ol className="doc__steps">
        <li><code>ChatPanel</code> transmet le texte à <code>App</code>, qui l'envoie avec <code>POST /run</code>.</li>
        <li>Un message de l'agent apparaît aussitôt, encore vide.</li>
        <li>Le serveur envoie une ligne par étape. Le message grandit en direct, raisonnement compris.</li>
        <li>La dernière ligne donne le résultat : réussite, échec expliqué ou question.</li>
      </ol>

      <h3>Ce qui se pilote depuis la conversation</h3>
      <div className="doc__cards">
        <section>
          <h4>Les scénarios</h4>
          <p>« Charge le scénario S3 » remet la scène à son état de départ, puis décrit ce que voit l'agent.</p>
        </section>
        <section>
          <h4>Les caméras</h4>
          <p>« Affiche la caméra pince » ajoute la vue. Une caméra masquée n'est plus demandée au serveur.</p>
        </section>
        <section>
          <h4>La voix</h4>
          <p>Le micro écrit la consigne dans le champ. Elle n'est jamais envoyée sans relecture.</p>
        </section>
      </div>

      <h3>Où trouver quoi</h3>
      <Table
        code={0}
        head={["Fichier", "Rôle"]}
        rows={[
          ["src/App.tsx", "État global, envoi des consignes et lecture du flux"],
          ["src/components/", "Conversation, caméras, statistiques et cette documentation"],
          ["src/lib/types.ts", "Types partagés et libellés du journal"],
          ["src/lib/useDictation.ts", "Enregistrement du micro"],
          ["src/styles/tokens.css", "Couleurs, espacements, thèmes clair et sombre"],
        ]}
      />
    </>
  );
}

function Serveur() {
  return (
    <>
      <p className="doc__lead">
        Le back est un serveur FastAPI, dans <code>clawbot/server.py</code>. Il sert la page, relaie
        les caméras et fait passer les missions du bras une par une.
      </p>

      <Diagram
        label="Routes du serveur : page, missions, relais des caméras et dictée"
        width={920}
        height={330}
        nodes={[
          { x: 20, y: 123, w: 140, h: 84, title: "Navigateur", lines: ["interface"] },
          { x: 236, y: 20, w: 200, h: 60, title: "GET /", lines: ["la page compilée"] },
          { x: 236, y: 96, w: 200, h: 60, title: "POST /run", lines: ["consigne ou commande"], tone: "accent" },
          { x: 236, y: 172, w: 200, h: 60, title: "GET /camera, /robot-state", lines: ["images et état du bras"] },
          { x: 236, y: 248, w: 200, h: 60, title: "POST /transcribe", lines: ["enregistrement du micro"] },
          { x: 496, y: 20, w: 180, h: 60, title: "ui/dist", lines: ["généré par Vite"] },
          { x: 496, y: 96, w: 180, h: 60, title: "File de missions", lines: ["une seule à la fois"], tone: "accent" },
          { x: 496, y: 172, w: 180, h: 60, title: "Relais partagé", lines: ["copie gardée 1 s"] },
          { x: 736, y: 96, w: 164, h: 60, title: "Agent IA", lines: ["run_mission()"], tone: "accent" },
          { x: 736, y: 172, w: 164, h: 60, title: "Robot", lines: ["sandbox iQANTO"] },
          { x: 736, y: 248, w: 164, h: 60, title: "Oreus", lines: ["Qwen3-ASR"] },
        ]}
        edges={[
          { d: "M164 165H180Q198 165 198 147V68Q198 50 216 50H230" },
          { d: "M164 165H180Q198 165 198 147V144Q198 126 216 126H230" },
          { d: "M164 165H180Q198 165 198 183V184Q198 202 216 202H230" },
          { d: "M164 165H180Q198 165 198 183V260Q198 278 216 278H230" },
          { d: "M440 50H490" },
          { d: "M440 126H490" },
          { d: "M440 202H490" },
          { d: "M680 126H730" },
          { d: "M680 202H730" },
          { d: "M818 160V167" },
          { d: "M440 278H730" },
        ]}
      />

      <h3>Trois mécanismes à connaître</h3>
      <div className="doc__cards">
        <section>
          <h4>La file de missions</h4>
          <p>Il n'y a qu'un bras. Une consigne reçue pendant une mission attend son tour, dans l'ordre d'arrivée.</p>
        </section>
        <section>
          <h4>Le relais partagé</h4>
          <p>Chaque image est lue au plus une fois par seconde, puis servie à tous les navigateurs connectés.</p>
        </section>
        <section>
          <h4>La réponse immédiate</h4>
          <p>Afficher une caméra ou retenir une règle ne touche pas au bras, donc n'attend pas la file.</p>
        </section>
      </div>

      <h3>Pourquoi relayer les images</h3>
      <p>
        La sandbox n'est joignable que par le réseau privé Tailscale et n'autorise pas les appels
        directs d'une page web. Le serveur lit donc les données à sa place. Il rend aussi la carte de
        profondeur lisible : l'image brute, en 16 bits, paraît noire dans un navigateur.
      </p>

      <h3>Ce que renvoie une mission</h3>
      <p>
        La réponse est un flux : une ligne <code>log</code> par étape, dès qu'elle a lieu, puis une
        ligne <code>result</code>.
      </p>
      <Table
        code={0}
        head={["Champ de result", "Contenu"]}
        rows={[
          ["ok", "La mission est-elle réussie ?"],
          ["verification", "Le verdict, en une phrase"],
          ["question", "La précision demandée avant d'agir"],
          ["ui", "Les caméras à afficher ou à masquer"],
          ["report", "Le rapport complet de la mission"],
        ]}
      />
    </>
  );
}

function Agent() {
  return (
    <>
      <p className="doc__lead">
        L'agent observe la scène avant d'agir, contrôle chaque prise et regarde la table après chaque
        dépôt. S'il rate un cube, il recommence au lieu d'annoncer une réussite.
      </p>

      <Diagram
        label="Boucle de l'agent : comprendre, percevoir, planifier, agir, vérifier"
        width={920}
        height={330}
        nodes={[
          { x: 20, y: 50, w: 156, h: 76, title: "1. Comprendre", lines: ["consigne → objectif"], tone: "accent" },
          { x: 206, y: 50, w: 156, h: 76, title: "2. Percevoir", lines: ["couleur + profondeur"], tone: "accent" },
          { x: 392, y: 50, w: 156, h: 76, title: "3. Planifier", lines: ["prochain cube"], tone: "accent" },
          { x: 578, y: 50, w: 156, h: 76, title: "4. Agir", lines: ["saisir et déposer"], tone: "accent" },
          { x: 764, y: 50, w: 136, h: 76, title: "5. Vérifier", lines: ["regarder à nouveau"], tone: "accent" },
          { x: 206, y: 222, w: 220, h: 84, title: "Poser une question", lines: ["puis attendre la réponse", "avant de bouger"], tone: "warn" },
          { x: 680, y: 222, w: 220, h: 84, title: "Verdict", lines: ["réussite, ou échec", "avec sa cause"] },
        ]}
        edges={[
          { d: "M180 88H200" },
          { d: "M366 88H386" },
          { d: "M552 88H572" },
          { d: "M738 88H758" },
          { d: "M832 46V38Q832 20 814 20H488Q470 20 470 38V44", label: { x: 458, y: 28, text: "cube suivant ou nouvel essai", anchor: "end" } },
          { d: "M98 130V246Q98 264 116 264H200", dashed: true, label: { x: 108, y: 190, text: "consigne ambiguë", anchor: "start" } },
          { d: "M470 130V246Q470 264 452 264H432", dashed: true, label: { x: 480, y: 190, text: "pas de plateau possible", anchor: "start" } },
          { d: "M832 130V216", label: { x: 822, y: 180, text: "terminé", anchor: "end" } },
        ]}
      />

      <h3>Le rôle de chaque étape</h3>
      <Table
        code={2}
        head={["Étape", "Ce qu'elle fait", "Fichier"]}
        rows={[
          ["Comprendre", "Confie la consigne à Oreus et valide sa réponse. Sans Oreus, lit les mots-clés", "run.py"],
          ["Percevoir", "Repère les objets par leur couleur et déduit leur taille de leur hauteur", "perception.py"],
          ["Planifier", "Choisit le cube et le plateau, le plus proche du bras d'abord pour un tri", "challenges/"],
          ["Agir", "Calcule les articulations du bras, puis saisit, transporte et dépose", "robot.py"],
          ["Vérifier", "Contrôle la pince, puis la scène entière vue du dessus", "challenges/"],
        ]}
      />

      <h3>Trois types de mission</h3>
      <div className="doc__cards">
        <section>
          <h4>Déplacer un cube</h4>
          <p>« Dépose le grand cube jaune sur le plateau de droite. » Trois essais de saisie au maximum.</p>
        </section>
        <section>
          <h4>Trier</h4>
          <p>Plusieurs règles et des exceptions. Si le contrôle final échoue, un second passage reprend les cubes manquants.</p>
        </section>
        <section>
          <h4>Ranger en autonomie</h4>
          <p>L'agent applique les règles annoncées dans la conversation, sinon chaque cube va sur le plateau de sa couleur.</p>
        </section>
      </div>

      <h3>Exemple : une question avant d'agir</h3>
      <div className="doc__example">
        <p><strong>« Range la zone de travail. »</strong></p>
        <ol className="doc__steps">
          <li>L'agent voit un cube vert, mais aucun plateau vert.</li>
          <li>Il demande où le mettre, ou s'il faut le laisser en place.</li>
          <li>On répond : « Laisse-le en place. »</li>
          <li>Il reprend la consigne avec cette précision et range les autres cubes.</li>
        </ol>
      </div>
    </>
  );
}

function Robot() {
  return (
    <>
      <p className="doc__lead">
        Le bras est un SO-101 simulé dans la sandbox iQANTO (ROS 2 et Gazebo). L'agent le pilote par
        une API REST et ne connaît la scène que par ses caméras.
      </p>

      <Diagram
        label="De l'image au geste : détection, calibration, cinématique inverse, mouvement, contrôle"
        width={920}
        height={260}
        nodes={[
          { x: 20, y: 30, w: 190, h: 84, title: "Caméra du dessus", lines: ["couleur", "et profondeur"] },
          { x: 250, y: 30, w: 190, h: 84, title: "Calibration", lines: ["pixels → mètres,", "repère du robot"], tone: "accent" },
          { x: 480, y: 30, w: 190, h: 84, title: "Cinématique inverse", lines: ["position → angles", "des articulations"], tone: "accent" },
          { x: 710, y: 30, w: 190, h: 84, title: "Bras SO-101", lines: ["mouvement", "et pince"] },
          { x: 480, y: 166, w: 190, h: 72, title: "Contrôle de la prise", lines: ["cube tenu ou non"], tone: "accent" },
          { x: 710, y: 166, w: 190, h: 72, title: "Caméra de la pince", lines: ["vue entre les mâchoires"] },
        ]}
        edges={[
          { d: "M214 72H244" },
          { d: "M444 72H474" },
          { d: "M674 72H704" },
          { d: "M805 118V160" },
          { d: "M706 202H676" },
          { d: "M575 162V120", dashed: true, label: { x: 565, y: 145, text: "raté : nouvel essai", anchor: "end" } },
        ]}
      />

      <h3>Les contrôles pendant le geste</h3>
      <div className="doc__cards">
        <section>
          <h4>Après la saisie</h4>
          <p>La couleur du cube doit occuper plus de 22 % de la zone entre les mâchoires, et la pince ne doit pas être fermée à fond.</p>
        </section>
        <section>
          <h4>Avant de lâcher</h4>
          <p>Même contrôle au-dessus du plateau. Si le cube a glissé, la pince reste fermée et l'agent le cherche sur la table.</p>
        </section>
        <section>
          <h4>Près de la table</h4>
          <p>La prise se fait à 2 cm de hauteur : plus bas, la pince toucherait la table et bloquerait le bras.</p>
        </section>
      </div>

      <h3>Les routes utilisées</h3>
      <Table
        code={0}
        head={["Route", "Effet"]}
        rows={[
          ["GET /image/top/rgb", "Vue de dessus en couleur"],
          ["GET /image/top/depth", "Vue de dessus en profondeur"],
          ["GET /image/gripper/rgb", "Vue depuis la pince"],
          ["GET /state/robot", "Articulations et mouvement en cours"],
          ["POST /kinematics/forward", "Position de la pince pour des angles donnés"],
          ["POST /move/joints/manipulator", "Déplace les articulations du bras"],
          ["POST /move/gripper", "Ouvre ou ferme la pince"],
          ["POST /move/stop", "Arrête le mouvement"],
          ["POST /sandbox/scenario/{id}", "Charge un scénario"],
        ]}
      />
    </>
  );
}

function Lancer() {
  return (
    <>
      <p className="doc__lead">
        Le projet se lance avec Docker Compose sur un serveur, ou avec Python sur son ordinateur. Les
        commandes partent du dossier <code>code</code>.
      </p>

      <h3>Avec Docker Compose</h3>
      <p>
        Docker Compose construit l'interface et lance l'agent, sans installer Python ni Node. Il faut
        une machine Linux connectée au Tailscale de l'équipe.
      </p>
      <pre><code>{"cp .env.example .env\ndocker compose up -d --build"}</code></pre>
      <p>
        Avant la seconde commande, ajoutez la clé Oreus dans <code>.env</code>. Sans elle, l'agent lit
        les consignes par mots-clés. Le site s'ouvre ensuite sur le port 8100 du serveur.
      </p>
      <Table
        code={0}
        head={["Commande", "Effet"]}
        rows={[
          ["docker compose logs -f", "Suivre le journal du serveur"],
          ["git pull && docker compose up -d --build", "Mettre à jour"],
          ["docker compose down", "Arrêter"],
        ]}
      />

      <h3>Avec Python : installer</h3>
      <pre><code>{"pip install -r requirements.txt\ncd ui\nnpm install\nnpm run build\ncd .."}</code></pre>

      <h3>Avec Python : essayer sans robot</h3>
      <pre><code>python -m clawbot serve --dry-run</code></pre>
      <p>
        Ouvrez <code>http://127.0.0.1:8100</code>. Les missions se jouent sur une scène simulée : le
        vrai bras n'est jamais appelé.
      </p>

      <h3>Avec Python : piloter la sandbox</h3>
      <pre><code>python -m clawbot serve</code></pre>
      <p>
        L'ordinateur doit être connecté au Tailscale de l'équipe. L'adresse de la sandbox est déjà
        remplie.
      </p>

      <h3>Des consignes à essayer</h3>
      <Table
        head={["Consigne", "Ce qu'elle montre"]}
        rows={[
          ["Dépose le cube bleu sur le plateau bleu.", "Le geste de base"],
          ["Range tous les cubes sur les plateaux de même couleur.", "Un tri à plusieurs objets"],
          ["Range les petits cubes par couleur, sauf le bleu le plus à droite qui va sur le plateau jaune.", "Une exception à la règle"],
          ["Les grands cubes vont sur le plateau rouge.", "Une règle retenue, sans bouger le bras"],
          ["Range la zone de travail et vérifie le résultat.", "L'autonomie et les questions"],
        ]}
      />
    </>
  );
}
