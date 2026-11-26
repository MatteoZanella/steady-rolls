/**
 * What a target takes from a card's damage, for its target list (list.mjs): dnd5e's own
 * calculation (a `damage-application` element, never shown, its tray: the save's half or none,
 * defences, each target's options), the amount's cell, its defences, and the drawer's Damage
 * section. Two choices, apart, as dnd5e's tray has them: the multiplier is the outcome only (Auto:
 * dnd5e's, the save's half, a miss's 0; or one set by hand); each defence counts or is bypassed on
 * its own (dnd5e's ignore, per type). Healing (dnd5e's -1) counts none.
 * An amount is in one of the four states (common.mjs setState): to apply, applied, nothing to apply.
 */
import { observes, seesHitPoints } from "./access.mjs";
import { appliedTo, undoDamage } from "./applied.mjs";
import { MODULE_ID, actorOf, attempt, badge, element, format, icon, labelled, localize, memoOf, setState, tagIcon } from "./common.mjs";

/** Defence chips and effect toggles inline in a row; past that, a count (defences) or a stack (effects). */
export const INLINE = 2;

/**
 * The calculator of a damage message: dnd5e's tray, never shown (it keeps each target's options),
 * kept in the message's memory with the rolls it read; its damage read again when they change.
 */
export function engineFor(damage) {
  const memo = memoOf(damage);
  if ( !memo.engine ) {
    memo.engine = { engine: document.createElement("damage-application"), rolls: null };
    memo.engine.engine.chatMessage = damage;
  }
  const entry = memo.engine;
  // Foundry makes a message's rolls anew whenever it changes.
  if ( entry.rolls !== damage.rolls ) {
    entry.rolls = damage.rolls;
    const rolls = damage.rolls.filter(roll => roll instanceof CONFIG.Dice.DamageRoll);
    entry.engine.damages = dnd5e.dice.aggregateDamageRolls(rolls, { respectProperties: true }).map(roll => ({
      properties: new Set(roll.options.properties ?? []), type: roll.options.type, value: Math.max(0, roll.total)
    }));
  }
  return entry.engine;
}

/**
 * What was set by hand for a target, as the record keeps it (applied.mjs `choices`): its multiplier,
 * and the defences it bypassed (dnd5e's ignore sets, as arrays).
 */
export function choicesOf(damage, key) {
  const own = engineFor(damage).getTargetOptions(key);
  const ignore = Object.fromEntries(Object.entries(own.ignore ?? {})
    .map(([change, types]) => [change, (types instanceof Set) ? [...types] : types])
    .filter(([, types]) => (types === true) || types?.length));
  return { multiplier: own.multiplier, ...(Object.keys(ignore).length ? { ignore } : {}) };
}

/** Bypassed defences read back from a record (arrays) as dnd5e's options take them (sets). */
function ignoreFrom(saved) {
  return Object.fromEntries(Object.entries(saved ?? {}).map(([change, types]) => [change, (types === true) ? true : new Set(types)]));
}

/**
 * The choices of a target's last application, set again: what it took reads as given, not as
 * changed, after a reload or on another client. Read from the record, kept only if well formed;
 * read again only when the record changes (the damage's memory keeps the last read, by target).
 */
function restoreChoices(damage, key, entries) {
  const choices = entries.findLast(e => e.choices)?.choices;
  const restored = memoOf(damage).restored ??= new Map();
  if ( !choices || (restored.get(key) === choices) ) return;
  restored.set(key, choices);
  const own = engineFor(damage).getTargetOptions(key);
  if ( Number.isFinite(choices.multiplier) ) own.multiplier = choices.multiplier;
  own.ignore = ignoreFrom(choices.ignore);
}

/**
 * What a target takes from a damage message, and what it took already.
 * @param {ChatMessage5e} damage
 * @param {string} key                  The row's key: a token's uuid, or an actor's.
 * @param {object} [options]
 * @param {boolean} [options.missed]    The attack missed it: nothing, unless set by hand.
 * @returns {{ actor: Actor5e, options: object, calc: object|null, auto: { calc: object|null, multiplier: number }, applied: object|null, set: boolean, heals: boolean }|null}
 *   `calc`: dnd5e's ({ total, temp, tempMax, active, potential }), with `options`, what Apply uses
 *   (the outcome's multiplier, the defences bypassed); `auto`: what Auto's multiplier comes to
 *   (dnd5e's: the save's half; a miss, 0); `applied`: what was recorded ({ amount, value, temp }: the
 *   amount, and how hit points and temporary ones changed), null if nothing; `set`: whether the
 *   multiplier was set by hand; `heals`: set to healing (dnd5e's -1), which counts no defence.
 *   Null without an actor this user may observe.
 */
export function takes(damage, key, { missed = false } = {}) {
  const actor = actorOf(key);
  if ( !observes(actor) ) return null;
  const entries = appliedTo(damage, actor);
  restoreChoices(damage, key, entries);
  const engine = engineFor(damage);
  // Auto's options: dnd5e's merge (with the defences bypassed by hand), without the multiplier set
  // by hand, which goes back after; a miss comes to 0.
  const own = engine.getTargetOptions(key);
  const hand = own.multiplier;
  delete own.multiplier;
  const autoOptions = engine.getMergedOptions(key);
  if ( missed ) autoOptions.multiplier = 0;
  const set = hand !== undefined;
  if ( set ) own.multiplier = hand;
  const heals = set && (hand < 0);
  const options = set ? { ...autoOptions, multiplier: hand, ...(heals ? { ignore: true } : {}) } : autoOptions;
  // Another module can cancel the calculation (dnd5e.preCalculateDamage: none); an error leaves the cell empty, logged.
  const calculate = opts => {
    try { return engine.calculateDamage(actor, opts) ?? null; }
    catch(err) {
      console.error(`${MODULE_ID} | Could not calculate the damage to ${actor.name}`, err);
      return null;
    }
  };
  const autoCalc = calculate(autoOptions);
  const calc = set ? calculate(options) : autoCalc;
  const sum = of => entries.reduce((total, e) => total + (of(e) ?? 0), 0);
  const applied = entries.length
    ? { amount: sum(e => e.amount), value: sum(e => e.hp?.value), temp: sum(e => e.hp?.temp) } : null;
  return { actor, options, calc, auto: { calc: autoCalc, multiplier: autoOptions.multiplier }, applied, set, heals };
}

/** Whether an amount changes anything: damage, healing or temporary hit points. */
export function matters(calc) {
  return !!calc && !!(calc.total || calc.temp || calc.tempMax);
}

/**
 * The defences that could change an amount, as dnd5e's tray lists them (its potential sources):
 * dnd5e's names ("Fire Resistance") and modes, whether each changes it now (`active`), and whether
 * the card itself sets it (`locked`: a feature of the attacker that ignores or downgrades it), so it
 * can't be switched by hand.
 */
function reasons(engine, { calc, options }) {
  if ( !calc ) return [];
  const card = engine.chatMessage?.system;
  const sets = (option, type) => !!card?.hasDamageApplicationOption?.(option, type);
  return Object.entries(calc.potential ?? calc.active).flatMap(([change, values]) => {
    const types = (change === "threshold") ? (values ? ["threshold"] : []) : Array.from(values ?? []);
    return types.map(type => {
      const active = (change === "threshold") ? !!calc.active.threshold : !!calc.active[change]?.has?.(type);
      const locked = sets(change, type) || ((change === "resistance") && sets("downgrade", type));
      return { change, type, active, locked, ...engine.getChangeSourceOptions(type, change, options, active) };
    });
  });
}

/** A target's defences (reasons), worked out once per fill: its row's chips and its drawer read the same. */
function reasonsOf(engine, taken) {
  return taken.reasons ??= reasons(engine, taken);
}

/** What a target's hit points become, as dnd5e's applyDamage changes them (the drawer shows it only before it is applied). */
function hitPoints({ actor, calc }) {
  const hp = actor.system.attributes?.hp;
  if ( !hp ) return null;
  const { total: amount, temp, tempMax } = calc;
  const deltaTemp = (amount > 0) ? Math.min(hp.temp, amount) : 0;
  const deltaHP = Math.clamp(amount - deltaTemp, -hp.damage + tempMax, hp.value - tempMax);
  return {
    from: { value: hp.value, temp: hp.temp },
    to: { value: hp.value - deltaHP, temp: Math.max(hp.temp - deltaTemp, temp) }
  };
}

/**
 * What an amount gives (dnd5e's calculation, or a recorded application as { total: amount, temp }):
 * how much, of what (damage; healing, a negative total; temporary hit points granted, with no
 * total), and whether that is a gain.
 */
function amountOf({ total, temp }) {
  if ( total < 0 ) return { amount: -total, kind: "healing", gain: true };
  if ( !total && temp ) return { amount: temp, kind: "temp", gain: true };
  return { amount: total, kind: "damage", gain: false };
}

/** An amount as text: damage plain ("14"), healing and temporary hit points with a plus ("+8"). */
function amountText(calc) {
  const { amount, gain } = amountOf(calc);
  return `${gain ? "+" : ""}${amount}`;
}

/** What an amount means, for screen readers: "28 damage". */
export function amountLabel(calc) {
  const { amount, kind } = amountOf(calc);
  return format(`STEADY_ROLLS.Amount.${kind}`, { amount });
}

/** "+n" for what doesn't fit, naming it in its tooltip. */
function more(names) {
  return labelled(element("span", "steady-rolls-more", { textContent: `+${names.length}`, role: "img" }), names.join(", "));
}

/** A defence's icon, as dnd5e's tray draws it: its type's, or dnd5e's for all types and for a threshold. */
function defenceIcon(change, type) {
  if ( type === "ALL" ) return "systems/dnd5e/icons/svg/damage/all.svg";
  if ( change === "threshold" ) return "systems/dnd5e/icons/svg/damage/threshold.svg";
  return (CONFIG.DND5E.damageTypes[type] ?? CONFIG.DND5E.healingTypes[type])?.icon ?? null;
}

/**
 * The defences that change a target's amount now, after its name: a chip each, shaped by kind
 * (resistance, immunity, vulnerability; an immunity downgraded is a resistance), named by dnd5e.
 * Those bypassed (by hand, by the attacker), and all of them under healing, are left out: the row
 * says what counts; the drawer shows them all.
 */
export function defenceChips(engine, taken) {
  if ( taken.heals ) return [];
  const shown = reasonsOf(engine, taken).filter(r => r.active || (r.mode === "downgrade"));
  const chips = shown.slice(0, INLINE).map(reason => {
    const chip = labelled(defenceChip(reason), reason.title);
    chip.role = "img";
    return chip;
  });
  if ( shown.length > INLINE ) chips.push(more(shown.slice(INLINE).map(r => r.title)));
  return chips;
}

/** A defence's chip: its type in a small shield shaped by kind; an immunity downgraded is a resistance. */
function defenceChip({ change, type, mode }) {
  const chip = element("span", `steady-rolls-defence ${(mode === "downgrade") ? "resistance" : change}`);
  const src = defenceIcon(change, type);
  if ( src ) chip.append(icon(src));
  return chip;
}

/**
 * An amount, as nodes: damage plain (the narrow column has no room for a minus); a gain (healing,
 * temporary hit points) after a plus drawn as an icon, of even width rather than the condensed
 * font's narrow "+"; temporary hit points with dnd5e's icon for them.
 */
function amountNodes(calc) {
  const { amount, kind, gain } = amountOf(calc);
  const nodes = [String(amount)];
  if ( gain && amount ) nodes.unshift(element("i", "fa-solid fa-plus steady-rolls-sign", { inert: true }));
  if ( kind === "temp" ) nodes.push(icon("systems/dnd5e/icons/svg/damage/temphp.svg"));
  return nodes;
}

/**
 * An amount's cell, the same for everyone who sees it: damage plain, a gain with a plus, its right
 * edge the same on every row, after a chip for a multiplier set by hand (×0 too: it says why 0).
 * Its state (the four states): to apply, the text colour; applied, gold, marked if the target would
 * now take another; nothing to apply (0: a miss, an immunity, ×0), grey. Screen readers hear it in
 * words. For who may apply, a click sets ×0 and back to Auto, or, applied, takes it back; a 0 that
 * Auto came to is not a button (another multiplier is in the drawer).
 */
export function amountCell(engine, taken, { canApply }) {
  const { calc, applied, set } = taken;
  const nodes = [];
  let amount;
  if ( applied ) {
    const given = { total: applied.amount, temp: applied.temp };
    amount = element(canApply ? "button" : "span", "steady-rolls-amount", {
      ariaLabel: format("STEADY_ROLLS.Amount.Given", { amount: amountLabel(given) })
    });
    amount.append(...amountNodes(given));
    if ( canApply ) amount.dataset.tooltip = format("STEADY_ROLLS.Amount.TakeBack", { amount: amountLabel(given) });
    setState(amount, "applied");
    if ( applied.amount !== calc.total ) {
      const changed = format("STEADY_ROLLS.Apply.Changed", { given: amountText(given), amount: amountText(calc) });
      nodes.push(badge("fa-triangle-exclamation", changed, "steady-rolls-mark steady-rolls-changed"));
    }
  }
  else {
    const nothing = !matters(calc);
    const zeroed = set && (taken.options.multiplier === 0);
    const clickable = canApply && (!nothing || zeroed);
    const label = amountLabel(calc);
    amount = element(clickable ? "button" : "span", "steady-rolls-amount", {
      ariaLabel: nothing ? format("STEADY_ROLLS.Amount.Nothing", { amount: label }) : label
    });
    amount.append(...amountNodes(calc));
    const what = clickable ? (zeroed ? format("STEADY_ROLLS.Amount.Auto", { amount: amountLabel(taken.auto.calc ?? calc) })
      : format("STEADY_ROLLS.Amount.LeaveOut", { amount: label })) : null;
    // Set by hand: marked on the number (a dotted underline, CSS), the multiplier in its tooltip.
    const byHand = set ? format("STEADY_ROLLS.Amount.Set", { multiplier: `×${multiplierText(engine, taken.options.multiplier)}` }) : null;
    if ( set ) amount.dataset.steadyRollsSet = "";
    if ( byHand || what ) amount.dataset.tooltip = [byHand, what].filter(Boolean).join("<br>");
    if ( byHand ) amount.ariaDescription = byHand;
    setState(amount, nothing ? "nothing" : "apply");
  }
  if ( amount.matches("button") ) amount.type = "button";
  const kind = kindOf(engine);
  if ( kind ) amount.prepend(kind);
  return [...nodes, amount];
}

/**
 * What an amount is, by its look: the damage row's own lead icon (strikes.mjs tag: a burst,
 * a sparkle if magical, a heart for healing), plainer to read than a damage type's at that size.
 * Shown in a pill (CSS), where a number could otherwise be a save's total; a row's column says it.
 * None for temporary hit points: their icon follows.
 */
function kindOf(engine) {
  const damages = [...(engine.damages ?? [])];
  const [top] = damages.toSorted((a, b) => b.value - a.value);
  if ( !top || (top.type === "temphp") ) return null;
  const healing = top.type in (CONFIG.DND5E.healingTypes ?? {});
  const magical = damages.some(d => d.properties?.has?.("mgc"));
  return element("i", `fa-solid ${tagIcon(healing, magical ? new Set(["mgc"]) : null)} steady-rolls-kind`, { inert: true });
}

/** Multipliers as dnd5e's buttons write them, by value, once per calculator (its buttons built only once). */
const multiplierTexts = new WeakMap();

/** A multiplier as dnd5e's buttons write it ("½"). */
function multiplierText(engine, value) {
  let texts = multiplierTexts.get(engine);
  if ( !texts ) multiplierTexts.set(engine, texts = new Map());
  if ( !texts.has(value) ) texts.set(value, engine.buildMultiplierButtons(value).find(b => b.ariaPressed === "true")?.textContent || String(value));
  return texts.get(value);
}

/** A section of a row's drawer: its caption, then its content. */
export function section(caption, className, ...nodes) {
  const part = element("section", `steady-rolls-section ${className}`);
  const label = element("p", "steady-rolls-caption");
  label.append(element("span", "", { textContent: localize(caption) }));
  part.append(label, ...nodes);
  return part;
}

/** dnd5e's multipliers (its buttons' values) by icon and name. */
const MULTIPLIERS = {
  "0": { icon: "fa-regular fa-circle", key: "None" },
  "0.25": { icon: "fa-solid fa-circle-quarter-stroke", key: "Quarter" },
  "0.5": { icon: "fa-solid fa-circle-half-stroke", key: "Half" },
  "1": { icon: "fa-solid fa-circle", key: "Full" },
  "2": { icon: "fa-regular fa-circle-dot", key: "Double" },
  "-1": { icon: "fa-solid fa-heart", key: "Healing" }
};

/**
 * A row's Damage section, in the order dnd5e works it out: first what the target has, its defences,
 * as pills on one wrapping line (each its chip, as after the target's name, and dnd5e's name), each
 * a toggle of its own (the section is drawn only for who may apply): counted, as is; bypassed by hand, grey (a
 * click counts it again); bypassed by the attacker's features, grey, fixed; under healing, all grey.
 * Then the outcome's multiplier as one strip, Auto first with what it comes to (the save's half, a
 * miss's 0), "×0" to "×2" (times what the defences leave), healing (dnd5e's -1) last, as the card's
 * heart; the one chosen in the gold of every selection. For the GM, the caption also says the hit
 * points it leaves. Once applied, none (its undo is the amount's, or the avatar's).
 */
export function damageSection(engine, key, taken) {
  const nodes = [];
  if ( !taken.applied ) {
    const sources = element("div", "steady-rolls-sources");
    for ( const reason of reasonsOf(engine, taken) ) {
      const { title, locked, active, mode, change, type } = reason;
      // Counted, as dnd5e works it out (an immunity downgraded counts as a resistance); or bypassed:
      // by hand (dnd5e's ignore), by the attacker's features (locked), all of them under healing.
      const counts = (active || (mode === "downgrade")) && !taken.heals;
      const toggles = !locked && !taken.heals;
      const why = locked ? `${localize("STEADY_ROLLS.Defence.Bypassed")}: ${localize("STEADY_ROLLS.Defence.BypassedHint")}`
        : taken.heals ? localize("STEADY_ROLLS.Defence.Healing")
        : counts ? localize(toggles ? "STEADY_ROLLS.Defence.CountsBypass" : "STEADY_ROLLS.Defence.Counts")
        : localize(toggles ? "STEADY_ROLLS.Defence.IgnoredCount" : "STEADY_ROLLS.Defence.NotCounted");
      const source = element(toggles ? "button" : "span", `steady-rolls-source${counts ? "" : " off"}`, { ariaLabel: `${title}: ${why}` });
      if ( toggles ) Object.assign(source, { type: "button", ariaPressed: String(counts) });
      else source.role = "img";
      Object.assign(source.dataset, { tooltip: `${title}: ${why}`, change, type });
      source.append(defenceChip(reason), element("span", "steady-rolls-source-name", { textContent: title }));
      sources.append(source);
    }
    if ( sources.children.length ) nodes.push(sources);
    const multipliers = element("div", "damage-multipliers split-button");
    const resolves = `×${multiplierText(engine, taken.auto.multiplier)}`;
    const autoLabel = format("STEADY_ROLLS.Multiplier.Auto", { multiplier: resolves });
    const auto = element("button", "multiplier-button split-control steady-rolls-auto", {
      type: "button", value: "", ariaPressed: String(!taken.set), ariaLabel: autoLabel
    });
    auto.dataset.tooltip = autoLabel;
    // Its bolt, then what it comes to in so many words ("×½"): Auto's result, read without a hover.
    auto.append(element("i", "fa-solid fa-bolt-auto", { inert: true }), element("span", "steady-rolls-resolves", { textContent: resolves }));
    const buttons = engine.buildMultiplierButtons(new Set(taken.set ? [taken.options.multiplier] : []));
    for ( const button of buttons ) {
      // Each multiplier by its icon, as dnd5e draws its proficiency levels (a ring, a part filled,
      // full, a ring with its dot); named in words on hover. Healing (dnd5e's -1): the card's heart.
      const { icon: glyph, key } = MULTIPLIERS[button.value] ?? { icon: "fa-regular fa-circle-question", key: null };
      const label = key ? format(`STEADY_ROLLS.Multiplier.${key}`, { multiplier: `×${button.textContent}` }) : `×${button.textContent}`;
      button.replaceChildren(element("i", glyph, { inert: true }));
      button.classList.toggle("steady-rolls-heal", Number(button.value) < 0);
      button.ariaLabel = label;
      button.dataset.tooltip = label;
    }
    multipliers.append(auto, ...buttons.filter(b => Number(b.value) >= 0), ...buttons.filter(b => Number(b.value) < 0));
    nodes.push(multipliers);
  }
  if ( !nodes.length ) return null;
  const part = section("DND5E.Damage", "damage", ...nodes);
  const hp = seesHitPoints() ? hitPoints(taken) : null;
  if ( hp ) {
    const temp = (hp.from.temp || hp.to.temp) ? ` · ${localize("DND5E.Temp")} ${hp.from.temp} → ${hp.to.temp}` : "";
    part.firstElementChild.append(element("span", "steady-rolls-hp", { textContent: `${localize("DND5E.HP")} ${hp.from.value} → ${hp.to.value}${temp}` }));
  }
  return part;
}

/**
 * An amount clicked: applied, take the damage back (its effects stay; the avatar's undo takes all;
 * its record's change redraws the card); set to ×0 by hand, back to Auto; otherwise leave it out: ×0, set by hand.
 */
export async function onAmount(card, key, button) {
  if ( button.dataset.steadyRollsState === "applied" ) {
    button.disabled = true;
    return attempt("undo the damage", () => undoDamage(card.record, actorOf(key)));
  }
  const own = engineFor(card.damage).getTargetOptions(key);
  if ( own.multiplier === 0 ) delete own.multiplier;
  else own.multiplier = 0;
  card.fill();
}

/**
 * A defence of the drawer clicked: bypassed (dnd5e's ignore, for its type) or counted again. An
 * immunity bypassed is bypassed, not downgraded: one choice, on or off.
 */
export function onDefence(card, key, button) {
  const { change, type } = button.dataset;
  const own = engineFor(card.damage).getTargetOptions(key);
  own.ignore ??= {};
  if ( change === "threshold" ) own.ignore.threshold = !own.ignore.threshold;
  else {
    const set = (own.ignore[change] instanceof Set) ? own.ignore[change] : (own.ignore[change] = new Set());
    if ( set.has(type) ) set.delete(type);
    else set.add(type);
  }
  own.downgrade?.delete?.(type);
  card.fill();
}

/** A multiplier of the drawer clicked: Auto (no value), or one set by hand. */
export function onMultiplier(card, key, button) {
  const own = engineFor(card.damage).getTargetOptions(key);
  if ( button.value === "" ) delete own.multiplier;
  else own.multiplier = Number(button.value);
  card.fill();
}
