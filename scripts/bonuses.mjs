/**
 * Bonuses added after the roll (Bless, Guidance, a forgotten +2): one term each, kept on the roll
 * (rebuild.mjs bonusesOf) and re-added on every rebuild, so switches and rerolls keep them.
 * A "+" after a d20's modifiers, or at the end of each damage type's line, adds one; each shows as an
 * input chip (tinted, with its remove) where it counts.
 */
import { attempt, element, localize, memoOf, quiet } from "./common.mjs";
import { replaceRoll } from "./modes.mjs";
import { bonusesOf, breakdownsOf, buildD20, buildDamage, evaluateWith, locateResults } from "./rebuild.mjs";
import { setModifierSum, totalModifiers } from "./labels.mjs";
import { canReroll } from "./rerolls.mjs";
import { growFrom, shrinkTo, turn } from "./morph.mjs";

/** "+2", "-1d4", "d6": a sign, then a number or dice. */
const BONUS = /^\s*([+\-−]?)\s*(?:(\d*)d(\d+)|(\d+))\s*$/i;

/** @returns {import("./rebuild.mjs").Bonus|null} */
export function parseBonus(text) {
  const match = BONUS.exec(text ?? "");
  if ( !match ) return null;
  const [, sign, count, faces, flat] = match;
  let term;
  if ( faces ) {
    const [n, f] = [Number(count || 1), Number(faces)];
    if ( !n || (n > 100) || (f < 2) || (f > 1000) ) return null;
    term = `${n}d${f}`;
  }
  else {
    const value = Number(flat);
    if ( !value || (value > 1000) ) return null;
    term = String(value);
  }
  return { id: foundry.utils.randomID(8), sign: ["-", "−"].includes(sign) ? "-" : "+", term };
}

/** A bonus as written: "+1d4", "−2". */
function bonusText(bonus) {
  return `${bonus.sign === "-" ? "−" : "+"}${bonus.term}`;
}

const isFlat = bonus => !/d/i.test(bonus.term);

/* -------------------------------------------- */
/*  Breakdown                                   */
/* -------------------------------------------- */

/**
 * dnd5e.renderChatMessage: in each inline breakdown, every bonus as a chip with its remove, and the "+" to add one.
 * A d20's go after its modifiers (labels.mjs names them); a damage's in the line of their type, one "+" per type.
 */
export function decorateBonuses(message, root, summary = null) {
  const allowed = canReroll(message);
  if ( !message.rolls.length || (!allowed && !message.rolls.some(roll => bonusesOf(roll).length)) ) return;
  const breakdowns = breakdownsOf(root, summary);
  if ( !breakdowns.length ) return;
  const draft = memoOf(message).bonusDraft;
  let reopen = null;
  const plusFor = (index, type = null) => {
    if ( !allowed ) return null;
    const plus = addButton(message, index, type);
    if ( draft && (draft.index === index) && ((draft.type ?? null) === type) ) reopen = () => openEditor(message, index, plus, { type, restore: true });
    return plus;
  };
  const remove = (index, bonus) => allowed ? removeButton(message, index, bonus) : null;
  if ( message.rolls.every(roll => roll.validD20Roll) ) {
    message.rolls.forEach((roll, index) => {
      const tooltip = breakdowns[index]?.querySelector(".dice-tooltip");
      if ( tooltip ) markD20(roll, tooltip, bonus => remove(index, bonus), plusFor(index));
    });
  }
  else markDamage(message, root, summary, breakdowns, remove, plusFor);
  reopen?.();
}

/**
 * A d20's bonuses join its modifiers row, each a chip (its badge or dice row taken out), the "+" after them;
 * the row's sum is then everything added to the d20.
 */
function markD20(roll, tooltip, remove, plus) {
  const { DiceTerm, NumericTerm, OperatorTerm } = foundry.dice.terms;
  const bonuses = bonusesOf(roll);
  const terms = roll.terms.filter(t => !(t instanceof OperatorTerm));
  const constants = terms.filter(t => (t instanceof NumericTerm) && t.total);
  const constantRows = [...tooltip.querySelectorAll(":scope .constant-term")];
  const diceRows = [...tooltip.querySelectorAll(".tooltip-part:not(.constant-term)")];
  const chips = [];
  let added = 0;
  terms.slice(terms.length - bonuses.length).forEach((term, k) => {
    const bonus = bonuses[k];
    added += ((bonus.sign === "-") ? -1 : 1) * (Number(term.total) || 0);
    if ( term instanceof DiceTerm ) {
      const row = diceRows[roll.dice.indexOf(term)];
      if ( !row ) return;
      chips.push(chipOf(bonus, [...row.querySelectorAll(".dice-rolls > li")], remove(bonus)));
      row.remove();
    }
    else {
      const row = (constantRows.length === constants.length) ? constantRows[constants.indexOf(term)] : null;
      chips.push(chipOf(bonus, null, remove(bonus)));
      row?.remove();
    }
  });
  if ( !chips.length && !plus ) return;
  if ( !chips.length && !tooltip.querySelector(".constant-term") ) {
    // Nothing to add to: the "+" after the dice.
    (diceRows.at(-1)?.querySelector(".dice") ?? tooltip).append(plus);
    return;
  }
  const group = totalModifiers(tooltip, true);
  if ( !group ) return;
  const list = group.querySelector(":scope > .steady-rolls-badges");
  list.append(...chips, ...(plus ? [plus] : []));
  // The row's sum: its badges and chips, not the dice rows above it (an effect's d4 has its own).
  if ( !chips.length ) return;
  const badges = [...list.querySelectorAll(":scope > .constant-term .total .value")]
    .map(value => Number(value.textContent.trim().replace(/^[−–]/, "-")));
  if ( badges.every(Number.isFinite) ) setModifierSum(group, badges.reduce((a, b) => a + b, added));
}

/**
 * A bonus as an input chip (Material 3): what it adds (its value, or its dice, still rerollable, with their
 * replaced values), then its remove, always shown.
 */
function chipOf(bonus, dice, button, tag = "span") {
  const chip = element(tag, "steady-rolls-bonus");
  chip.ariaLabel = bonusText(bonus);
  chip.append(element("span", "sign", { textContent: (bonus.sign === "-") ? "−" : "+" }));
  if ( dice ) {
    const list = element("ol", "dice-rolls");
    list.append(...dice);
    chip.append(list);
  }
  else chip.append(element("span", "value", { textContent: bonus.term }));
  if ( button ) chip.append(button);
  return chip;
}

/** A damage or healing type's key from the label its line's icon carries. */
function typeKeyOf(part) {
  const label = part.querySelector(".total > .steady-rolls-type")?.ariaLabel;
  if ( !label ) return null;
  const { damageTypes = {}, healingTypes = {} } = CONFIG.DND5E;
  return Object.entries({ ...damageTypes, ...healingTypes }).find(([, t]) => t.label === label)?.[0] ?? null;
}

/** The types a damage roll deals: its own, and any of its terms' flavors that name one. */
function typesOf(roll) {
  const { damageTypes = {}, healingTypes = {} } = CONFIG.DND5E;
  const flavors = roll.terms.map(t => t.flavor).filter(f => (f in damageTypes) || (f in healingTypes));
  return new Set([roll.options.type, ...flavors]);
}

/**
 * Each type's line (dnd5e aggregates them, summing its constants): its bonuses' dice are tinted, its flat
 * bonuses are taken out of the sum and shown each as its own chip, and a "+" adds one of that type.
 */
function markDamage(message, root, summary, breakdowns, remove, plusFor) {
  let located = null;
  const aggregated = breakdowns.length < message.rolls.length;
  const drawn = new Set();
  let fallback = null;
  breakdowns.forEach((breakdown, b) => {
    const rolls = message.rolls.map((roll, index) => ({ roll, index })).filter(({ index }) => aggregated || (index === b));
    const lines = [...breakdown.querySelectorAll(".tooltip-part:not(.constant-term)")]
      .map(part => ({ part, line: part.querySelector(".dice-rolls"), type: typeKeyOf(part) }))
      .filter(({ line }) => line);
    // A line whose type isn't known (no icon, or a label CONFIG doesn't have) is taken as its roll's own type,
    // after the known lines have drawn theirs, so a bonus added on it still shows, and can be removed.
    lines.sort((a, b) => (a.type === null) - (b.type === null));
    for ( const { part, line, type: known } of lines ) {
      const owner = rolls.find(({ roll }) => typesOf(roll).has(known)) ?? rolls[0];
      const type = known ?? owner?.roll.options.type ?? null;
      const bonuses = rolls.flatMap(({ roll, index }) => bonusesOf(roll)
        .filter(bonus => !drawn.has(bonus.id) && ((bonus.type ?? roll.options.type ?? null) === type))
        .map(bonus => ({ bonus, index })));
      drawChips(line, part, bonuses);
      fallback ??= { line, part, rolls };
      const plus = owner ? plusFor(owner.index, type) : null;
      if ( !plus ) continue;
      const slot = element("li", "steady-rolls-add");
      slot.append(plus);
      line.append(slot);
    }
  });
  // A bonus no line took (its type no longer shown) goes on the first line, so it can still be removed.
  if ( fallback ) drawChips(fallback.line, fallback.part, message.rolls.flatMap((roll, index) => bonusesOf(roll)
    .filter(bonus => !drawn.has(bonus.id)).map(bonus => ({ bonus, index }))), true);

  /** One chip per bonus, after what was rolled, in the order they were added (dnd5e lists a type's dice last term
   * first): its value, or its dice moved in with the values rerolls replaced. */
  function drawChips(line, part, bonuses, anywhere = false) {
    unsum(line, bonuses.filter(({ bonus }) => isFlat(bonus) && !anywhere));
    for ( const { bonus, index } of bonuses ) {
      drawn.add(bonus.id);
      const button = remove(index, bonus);
      if ( isFlat(bonus) ) {
        place(line, chipOf(bonus, null, button, "li"));
        continue;
      }
      located ??= locateResults(message, root, summary);
      const dice = located.filter(r => r.key.startsWith(`b${bonus.id}#`) && (anywhere || (r.part === part))).map(r => r.item);
      const moved = dice.flatMap(die => {
        const replaced = [];
        for ( let old = die.previousElementSibling; old?.matches(".steady-rolls-rerolled"); old = old.previousElementSibling ) replaced.unshift(old);
        return [...replaced, die];
      });
      place(line, chipOf(bonus, moved.length ? moved : null, button, "li"));
    }
  }
}

/** A chip at the end of its line, before the line's "+" if it has one. */
function place(line, chip) {
  const plus = line.querySelector(":scope > li.steady-rolls-add");
  if ( plus ) plus.before(chip);
  else line.append(chip);
}

/** Take flat bonuses out of the constant dnd5e summed them into ("+7" of a +5 and a +2 back to "+5"). */
function unsum(line, flat) {
  if ( !flat.length ) return;
  const constant = line.querySelector(":scope > li.constant:not(.steady-rolls-bonus)");
  if ( !constant ) return;
  const shown = Number(constant.textContent.replace(/\s/g, "").replace("−", "-"));
  const added = flat.reduce((sum, { bonus }) => sum + ((bonus.sign === "-") ? -1 : 1) * Number(bonus.term), 0);
  const value = shown - added;
  if ( !Number.isFinite(value) || !value ) return constant.remove();
  constant.replaceChildren(element("span", "sign", { textContent: (value < 0) ? "−" : "+" }), String(Math.abs(value)));
}

function addButton(message, index, type) {
  const button = quiet("fa-plus", localize("STEADY_ROLLS.Bonus.Add"), "steady-rolls-add-bonus");
  button.dataset.tooltip = "";
  button.addEventListener("click", event => {
    event.stopPropagation();
    if ( button.steadyRollsClose ) button.steadyRollsClose();
    else openEditor(message, index, button, { type });
  });
  // Open, it is the field's ×: pressing it must not blur the field first (an empty field closes on blur).
  button.addEventListener("pointerdown", event => { if ( button.steadyRollsClose ) event.preventDefault(); });
  return button;
}

function removeButton(message, index, bonus) {
  const label = game.i18n.format("STEADY_ROLLS.Bonus.Remove", { bonus: bonusText(bonus) });
  const button = quiet("fa-xmark", label, "steady-rolls-remove-bonus");
  button.dataset.tooltip = "";
  button.addEventListener("click", event => {
    event.stopPropagation();
    button.disabled = true;
    // Refused or failed, the card isn't redrawn: the × works again.
    attempt("remove the bonus", () => changeBonuses(message, index, "unbonus", list => list.filter(b => b.id !== bonus.id)))
      .then(done => { if ( !done ) button.disabled = false; });
  });
  return button;
}

/**
 * The "+" grows into a field shaped as the chip it will add (M3 container transform), its icon turning into the ×
 * that closes it. Enter adds; Escape, the × or leaving it empty closes it, back into the "+". What is typed is
 * kept in the memo, so a redraw meanwhile (someone else's change) reopens it as it was, without the motion.
 */
function openEditor(message, index, plus, { type = null, restore = false } = {}) {
  const memo = memoOf(message);
  const draft = (restore && memo.bonusDraft) || (memo.bonusDraft = { index, type, text: "" });
  const input = element("input", "steady-rolls-bonus-input", {
    type: "text", value: draft.text, placeholder: localize("STEADY_ROLLS.Bonus.Placeholder"), ariaLabel: localize("STEADY_ROLLS.Bonus.Add")
  });
  input.size = 5;
  input.autocomplete = "off";
  input.spellcheck = false;
  input.dataset.tooltip = localize("STEADY_ROLLS.Bonus.Hint");
  const field = element("span", "steady-rolls-bonus steady-rolls-bonus-draft");
  const icon = plus.querySelector("i");
  const label = plus.ariaLabel;
  // Back into the "+" as it came: the field shrinks to it while its × turns back, then the "+" takes its place.
  let closing = false;
  const close = async () => {
    if ( closing ) return;
    closing = true;
    delete memo.bonusDraft;
    delete plus.steadyRollsClose;
    plus.ariaLabel = label;
    if ( field.isConnected ) {
      turn(icon, "45deg", "0deg");
      icon.style.rotate = "0deg";
      await shrinkTo(field, plus.getBoundingClientRect().width);
      icon.style.removeProperty("rotate");
      field.replaceWith(plus);
    }
    plus.focus();
  };
  const submit = async () => {
    const bonus = parseBonus(input.value);
    if ( !bonus ) {
      input.ariaInvalid = "true";
      ui.notifications.warn("STEADY_ROLLS.Bonus.Invalid", { localize: true });
      return;
    }
    input.disabled = true;
    delete memo.bonusDraft;
    if ( type ) bonus.type = type;
    await attempt("add the bonus", () => changeBonuses(message, index, "bonus", list => [...list, bonus]));
    if ( input.isConnected ) close();
  };
  input.addEventListener("input", () => {
    draft.text = input.value;
    input.removeAttribute("aria-invalid");
  });
  input.addEventListener("keydown", event => {
    event.stopPropagation();
    if ( event.key === "Enter" ) {
      event.preventDefault();
      submit();
    }
    else if ( event.key === "Escape" ) {
      event.preventDefault();
      close();
    }
  });
  input.addEventListener("click", event => event.stopPropagation());
  input.addEventListener("blur", () => { if ( !input.value.trim() && !input.disabled && field.isConnected ) close(); });
  const width = plus.getBoundingClientRect().width;
  plus.replaceWith(field);
  field.append(input, plus);
  plus.ariaLabel = game.i18n.localize("Cancel");
  plus.steadyRollsClose = close;
  if ( !restore ) {
    growFrom(field, width);
    turn(icon, "0deg", "45deg");
  }
  // Focus it when opened, or when reopened after a redraw took the focus with the old copy.
  if ( restore && (document.activeElement !== document.body) ) return;
  input.focus();
  requestAnimationFrame(() => input.focus());
}

/* -------------------------------------------- */
/*  Changing                                    */
/* -------------------------------------------- */

/**
 * Rebuild a roll with other bonuses, keeping its dice; a new bonus's dice are rolled (and thrown).
 * @param {"bonus"|"unbonus"} cause  For other modules (rebuild.mjs changeRolls).
 */
function changeBonuses(message, index, cause, change) {
  return replaceRoll(message, index, cause, async old => {
    const bonuses = change(bonusesOf(old));
    const roll = old.validD20Roll ? buildD20(old, undefined, bonuses) : buildDamage(old, old.isCritical, bonuses);
    const dice = await evaluateWith([old], [roll]);
    return { roll, dice };
  });
}
