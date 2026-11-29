/**
 * Hit dice rolled back to back join the newest card instead of each making their own.
 * dnd5e still spends and heals from the roll, as it reads the rolls, not the card.
 */
import { MODULE_ID, attempt, inTurn } from "./common.mjs";
import { diceLanded, diceSoNiceHides, throwDice } from "./dice.mjs";
import { diceOf, keyed } from "./rebuild.mjs";

/** How long after a card's last hit die another still joins it. */
const JOIN_MS = 30_000;

/** The hit dice card a new hit die joins, if any. */
export function joinedCard(message) {
  if ( message.type !== "hitDie" ) return null;
  const card = game.messages.contents.at(-1);
  if ( (card?.type !== "hitDie") || !card.isAuthor || !card.canUserModify(game.user, "update") ) return null;
  const { actor, token } = message.speaker ?? {};
  if ( (card.speaker.actor !== actor) || (card.speaker.token !== token) ) return null;
  const whisper = ids => [...(ids ?? [])].sort().join();
  if ( (whisper(card.whisper) !== whisper(message.whisper)) || (!!card.blind !== !!message.blind) ) return null;
  // Server clock, as the stored times are; this client's may be off.
  const last = card._stats?.modifiedTime ?? card.timestamp;
  return ((game.time.serverTime - last) < JOIN_MS) ? card : null;
}

/** Mark all of a roll's dice fresh, so only it is masked while they roll. */
function markedNew(roll) {
  const fresh = {};
  for ( const { die, key } of keyed(diceOf(roll) ?? []) ) fresh[key] = die.results.map((_, index) => index);
  roll.options[MODULE_ID] = { ...roll.options[MODULE_ID], fresh };
  return roll;
}

/** preCreateChatMessage: add a joining hit die to its card and cancel its own. */
export function onPreCreateHitDie(message, data, options, userId) {
  if ( userId !== game.user.id ) return;
  const card = joinedCard(message);
  if ( !card ) return;
  const added = message.rolls.map(markedNew);
  // Queued: dnd5e's auto spend rolls dice in quick succession, and none may be lost.
  inTurn(card.id, () => attempt("add the hit die to its card", async () => {
    // One die after another: each joins and is thrown once the one before has landed.
    await diceLanded(card);
    const kept = card.rolls.map(roll => {
      delete roll.options[MODULE_ID]?.fresh;
      return roll;
    });
    const masked = diceSoNiceHides();
    await card.update({
      rolls: [...kept, ...added].map(roll => roll.toJSON()),
      ...(masked ? { [`flags.${MODULE_ID}.rolling`]: game.time.serverTime } : {})
    });
    if ( game.dice3d ) await throwDice([card], added.flatMap(roll => roll.dice));
  }));
  return false;
}
