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

/** Keys of the tokens or actors that rolled a card's save. */
export function rolledOn(card) {
  return new Set(card.getAssociatedRolls("save").map(rollerOf));
}

/** A value not known yet holds its place: an hourglass before it is rolled, a tumbling die while it rolls. */
export const PENDING = '<i class="fa-solid fa-hourglass-half" inert></i>';
export const ROLLING = '<i class="fa-solid fa-dice-d20 steady-rolls-spinner" inert></i>';

/** Tasks under way, by key. */
const turns = new Map();

/** Run a task after the others of its key: changes to one document made one at a time, none lost. */
export function inTurn(key, task) {
  const next = (turns.get(key) ?? Promise.resolve()).then(task);
  const last = next.catch(() => {}).finally(() => { if ( turns.get(key) === last ) turns.delete(key); });
  turns.set(key, last);
  return next;
}

/** An element with its class and properties. */
export function element(tag, className, properties = {}) {
  return Object.assign(document.createElement(tag), { className, ...properties });
}

/** An icon that says something, named in its tooltip and to screen readers. */
export function badge(icon, label, className) {
  const span = element("span", className, { ariaLabel: label, role: "img" });
  span.dataset.tooltip = "";
  span.innerHTML = `<i class="fa-solid ${icon}" inert></i>`;
  return span;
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
