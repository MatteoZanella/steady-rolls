/** Apply and undo controls for a card's target list, applying as dnd5e's trays do. */
import { appliesDamageTo, givesEffectsTo } from "./access.mjs";
import { amountLabel, choicesOf, engineFor } from "./amounts.mjs";
import { appliedTo, undoDamage } from "./applied.mjs";
import { MODULE_ID, actorOf, attempt, element, fewNames, format, glyph, inTurn, localize, memoOf, quiet } from "./common.mjs";
import { appliedEffect, applierFor } from "./effects.mjs";
import { holding } from "./redraw.mjs";

/** What the card gave a target, in words: its damage, then its effects. */
export function givenNames(applied, effects) {
  return [...(applied ? [amountLabel({ total: applied.amount, temp: applied.temp })] : []), ...effects.map(e => e.name)];
}

/** A row's undo button, labelled with everything the card gave the target. */
export function undoButton(name, applied, effects) {
  return quiet("undo", format("STEADY_ROLLS.Applied.Undo", { name, what: givenNames(applied, effects).join(", ") }), "steady-rolls-undo");
}

/**
 * Whether anyone gave the target this card's damage; on a card without damage, its effects (an extra
 * otherwise). Not secret: the token shows it.
 */
export function gaveTo(card, actor) {
  if ( !actor ) return false;
  if ( card.record ) return !!appliedTo(card.record, actor).length;
  return card.effects.some(e => appliedEffect(actor, e, card.host));
}

/** Apply names whom it gives to ("Apply to Goblin, Orc +2"); what it gives is in its tooltip. */
export function applyButton(card, ready) {
  const names = ready.map(r => r.name);
  const label = names.length ? format("STEADY_ROLLS.Apply.To", { names: fewNames(names) }) : localize("DND5E.Apply");
  const damage = ready.some(r => r.options) ? [localize(`STEADY_ROLLS.Apply.${(card.damage.type === "healing") ? "Healing" : "Damage"}`)] : [];
  const what = [...damage, ...new Set(ready.flatMap(r => r.effects.map(e => e.name)))];
  const button = element("button", "", { type: "button", disabled: !ready.length });
  button.dataset.steadyRollsPrimary = "";
  button.append(glyph("applyAll"), element("span", "steady-rolls-for", { textContent: label }));
  if ( names.length ) {
    const full = format("STEADY_ROLLS.Apply.Gives", { what: what.join(", "), names: names.join(", ") });
    button.ariaLabel = full;
    button.dataset.tooltip = full;
  }
  button.addEventListener("click", () => applyTargets(card, ready, button));
  pointsAt(button, card, ready.map(r => r.key));
  return button;
}

/**
 * While a button that acts on targets is pointed at or focused, the targets it acts on show hovered: their rows
 * take the hover state layer, their tokens dnd5e's hover (as a row pointed at does). `keys`: the rows' keys (a token's
 * or an actor's UUID), or a function giving them when pointed at, for a button whose targets follow the selection.
 * @param {HTMLButtonElement} button
 * @param {{ host: ChatMessage5e, html: HTMLElement }} card
 * @param {string[]|(() => string[])} keys
 */
export function pointsAt(button, card, keys) {
  let tokens = [];
  const show = event => {
    pointing?.hide();
    pointing = { host: card.host, hide };
    const now = (typeof keys === "function") ? keys() : keys;
    for ( const row of card.html.querySelectorAll(".steady-rolls-targets [data-key]") ) {
      if ( now.includes(row.dataset.key) ) row.dataset.steadyRollsLinked = "";
    }
    tokens = [...new Set(now.map(tokenOf))].filter(t => t?.isVisible && !t.controlled);
    for ( const token of tokens ) token._onHoverIn?.(event, { hoverOutOthers: false });
  };
  const hide = event => {
    card.html.querySelectorAll("[data-steady-rolls-linked]").forEach(row => delete row.dataset.steadyRollsLinked);
    for ( const token of tokens ) token._onHoverOut?.(event);
    tokens = [];
    if ( pointing?.hide === hide ) pointing = null;
  };
  for ( const type of ["pointerenter", "focus"] ) button.addEventListener(type, show);
  for ( const type of ["pointerleave", "blur", "click"] ) button.addEventListener(type, hide);
}

/** The button pointed at or focused, if any, so a redraw that drops it can drop its hover too. */
let pointing = null;

/** Before a card's apply controls are redrawn: they go without a pointerleave, so take their hover off. */
export function stopPointing(host) {
  if ( pointing?.host === host ) pointing.hide();
}

/** A listed target's token on the scene: the token itself, or the actor's first. */
function tokenOf(key) {
  const document = fromUuidSync(key, { strict: false });
  return document?.object ?? document?.getActiveTokens?.()[0] ?? null;
}

export function appliedLine(card, done) {
  const line = element("div", "steady-rolls-applied");
  const undo = element("button", "steady-rolls-quiet", { type: "button", textContent: localize("STEADY_ROLLS.Apply.UndoAll") });
  undo.addEventListener("click", () => undoAll(card, done.map(d => d.key), undo));
  pointsAt(undo, card, done.map(d => d.key));
  const names = done.map(d => d.name);
  const text = element("span", "", { textContent: format("STEADY_ROLLS.Apply.Done", { names: fewNames(names) }) });
  if ( names.length > 3 ) text.dataset.tooltip = names.join(", ");
  line.append(text, undo);
  return line;
}

/** Undo all as an icon beside Apply, for when only some targets have been given theirs. */
export function undoAllIcon(card, done) {
  const names = done.map(d => d.name).join(", ");
  const label = `${localize("STEADY_ROLLS.Apply.UndoAll")} · ${format("STEADY_ROLLS.Apply.Done", { names })}`;
  const undo = element("button", "steady-rolls-undo-all", { type: "button", ariaLabel: label });
  undo.dataset.tooltip = label;
  undo.append(glyph("undo"));
  undo.addEventListener("click", () => undoAll(card, done.map(d => d.key), undo));
  pointsAt(undo, card, done.map(d => d.key));
  return undo;
}

export async function applyTargets(card, ready, button, { stay = false } = {}) {
  button.disabled = true;
  const { damage, host } = card;
  const damages = damage ? engineFor(damage).damages : [];
  const failed = [];
  // Targets in parallel, but one actor's changes in turn: two tokens of a linked actor would race on its HP.
  await holding(() => Promise.all(ready.map(({ key, name, actor, options, effects }) => inTurn(actor.uuid, async () => {
    const ok = await attempt(`apply to ${name}`, async () => {
      // Look the actor up again per step: a token's synthetic actor is rebuilt whenever it changes.
      // Two listed tokens of one linked actor are one creature: whichever turn comes second skips what's given.
      if ( options && !appliedTo(damage, actorOf(key)).length ) {
        await actorOf(key).applyDamage(damages, { ...options, isDelta: true, origin: damage, [MODULE_ID]: choicesOf(damage, key) });
      }
      for ( const effect of effects ) {
        if ( !appliedEffect(actorOf(key), effect, host) ) await giveEffect(host, effect, actorOf(key));
      }
      return true;
    });
    if ( !ok ) failed.push(name);
  }))));
  const memo = memoOf(host);
  memo.failures = failed;
  // A row's own Apply keeps the list open; otherwise drop the manual fold so it folds once all is given.
  if ( stay ) memo.folded = false;
  else delete memo.folded;
  card.fill();
}

export async function undoAll(card, keys, button) {
  button.disabled = true;
  memoOf(card.host).failures = [];
  await holding(() => Promise.all(keys.map(key => inTurn(actorOf(key)?.uuid ?? key, () => attempt("undo", () => undoFor(card, key))))));
  card.fill();
}

/**
 * Take back only what this user may give (a player may hold one permission but not the other).
 * The actor is looked up again after deleting effects: a token's actor is rebuilt when it changes.
 */
async function undoFor(card, key) {
  const actor = actorOf(key);
  const ids = givesEffectsTo(actor) ? card.effects.map(e => appliedEffect(actor, e, card.host)?.id).filter(Boolean) : [];
  if ( ids.length ) await actor.deleteEmbeddedDocuments("ActiveEffect", ids);
  const now = actorOf(key);
  if ( appliesDamageTo(now) && appliedTo(card.record, now).length ) await undoDamage(card.record, now);
}

/** _applyEffectToActor is dnd5e-protected: if it is renamed, warn once rather than fail silently per target. */
async function giveEffect(host, effect, actor) {
  const applier = applierFor(host);
  if ( typeof applier._applyEffectToActor !== "function" ) {
    if ( !warned ) ui.notifications?.error("STEADY_ROLLS.Apply.NoEffects", { localize: true });
    warned = true;
    throw new Error("dnd5e's effect-application has no _applyEffectToActor");
  }
  return applier._applyEffectToActor(effect, actor);
}

let warned = false;
