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
            onClick={() => dialogRef.current?.close()}
            aria-label="Fermer la documentation"
            title="Fermer"
          >
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
            </svg>
          </button>
        </header>

        <div className="doc__tabs" role="tablist" aria-label="Rubriques" ref={tabsRef} onKeyDown={onTabKey}>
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

        <div className="doc__body" id="doc-body" role="tabpanel" aria-labelledby={`doc-tab-${tab}`} tabIndex={0} ref={bodyRef}>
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
        scène, planifie, agit, puis vérifie lui-même le résultat.
      </p>

      <Diagram
        label="Architecture : le navigateur parle au serveur, le serveur lance l'agent, l'agent pilote le robot"
        width={920}
        height={430}
        nodes={[
          { x: 20, y: 80, w: 210, h: 96, title: "Front", lines: ["React + TypeScript", "dans le navigateur"], onClick: () => go("front") },
          { x: 355, y: 80, w: 210, h: 96, title: "Back", lines: ["agent_server.py", "FastAPI, port 8100"], onClick: () => go("serveur") },
          { x: 690, y: 80, w: 210, h: 96, title: "Robot", lines: ["sandbox iQANTO", "ou simulateur local"], onClick: () => go("robot") },
          { x: 20, y: 270, w: 880, h: 140, title: "Agent IA", tone: "zone", onClick: () => go("agent") },
          { x: 40, y: 314, w: 152, h: 76, title: "Perception", lines: ["images → objets"], tone: "accent" },
          { x: 212, y: 314, w: 152, h: 76, title: "Monde", lines: ["cubes, plateaux"], tone: "accent" },
          { x: 384, y: 314, w: 152, h: 76, title: "Planification", lines: ["saisir, déposer"], tone: "accent" },
          { x: 556, y: 314, w: 152, h: 76, title: "Exécution", lines: ["gestes du bras"], tone: "accent" },
          { x: 728, y: 314, w: 152, h: 76, title: "Vérification", lines: ["attendu = observé ?"], tone: "accent" },
        ]}
        edges={[
          { d: "M234 128H349", label: { x: 292, y: 118, text: "consigne" } },
          { d: "M569 128H684", label: { x: 627, y: 118, text: "relais" } },
          { d: "M125 76V48Q125 30 143 30H777Q795 30 795 48V74", dashed: true, label: { x: 460, y: 20, text: "images des caméras dessus et pince, chargées en direct" } },
          { d: "M460 180V264", both: true, label: { x: 472, y: 227, text: "lance la mission, reçoit le journal", anchor: "start" } },
          { d: "M795 266V182", both: true, label: { x: 807, y: 227, text: "API REST", anchor: "start" } },
          { d: "M194 352H208" },
          { d: "M366 352H380" },
          { d: "M538 352H552" },
          { d: "M710 352H724" },
        ]}
      />
      <p className="doc__note">Cliquez sur un grand bloc pour ouvrir son onglet.</p>

      <h3>Les trois choix qui structurent le projet</h3>
      <div className="doc__cards">
        <section>
          <h4>Rien n'est écrit en dur</h4>
          <p>La position des cubes et des plateaux vient des caméras. La scène peut changer sans toucher au code.</p>
        </section>
        <section>
          <h4>Robot interchangeable</h4>
          <p>Le simulateur reproduit l'API de la sandbox. Passer de l'un à l'autre revient à changer une adresse.</p>
        </section>
        <section>
          <h4>Chaque décision s'explique</h4>
          <p>L'agent note ce qu'il voit, décide, envoie et vérifie. Ce journal s'affiche dans la conversation.</p>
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
        consignes et affiche le robot, mais ne prend aucune décision.
      </p>

      <Diagram
        label="Composants du front : App détient l'état et le passe aux panneaux"
        width={920}
        height={300}
        nodes={[
          { x: 345, y: 20, w: 230, h: 84, title: "App.tsx", lines: ["messages, adresse du robot,", "connexion, thème"], tone: "accent" },
          { x: 20, y: 190, w: 200, h: 84, title: "ChatPanel", lines: ["conversation", "et raisonnement"] },
          { x: 247, y: 190, w: 200, h: 84, title: "CameraFeed × 3", lines: ["dessus, pince,", "profondeur"] },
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
        <li><code>ChatPanel</code> transmet le texte à <code>App</code>, qui l'ajoute à la conversation.</li>
        <li><code>App</code> envoie <code>POST /run</code> avec la consigne et l'adresse du robot.</li>
        <li>L'agent travaille. Les caméras continuent de se rafraîchir pendant ce temps.</li>
        <li>La réponse devient un message : verdict ou question, avec le raisonnement à déplier.</li>
      </ol>

      <h3>Deux détails qui comptent</h3>
      <div className="doc__cards doc__cards--2">
        <section>
          <h4>Les requêtes ne s'empilent pas</h4>
          <p>La suivante part seulement quand la précédente est terminée. Une sandbox lente ne sature donc pas le navigateur.</p>
        </section>
        <section>
          <h4>Une panne isolée ne coupe rien</h4>
          <p>L'interface passe hors ligne après trois échecs d'affilée et garde la dernière image reçue entre-temps.</p>
        </section>
      </div>

      <h3>Où trouver quoi</h3>
      <Table
        code={0}
        head={["Fichier", "Rôle"]}
        rows={[
          ["src/App.tsx", "État global et appels au serveur"],
          ["src/components/", "Panneaux, caméras et cette documentation"],
          ["src/lib/types.ts", "Types partagés et libellés du journal"],
          ["src/lib/telemetry.ts", "Estimation du calcul consommé"],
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
        Le back tient dans <code>agent_server.py</code>, un serveur FastAPI. Il sert la page, relaie
        les données que le navigateur ne peut pas lire seul, et lance l'agent.
      </p>

      <Diagram
        label="Routes du serveur : page, état du bras, profondeur et mission"
        width={920}
        height={330}
        nodes={[
          { x: 20, y: 123, w: 170, h: 84, title: "Navigateur", lines: ["interface ClawBot"] },
          { x: 300, y: 20, w: 230, h: 60, title: "GET /", lines: ["la page compilée"] },
          { x: 300, y: 96, w: 230, h: 60, title: "GET /robot-state", lines: ["état du bras"] },
          { x: 300, y: 172, w: 230, h: 60, title: "GET /depth-preview", lines: ["profondeur colorée"] },
          { x: 300, y: 248, w: 230, h: 60, title: "POST /run", lines: ["exécute une consigne"], tone: "accent" },
          { x: 680, y: 20, w: 220, h: 60, title: "ui/dist", lines: ["fichiers générés par Vite"] },
          { x: 680, y: 96, w: 220, h: 136, title: "Robot", lines: ["sandbox iQANTO", "ou simulateur local"] },
          { x: 680, y: 248, w: 220, h: 60, title: "Agent.run()", lines: ["la boucle de l'agent"], tone: "accent" },
        ]}
        edges={[
          { d: "M194 165H227Q245 165 245 147V68Q245 50 263 50H294" },
          { d: "M194 165H227Q245 165 245 147V144Q245 126 263 126H294" },
          { d: "M194 165H227Q245 165 245 183V184Q245 202 263 202H294" },
          { d: "M194 165H227Q245 165 245 183V260Q245 278 263 278H294" },
          { d: "M534 50H674" },
          { d: "M534 126H674" },
          { d: "M534 202H674" },
          { d: "M534 278H674" },
        ]}
      />

      <h3>Pourquoi passer par un relais</h3>
      <div className="doc__cards doc__cards--2">
        <section>
          <h4>État du bras</h4>
          <p>La sandbox n'envoie pas d'en-têtes CORS, donc le navigateur refuse de lire sa réponse. Le serveur la lit à sa place.</p>
        </section>
        <section>
          <h4>Carte de profondeur</h4>
          <p>L'image brute est en 16 bits et paraît noire à l'écran. Le serveur étale les mesures sur une palette de couleurs lisible.</p>
        </section>
      </div>

      <h3>Ce que renvoie une mission</h3>
      <Table
        code={0}
        head={["Champ", "Contenu"]}
        rows={[
          ["ok", "La vérification finale est-elle réussie ?"],
          ["verification", "Le verdict, en une phrase"],
          ["question", "La précision demandée si la consigne est ambiguë"],
          ["steps", "Le résultat de chaque geste"],
          ["log", "Le journal complet, affiché comme raisonnement"],
        ]}
      />
    </>
  );
}

function Agent() {
  return (
    <>
      <p className="doc__lead">
        L'agent observe la scène avant de décider et après chaque geste. S'il hésite entre plusieurs
        cubes, il pose une question au lieu de choisir au hasard.
      </p>

      <Diagram
        label="Boucle de l'agent : percevoir, comprendre, planifier, agir, vérifier"
        width={920}
        height={330}
        nodes={[
          { x: 20, y: 40, w: 156, h: 76, title: "1. Percevoir", lines: ["couleur + profondeur"], tone: "accent" },
          { x: 206, y: 40, w: 156, h: 76, title: "2. Comprendre", lines: ["consigne → but"], tone: "accent" },
          { x: 392, y: 40, w: 156, h: 76, title: "3. Planifier", lines: ["but → étapes"], tone: "accent" },
          { x: 578, y: 40, w: 156, h: 76, title: "4. Agir", lines: ["saisir ou déposer"], tone: "accent" },
          { x: 764, y: 40, w: 136, h: 76, title: "5. Vérifier", lines: ["regarder à nouveau"], tone: "accent" },
          { x: 392, y: 222, w: 156, h: 84, title: "S'arrêter", lines: ["question posée ou", "plan impossible"], tone: "warn" },
          { x: 578, y: 222, w: 156, h: 84, title: "Interrompre", lines: ["geste raté ou", "hors limites"], tone: "warn" },
          { x: 764, y: 222, w: 136, h: 84, title: "Verdict final", lines: ["toute la scène", "est contrôlée"] },
        ]}
        edges={[
          { d: "M180 78H200" },
          { d: "M366 78H386" },
          { d: "M552 78H572" },
          { d: "M738 78H758" },
          { d: "M832 36V30Q832 14 816 14H672Q656 14 656 30V34", label: { x: 644, y: 24, text: "étape suivante", anchor: "end" } },
          { d: "M470 120V216", dashed: true, label: { x: 460, y: 172, text: "consigne ambiguë", anchor: "end" } },
          { d: "M800 120V150Q800 168 782 168H674Q656 168 656 186V216", dashed: true, label: { x: 728, y: 160, text: "échec" } },
          { d: "M850 120V216", label: { x: 860, y: 172, text: "fini", anchor: "start" } },
        ]}
      />

      <h3>Les cinq couches</h3>
      <Table
        code={2}
        head={["Couche", "Ce qu'elle fait", "Fichier"]}
        rows={[
          ["Perception", "Repère les objets par couleur, mesure leur taille et leur hauteur avec OpenCV", "perception/vision.py"],
          ["Monde", "Répond aux relations : à gauche de, le plus proche, le troisième", "world.py"],
          ["Planification", "Analyse le français, puis produit des étapes SAISIR, DÉPOSER, VÉRIFIER", "planning/"],
          ["Exécution", "Transforme chaque étape en commandes bornées aux limites du bras", "exec/executor.py"],
          ["Vérification", "Compare la scène observée au résultat attendu, par couleur et par taille", "exec/verify.py"],
        ]}
      />

      <h3>Exemple</h3>
      <div className="doc__example">
        <p><strong>« Dépose le cube bleu sur le plateau bleu. »</strong></p>
        <ol className="doc__steps">
          <li>But : déposer, cible cube bleu, destination plateau bleu.</li>
          <li>Un seul cube bleu libre : il est saisi, puis l'agent vérifie que la pince le tient.</li>
          <li>Transport en hauteur, dépôt au centre du plateau, nouvelle observation.</li>
          <li>Deux cubes bleus possibles ? L'agent s'arrête et demande lequel déplacer.</li>
        </ol>
      </div>

      <h3>Et les modèles d'IA ?</h3>
      <p>
        Par défaut, la vision (OpenCV) et la planification (règles) sont déterministes : même scène,
        même décision. Les emplacements pour un modèle de vision et un modèle de langage Oreus sont
        prévus dans <code>perception/vlm.py</code> et <code>planning/llm.py</code>.
      </p>
    </>
  );
}

function Robot() {
  return (
    <>
      <p className="doc__lead">
        L'agent pilote un bras SO101F à travers une API REST. La sandbox iQANTO et notre simulateur
        répondent aux mêmes commandes.
      </p>

      <Diagram
        label="Un seul client REST pour la sandbox iQANTO et le simulateur local"
        width={920}
        height={260}
        nodes={[
          { x: 20, y: 85, w: 190, h: 84, title: "Exécution", lines: ["gestes de l'agent"], tone: "accent" },
          { x: 330, y: 85, w: 210, h: 84, title: "RobotClient", lines: ["une adresse,", "base_url"], tone: "accent" },
          { x: 680, y: 20, w: 220, h: 84, title: "Sandbox iQANTO", lines: ["ROS 2 + Gazebo"] },
          { x: 680, y: 152, w: 220, h: 84, title: "Simulateur local", lines: ["physique simplifiée", "9 scénarios"] },
        ]}
        edges={[
          { d: "M214 127H324", label: { x: 269, y: 117, text: "pose bornée" } },
          { d: "M544 115H592Q610 115 610 97V80Q610 62 628 62H674" },
          { d: "M544 139H592Q610 139 610 157V176Q610 194 628 194H674" },
        ]}
      />

      <h3>Les commandes utilisées</h3>
      <Table
        code={0}
        head={["Route", "Effet"]}
        rows={[
          ["POST /move/pose/manipulator", "Déplace la pince vers x, y, z (en mètres)"],
          ["POST /move/gripper", "Ouvre ou ferme la pince à une largeur donnée"],
          ["POST /move/stop", "Arrête le mouvement"],
          ["GET /state/manipulator", "Position du bras et mouvement en cours"],
          ["GET /state/gripper", "Ouverture de la pince et objet tenu"],
          ["GET /image/top/rgb", "Vue de dessus en couleur"],
          ["GET /image/top/depth", "Vue de dessus en profondeur"],
          ["GET /image/gripper/rgb", "Vue depuis la pince"],
        ]}
      />

      <h3>Les garde-fous</h3>
      <div className="doc__cards">
        <section>
          <h4>Zone autorisée</h4>
          <p>Une position hors du volume de travail est refusée avant l'envoi. La pince ne descend jamais sous 2 cm.</p>
        </section>
        <section>
          <h4>Transport en hauteur</h4>
          <p>Le bras se déplace à 12 cm au-dessus du plan, pour passer au-dessus des parois.</p>
        </section>
        <section>
          <h4>Contrôle à chaque geste</h4>
          <p>La saisie et le dépôt sont vérifiés. Au premier échec, la mission s'arrête et l'agent dit pourquoi.</p>
        </section>
      </div>
    </>
  );
}

function Lancer() {
  return (
    <>
      <p className="doc__lead">
        Deux terminaux suffisent : un pour le robot simulé, un pour l'interface. Les commandes
        partent de la racine du projet.
      </p>

      <h3>1. Installer les dépendances</h3>
      <pre><code>pip install -r code/requirements.txt</code></pre>

      <h3>2. Démarrer le simulateur</h3>
      <pre><code>{"cd code\npython -m sim.server --port 8020 --scenario s1"}</code></pre>

      <h3>3. Démarrer l'interface</h3>
      <pre><code>{"cd code\npython agent_server.py --port 8100 --robot http://127.0.0.1:8020"}</code></pre>
      <p>
        Ouvrez <code>http://127.0.0.1:8100</code>, puis saisissez <code>http://127.0.0.1:8020</code> dans
        le champ d'adresse en haut de la page.
      </p>

      <h3>Modifier le front</h3>
      <p>
        Le serveur affiche la version compilée, pas le code source. Après une modification, relancez
        la compilation :
      </p>
      <pre><code>{"cd code/ui\nnpm install\nnpm run build"}</code></pre>

      <h3>Des consignes à essayer</h3>
      <Table
        head={["Consigne", "Ce qu'elle teste"]}
        rows={[
          ["Dépose le cube bleu sur le plateau bleu.", "Le geste de base"],
          ["Range tous les cubes sur les plateaux de même couleur.", "Un plan à plusieurs objets"],
          ["Prends le cube bleu situé le plus près du cube jaune.", "Une relation dans l'espace"],
          ["Range les petits cubes par couleur, sauf le bleu le plus à droite qui va sur le plateau jaune.", "Une exception à la règle"],
        ]}
      />
    </>
  );
}
