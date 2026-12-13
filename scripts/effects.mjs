/**
 * A card's effects per target: whether each is given, and the toggles and stacks that show it.
 * A hidden dnd5e `effect-application` element does the applying.
 */
import { MODULE_ID, actorOf, attempt, element, format, isSaveCard, localize, memoOf, setState, whileBusy } from "./common.mjs";

/** Hand-made effect choices, kept in the card's memory so they survive redraws. */
function choicesOn(host) {
  return memoOf(host).choices ??= new Map();
}

function choiceOf(key, effect) {
  return `${key} ${effect.uuid}`;
}

/**
 * Whether a target gets an effect: the hand choice, else its outcome; null while unknown.
 * On a save card, a success gets only effects dnd5e applies on a save ("Always Apply").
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
 * The enabled effect the actor got from this card, matched by source as dnd5e does and by origin message,
 * so the same effect from an earlier card doesn't count.
 */
/**
 * preCreateActiveEffect and preUpdateActiveEffect: an effect given from a card (its origin a message, as dnd5e's
 * effect application sets it, from our list or its tray) records who gave it, for "Undo what you applied" (foot.mjs).
 */
export function stampGiver(effect, changes, options, userId) {
  const origin = foundry.utils.getProperty(changes, "system.origin.message");
  if ( (typeof origin !== "string") || !origin.startsWith("ChatMessage.") ) return;
  if ( effect.id && effect.parent?.effects.has(effect.id) ) foundry.utils.setProperty(changes, `flags.${MODULE_ID}.by`, userId);
  else effect.updateSource({ [`flags.${MODULE_ID}.by`]: userId });
}

/** Whether this user gave a given effect; unknown (given before it was recorded): yes. */
export function givenByMe(effect) {
  const by = effect?.flags?.[MODULE_ID]?.by;
  return !by || (by === game.user.id);
}

export function appliedEffect(actor, effect, host) {
  const source = effect.inCompendium ? "compendiumSource" : "duplicateSource";
  return actor?.effects.find(e => !e.disabled && (e._stats?.[source] === effect.uuid)
    && (e.system?.origin?.message === host.uuid)) ?? null;
}

function effectFace(effect, state) {
  const face = setState(element("span", "steady-rolls-fx"), state);
  face.append(element("img", "", { src: effect.img, alt: "" }));
  return face;
}

function effectState({ on, applied }) {
  if ( applied ) return "applied";
  if ( on === null ) return "waiting";
  return on ? "apply" : "nothing";
}

/** An effect's toggle (a named pill in the drawer); once applied, clicking it removes the effect. */
export function effectToggle({ effect, on, applied, readonly }, named = false) {
  // Once given it is a remove action, not a toggle; for an observer it is inert.
  const removes = applied && !readonly;
  const state = effectState({ on, applied });
  const toggle = element("button", "steady-rolls-effect", {
    type: "button", ariaLabel: removes ? format("STEADY_ROLLS.Effect.Remove", { effect: effect.name }) : effect.name
  });
  setState(toggle, state);
  if ( readonly ) toggle.setAttribute("aria-disabled", "true");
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

/** Discs a stack shows; past this, one fewer plus a "+n" disc. */
const STACKED = 3;

/**
 * A stack of effect discs that opens the row's drawer: those the target gets, or all faded if none.
 * `folded`: the folded pill's copy, shown only when folded (CSS); `still`: a pill's, only shown (no drawer).
 */
export function effectStack(states, { limit = STACKED, folded = false, still = false } = {}) {
  const gets = states.filter(s => s.on || s.applied);
  const shown = gets.length ? gets : states;
  const names = gets.map(s => s.effect.name);
  const label = `${localize("DND5E.EFFECT.Tab")}: ${names.length ? names.join(", ") : localize("STEADY_ROLLS.Effect.None")}`;
  const stack = still ? element("span", "steady-rolls-effect-stack", { role: "img", ariaLabel: label })
    : element("button", `steady-rolls-effect-stack${folded ? " steady-rolls-fold-fx" : ""}`, { type: "button", ariaLabel: label, tabIndex: -1 });
  if ( !still ) stack.dataset.steadyRollsDrawer = "";
  stack.dataset.tooltip = label;
  const waiting = states.some(s => !s.applied && !s.readonly && (s.on === null));
  setState(stack, states.every(s => s.applied) ? "applied" : waiting ? "waiting" : gets.length ? "apply" : "nothing");
  const faces = (shown.length > limit) ? shown.slice(0, limit - 1) : shown;
  for ( const s of faces ) stack.append(effectFace(s.effect, effectState(s)));
  const rest = shown.slice(faces.length);
  if ( rest.length ) {
    const more = element("span", "steady-rolls-fx steady-rolls-fx-more", { textContent: `+${rest.length}` });
    stack.append(setState(more, rest.every(s => s.applied) ? "applied" : null));
  }
  return stack;
}

/** A never-shown dnd5e effects tray for the card, kept in its memory. */
export function applierFor(host) {
  const memo = memoOf(host);
  if ( !memo.applier ) {
    memo.applier = document.createElement("effect-application");
    memo.applier.chatMessage = host;
  }
  return memo.applier;
}

export async function onEffect(card, key, toggle) {
  if ( toggle.getAttribute("aria-disabled") === "true" ) return;
  const effect = card.effects.find(e => e.uuid === toggle.dataset.uuid);
  if ( !effect ) return;
  const applied = appliedEffect(actorOf(key), effect, card.host);
  if ( applied ) await whileBusy(toggle, () => attempt("remove the effect", () => applied.delete()));
  else choicesOn(card.host).set(choiceOf(key, effect), toggle.ariaPressed !== "true");
  card.fill();
}
