/**
 * Names the parts of a d20 roll's breakdown. Labels live in the roll's options, not as `[flavor]`
 * in the formula, so dialogs and other modules see it untouched.
 */
import { MODULE_ID, element, icon, localize, typeStyle } from "./common.mjs";
import { bonusesOf, breakdownsOf } from "./rebuild.mjs";

const PLAIN_NUMBER = /^\s*[+-]?\d+\s*$/;
const SINGLE_TERM = /^\s*[+-]?[\w@.]+\s*$/;

/** Whether pieces have the same terms as a formula, in any order. */
function sameSum(pieces, formula, data = {}) {
  const terms = f => signedTerms(Roll.replaceFormulaData(String(f), data, { missing: "0" }));
  return terms(pieces.map(p => p.formula).join(" + ")) === terms(formula);
}

/** A formula's top-level terms with their signs ("+1", "-2", "+(1d4+1)"), sorted, zeros dropped: spacing and order don't matter. */
function signedTerms(formula) {
  const terms = [];
  let sign = 1;
  let term = "";
  let depth = 0;
  const push = () => {
    if ( term && (term !== "0") ) terms.push(`${(sign < 0) ? "-" : "+"}${term}`);
    term = "";
    sign = 1;
  };
  for ( const c of String(formula ?? "").replace(/\s+/g, "") ) {
    if ( (depth === 0) && ((c === "+") || (c === "-")) ) {
      if ( term ) push();
      if ( c === "-" ) sign = -sign;
      continue;
    }
    if ( c === "(" ) depth++;
    if ( c === ")" ) depth--;
    term += c;
  }
  push();
  return terms.sort().join("|");
}

/** Label for a named part that resolves to a plain number. */
const LABELS = {
  mod: ({ ability }) => CONFIG.DND5E.abilities[ability]?.label,
  prof: () => localize("DND5E.Proficiency"),
  bonus: ({ item }) => item?.name ?? localize("DND5E.Bonus"),
  toHit: ({ item }) => item?.name ?? localize("DND5E.Bonus"),
  weaponMagic: ({ item }) => item?.name ?? localize("DND5E.MagicalBonus"),
  ammoMagic: ({ ammunition }) => ammunition?.name ?? localize("DND5E.ITEM.Property.Ammunition"),
  cover: () => localize("DND5E.Cover"),
  alert: () => localize("DND5E.FlagsAlert"),
  extraBonus: () => localize("DND5E.Bonus"),
  ruleBonus: () => localize("DND5E.Bonus"),
  deathBonus: () => localize("DND5E.Bonus"),
  concentrationBonus: () => localize("DND5E.Bonus")
};

/**
 * A d20 roll's actor, item, ability, and where dnd5e takes its effect bonus from (mirrors
 * AttackActivity#getAttackData and Actor5e's check/save builders). No `fields`: no split.
 */
function source(process, config) {
  // dnd5e mixes "abilityCheck" and "AbilityCheck" in hook names.
  const names = (process.hookNames ?? []).map(n => n.toLowerCase());
  const data = config.data ?? {};
  const ability = config.options?.ability ?? process.ability ?? data.abilityId;
  if ( names.includes("attack") ) {
    const activity = process.subject;
    const actor = activity?.actor;
    const mode = config.options?.attackMode ?? process.attackMode;
    return {
      actor, ability, item: activity?.item, category: "attack",
      ammunition: actor?.items.get(config.options?.ammunition ?? process.ammunition),
      fields: activity && [
        `abilities.${ability}.attack.roll`, "rolls.attack", `rolls.attack.${activity.getActionType(mode)}`
      ]
    };
  }
  const actor = (process.subject instanceof Actor) ? process.subject : null;
  const type = ["skill", "tool"].find(t => names.includes(t));
  if ( type ) return { actor, ability, category: "check", fields: [
    `abilities.${ability}.check.roll`, "rolls.ability.check", `rolls.ability.${type}`, `${type}s.${process[type]}.roll`
  ] };
  if ( names.includes("initiativedialog") ) return initiativeSource(actor, ability);
  if ( names.includes("abilitycheck") ) return {
    actor, ability, category: "check", fields: [`abilities.${ability}.check.roll`, "rolls.ability.check"]
  };
  if ( names.includes("savingthrow") ) return {
    actor, ability, category: "save", fields: [`abilities.${ability}.save.roll`, "rolls.ability.save"]
  };
  return { actor, ability };
}

/** Initiative's sources, as in Actor5e#getInitiativeRollConfig. */
function initiativeSource(actor, ability) {
  return { actor, ability, category: "check", fields: [
    `abilities.${ability}.check.roll`, "attributes.init.roll", "rolls.ability.check"
  ] };
}

/**
 * An actor bonus field split into the sheet's value and each effect's addition.
 * @returns {{ formula: string, label: string }[]}
 */
function splitField(actor, path) {
  const value = foundry.utils.getProperty(actor.system, `${path}.bonus`);
  if ( !value ) return [];
  const key = `system.${path}.bonus`;
  const pieces = [];
  const base = foundry.utils.getProperty(actor._source.system, `${path}.bonus`);
  if ( base ) pieces.push({ formula: String(base), label: localize("DND5E.Bonus") });
  for ( const effect of actor.appliedEffects ?? [] ) {
    for ( let change of effect.system?.changes ?? effect.changes ?? [] ) {
      // dnd5e maps legacy keys (system.bonuses.rsak.attack) only in the protected _applyChangeShim.
      change = effect._applyChangeShim?.(change) ?? change;
      if ( (change.key === key) && ((change.type ?? "add") === "add") && change.value ) {
        pieces.push({ formula: String(change.value), label: effect.name });
      }
    }
  }
  if ( sameSum(pieces, value, actor.getRollData()) ) return pieces;
  return [{ formula: String(value), label: localize("DND5E.Bonus") }];
}

/** The effect bonus split per source, or null if the pieces do not rebuild dnd5e's formula. */
function splitRuleBonus({ actor, item, category, fields: paths }, rollData, formula) {
  const Rules = actor?.appliedRules?.constructor;
  if ( !paths || (typeof Rules?.collect !== "function") ) return null;
  const rules = Rules.collect(`${category}:bonus`, actor, item).filterWith(rollData).toArray()
    .filter(r => (r.value !== "") && (r.value != null))
    .map(r => ({ formula: String(r.value), label: r.effect?.name ?? localize("DND5E.Bonus") }));
  const fields = paths.flatMap(path => splitField(actor, path));
  const pieces = [...rules, ...fields];
  return sameSum(pieces, formula, rollData) ? pieces : null;
}

/** A part as one term, so each part maps to one term of the roll. */
function oneTerm(formula) {
  return SINGLE_TERM.test(formula) ? formula.trim() : `(${formula})`;
}

/** dnd5e.postBuildD20TestRollConfig: label each part, splitting @ruleBonus per effect when it adds up. */
export function onPostBuildD20(process, config) {
  if ( !Array.isArray(config.parts) ) return;
  const from = source(process, config);
  const data = config.data ?? {};
  const parts = [];
  const labels = [];
  for ( const part of config.parts ) {
    const key = /^@(\w+)$/.exec(part)?.[1];
    const value = key ? foundry.utils.getProperty(data, key) : part;
    const pieces = (key === "ruleBonus") ? splitRuleBonus(from, data, value) : null;
    if ( pieces?.length ) {
      for ( const p of pieces ) {
        parts.push(oneTerm(p.formula));
        labels.push(p.label);
      }
      continue;
    }
    parts.push(SINGLE_TERM.test(String(value)) ? part : `(${part})`);
    // Only plain numbers get a label: a formula's terms do not map to one name.
    labels.push(PLAIN_NUMBER.test(String(value)) ? (LABELS[key]?.(from) ?? null) : null);
  }
  config.parts = parts;
  foundry.utils.setProperty(config, `options.${MODULE_ID}.labels`, labels);
}

/**
 * dnd5e.preRollInitiative: the combat tracker skips the roll builder. The roll is already built,
 * so the effect bonus is named only when it has a single source.
 */
export function onPreRollInitiative(actor, roll) {
  if ( !roll || roll.options?.[MODULE_ID]?.labels ) return;
  const config = actor.getInitiativeRollConfig?.();
  if ( !config?.parts ) return;
  const data = config.data ?? {};
  const from = initiativeSource(actor, config.options?.ability);
  roll.options[MODULE_ID] = { labels: config.parts.map(part => {
    const key = /^@(\w+)$/.exec(part)?.[1];
    const value = key ? foundry.utils.getProperty(data, key) : part;
    if ( !PLAIN_NUMBER.test(String(value)) ) return null;
    const pieces = (key === "ruleBonus") ? splitRuleBonus(from, data, value) : null;
    return (pieces?.length === 1) ? pieces[0].label : (LABELS[key]?.(from) ?? null);
  }) };
}

/** Replace dnd5e's damage type image with the card's tinted type icon. */
function typeIcon(img) {
  const src = img.getAttribute("src");
  const { damageTypes = {}, healingTypes = {} } = CONFIG.DND5E;
  const [key, config] = Object.entries({ ...damageTypes, ...healingTypes }).find(([, c]) => c.icon === src) ?? [];
  const span = element("span", "steady-rolls-type", { role: "img", ariaLabel: img.alt });
  span.dataset.tooltip = img.alt;
  const style = key ? typeStyle(key, config.color?.css) : "";
  if ( style ) span.setAttribute("style", style);
  span.append(icon(src));
  return span;
}

/** Parse dnd5e's "+3" / "−2" (it may use a minus sign or dash). */
const modifierValue = text => Number(String(text).trim().replace(/^[−–]/, "-"));

/**
 * Group two or more modifier badges with their sum (or any, with `always`: bonuses.mjs adds its chips to the
 * group). Not a .tooltip-part: other modules count those (rebuild.mjs, dice.mjs).
 * @returns {HTMLElement|null}  The group.
 */
export function totalModifiers(breakdown, always = false) {
  const tooltip = breakdown.querySelector(".dice-tooltip") ?? breakdown;
  const grouped = tooltip.querySelector(":scope > .steady-rolls-modifiers");
  if ( grouped ) return grouped;
  const badges = [...tooltip.querySelectorAll(":scope > .constant-term")];
  const values = badges.map(b => modifierValue(b.querySelector(".total .value")?.textContent));
  if ( (!always && (values.length < 2)) || values.some(Number.isNaN) ) return null;
  const group = element("div", "steady-rolls-modifiers");
  if ( badges.length ) badges[0].before(group);
  else tooltip.append(group);
  const list = element("div", "steady-rolls-badges");
  list.append(...badges);
  const total = element("div", "total steady-rolls-sum");
  total.dataset.tooltip = total.ariaLabel = localize("STEADY_ROLLS.Modifiers");
  group.append(list, total);
  setModifierSum(group, values.reduce((a, b) => a + b, 0));
  return group;
}

/** Write a modifiers group's sum, as dnd5e's formatModifier does. */
export function setModifierSum(group, sum) {
  const value = element("span", "value");
  value.append(element("span", "sign", { textContent: (sum < 0) ? "-" : "+" }), String(Math.abs(sum)));
  group.querySelector(":scope > .steady-rolls-sum")?.replaceChildren(value);
}

/**
 * Write a roll's labels into its breakdown; skipped when its terms don't match the labels.
 * @param {ChatMessage5e} message
 * @param {HTMLElement} root           The message's card, or its summary in another card.
 * @param {HTMLElement|null} [summary]     That summary: only this message's breakdowns are labelled.
 */
export function labelBreakdowns(message, root, summary = null) {
  const { NumericTerm, OperatorTerm } = foundry.dice.terms;
  const breakdowns = breakdownsOf(root, summary);
  for ( const img of breakdowns.flatMap(b => [...b.querySelectorAll(".tooltip-part .total > img[alt]")]) ) {
    img.replaceWith(typeIcon(img));
  }
  message.rolls.forEach((roll, i) => {
    const own = roll.options?.[MODULE_ID]?.labels;
    const bonuses = bonusesOf(roll);
    const breakdown = breakdowns[i];
    if ( !breakdown || !(own?.length || (bonuses.length && roll.validD20Roll)) ) return;
    const terms = roll.terms.filter(t => !(t instanceof OperatorTerm));
    // A bonus added after the roll is its last terms (rebuild.mjs), named as its adder named it.
    const base = own ?? Array(Math.max(terms.length - 1 - bonuses.length, 0)).fill(null);
    const labels = [...base, ...bonuses.map(() => localize("DND5E.Bonus"))];
    if ( terms.length !== labels.length + 1 ) return; // The d20, then one term per part.
    const labelOf = new Map(terms.slice(1).map((t, k) => [t, labels[k]]));
    const write = (el, label) => { if ( el && label ) el.textContent = label; };
    const diceRows = breakdown.querySelectorAll(".tooltip-part:not(.constant-term)");
    roll.dice.forEach((die, k) => write(diceRows[k]?.querySelector(".total .label"), labelOf.get(die)));
    const constants = terms.filter(t => (t instanceof NumericTerm) && t.total);
    const constantRows = breakdown.querySelectorAll(".constant-term");
    if ( constantRows.length !== constants.length ) return;
    constants.forEach((t, k) => write(constantRows[k].querySelector(".flavor"), labelOf.get(t)));
  });
  breakdowns.forEach(breakdown => totalModifiers(breakdown));
}
