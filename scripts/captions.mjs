/**
 * Captions that fit their line: the ability names a caption made itself shorten ("Dexterity" to "Dex") when it is
 * too long, instead of cutting it with "…". Refit when the chat log's width changes, or when a caption's own
 * layout does (a target list folding or opening: list.mjs).
 */
import { element } from "./common.mjs";
import { whenShown } from "./morph.mjs";

/**
 * Captions name abilities in full ("Dexterity"); the ones a caption made itself (its data-steady-rolls-abilities, never
 * an item's name or a flavor) become spans that know their short form ("Dex"), and a caption too long for its line
 * shows the short forms instead of cutting itself with "…" (fitAbilities).
 */
export function markAbilities(html) {
  const captions = [...html.querySelectorAll("[data-steady-rolls-abilities]")];
  for ( const caption of captions ) {
    for ( const key of caption.dataset.steadyRollsAbilities.split(",") ) {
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
        const span = element("span", "steady-rolls-ability", { textContent: full });
        Object.assign(span.dataset, { full, short });
        text.splitText(at + full.length);
        text.splitText(at).replaceWith(span);
        break;
      }
    }
  }
  const fitted = captions.filter(c => c.querySelector(".steady-rolls-ability"));
  if ( fitted.length ) whenShown(html, () => {
    fitted.forEach(fitAbilities);
    watchWidth(html.parentElement);
  });
}

/**
 * Whether a caption needs more than its line: its width on one line, uncut, against the width it has. Measured
 * uncontained: an open target list contains its caption's inline size, which would measure as its padding alone.
 */
function overflows(caption) {
  const available = caption.clientWidth;
  const { flex, width, contain } = caption.style;
  Object.assign(caption.style, { flex: "none", width: "max-content", contain: "none" });
  const needed = caption.getBoundingClientRect().width;
  Object.assign(caption.style, { flex, width, contain });
  return needed > (available + 0.5);
}

/** Abilities in full if the caption fits its line, else all short, their full names in tooltips. */
export function fitAbilities(caption) {
  const abilities = [...caption.querySelectorAll(".steady-rolls-ability")];
  const show = short => abilities.forEach(a => {
    a.textContent = short ? a.dataset.short : a.dataset.full;
    if ( short ) a.dataset.tooltip = a.dataset.full;
    else delete a.dataset.tooltip;
  });
  show(false);
  if ( caption.getClientRects().length && overflows(caption) ) show(true);
}

/** Refit the captions in a chat log (or popout) when its width changes; one observer for all, each log once. */
let widths = null;
const watched = new WeakSet();
function watchWidth(log) {
  if ( !log || watched.has(log) || !globalThis.ResizeObserver ) return;
  watched.add(log);
  widths ??= new ResizeObserver(entries => {
    for ( const { target } of entries ) target.querySelectorAll(".steady-rolls-caption:has(.steady-rolls-ability)").forEach(fitAbilities);
  });
  widths.observe(log);
}
