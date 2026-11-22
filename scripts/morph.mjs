/** A target list folding to pills and opening to rows (list.mjs): each target glides between the two. */

/** A list folds and opens as a roll's breakdown does: 250ms, easing out (fast, then settling). */
const FOLDING = { duration: 250, easing: "cubic-bezier(0.2, 0, 0, 1)" };

/**
 * What a row and its pill share, as [what moves, what is measured in it, how it scales: by its
 * height (an image), by its font size (text: a row's amount is a 28px button, a pill's just text), or not].
 */
const MORPH_PARTS = [
  [".steady-rolls-avatar", null, "height"], [".steady-rolls-name", ":scope > span", null],
  [".steady-rolls-takes", ".steady-rolls-amount", "font"],
  // The effects given, by the first: from the row to the pill's one circle (the next a slice behind it).
  [".steady-rolls-marks", '.steady-rolls-fx[data-steady-rolls-state="applied"]', "height"]
];

/** What only a row or only a pill shows, fading in: its outcome, its defences, a pill's mark; its effects when none glides (none given). */
const MORPH_FADES = ":scope > :is(.steady-rolls-outcome, .steady-rolls-glance), :scope > .steady-rolls-name > .steady-rolls-defences, "
  + ":scope > .steady-rolls-end > .steady-rolls-marks";

/**
 * Fold or open a list by hand (`change` draws it again, in place): each target glides from its row
 * to its pill or back (FLIP: measured before and after, then played from where it was), the list's
 * height following; a row opening is revealed from its pill's box, clipped; what only one of the
 * two shows (an outcome and amount, a pill's mark) fades in. Only transforms and clipping move:
 * animating sizes would reflow the wrapping pills, each jumping as the others shrink. Folding as the card
 * is drawn again (everything given) is not animated: it is a new card. Without motion, at once.
 */
export function morph(list, change) {
  if ( !list.animate || globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ) return change();
  const items = [...list.querySelectorAll("[data-key]")];
  // Where each is in the list, not on screen (the chat log scrolls to keep the caption in place
  // meanwhile): its box, and its avatar's centre, which the eye follows from row to pill.
  const within = (item, box) => {
    const r = item.getBoundingClientRect();
    const v = item.querySelector(".steady-rolls-avatar")?.getBoundingClientRect() ?? r;
    return {
      x: r.left - box.left, y: r.top - box.top, width: r.width, height: r.height,
      cx: v.left + (v.width / 2) - box.left, cy: v.top + (v.height / 2) - box.top
    };
  };
  // What a row and its pill share, each gliding to its own place (scaled to its new size): the
  // avatar, the name (its text: the box differs), the amount. The rest fades in (MORPH_FADES).
  const parts = (item, box) => MORPH_PARTS.map(([selector, measured, scales]) => {
    const el = item.querySelector(selector);
    const inner = el && (measured ? el.querySelector(measured) : el);
    const r = inner?.getBoundingClientRect();
    if ( !r?.width || (el.checkVisibility?.() === false) ) return null;
    const size = (scales === "font") ? parseFloat(getComputedStyle(inner).fontSize) : r.height;
    return { el, cx: r.left + (r.width / 2) - box.left, cy: r.top + (r.height / 2) - box.top, size };
  });
  const origin = list.getBoundingClientRect();
  const before = new Map(items.map(item => [item, { ...within(item, origin), parts: parts(item, origin) }]));
  change();
  // Measured before anything moves (an animation started moves what is measured after it).
  const after = list.getBoundingClientRect();
  const now = new Map(items.map(item => [item, { ...within(item, after), parts: parts(item, after) }]));
  list.style.overflow = "clip";
  list.animate([{ blockSize: `${origin.height}px` }, { blockSize: `${after.height}px` }], FOLDING)
    .finished.catch(() => {}).then(() => list.style.removeProperty("overflow"));
  for ( const item of items ) {
    const [a, b] = [before.get(item), now.get(item)];
    if ( !a.width || !b.width ) continue;
    // Moved so its avatar starts where it was: a pill's box isn't at its row's corner, its avatar is
    // centred in the row's height (by the box, a pill folding first rose into the caption, then fell).
    const [dx, dy] = [a.cx - b.cx, a.cy - b.cy];
    const from = { translate: `${dx}px ${dy}px` };
    const to = { translate: "0 0" };
    // Growing (a pill opening into its row): the row, laid out at once, is revealed from the pill's
    // box, where that box was: insets from the moved row's edges to the pill's.
    if ( (b.width > a.width) || (b.height > a.height) ) {
      const [left, top] = [a.x - (b.x + dx), a.y - (b.y + dy)];
      const [right, bottom] = [(b.x + dx + b.width) - (a.x + a.width), (b.y + dy + b.height) - (a.y + a.height)];
      const inset = [top, right, bottom, left].map(v => `${Math.max(0, v)}px`).join(" ");
      from.clipPath = `inset(${inset} round ${a.height / 2}px)`;
      to.clipPath = "inset(0px 0px 0px 0px round 0px)";
    }
    item.animate([from, to], FOLDING);
    const glided = new Set();
    b.parts.forEach((part, i) => {
      const was = a.parts[i];
      if ( !part || !was ) return;
      glided.add(part.el);
      // Its own move, less its item's (which carries it already); its size from what it was.
      const [x, y] = [was.cx - part.cx - dx, was.cy - part.cy - dy];
      const scale = MORPH_PARTS[i][2] ? was.size / part.size : 1;
      if ( (Math.abs(x) < 0.5) && (Math.abs(y) < 0.5) && (Math.abs(scale - 1) < 0.01) ) return;
      part.el.animate([{ translate: `${x}px ${y}px`, scale: String(scale) }, { translate: "0 0", scale: "1" }], FOLDING);
    });
    for ( const part of item.querySelectorAll(MORPH_FADES) ) {
      if ( glided.has(part) ) continue;
      part.animate([{ opacity: 0 }, { opacity: 0, offset: 0.4 }, { opacity: 1 }], FOLDING);
    }
  }
}
