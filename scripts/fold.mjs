/**
 * Folding a target list to pills and back. By hand (a click) it morphs; by itself, once settled, it is drawn folded.
 */
import { glyph } from "./common.mjs";
import { morph } from "./morph.mjs";

/** Fold or unfold a list by hand, morphing it from its old layout; `card.fill` draws the new one. */
export function foldTo(list, card) {
  return morph(list, () => card.fill());
}

/** Draw a list folded or not. */
export function showFold(list, { foldable, folded }) {
  list.toggleAttribute("data-steady-rolls-folded", folded);
  foldCaption(list, foldable, folded);
  // Folded, nothing is focusable; a click on a target opens the list (list.mjs onClick).
  for ( const part of list.querySelectorAll("[data-key] > :is(.steady-rolls-who, .steady-rolls-name, .steady-rolls-end)") ) part.inert = folded;
}

/** The caption, a fold button when the list folds. */
function foldCaption(list, foldable, folded) {
  const caption = list.querySelector(":scope > .steady-rolls-caption");
  const name = caption?.querySelector(":scope > span");
  if ( !name ) return;
  const chevron = caption.querySelector(":scope > .steady-rolls-chevron");
  caption.toggleAttribute("data-steady-rolls-fold", foldable);
  if ( !foldable ) {
    chevron?.remove();
    ["role", "tabindex", "aria-expanded"].forEach(attribute => name.removeAttribute(attribute));
    return;
  }
  if ( !chevron ) caption.append(glyph("chevron", { className: "steady-rolls-chevron" }));
  Object.assign(name, { role: "button", tabIndex: 0, ariaExpanded: String(!folded) });
}
