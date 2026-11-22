/**
 * What a target takes from a card's damage, for its target list (list.mjs): dnd5e's own
 * calculation (a `damage-application` element, never shown, its tray: the save's half or none,
 * defences, each target's options), the amount's cell, its defences, and the drawer's Damage
 * section (defences shown, as dnd5e counts them; the multipliers: Auto, or one set by hand, final).
 * An amount is in one of the four states (common.mjs setState): to apply, applied, nothing to apply.
 */
import { observes, seesHitPoints } from "./access.mjs";
import { appliedTo, undoDamage } from "./applied.mjs";
import { MODULE_ID, actorOf, attempt, badge, element, format, icon, labelled, localize, memoOf, setState } from "./common.mjs";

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

/** What was set by hand for a target, as the record keeps it (applied.mjs `choices`): its multiplier. */
export function choicesOf(damage, key) {
  return { multiplier: engineFor(damage).getTargetOptions(key).multiplier };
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
  if ( Number.isFinite(choices.multiplier) ) engineFor(damage).getTargetOptions(key).multiplier = choices.multiplier;
}

/**
 * What a target takes from a damage message, and what it took already.
 * @param {ChatMessage5e} damage
 * @param {string} key                  The row's key: a token's uuid, or an actor's.
 * @param {object} [options]
 * @param {boolean} [options.missed]    The attack missed it: nothing, unless set by hand.
 * @returns {{ actor: Actor5e, options: object, calc: object|null, auto: { options: object, calc: object|null, multiplier: number }, applied: object|null, set: boolean }|null}
 *   `calc`: dnd5e's ({ total, temp, tempMax, active }), with `options`, what Apply uses; `auto`:
 *   what Auto comes to (dnd5e's: its defences, the save's half; a miss, nothing), whose defences
 *   the row shows; `applied`: what was recorded ({ amount, value, temp }: the amount, and how hit
 *   points and temporary ones changed), null if nothing; `set`: whether its multiplier was set by
 *   hand, which is then final: what was rolled times it, no defence counted (dnd5e's ignore).
 *   Null without an actor this user may observe.
 */
export function takes(damage, key, { missed = false } = {}) {
  const actor = actorOf(key);
  if ( !observes(actor) ) return null;
  const entries = appliedTo(damage, actor);
  restoreChoices(damage, key, entries);
  const engine = engineFor(damage);
  // Auto's options: dnd5e's merge, without the multiplier set by hand (its only choice, the
  // defences never chosen one by one), which goes back after.
  const own = engine.getTargetOptions(key);
  const hand = own.multiplier;
  delete own.multiplier;
  const autoOptions = engine.getMergedOptions(key);
  if ( missed ) autoOptions.multiplier = 0;
  const set = hand !== undefined;
  if ( set ) own.multiplier = hand;
  const options = set ? { ...autoOptions, multiplier: hand, ignore: true } : autoOptions;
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
  return { actor, options, calc, auto: { options: autoOptions, calc: autoCalc, multiplier: autoOptions.multiplier }, applied, set };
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

/** What a target's hit points become, as dnd5e's applyDamage changes them; once applied, what they were. */
function hitPoints({ actor, calc, applied }) {
  const hp = actor.system.attributes?.hp;
  if ( !hp ) return null;
  if ( applied ) {
    return { from: { value: hp.value - applied.value, temp: hp.temp - applied.temp }, to: { value: hp.value, temp: hp.temp } };
  }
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
 * The defences that change a target's amount under Auto, after its name: a chip each, shaped by
 * kind (resistance, immunity, vulnerability; an immunity downgraded is a resistance), named by
 * dnd5e. With a multiplier set by hand they don't count: faded, and said so.
 */
export function defenceChips(engine, taken) {
  const shown = reasons(engine, taken.auto).filter(r => r.active || (r.mode === "downgrade"));
  const chips = shown.slice(0, INLINE).map(reason => {
    const chip = labelled(defenceChip(reason), taken.set ? `${reason.title}: ${localize("STEADY_ROLLS.Defence.Manual")}` : reason.title);
    chip.role = "img";
    chip.classList.toggle("off", taken.set);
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
    if ( set ) nodes.push(element("span", "steady-rolls-set", { textContent: `×${multiplierText(engine, taken.options.multiplier)}` }));
    const nothing = !matters(calc);
    const zeroed = set && (taken.options.multiplier === 0);
    const clickable = canApply && (!nothing || zeroed);
    const label = amountLabel(calc);
    amount = element(clickable ? "button" : "span", "steady-rolls-amount", {
      ariaLabel: nothing ? format("STEADY_ROLLS.Amount.Nothing", { amount: label }) : label
    });
    amount.append(...amountNodes(calc));
    if ( clickable ) {
      amount.dataset.tooltip = zeroed ? format("STEADY_ROLLS.Amount.Auto", { amount: amountLabel(taken.auto.calc ?? calc) })
        : format("STEADY_ROLLS.Amount.LeaveOut", { amount: label });
    }
    setState(amount, nothing ? "nothing" : "apply");
  }
  if ( amount.matches("button") ) amount.type = "button";
  const kind = kindOf(engine);
  if ( kind ) amount.prepend(kind);
  return [...nodes, amount];
}

/**
 * What an amount is, by its look: the icon of its damage type (the largest, if more), or its
 * healing's, as a damage roll shows it by its total. Shown in a pill (CSS), where a number could
 * otherwise be a save's total; a row's column says it. None for temporary hit points: their icon follows.
 */
function kindOf(engine) {
  const [top] = [...(engine.damages ?? [])].sort((a, b) => b.value - a.value);
  if ( !top || (top.type === "temphp") ) return null;
  const src = defenceIcon(null, top.type);
  if ( !src ) return null;
  const kind = icon(src);
  kind.classList.add("steady-rolls-kind");
  return kind;
}

/** A multiplier as dnd5e's buttons write it ("½"). */
function multiplierText(engine, value) {
  return engine.buildMultiplierButtons(value).find(b => b.ariaPressed === "true")?.textContent || String(value);
}

/** A section of a row's drawer: its caption, then its content. */
export function section(caption, className, ...nodes) {
  const part = element("section", `steady-rolls-section ${className}`);
  const label = element("p", "steady-rolls-caption");
  label.append(element("span", "", { textContent: localize(caption) }));
  part.append(label, ...nodes);
  return part;
}

/** dnd5e's multipliers written with a fraction glyph ("½"): the glyph, set larger to read as the digits. */
const FRACTION = /[¼½¾]/;

/**
 * A row's Damage section, in the order dnd5e works it out: first what the target has, its defences,
 * as pills on one wrapping line, shown, not chosen (each its chip, as after the target's name, and
 * dnd5e's name): counted by Auto, as is; not counted (a multiplier set by hand, or bypassed by the
 * attacker), grey, with why in its tooltip. Then the multipliers as one strip, Auto first with what it
 * comes to (the save's half, a miss's nothing), "×0" to "×2" (final: no defence counted), healing
 * (dnd5e's -1) last, as the card's heart; the one chosen in the gold of every selection. For the GM,
 * the caption also says the hit points it leaves (or left, once applied).
 */
export function damageSection(engine, key, taken) {
  const nodes = [];
  if ( !taken.applied ) {
    const sources = element("div", "steady-rolls-sources");
    for ( const reason of reasons(engine, taken.auto) ) {
      const { title, locked, active, mode } = reason;
      // Counted by Auto, as dnd5e works it out (an immunity downgraded counts as a resistance).
      const counts = (active || (mode === "downgrade")) && !locked && !taken.set;
      const why = locked ? `${localize("STEADY_ROLLS.Defence.Bypassed")}: ${localize("STEADY_ROLLS.Defence.BypassedHint")}`
        : taken.set ? localize("STEADY_ROLLS.Defence.Manual") : (counts ? localize("STEADY_ROLLS.Defence.Counts") : localize("STEADY_ROLLS.Defence.NotCounted"));
      const source = element("span", `steady-rolls-source${counts ? "" : " off"}`, { role: "img", ariaLabel: `${title}: ${why}` });
      source.dataset.tooltip = `${title}: ${why}`;
      source.append(defenceChip(reason), element("span", "steady-rolls-source-name", { textContent: title }));
      sources.append(source);
    }
    if ( sources.children.length ) nodes.push(sources);
    const multipliers = element("div", "damage-multipliers split-button");
    const resolves = `×${multiplierText(engine, taken.auto.multiplier)}`;
    const auto = element("button", "multiplier-button split-control steady-rolls-auto", {
      type: "button", value: "", ariaPressed: String(!taken.set),
      ariaLabel: `${localize("STEADY_ROLLS.Apply.Auto")} ${resolves}`
    });
    auto.append(localize("STEADY_ROLLS.Apply.Auto"), multiplierNodes(resolves, "steady-rolls-resolves"));
    const buttons = engine.buildMultiplierButtons(new Set(taken.set ? [taken.options.multiplier] : []));
    for ( const button of buttons ) {
      if ( Number(button.value) >= 0 ) button.replaceChildren(multiplierNodes(`×${button.textContent}`));
      else {
        // dnd5e's -1 turns the amount into healing: the card's healing heart, named.
        const label = localize("DND5E.HEAL.FIELDS.healing.label");
        button.replaceChildren(element("i", "fa-solid fa-heart", { inert: true }));
        button.classList.add("steady-rolls-heal");
        button.ariaLabel = label;
        button.dataset.tooltip = label;
      }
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

/** A multiplier as text ("×½"), its fraction glyph in a span of its own (set larger). */
function multiplierNodes(text, className = "") {
  const span = element("span", className);
  for ( const part of text.split(/([¼½¾])/).filter(Boolean) ) {
    span.append(FRACTION.test(part) ? element("span", "steady-rolls-fraction", { textContent: part }) : part);
  }
  return span;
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

/** A multiplier of the drawer clicked: Auto (no value), or one set by hand. */
export function onMultiplier(card, key, button) {
  const own = engineFor(card.damage).getTargetOptions(key);
  if ( button.value === "" ) delete own.multiplier;
  else own.multiplier = Number(button.value);
  card.fill();
}
