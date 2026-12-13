/** Apply and undo controls for a card's target list, applying as dnd5e's trays do. */
import { appliesDamageTo, givesEffectsTo } from "./access.mjs";
import { amountLabel, choicesOf, engineFor } from "./amounts.mjs";
import { appliedTo, undoDamage } from "./applied.mjs";
import { MODULE_ID, actorOf, attempt, element, format, glyph, inTurn, localize, memoOf, namesLabel, whileBusy } from "./common.mjs";
import { appliedEffect, applierFor, givenByMe } from "./effects.mjs";
import { foldTo } from "./fold.mjs";
import { holding } from "./redraw.mjs";

/** What the card gave a target, in words: its damage, then its effects. */
export function givenNames(applied, effects) {
  return [...(applied ? [amountLabel({ total: applied.amount, temp: applied.temp })] : []), ...effects.map(e => e.name)];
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
  const damage = ready.some(r => r.options) ? [localize(`STEADY_ROLLS.Apply.${(card.damage.type === "healing") ? "Healing" : "Damage"}`)] : [];
  const what = [...damage, ...new Set(ready.flatMap(r => r.effects.map(e => e.name)))];
  const button = element("button", "", { type: "button", disabled: !ready.length });
  button.dataset.steadyRollsPrimary = "";
  button.append(glyph("applyAll"), ...namesLabel("STEADY_ROLLS.Apply.To", names));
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

/**
 * Once this user has nothing left to give and no save waits: Undo for everyone this user gave something to ("Undo for
 * Goblin, Orc +2"), taking back only what this user gave; what others gave stays, a row's amount undoes it.
 */
export function undoMineButton(card, mine) {
  const names = mine.map(m => m.name);
  const what = mine.flatMap(m => givenNames(m.applied, m.effects));
  const label = format("STEADY_ROLLS.Apply.UndoMine", { names: names.join(", "), what: [...new Set(what)].join(", ") });
  const button = element("button", "", { type: "button", ariaLabel: label });
  button.dataset.tooltip = label;
  button.append(glyph("undo"), ...namesLabel("STEADY_ROLLS.Apply.UndoFor", names));
  button.addEventListener("click", () => undoAll(card, mine.map(m => m.key), button, { mine: true }));
  pointsAt(button, card, mine.map(m => m.key));
  return button;
}

export function applyTargets(card, ready, button, { stay = false } = {}) {
  return whileBusy(button, () => giveTo(card, ready, { stay }));
}

async function giveTo(card, ready, { stay }) {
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
  if ( stay ) {
    memo.folded = false;
    return card.fill();
  }
  delete memo.folded;
  return settle(card);
}

/**
 * Draw the list after its foot's Apply or Undo: the fold or unfold that brings is the click's doing, so it morphs as
 * by hand, and the redraw the change queued waits for the motion (it would draw the card anew mid-way, cutting it).
 */
function settle(card) {
  const list = card.html?.querySelector(".steady-rolls-targets");
  if ( !list ) return card.fill();
  return holding(() => foldTo(list, card));
}

/** Take back what the card gave these targets; `mine`: only what this user gave. */
export function undoAll(card, keys, button, { mine = false } = {}) {
  return whileBusy(button, async () => {
    memoOf(card.host).failures = [];
    await holding(() => Promise.all(keys.map(key => inTurn(actorOf(key)?.uuid ?? key, () => attempt("undo", () => undoFor(card, key, mine))))));
    await settle(card);
  });
}

/**
 * Take back only what this user may give (a player may hold one permission but not the other); `mine`, of that, only
 * what this user gave. The actor is looked up again after deleting effects: a token's actor is rebuilt when it changes.
 */
async function undoFor(card, key, mine) {
  const actor = actorOf(key);
  const given = givesEffectsTo(actor) ? card.effects.map(e => appliedEffect(actor, e, card.host)).filter(e => e && (!mine || givenByMe(e))) : [];
  if ( given.length ) await actor.deleteEmbeddedDocuments("ActiveEffect", given.map(e => e.id));
  const now = actorOf(key);
  const entries = appliedTo(card.record, now);
  const ours = !mine || entries.every(entry => !entry.by || (entry.by === game.user.id));
  if ( appliesDamageTo(now) && entries.length && ours ) await undoDamage(card.record, now);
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
