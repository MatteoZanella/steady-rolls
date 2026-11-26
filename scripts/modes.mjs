/**
 * Roll modes switched after the roll: advantage and disadvantage on d20 rolls, critical on
 * damage (following its attack's critical). The roll is rebuilt in the new mode with its dice
 * kept (rebuild.mjs): dice dropped by a switch are kept as spares and reused by the next one,
 * so switching back and forth cannot fish for a better die. Also draws a roll's row (its caption,
 * the kept d20 with the dropped one behind it, the outcome as the total's colour), a death save's
 * tally, and its breakdown inline, kept open across the redraw that a switch or reroll causes.
 */
import { resistsFor, seesChallenge, showsResisted } from "./access.mjs";
import { MODULE_ID, attempt, badge, element, labelled, memoOf, ownIn, setOpen } from "./common.mjs";
import { isPlaying, isRolling } from "./dice.mjs";
import {
  buildD20, buildDamage, canChange, canModify, changeRolls, diceOf, evaluateWith, isFixed, keyed,
  locateResults, rebuildKind, throwAll, waitsForGM
} from "./rebuild.mjs";

/** A control's name, and why it is disabled: no GM connected to save the change (waitsForGM). */
function needsGM(label) {
  return `${game.i18n.localize(label)} · ${game.i18n.localize("STEADY_ROLLS.NeedsGM")}`;
}

/* -------------------------------------------- */
/*  Eligibility                                 */
/* -------------------------------------------- */

/** Whether a message's d20 rolls can switch advantage. */
function switchesAdvantage(message) {
  return rebuildKind(message) === "d20";
}

/**
 * Whether a message's damage can be critical. Only attacks crit: the damage of an attack, or of a
 * damage activity added to one (a smite); not a save's. A damage already critical always can.
 */
function canCrit(message) {
  if ( message.type !== "damage" ) return false;
  return ["attack", "damage"].includes(message.getAssociatedActivity()?.type) || !!message.rolls[0]?.isCritical;
}

/** Whether a message's damage rolls can switch critical. */
function switchesCritical(message) {
  return canCrit(message) && (rebuildKind(message) === "damage");
}

/* -------------------------------------------- */
/*  Rendering                                   */
/* -------------------------------------------- */

/**
 * dnd5e.renderChatMessage: draw each roll's row (its caption, its d20s, its breakdown inline),
 * mark what a switch rolled anew, and put the controls on the roll's bar, outside its button.
 */
export function decorateRolls(message, root, own = null) {
  const buttons = ownIn(root, "button.dice-roll", own);
  buttons.forEach((button, index) => {
    frame(message, button, root, own, index);
    markRoll(button, message.rolls[index]);
    disclose(message, button, index);
  });
  markBreakdowns(message, root, own);
  if ( message.type === "damage" ) showCritical(message, root, own, buttons[0]);
  if ( switchesAdvantage(message) && (message.system?.type !== "death") ) showAdvantage(message, buttons);
  // Its owner without a GM to save a change: the toggles, disabled, saying why.
  const blocked = waitsForGM(message);
  if ( !canModify(message) && !blocked ) return showResist(message, root, own, buttons[0]);
  // While its dice roll, a roll keeps its toggles in place, inert, so they don't vanish and come
  // back; on the client throwing them they still switch (the new dice are thrown at once).
  const rolling = isRolling(message);
  const act = onClick => ((blocked || (rolling && !isPlaying(message))) ? null : onClick);
  if ( !switchesAdvantage(message) && buttons[0] && canCrit(message) ) {
    // A damage kept as rolled shows its toggle disabled, with the reason. While dice roll for the
    // whole damage (it followed its attack's critical, or was just rolled), the toggle doesn't show
    // the critical: it would tell the attack's. Switched by hand (its new dice marked fresh, or the
    // whole damage masked again, switched while it rolled: `hand`), it shows what was chosen at once.
    const critical = !!message.rolls[0].isCritical;
    const switched = message.rolls.some(roll => roll.options?.[MODULE_ID]?.fresh || roll.options?.[MODULE_ID]?.hand);
    const shown = critical && (!rolling || switched);
    // A critical not shown yet can't be switched off: the toggle would say off, and do it.
    const toggle = switchesCritical(message)
      ? modeButton(null, blocked ? needsGM("DND5E.Critical") : "DND5E.Critical", shown,
        (critical && !shown) ? null : act(() => setCritical(message, !critical)))
      : isFixed(message) ? modeButton(null, "STEADY_ROLLS.CriticalFixed", shown) : null;
    toggle?.classList.add("critical");
    toggle?.append(critText());
    if ( toggle ) onBar(buttons[0], toggle);
  }
  showResist(message, root, own, buttons[0]);
}

/**
 * Advantage and disadvantage as one radio group, either side of the total (CSS; a stepper in a
 * target's row): neither checked is normal; checking the checked one goes back to normal. Who
 * can't change the roll sees only the mode in use, as a plain chip, on its side. Advantage can switch on the client throwing the dice: the new die is
 * thrown at once; elsewhere, while they roll, the group stays in place, inert.
 */
function showAdvantage(message, buttons) {
  const { ADVANTAGE, DISADVANTAGE, NORMAL } = CONFIG.Dice.D20Roll.ADV_MODE;
  const modes = [[DISADVANTAGE, "fa-location-arrow-up fa-flip-vertical", "DND5E.Disadvantage"], [ADVANTAGE, "fa-location-arrow-up", "DND5E.Advantage"]];
  const blocked = waitsForGM(message);
  const modifiable = canModify(message) || blocked;
  const inert = blocked || (isRolling(message) && !isPlaying(message));
  buttons.forEach((button, index) => {
    const current = message.rolls[index]?.options.advantageMode;
    if ( current === undefined ) return;
    if ( !modifiable ) {
      const [mode, icon, label] = modes.find(([mode]) => mode === current) ?? [];
      return icon && onBar(button, chip(icon, label, (mode === ADVANTAGE) ? "advantage" : "disadvantage"));
    }
    const group = document.createElement("span");
    group.className = "steady-rolls-segmented";
    group.role = "radiogroup";
    group.ariaLabel = game.i18n.localize("DND5E.AdvantageMode");
    group.append(...modes.map(([mode, icon, label]) => {
      const radio = modeButton(icon, blocked ? needsGM(label) : label, null, inert ? null : () => setAdvantage(message, index, (current === mode) ? NORMAL : mode));
      radio.role = "radio";
      radio.ariaChecked = String(current === mode);
      return radio;
    }));
    onBar(button, group);
  });
}

/** A mode in use, for who can't change it: a plain chip, named for screen readers, on its side of the total. */
function chip(icon, label, side) {
  const span = badge(icon, game.i18n.localize(label), "steady-rolls-mode");
  span.dataset.side = side;
  return span;
}

/**
 * Legendary Resistance on a save, on its total, in place of dnd5e's Resist button. Resisted, the
 * total is a dragon (its advantage gone: the roll no longer counts), for its owner and the GM, and
 * for others if the GM shows it (showsResisted). On a failed save of an actor with Legendary
 * Resistance, its owner hovering the total sees, in its place, a toggle drawn as critical and
 * advantage are (a chip with the dragon; its tooltip "Use Legendary Resistance (2/3 left)"): on, a
 * use is spent and the failure counts as a success (dnd5e's resistSave), the chip staying in the
 * total's place, the dragon green on a green tint (a success, not a selection's gold); off again, the use comes back. Without uses left, it says so; a death save resisted stays resisted
 * (dnd5e also changes its tallies). The control itself is a button for the keyboard, out of
 * sight: focused, the total shows it as hovered.
 */
function showResist(message, root, own, button) {
  const actor = message.getAssociatedActor?.();
  if ( !button || (message.type !== "save") || !actor?.system.resources?.legres?.max ) return;
  for ( const resist of ownIn(root, 'button[data-action="resistSave"]', own) ) {
    // On the save's own card, in dnd5e's button row: its item, and the row if nothing is left.
    const item = resist.parentElement?.matches("li") ? resist.parentElement : resist;
    const row = item.closest("section.icon-row");
    item.remove();
    if ( row && !row.querySelector("button") ) row.remove();
  }
  const resisted = !!message.system.resisted;
  const failed = message.rolls.some(r => r.isFailure);
  if ( !resisted && !failed ) return; // Nothing to resist: a success, or a save without a DC.
  const result = button.querySelector(".result");
  const total = result?.querySelector(".total");
  if ( !total || isRolling(message) ) return;
  const bar = barOf(button);
  const shown = resisted && showsResisted(message);
  bar.toggleAttribute("data-steady-rolls-resisted", shown);
  const acts = resistsFor(message);
  if ( !shown && !acts ) return;
  const { value, max } = actor.system.resources.legres;
  const canUndo = resisted && (message.system.type !== "death");
  const action = (resisted ? canUndo : (value > 0)) && acts ? () => setResisted(message, !resisted) : null;
  const say = key => game.i18n.format(`STEADY_ROLLS.Resist.${key}`, { value, max });
  // In the total, at its size: the dragon, in place of its number.
  const face = element("span", "steady-rolls-resist-face");
  face.ariaHidden = "true";
  face.append(element("i", "fa-solid fa-dragon"));
  total.append(face);
  if ( !acts ) {
    result.dataset.tooltip = game.i18n.localize("DND5E.LegendaryResistance.Resisted");
    return;
  }
  const label = resisted ? (action ? say("UndoHint") : "DND5E.LegendaryResistance.Resisted")
    : (action ? say("Uses") : "STEADY_ROLLS.ResistNone");
  const toggle = modeButton(null, label, resisted, action);
  toggle.classList.add("resist");
  toggle.dataset.tooltip = "";
  result.dataset.tooltip = toggle.ariaLabel;
  result.classList.add("steady-rolls-resistible");
  bar.append(toggle);
  // A click on the total is the control's (not the roll's: its breakdown opens from the rest of it).
  button.addEventListener("click", event => {
    if ( !event.target.closest(".result") ) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    toggle.click();
  }, { capture: true });
}

/**
 * Resist a failed save, spending a use (dnd5e's resistSave); or stop resisting it, giving the use
 * back, in one batch as dnd5e does. The actor is read now: a token's actor is rebuilt on update.
 */
async function setResisted(message, resisted) {
  const actor = message.getAssociatedActor();
  if ( resisted ) return actor.system.resistSave(message);
  const { spent } = actor.system.resources.legres;
  return actor.performBulkUpdate({
    actor: { "system.resources.legres.spent": Math.max(spent - 1, 0) },
    operations: [{ action: "update", documentName: "ChatMessage", updates: [{ _id: message.id, "system.resisted": false }] }]
  });
}

/**
 * A critical damage shows "Crit" instead of dnd5e's Critical tag: the toggle for
 * users who can switch it, otherwise the symbol alone. Hidden while the dice roll, as it would
 * tell the attack's crit.
 */
function showCritical(message, root, own, button) {
  ownIn(root, ".pill.critical", own).forEach(p => p.remove());
  if ( !button || !message.rolls[0]?.isCritical || isRolling(message) ) return;
  if ( (canChange(message) || waitsForGM(message)) && (switchesCritical(message) || isFixed(message)) ) return;
  const crit = labelled(element("span", "steady-rolls-mode critical", { role: "img" }), game.i18n.localize("DND5E.Critical"));
  crit.append(critText());
  onBar(button, crit);
}

/** A critical's face: "Crit" in words, a chip by the total (clearer than a symbol), gold when on. */
function critText() {
  return element("span", "", { textContent: game.i18n.localize("STEADY_ROLLS.Crit"), inert: true });
}

/** While new dice roll after a switch or reroll, mark their results in the breakdown (`data-steady-rolls-new`). */
function markBreakdowns(message, root, own) {
  if ( !isRolling(message) ) return;
  const added = message.rolls.map(roll => roll.options?.[MODULE_ID]?.fresh ?? {});
  if ( !added.some(a => Object.keys(a).length) ) return;
  for ( const { item, part, roll, key, index } of locateResults(message, root, own) ) {
    if ( !added[roll][key]?.includes(index) ) continue;
    item.dataset.steadyRollsNew = "";
    part.dataset.steadyRollsNew = "";
  }
}

/**
 * Mark a roll's button: no outcome symbol (the total's colour says it, against the DC in the
 * caption); a natural 20 or 1 colours its die (`data-steady-rolls-natural`); changed by the last switch or reroll
 * (`data-steady-rolls-changed`), with its new d20 results (`data-steady-rolls-new`), for masking.
 * A roll with more than one d20 shows the kept one last, the dropped ones before it, drawn behind
 * it; not the results replaced by rerolls.
 */
function markRoll(button, roll) {
  button.querySelector(".icons")?.replaceChildren();
  const added = roll?.options?.[MODULE_ID]?.fresh;
  if ( added ) button.dataset.steadyRollsChanged = "";
  const d20 = roll?.validD20Roll ? roll.d20 : null;
  const element = button.querySelector(".d20die");
  if ( !d20 || !element ) return;
  const key = keyed(diceOf(roll) ?? []).find(k => k.die === d20)?.key;
  const isNew = index => !!added?.[key]?.includes(index);
  const shown = d20.results.map((result, index) => ({ result, index }))
    .filter(({ result }) => result.active || result.discarded)
    .sort((a, b) => a.result.active - b.result.active);
  // A natural 20 or 1 colours its die on every roll, whatever its threshold or outcome.
  const tone = result => (result.result === d20.faces) ? "max" : (result.result === 1) ? "min" : null;
  if ( shown.length < 2 ) {
    if ( shown.length && isNew(shown[0].index) ) element.dataset.steadyRollsNew = "";
    if ( shown.length && tone(shown[0].result) ) element.dataset.steadyRollsNatural = tone(shown[0].result);
    return;
  }
  element.classList.add("steady-rolls-d20s");
  element.replaceChildren(...shown.map(({ result, index }) => {
    const span = document.createElement("span");
    span.className = `steady-rolls-d20${result.active ? "" : " dropped"}`;
    if ( isNew(index) ) span.dataset.steadyRollsNew = "";
    if ( tone(result) ) span.dataset.steadyRollsNatural = tone(result);
    span.innerHTML = '<i class="fa-fw fa-solid fa-hexagon fa-rotate-90" inert></i><span class="roll"></span>';
    span.querySelector(".roll").textContent = result.count ?? result.result;
    return span;
  }));
}

/**
 * A roll's breakdown inline, the last line of its row, instead of dnd5e's popover: the roll's button
 * opens and closes it, a chevron says so on a caption (a damage row has none), and it stays open
 * across redraws. Not a save in a target's row: its breakdown goes to the row's drawer (list.mjs).
 */
function disclose(message, button, index) {
  const row = button.closest(".steady-rolls-roll");
  const breakdown = row?.querySelector(":scope > .roll-breakdown");
  if ( !breakdown || button.disabled || button.closest(".steady-rolls-outcome") ) return;
  // The breakdowns open, by roll index, in the message's memory: kept open across redraws (a switch, a reroll).
  const expanded = memoOf(message).expanded ??= new Set();
  breakdown.removeAttribute("popover");
  button.popoverTargetElement = null;
  const show = open => {
    setOpen(breakdown, open);
    button.ariaExpanded = String(open);
  };
  show(expanded.has(index));
  button.addEventListener("click", () => {
    const open = !expanded.delete(index);
    if ( open ) expanded.add(index);
    show(open);
  });
  const caption = row.querySelector(":scope > .steady-rolls-caption");
  if ( !caption ) return;
  const chevron = document.createElement("i");
  chevron.className = "fa-solid fa-chevron-down steady-rolls-chevron";
  chevron.inert = true;
  caption.append(chevron);
}

/** A roll's bar: its controls, then its button. Every roll has one, so every row is laid out alike. */
function barOf(button) {
  let bar = button.closest(".steady-rolls-bar");
  if ( bar ) return bar;
  bar = document.createElement("span");
  bar.className = "steady-rolls-bar";
  button.replaceWith(bar);
  bar.append(button);
  return bar;
}

/** Put controls on a roll's bar, before its button: siblings of it, so they neither open nor highlight it. */
function onBar(button, ...toggles) {
  barOf(button);
  button.before(...toggles.filter(Boolean));
}

/**
 * A roll's row: marked, with its bar, without dnd5e's dice icon; a d20 roll's laid out around its
 * total (`data-steady-rolls-d20`: its kind). A roll on a card of its own, or folded where its row is the card's
 * (`data-steady-rolls-tagged`: a concentration prompt), gets a caption, the first line of its box:
 * its kind's icon, what it is, its DC (on a card without an item header, out of the message
 * header's flavor). A death save shows its tally where controls go.
 */
function frame(message, button, root, own, index) {
  const row = button.closest(".icon-row") ?? boxed(button);
  if ( !row ) return;
  row.classList.add("steady-rolls-roll");
  if ( ["attack", "check", "save"].includes(message.type) ) row.dataset.steadyRollsD20 = message.type;
  row.querySelector(":scope > i.fa-dice")?.remove();
  // The tag's context goes in the bar, between the controls and the roll (ordered by CSS).
  const context = row.querySelector(":scope > .steady-rolls-context");
  if ( context ) barOf(button).prepend(context);
  else barOf(button);
  if ( index || (own && !("steadyRollsTagged" in own.dataset)) ) return;
  if ( !row.querySelector(":scope > :is(.steady-rolls-tag, .steady-rolls-caption)") ) {
    let text = "";
    if ( !own && !root.querySelector(".card-header") ) {
      const flavor = root.querySelector(".message-header .flavor-text");
      text = flavor?.textContent.trim() || message.flavor || "";
      flavor?.remove();
    }
    const parts = titleOf(message) ?? (text ? [text] : null);
    if ( parts ) row.prepend(caption(message, parts, text));
  }
  const pips = own ? null : deathPips(message);
  if ( pips ) button.before(pips);
}

/**
 * A d20 test's title from its data: the ability, short, then what it is for and its DC, secondary
 * ("Dex · Acrobatics · DC 15", "Wis save · DC 13", "Str check", "Concentration · DC 10", "Death
 * save · DC 10"). A roll for a skill, tool or initiative is a check: its ability alone names it; an
 * ability alone says check or save. The DC only where dnd5e shows it to this user. Null for other
 * rolls: the flavor is used.
 * @returns {[string, string?]|null}
 */
export function titleOf(message) {
  if ( message.type === "hitDie" ) return hitDiceTitle(message.rolls ?? []);
  const target = message.rolls?.[0]?.options?.target;
  return titleFrom(message.type, message.system ?? {}, seesChallenge(message) ? target : null);
}

/**
 * Hit dice's title: "Hit dice", and what was rolled, by die ("3d10", "2d10 + 1d8"); the box's total
 * is what they healed (collapseHitDice).
 */
function hitDiceTitle(rolls) {
  const counts = new Map();
  for ( const die of rolls.flatMap(roll => roll.dice ?? []) ) counts.set(die.faces, (counts.get(die.faces) ?? 0) + (die.number ?? 1));
  const dice = [...counts].map(([faces, number]) => `${number}d${faces}`).join(" + ");
  return [game.i18n.localize("STEADY_ROLLS.Title.hitDie"), dice || null];
}

/**
 * Hit dice on one card (hitdice.mjs): one roll box, its total what they all healed, their
 * breakdowns one after another in it. dnd5e draws a box per roll: the first takes the others'
 * breakdowns and the sum, and they go. Run once every roll is decorated: each die keeps its reroll,
 * and a die still rolling keeps the total masked (the sum would tell it).
 */
export function collapseHitDice(message, root, own = null) {
  if ( (message.type !== "hitDie") || (message.rolls.length < 2) ) return;
  const rows = ownIn(root, ".steady-rolls-roll", own);
  const [first, ...rest] = rows;
  const button = first?.querySelector("button.dice-roll");
  const tooltip = first?.querySelector(".roll-breakdown .dice-tooltip");
  if ( !button || !tooltip ) return;
  const rolling = rows.map(row => row.querySelector("button.dice-roll.steady-rolls-rolling")).find(Boolean);
  for ( const row of rest ) {
    tooltip.append(...(row.querySelector(".roll-breakdown .dice-tooltip")?.children ?? []));
    row.remove();
  }
  const total = button.querySelector(".total");
  if ( rolling ) {
    button.classList.add("steady-rolls-rolling");
    button.setAttribute("aria-busy", "true");
    total?.replaceChildren(...(rolling.querySelector(".total")?.cloneNode(true).childNodes ?? []));
  }
  else if ( total ) total.textContent = String(message.rolls.reduce((sum, roll) => sum + (roll.total ?? 0), 0));
}

/**
 * A d20 test's title from what it is, rolled or still to roll (a prompt's button, a save in a list):
 * `kind` "check" or "save"; `system` its ability, skill, tool and type ("death", "concentration",
 * "initiative"); `dc` the DC this user may see, or null. As titleOf.
 * @returns {[string, string?]|null}
 */
export function titleFrom(kind, system, dc = null) {
  const { skills } = CONFIG.DND5E;
  const shown = Number.isFinite(dc) ? `${game.i18n.localize("DND5E.AbbreviationDC")} ${dc}` : null;
  const titled = (name, detail = null) => [name, [detail, shown].filter(Boolean).join(" · ") || null];
  if ( kind === "save" ) {
    if ( system.type === "death" ) return titled(game.i18n.localize("STEADY_ROLLS.Title.death"));
    if ( system.type === "concentration" ) return titled(game.i18n.localize("DND5E.Concentration"));
  }
  const ability = abbreviation(system.ability);
  if ( !ability || !["check", "save"].includes(kind) ) return null;
  const detail = (kind === "save") ? null
    : system.skill ? skills[system.skill]?.label
    : system.tool ? dnd5e.documents.Trait.keyLabel(system.tool, { trait: "tool" })
    : (system.type === "initiative") ? game.i18n.localize("DND5E.Initiative") : null;
  if ( detail ) return titled(ability, detail);
  // A save by the ability's full name ("Constitution save"): short, "Con save" read as a word of its own.
  const named = (kind === "save") ? (game.i18n.localize(CONFIG.DND5E.abilities[system.ability]?.label ?? "") || ability) : ability;
  return titled(game.i18n.format(`STEADY_ROLLS.Title.${kind}`, { ability: named }));
}

/** Caption icons of rolls by kind (the attack's is set by strikes.mjs): d20 tests, hit dice and hit points. */
export const CAPTION_ICONS = { check: "fa-dice-d20", save: "fa-shield-heart", hitDie: "fa-heart-pulse", hitPoints: "fa-heart-pulse" };

/**
 * A roll dnd5e draws bare on its card (a hit die, hit points, a recharge: its button and breakdown
 * straight in the content), put in a roll box as every other roll, so it gets its caption and bar.
 * Null for a roll in anything else.
 */
function boxed(button) {
  if ( !button.parentElement?.matches(".message-content") ) return null;
  const row = element("section", "icon-row");
  const breakdown = button.nextElementSibling?.matches(".roll-breakdown") ? button.nextElementSibling : null;
  button.before(row);
  row.append(button, ...(breakdown ? [breakdown] : []));
  return row;
}

/** An ability's abbreviation, capitalized (dnd5e's are lower case: "dex"). */
export function abbreviation(key) {
  const label = CONFIG.DND5E.abilities[key]?.abbreviation;
  return label ? game.i18n.localize(label).capitalize() : null;
}

/**
 * A roll's caption, the first line of its box: its kind's icon, its name, then its detail and DC,
 * muted; in full in its icon's tooltip (the flavor, or dnd5e's full names), the icon above the
 * roll's button so it can be hovered.
 */
function caption(message, [name, detail], text) {
  const p = element("p", "steady-rolls-caption");
  const ability = CONFIG.DND5E.abilities[message.system?.ability]?.label;
  const full = text || [name.replace(abbreviation(message.system?.ability) ?? "", ability ?? ""), detail]
    .filter(Boolean).join(" · ");
  const icon = CAPTION_ICONS[message.type];
  if ( icon ) {
    p.append(labelled(element("i", `fa-solid ${icon}`, { role: "img" }), full));
  }
  p.append(element("span", "", { textContent: name }));
  if ( detail ) p.append(element("span", "steady-rolls-context", { textContent: detail }));
  return p;
}

/* -------------------------------------------- */
/*  Death saves                                 */
/* -------------------------------------------- */

/** Death save tallies by message, from the roll until the message records them. */
const tallies = new WeakMap();

/**
 * dnd5e.rollDeathSaveV2, before the actor is updated: the tally after this save, which dnd5e keeps
 * only on the actor. A save that ends the count (stable, revived, dead) shows it full.
 */
export function onRollDeathSave(rolls, { subject, updates = {}, outcome } = {}) {
  const message = rolls?.[0]?.parent;
  const death = subject?.system.attributes?.death;
  if ( !message || !death ) return;
  const now = field => updates[`system.attributes.death.${field}`] ?? death[field] ?? 0;
  const tally = { success: now("success"), failure: now("failure") };
  if ( (outcome === "stable") || (outcome === "revive") ) Object.assign(tally, { success: 3, failure: death.failure ?? 0 });
  else if ( outcome === "death" ) Object.assign(tally, { success: death.success ?? 0, failure: 3 });
  tallies.set(message, tally);
}

/** dnd5e.postRollDeathSave: the tally recorded on the save's message, once, by its roller (its author). */
export function onPostRollDeathSave(rolls, { message } = {}) {
  const tally = message && tallies.get(message);
  if ( !tally ) return;
  tallies.delete(message);
  return message.setFlag(MODULE_ID, "death", tally);
}

/** A death save's tally as pips, successes then failures, once its dice have landed (they would tell the result). */
function deathPips(message) {
  const tally = message.getFlag(MODULE_ID, "death");
  if ( !tally || isRolling(message) ) return null;
  const count = (kind, n) => game.i18n.format(`STEADY_ROLLS.Death.${kind}.${game.i18n.pluralRules.select(n)}`, { count: n });
  const pips = document.createElement("span");
  pips.className = "steady-rolls-pips";
  pips.role = "img";
  pips.ariaLabel = `${count("Success", tally.success)}, ${count("Failure", tally.failure)}`;
  pips.innerHTML = ["success", "failure"].map(kind => [0, 1, 2]
    .map(i => `<span${(i < tally[kind]) ? ` class="${kind}"` : ""}></span>`).join("")).join("");
  return pips;
}

/** A control chip: a toggle (pressed or not) with its icon; without them, a radio its caller fills. */
function modeButton(icon, label, pressed, onClick) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "steady-rolls-mode";
  button.ariaLabel = game.i18n.localize(label);
  if ( pressed !== null ) button.ariaPressed = String(pressed);
  button.dataset.tooltip = "";
  if ( icon ) button.innerHTML = `<i class="fa-solid ${icon}" inert></i>`;
  // Without an action (dice rolling, or kept as rolled): shown with its tooltip, but inert (aria-disabled,
  // which keeps the tooltip).
  if ( !onClick ) {
    button.ariaDisabled = "true";
    button.addEventListener("click", event => event.stopPropagation());
    return button;
  }
  button.addEventListener("click", async event => {
    event.stopPropagation();
    button.disabled = true;
    await attempt("switch the roll", onClick);
    button.disabled = false;
  });
  return button;
}

/* -------------------------------------------- */
/*  Switching                                   */
/* -------------------------------------------- */

/**
 * Replace one roll of a message by `build(old)`: { roll, dice }, or null to keep it. An attack's
 * damage follows its new critical, and the new dice of both are thrown at once.
 * @param {ChatMessage5e} message
 * @param {number} index
 * @param {"advantage"|"reroll"|"undo"} cause  For other modules (rebuild.mjs changeRolls).
 * @param {(old: Roll) => Promise<{ roll: Roll, dice: Die[] }|null>} build
 * @param {(rolls: Roll[]) => object} [changes]  Other changes to save with the new rolls.
 * @returns {Promise<{ old: Roll, roll: Roll }|null>}
 */
export async function replaceRoll(message, index, cause, build, changes = () => ({})) {
  let old;
  let roll;
  const saved = await changeRolls(message, cause, async current => {
    old = current[index];
    const built = old ? await build(old) : null;
    if ( !built ) return null;
    roll = built.roll;
    const rolls = current.with(index, roll);
    return { rolls, dice: built.dice, ...changes(rolls) };
  });
  if ( !saved ) return null;
  throwAll([saved, ...await followCritical(message, old, roll, saved.masked)]);
  return { old, roll };
}

/**
 * Switch one d20 roll to advantage, disadvantage or normal. While its first die still rolls, the
 * new roll is masked whole: its kept die is not known before both land.
 */
function setAdvantage(message, index, mode) {
  const whole = isRolling(message);
  return replaceRoll(message, index, "advantage", async old => {
    const roll = buildD20(old, mode);
    const dice = await evaluateWith([old], [roll]);
    if ( whole ) delete roll.options[MODULE_ID].fresh;
    return { roll, dice };
  }, rolls => ({ flavor: advantageFlavor(message.flavor, rolls), mask: whole }));
}

/**
 * When an attack roll changes its critical, switch its damage to match: only damage still
 * matching the attack's old critical, so a damage switched by hand stays. While the attack's
 * dice roll (`masked`), the damage is masked whole: its change would tell the crit.
 * @returns {Promise<object[]>}  The saved damage, for throwAll.
 */
async function followCritical(message, old, roll, masked) {
  if ( (message.type !== "attack") || (old.isCritical === roll.isCritical) ) return [];
  const usage = message.system.origin;
  const damage = (usage?.getAssociatedRolls?.("damage") ?? []).filter(m => switchesCritical(m) && canChange(m)
    && (m.getFlag(MODULE_ID, "attack") === message.id) && (m.rolls[0].isCritical === old.isCritical));
  const thrown = [];
  for ( const m of damage ) thrown.push(await switchCritical(m, roll.isCritical, { whole: masked }));
  return thrown.filter(Boolean);
}

/** Switch all damage rolls of a message to critical or normal. */
async function setCritical(message, isCritical) {
  // Switched while its dice roll: the whole damage stays masked until the last throw lands.
  const saved = await switchCritical(message, isCritical, { whole: isRolling(message), hand: true });
  if ( saved ) throwAll([saved]);
}

/**
 * @param {object} [options]
 * @param {boolean} [options.whole]  Mask the whole damage until the dice land, not only its new dice.
 * @param {boolean} [options.hand]   Switched by hand: its critical shows while it rolls (not one following its attack's).
 */
function switchCritical(message, isCritical, { whole = false, hand = false } = {}) {
  return changeRolls(message, "critical", async current => {
    const rolls = current.map(old => buildDamage(old, isCritical));
    const dice = await evaluateWith(current, rolls);
    for ( const roll of rolls ) {
      if ( whole ) delete roll.options[MODULE_ID].fresh;
      if ( hand ) roll.options[MODULE_ID].hand = true;
      else delete roll.options[MODULE_ID].hand;
    }
    return { rolls, dice, mask: whole };
  });
}

/** The message flavor with dnd5e's advantage tag for the new rolls. */
function advantageFlavor(flavor = "", rolls) {
  const tag = key => ` (${game.i18n.localize(key)})`;
  for ( const key of ["DND5E.Advantage", "DND5E.Disadvantage"] ) {
    if ( flavor.endsWith(tag(key)) ) flavor = flavor.slice(0, -tag(key).length);
  }
  if ( rolls.every(r => r.hasAdvantage) ) flavor += tag("DND5E.Advantage");
  else if ( rolls.every(r => r.hasDisadvantage) ) flavor += tag("DND5E.Disadvantage");
  return flavor;
}
