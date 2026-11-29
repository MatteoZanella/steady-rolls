/**
 * Who sees and does what in a card's target list: the one place visibility is decided.
 * Rules follow Foundry permissions and dnd5e settings; tests/access.test.mjs holds the whole table.
 */
import { MODULE_ID, saveOutcome } from "./common.mjs";

/** A user's permission tier on a target's actor: "act", "see" or "glance" (no actor: "glance"). */
export function tierOf(actor) {
  if ( actor?.isOwner ) return "act";
  return actor?.testUserPermission(game.user, "OBSERVER") ? "see" : "glance";
}

/** Whether a user sees a target's every detail: owner, GM or observer. */
export function observes(actor) {
  return tierOf(actor) !== "glance";
}

/**
 * What a user knows of a target against an attack. An observer knows AC and result anyway (sheet, card).
 * @param {{ showAC: boolean, showResult: boolean }} target  dnd5e's target context.
 */
export function attackSight(target, actor) {
  const knows = observes(actor);
  return { ac: !!target.showAC || knows, result: !!target.showResult || knows };
}

/** Whether a target is a full row, else a pill; also for the attack's owner while its AC changed. */
export function isRow(tier, { hidden = false, acNow = null } = {}) {
  return ((tier !== "glance") && !hidden) || !!acNow;
}

/** Whether a user sees a d20 roll's DC, so its success or failure, as dnd5e's RollMessageData#displayResult. */
export function seesChallenge(message) {
  return !!(message?.system?.displayResult ?? message?.shouldDisplayChallenge);
}

/** What a user knows of a save made on a card: its total, its outcome, whether it was resisted. */
export function saveSight(save, { rolling = false } = {}) {
  const [roll] = save.rolls;
  const total = !rolling && !!roll && !!save.isContentVisible;
  const result = (total && seesChallenge(save)) ? saveOutcome(save) : null;
  return { total, result, resisted: total && showsResisted(save) };
}

/** Whether a user sees that Legendary Resistance turned a save (others only per the "showResisted" setting). */
export function showsResisted(message) {
  if ( !message?.system?.resisted ) return false;
  if ( game.user.isGM || message.getAssociatedActor?.()?.isOwner ) return true;
  try { return game.settings.get(MODULE_ID, "showResisted") !== false; }
  catch { return true; }
}

/** Whether a user may spend or give back Legendary Resistance on a save: dnd5e's resistSave updates actor and message. */
export function resistsFor(message) {
  return !!message?.getAssociatedActor?.()?.isOwner && !!message.canUserModify?.(game.user, "update");
}

export function visibleDamage(damage) {
  return damage?.isContentVisible ? damage : null;
}

/** Whether a user may apply damage at all: the GM, or players if allowPlayerDamageTray. */
export function appliesDamage() {
  return game.user.isGM || !!dnd5e.settings.allowPlayerDamageTray;
}

/** Whether a user may apply, change and undo damage on a target: dnd5e's tray only controls owned tokens. */
export function appliesDamageTo(actor) {
  return appliesDamage() && (tierOf(actor) === "act");
}

/** Whether a user may give effects at all: the GM, or players if allowPlayerEffectsTray. */
export function givesEffects() {
  return game.user.isGM || !!dnd5e.settings.allowPlayerEffectsTray;
}

export function givesEffectsTo(actor) {
  return givesEffects() && (tierOf(actor) === "act");
}

/** Whether a user sees a target's effects: those it may give, else (observing) those given. */
export function seesEffects(actor) {
  return givesEffectsTo(actor) ? "choose" : (observes(actor) ? "given" : null);
}

export function seesHitPoints() {
  return game.user.isGM;
}

/** Whether a user may add or remove a card's targets: who may change the owner, as Foundry. */
export function editsTargets(owner) {
  return !!owner?.canUserModify(game.user, "update");
}

/**
 * Whether this user rolls a token's save from its selection: its own; the GM, those with no player
 * owner (as Foundry's Roll NPCs). Neither Foundry nor dnd5e looks at who is connected.
 */
export function rollsFor(token) {
  return savesAreMine(token.actor);
}

/** Whether an actor's saves are this user's next step (primary Roll): a player's own, the GM's unowned. */
export function savesAreMine(actor) {
  if ( !actor ) return false;
  return game.user.isGM ? !actor.hasPlayerOwner : !!actor.isOwner;
}

/** Whether a user may target a token a template covers: as Foundry, the GM any, others only visible ones. */
export function targetsToken(token) {
  return game.user.isGM || !token.hidden;
}

export function rollsSaveOf(actor) {
  return !!actor?.isOwner;
}
