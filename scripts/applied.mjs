/**
 * Damage applied from a damage card is recorded on the actor it was applied to, in the same
 * update as its hit points: `flags.steady-rolls.applied.<card id>`, [{ amount, hp: { value, temp,
 * tempmax }, choices? }], one entry per application. Whoever may apply damage to an actor may write
 * it there, a GM connected or not (a card can only be changed by its author and the GM). `hp` is
 * how much each hit-point field changed; `choices`, what was set by hand in the card's target list,
 * which it applied from (list.mjs `options[MODULE_ID]`). The list shows it, and undoes it: the
 * changes are taken back, so whatever happened to the actor since stays.
 *
 * The records of cards deleted since (a cleared chat log) are dropped whenever an actor's record is
 * written, applied or undone (pruned), in the same update. An actor never written again keeps
 * them: harmless (a record is read by its card's id, never reused), small, and gone with the actor.
 */
import { MODULE_ID } from "./common.mjs";

const HP = "system.attributes.hp";

/** A card's record on an actor: the key under its flags. */
const recordOf = id => `flags.${MODULE_ID}.applied.${id}`;

/** The records on an actor of cards deleted since, dropped (_del), to add to its update. */
function pruned(actor) {
  const ids = Object.keys(actor.getFlag(MODULE_ID, "applied") ?? {}).filter(id => !game.messages.has(id));
  return Object.fromEntries(ids.map(id => [recordOf(id), _del]));
}

/** What a damage card applied to an actor, as recorded on it. */
export function appliedTo(message, actor) {
  return (message && actor?.getFlag(MODULE_ID, `applied.${message.id}`)) || [];
}

/**
 * dnd5e.preApplyDamage: record the application in the actor's update dnd5e is about to make (so a
 * cancelled one leaves no record): how much each hit-point field changes, on the damage card it
 * came from (the list, or dnd5e's context menu). Records of cards deleted since are dropped.
 */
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
  // Temporary hit points granted are an application too, of no amount.
  if ( !(amount || change.temp || change.tempmax) ) return;
  const entry = { amount, hp: change, ...(options[MODULE_ID] ? { choices: options[MODULE_ID] } : {}) };
  Object.assign(updates, pruned(actor), { [recordOf(message.id)]: [...appliedTo(message, actor), entry] });
}

/**
 * Undo the damage a card did to an actor: take back each hit-point change and drop the record (and
 * those of cards deleted since), in one update. Hit points stay within 0 and the maximum. Hit
 * points lost by undoing healing are not damage: no concentration save (dnd5e's
 * `concentrationCheck` option).
 */
export async function undoDamage(message, actor) {
  const entries = appliedTo(message, actor);
  if ( !entries.length ) return;
  const total = field => entries.reduce((sum, e) => sum + (e.hp?.[field] ?? 0), 0);
  const hp = actor.system.attributes.hp;
  const source = actor.system._source.attributes.hp;
  await actor.update({
    [`${HP}.value`]: Math.clamp(hp.value - total("value"), 0, hp.max),
    [`${HP}.temp`]: Math.max(hp.temp - total("temp"), 0),
    [`${HP}.tempmax`]: source.tempmax - total("tempmax"),
    ...pruned(actor),
    [recordOf(message.id)]: _del
  }, { dnd5e: { concentrationCheck: false } });
}

