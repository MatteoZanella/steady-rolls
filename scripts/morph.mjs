/** A target list folding to pills and opening to rows (list.mjs): each target glides between the two. */

/** Material 3 medium duration and emphasized curve; matches the stylesheet's --sr-medium and --sr-ease. */
const FOLDING = { duration: 250, easing: "cubic-bezier(0.2, 0, 0, 1)" };

/** What a row and its pill share: [what moves, what is measured in it, scaled by "height", "font" or not]. */
const MORPH_PARTS = [
  [".steady-rolls-avatar", null, "height"], [".steady-rolls-name", ":scope > span", null],
  [".steady-rolls-takes", ".steady-rolls-amount", "font"],
  // Only the first effect glides to the pill's circle; the rest follow a slice behind.
  [".steady-rolls-marks", '.steady-rolls-fx[data-steady-rolls-state="applied"]', "height"]
];

/** What only a row or only a pill shows: it fades in instead of gliding. */
const MORPH_FADES = ":scope > :is(.steady-rolls-outcome, .steady-rolls-glance), :scope > .steady-rolls-name > .steady-rolls-defences, "
  + ":scope > .steady-rolls-end > .steady-rolls-marks";

/** Material 3 emphasized decelerate, medium-long duration. */
const ENTERING = { duration: 350, easing: "cubic-bezier(0.05, 0.7, 0.1, 1)" };

const still = () => !document.body?.animate || globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/** Material 3 short duration, standard curve: as the stylesheet's transitions. */
const RESHAPING = { duration: 150, easing: "cubic-bezier(0.2, 0, 0, 1)" };

/** What reshape plays: corners, colours and padding (an optically centred icon moves with its shape). */
const LOOK = [
  "borderTopLeftRadius", "borderTopRightRadius", "borderBottomRightRadius", "borderBottomLeftRadius", "paddingLeft", "paddingRight",
  "backgroundColor", "borderTopColor", "borderRightColor", "borderBottomColor", "borderLeftColor", "color"
];

/** A control's current look, for reshape to play from; none if it isn't shown. */
export function lookOf(element) {
  if ( !element?.isConnected || !element.getClientRects().length ) return null;
  const style = getComputedStyle(element);
  return Object.fromEntries(LOOK.map(property => [property, style[property]]));
}

/**
 * Play a redrawn control from its old copy's look to its own, as a transition would.
 * The end is left to the element's own style, so it can start before the copy is put in.
 */
export function reshape(element, from) {
  if ( !from || still() ) return;
  if ( element.isConnected ) {
    const to = lookOf(element);
    if ( !to || LOOK.every(property => from[property] === to[property]) ) return;
  }
  element.animate([{ ...from, offset: 0 }], RESHAPING);
}

/** How far each element sits from its box's end (inline-end edge, in px); null where either isn't shown. */
export function endOffsetsOf(elements, boxOf) {
  return elements.map(element => {
    const box = boxOf(element);
    if ( !element.getClientRects().length || !box?.getClientRects().length ) return null;
    return box.getBoundingClientRect().right - element.getBoundingClientRect().right;
  });
}

/**
 * Glide each element from where its old copy sat in its box to where it sits now (FLIP), as a redraw
 * moves it: a damage's types when its "Roll" goes and when its total lands. Returns where they sit now.
 */
export function glideFrom(elements, boxOf, was) {
  const now = endOffsetsOf(elements, boxOf);
  if ( !was || still() ) return now;
  elements.forEach((element, i) => {
    const shift = (was[i] == null) || (now[i] == null) ? 0 : now[i] - was[i];
    if ( Math.abs(shift) < 0.5 ) return;
    element.animate([{ translate: `${shift}px 0` }, { translate: "0 0" }], FOLDING);
  });
  return now;
}

/**
 * Grow a control into the container it opens, from the width it had (M3 container transform): a "+" into the
 * field it becomes. Clipped while it grows, its content held to the end, so its trailing icon stays in view.
 */
export function growFrom(element, width) {
  if ( still() || !width ) return;
  const to = element.getBoundingClientRect().width;
  if ( Math.abs(to - width) < 1 ) return;
  element.style.overflow = "hidden";
  const animation = element.animate([{ inlineSize: `${width}px` }, { inlineSize: `${to}px` }], FOLDING);
  animation.finished.catch(() => {}).finally(() => element.style.removeProperty("overflow"));
}

/** The reverse: shrink a container back to the control it came from; resolves when done (at once, without motion). */
export function shrinkTo(element, width) {
  if ( still() || !element.isConnected ) return Promise.resolve();
  const from = element.getBoundingClientRect().width;
  element.style.overflow = "hidden";
  return element.animate([{ inlineSize: `${from}px` }, { inlineSize: `${width}px` }], { ...FOLDING, fill: "forwards" })
    .finished.catch(() => {});
}

/** Turn an icon between two angles, as M3 morphs a "+" into a "×"; its rest angle is its own style's. */
export function turn(icon, from, to) {
  if ( still() || !icon ) return;
  icon.animate([{ rotate: from }, { rotate: to }], FOLDING);
}

/** Run a task once an element is in the document (a card is filled before it joins the log); gives up after a few frames. */
export function whenShown(element, task, frames = 10) {
  const step = left => requestAnimationFrame(() => {
    if ( element.isConnected ) task();
    else if ( left ) step(left - 1);
  });
  step(frames);
}

/** Bring a button in beside another in a two-column grid (Undo all beside Apply), its column opening from nothing. */
export function enterBeside(grid, button) {
  if ( still() ) return;
  const { columnGap } = getComputedStyle(grid);
  const width = button.getBoundingClientRect().width;
  grid.animate([
    { gridTemplateColumns: "minmax(0, 1fr) 0px", columnGap: "0px" },
    { gridTemplateColumns: `minmax(0, 1fr) ${width}px`, columnGap }
  ], ENTERING);
  button.animate([{ opacity: 0, scale: "0.6" }, { opacity: 1, scale: "1" }], ENTERING);
}

/**
 * Fold or open a list (`change` redraws it in place), each target gliding between row and pill (FLIP).
 * Only transforms and clipping animate: animating sizes would reflow the wrapping pills.
 */
export function morph(list, change) {
  if ( still() ) return change();
  const items = [...list.querySelectorAll("[data-key]")];
  // Relative to the list, not the screen: the chat log scrolls meanwhile to keep the caption in place.
  const within = (item, box) => {
    const r = item.getBoundingClientRect();
    const v = item.querySelector(".steady-rolls-avatar")?.getBoundingClientRect() ?? r;
    return {
      x: r.left - box.left, y: r.top - box.top, width: r.width, height: r.height,
      cx: v.left + (v.width / 2) - box.left, cy: v.top + (v.height / 2) - box.top
    };
  };
  const parts = (item, box) => MORPH_PARTS.map(([selector, measured, scales]) => {
    const el = item.querySelector(selector);
    // The first one shown: a folded pill's effects are its own stack, a row's are its toggles.
    const inner = el && (measured ? [...el.querySelectorAll(measured)].find(n => n.getClientRects().length) : el);
    const r = inner?.getBoundingClientRect();
    if ( !r?.width || (el.checkVisibility?.() === false) ) return null;
    const size = (scales === "font") ? parseFloat(getComputedStyle(inner).fontSize) : r.height;
    return { el, cx: r.left + (r.width / 2) - box.left, cy: r.top + (r.height / 2) - box.top, size };
  });
  const origin = list.getBoundingClientRect();
  const before = new Map(items.map(item => [item, { ...within(item, origin), parts: parts(item, origin) }]));
  change();
  // Measure before anything moves: a started animation moves what is measured after it.
  const after = list.getBoundingClientRect();
  const now = new Map(items.map(item => [item, { ...within(item, after), parts: parts(item, after) }]));
  list.style.overflow = "clip";
  list.animate([{ blockSize: `${origin.height}px` }, { blockSize: `${after.height}px` }], FOLDING)
    .finished.catch(() => {}).then(() => list.style.removeProperty("overflow"));
  for ( const item of items ) {
    const [a, b] = [before.get(item), now.get(item)];
    if ( !a.width || !b.width ) continue;
    // Aligned by avatar, not box: by box, a folding pill rose into the caption and then fell.
    const [dx, dy] = [a.cx - b.cx, a.cy - b.cy];
    const from = { translate: `${dx}px ${dy}px` };
    const to = { translate: "0 0" };
    // A pill opening: the row is laid out at once and revealed from where the pill's box was.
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
      // Less its item's move, which already carries it.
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
