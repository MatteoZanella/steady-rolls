/**
 * Roll modes switched after the roll (advantage, disadvantage, critical), and the drawing of a
 * roll's row: caption, d20s, inline breakdown, death save tally.
 */
import { resistsFor, seesChallenge, showsResisted } from "./access.mjs";
import { deathResist } from "./death.mjs";
import { MODULE_ID, attempt, badge, element, format, glyph, labelled, localize, memoOf, ownIn, setOpen } from "./common.mjs";
import { isPlaying, isRolling } from "./dice.mjs";
import {
  buildD20, buildDamage, canChange, canModify, changeRolls, diceOf, evaluateWith, isFixed, keyed,
  locateResults, rebuildKind, throwAll, waitsForGM
} from "./rebuild.mjs";
import { refreshCards } from "./strikes.mjs";

/** A control's label plus why it is disabled: no GM connected to save the change. */
function needsGM(label) {
  return `${localize(label)} · ${localize("STEADY_ROLLS.NeedsGM")}`;
}

/* -------------------------------------------- */
/*  Eligibility                                 */
/* -------------------------------------------- */

function switchesAdvantage(message) {
  return rebuildKind(message) === "d20";
}

/** Only attacks crit: an attack's damage or a damage activity added to one (a smite), not a save's. */
function canCrit(message) {
  if ( message.type !== "damage" ) return false;
  return ["attack", "damage"].includes(message.getAssociatedActivity()?.type) || !!message.rolls[0]?.isCritical;
}

function switchesCritical(message) {
  return canCrit(message) && (rebuildKind(message) === "damage");
}

/* -------------------------------------------- */
/*  Rendering                                   */
/* -------------------------------------------- */

/** dnd5e.renderChatMessage: draw each roll's row and put its mode controls on its bar. */
export function decorateRolls(message, root, summary = null) {
  const buttons = ownIn(root, "button.dice-roll", summary);
  buttons.forEach((button, index) => {
    frame(message, button, root, summary, index);
    markRoll(button, message.rolls[index]);
    disclose(message, button, index);
  });
  markBreakdowns(message, root, summary);
  if ( message.type === "damage" ) showCritical(message, root, summary, buttons[0]);
  // Blocked: the owner without a GM to save the change sees the toggles disabled, saying why.
  const blocked = waitsForGM(message);
  const modifiable = canModify(message) || blocked;
  // Toggles stay in place but inert while dice roll, so they don't flicker; the thrower can still switch.
  const rolling = isRolling(message);
  const inert = blocked || (rolling && !isPlaying(message));
  // A roll whose result can't follow any more (rebuild.mjs rebuildKind) keeps its arrows, locked.
  const switches = switchesAdvantage(message);
  const locked = message.system?.resisted || ["death", "initiative"].includes(message.system?.type);
  if ( switches || locked ) showAdvantage(message, buttons, { blocked, modifiable, inert: inert || !switches });
  if ( modifiable && buttons[0] && canCrit(message) ) {
    // While the damage rolls, showing its critical would leak the attack's; unless switched by hand.
    const critical = !!message.rolls[0].isCritical;
    const switched = message.rolls.some(roll => roll.options?.[MODULE_ID]?.fresh || roll.options?.[MODULE_ID]?.hand);
    const shown = critical && (!rolling || switched);
    // A hidden critical can't be switched off: the toggle would read "off" and turn it off.
    const toggle = switchesCritical(message)
      ? modeButton(null, blocked ? needsGM("DND5E.Critical") : "DND5E.Critical", shown,
        (critical && !shown) || inert ? null : () => setCritical(message, !critical))
      : isFixed(message) ? modeButton(null, "STEADY_ROLLS.CriticalFixed", shown) : null;
    toggle?.classList.add("critical");
    toggle?.append(critText());
    if ( toggle ) onBar(buttons[0], toggle);
  }
  showResist(message, root, summary, buttons[0]);
}

/** Advantage/disadvantage as one radio group: neither checked is normal; read-only users get a chip. */
function showAdvantage(message, buttons, { blocked, modifiable, inert }) {
  const { ADVANTAGE, DISADVANTAGE, NORMAL } = CONFIG.Dice.D20Roll.ADV_MODE;
  const modes = [[DISADVANTAGE, "fa-location-arrow-up fa-flip-vertical", "DND5E.Disadvantage"], [ADVANTAGE, "fa-location-arrow-up", "DND5E.Advantage"]];
  buttons.forEach((button, index) => {
    const current = message.rolls[index]?.options.advantageMode;
    if ( current === undefined ) return;
    if ( !modifiable ) {
      const [mode, icon, label] = modes.find(([mode]) => mode === current) ?? [];
      return icon && onBar(button, chip(icon, label, (mode === ADVANTAGE) ? "advantage" : "disadvantage"));
    }
    const group = element("span", "steady-rolls-segmented", { role: "radiogroup", ariaLabel: localize("DND5E.AdvantageMode") });
    group.append(...modes.map(([mode, icon, label]) => {
      const radio = modeButton(icon, blocked ? needsGM(label) : label, null, inert ? null : () => setAdvantage(message, index, (current === mode) ? NORMAL : mode));
      radio.role = "radio";
      radio.ariaChecked = String(current === mode);
      return radio;
    }));
    onBar(button, group);
  });
}

function chip(icon, label, side) {
  const span = badge(icon, localize(label), "steady-rolls-mode");
  span.dataset.side = side;
  return span;
}

/** Legendary Resistance as a toggle on a failed save's total, replacing dnd5e's Resist button. */
function showResist(message, root, summary, button) {
  const actor = message.getAssociatedActor?.();
  if ( !button || (message.type !== "save") || !actor?.system.resources?.legres?.max ) return;
  for ( const resist of ownIn(root, 'button[data-action="resistSave"]', summary) ) {
    const item = resist.parentElement?.matches("li") ? resist.parentElement : resist;
    const row = item.closest("section.icon-row");
    item.remove();
    if ( row && !row.querySelector("button") ) row.remove();
  }
  const resisted = !!message.system.resisted;
  const failed = message.rolls.some(r => r.isFailure);
  if ( !resisted && !failed ) return;
  const result = button.querySelector(".result");
  const total = result?.querySelector(".total");
  if ( !total || isRolling(message) ) return;
  const bar = barOf(button);
  const shown = resisted && showsResisted(message);
  bar.toggleAttribute("data-steady-rolls-resisted", shown);
  const acts = resistsFor(message);
  if ( !shown && !acts ) return;
  // legresLeft: this client's optimistic count while the server hasn't answered (setResisted).
  const { max } = actor.system.resources.legres;
  const value = memoOf(message).legresLeft ?? actor.system.resources.legres.value;
  // A death save resisted before this snapshot existed (dnd5e's own Resist) can't be undone.
  const canUndo = resisted && ((message.system.type !== "death") || !!message.getFlag(MODULE_ID, "resisted"));
  const face = element("span", "steady-rolls-resist-face");
  face.ariaHidden = "true";
  face.append(glyph("resist"));
  total.append(face);
  if ( !acts ) {
    result.dataset.tooltip = localize("DND5E.LegendaryResistance.Resisted");
    return;
  }
  const can = resisted ? canUndo : (value > 0);
  const action = can ? () => setResisted(message, !resisted) : null;
  const label = can ? format("STEADY_ROLLS.Resist.Change", { from: value, to: resisted ? Math.min(value + 1, max) : value - 1 })
    : (resisted ? "DND5E.LegendaryResistance.Resisted" : "STEADY_ROLLS.ResistNone");
  const toggle = modeButton(null, label, resisted, action);
  toggle.classList.add("resist");
  toggle.dataset.tooltip = "";
  result.dataset.tooltip = toggle.ariaLabel;
  result.classList.add("steady-rolls-resistible");
  result.dataset.steadyRollsResist = resisted ? "on" : "off";
  result.toggleAttribute("data-steady-rolls-locked", !action);
  bar.append(toggle);
  // A click on the total toggles resistance instead of opening the breakdown.
  button.addEventListener("click", event => {
    if ( !event.target.closest(".result") ) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    toggle.click();
  }, { capture: true });
}

/** Resist a failed save or undo it, in one batch as dnd5e's resistSave does. */
async function setResisted(message, resisted) {
  // Read now: a token's actor is rebuilt on update.
  const actor = message.getAssociatedActor();
  const death = (message.system.type === "death") ? deathResist(message, actor, resisted) : { actor: {}, message: {} };
  if ( !death ) return;
  const { spent, value } = actor.system.resources.legres;
  // Optimistic: the server takes about half a second to answer. Reverted if the update fails.
  const memo = memoOf(message);
  const tally = message.getFlag(MODULE_ID, "death");
  const show = (on, left) => {
    message.updateSource({ "system.resisted": on });
    if ( tally ) message.updateSource({ [`flags.${MODULE_ID}.death`]: (on === resisted) ? death.message[`flags.${MODULE_ID}.death`] : tally });
    if ( left === undefined ) delete memo.legresLeft;
    else memo.legresLeft = left;
    ui.chat?.updateMessage(message);
    refreshCards(message, { system: {} });
  };
  show(resisted, resisted ? value - 1 : value + 1);
  try {
    await actor.performBulkUpdate({
      actor: { ...death.actor, "system.resources.legres.spent": resisted ? spent + 1 : Math.max(spent - 1, 0) },
      operations: [{ action: "update", documentName: "ChatMessage", updates: [{ ...death.message, _id: message.id, "system.resisted": resisted }] }]
    });
    delete memo.legresLeft;
  }
  catch(err) {
    show(!resisted);
    throw err;
  }
}

/** A read-only "Crit" chip in place of dnd5e's Critical tag; hidden while dice roll, as it would leak the attack's crit. */
function showCritical(message, root, summary, button) {
  ownIn(root, ".pill.critical", summary).forEach(p => p.remove());
  if ( !button || !message.rolls[0]?.isCritical || isRolling(message) ) return;
  if ( (canChange(message) || waitsForGM(message)) && (switchesCritical(message) || isFixed(message)) ) return;
  const crit = labelled(element("span", "steady-rolls-mode critical", { role: "img" }), localize("DND5E.Critical"));
  crit.append(critText());
  onBar(button, crit);
}

function critText() {
  return element("span", "", { textContent: localize("STEADY_ROLLS.Crit"), inert: true });
}

/** While new dice roll after a switch or reroll, mark their results in the breakdown. */
function markBreakdowns(message, root, summary) {
  if ( !isRolling(message) ) return;
  const added = message.rolls.map(roll => roll.options?.[MODULE_ID]?.fresh ?? {});
  if ( !added.some(a => Object.keys(a).length) ) return;
  for ( const { item, part, roll, key, index } of locateResults(message, root, summary) ) {
    if ( !added[roll][key]?.includes(index) ) continue;
    item.dataset.steadyRollsNew = "";
    part.dataset.steadyRollsNew = "";
  }
}

/** Mark a roll's button for CSS: natural 20/1, new results, and every kept/dropped d20 drawn. */
function markRoll(button, roll) {
  button.querySelector(".icons")?.replaceChildren();
  const added = roll?.options?.[MODULE_ID]?.fresh;
  if ( added ) button.dataset.steadyRollsChanged = "";
  const d20 = roll?.validD20Roll ? roll.d20 : null;
  const die = button.querySelector(".d20die");
  if ( !d20 || !die ) return;
  const key = keyed(diceOf(roll) ?? []).find(k => k.die === d20)?.key;
  const isNew = index => !!added?.[key]?.includes(index);
  const shown = d20.results.map((result, index) => ({ result, index }))
    .filter(({ result }) => result.active || result.discarded)
    .sort((a, b) => a.result.active - b.result.active);
  // By face, not dnd5e's crit threshold.
  const tone = result => (result.result === d20.faces) ? "max" : (result.result === 1) ? "min" : null;
  if ( shown.length < 2 ) {
    if ( shown.length && isNew(shown[0].index) ) die.dataset.steadyRollsNew = "";
    if ( shown.length && tone(shown[0].result) ) die.dataset.steadyRollsNatural = tone(shown[0].result);
    return;
  }
  die.classList.add("steady-rolls-d20s");
  die.replaceChildren(...shown.map(({ result, index }) => {
    const span = element("span", `steady-rolls-d20${result.active ? "" : " dropped"}`);
    if ( isNew(index) ) span.dataset.steadyRollsNew = "";
    if ( tone(result) ) span.dataset.steadyRollsNatural = tone(result);
    span.append(glyph("d20Face"), element("span", "roll", { textContent: result.count ?? result.result }));
    return span;
  }));
}

/**
 * Show a roll's breakdown inline instead of dnd5e's popover, kept open across redraws.
 * Not for a save in a target's row: list.mjs puts that one in the row's drawer.
 */
function disclose(message, button, index) {
  const row = button.closest(".steady-rolls-roll");
  const breakdown = row?.querySelector(":scope > .roll-breakdown");
  if ( !breakdown || button.disabled || button.closest(".steady-rolls-outcome") ) return;
  const expanded = memoOf(message).expanded ??= new Set();
  breakdown.removeAttribute("popover");
  button.popoverTargetElement = null;
  const show = open => {
    setOpen(breakdown, open);
    button.ariaExpanded = String(open);
  };
  show(expanded.has(index));
  button.addEventListener("click", () => {
    const open = !expanded.has(index);
    expanded[open ? "add" : "delete"](index);
    show(open);
  });
  const caption = row.querySelector(":scope > .steady-rolls-caption");
  if ( !caption ) return;
  caption.append(glyph("chevron", { className: "steady-rolls-chevron" }));
}

/** A roll's bar (its controls, then its button), created on first use. */
function barOf(button) {
  let bar = button.closest(".steady-rolls-bar");
  if ( bar ) return bar;
  bar = element("span", "steady-rolls-bar");
  button.replaceWith(bar);
  bar.append(button);
  return bar;
}

/** Controls go beside the button, not in it, so clicking them doesn't open the breakdown. */
function onBar(button, ...toggles) {
  barOf(button);
  button.before(...toggles.filter(Boolean));
}

/**
 * Set up a roll's row: its bar, and for a roll on its own card a caption (taken from the header
 * flavor when there's no item header) and a death save's tally.
 */
function frame(message, button, root, summary, index) {
  const row = button.closest(".icon-row") ?? boxed(button);
  if ( !row ) return;
  row.classList.add("steady-rolls-roll");
  if ( ["attack", "check", "save"].includes(message.type) ) row.dataset.steadyRollsD20 = message.type;
  row.querySelector(":scope > i.fa-dice")?.remove();
  const context = row.querySelector(":scope > .steady-rolls-context");
  const bar = barOf(button);
  if ( context ) bar.prepend(context);
  if ( index || (summary && !("steadyRollsTagged" in summary.dataset)) ) return;
  if ( !row.querySelector(":scope > :is(.steady-rolls-tag, .steady-rolls-caption)") ) {
    let text = "";
    if ( !summary && !root.querySelector(".card-header") ) {
      const flavor = root.querySelector(".message-header .flavor-text");
      text = flavor?.textContent.trim() || message.flavor || "";
      flavor?.remove();
    }
    const parts = titleOf(message, { dc: false }) ?? (text ? [text] : null);
    if ( parts ) row.prepend(caption(message, parts, text));
  }
  const dc = dcOf(message);
  if ( (dc !== null) && !bar.querySelector(":scope > .steady-rolls-dc") ) bar.append(dcBadge(dc));
  const pips = summary ? null : deathPips(message, root);
  if ( pips ) button.before(pips);
}

/**
 * A roll's caption title and detail ("Check", "Dexterity (Acrobatics) · DC 15"); null to fall back on the flavor.
 * @returns {[string, string?]|null}
 */
export function titleOf(message, { dc = true } = {}) {
  if ( message.type === "hitDie" ) return hitDiceTitle(message.rolls ?? []);
  return titleFrom(message.type, message.system ?? {}, dc ? dcOf(message) : null);
}

/** A check's or save's DC, where this user may see it; else null. */
function dcOf(message) {
  if ( !["check", "save"].includes(message.type) ) return null;
  const target = message.rolls?.[0]?.options?.target;
  return (Number.isFinite(target) && seesChallenge(message)) ? target : null;
}

/**
 * A card's DC, in the empty start of its d20 row, across from the die (as roll-call.hbs draws it on a roll to
 * make): a badge, it only tells. A save list keeps its DC in its caption.
 */
export function dcBadge(dc) {
  const badge = element("span", "steady-rolls-badge steady-rolls-dc");
  badge.append(element("span", "label", { textContent: localize("DND5E.AbbreviationDC") }), " ", element("span", "value", { textContent: String(dc) }));
  return badge;
}

/** "Hit dice" with what was rolled ("2d10 + 1d8"). */
function hitDiceTitle(rolls) {
  const counts = new Map();
  for ( const die of rolls.flatMap(roll => roll.dice ?? []) ) counts.set(die.faces, (counts.get(die.faces) ?? 0) + (die.number ?? 1));
  const dice = [...counts].map(([faces, number]) => `${number}d${faces}`).join(" + ");
  return [localize("STEADY_ROLLS.Title.hitDie"), dice || null];
}

/**
 * Merge dnd5e's one-box-per-roll hit dice into one box with the summed total. Run after every
 * roll is decorated, so each keeps its reroll; a die still rolling keeps the total masked.
 */
export function collapseHitDice(message, root, summary = null) {
  if ( message.type !== "hitDie" ) return;
  const rows = ownIn(root, ".steady-rolls-roll", summary);
  const [first, ...rest] = rows;
  const button = first?.querySelector("button.dice-roll");
  const tooltip = first?.querySelector(".roll-breakdown .dice-tooltip");
  if ( !button || !tooltip ) return;
  const rolling = rows.map(row => row.querySelector("button.dice-roll.steady-rolls-rolling")).find(Boolean);
  for ( const row of rest ) {
    tooltip.append(...(row.querySelector(".roll-breakdown .dice-tooltip")?.children ?? []));
    row.remove();
  }
  // As a damage's breakdown: every die in one part, its total their sum.
  const parts = [...tooltip.querySelectorAll(":scope > .tooltip-part:not(.constant-term)")];
  const values = parts.map(p => Number(p.querySelector(".total .value")?.textContent));
  const dice = values.every(Number.isFinite) ? values.reduce((a, b) => a + b, 0) : null;
  const list = parts[0]?.querySelector(".dice-rolls");
  for ( const other of parts.slice(1) ) {
    list?.append(...other.querySelectorAll(".dice-rolls > li"));
    other.remove();
  }
  const total = button.querySelector(".total");
  if ( rolling ) {
    button.classList.add("steady-rolls-rolling");
    button.setAttribute("aria-busy", "true");
    total?.replaceChildren(...(rolling.querySelector(".total")?.cloneNode(true).childNodes ?? []));
    return;
  }
  const healed = message.rolls.reduce((sum, roll) => sum + (roll.total ?? 0), 0);
  if ( total ) total.textContent = String(healed);
  if ( (dice === null) || !list ) return;
  // The bonus (Constitution, inside dnd5e's max(0, …), so no term of its own) after the dice, as a damage's
  // constant ("+6", dnd5e's damage-breakdown markup); the part's total would repeat the roll's.
  const bonus = healed - dice;
  if ( bonus ) {
    const constant = element("li", "constant");
    constant.append(element("span", "sign", { textContent: (bonus < 0) ? "-" : "+" }), String(Math.abs(bonus)));
    list.append(constant);
  }
  parts[0].querySelector(":scope > .dice > .total")?.remove();
}

/**
 * titleOf for a d20 test not necessarily rolled yet (a prompt's button, a save in a list): every
 * caption reads "Title · Type · DC X" ("Check", "Strength (Athletics)", "DC 15").
 * @param {"check"|"save"} kind
 * @param {object} system  Its ability, skill, tool and type ("death", "concentration", "initiative").
 * @param {number|null} dc  The DC this user may see.
 * @returns {[string, string?]|null}
 */
export function titleFrom(kind, system, dc = null) {
  const shown = Number.isFinite(dc) ? `${localize("DND5E.AbbreviationDC")} ${dc}` : null;
  const type = typeFrom(kind, system);
  if ( !type ) return null;
  const title = (system.type === "initiative") ? localize("DND5E.Initiative") : localize(`STEADY_ROLLS.Title.${kind}`);
  return [title, [type, shown].filter(Boolean).join(" · ")];
}

/**
 * What a d20 test is of: its ability in full, with what it is for: "Strength", "Dexterity (Acrobatics)" (a caption
 * too long for its line shortens them: steady-rolls.mjs fitAbilities),
 * "Death", "Concentration".
 * @returns {string|null}
 */
export function typeFrom(kind, system) {
  if ( kind === "save" ) {
    if ( system.type === "death" ) return localize("STEADY_ROLLS.Title.death");
    if ( system.type === "concentration" ) return localize("DND5E.Concentration");
  }
  const label = CONFIG.DND5E.abilities[system.ability]?.label;
  if ( !label || !["check", "save"].includes(kind) ) return null;
  const ability = localize(label);
  const detail = (kind === "save") ? null
    : system.skill ? CONFIG.DND5E.skills[system.skill]?.label
    : system.tool ? dnd5e.documents.Trait.keyLabel(system.tool, { trait: "tool" }) : null;
  return detail ? `${ability} (${detail})` : ability;
}

/**
 * The abilities a d20 test's caption names (typeFrom), as keys ("dex"), for a caption's data-steady-rolls-abilities:
 * only they shorten when it is too long (steady-rolls.mjs fitAbilities), never an item's name or a flavor.
 * @returns {string|null}
 */
export function abilitiesIn(kind, system) {
  if ( !["check", "save"].includes(kind) || ["death", "concentration"].includes(system.type) ) return null;
  return CONFIG.DND5E.abilities[system.ability] ? system.ability : null;
}

/** Caption icons by message type; the attack's is set by strikes.mjs. */
export const CAPTION_ICONS = { check: "fa-dice-d20", save: "fa-shield-heart", hitDie: "fa-heart-pulse", hitPoints: "fa-heart-pulse" };

/** Wrap a roll dnd5e draws bare in the content (hit die, hit points, recharge) in a roll box. */
function boxed(button) {
  if ( !button.parentElement?.matches(".message-content") ) return null;
  const row = element("section", "icon-row");
  const breakdown = button.nextElementSibling?.matches(".roll-breakdown") ? button.nextElementSibling : null;
  button.before(row);
  row.append(button, ...(breakdown ? [breakdown] : []));
  return row;
}

/** dnd5e's abbreviations are lower case ("dex"). */
export function abbreviation(key) {
  const label = CONFIG.DND5E.abilities[key]?.abbreviation;
  return label ? localize(label).capitalize() : null;
}

/** A roll's caption; its icon's tooltip reads it whole. */
function caption(message, [name, detail], text) {
  const p = element("p", "steady-rolls-caption");
  const abilities = abilitiesIn(message.type, message.system ?? {});
  if ( abilities ) p.dataset.steadyRollsAbilities = abilities;
  const full = text || [name, detail].filter(Boolean).join(" · ");
  const icon = CAPTION_ICONS[message.type];
  if ( icon ) {
    p.append(glyph(icon, { label: full }));
  }
  p.append(element("span", "", { textContent: name }));
  if ( detail ) p.append(element("span", "steady-rolls-context", { textContent: detail }));
  return p;
}

/* -------------------------------------------- */
/*  Death saves                                 */
/* -------------------------------------------- */

/**
 * A death save's tally as pips. While the dice roll they show the tally the roll will change (as this client last
 * drew it, else the counts before the save), so they don't tell the result; when the dice land, a pip that changed
 * fills or drains, once: the memo holds the drawn tally, so a second redraw of the same change plays nothing. A save
 * just made animates from the counts before it.
 */
function deathPips(message, root) {
  const tally = message.getFlag(MODULE_ID, "death");
  if ( !tally ) return null;
  const memo = memoOf(message);
  const before = message.getFlag(MODULE_ID, "before");
  const fresh = (Date.now() - (message.timestamp ?? 0)) < 10_000;
  const was = memo.drawnTally ?? (fresh ? before : null);
  const shown = isRolling(message) ? (was ?? before) : tally;
  if ( !shown ) return null;
  memo.drawnTally = { success: shown.success, failure: shown.failure };
  const changed = was && ((was.success !== shown.success) || (was.failure !== shown.failure));
  const count = (kind, n) => format(`STEADY_ROLLS.Death.${kind}.${game.i18n.pluralRules.select(n)}`, { count: n });
  const pips = element("span", "steady-rolls-pips", { role: "img" });
  pips.ariaLabel = `${count("Success", shown.success)}, ${count("Failure", shown.failure)}`;
  for ( const kind of ["success", "failure"] ) {
    for ( let i = 0; i < 3; i++ ) {
      const [on, had] = [i < shown[kind], changed && (i < was[kind])];
      const pip = element("span", on ? kind : "");
      if ( changed && on && !had ) pip.classList.add("steady-rolls-filling");
      else if ( changed && !on && had ) pip.classList.add("steady-rolls-draining", `steady-rolls-was-${kind}`);
      pips.append(pip);
    }
  }
  // What the change did to the creature (dnd5e's deltas) fades in with it.
  if ( changed ) root.querySelector(".deltas")?.classList.add("steady-rolls-faded-in");
  return pips;
}

/** A control chip: a toggle when `pressed` is set, else a radio its caller fills; inert without `onClick`. */
function modeButton(icon, label, pressed, onClick) {
  const button = element("button", "steady-rolls-mode", { type: "button", ariaLabel: localize(label) });
  if ( pressed !== null ) button.ariaPressed = String(pressed);
  button.dataset.tooltip = "";
  if ( icon ) button.append(glyph(icon));
  // aria-disabled rather than disabled, which would kill the tooltip.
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
 * Replace one roll of a message; an attack's damage follows its new critical.
 * @param {ChatMessage5e} message
 * @param {number} index
 * @param {"advantage"|"reroll"|"undo"|"bonus"|"unbonus"} cause  For other modules (see changeRolls).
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

/** Switched while the first die rolls, the roll is masked whole: its kept die isn't known yet. */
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
 * Switch an attack's damage to its new critical, unless switched by hand. While the attack's dice
 * roll the damage is masked whole, as its change would tell the crit.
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

async function setCritical(message, isCritical) {
  const saved = await switchCritical(message, isCritical, { whole: isRolling(message), hand: true });
  if ( saved ) throwAll([saved]);
}

/**
 * @param {object} [options]
 * @param {boolean} [options.whole]  Mask the whole damage until the dice land, not only its new dice.
 * @param {boolean} [options.hand]   Switched by hand: its critical may show while it rolls.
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

/** Rewrite dnd5e's "(Advantage)" flavor suffix for the new rolls. */
function advantageFlavor(flavor = "", rolls) {
  const tag = key => ` (${localize(key)})`;
  for ( const key of ["DND5E.Advantage", "DND5E.Disadvantage"] ) {
    if ( flavor.endsWith(tag(key)) ) flavor = flavor.slice(0, -tag(key).length);
  }
  if ( rolls.every(r => r.hasAdvantage) ) flavor += tag("DND5E.Advantage");
  else if ( rolls.every(r => r.hasDisadvantage) ) flavor += tag("DND5E.Disadvantage");
  return flavor;
}
