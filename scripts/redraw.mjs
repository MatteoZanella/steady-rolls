/**
 * The only way the module redraws chat cards, and which world changes redraw which cards. Redraws are
 * batched across a change's hooks; set `CONFIG.debug["steady-rolls"] = true` to log each with why.
 */
import { MODULE_ID } from "./common.mjs";

/* -------------------------------------------- */
/*  Scheduling                                  */
/* -------------------------------------------- */

/** Cards to draw again, by id, with why. */
const queued = new Map();

/** Batches under way: while any runs, the queue waits. */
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

/** Run a batch of changes, drawing the cards they touch once after it rather than after each update. */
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
 * What a target's row or pill can show of its actor, by the data paths (or effect change keys) it is drawn
 * from. Rows also declare keyed words: `record:<damage id>` (what that damage gave) and `given:<card id>`.
 */
export const SHOWN = {
  amount: ["system.traits", "system.attributes.hp.dt"],
  ac: ["system.attributes.ac", "system.abilities"],
  hp: ["system.attributes.hp"],
  access: ["ownership"]
};

/** Declare the actor (by uuid) a row or pill shows, and which of SHOWN's words. */
export function declare(element, actor, shows) {
  element.dataset.steadyRollsActor = actor?.uuid ?? "";
  // An unlinked token's actor keeps its world actor's id, and takes its ownership from it.
  element.dataset.steadyRollsActorId = actor?.id ?? "";
  element.dataset.steadyRollsShows = [...shows].join(" ");
}

/** A change's dotted paths ("system.attributes.hp.value"). */
function pathsOf(diff, prefix = "") {
  if ( !diff || (typeof diff !== "object") || Array.isArray(diff) ) return prefix ? [prefix] : [];
  return Object.entries(diff).flatMap(([key, value]) => {
    const path = prefix ? `${prefix}.${key}` : key;
    return (value && (typeof value === "object") && !Array.isArray(value) && Object.keys(value).length) ? pathsOf(value, path) : [path];
  });
}

/** The words of SHOWN that paths touch, either path inside the other ("system.attributes" touches hp and ac). */
function wordsOf(paths) {
  const words = new Set();
  for ( const [word, starts] of Object.entries(SHOWN) ) {
    if ( paths.some(path => starts.some(start => path.startsWith(start) || start.startsWith(path))) ) words.add(word);
  }
  return words;
}

function keysOf(effect) {
  return (effect.system?.changes ?? effect.changes ?? []).map(change => change.key).filter(Boolean);
}

/** The actor an item or effect is in, if any (through the item for an item's effect). */
function actorIn(document) {
  let parent = document?.parent;
  while ( parent && (parent.documentName !== "Actor") ) parent = parent.parent;
  return parent ?? null;
}

/** Redraw the cards whose rows or pills show this of the actor. */
function touch(actor, words, why) {
  if ( !actor?.uuid || !words.size ) return;
  const byUuid = `[data-steady-rolls-actor="${CSS.escape(actor.uuid)}"]`;
  // A world actor's ownership is its unlinked tokens' too.
  const byId = (!actor.isToken && words.has("access")) ? `, [data-steady-rolls-actor-id="${CSS.escape(actor.id)}"]` : "";
  const selector = `.message .steady-rolls-targets :is(${byUuid}${byId})`;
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
 * A token hidden or revealed: players' lists leave hidden targets out (access.mjs seesTarget), so the cards with a
 * list are drawn again. Rare (a GM's toggle), so all of them rather than finding those that target it.
 */
export function onTokenChange(token, diff) {
  if ( game.user.isGM || !("hidden" in (diff ?? {})) ) return;
  for ( const element of document.querySelectorAll(".chat-log .message[data-message-id]:has(.steady-rolls-targets)") ) {
    redraw(game.messages.get(element.dataset.messageId), `${token.name} ${diff.hidden ? "hidden" : "revealed"}`);
  }
}

/**
 * Effect changes. Cover is read from statuses, not changes (Actor5e#coverBonus); updates
 * only count when what the effect does changed, not its duration.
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

/** Item changes: worn armor for AC and the item's effects; updates to uses don't count. */
export function onItemChange(item, diff = null) {
  const actor = actorIn(item);
  if ( !actor ) return;
  if ( diff && !pathsOf(diff).some(path => /^(system\.(equipped|attuned|armor|type)|effects)/.test(path)) ) return;
  const words = wordsOf(item.effects?.filter(e => e.transfer).flatMap(keysOf) ?? []);
  if ( item.type === "equipment" ) words.add("ac");
  touch(actor, words, `item ${item.name}`);
}
