/**
 * What each target takes from a card's damage, worked out by a hidden dnd5e `damage-application`
 * element, and the amount cell, defence chips and drawer Damage section that show it.
 */
import { observes, seesHitPoints } from "./access.mjs";
import { appliedTo, undoDamage } from "./applied.mjs";
import { MODULE_ID, actorOf, attempt, badge, element, format, glyph, icon, labelled, localize, memoOf, setState, tagIcon } from "./common.mjs";

/** Defence chips and effect toggles inline in a row; past that, a count (defences) or a stack (effects). */
export const INLINE = 2;

/** A hidden dnd5e damage tray for the message (it keeps each target's options), cached in its memory. */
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
 * A target's hand-set options in storable form, for the applied record.
 * @returns {{ multiplier?: number, ignore?: Record<string, string[]|true> }}
 */
export function choicesOf(damage, key) {
  const own = engineFor(damage).getTargetOptions(key);
  const ignore = Object.fromEntries(Object.entries(own.ignore ?? {})
    .map(([change, types]) => [change, (types instanceof Set) ? [...types] : types])
    .filter(([, types]) => (types === true) || types?.length));
  return { multiplier: own.multiplier, ...(Object.keys(ignore).length ? { ignore } : {}) };
}

function ignoreFrom(saved) {
  return Object.fromEntries(Object.entries(saved ?? {}).map(([change, types]) => [change, (types === true) ? true : new Set(types)]));
}

/** Restore the last application's choices so, after a reload or on another client, it reads as given, not changed. */
function restoreChoices(damage, key, entries) {
  const choices = entries.findLast(e => e.choices)?.choices;
  if ( !choices ) return;
  // By content: Foundry rebuilds the actor's flags on every update.
  const restored = memoOf(damage).restored ??= new Map();
  const stamp = JSON.stringify(choices);
  if ( restored.get(key) === stamp ) return;
  restored.set(key, stamp);
  const own = engineFor(damage).getTargetOptions(key);
  if ( Number.isFinite(choices.multiplier) ) own.multiplier = choices.multiplier;
  else delete own.multiplier; // Given on Auto.
  own.ignore = ignoreFrom(choices.ignore);
}

/**
 * What a target takes from a damage message, and what it took already; null if this user can't observe the actor.
 * @param {string} key  A token's uuid, or an actor's.
 * @returns {{ actor: Actor5e, options: object, calc: object|null, auto: { calc: object|null, multiplier: number }, applied: { amount: number, value: number, temp: number }|null, set: boolean, heals: boolean }|null}
 *   `options`: what Apply passes to dnd5e; `set`: multiplier set by hand; `heals`: multiplier is -1.
 */
export function takes(damage, key, { missed = false, actor = actorOf(key) } = {}) {
  if ( !observes(actor) ) return null;
  const entries = appliedTo(damage, actor);
  restoreChoices(damage, key, entries);
  const engine = engineFor(damage);
  // Auto's options are dnd5e's merge minus the hand-set multiplier, which is put back right after.
  const own = engine.getTargetOptions(key);
  const hand = own.multiplier;
  delete own.multiplier;
  const autoOptions = engine.getMergedOptions(key);
  if ( missed ) autoOptions.multiplier = 0;
  const set = hand !== undefined;
  if ( set ) own.multiplier = hand;
  const heals = set && (hand < 0);
  const options = set ? { ...autoOptions, multiplier: hand, ...(heals ? { ignore: true } : {}) } : autoOptions;
  // Another module can cancel the calculation via dnd5e.preCalculateDamage, returning nothing.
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

export function matters(calc) {
  return !!calc && !!(calc.total || calc.temp || calc.tempMax);
}

/**
 * Defences that could change an amount, as dnd5e's tray lists them. `locked`: the attacker's
 * features already ignore or downgrade it, so it can't be toggled by hand.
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

/** Cached per fill: the row's chips and its drawer both read it. */
function reasonsOf(engine, taken) {
  return taken.reasons ??= reasons(engine, taken);
}

/** Mirrors dnd5e's applyDamage arithmetic to preview the resulting hit points. */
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

/** Classify an amount: healing is a negative total; temp HP granted has no total. */
function amountOf({ total, temp }) {
  if ( total < 0 ) return { amount: -total, kind: "healing", gain: true };
  if ( !total && temp ) return { amount: temp, kind: "temp", gain: true };
  return { amount: total, kind: "damage", gain: false };
}

function amountText(calc) {
  const { amount, gain } = amountOf(calc);
  return `${gain ? "+" : ""}${amount}`;
}

export function amountLabel(calc) {
  const { amount, kind } = amountOf(calc);
  return format(`STEADY_ROLLS.Amount.${kind}`, { amount });
}

function more(names) {
  return labelled(element("span", "steady-rolls-more", { textContent: `+${names.length}`, role: "img" }), names.join(", "));
}

function defenceIcon(change, type) {
  if ( type === "ALL" ) return "systems/dnd5e/icons/svg/damage/all.svg";
  if ( change === "threshold" ) return "systems/dnd5e/icons/svg/damage/threshold.svg";
  return (CONFIG.DND5E.damageTypes[type] ?? CONFIG.DND5E.healingTypes[type])?.icon ?? null;
}

/** Chips for the defences that count now; bypassed ones, and all under healing, are left to the drawer. */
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

function defenceChip({ change, type, mode }) {
  const chip = element("span", `steady-rolls-defence ${(mode === "downgrade") ? "resistance" : change}`);
  const src = defenceIcon(change, type);
  if ( src ) chip.append(icon(src));
  return chip;
}

/** The plus sits inside the digits span so the hand-set underline covers it but not the icons. */
function amountNodes(calc) {
  const { amount, kind, gain } = amountOf(calc);
  const nodes = [element("span", "steady-rolls-digits", { textContent: `${(gain && amount) ? "+" : ""}${amount}` })];
  // Icon first, so the digits keep the column's right edge.
  if ( kind === "temp" ) nodes.unshift(icon("systems/dnd5e/icons/svg/damage/temphp.svg"));
  return nodes;
}

/**
 * An amount's cell. For who may apply, a click toggles ×0 and Auto, or undoes it once applied;
 * a 0 that Auto came to is not a button (other multipliers are in the drawer).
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
    if ( canApply ) amount.dataset.tooltip = localize("STEADY_ROLLS.Amount.TakeBack");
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
    const what = clickable ? (zeroed ? format("STEADY_ROLLS.Amount.Auto", { multiplier: `×${multiplierText(engine, taken.auto.multiplier)}` })
      : localize("STEADY_ROLLS.Amount.LeaveOut")) : null;
    const byHand = set ? format("STEADY_ROLLS.Amount.Set", { multiplier: multiplierName(engine, taken.options.multiplier) }) : null;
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

/** The damage row's lead icon, so a number in a pill isn't taken for a save total; none for temp HP. */
function kindOf(engine) {
  const damages = [...(engine.damages ?? [])];
  const [top] = damages.toSorted((a, b) => b.value - a.value);
  if ( !top || (top.type === "temphp") ) return null;
  const healing = top.type in (CONFIG.DND5E.healingTypes ?? {});
  const magical = damages.some(d => d.properties?.has?.("mgc"));
  return glyph(tagIcon(healing, magical ? new Set(["mgc"]) : null), { className: "steady-rolls-kind" });
}

/** Labels read off dnd5e's multiplier buttons, cached per engine since building them just to read one is wasteful. */
const multiplierTexts = new WeakMap();

function multiplierText(engine, value) {
  let texts = multiplierTexts.get(engine);
  if ( !texts ) multiplierTexts.set(engine, texts = new Map());
  if ( !texts.has(value) ) texts.set(value, engine.buildMultiplierButtons(value).find(b => b.ariaPressed === "true")?.textContent || String(value));
  return texts.get(value);
}

export function section(caption, className, ...nodes) {
  const part = element("section", `steady-rolls-section ${className}`);
  const label = element("p", "steady-rolls-caption");
  label.append(element("span", "", { textContent: localize(caption) }));
  part.append(label, ...nodes);
  return part;
}

/** dnd5e's multiplier button values, by icon and name. */
export const MULTIPLIERS = {
  "0": { icon: "fa-regular fa-circle", key: "None" },
  "0.25": { icon: "fa-solid fa-circle-quarter-stroke", key: "Quarter" },
  "0.5": { icon: "fa-solid fa-circle-half-stroke", key: "Half" },
  "1": { icon: "fa-solid fa-circle", key: "Full" },
  "2": { icon: "fa-regular fa-circle-dot", key: "Double" },
  "-1": { icon: "fa-solid fa-heart", key: "Healing" }
};

function multiplierName(engine, value) {
  const multiplier = `×${multiplierText(engine, value)}`;
  const key = MULTIPLIERS[String(value)]?.key;
  return key ? format(`STEADY_ROLLS.Multiplier.${key}`, { multiplier }) : multiplier;
}

/** A row's drawer Damage section: defence toggles, then the multiplier strip; all disabled once applied. */
export function damageSection(engine, key, taken) {
  const nodes = [];
  const fixed = !!taken.applied;
  const sources = element("div", "steady-rolls-sources");
  for ( const reason of reasonsOf(engine, taken) ) {
    const { title, locked, active, mode, change, type } = reason;
    // A downgraded immunity still counts, as a resistance.
    const counts = (active || (mode === "downgrade")) && !taken.heals;
    const toggles = !locked && !taken.heals;
    const why = (fixed && toggles) ? localize(counts ? "STEADY_ROLLS.Defence.Counts" : "STEADY_ROLLS.Defence.NotCounted")
      : locked ? `${localize("STEADY_ROLLS.Defence.Bypassed")}: ${localize("STEADY_ROLLS.Defence.BypassedHint")}`
      : taken.heals ? localize("STEADY_ROLLS.Defence.Healing")
      : counts ? localize(toggles ? "STEADY_ROLLS.Defence.CountsBypass" : "STEADY_ROLLS.Defence.Counts")
      : localize(toggles ? "STEADY_ROLLS.Defence.IgnoredCount" : "STEADY_ROLLS.Defence.NotCounted");
    const source = element(toggles ? "button" : "span", `steady-rolls-source${counts ? "" : " off"}`, { ariaLabel: `${title}: ${why}` });
    if ( toggles ) Object.assign(source, { type: "button", ariaPressed: String(counts), disabled: fixed });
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
  auto.append(glyph("auto"), element("span", "steady-rolls-resolves", { textContent: resolves }));
  const buttons = engine.buildMultiplierButtons(new Set(taken.set ? [taken.options.multiplier] : []));
  for ( const button of buttons ) {
    const { icon, key } = MULTIPLIERS[button.value] ?? { icon: "fa-regular fa-circle-question", key: null };
    const label = key ? format(`STEADY_ROLLS.Multiplier.${key}`, { multiplier: `×${button.textContent}` }) : `×${button.textContent}`;
    button.replaceChildren(glyph(icon));
    button.classList.toggle("steady-rolls-heal", Number(button.value) < 0);
    button.ariaLabel = label;
    button.dataset.tooltip = label;
  }
  multipliers.append(auto, ...buttons.filter(b => Number(b.value) >= 0), ...buttons.filter(b => Number(b.value) < 0));
  if ( fixed ) for ( const button of multipliers.children ) button.disabled = true;
  nodes.push(multipliers);
  const part = section("DND5E.Damage", "damage", ...nodes);
  const hp = (seesHitPoints() && !fixed) ? hitPoints(taken) : null;
  if ( hp ) {
    const temp = (hp.from.temp || hp.to.temp) ? ` · ${localize("DND5E.Temp")} ${hp.from.temp} → ${hp.to.temp}` : "";
    part.firstElementChild.append(element("span", "steady-rolls-hp", { textContent: `${localize("DND5E.HP")} ${hp.from.value} → ${hp.to.value}${temp}` }));
  }
  return part;
}

/** Applied: undo the damage only (effects stay). Otherwise toggle between ×0 and Auto. */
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

/** Toggle a defence's bypass; a bypassed immunity is not also downgraded. */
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

export function onMultiplier(card, key, button) {
  const own = engineFor(card.damage).getTargetOptions(key);
  if ( button.value === "" ) delete own.multiplier;
  else own.multiplier = Number(button.value);
  card.fill();
}
