/**
 * Initiative: its total is the combatant's initiative. A switch or reroll sets it again, as long as
 * the tracker still holds this roll's total (not rerolled or set by hand since).
 */
import { newestOf } from "./common.mjs";
import { redraw } from "./redraw.mjs";

function isInitiative(message) {
  return !!message.getFlag("core", "initiativeRoll");
}

/** The combatants this roll set: its token's, plus those dnd5e's group roll copied it to. */
function combatantsOf(message, total = message.rolls[0]?.total) {
  const { token, actor } = message.speaker;
  for ( const combat of game.combats ) {
    const own = combat.combatants.find(c => (token ? c.tokenId === token : c.actorId === actor) && (c.initiative === total));
    if ( !own ) continue;
    if ( !dnd5e.settings.initiativeGroupRoll ) return [own];
    const key = own.getInitiativeGroupingKey();
    return combat.combatants.filter(c => (c.initiative === total) && (c.getInitiativeGroupingKey() === key));
  }
  return [];
}

/** Whether an initiative roll can still change: its token's newest, and the tracker holds its total. */
export function changesInitiative(message) {
  return (newestOf(message.speaker, isInitiative) === message) && (combatantsOf(message).length > 0);
}

/** The combatant updates that set a changed initiative roll's new total, or null. */
export function initiativeChange(message, roll) {
  if ( !isInitiative(message) ) return null;
  const combatants = combatantsOf(message);
  return combatants.length ? combatants.map(c => [c, roll.total]) : null;
}

/** A combatant's initiative cards lock or unlock. */
function redrawFor(combatant) {
  for ( const message of game.messages ) {
    if ( isInitiative(message) && (message.speaker.token === combatant.tokenId) ) redraw(message, "its combatant's initiative changed");
  }
}

/** createChatMessage, deleteChatMessage: the token's previous initiative card locks, or unlocks. */
export function onInitiativeRoll(message) {
  if ( isInitiative(message) ) redraw(newestOf(message.speaker, isInitiative, message), "a newer initiative came or went");
}

/** updateCombatant */
export function onUpdateCombatant(combatant, changes) {
  if ( "initiative" in changes ) redrawFor(combatant);
}

/** deleteCombatant */
export const onDeleteCombatant = redrawFor;

/** deleteCombat */
export function onDeleteCombat(combat) {
  combat.combatants.forEach(redrawFor);
}
