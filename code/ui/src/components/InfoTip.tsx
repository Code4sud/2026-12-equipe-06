/** Petit « ? » : affiche le descriptif du site au survol ou au focus clavier. */
export function InfoTip() {
  return (
    <span className="info">
      <button
        type="button"
        className="iconbtn iconbtn--s"
        aria-label="À propos de ClawBot"
        aria-describedby="info-pop"
      >
        ?
      </button>
      <span className="info__pop" id="info-pop" role="tooltip">
        <strong>ClawBot, c'est quoi ?</strong>
        <span>
          Un agent IA qui pilote un bras robotique SO101F à partir d'une consigne
          en français. Il observe la scène par les caméras, planifie ses gestes,
          agit, puis vérifie lui-même le résultat. Si la consigne est ambiguë, il
          demande une précision.
        </span>
      </span>
    </span>
  );
}
