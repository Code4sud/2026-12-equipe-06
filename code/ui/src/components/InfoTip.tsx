import { useRef } from "react";
import { DocModal } from "./DocModal";

/** Petit « ? » de l'en-tête : un clic ouvre la documentation du projet. */
export function InfoTip() {
  const dialogRef = useRef<HTMLDialogElement>(null);

  return (
    <>
      <button
        type="button"
        className="iconbtn iconbtn--s"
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
