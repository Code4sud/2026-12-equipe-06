import {
  EUR_PAR_M_TOKENS_ENTREE,
  EUR_PAR_M_TOKENS_SORTIE,
  formatDateTime,
  formatEnergy,
  formatEur,
  formatTokens,
  responseMetadata,
} from "../lib/telemetry";
import type { LogEntry } from "../lib/types";

const UNAVAILABLE = "Non disponible";
const fr = (n: number) => n.toLocaleString("fr-FR");

// same figures as the statistics panel (lib/telemetry.ts)
const COST_METHOD =
  `Estimation, même calcul que le panneau Statistiques : tarif public de Mistral Small 4 ` +
  `(${fr(EUR_PAR_M_TOKENS_ENTREE)} € par million de tokens d'entrée, ${fr(EUR_PAR_M_TOKENS_SORTIE)} € en sortie).`;
const ENERGY_METHOD =
  "Estimation, pas une mesure, même calcul que le panneau Statistiques : méthode EcoLogits sur les tokens de sortie, " +
  "GPU seuls (hors serveur et refroidissement).";

function Icon({ d }: { d: string }) {
  return (
    <svg className="meta__icon" width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d={d} stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

const ICONS = {
  clock: "M8 14.25a6.25 6.25 0 1 0 0-12.5 6.25 6.25 0 0 0 0 12.5ZM8 4.5V8l2.25 1.5",
  tokens: "M2.5 5 8 2.25 13.5 5 8 7.75 2.5 5ZM2.5 8 8 10.75 13.5 8M2.5 11 8 13.75 13.5 11",
  euro: "M11.5 4.25a4.25 4.25 0 1 0 0 7.5M3 6.75h6M3 9.25h6",
  bolt: "M9 1.75 3.75 9h4l-1 5.25L12.25 7h-4L9 1.75Z",
};

/**
 * Discreet line under a ClawBot answer, revealed on hover (always shown on touch screens): when the answer came,
 * the Oreus tokens really consumed, then the estimated cost and energy, each labelled as an estimate.
 */
export function ResponseMetaBar({ log, at }: { log: readonly LogEntry[]; at?: number }) {
  const m = responseMetadata(log, at);
  const split = m.tokensIn !== null && m.tokensOut !== null;

  return (
    <div className="meta" role="group" aria-label="Informations sur la réponse">
      <span className="meta__item" title="Date et heure de réception de la réponse">
        <Icon d={ICONS.clock} />
        <span className="sr-only">Date : </span>
        {m.at === null ? UNAVAILABLE : <time dateTime={new Date(m.at).toISOString()}>{formatDateTime(m.at)}</time>}
      </span>

      <span
        className="meta__item"
        title={
          m.tokens === null
            ? "Aucune consommation rapportée par Oreus pour cette réponse (réponse locale ou usage absent)"
            : `Mesuré : usage renvoyé par Oreus (${m.calls} appel${m.calls > 1 ? "s" : ""})`
        }
      >
        <Icon d={ICONS.tokens} />
        {m.tokens !== null && <span className="sr-only">Tokens : </span>}
        {m.tokens === null ? (
          `Tokens : ${UNAVAILABLE.toLowerCase()}`
        ) : (
          <>
            {formatTokens(m.tokens)} tokens
            {split && (
              <span className="meta__sub">
                {" "}
                ({formatTokens(m.tokensIn!)} entrée · {formatTokens(m.tokensOut!)} sortie)
              </span>
            )}
          </>
        )}
      </span>

      <span className="meta__item" title={m.costEur === null ? "Coût non calculable sans le détail entrée / sortie" : COST_METHOD}>
        <Icon d={ICONS.euro} />
        {m.costEur !== null && <span className="sr-only">Coût des tokens : </span>}
        {m.costEur === null ? `Coût : ${UNAVAILABLE.toLowerCase()}` : <>≈ {formatEur(m.costEur)} <span className="meta__sub">estimé</span></>}
      </span>

      <span className="meta__item" title={m.energyWh === null ? "Énergie non estimable sans les tokens de sortie" : ENERGY_METHOD}>
        <Icon d={ICONS.bolt} />
        {m.energyWh !== null && <span className="sr-only">Consommation électrique : </span>}
        {m.energyWh === null ? (
          `Énergie : ${UNAVAILABLE.toLowerCase()}`
        ) : (
          <>
            ≈ {formatEnergy(m.energyWh)} <span className="meta__sub">estimé</span>
          </>
        )}
      </span>
    </div>
  );
}
