/**
 * Cards drawn again: the only way the module redraws a chat card, and the one place that decides
 * which changes to the world redraw which cards.
 *
 * Scheduling: one change in Foundry fires several hooks (an actor, its token, its effects); the
 * redraws asked for while handling them are gathered, and each card is drawn once, after them.
 * With `CONFIG.debug["steady-rolls"] = true`, each redraw is logged with why: the first place to
 * look when the chat log stutters.
 *
 * Dependencies: a target's row or pill declares what it shows of its actor (declare, from
 * list.mjs), in the words of SHOWN and two keyed ones:
 * - `record:<damage id>`: what that damage gave it (applied.mjs), its amount given and its gold;
 * - `given:<card id>`: that card's effects it has.
 * A change to an actor, or to an item or effect in it, redraws only the cards whose rows show what
 * changed: a Legendary Resistance spent, a spell slot used or an effect's duration ticking redraws
 * nothing. Something new drawn from an actor gets its word here, and is declared where it is drawn.
 */
import { MODULE_ID } from "./common.mjs";

/* -------------------------------------------- */
/*  Scheduling                                  */
/* -------------------------------------------- */

/** Cards to draw again, by id, with why. */
const queued = new Map();

/** Batches under way (holding): while any runs, the queue waits. */
let held = 0;

/** Draw the queued cards, each once. */
const flush = foundry.utils.debounce(() => {
  if ( held ) return;
  const cards = [...queued];
  queued.clear();
  for ( const [id, why] of cards ) {
    const message = game.messages.get(id);
    if ( !message ) continue;
    if ( CONFIG.debug?.[MODULE_ID] ) console.debug(`${MODULE_ID} | redraw ${id}: ${[...why].join("; ")}`);
    ui.chat?.updateMessage(message);
  }
}, 0);

/**
 * Run a batch of changes (an Apply to every target, an Undo all), the cards they touch drawn once
 * after it, not after each change (each target's update would draw them again).
 */
export async function holding(task) {
  held++;
  try { return await task(); }
  finally {
    held--;
    if ( !held ) flush();
  }
}

/**
 * Draw a card again, once, after the change being handled.
 * @param {ChatMessage5e} message
 * @param {string} why  For the debug log.
 */
export function redraw(message, why) {
  if ( !message?.id ) return;
  let reasons = queued.get(message.id);
  if ( !reasons ) queued.set(message.id, reasons = new Set());
  reasons.add(why);
  flush();
}

/* -------------------------------------------- */
/*  What a list shows of an actor               */
/* -------------------------------------------- */

/**
 * What a target's row or pill can show of its actor, by the data it is drawn from (an actor's
 * path, or an effect's change key, by its start):
 * - amount: what it takes, by its defences (resistances, immunities, vulnerabilities, a damage threshold);
 * - ac: its armor class against an attack, and whether it changed since (armor.mjs);
 * - hp: the hit points the damage leaves it (the GM's drawer);
 * - access: the user's permission on it (row or pill, and its actions: access.mjs).
 */
export const SHOWN = {
  amount: ["system.traits", "system.attributes.hp.dt"],
  ac: ["system.attributes.ac", "system.abilities"],
  hp: ["system.attributes.hp"],
  access: ["ownership"]
};

/** A target's row or pill: the actor it shows (its uuid), and what of it (SHOWN's words, keyed ones). */
export function declare(element, actor, shows) {
  element.dataset.steadyRollsActor = actor?.uuid ?? "";
  element.dataset.steadyRollsShows = [...shows].join(" ");
}

/** A change's paths, dotted ("system.attributes.hp.value"). */
function pathsOf(diff, prefix = "") {
  if ( !diff || (typeof diff !== "object") || Array.isArray(diff) ) return prefix ? [prefix] : [];
  return Object.entries(diff).flatMap(([key, value]) => {
    const path = prefix ? `${prefix}.${key}` : key;
    return (value && (typeof value === "object") && !Array.isArray(value) && Object.keys(value).length) ? pathsOf(value, path) : [path];
  });
}

/** The words of SHOWN that paths touch: either one inside the other ("system.attributes" touches hp and ac). */
function wordsOf(paths) {
  const words = new Set();
  for ( const [word, starts] of Object.entries(SHOWN) ) {
    if ( paths.some(path => starts.some(start => path.startsWith(start) || start.startsWith(path))) ) words.add(word);
  }
  return words;
}

/** An effect's change keys. */
function keysOf(effect) {
  return (effect.system?.changes ?? effect.changes ?? []).map(change => change.key).filter(Boolean);
}

/** The actor an item or effect is in, if any (an effect on an item: the item's actor). */
function actorIn(document) {
  let parent = document?.parent;
  while ( parent && (parent.documentName !== "Actor") ) parent = parent.parent;
  return parent ?? null;
}

/** Redraw the cards whose rows or pills show this of the actor. */
function touch(actor, words, why) {
  if ( !actor?.uuid || !words.size ) return;
  const selector = `.message .steady-rolls-targets [data-steady-rolls-actor="${CSS.escape(actor.uuid)}"]`;
  for ( const element of document.querySelectorAll(selector) ) {
    const shown = (element.dataset.steadyRollsShows ?? "").split(" ").filter(word => words.has(word));
    if ( !shown.length ) continue;
    const host = game.messages.get(element.closest(".message[data-message-id]")?.dataset.messageId);
    if ( host ) redraw(host, `${actor.name} ${why}: ${shown.join(", ")}`);
  }
}

/** updateActor: what changed on it, and the damage records written or dropped (record:<id>). */
export function onActorChange(actor, diff) {
  const words = wordsOf(pathsOf(diff));
  const records = diff?.flags?.[MODULE_ID]?.applied;
  for ( const id of Object.keys(records ?? {}) ) words.add(`record:${id.replace(/^-=/, "")}`);
  touch(actor, words, "changed");
}

/**
 * create/update/deleteActiveEffect: what its changes touch, cover (dnd5e reads it from the actor's
 * statuses, not from changes: Actor5e#coverBonus, its AC), and, given by a card, that card's
 * effects. Updated, only if what it does changed (its changes, statuses, enabled or not): not its duration.
 */
export function onEffectChange(effect, diff = null) {
  const actor = actorIn(effect);
  if ( !actor ) return;
  if ( diff && !pathsOf(diff).some(path => /^(system\.changes|changes|statuses|disabled|transfer)/.test(path)) ) return;
  const words = wordsOf(keysOf(effect));
  if ( [...(effect.statuses ?? [])].some(status => status.startsWith("cover")) ) words.add("ac");
  const card = effect.system?.origin?.message;
  if ( card ) words.add(`given:${card.split(".").pop()}`);
  touch(actor, words, `effect ${effect.name}`);
}

/**
 * create/update/deleteItem: armor (equipment) for AC, and what its effects on the actor touch.
 * Updated, only if worn or not, its armor, or its effects changed: not its uses.
 */
export function onItemChange(item, diff = null) {
  const actor = actorIn(item);
  if ( !actor ) return;
  if ( diff && !pathsOf(diff).some(path => /^(system\.(equipped|attuned|armor|type)|effects)/.test(path)) ) return;
  const words = wordsOf(item.effects?.filter(e => e.transfer).flatMap(keysOf) ?? []);
  if ( item.type === "equipment" ) words.add("ac");
  touch(actor, words, `item ${item.name}`);
}
