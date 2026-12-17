import { useEffect, useRef, useState } from "react";
import { CameraFeed } from "./CameraFeed";

export interface CameraTarget {
  title: string;
  src: string;
  /** subtitle shown in the header (resolution, kind of feed) */
  subtitle?: string;
  grip?: boolean;
}

interface CameraModalProps {
  target: CameraTarget | null;
  online: boolean;
  onClose: () => void;
}

/** Shows one camera large, above the page. Escape or a click outside the frame closes it. */
export function CameraModal({ target, online, onClose }: CameraModalProps) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [fullscreen, setFullscreen] = useState(false);

  useEffect(() => {
    if (!target) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !document.fullscreenElement) onClose();
    };
    window.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
    };
  }, [target, onClose]);

  useEffect(() => {
    const onChange = () => setFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  if (!target) return null;

  function toggleFullscreen() {
    const el = boxRef.current;
    if (!el) return;
    if (document.fullscreenElement) void document.exitFullscreen();
    else void el.requestFullscreen?.();
  }

  return (
    <div
      className="modal"
      role="dialog"
      aria-modal="true"
      aria-label={`Caméra ${target.title}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal__box" ref={boxRef}>
        <div className="modal__head">
          <h2 className="modal__title">{target.title}</h2>
          <span className="modal__sub">{target.subtitle ?? "flux caméra"}</span>
          <button
            type="button"
            className="modal__close"
            onClick={onClose}
            aria-label="Fermer la caméra"
            title="Fermer"
          >
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
            </svg>
          </button>
        </div>

        <div className="modal__view">
          <CameraFeed title={target.title} src={target.src} grip={target.grip} online={online} embedded />
        </div>

        <div className="modal__foot">
          <span className={`dot ${online ? "dot--ok" : "dot--bad"}`} aria-hidden="true" />
          <span>{online ? "Flux actif" : "Flux indisponible"}</span>
          <span className="section__grow" />
          <button type="button" className="reasoning__toggle" onClick={toggleFullscreen}>
            {fullscreen ? "Quitter le plein écran" : "Plein écran"}
          </button>
        </div>
      </div>
    </div>
  );
}
