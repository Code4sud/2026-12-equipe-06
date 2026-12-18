import { useRef } from "react";
import { DocModal } from "./DocModal";

/** Bouton « ? » de l'en-tête, à côté des paramètres et du thème : un clic ouvre la documentation du projet. */
export function InfoTip() {
  const dialogRef = useRef<HTMLDialogElement>(null);

  return (
    <>
      <button
        type="button"
        className="iconbtn iconbtn--glyph"
        data-tour="docs"
        onClick={() => dialogRef.current?.showModal()}
        aria-label="Ouvrir la documentation de ClawBot"
        aria-haspopup="dialog"
        title="Documentation"
      >
        ?
      </button>
      <DocModal dialogRef={dialogRef} />
    </>
  );
}
