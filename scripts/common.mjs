/** Names and checks shared by the module's scripts. */
export const MODULE_ID = "steady-rolls";
export const TEMPLATES = `modules/${MODULE_ID}/templates`;

export const DAMAGE_TYPES = new Set(["damage", "healing"]);

/** Whether dnd5e folds rolls into their card: the module's cards and target lists build on it. */
export function summariesOn() {
  return game.settings.get("dnd5e", "chatCardSummary");
}

export function isUsage(message) {
  return !!message?.system?.rendersSummaries;
}

/** Each targeted token's actor uuid, so a target whose token is deleted still finds its actor. */
const actorsOfTokens = new Map();

/** A target's key: its token's uuid, or its actor's without a token. */
export function targetKey(descriptor) {
  if ( descriptor.token && descriptor.actor ) actorsOfTokens.set(descriptor.token, descriptor.actor);
  return descriptor.token ?? descriptor.actor;
}

/** The usage card of a card: itself, or the card it came from; null without one. */
export function usageOf(message) {
  return isUsage(message) ? message : (message?.system?.origin ?? null);
}

/** Mirrors the condition of AttackActivity's Damage button. */
export function hasDamage(activity) {
  return !!activity?.damage?.parts?.length || !!activity?.item?.system.properties?.has("amm");
}

export function isSaveCard(card) {
  return isUsage(card) && (card.getAssociatedActivity?.()?.type === "save");
}

/** The key of whoever rolled a save: the token's uuid, or the actor's without one. */
export function rollerOf(save) {
  return save.getAssociatedToken()?.uuid ?? save.getAssociatedActor()?.uuid;
}

/** A save's outcome as dnd5e counts it ("success" includes Legendary Resistance's forceSuccess), or null without a DC. */
export function saveOutcome(save) {
  const [roll] = save.rolls;
  if ( roll?.isSuccess || save.system?.forceSuccess ) return "success";
  return roll?.isFailure ? "failure" : null;
}

export function rolledOn(card) {
  return new Set(card.getAssociatedRolls("save").map(rollerOf));
}


/**
 * A button's words naming whom it acts on ("Roll for Krusk, Zanna"): up to three names, else two and a count after
 * them ("+3"). The words cut with "…" when too long (CSS) and the count never does, so a narrow button still says how many.
 * @param {string} key  A string taking {names}.
 */
export function namesLabel(key, names) {
  const few = names.length <= 3;
  const nodes = [element("span", "steady-rolls-for", { textContent: format(key, { names: (few ? names : names.slice(0, 2)).join(", ") }) })];
  if ( !few ) nodes.push(element("span", "steady-rolls-count", { textContent: `+${names.length - 2}` }));
  return nodes;
}

const turns = new Map();

/**
 * Run a button's task once at a time, as a loading button (Primer's): aria-disabled, so it keeps focus (disabled
 * would drop it), further clicks ignored here (aria-disabled doesn't stop them), and its look kept (busy, the CSS
 * leaves out of the disabled look): a grey flash came and went before the redraw.
 */
export async function whileBusy(button, task) {
  if ( isBusy(button) ) return;
  const was = button.getAttribute("aria-disabled");
  button.dataset.steadyRollsBusy = "";
  button.setAttribute("aria-disabled", "true");
  try { return await task(); }
  finally {
    delete button.dataset.steadyRollsBusy;
    if ( was === null ) button.removeAttribute("aria-disabled");
    else button.setAttribute("aria-disabled", was);
  }
}

/** Whether a button is working on a click (whileBusy), not disabled for a reason. */
export function isBusy(button) {
  return "steadyRollsBusy" in button.dataset;
}

/** Run a task after the others of its key, so changes to one document don't overwrite each other. */
export function inTurn(key, task) {
  const next = (turns.get(key) ?? Promise.resolve()).then(task);
  const last = next.catch(() => {}).finally(() => { if ( turns.get(key) === last ) turns.delete(key); });
  turns.set(key, last);
  return next;
}

/** A message's elements inside `root`, not those of rolls folded into it: their nearest summary is `summary` (null: none). */
export function ownIn(root, selector, summary = null) {
  return [...root.querySelectorAll(selector)].filter(el => el.closest(".card-summary") === summary);
}

/** Damage type hues (OKLCH); lightness and chroma come from the theme (--sr-dmg-l, --sr-dmg-c). */
const TYPE_HUES = {
  fire: 45, radiant: 75, acid: 122, poison: 148, necrotic: 178, cold: 225, lightning: 255, thunder: 280, psychic: 325,
  force: 12, bludgeoning: [260, 0.02], piercing: [260, 0.02], slashing: [260, 0.02]
};

/** A damage type's icon colour as an inline style (--sr-type); healing uses dnd5e's colour toned toward the text. */
export function typeStyle(key, color = null) {
  const hue = TYPE_HUES[key];
  if ( hue === undefined ) return color ? `--sr-type: color-mix(in oklab, ${color} 30%, var(--color-text-primary))` : "";
  const [h, chroma] = [hue].flat();
  return `--sr-type: oklch(var(--sr-dmg-l) ${chroma ?? "var(--sr-dmg-c)"} ${h})`;
}

/** Take one of dnd5e's button groups out of a card's context, and drop the groups once empty. */
export function dropGroup(context, action) {
  delete context.buttonGroups?.[action];
  if ( foundry.utils.isEmpty(context.buttonGroups ?? {}) ) delete context.buttonGroups;
}

/** A damage's tag icon: healing, magical or mundane. */
export function tagIcon(healing, properties) {
  return healing ? "fa-heart" : (properties?.has("mgc") ? "fa-sparkle" : "fa-burst");
}

export function element(tag, className, properties = {}) {
  return Object.assign(document.createElement(tag), { className, ...properties });
}

/** Name a node for screen readers, with the same tooltip (Foundry shows the label for an empty tooltip). */
export function labelled(node, label) {
  node.ariaLabel = label;
  node.dataset.tooltip = "";
  return node;
}

/** The module's icons by role, shared by scripts (glyph) and templates ({{{ steady-rolls-icon "pending" }}}). */
export const ICONS = {
  die: "fa-light fa-dice-d20",
  d6: "fa-light fa-dice-d6",
  rolling: "fa-light fa-dice-d20 steady-rolls-spinner",
  pending: "fa-solid fa-hourglass-half",
  undo: "fa-solid fa-clock-rotate-left",
  apply: "fa-regular fa-reply fa-flip-horizontal",
  applyAll: "fa-regular fa-reply-all fa-flip-horizontal",
  chevron: "fa-solid fa-chevron-down",
  resist: "fa-solid fa-dragon",
  auto: "fa-solid fa-bolt-auto",
  d20Face: "fa-fw fa-solid fa-hexagon fa-rotate-90"
};

const FA_STYLE = /\bfa-(solid|regular|light|thin|duotone|brands)\b/;

/** An icon by ICONS role or Font Awesome classes (solid unless named); with `label`, named for tooltip and screen readers. */
export function glyph(name, { className = "", label = null } = {}) {
  const classes = ICONS[name] ?? (FA_STYLE.test(name) ? name : `fa-solid ${name}`);
  const icon = element("i", [classes, className].filter(Boolean).join(" "));
  if ( label ) return labelled(Object.assign(icon, { role: "img" }), label);
  icon.inert = true;
  return icon;
}

export function badge(icon, label, className) {
  const span = labelled(element("span", className, { role: "img" }), label);
  span.append(glyph(icon));
  return span;
}

/**
 * Set what a target gets (its amount, an effect, the whole target) to a state the styles follow.
 * Selection is aria-pressed, never this. Null clears it.
 * @param {"waiting"|"apply"|"applied"|"nothing"|null} state
 */
export function setState(node, state) {
  if ( state ) node.dataset.steadyRollsState = state;
  else delete node.dataset.steadyRollsState;
  return node;
}

/** Run a task, logging a failure ("Could not undo") instead of throwing, so one failure stops no other. */
export async function attempt(what, task) {
  try { return await task(); }
  catch(err) { console.error(`${MODULE_ID} | Could not ${what}`, err); }
}

/**
 * The actor a target's key stands for; null if it no longer exists. A deleted token falls back to
 * its actor, as dnd5e's TargetsField.resolve does; an unlinked token's actor went with it.
 */
export function actorOf(key) {
  const fallback = actorsOfTokens.get(key);
  const document = fromUuidSync(key, { strict: false }) ?? (fallback ? fromUuidSync(fallback, { strict: false }) : null);
  return document?.actor ?? ((document?.documentName === "Actor") ? document : null);
}

/** Per-message state kept across redraws (an open drawer, choices), gone with the message. */
const memos = new WeakMap();

/** The newest message of `speaker`'s token (or actor) that `matches`, but `except`. */
export function newestOf({ actor, token }, matches, except = null) {
  const messages = game.messages.contents;
  for ( let i = messages.length - 1; i >= 0; i-- ) {
    const m = messages[i];
    if ( (m !== except) && (m.speaker.actor === actor) && (m.speaker.token === token) && matches(m) ) return m;
  }
  return null;
}

/** A message's memo object; each module keeps its own fields in it. */
export function memoOf(message) {
  let memo = memos.get(message);
  if ( !memo ) memos.set(message, memo = {});
  return memo;
}

export function named(Subclass, Base) {
  const name = Base.name.startsWith("SteadyRolls") ? Base.name : `SteadyRolls${Base.name}`;
  Object.defineProperty(Subclass, "name", { value: name });
  return Subclass;
}

/**
 * Open or close a breakdown or drawer. Not `hidden`: Foundry hides it with an !important rule
 * no transition can follow. Closed, it is zero-height and inert.
 */
export function setOpen(element, open) {
  element.toggleAttribute("data-steady-rolls-closed", !open);
  element.inert = !open;
}

export function isOpen(element) {
  return !element.hasAttribute("data-steady-rolls-closed");
}

export const localize = key => game.i18n.localize(key);

export const format = (key, data) => game.i18n.format(key, data);

export function quiet(icon, label, className) {
  const button = labelled(element("button", `steady-rolls-quiet ${className}`, { type: "button" }), label);
  button.append(glyph(icon));
  return button;
}

export function icon(src) {
  const svg = document.createElement("dnd5e-icon");
  svg.setAttribute("src", src);
  svg.inert = true;
  return svg;
}
