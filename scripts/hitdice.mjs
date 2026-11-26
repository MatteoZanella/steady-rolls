/**
 * Hit dice rolled back to back (a short rest's, its auto spend, the sheet's) join one card, one box
 * summing them (modes.mjs collapseHitDice), instead of a card each: a hit die whose actor's card is
 * the newest in the chat, made by this user, whispered alike, its last die rolled moments ago, is
 * added to that card's rolls. Later, or after another card, a new card starts. dnd5e still spends the die
 * and heals from the roll (it reads the rolls, not the card). With Dice So Nice, the new die rolls
 * on its own, masked until it lands (dice.mjs), the card's earlier dice shown.
 */
import { MODULE_ID, attempt, inTurn } from "./common.mjs";
import { diceSoNiceHides, throwDice } from "./dice.mjs";
import { diceOf, keyed } from "./rebuild.mjs";

/** How long after a card's last hit die another still joins it: back to back, a rest's pace. */
const JOIN_MS = 2 * 60_000;

/** The hit dice card a new hit die joins, if any. */
export function joinedCard(message) {
  if ( message.type !== "hitDie" ) return null;
  const card = game.messages.contents.at(-1);
  if ( (card?.type !== "hitDie") || !card.isAuthor || !card.canUserModify(game.user, "update") ) return null;
  const { actor, token } = message.speaker ?? {};
  if ( (card.speaker.actor !== actor) || (card.speaker.token !== token) ) return null;
  const whisper = ids => [...(ids ?? [])].sort().join();
  if ( (whisper(card.whisper) !== whisper(message.whisper)) || (!!card.blind !== !!message.blind) ) return null;
  // Since its last die: the card's last change (a die joined), else its making; by the server's
  // clock, as those times are (this client's may be off).
  const last = card._stats?.modifiedTime ?? card.timestamp;
  return ((game.time.serverTime - last) < JOIN_MS) ? card : null;
}

/** A roll's dice all marked new (rebuild.mjs `fresh`), so only it is masked while they roll. */
function markedNew(roll) {
  const fresh = {};
  for ( const { die, key } of keyed(diceOf(roll) ?? []) ) fresh[key] = die.results.map((_, index) => index);
  roll.options[MODULE_ID] = { ...roll.options[MODULE_ID], fresh };
  return roll;
}

/** preCreateChatMessage: a hit die joining a card is added to it, and not made a card of its own. */
export function onPreCreateHitDie(message, data, options, userId) {
  if ( userId !== game.user.id ) return;
  const card = joinedCard(message);
  if ( !card ) return;
  const added = message.rolls.map(markedNew);
  // In turn, the card's rolls read when its turn comes: dice rolled one right after another (dnd5e's
  // auto spend) each join the card as the one before left it, none lost.
  inTurn(card.id, () => attempt("add the hit die to its card", async () => {
    // The card's earlier rolls are no longer new: only the added one rolls.
    const kept = card.rolls.map(roll => {
      delete roll.options[MODULE_ID]?.fresh;
      return roll;
    });
    const masked = !!game.dice3d && diceSoNiceHides();
    await card.update({
      rolls: [...kept, ...added].map(roll => roll.toJSON()),
      ...(masked ? { [`flags.${MODULE_ID}.rolling`]: game.time.serverTime } : {})
    });
    if ( game.dice3d ) throwDice([card], added.flatMap(roll => roll.dice));
  }));
  return false;
}
