/**
 * Apply and undo, for a card's target list (list.mjs): the Apply button (to whom, then what), the
 * line once everything is applied (Undo all), a row's undo; applying as dnd5e's trays do, the damage
 * with what was set by hand for its record (applied.mjs). The card is filled again after each (card.fill).
 */
import { appliesDamageTo, givesEffectsTo } from "./access.mjs";
import { amountLabel, choicesOf, engineFor } from "./amounts.mjs";
import { appliedTo, undoDamage } from "./applied.mjs";
import { MODULE_ID, actorOf, attempt, element, format, inTurn, localize, memoOf, quiet } from "./common.mjs";
import { appliedEffect, applierFor } from "./effects.mjs";
import { holding } from "./redraw.mjs";

/** A row's undo, on its avatar: everything the card gave the target, named ("Undo for Goblin: 14 damage, Prone"). */
export function undoButton(name, applied, effects) {
  const what = applied ? [amountLabel({ total: applied.amount, temp: applied.temp })] : [];
  what.push(...effects.map(e => e.name));
  return quiet("fa-clock-rotate-left", format("STEADY_ROLLS.Applied.Undo", { name, what: what.join(", ") }), "steady-rolls-undo");
}

/**
 * Whether a card gave a target something, by anyone: its damage (the record, seen by this user or
 * not) or any of its effects. A row and a pill alike: given is no secret (its token shows it).
 */
export function gaveTo(card, actor) {
  return !!actor && (!!appliedTo(card.record, actor).length || card.effects.some(e => appliedEffect(actor, e, card.host)));
}

/**
 * Apply: to whom ("Apply to Goblin", "Apply to 3"), then what, on one line: the damage and the first
 * effect, then how many more ("damage, Prone +2"), cut short if it still doesn't fit; in full in its
 * tooltip and name. Disabled while all still save.
 */
export function applyButton(card, ready) {
  const label = (ready.length === 1) ? format("STEADY_ROLLS.Apply.One", { name: ready[0].name })
    : (ready.length ? format("STEADY_ROLLS.Apply.Many", { count: ready.length }) : localize("DND5E.Apply"));
  const damage = ready.some(r => r.options) ? [localize(`STEADY_ROLLS.Apply.${(card.damage.type === "healing") ? "Healing" : "Damage"}`)] : [];
  const effects = [...new Set(ready.flatMap(r => r.effects.map(e => e.name)))];
  const what = [...damage, ...effects];
  const short = [...damage, ...effects.slice(0, 1)].join(", ") + ((effects.length > 1) ? ` +${effects.length - 1}` : "");
  const button = element("button", "", { type: "button", disabled: !ready.length });
  button.innerHTML = '<i class="fa-regular fa-reply-all fa-flip-horizontal" inert></i><span></span>';
  button.lastChild.textContent = label;
  if ( what.length ) {
    button.append(element("span", "steady-rolls-what", { textContent: ` · ${short}` }));
    button.ariaLabel = `${label} · ${what.join(", ")}`;
    if ( effects.length > 1 ) button.dataset.tooltip = what.join(", ");
  }
  button.addEventListener("click", () => applyTo(card, ready, button));
  return button;
}

/** Once everything is applied: to how many, and Undo all. */
export function appliedLine(card, done) {
  const line = element("div", "steady-rolls-applied");
  const undo = element("button", "steady-rolls-quiet", { type: "button", textContent: localize("STEADY_ROLLS.Apply.UndoAll") });
  undo.addEventListener("click", () => undoAll(card, done.map(d => d.key), undo));
  line.append(element("span", "", { textContent: format("STEADY_ROLLS.Apply.Done", { count: done.length }) }), undo);
  return line;
}

/**
 * Apply to each ready target its damage, as dnd5e's tray does, with what was set by hand for the
 * record (applied.mjs), then its effects, as dnd5e's effects tray does; a target that fails is
 * named, the others still get theirs. The card is filled again once the record is written: as
 * given, or still to give if nothing was (another module cancelled it, the record failed).
 */
async function applyTo(card, ready, button) {
  button.disabled = true; // Not twice.
  const { damage, host } = card;
  const damages = damage ? engineFor(damage).damages : [];
  const failed = [];
  // Every target at once (one round trip, not one each), the card drawn once after; one actor's
  // changes in turn (two tokens of one linked actor would race on its hit points).
  await holding(() => Promise.all(ready.map(({ key, name, actor, options, effects }) => inTurn(actor.uuid, async () => {
    const ok = await attempt(`apply to ${name}`, async () => {
      // Its damage, then its effects, as dnd5e's trays give them (the server takes one change at a
      // time anyway: sending them together saved nothing, measured). The actor is found again for
      // each step, as now: a token's actor is rebuilt when it changes (its hit points since drawn).
      if ( options ) await actorOf(key).applyDamage(damages, { ...options, isDelta: true, origin: damage, [MODULE_ID]: choicesOf(damage, key) });
      for ( const effect of effects ) await giveEffect(host, effect, actorOf(key));
      return true;
    });
    if ( !ok ) failed.push(name);
  }))));
  const memo = memoOf(host);
  memo.failures = failed;
  // Applied: the list folds by itself once nothing is left to give, even if it was opened or folded by hand before.
  delete memo.folded;
  card.fill();
}

/**
 * Undo everything a card gave each of these targets (a row's undo: one; Undo all: each), one after
 * the other; one that fails doesn't stop the others. The card is filled again.
 */
export async function undoAll(card, keys, button) {
  button.disabled = true;
  memoOf(card.host).failures = [];
  await holding(() => Promise.all(keys.map(key => inTurn(actorOf(key)?.uuid ?? key, () => attempt("undo", () => undoFor(card, key))))));
  card.fill();
}

/**
 * Take back what a card gave a target, as far as this user may give it (access.mjs: a player may give
 * effects but not damage, or the reverse; the row's undo names only that): its effects, in one
 * deletion, then its damage. The actor is found again for each step: a token's actor is rebuilt
 * when it changes, and the old one's effects no longer exist.
 */
async function undoFor(card, key) {
  const actor = actorOf(key);
  const ids = givesEffectsTo(actor) ? card.effects.map(e => appliedEffect(actor, e, card.host)?.id).filter(Boolean) : [];
  if ( ids.length ) await actor.deleteEmbeddedDocuments("ActiveEffect", ids);
  const now = actorOf(key);
  if ( appliesDamageTo(now) && appliedTo(card.record, now).length ) await undoDamage(card.record, now);
}

/**
 * Give an effect as dnd5e's effects tray gives it (its _applyEffectToActor: protected, so checked:
 * should dnd5e rename it, Apply says so once instead of failing for every target unseen).
 */
async function giveEffect(host, effect, actor) {
  const applier = applierFor(host);
  if ( typeof applier._applyEffectToActor !== "function" ) {
    if ( !warned ) ui.notifications?.error("STEADY_ROLLS.Apply.NoEffects", { localize: true });
    warned = true;
    throw new Error("dnd5e's effect-application has no _applyEffectToActor");
  }
  return applier._applyEffectToActor(effect, actor);
}

/** Whether this client was told effects can't be given (giveEffect), once. */
let warned = false;
