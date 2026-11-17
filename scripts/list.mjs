/**
 * A card's target list: a table, one row per target, with what happened to it (hit or miss, its
 * save), what it takes from the card's damage and the card's effects it gets; one button applies
 * them to all. It stands in for dnd5e's target pills and for its damage and effects trays, which
 * the module's cards don't show:
 * - attack and strike cards: the targets of the attack, hit or miss, with its armor class as dnd5e shows it;
 * - save cards: the save list (saves.mjs);
 * - other cards with damage, healing or effects, and damage cards of their own: their targets.
 * Only where dnd5e folds rolls into their card (its card summaries): otherwise its cards and
 * trays are dnd5e's, each damage roll with its own Apply.
 * Targets are explicit: what the card captured (its targets at use, a placed template, a token that
 * saves; the user's own token for an activity that affects only them), plus what its author or the
 * GM adds from the caption (their targeted or selected tokens) or removes from a row. Nothing else
 * changes them. They are written on the message that owns them (targetsOwner).
 * The amounts are dnd5e's: a `damage-application` element, never shown, does the tray's own
 * calculation (the save's half or none, defences, each target's options) and Actor5e#applyDamage
 * applies it, so the hooks and the record of applied.mjs work as from the tray. By default a missed
 * target takes nothing, and a target still to save, or whose save still rolls, is left out until
 * its save is known: Apply goes to those that are ready and says how many.
 * A row's drawer, opened from its save or its amount, holds the save's breakdown and controls, the
 * target's damage options (dnd5e's multipliers, defences to ignore) and, past two, the card's
 * effects. An amount applied stays as applied, with its undo; if the target would now take
 * another, it is marked.
 * Effects: a toggle each, on by the outcome (off on a miss; on a save card, on a failure, and on a
 * success only for an effect dnd5e applies on a save); a click changes it, or removes the effect
 * once applied. dnd5e's `effect-application`, never shown, applies them, as from its tray.
 */
import {
  DAMAGE_TYPES, MODULE_ID, PENDING, ROLLING, badge, element, hasDamage, isOpen, isSaveCard, isUsage, named, rolledOn,
  rollerOf, setOpen, summariesOn, targetKey
} from "./common.mjs";
import { appliedOn, flush, keysOf, undoDamage } from "./applied.mjs";
import { changedAC, updateAC } from "./armor.mjs";
import { isRolling } from "./dice.mjs";
import { attackOf, isOwnCard, rollsOf } from "./strikes.mjs";

const localize = key => game.i18n.localize(key);
const format = (key, data) => game.i18n.format(key, data);

/** Defence chips and effect toggles shown in a row; past that, a count. */
const SHOWN = 2;

/** The damage or healing a card shows, if this user can see it: a damage card's own. */
function damageOf(host) {
  const rolls = DAMAGE_TYPES.has(host.type) ? [host] : rollsOf(host);
  return rolls.find(m => DAMAGE_TYPES.has(m.type) && m.visible) ?? null;
}

/**
 * The message that owns a card's targets: its attack on attack and strike cards, as dnd5e
 * evaluates hit and miss from it; otherwise its usage card. A damage card of its own: its attack,
 * else its usage card.
 */
export function targetsOwner(host) {
  const attack = attackOf(host);
  if ( attack?.type === "attack" ) return attack;
  return isUsage(host) ? host : (host.system.origin ?? null);
}

/** Whether an activity rolls damage or healing. */
function rollsDamage(activity) {
  return hasDamage(activity) || !!activity?.healing;
}

/** Whether a card deals damage or healing (a damage card, or rolled or to roll), or has effects: its targets have something to take. */
function affects(host) {
  if ( DAMAGE_TYPES.has(host.type) || damageOf(host) ) return true;
  const usage = isUsage(host) ? host : host.system.origin;
  return rollsDamage(host.getAssociatedActivity?.()) || !!usage?.system?.effects?.length;
}

/** Whether a card's damage or healing is still to roll: its activity has some, and none was rolled into it, seen or not. */
function pendsDamage(host) {
  if ( DAMAGE_TYPES.has(host.type) ) return false;
  return rollsDamage(host.getAssociatedActivity?.()) && !rollsOf(host).some(m => DAMAGE_TYPES.has(m.type));
}

/**
 * A target's AC shield against an attack, named in full for its tooltip: the outcome, if known, and
 * the AC, if shown (its colours from the row's outcome, by CSS). Null with neither.
 */
function shieldOf(outcome, ac) {
  const key = { crit: "Critical", hit: "Hit", miss: "Miss", fumble: "Fumble" }[outcome];
  const label = [key ? localize(`STEADY_ROLLS.Target.${key}`) : null, (ac === null) ? null : `${localize("DND5E.ArmorClass")} ${ac}`];
  return label.some(Boolean) ? { label: label.filter(Boolean).join(" · ") } : null;
}

/** A target's outcome against an attack roll: a hit or a miss, critical ("crit") or fumbled. */
function attackOutcome(isMiss, roll) {
  if ( isMiss ) return roll?.isFumble ? "fumble" : "miss";
  return roll?.isCritical ? "crit" : "hit";
}

/**
 * The rows of a card that isn't a save's: the targets of its attack, hits first as dnd5e sorts
 * them, or of the card when it deals damage or has effects; null for a card without a list. Hit or
 * miss and armor class follow dnd5e's visibility: a user who may not know the outcome ("unknown")
 * is not shown what the target takes. A target whose AC changed since (armor.mjs) has `acNow`,
 * for who may change the attack.
 */
export function targetRows(host) {
  const attack = attackOf(host);
  const row = (key, data) => ({ key, ...data, target: true });
  const acText = ac => ((ac === null) ? "∞" : ac);
  if ( attack?.type === "attack" ) {
    const canEdit = attack.canUserModify(game.user, "update");
    const rolling = isRolling(attack);
    return attack.system._prepareTargetsContext().map(t => {
      const changed = (t.showAC && canEdit) ? changedAC(t) : null;
      // While the attack's dice roll, its outcome would tell the result: unknown, its AC alone.
      const outcome = (t.showResult && !rolling) ? attackOutcome(t.isMiss, attack.rolls[0]) : "unknown";
      const ac = t.showAC ? acText(t.hasAC ? t.ac : null) : null;
      return row(targetKey(t), {
        name: t.name, img: t.img, outcome, ac, shield: shieldOf(outcome, ac),
        acNow: changed ? { label: format("STEADY_ROLLS.Target.ACChanged", { now: acText(changed.now) }) } : undefined
      });
    });
  }
  if ( !affects(host) ) return null;
  return (targetsOwner(host)?.system.targets ?? []).map(t => row(targetKey(t), { name: t.name, img: t.img }));
}

/** A card's list as its template draws it: its rows, and whether this user may change its targets. Null without one. */
export function targetList(host, rows = targetRows(host)) {
  if ( !rows ) return null;
  return { rows, canEdit: !!targetsOwner(host)?.canUserModify(game.user, "update") };
}

/**
 * Cards and the rolls shown in them: a card gets its list, and dnd5e's trays and target pills give
 * way to it: a damage's Apply tray in a card or on a card of its own, a usage card's effects tray.
 */
export function withTargetList(Base) {
  const Subclass = class extends Base {
    /** @inheritDoc */
    async _prepareContext(options) {
      const context = await super._prepareContext(options);
      const message = this.parent;
      if ( !summariesOn() ) return context;
      if ( DAMAGE_TYPES.has(message.type) ) {
        const own = isOwnCard(message);
        if ( options?.summary || own ) context.showTray = false;
        if ( own && !options?.summary ) context.targetList = targetList(message);
      }
      else if ( !options?.summary && !context.content ) {
        if ( !isSaveCard(message) ) context.targetList = targetList(message);
        if ( isUsage(message) && (context.targetList || isSaveCard(message)) ) {
          Object.assign(context, { effects: [], showTargets: false });
        }
      }
      return context;
    }
  };
  return named(Subclass, Base);
}

/* -------------------------------------------- */
/*  Targets                                     */
/* -------------------------------------------- */

/** Add tokens to the targets a card's owner has, skipping those it has. */
export async function addTargets(owner, tokens) {
  const { TargetsField } = dnd5e.dataModels.chatMessage.fields;
  const known = new Set(owner.system.targets.map(t => t.token));
  const added = TargetsField.getDescriptors(tokens).filter(t => !known.has(t.token));
  if ( added.length ) await owner.update({ "system.targets": [...owner.system.targets, ...added] });
}

/** Remove a target, by its row's key, from those a card's owner has. */
function removeTarget(owner, key) {
  return owner.update({ "system.targets": owner.system.targets.filter(t => targetKey(t) !== key) });
}

/** The tokens a caption button adds: the user's targets, or the tokens they control. */
function tokensFor(source) {
  return (source === "targeted") ? Array.from(game.user.targets) : (canvas.tokens?.controlled ?? []);
}

/**
 * updateChatMessage: a message's targets changed. Damage cards of their own whose list shows them
 * are drawn again; Foundry draws the message itself, and dnd5e a usage card with its attack.
 */
export function onTargetsChanged(message, changes) {
  if ( !foundry.utils.hasProperty(changes, "system.targets") ) return;
  const usage = isUsage(message) ? message : message.system?.origin;
  if ( !isUsage(usage) ) return;
  for ( const roll of usage.getAssociatedRolls() ) {
    if ( isOwnCard(roll) && (targetsOwner(roll)?.id === message.id) ) ui.chat?.updateMessage(roll);
  }
}

/** preCreateChatMessage: the usage card of an activity that affects only its user targets the user's token. */
export function onPreCreateSelfTarget(message) {
  if ( !isUsage(message) || message.system.targets?.length ) return;
  const activity = message.getAssociatedActivity?.();
  const token = (activity?.target?.affects?.type === "self") ? activity.getUsageToken?.() : null;
  if ( !token ) return;
  const { TargetsField } = dnd5e.dataModels.chatMessage.fields;
  message.updateSource({ "system.targets": TargetsField.getDescriptors([token]) });
}

/* -------------------------------------------- */
/*  Amounts                                     */
/* -------------------------------------------- */

/** dnd5e's tray of each damage message, as its calculator (it keeps each target's options), with the rolls it read. */
const engines = new WeakMap();

/** The calculator of a damage message, with its damage as the tray reads it: read again when its rolls change. */
function engineFor(damage) {
  let entry = engines.get(damage);
  if ( !entry ) {
    entry = { engine: document.createElement("damage-application"), rolls: null };
    entry.engine.chatMessage = damage;
    engines.set(damage, entry);
  }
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

/** Amounts left out or put back by hand, by damage and target: false, left out; true, given even on a miss. */
const amountChoices = new Map();

/** The recorded choices last read back, by damage and target: read again only when the record changes. */
const restored = new Map();

/**
 * What was set by hand for a target, as the record keeps it (applied.mjs `choices`): its
 * multiplier, the defences ignored or downgraded, its amount put back on a miss.
 */
function choicesOf(damage, key) {
  const { multiplier, ignore = {}, downgrade } = engineFor(damage).getTargetOptions(key);
  const list = types => ((types instanceof Set) ? Array.from(types) : types);
  return {
    multiplier, given: amountChoices.get(`${damage.id} ${key}`),
    ignore: Object.fromEntries(Object.entries(ignore).map(([change, types]) => [change, list(types)])),
    downgrade: list(downgrade)
  };
}

/**
 * The choices of a target's last application, set again: what it took reads as given, not as
 * changed, after a reload or on another client. Read from the record: kept only if well formed.
 */
function restoreChoices(damage, key, entries) {
  const choices = entries.findLast(e => e.choices)?.choices;
  const id = `${damage.id} ${key}`;
  if ( !choices || (restored.get(id) === choices) ) return;
  restored.set(id, choices);
  const own = engineFor(damage).getTargetOptions(key);
  if ( Number.isFinite(choices.multiplier) ) own.multiplier = choices.multiplier;
  for ( const [change, types] of Object.entries(choices.ignore ?? {}) ) {
    (own.ignore ??= {})[change] = Array.isArray(types) ? new Set(types) : (types === true);
  }
  if ( Array.isArray(choices.downgrade) ) own.downgrade = new Set(choices.downgrade);
  if ( typeof choices.given === "boolean" ) amountChoices.set(id, choices.given);
}

/** The actor a row stands for: its token's, or the actor itself. */
function actorOf(key) {
  const document = fromUuidSync(key, { strict: false });
  return document?.actor ?? ((document?.documentName === "Actor") ? document : null);
}

/**
 * What a target takes from a damage message, and what it took already.
 * @param {ChatMessage5e} damage
 * @param {string} key                  The row's key: a token's uuid, or an actor's.
 * @param {object} [options]
 * @param {boolean} [options.missed]    The attack missed it: nothing, unless put back by hand.
 * @returns {{ actor: Actor5e, options: object, calc: object|null, base: object|null, applied: object|null, set: boolean, included: boolean }|null}
 *   `calc`: dnd5e's ({ total, temp, tempMax, active }); `base`: what it would take without a miss
 *   or a multiplier set by hand, shown struck through when it takes nothing; `applied`: what was recorded ({ amount,
 *   value, temp }: the amount, and how hit points and temporary ones changed), null if nothing;
 *   `set`: whether its multiplier was set by hand; `included`: not left out by hand. Null without
 *   an actor this user owns.
 */
export function takes(damage, key, { missed = false } = {}) {
  const actor = actorOf(key);
  if ( !actor?.isOwner ) return null;
  const entries = appliedOn(damage).filter(e => keysOf(key).includes(e.target));
  restoreChoices(damage, key, entries);
  const engine = engineFor(damage);
  const choice = amountChoices.get(`${damage.id} ${key}`);
  const set = engine.getTargetOptions(key).multiplier !== undefined;
  const options = engine.getMergedOptions(key);
  if ( missed && !set && (choice !== true) ) options.multiplier = 0;
  // Another module can cancel the calculation (dnd5e.preCalculateDamage).
  const calculate = opts => { try { return engine.calculateDamage(actor, opts); } catch { return null; } };
  const calc = calculate(options);
  const base = ((options.multiplier === 0) && !matters(calc)) ? calculate({ ...options, multiplier: 1 }) : calc;
  const sum = of => entries.reduce((total, e) => total + (of(e) ?? 0), 0);
  const applied = entries.length
    ? { amount: sum(e => e.amount), value: sum(e => e.hp?.value), temp: sum(e => e.hp?.temp) } : null;
  return { actor, options, calc, base, applied, set, included: choice !== false };
}

/** Whether an amount changes anything: damage, healing or temporary hit points. */
function matters(calc) {
  return !!calc && !!(calc.total || calc.temp || calc.tempMax);
}

/** A save card's targets still to know: an hourglass before the save, a rolling die while it rolls. */
function waitingOn(card) {
  if ( !isSaveCard(card) ) return () => null;
  const rolled = rolledOn(card);
  const rolling = new Set(card.getAssociatedRolls("save").filter(isRolling).map(rollerOf));
  return key => (!rolled.has(key) ? PENDING : (rolling.has(key) ? ROLLING : null));
}

/**
 * The defences that could change an amount, as dnd5e's tray lists them (its potential sources):
 * dnd5e's names ("Fire Resistance") and modes, whether each changes it now (`active`), and whether
 * the card itself sets it (`locked`: a feature of the attacker that ignores or downgrades it), so it
 * can't be switched by hand.
 */
function reasons(engine, { calc, options }) {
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

/* -------------------------------------------- */
/*  Rendering                                   */
/* -------------------------------------------- */

/** The row whose drawer is open, by card: its key. Kept across redraws. */
const opened = new Map();

/** Targets Apply couldn't apply to, by card, from its last Apply. */
const failures = new Map();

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

/** An amount as shown: damage plain, healing and temporary hit points with a plus. */
function amountText(calc) {
  const { amount, gain } = amountOf(calc);
  return `${gain ? "+" : ""}${amount}`;
}

/** What an amount means, for screen readers: "28 damage". */
function amountLabel(calc) {
  const { amount, kind } = amountOf(calc);
  return format(`STEADY_ROLLS.Amount.${kind}`, { amount });
}

/** A quiet icon button, named by its tooltip. */
function quiet(icon, label, className) {
  const button = element("button", `steady-rolls-quiet ${className}`, { type: "button", ariaLabel: label });
  button.dataset.tooltip = "";
  button.innerHTML = `<i class="fa-solid ${icon}" inert></i>`;
  return button;
}

/** One of dnd5e's icons (an SVG path). */
function icon(src) {
  const svg = document.createElement("dnd5e-icon");
  svg.setAttribute("src", src);
  svg.inert = true;
  return svg;
}

/** "+n" for what doesn't fit, naming it in its tooltip. */
function more(names) {
  const span = element("span", "steady-rolls-more", { textContent: `+${names.length}`, ariaLabel: names.join(", "), role: "img" });
  span.dataset.tooltip = "";
  return span;
}

/** A defence's icon, as dnd5e's tray draws it: its type's, or dnd5e's for all types and for a threshold. */
function defenceIcon(change, type) {
  if ( type === "ALL" ) return "systems/dnd5e/icons/svg/damage/all.svg";
  if ( change === "threshold" ) return "systems/dnd5e/icons/svg/damage/threshold.svg";
  return (CONFIG.DND5E.damageTypes[type] ?? CONFIG.DND5E.healingTypes[type])?.icon ?? null;
}

/**
 * The defences that change a target's amount, after its name: a chip each, shaped by kind
 * (resistance, immunity, vulnerability; an immunity downgraded is a resistance), named by dnd5e.
 * Those ignored don't show.
 */
function defenceChips(engine, taken) {
  const shown = reasons(engine, taken).filter(r => r.active || (r.mode === "downgrade"));
  const chips = shown.slice(0, SHOWN).map(({ change, type, mode, title }) => {
    const chip = element("span", `steady-rolls-defence ${(mode === "downgrade") ? "resistance" : change}`, {
      ariaLabel: title, role: "img"
    });
    chip.dataset.tooltip = "";
    const src = defenceIcon(change, type);
    if ( src ) chip.append(icon(src));
    return chip;
  });
  if ( shown.length > SHOWN ) chips.push(more(shown.slice(SHOWN).map(r => r.title)));
  return chips;
}

/**
 * An amount, as nodes: a gain (healing, temporary hit points) after a plus drawn as an icon, a
 * cross of even arms rather than the condensed font's narrow "+".
 */
function amountNodes(amount, gain) {
  const nodes = [String(Math.abs(amount))];
  if ( gain ) nodes.unshift(element("i", "fa-solid fa-plus steady-rolls-plus", { inert: true }));
  return nodes;
}

/**
 * An amount's cell: the number, its right edge the same on every row, after a chip for a
 * multiplier set by hand. Three states, as an effect's: left out (grey, struck through: a miss,
 * ×0, or clicked out; what it would take), to give (the text colour), given (gold), marked if the
 * target would now take another. For who may apply, a click leaves it out or puts it back, or,
 * given, takes it back; nothing to give (0) is not a button. Players read it in words ("14
 * incoming", "14 taken").
 */
function amountCell(engine, taken, { canApply, included }) {
  const { calc, base, applied, set } = taken;
  const words = !game.user.isGM;
  if ( applied ) {
    const given = { total: applied.amount, temp: applied.temp };
    const { amount, gain } = amountOf(given);
    const label = format(`STEADY_ROLLS.Amount.${gain ? "Healed" : "Taken"}`, { amount: amountText(given) });
    const span = element(canApply ? "button" : "span", "steady-rolls-amount applied", { ariaLabel: label });
    if ( words ) span.textContent = label;
    else span.append(...amountNodes(amount, gain));
    if ( canApply ) {
      span.type = "button";
      span.dataset.tooltip = format("STEADY_ROLLS.Amount.TakeBack", { amount: label });
    }
    if ( applied.amount === calc.total ) return [span];
    const changed = format("STEADY_ROLLS.Apply.Changed", { given: amountText(given), amount: amountText(calc) });
    return [badge("fa-triangle-exclamation", changed, "steady-rolls-mark steady-rolls-changed"), span];
  }
  const nodes = [];
  if ( set ) nodes.push(element("span", "steady-rolls-set", { textContent: `×${multiplierText(engine, taken.options.multiplier)}` }));
  const shown = matters(calc) ? calc : (base ?? calc);
  const off = !included || !matters(calc);
  const { amount: value, gain } = amountOf(shown);
  const clickable = canApply && matters(shown);
  const label = amountLabel(shown);
  // Nothing to give, even put back (0: immune, or nothing rolled): a value, not a choice.
  const state = !matters(shown) ? " none" : (off ? " off" : "");
  const amount = element(clickable ? "button" : "span", `steady-rolls-amount${state}`, {
    ariaLabel: off ? format("STEADY_ROLLS.Amount.Off", { amount: label }) : label
  });
  if ( words ) amount.textContent = off ? "" : format("STEADY_ROLLS.Amount.Incoming", { amount: amountText(calc) });
  else amount.append(...amountNodes(value, gain));
  if ( clickable ) {
    amount.type = "button";
    amount.dataset.tooltip = format(`STEADY_ROLLS.Amount.${off ? "Give" : "LeaveOut"}`, { amount: label });
  }
  return [...nodes, amount];
}

/** A row's undo, on its avatar: everything the card gave the target, named ("Undo for Goblin: 14 damage, Prone"). */
function undoButton(name, applied, effects) {
  const what = applied ? [amountLabel({ total: applied.amount, temp: applied.temp })] : [];
  what.push(...effects.map(e => e.name));
  return quiet("fa-clock-rotate-left", format("STEADY_ROLLS.Applied.Undo", { name, what: what.join(", ") }), "steady-rolls-undo");
}

/** A multiplier as dnd5e's buttons write it ("½"). */
function multiplierText(engine, value) {
  return engine.buildMultiplierButtons(value).find(b => b.ariaPressed === "true")?.textContent ?? value;
}

/** A defence's button state by dnd5e's mode. */
const PRESSED = { active: "true", downgrade: "mixed" };

/** A section of a row's drawer: its caption, then its content. */
function section(caption, className, ...nodes) {
  const part = element("section", `steady-rolls-section ${className}`);
  part.append(element("p", "steady-rolls-caption", { textContent: localize(caption) }), ...nodes);
  return part;
}

/** A row's drawer, under it and as wide: made once, kept across fills. */
function drawerOf(row) {
  let drawer = row.querySelector(":scope > .steady-rolls-drawer");
  if ( drawer ) return drawer;
  drawer = row.appendChild(element("div", "steady-rolls-drawer"));
  setOpen(drawer, false);
  return drawer;
}

/**
 * A row's Damage section: dnd5e's multipliers, with Auto for the calculated one (the save, hit or
 * miss), and each of its defences, pressed while applied, with its state in dnd5e's words; for
 * the GM, the hit points it leaves (or left, once applied).
 */
function damageSection(engine, key, taken) {
  const nodes = [];
  if ( !taken.applied ) {
    const own = engine.getTargetOptions(key);
    const multipliers = element("div", "damage-multipliers split-button");
    const auto = element("button", "multiplier-button split-control", {
      type: "button", value: "", ariaPressed: String(own.multiplier === undefined), textContent: localize("STEADY_ROLLS.Apply.Auto")
    });
    const buttons = engine.buildMultiplierButtons(new Set(taken.set ? [own.multiplier] : []));
    // dnd5e's "-1" turns the amount into healing: a medical cross, named.
    const heal = buttons.find(b => Number(b.value) === -1);
    if ( heal ) {
      const label = localize("DND5E.HEAL.FIELDS.healing.label");
      heal.replaceChildren(element("i", "fa-solid fa-plus", { inert: true }));
      Object.assign(heal, { ariaLabel: label });
      heal.dataset.tooltip = label;
    }
    multipliers.append(auto, ...buttons);
    nodes.push(multipliers);
    for ( const { change, type, mode, title, locked } of reasons(engine, taken) ) {
      // Pressed: applied; mixed: an immunity applied as a resistance. Set by the card: not switchable.
      const source = element("button", "steady-rolls-source", {
        type: "button", ariaPressed: PRESSED[mode] ?? "false"
      });
      // aria-disabled, not disabled: its tooltip still shows (a disabled button gets no pointer events).
      if ( locked ) source.ariaDisabled = "true";
      const src = defenceIcon(change, type);
      if ( src ) source.append(icon(src));
      // Set by the card (a feature of the attacker): bypassed, not ignored by hand. dnd5e's states may hold "&shy;".
      const state = locked ? localize("STEADY_ROLLS.Defence.Bypassed") : localize(`DND5E.DamageApplication.State.${mode}`);
      source.append(element("span", "", { textContent: title }),
        element("span", "steady-rolls-state", { textContent: state.replaceAll("&shy;", "\u00ad") }));
      if ( locked ) source.dataset.tooltip = localize("STEADY_ROLLS.Defence.BypassedHint");
      Object.assign(source.dataset, { change, type });
      nodes.push(source);
    }
  }
  const hp = game.user.isGM ? hitPoints(taken) : null;
  if ( hp ) {
    const temp = (hp.from.temp || hp.to.temp) ? `, ${localize("DND5E.Temp")} ${hp.from.temp} → ${hp.to.temp}` : "";
    nodes.push(element("p", "steady-rolls-hp", { textContent: `${localize("DND5E.HP")} ${hp.from.value} → ${hp.to.value}${temp}` }));
  }
  return nodes.length ? section("DND5E.Damage", "damage", ...nodes) : null;
}

/** Ignore a defence or not, as dnd5e's tray cycles them: immunity also through "as resistance". */
function cycle(options, change, type, card) {
  // As dnd5e's tray (#cycleChangeSource): what the card sets stays; an immunity it downgrades goes
  // between downgraded (its default) and ignored.
  const defaultDowngrade = !!card?.hasDamageApplicationOption?.("downgrade", type);
  if ( ((change === "resistance") && defaultDowngrade) || card?.hasDamageApplicationOption?.(change, type) ) return;
  const ignore = options.ignore ??= {};
  if ( change === "threshold" ) return void (ignore.threshold = !ignore.threshold);
  const ignored = ignore[change] ??= new Set();
  if ( change !== "immunity" ) return void (ignored.has(type) ? ignored.delete(type) : ignored.add(type));
  if ( ignored.delete(type) ) {
    if ( !defaultDowngrade ) (options.downgrade ??= new Set()).add(type);
  }
  else if ( !options.downgrade?.delete(type) ) ignored.add(type);
}

/**
 * A save's section of its row's drawer: dnd5e's breakdown, inline instead of a popover, and any
 * control another module put on its bar; advantage and Legendary Resistance stay by the total,
 * shown on hover. Its total opens the drawer.
 */
function moveSave(row) {
  const summary = row.querySelector(".steady-rolls-outcome > .card-summary[data-message-id]");
  const button = summary?.querySelector("button.dice-roll:not(:disabled)");
  if ( !button ) return;
  const breakdown = summary.querySelector(".roll-breakdown");
  breakdown?.removeAttribute("popover");
  button.popoverTargetElement = null;
  button.dataset.steadyRollsDrawer = "";
  const controls = element("span", "steady-rolls-controls");
  controls.append(...summary.querySelectorAll(".steady-rolls-bar > :not(button.dice-roll, .steady-rolls-segmented, [data-side], .resist)"));
  const nodes = [controls, breakdown].filter(node => node?.childNodes.length);
  if ( nodes.length ) drawerOf(row).prepend(section("DND5E.SavingThrow", "save", ...nodes));
}

/* -------------------------------------------- */
/*  Effects                                     */
/* -------------------------------------------- */

/** Effects chosen or left out by hand, by card, target and effect; kept across redraws. */
const choices = new Map();

/** The key of a choice. */
function choiceOf(host, key, effect) {
  return `${host.id} ${key} ${effect.uuid}`;
}

/** Whether this user may give effects to a target: the GM, or its owner if dnd5e lets players. */
function mayApplyEffects(actor) {
  return !!actor?.isOwner && (game.user.isGM || !!dnd5e.settings.allowPlayerEffectsTray);
}

/**
 * Whether a target gets an effect: as chosen by hand, else by its outcome; null while that isn't
 * known (a save still to roll, or rolling). On a save card, a success gets only an effect that
 * dnd5e applies on a save ("Always Apply").
 */
function chosenFor(host, key, effect, { known, missed }) {
  if ( !known ) return null;
  const choice = choices.get(choiceOf(host, key, effect));
  if ( choice !== undefined ) return choice;
  if ( missed ) return false;
  if ( !isSaveCard(host) || (host.system.outcomes.get(key) !== "success") ) return true;
  const activity = host.getAssociatedActivity();
  return !!activity?.effects?.find(e => (e._id === effect.id) || (e.uuid === effect.uuid))?.onSave;
}

/**
 * The effect a target has from one of a card's, enabled, given by this card: found as dnd5e finds
 * one to enable again (from the same effect), and recorded by dnd5e as given from this card's
 * message. The same effect from another card (an earlier cast) is not this card's: giving it here
 * refreshes it, as dnd5e's tray does (its duration starts again, from this card).
 */
function appliedEffect(actor, effect, host) {
  const source = effect.inCompendium ? "compendiumSource" : "duplicateSource";
  return actor?.effects.find(e => !e.disabled && (e._stats?.[source] === effect.uuid)
    && (e.system?.origin?.message === host.uuid)) ?? null;
}

/**
 * An effect's toggle: its image (and name, in the drawer), pressed if it goes to the target; once
 * applied, it removes it. Its tooltip says what a click does ("Leave out Prone"); its name stays its
 * label, the pressed state telling the rest.
 */
function effectToggle({ effect, on, applied }, named = false) {
  // To give or left out: a toggle (pressed: to give). Given: an action (remove), not a toggle.
  const toggle = element("button", `steady-rolls-effect${applied ? " applied" : ""}`, {
    type: "button", disabled: (on === null) && !applied,
    ariaLabel: applied ? format("STEADY_ROLLS.Effect.Remove", { effect: effect.name }) : effect.name
  });
  if ( !applied ) toggle.ariaPressed = String(!!on);
  toggle.dataset.uuid = effect.uuid;
  toggle.append(element("img", "", { src: effect.img, alt: "" }));
  if ( named ) toggle.append(element("span", "", { textContent: effect.name }));
  else toggle.dataset.tooltip = applied ? toggle.ariaLabel
    : format(`STEADY_ROLLS.Effect.${on ? "LeaveOut" : "Give"}`, { effect: effect.name });
  return toggle;
}

/** Past two effects: how many the target gets, opening the drawer where they are. */
function effectCount(states, open) {
  const names = states.filter(s => s.on || s.applied).map(s => s.effect.name);
  const chip = element("button", "steady-rolls-effect-count", {
    type: "button", textContent: String(names.length), ariaExpanded: String(open),
    ariaLabel: [localize("DND5E.EFFECT.Tab"), ...names].join(", ")
  });
  chip.dataset.tooltip = "";
  chip.dataset.steadyRollsDrawer = "";
  return chip;
}

/** dnd5e's effects tray of each card, as its applier. */
const appliers = new WeakMap();

/** The applier of a card's effects. */
function applierFor(host) {
  let applier = appliers.get(host);
  if ( !applier ) {
    applier = document.createElement("effect-application");
    applier.chatMessage = host;
    appliers.set(host, applier);
  }
  return applier;
}

/* -------------------------------------------- */
/*  Filling                                     */
/* -------------------------------------------- */

/**
 * Fill a row: its defences, what its target takes, its effects, its actions and its drawer.
 * @returns {{ waiting: boolean, ready: object|null, done: object|null }}  Whether its save is
 *   still to roll; what Apply gives it, if anything: the damage's options (or null) and the effects
 *   not yet applied; what was applied to it, for Undo all.
 */
function fillRow(card, row, state) {
  const { damage, host } = card;
  const { key, outcome } = row.dataset;
  const missed = (outcome === "miss") || (outcome === "fumble");
  const wait = state.waits(key);
  const known = !wait && (outcome !== "unknown");
  const open = state.open === key;
  const [defences, cell, marks, who] = [".steady-rolls-defences", ".steady-rolls-takes", ".steady-rolls-marks",
    ".steady-rolls-who"].map(selector => row.querySelector(selector));
  for ( const node of [defences, cell, marks] ) node.replaceChildren();
  who.querySelector(":scope > button")?.remove();
  const drawer = drawerOf(row);
  drawer.querySelectorAll(":scope > :not(.save)").forEach(node => node.remove());
  // A save still to know: the row's outcome shows it, the cell stays empty. A miss takes nothing,
  // unless put back by hand.
  const taken = (damage && (outcome !== "unknown") && !wait) ? takes(damage, key, { missed }) : null;
  let options = null;
  if ( taken?.calc && state.rolling ) cell.innerHTML = ROLLING;
  else if ( taken?.calc ) {
    const engine = engineFor(damage);
    if ( !taken.applied ) defences.append(...defenceChips(engine, taken));
    cell.append(...amountCell(engine, taken, { canApply: state.canApply, included: taken.included }));
    const part = state.canApply ? damageSection(engine, key, taken) : null;
    if ( part ) drawer.append(part);
    if ( state.canApply && !taken.applied && taken.included && matters(taken.calc) ) options = taken.options;
  }
  const actor = actorOf(key);
  const states = (mayApplyEffects(actor) ? card.effects : []).map(effect => ({
    effect, on: chosenFor(host, key, effect, { known, missed }), applied: appliedEffect(actor, effect, host)
  }));
  // A save still to roll: no effects yet (its row is its Roll button).
  if ( wait ) { /* Nothing to choose until the outcome is known. */ }
  else if ( states.length > SHOWN ) {
    marks.append(effectCount(states, open));
    drawer.append(section("DND5E.EFFECT.Tab", "effects", ...states.map(s => effectToggle(s, true))));
  }
  else marks.append(...states.map(s => effectToggle(s)));
  const applied = state.canApply ? taken?.applied : null;
  const effectsApplied = states.map(s => s.applied).filter(Boolean);
  // On its avatar: undo everything this card gave the target, once it gave something (a target
  // can't be removed then); otherwise remove the target.
  if ( applied || effectsApplied.length ) who.append(undoButton(row.dataset.name, applied, effectsApplied));
  else if ( state.canEdit && ("target" in row.dataset) ) {
    who.append(quiet("fa-xmark", format("STEADY_ROLLS.Targets.Remove", { name: row.dataset.name }), "steady-rolls-remove"));
  }
  setOpen(drawer, open && !!drawer.textContent);
  // Its name opens the drawer, for the keyboard; a click anywhere on the row does too (onClick).
  const name = row.querySelector(".steady-rolls-name");
  const opens = !!drawer.textContent;
  name?.toggleAttribute("data-steady-rolls-drawer", opens);
  if ( opens ) Object.assign(name ?? {}, { role: "button", tabIndex: 0 });
  else ["role", "tabindex", "aria-expanded"].forEach(attribute => name?.removeAttribute(attribute));
  for ( const opener of row.querySelectorAll("[data-steady-rolls-drawer]") ) opener.ariaExpanded = String(isOpen(drawer));
  const given = states.filter(s => s.on && !s.applied).map(s => s.effect);
  const ready = (known && (options || given.length)) ? { key, name: row.dataset.name, actor, options, effects: given } : null;
  const done = (applied || effectsApplied.length) ? { key, actor, applied, effects: effectsApplied } : null;
  return { waiting: wait === PENDING, ready, done };
}

/**
 * Fill a card's rows with what each target takes and gets, and its Apply. Run again after each
 * change of a target's options or effects.
 * @param {{ host: ChatMessage5e, owner: ChatMessage5e|null, damage: ChatMessage5e|null,
 *   effects: ActiveEffect5e[], html: HTMLElement, canEdit: boolean }} card
 */
function fill(card) {
  const { damage, effects, html, host } = card;
  const canApply = game.user.isGM || !!dnd5e.settings.allowPlayerDamageTray;
  const state = {
    canApply, canEdit: card.canEdit, waits: waitingOn(card.owner), rolling: !!damage && isRolling(damage), open: opened.get(host.id)
  };
  const rows = Array.from(html.querySelectorAll(".steady-rolls-target"), row => fillRow(card, row, state));
  // Nothing to show or do on any row: the list is only who is targeted, on one wrapping line.
  const cells = ".steady-rolls-defences, .steady-rolls-outcome, .steady-rolls-takes, .steady-rolls-marks";
  const brief = !card.canEdit && [...html.querySelectorAll(".steady-rolls-target")]
    .every(row => [...row.querySelectorAll(cells)].every(cell => !cell.children.length));
  html.querySelector(".steady-rolls-targets")?.classList.toggle("steady-rolls-brief", brief);
  const ready = rows.map(r => r.ready).filter(Boolean);
  const done = rows.map(r => r.done).filter(Boolean);
  const waiting = rows.filter(r => r.waiting).length;
  const failed = failures.get(host.id) ?? [];
  const may = (!!damage && canApply) || (!!effects.length && (game.user.isGM || !!dnd5e.settings.allowPlayerEffectsTray));
  const apply = html.querySelector(".steady-rolls-apply");
  apply.replaceChildren();
  // While the card's damage is still to roll, Apply is there, disabled (if there is anyone to apply to): its effects go with it.
  if ( pendsDamage(host) ) {
    apply.hidden = !canApply || !rows.length;
    apply.append(applyButton(card, []));
    return;
  }
  apply.hidden = !may || !(ready.length || waiting || done.length || failed.length);
  if ( apply.hidden ) return;
  if ( ready.length || waiting ) apply.append(applyButton(card, ready));
  else if ( done.length ) apply.append(appliedLine(card, done));
  if ( waiting ) apply.append(element("p", "steady-rolls-hint", { textContent: format("STEADY_ROLLS.Apply.Waiting", { count: waiting }) }));
  for ( const name of failed ) apply.append(element("p", "steady-rolls-failed", { textContent: format("STEADY_ROLLS.Apply.Failed", { name }) }));
}

/** Apply: to whom ("Apply to Goblin", "Apply to 3"), then what ("damage, Prone"); disabled while all still save. */
function applyButton(card, ready) {
  const label = (ready.length === 1) ? format("STEADY_ROLLS.Apply.One", { name: ready[0].name })
    : (ready.length ? format("STEADY_ROLLS.Apply.Many", { count: ready.length }) : localize("DND5E.Apply"));
  const what = [...new Set([
    ...(ready.some(r => r.options) ? [localize(`STEADY_ROLLS.Apply.${(card.damage.type === "healing") ? "Healing" : "Damage"}`)] : []),
    ...ready.flatMap(r => r.effects.map(e => e.name))
  ])];
  const button = element("button", "", { type: "button", disabled: !ready.length });
  button.innerHTML = '<i class="fa-light fa-reply-all fa-flip-horizontal" inert></i><span></span>';
  button.lastChild.textContent = label;
  if ( what.length ) button.append(element("span", "steady-rolls-what", { textContent: ` · ${what.join(", ")}` }));
  button.addEventListener("click", () => applyTo(card, ready, button));
  return button;
}

/** Once everything is applied: to how many, and Undo all. */
function appliedLine(card, done) {
  const line = element("div", "steady-rolls-applied");
  const undo = element("button", "steady-rolls-quiet", { type: "button", textContent: localize("STEADY_ROLLS.Apply.UndoAll") });
  undo.addEventListener("click", () => undoAll(card, done, undo));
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
  for ( const { key, name, actor, options, effects } of ready ) {
    try {
      if ( options ) await actor.applyDamage(damages, { ...options, isDelta: true, origin: damage, [MODULE_ID]: choicesOf(damage, key) });
      for ( const effect of effects ) await applierFor(host)._applyEffectToActor(effect, actor);
    } catch(err) {
      console.error(`${MODULE_ID} | Could not apply to ${name}`, err);
      failed.push(name);
    }
  }
  failures.set(host.id, failed);
  await flush().catch(err => console.error(`${MODULE_ID} | Could not record the damage`, err));
  fill(card);
}

/** Undo everything a card gave a target: its damage, then its effects. The card is redrawn or filled again. */
async function undoRow(card, key) {
  try { await undoFor(card, key); }
  catch(err) { console.error(`${MODULE_ID} | Could not undo`, err); }
  fill(card);
}

/** Undo all: everything the card gave each target, one target after the other; one that fails doesn't stop the others. */
async function undoAll(card, done, button) {
  button.disabled = true;
  for ( const { key } of done ) {
    try { await undoFor(card, key); }
    catch(err) { console.error(`${MODULE_ID} | Could not undo`, err); }
  }
  fill(card);
}

/**
 * Take back what a card gave a target: its effects, in one deletion, then its damage. The actor is
 * found again for each step: a token's actor is rebuilt when it changes, and the old one's
 * effects no longer exist.
 */
async function undoFor(card, key) {
  const actor = actorOf(key);
  const ids = card.effects.map(e => appliedEffect(actor, e, card.host)?.id).filter(Boolean);
  if ( ids.length ) await actor.deleteEmbeddedDocuments("ActiveEffect", ids);
  if ( card.damage && appliedOn(card.damage).some(e => keysOf(key).includes(e.target)) ) await undoDamage(card.damage, actorOf(key));
}

/**
 * An amount clicked: given, take the damage back (its effects stay; the avatar's undo takes all);
 * otherwise leave it out, or put it back: a multiplier of 0 set by hand goes, a miss is given.
 */
async function onAmount(card, key, button) {
  if ( button.matches(".applied") ) {
    button.disabled = true;
    try { await undoDamage(card.damage, actorOf(key)); }
    catch(err) { console.error(`${MODULE_ID} | Could not undo the damage`, err); }
    return;
  }
  const id = `${card.damage.id} ${key}`;
  if ( button.matches(".off") ) {
    const own = engineFor(card.damage).getTargetOptions(key);
    if ( own.multiplier === 0 ) delete own.multiplier;
    amountChoices.set(id, true);
  }
  else amountChoices.set(id, false);
  fill(card);
}

/** An effect's toggle clicked: remove the effect once applied, otherwise choose it or leave it out. */
async function onEffect(card, key, toggle) {
  const effect = card.effects.find(e => e.uuid === toggle.dataset.uuid);
  if ( !effect ) return;
  const applied = appliedEffect(actorOf(key), effect, card.host);
  if ( applied ) {
    toggle.disabled = true;
    try { await applied.delete(); }
    catch(err) { console.error(`${MODULE_ID} | Could not remove the effect`, err); }
  }
  else choices.set(choiceOf(card.host, key, effect), toggle.ariaPressed !== "true");
  fill(card);
}

/** The buttons of a row the list handles; others (a save's Roll) are dnd5e's. */
const ROW_BUTTONS = "[data-steady-rolls-drawer], .steady-rolls-effect, .steady-rolls-amount, .steady-rolls-undo, .steady-rolls-remove, .steady-rolls-ac-refresh, "
  + ".steady-rolls-drawer .multiplier-button, .steady-rolls-source";

/**
 * A click in the list: add targets from the caption; in a row, open or close its drawer, change
 * an amount's options, undo an amount applied, remove the target, or an effect's toggle.
 */
async function onClick(event, card) {
  // A click on a row, outside its controls and its drawer: as on its name, which opens the drawer.
  const row = event.target.closest(".steady-rolls-target");
  const bare = row && !event.target.closest("button, [data-steady-rolls-drawer], .steady-rolls-drawer, a");
  const button = bare ? row.querySelector(".steady-rolls-name[data-steady-rolls-drawer]") : event.target.closest("button, [data-steady-rolls-drawer]");
  const source = button?.dataset.steadyRollsTargets;
  if ( source ) {
    event.stopPropagation();
    button.disabled = true;
    return addTargets(card.owner, tokensFor(source))
      .catch(err => console.error(`${MODULE_ID} | Could not add the targets`, err))
      .finally(() => (button.disabled = false));
  }
  const key = button?.closest(".steady-rolls-target")?.dataset.key;
  if ( !key || !button.matches(ROW_BUTTONS) ) return;
  event.stopPropagation();
  const { damage, host } = card;
  if ( button.matches("[data-steady-rolls-drawer]") ) opened.set(host.id, (opened.get(host.id) === key) ? null : key);
  else if ( button.matches(".steady-rolls-effect") ) return onEffect(card, key, button);
  else if ( button.matches(".steady-rolls-amount") ) return onAmount(card, key, button);
  else if ( button.matches(".steady-rolls-undo") ) {
    button.disabled = true;
    return undoRow(card, key);
  }
  else if ( button.matches(".steady-rolls-ac-refresh") ) {
    button.disabled = true;
    return updateAC(card.owner, key).catch(err => console.error(`${MODULE_ID} | Could not update the armor class`, err));
  }
  else if ( button.matches(".steady-rolls-remove") ) {
    button.disabled = true;
    return removeTarget(card.owner, key).catch(err => console.error(`${MODULE_ID} | Could not remove the target`, err));
  }
  else if ( button.matches(".multiplier-button") ) {
    const own = engineFor(damage).getTargetOptions(key);
    if ( button.value === "" ) delete own.multiplier;
    else own.multiplier = Number(button.value);
  }
  else cycle(engineFor(damage).getTargetOptions(key), button.dataset.change, button.dataset.type, damage.system);
  fill(card);
}

/**
 * An attack's total in the outcome's colour when all its targets agree: every one hit, or every one
 * missed (`data-steady-rolls-outcome`); none while any is unknown (dice rolling, an outcome this user
 * can't see) or they differ. One roll against several targets is dnd5e's, not the rules'.
 */
function markAttack(html, list) {
  const roll = html.querySelector('.steady-rolls-roll[data-steady-rolls-d20="attack"]');
  const outcomes = [...list.querySelectorAll(".steady-rolls-target")].map(row => row.dataset.outcome);
  if ( !roll || !outcomes.length ) return;
  const all = kinds => outcomes.every(outcome => kinds.includes(outcome));
  const outcome = all(["hit", "crit"]) ? "hit" : all(["miss", "fumble"]) ? "miss" : null;
  if ( outcome ) roll.dataset.steadyRollsOutcome = outcome;
}

/**
 * dnd5e.renderChatMessage, after the rolls are decorated: a card's rows highlight their token on
 * the canvas when hovered, as dnd5e's speaker does; a save's breakdown and controls go to its
 * row's drawer; with damage this user can see, each row shows what its target takes, and with the
 * card's effects (loaded after), the effects it gets.
 */
export function showAmounts(host, html) {
  const list = html.querySelector(".steady-rolls-targets");
  if ( !list ) return;
  for ( const row of list.querySelectorAll(".steady-rolls-target") ) {
    const isToken = fromUuidSync(row.dataset.key, { strict: false })?.documentName === "Token";
    row.dataset[isToken ? "tokenUuid" : "actorUuid"] = row.dataset.key;
    row.addEventListener("pointerover", event => host._onTargetHoverIn?.(event));
    row.addEventListener("pointerout", event => host._onTargetHoverOut?.(event));
    moveSave(row);
  }
  markAttack(html, list);
  const owner = targetsOwner(host);
  const damage = damageOf(host);
  const card = {
    host, owner, html, damage: damage?.isContentVisible ? damage : null, effects: [],
    canEdit: !!owner?.canUserModify(game.user, "update")
  };
  // Captured: dnd5e's listener on each roll button stops the click, and would only expand the roll.
  list.addEventListener("click", event => onClick(event, card), { capture: true });
  // A row's name opens its drawer from the keyboard, as a button.
  list.addEventListener("keydown", event => {
    if ( !["Enter", " "].includes(event.key) || !event.target.matches?.(".steady-rolls-name[role=button]") ) return;
    event.preventDefault();
    event.target.click();
  });
  fill(card);
  if ( isUsage(host) && host.system.effects?.length ) host.system.getEffects().then(loaded => {
    card.effects = loaded;
    fill(card);
  });
}

/* -------------------------------------------- */
/*  Targets changed elsewhere                   */
/* -------------------------------------------- */

/** Actors changed since the last redraw, by uuid. */
const changedActors = new Set();

/** Redraw the cards drawn with a row for an actor that changed: each card once. */
const redrawTargets = foundry.utils.debounce(() => {
  const hosts = new Set();
  for ( const row of document.querySelectorAll(".message .steady-rolls-target[data-key]") ) {
    if ( !changedActors.has(actorOf(row.dataset.key)?.uuid) ) continue;
    const host = game.messages.get(row.closest(".message[data-message-id]")?.dataset.messageId);
    if ( host ) hosts.add(host);
  }
  changedActors.clear();
  for ( const host of hosts ) ui.chat?.updateMessage(host);
}, 100);

/**
 * updateActor, and create/update/delete of an ActiveEffect or Item: an actor changed, or an effect
 * or item somewhere in it. Its rows are drawn again, as all they show follows it: what it takes
 * (its hit points, its defences), the effects it has (given or removed here, from another card, by
 * hand, by their duration), whether its AC changed since its attack (Shield, cover, armor).
 */
export function onTargetActor(changed) {
  let actor = changed;
  while ( actor && (actor.documentName !== "Actor") ) actor = actor.parent;
  if ( !actor ) return;
  changedActors.add(actor.uuid);
  redrawTargets();
}
