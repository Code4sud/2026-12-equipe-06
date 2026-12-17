import { useEffect, useRef, useState } from "react";

interface CameraFeedProps {
  title: string;
  src: string;
  /** gripper view framing (class kept for compatibility) */
  grip?: boolean;
  /** main view: in the expanded panel it takes the large row */
  main?: boolean;
  /** refresh interval (ms) */
  intervalMs?: number;
  online: boolean;
  /** makes the tile clickable to open the modal */
  onOpen?: () => void;
  /** full-frame variant inside the modal: no border, no corner label */
  embedded?: boolean;
  /** frame already loaded for this source (camera availability probe): shown at once, no loading placeholder */
  initialUrl?: string;
  /** the feed stopped answering (several failures in a row): the dashboard no longer counts it as available */
  onLost?: () => void;
}

/** consecutive failed frames after which a feed is reported lost (the last good image stays until then) */
const LOST_AFTER = 3;

interface FeedState {
  /** source this state belongs to (changing the address invalidates it) */
  srcKey: string;
  url: string | null;
  failed: boolean;
}

/**
 * One camera: the image is reloaded continuously from the sandbox.
 * The next image is loaded aside (Image object) and only then displayed,
 * so the tile is never emptied while loading.
 */
export function CameraFeed({
  title,
  src,
  main = false,
  intervalMs = 700,
  online,
  onOpen,
  embedded = false,
  initialUrl,
  onLost,
}: CameraFeedProps) {
  const [feed, setFeed] = useState<FeedState>(() => ({
    srcKey: initialUrl ? src : "",
    url: initialUrl ?? null,
    failed: false,
  }));
  // latest callback, read by the polling loop without restarting it
  const lostRef = useRef(onLost);
  useEffect(() => {
    lostRef.current = onLost;
  }, [onLost]);

  useEffect(() => {
    if (!online || !src) return;
    let alive = true;
    let timer: number | undefined;
    let failures = 0;

    // SEQUENTIAL polling: the next round is scheduled only after the end of
    // the previous one (load or failure). A setInterval stacked requests as
    // soon as the sandbox exceeded the interval (5 to 12 s per image observed),
    // saturating the browser and multiplying failures.
    const next = () => {
      if (!alive) return;
      const url = `${src}${src.includes("?") ? "&" : "?"}t=${Date.now()}`;
      const img = new Image();
      const schedule = () => {
        if (alive) timer = window.setTimeout(next, intervalMs);
      };
      img.onload = () => {
        if (!alive) return;
        failures = 0;
        setFeed({ srcKey: src, url, failed: false });
        schedule();
      };
      img.onerror = () => {
        if (!alive) return;
        // a successful image stays on screen: one isolated error empties nothing
        setFeed((prev) =>
          prev.srcKey === src && prev.url ? prev : { srcKey: src, url: null, failed: true },
        );
        failures += 1;
        if (failures === LOST_AFTER) lostRef.current?.();
        schedule();
      };
      img.src = url;
    };

    next();
    return () => {
      alive = false;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [online, src, intervalMs]);

  // derived at render time: changing address or going offline starts over
  const current = feed.srcKey === src ? feed : { srcKey: src, url: null, failed: false };
  const ok = online && !current.failed && current.url !== null;

  const view = (
    <div className="cam__view">
      {ok ? (
        <img src={current.url ?? undefined} alt={title} />
      ) : (
        <div className="cam__empty">
          {online ? (current.failed ? "Flux indisponible" : "Connexion…") : "Renseignez l'adresse de la sandbox"}
        </div>
      )}
      <span className={`cam__live ${ok ? "" : "cam__live--off"}`} aria-hidden="true" />
      {!embedded && <span className="cam__label">{title}</span>}
    </div>
  );

  if (embedded) {
    return <figure className="cam cam--embedded">{view}</figure>;
  }

  return (
    <figure className={`cam ${main ? "cam--main" : ""} ${ok ? "" : "cam--offline"}`}>
      {onOpen ? (
        <button type="button" className="cam__open" onClick={onOpen} aria-label={`Agrandir la caméra ${title}`}>
          {view}
        </button>
      ) : (
        view
      )}
    </figure>
  );
}
