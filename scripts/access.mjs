/**
 * Who sees and does what in a card's target list: the one place its visibility is decided. The
 * list (list.mjs, saves.mjs, modes.mjs) asks here and decides nothing itself, so a rule changed here
 * changes everywhere it shows. Every rule follows Foundry's permissions or dnd5e (its world
 * settings, its own trays); each says which. tests/access.test.mjs holds the whole table.
 *
 * By the user's permission on a target's actor (its tier):
 * - "act": its owner, and the GM: every detail, and every action dnd5e lets this user take;
 * - "see": an observer: every detail (the actor's sheet shows them anyway: what it takes, its effects), no action;
 * - "glance": anyone else: a pill, with only what dnd5e shows every player.
 * What any user sees of any target, whatever its tier:
 * - that the card gave it something (a pill turns gold): its token shows it anyway, not how much;
 * - a save's total, if its roll is visible to the user (dnd5e's roll modes), and its success or
 *   failure, if the user sees the DC it was against (challengeVisibility, of the card it was made on);
 * - an attack's hit or miss and the target's AC, as dnd5e shows them (attackRollVisibility).
 */
import { MODULE_ID, saveOutcome } from "./common.mjs";

/** A user's permission tier on a target's actor (no actor: a token without one, "glance"). */
export function tierOf(actor) {
  if ( actor?.isOwner ) return "act";
  return actor?.testUserPermission(game.user, "OBSERVER") ? "see" : "glance";
}

/** Whether a user sees a target's every detail: its owner, the GM, an observer. */
export function observes(actor) {
  return tierOf(actor) !== "glance";
}

/**
 * What a user knows of a target against an attack (dnd5e's _prepareTargetsContext, from
 * attackRollVisibility), or more: to who observes the target, its sheet shows its AC, and the
 * attack's total is on the card, so both are known anyway.
 * @param {{ showAC: boolean, showResult: boolean }} target  dnd5e's target context.
 */
export function attackSight(target, actor) {
  const knows = observes(actor);
  return { ac: !!target.showAC || knows, result: !!target.showResult || knows };
}

/**
 * Whether a target is a full row, else a pill: who observes it, unless dnd5e hides from the user
 * whether the attack hit (its amount and effects follow from that); also who may update its AC
 * after it changed (the attack's owner, which the row's refresh is for).
 */
export function isRow(tier, { hidden = false, acNow = null } = {}) {
  return ((tier !== "glance") && !hidden) || !!acNow;
}

/**
 * Whether a user sees a d20 roll's DC, and so its success or failure (green or red): where dnd5e
 * shows them (RollMessageData#displayResult): who sees the challenge of the message it came from
 * (challengeVisibility: a save against a GM's spell, as the GM's DC); a roll on its own, its own.
 * A concentration save folded into its prompt is its own (concentration.mjs).
 */
export function seesChallenge(message) {
  return !!(message?.system?.displayResult ?? message?.shouldDisplayChallenge);
}

/**
 * What a user knows of a save made on a card: its total, if its roll is visible (roll modes); its
 * success or failure, if it sees the DC it was against (seesChallenge); that Legendary Resistance
 * turned it (showsResisted). Nothing while its dice still roll.
 */
export function saveSight(save, { rolling = false } = {}) {
  const [roll] = save.rolls;
  const total = !rolling && !!roll && !!save.isContentVisible;
  const result = (total && seesChallenge(save)) ? saveOutcome(save) : null;
  return { total, result, resisted: total && showsResisted(save) };
}

/**
 * Whether a user sees that Legendary Resistance turned a save: its owner and the GM always;
 * others if the GM shows it (the module's "showResisted" setting), else they see only its success.
 */
export function showsResisted(message) {
  if ( !message?.system?.resisted ) return false;
  if ( game.user.isGM || message.getAssociatedActor?.()?.isOwner ) return true;
  try { return game.settings.get(MODULE_ID, "showResisted") !== false; }
  catch { return true; }
}

/**
 * Whether a user may spend (or give back) Legendary Resistance on a save: who owns its actor and
 * may change the save (dnd5e's resistSave updates both).
 */
export function resistsFor(message) {
  return !!message?.getAssociatedActor?.()?.isOwner && !!message.canUserModify?.(game.user, "update");
}

/** The damage message a user sees the amounts of: one whose roll is visible to it (roll modes). */
export function visibleDamage(damage) {
  return damage?.isContentVisible ? damage : null;
}

/** Whether a user may apply damage at all: the GM, or players if dnd5e lets them (allowPlayerDamageTray). */
export function appliesDamage() {
  return game.user.isGM || !!dnd5e.settings.allowPlayerDamageTray;
}

/**
 * Whether a user may apply damage to a target, and change how (multipliers, defences), and take it
 * back: who may apply damage (appliesDamage) and owns it (dnd5e's tray: its controls on owned tokens).
 */
export function appliesDamageTo(actor) {
  return appliesDamage() && (tierOf(actor) === "act");
}

/** Whether a user may give effects at all: the GM, or players if dnd5e lets them (allowPlayerEffectsTray). */
export function givesEffects() {
  return game.user.isGM || !!dnd5e.settings.allowPlayerEffectsTray;
}

/** Whether a user may choose a target's effects, give them and remove them: who gives effects and owns it. */
export function givesEffectsTo(actor) {
  return givesEffects() && (tierOf(actor) === "act");
}

/** Whether a user sees a target's effects: those it chooses (givesEffectsTo), else, observing it, those given. */
export function seesEffects(actor) {
  return givesEffectsTo(actor) ? "choose" : (observes(actor) ? "given" : null);
}

/** Whether a user sees the hit points the damage leaves a target (its row's drawer): the GM only. */
export function seesHitPoints() {
  return game.user.isGM;
}

/** Whether a user may change a card's targets (add, remove): who may change their owner, its author and the GM (Foundry). */
export function editsTargets(owner) {
  return !!owner?.canUserModify(game.user, "update");
}

/**
 * Whether this user rolls a token's save from its selection: its own token; for the GM, one
 * without a player owner (Foundry's NPCs, as its combat tracker's Roll NPCs): a player's character
 * is rolled by its player, or by the GM from its row. Foundry and dnd5e never look at who is connected.
 */
export function rollsFor(token) {
  return game.user.isGM ? !token.actor?.hasPlayerOwner : !!token.actor?.isOwner;
}

/** Whether a user may target a token a placed template covers (targets.mjs): as Foundry lets it, the GM any, others only one not hidden. */
export function targetsToken(token) {
  return game.user.isGM || !token.hidden;
}

/** Whether a user rolls a target's save from its row: its owner (the GM, any target). */
export function rollsSaveOf(actor) {
  return !!actor?.isOwner;
}
