/**
 * Records of the damage each card applied, kept on the actor (`flags.steady-rolls.applied.<card id>`)
 * so whoever may damage the actor may write it; read by the target list to show and undo.
 */
import { MODULE_ID } from "./common.mjs";

const HP = "system.attributes.hp";

const recordOf = id => `flags.${MODULE_ID}.applied.${id}`;

/** Deletions (_del) for records of cards no longer in the chat log, to merge into an actor update. */
function pruned(actor) {
  const ids = Object.keys(actor.getFlag(MODULE_ID, "applied") ?? {}).filter(id => !game.messages.has(id));
  return Object.fromEntries(ids.map(id => [recordOf(id), _del]));
}

/**
 * @returns {{ amount: number, hp: { value: number, temp: number, tempmax: number }, choices?: object, by?: string }[]}
 *   `by`: the user who applied it (none on records older than it).
 */
export function appliedTo(message, actor) {
  return (message && actor?.getFlag(MODULE_ID, `applied.${message.id}`)) || [];
}

/** dnd5e.preApplyDamage: written into dnd5e's own update, so a cancelled application leaves no record. */
export function onPreApplyDamage(actor, amount, updates, options = {}) {
  const message = options.origin ?? options.originatingMessage;
  if ( !game.messages.has(message?.id) ) return;
  const hp = actor.system.attributes.hp;
  const source = actor.system._source.attributes.hp;
  const change = {
    value: (updates[`${HP}.value`] ?? hp.value) - hp.value,
    temp: (updates[`${HP}.temp`] ?? hp.temp) - hp.temp,
    tempmax: (updates[`${HP}.tempmax`] ?? source.tempmax) - source.tempmax
  };
  // Temporary hit points granted count as an application of no amount.
  if ( !(amount || change.temp || change.tempmax) ) return;
  const entry = { amount, hp: change, by: game.user.id, ...(options[MODULE_ID] ? { choices: options[MODULE_ID] } : {}) };
  Object.assign(updates, pruned(actor), { [recordOf(message.id)]: [...appliedTo(message, actor), entry] });
}

/**
 * Take back each recorded hit-point change (not reset), so later changes to the actor stay.
 * HP lost by undoing healing is not damage, hence no concentration check.
 */
export async function undoDamage(message, actor) {
  const entries = appliedTo(message, actor);
  if ( !entries.length ) return;
  const total = field => entries.reduce((sum, e) => sum + (e.hp?.[field] ?? 0), 0);
  const hp = actor.system.attributes.hp;
  const tempmax = (actor.system._source.attributes.hp.tempmax ?? 0) - total("tempmax");
  // dnd5e's hp.max leaves out the temporary maximum: the ceiling is both, as they will be.
  await actor.update({
    [`${HP}.value`]: Math.clamp(hp.value - total("value"), 0, Math.max(hp.max + tempmax, 0)),
    [`${HP}.temp`]: Math.max(hp.temp - total("temp"), 0),
    [`${HP}.tempmax`]: tempmax,
    ...pruned(actor),
    [recordOf(message.id)]: _del
  }, { dnd5e: { concentrationCheck: false } });
}

