/** Names and checks shared by the module's scripts. */
export const MODULE_ID = "steady-rolls";
export const TEMPLATES = `modules/${MODULE_ID}/templates`;

/** Message types of a damage roll. */
export const DAMAGE_TYPES = new Set(["damage", "healing"]);

/** Whether dnd5e folds rolls into their card: what the module's cards and target lists build on. */
export function summariesOn() {
  return game.settings.get("dnd5e", "chatCardSummary");
}

/** Whether a message is a usage card, which shows its rolls as summaries. */
export function isUsage(message) {
  return !!message?.system?.rendersSummaries;
}

/** A target's key, as its row has it: its token's uuid, or its actor's without a token. */
export function targetKey(descriptor) {
  return descriptor.token ?? descriptor.actor;
}

/** The usage card of a card: itself, or the card it came from (a roll's, a strike card's origin); null without one. */
export function usageOf(message) {
  return isUsage(message) ? message : (message?.system?.origin ?? null);
}

/** Whether an activity has damage to roll: the condition of AttackActivity's Damage button. */
export function hasDamage(activity) {
  return !!activity?.damage?.parts?.length || !!activity?.item?.system.properties?.has("amm");
}

/** Whether a card is a save activity's usage card, not one of its saves or damage rolls. */
export function isSaveCard(card) {
  return isUsage(card) && (card.getAssociatedActivity?.()?.type === "save");
}

/** The key of the token, or actor, that rolled a save: the token's uuid, or the actor's without one. */
export function rollerOf(save) {
  return save.getAssociatedToken()?.uuid ?? save.getAssociatedActor()?.uuid;
}

/** A save's outcome, as dnd5e counts it: "success" (Legendary Resistance too: forceSuccess), "failure", or null without a DC. */
export function saveOutcome(save) {
  const [roll] = save.rolls;
  if ( roll?.isSuccess || save.system?.forceSuccess ) return "success";
  return roll?.isFailure ? "failure" : null;
}

/** Keys of the tokens or actors that rolled a card's save. */
export function rolledOn(card) {
  return new Set(card.getAssociatedRolls("save").map(rollerOf));
}

/** A value not known yet holds its place: an hourglass before it is rolled, a tumbling die while it rolls. */
export const PENDING = '<i class="fa-solid fa-hourglass-half" inert></i>';
export const ROLLING = '<i class="fa-solid fa-dice-d20 steady-rolls-spinner" inert></i>';

/** Names on a button, short: up to three, else two and how many more ("Goblin, Orc +3"); its label has them all. */
export function fewNames(names) {
  return (names.length <= 3) ? names.join(", ") : `${names.slice(0, 2).join(", ")} +${names.length - 2}`;
}

/** Tasks under way, by key (inTurn). */
const turns = new Map();

/** Run a task after the others of its key: changes to one document made one at a time, none lost. */
export function inTurn(key, task) {
  const next = (turns.get(key) ?? Promise.resolve()).then(task);
  const last = next.catch(() => {}).finally(() => { if ( turns.get(key) === last ) turns.delete(key); });
  turns.set(key, last);
  return next;
}

/**
 * A message's own elements inside `root`, not those of rolls folded into it: those whose nearest
 * summary is `own` (the message's summary in its card; null for a message drawn on its own).
 */
export function ownIn(root, selector, own = null) {
  return [...root.querySelectorAll(selector)].filter(el => el.closest(".card-summary") === own);
}

/**
 * Damage types' hues (OKLCH), one per type, each told apart around the wheel; lightness and chroma
 * are the theme's (CSS --sr-dmg-l, --sr-dmg-c). Physical types near grey, a hint of cool.
 */
const TYPE_HUES = {
  fire: 45, radiant: 75, acid: 122, poison: 148, necrotic: 178, cold: 225, lightning: 255, thunder: 280, psychic: 325,
  force: 12, bludgeoning: [260, 0.02], piercing: [260, 0.02], slashing: [260, 0.02]
};

/**
 * A damage type's icon colour, as an inline style (--sr-type, the icon's fill): its hue (TYPE_HUES) at
 * the theme's lightness and chroma; else (healing) its dnd5e colour toned toward the text.
 */
export function typeStyle(key, color = null) {
  const hue = TYPE_HUES[key];
  if ( hue === undefined ) return color ? `--sr-type: color-mix(in oklab, ${color} 30%, var(--color-text-primary))` : "";
  const [h, chroma] = [hue].flat();
  return `--sr-type: oklch(var(--sr-dmg-l) ${chroma ?? "var(--sr-dmg-c)"} ${h})`;
}

/** Take one of dnd5e's button groups out of a card's context (drawn elsewhere), and the groups once none is left. */
export function dropGroup(context, action) {
  delete context.buttonGroups?.[action];
  if ( foundry.utils.isEmpty(context.buttonGroups ?? {}) ) delete context.buttonGroups;
}

/** A damage's tag icon, from its properties (rolled, or its item's before the roll): healing, magical or mundane. */
export function tagIcon(healing, properties) {
  return healing ? "fa-heart" : (properties?.has("mgc") ? "fa-sparkle" : "fa-burst");
}

/** An element with its class and properties. */
export function element(tag, className, properties = {}) {
  return Object.assign(document.createElement(tag), { className, ...properties });
}

/** A node named for screen readers, its tooltip the same name (Foundry shows the label for an empty tooltip). */
export function labelled(node, label) {
  node.ariaLabel = label;
  node.dataset.tooltip = "";
  return node;
}

/** An icon that says something, named in its tooltip and to screen readers. */
export function badge(icon, label, className) {
  const span = labelled(element("span", className, { role: "img" }), label);
  span.innerHTML = `<i class="fa-solid ${icon}" inert></i>`;
  return span;
}

/**
 * The state of what a target gets, in a target list (list.mjs: its amount, each effect, the target
 * as a whole), one attribute its look follows (styles: "the four states"):
 * - "waiting": its outcome not known yet;
 * - "apply": Apply will give it;
 * - "applied": given (gold);
 * - "nothing": nothing to apply (0, an effect left out: grey; never gold).
 * Selection (a toggle on) is aria-pressed, never this. Null clears it.
 * @param {HTMLElement} node
 * @param {"waiting"|"apply"|"applied"|"nothing"|null} state
 */
export function setState(node, state) {
  if ( state ) node.dataset.steadyRollsState = state;
  else delete node.dataset.steadyRollsState;
  return node;
}

/** Run a task, logging what it couldn't do ("Could not undo") instead of throwing: one failure stops no other. */
export async function attempt(what, task) {
  try { return await task(); }
  catch(err) { console.error(`${MODULE_ID} | Could not ${what}`, err); }
}

/** The actor a target's key stands for: its token's, or the actor itself; null if neither exists. */
export function actorOf(key) {
  const document = fromUuidSync(key, { strict: false });
  return document?.actor ?? ((document?.documentName === "Actor") ? document : null);
}

/** What is remembered of each message while it is in the log (a list's open drawer, choices): kept across redraws, gone with it. */
const memos = new WeakMap();

/** A message's memory (memos): an object each module keeps its own fields in. */
export function memoOf(message) {
  let memo = memos.get(message);
  if ( !memo ) memos.set(message, memo = {});
  return memo;
}

/** Name a subclass after its base, for readable stacks and class names. */
export function named(Subclass, Base) {
  const name = Base.name.startsWith("SteadyRolls") ? Base.name : `SteadyRolls${Base.name}`;
  Object.defineProperty(Subclass, "name", { value: name });
  return Subclass;
}

/**
 * Open or close a breakdown or drawer. Not `hidden`: Foundry hides it with an !important rule in a
 * layer, which no transition can follow; closed (`data-steady-rolls-closed`), it is laid out at no
 * height by CSS, and inert, so the keyboard and screen readers skip it.
 */
export function setOpen(element, open) {
  element.toggleAttribute("data-steady-rolls-closed", !open);
  element.inert = !open;
}

/** Whether a breakdown or drawer is open (setOpen). */
export function isOpen(element) {
  return !element.hasAttribute("data-steady-rolls-closed");
}

/** A string of the module's or dnd5e's, localized. */
export const localize = key => game.i18n.localize(key);

/** A string of the module's or dnd5e's, localized with its data. */
export const format = (key, data) => game.i18n.format(key, data);

/** A quiet icon button, named by its tooltip. */
export function quiet(icon, label, className) {
  const button = labelled(element("button", `steady-rolls-quiet ${className}`, { type: "button" }), label);
  button.innerHTML = `<i class="fa-solid ${icon}" inert></i>`;
  return button;
}

/** One of dnd5e's icons (an SVG path). */
export function icon(src) {
  const svg = document.createElement("dnd5e-icon");
  svg.setAttribute("src", src);
  svg.inert = true;
  return svg;
}
