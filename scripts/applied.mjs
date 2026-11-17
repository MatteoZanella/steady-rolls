/**
 * Damage applied from a damage card is recorded on it, one entry per application:
 * `flags.steady-rolls.applied`, [{ target, amount, hp: { value, temp, tempmax }, choices? }]. The
 * target is the token's uuid, or the actor's for a linked actor; `hp` is how much each hit-point
 * field changed; `choices`, what was set by hand in the card's target list, which it applied from
 * (list.mjs `options[MODULE_ID]`). The list shows it, and undoes it: the changes are taken back,
 * so whatever happened to the actor since stays.
 * A user who can't update the card (a player applying to their own token) has the active GM write
 * the record, which checks they own the actor. The tray applies to its targets one after the
 * other: their records are written together once it is done, so the card changes once.
 */
import { MODULE_ID, inTurn } from "./common.mjs";

const QUERY = `${MODULE_ID}.recordDamage`;
const HP = "system.attributes.hp";

/** A damage card's applications, as recorded. */
export function appliedOn(message) {
  return message?.getFlag(MODULE_ID, "applied") ?? [];
}

/** An actor's key in the record: its token's uuid, or its own for a linked actor. */
function keyOf(actor) {
  return actor.token?.uuid ?? actor.uuid;
}

/** Change a card's record: `change` makes the new list from the current one. One at a time, so concurrent applications all stay. */
function write(message, change) {
  return inTurn(message.id, () => message.setFlag(MODULE_ID, "applied", change(appliedOn(message))));
}

/** Write a change to a card's record, through the GM if this user can't. */
function writeFor(message, change) {
  if ( message.canUserModify(game.user, "update") ) return apply(message, change);
  return game.users.activeGM?.query(QUERY, { message: message.id, ...change });
}

/**
 * Change a record: `add`, applications ({ actor uuid, entry }); `undo`, an actor uuid whose
 * applications are removed.
 */
function apply(message, { add = [], undo }) {
  const key = uuid => keyOf(fromUuidSync(uuid, { strict: false }) ?? { uuid });
  if ( undo ) return write(message, applied => applied.filter(e => e.target !== key(undo)));
  return write(message, applied => [...applied, ...add.map(({ actor, entry }) => ({ target: key(actor), ...entry }))]);
}

/** The hit-point changes of each application, from its preApplyDamage to its applyDamage. */
const changes = new WeakMap();

/** Applications not yet written, by card; written once no other follows at once. */
const pending = new Map();
let flushing = null;

/** Write the pending applications now, each card's at once; resolves once they are written. */
export function flush() {
  clearTimeout(flushing);
  flushing = null;
  const writes = Array.from(pending, ([message, add]) => writeFor(message, { add }));
  pending.clear();
  return Promise.all(writes);
}

/**
 * dnd5e.preApplyDamage: how much each hit-point field will change. An application is under way:
 * the pending ones wait for it (at most 2 seconds, should another module cancel it).
 */
export function onPreApplyDamage(actor, amount, updates, options) {
  clearTimeout(flushing);
  if ( pending.size ) flushing = setTimeout(flush, 2000);
  const hp = actor.system.attributes.hp;
  const source = actor.system._source.attributes.hp;
  changes.set(options, {
    value: (updates[`${HP}.value`] ?? hp.value) - hp.value,
    temp: (updates[`${HP}.temp`] ?? hp.temp) - hp.temp,
    tempmax: (updates[`${HP}.tempmax`] ?? source.tempmax) - source.tempmax
  });
}

/** dnd5e.applyDamage: record it on the damage card it came from (the tray or the context menu). */
export function onApplyDamage(actor, amount, options = {}) {
  const message = options.origin ?? options.originatingMessage;
  const hp = changes.get(options);
  // Temporary hit points granted are an application too, of no amount.
  if ( !hp || !(amount || hp.temp || hp.tempmax) || !game.messages.has(message?.id) ) return;
  const entry = { amount, hp, choices: options[MODULE_ID] };
  pending.set(message, [...(pending.get(message) ?? []), { actor: actor.uuid, entry }]);
  clearTimeout(flushing);
  flushing = setTimeout(flush, 100);
}

/** CONFIG.queries: the GM changes a record for a user who owns the actors. */
export function onRecordQuery({ message, add = [], undo }, { user }) {
  const card = game.messages.get(message);
  const owns = uuid => !!fromUuidSync(uuid, { strict: false })?.testUserPermission(user, "OWNER");
  if ( !card ) return false;
  if ( undo ) return owns(undo) && apply(card, { undo });
  const valid = add.filter(a => owns(a.actor) && Number.isFinite(a.entry?.amount));
  return !!valid.length && apply(card, { add: valid });
}

/**
 * Undo the damage a card did to an actor: take back each hit-point change, then remove them from
 * the record. Hit points stay within 0 and the maximum. Hit points lost by undoing healing are not
 * damage: no concentration save (dnd5e's `concentrationCheck` option).
 */
export async function undoDamage(message, actor) {
  const entries = appliedOn(message).filter(e => e.target === keyOf(actor));
  if ( !entries.length ) return;
  const total = field => entries.reduce((sum, e) => sum + (e.hp?.[field] ?? 0), 0);
  const hp = actor.system.attributes.hp;
  const source = actor.system._source.attributes.hp;
  await actor.update({
    [`${HP}.value`]: Math.clamp(hp.value - total("value"), 0, hp.max),
    [`${HP}.temp`]: Math.max(hp.temp - total("temp"), 0),
    [`${HP}.tempmax`]: source.tempmax - total("tempmax")
  }, { dnd5e: { concentrationCheck: false } });
  return writeFor(message, { undo: actor.uuid });
}

/** A target's keys in the record: its token, and its actor if linked. */
export function keysOf(uuid) {
  const token = fromUuidSync(uuid, { strict: false });
  return [uuid, token?.actorLink ? token.actor?.uuid : null];
}
