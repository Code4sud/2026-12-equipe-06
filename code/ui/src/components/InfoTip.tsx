import type { RefObject } from "react";
import { DocModal } from "./DocModal";

/**
 * Bouton « ? » de l'en-tête, à côté des paramètres et du thème : un clic ouvre la documentation du projet.
 * La boîte de dialogue appartient à l'application (dialogRef), pour que ClawBot puisse l'ouvrir par le même chemin
 * (« Ouvre la documentation »).
 */
export function InfoTip({ dialogRef }: { dialogRef: RefObject<HTMLDialogElement | null> }) {
  return (
    <>
      <button
        type="button"
        className="iconbtn iconbtn--glyph"
        data-tour="docs"
        onClick={() => {
          const dialog = dialogRef.current;
          if (dialog && !dialog.open) dialog.showModal();
        }}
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

