/**
 * Death saves: dnd5e applies their result to the actor and keeps the tally only there. Each card
 * records its tally and the counts before it, so a switch, reroll or Legendary Resistance can
 * apply its result again.
 */
import { MODULE_ID, newestOf } from "./common.mjs";
import { redraw } from "./redraw.mjs";

/** Tallies and counts held between the roll and its message's flags. */
const pending = new WeakMap();

/** dnd5e.rollDeathSaveV2: capture the counts before this save and the tally after it. */
export function onRollDeathSave(rolls, { subject, updates = {}, outcome } = {}) {
  const message = rolls?.[0]?.parent;
  const death = subject?.system.attributes?.death;
  if ( !message || !death ) return;
  const before = { success: death.success ?? 0, failure: death.failure ?? 0, hp: subject.system.attributes.hp?.value ?? 0 };
  pending.set(message, { death: tallyOf(before, updates, outcome), before });
}

/** dnd5e.postRollDeathSave: record them on the message (runs on the roller's client only). */
export function onPostRollDeathSave(rolls, { message } = {}) {
  const flags = message && pending.get(message);
  if ( !flags ) return;
  pending.delete(message);
  return message.update({ [`flags.${MODULE_ID}`]: flags });
}

/** The tally shown after `updates`: dnd5e resets both counts when they end, so an end shows its three. */
function tallyOf(death, updates, outcome) {
  const now = field => updates[`system.attributes.death.${field}`] ?? death[field] ?? 0;
  if ( (outcome === "stable") || (outcome === "revive") ) return { success: 3, failure: death.failure ?? 0 };
  if ( outcome === "death" ) return { success: death.success ?? 0, failure: 3 };
  return { success: now("success"), failure: now("failure") };
}

/** A creature's newest death save but `except`: only the newest one's result is still the actor's. */
function newestDeath(speaker, except = null) {
  return newestOf(speaker, m => (m.type === "save") && (m.system.type === "death"), except);
}

/** Whether a death save's rolls can still change: its counts before are known and nothing came after. */
export function changesDeath(message) {
  return !!message.getFlag(MODULE_ID, "before") && (newestDeath(message.speaker) === message);
}

/** createChatMessage, deleteChatMessage: the creature's previous death save locks, or unlocks. */
export function onDeathSave(message) {
  if ( (message.type !== "save") || (message.system.type !== "death") ) return;
  redraw(newestDeath(message.speaker, message), "a newer death save came or went");
}

/**
 * The actor and message updates that apply a death save's new roll from the counts before it.
 * @returns {{ actor: object, message: object }|null}
 */
export function deathChange(message, roll) {
  const before = message.getFlag(MODULE_ID, "before");
  if ( (message.system.type !== "death") || !before ) return null;
  const { outcome, updates } = dnd5e.dataModels.actor.AttributesFields.applyDeathSaveResult(before, {
    isSuccess: roll.total >= (roll.options.target ?? 10), isCritical: roll.isCritical, isFumble: roll.isFumble
  });
  const keys = { success: "system.attributes.death.success", failure: "system.attributes.death.failure", hp: "system.attributes.hp.value" };
  updates[keys.success] ??= before.success;
  updates[keys.failure] ??= before.failure;
  // A revive gave 1 hit point: switched away, take it back.
  if ( message.system.outcome === "revive" ) updates[keys.hp] ??= before.hp;
  const deltas = Object.entries(keys).filter(([, keyPath]) => keyPath in updates)
    .map(([field, keyPath]) => ({ keyPath, delta: updates[keyPath] - before[field] })).filter(d => d.delta);
  return {
    actor: updates,
    message: { "system.deltas": { actor: deltas }, "system.outcome": outcome ?? null, [`flags.${MODULE_ID}.death`]: tallyOf(before, updates, outcome) }
  };
}

/**
 * The updates resisting a death save makes, or undoing it: as dnd5e's resistSave, its failure turns
 * into a success; undone, the actor and card go back to the snapshot taken then.
 */
export function deathResist(message, actor, resisted) {
  const death = actor.system.attributes.death;
  if ( !resisted ) {
    const { success, failure, deltas, outcome, tally } = message.getFlag(MODULE_ID, "resisted") ?? {};
    if ( !tally ) return null;
    return {
      actor: { "system.attributes.death.success": success, "system.attributes.death.failure": failure },
      message: { "system.deltas": _replace(deltas), "system.outcome": outcome, [`flags.${MODULE_ID}.death`]: tally, [`flags.${MODULE_ID}.-=resisted`]: null }
    };
  }
  const prior = message.system.deltas?.actor?.find(d => d.keyPath === "system.attributes.death.failure")?.delta ?? 0;
  const failure = death.failure - prior;
  const { outcome, updates } = dnd5e.dataModels.actor.AttributesFields.applyDeathSaveResult({ failure, success: death.success }, { isSuccess: true });
  updates["system.attributes.death.failure"] ??= failure;
  const snapshot = { success: death.success, failure: death.failure, deltas: message.system.toObject().deltas,
    outcome: message.system.outcome ?? null, tally: message.getFlag(MODULE_ID, "death") };
  return {
    actor: updates,
    message: { "system.outcome": outcome, "system.deltas": _replace(dnd5e.dataModels.chatMessage.fields.ActorDeltasField.getDeltas(actor, { actor: updates, item: [] })),
      [`flags.${MODULE_ID}.death`]: tallyOf({ success: death.success, failure }, updates, outcome),
      [`flags.${MODULE_ID}.resisted`]: snapshot }
  };
}
