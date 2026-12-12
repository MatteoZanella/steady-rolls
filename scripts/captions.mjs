/**
 * Captions name the abilities they made themselves (their data-steady-rolls-abilities, never an item's name or a
 * flavor) in full when there is one ("Dexterity"), short when there are more ("Str / Dex"), full names in the tooltip.
 * A fixed rule, not a measure: a caption still too long cuts with "…" as any long text.
 */
import { element } from "./common.mjs";

export function markAbilities(html) {
  for ( const caption of html.querySelectorAll("[data-steady-rolls-abilities]") ) {
    const keys = caption.dataset.steadyRollsAbilities.split(",");
    if ( keys.length < 2 ) continue;
    for ( const key of keys ) {
      const ability = CONFIG.DND5E.abilities[key];
      const full = game.i18n.localize(ability?.label ?? "");
      const short = game.i18n.localize(ability?.abbreviation ?? "").capitalize();
      if ( !full || !short ) continue;
      // Its first mention in the caption's context, as plain text: no pattern, so any language's names match.
      const walker = document.createTreeWalker(caption, NodeFilter.SHOW_TEXT);
      while ( walker.nextNode() ) {
        const text = walker.currentNode;
        const at = text.data.indexOf(full);
        if ( (at < 0) || !text.parentElement.closest(".steady-rolls-context") || text.parentElement.closest(".steady-rolls-ability") ) continue;
        const span = element("span", "steady-rolls-ability", { textContent: short });
        span.dataset.tooltip = full;
        text.splitText(at + full.length);
        text.splitText(at).replaceWith(span);
        break;
      }
    }
  }
}
