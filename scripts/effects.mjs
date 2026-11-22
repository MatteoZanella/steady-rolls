/**
 * A card's effects for each target of its list (list.mjs): whether it gets each (by its outcome,
 * or chosen by hand), whether it has it from this card, and their controls: a toggle each, or past
 * two a stack, each then a pill in the drawer; all in the four states (common.mjs setState).
 * dnd5e's `effect-application`, never shown, applies them, as from its tray.
 */
import { actorOf, attempt, element, format, isSaveCard, localize, memoOf, setState } from "./common.mjs";

/** Effects chosen or left out by hand on a card, by target and effect: in the card's memory, kept across redraws. */
function choicesOn(host) {
  return memoOf(host).choices ??= new Map();
}

/** The key of a choice. */
function choiceOf(key, effect) {
  return `${key} ${effect.uuid}`;
}

/**
 * Whether a target gets an effect: as chosen by hand, else by its outcome; null while that isn't
 * known (a save still to roll, or rolling). On a save card, a success gets only an effect that
 * dnd5e applies on a save ("Always Apply").
 */
export function chosenFor(host, key, effect, { known, missed }) {
  if ( !known ) return null;
  const choice = choicesOn(host).get(choiceOf(key, effect));
  if ( choice !== undefined ) return choice;
  if ( missed ) return false;
  if ( !isSaveCard(host) || (host.system.outcomes.get(key) !== "success") ) return true;
  const activity = host.getAssociatedActivity();
  return !!activity?.effects?.find(e => (e._id === effect.id) || (e.uuid === effect.uuid))?.onSave;
}

/**
 * The effect a target has from one of a card's, enabled, given by this card: found as dnd5e finds
 * one to enable again (from the same effect), and recorded by dnd5e as given from this card's
 * message. The same effect from another card (an earlier cast) is not this card's: giving it here
 * refreshes it, as dnd5e's tray does (its duration starts again, from this card).
 */
export function appliedEffect(actor, effect, host) {
  const source = effect.inCompendium ? "compendiumSource" : "duplicateSource";
  return actor?.effects.find(e => !e.disabled && (e._stats?.[source] === effect.uuid)
    && (e.system?.origin?.message === host.uuid)) ?? null;
}

/**
 * An effect's image, the same in every place it shows (a row's toggle, a stack, the drawer's pill, a
 * folded pill): one circle, the same size in every state; given, on a gold seal (a ring with small
 * teeth, a paper gap between it and the image, so it reads as a mark, not the image's own border);
 * left out, faded.
 */
function effectFace(effect, state) {
  const face = setState(element("span", "steady-rolls-fx"), state);
  face.append(element("img", "", { src: effect.img, alt: "" }));
  return face;
}

/** An effect's state for a target (the four states): applied; waiting (its outcome unknown); to apply, if on; else nothing. */
function effectState({ on, applied }) {
  if ( applied ) return "applied";
  if ( on === null ) return "waiting";
  return on ? "apply" : "nothing";
}

/**
 * An effect's toggle: its image (and name, in the drawer, as a pill like a defence's), pressed if it
 * goes to the target; once applied, it removes it. Its look is its state (the four states): to
 * apply, as is; applied, gold; left out, grey; waiting (its outcome unknown), dashed. Its tooltip
 * says what a click does ("Leave out Prone"); its name stays its label, the pressed state the rest.
 */
export function effectToggle({ effect, on, applied, readonly }, named = false) {
  // To give or left out: a toggle (pressed: to give). Given: an action (remove), not a toggle; for
  // who may only look (an observer), what it is, inert.
  const removes = applied && !readonly;
  const state = effectState({ on, applied });
  const toggle = element("button", "steady-rolls-effect", {
    type: "button", ariaLabel: removes ? format("STEADY_ROLLS.Effect.Remove", { effect: effect.name }) : effect.name
  });
  setState(toggle, state);
  if ( readonly ) toggle.ariaDisabled = "true";
  else toggle.disabled = state === "waiting";
  if ( !applied ) toggle.ariaPressed = String(!!on);
  toggle.dataset.uuid = effect.uuid;
  toggle.append(effectFace(effect, state));
  if ( named ) {
    toggle.classList.add("steady-rolls-effect-pill");
    toggle.append(element("span", "steady-rolls-source-name", { textContent: effect.name }));
  }
  else toggle.dataset.tooltip = (applied || readonly) ? toggle.ariaLabel
    : format(`STEADY_ROLLS.Effect.${on ? "LeaveOut" : "Give"}`, { effect: effect.name });
  return toggle;
}

/** How many effects a stack shows; past them, "+n". */
const STACKED = 3;

/**
 * Past two effects, a pill of them, in card order, the first on top (as a folded pill's): only those
 * the target gets (to apply or applied), or, none, all of them, grey. A toggle for all at once: when
 * it gets them all, a click leaves out those not applied yet; otherwise it gives them all. Its look
 * is their state (the four states): outlined while any is to apply, gold once all were applied, grey
 * when it gets none. Each is chosen alone in the row's drawer.
 */
export function effectStack(states) {
  const gets = states.filter(s => s.on || s.applied);
  const shown = gets.length ? gets : states;
  const choosable = states.filter(s => !s.applied && !s.readonly);
  const all = gets.length === states.length;
  const known = !!choosable.length && choosable.every(s => s.on !== null);
  const names = gets.map(s => s.effect.name);
  const label = `${localize("DND5E.EFFECT.Tab")}: ${names.length ? names.join(", ") : localize("STEADY_ROLLS.Effect.None")}`;
  const stack = element("button", "steady-rolls-effect-stack", { type: "button", ariaLabel: label });
  const waiting = choosable.some(s => s.on === null);
  setState(stack, states.every(s => s.applied) ? "applied" : (waiting ? "waiting" : (gets.length ? "apply" : "nothing")));
  if ( known ) {
    stack.ariaPressed = String(all);
    stack.dataset.tooltip = `${label}<br>${localize(`STEADY_ROLLS.Effect.${all ? "LeaveOutAll" : "GiveAll"}`)}`;
  }
  else {
    stack.ariaDisabled = "true";
    stack.dataset.tooltip = label;
  }
  for ( const s of shown.slice(0, STACKED) ) stack.append(effectFace(s.effect, effectState(s)));
  if ( shown.length > STACKED ) stack.append(element("span", "steady-rolls-fx-more", { textContent: `+${shown.length - STACKED}` }));
  return stack;
}

/** The applier of a card's effects: dnd5e's effects tray, never shown, kept in the card's memory. */
export function applierFor(host) {
  const memo = memoOf(host);
  if ( !memo.applier ) {
    memo.applier = document.createElement("effect-application");
    memo.applier.chatMessage = host;
  }
  return memo.applier;
}

/** An effect's toggle clicked: remove the effect once applied, otherwise choose it or leave it out. */
export async function onEffect(card, key, toggle) {
  const effect = card.effects.find(e => e.uuid === toggle.dataset.uuid);
  if ( !effect ) return;
  const applied = appliedEffect(actorOf(key), effect, card.host);
  if ( applied ) {
    toggle.disabled = true;
    await attempt("remove the effect", () => applied.delete());
  }
  else choicesOn(card.host).set(choiceOf(key, effect), toggle.ariaPressed !== "true");
  card.fill();
}

/** A stack clicked: every effect not given yet chosen (none if the target gets them all), as one. */
export function onStack(card, key, stack) {
  if ( stack.ariaDisabled === "true" ) return;
  const give = stack.ariaPressed !== "true";
  const actor = actorOf(key);
  for ( const effect of card.effects ) {
    if ( !appliedEffect(actor, effect, card.host) ) choicesOn(card.host).set(choiceOf(key, effect), give);
  }
  card.fill();
}
