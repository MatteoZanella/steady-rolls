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
 * saves; the user's own token for an activity that affects only them), plus what is added from
 * its Add button (newcomers: the user's targeted tokens, else selected, else character; for its
 * author and the GM only), what joins with its save, or removed from a row. Nothing else
 * changes them. They are written on the message that owns them (targetsOwner).
 * The amounts are dnd5e's: a `damage-application` element, never shown, does the tray's own
 * calculation (the save's half or none, defences, each target's options) and Actor5e#applyDamage
 * applies it, so the hooks and the record of applied.mjs work as from the tray. By default a missed
 * target takes nothing, and a target still to save, or whose save still rolls, is left out until
 * its save is known: Apply goes to those that are ready and says how many.
 * A row's drawer, opened from the row (its name, its save, the chevron on its image, a stack of
 * effects), holds the save's breakdown and controls, the target's defences, each a toggle of its
 * own (counted, or bypassed: dnd5e's ignore), the outcome's multiplier (Auto: dnd5e's, the save's
 * half, a miss's 0; or ×0 to ×2 by hand) and the card's effects, each a pill. An amount applied
 * stays as applied, with its undo; if the target would now take another, it is marked. Shift held,
 * a row's image is its undo, or its trash once nothing is left to take back.
 * What a target gets, its amount and each effect, is in one of four states, the same words and
 * looks everywhere (styles: "the four states"): waiting (its outcome not known yet), to apply,
 * applied (gold), nothing to apply (0, or an effect left out: grey), set as one attribute
 * (common.mjs setState) on each amount, effect, stack, row and pill. A target with nothing to apply
 * and nothing applied is "nothing" as a whole: never gold.
 * Effects: a toggle each, on by the outcome (off on a miss; on a save card, on a failure, and on a
 * success only for an effect dnd5e applies on a save); a click changes it, or removes the effect
 * once applied; past two, a stack that opens the drawer. dnd5e's `effect-application`, never shown,
 * applies them, as from its tray.
 * Its parts: this file draws and fills the list and handles its clicks; amounts.mjs what a target
 * takes; effects.mjs what it gets; apply.mjs Apply and undo; morph.mjs folding; who sees and does
 * what is access.mjs's, and what redraws it redraw.mjs's. A part changes a card, then card.fill().
 */
import {
  appliesDamage, appliesDamageTo, attackSight, editsTargets, givesEffects, isRow, rollsFor, seesEffects, tierOf, visibleDamage
} from "./access.mjs";
import {
  INLINE, amountCell, damageSection, defenceChips, engineFor, matters, onAmount, onDefence, onMultiplier, section, takes
} from "./amounts.mjs";
import { appliedLine, applyButton, gaveTo, undoAll, undoButton } from "./apply.mjs";
import { changedAC, updateAC } from "./armor.mjs";
import {
  DAMAGE_TYPES, MODULE_ID, PENDING, ROLLING, actorOf, attempt, element, fewNames, format, hasDamage, inTurn, isOpen,
  isSaveCard, isUsage, localize, memoOf, named, quiet, rolledOn, rollerOf, setOpen, setState, summariesOn, targetKey, usageOf
} from "./common.mjs";
import { isRolling } from "./dice.mjs";
import { appliedEffect, chosenFor, effectStack, effectToggle, onEffect } from "./effects.mjs";
import { morph } from "./morph.mjs";
import { declare, redraw } from "./redraw.mjs";
import { attackOf, isOwnCard, rollsOf } from "./strikes.mjs";

/**
 * A card's damage or healing roll: a damage card's own, else the first rolled into it, seen by this
 * user or not (whispered to others). Its records are kept by it (applied.mjs); what a user sees of
 * its amounts is access.mjs visibleDamage of it: one roll for both, so a row and a pill never read two.
 */
function damageRollOf(host) {
  const rolls = DAMAGE_TYPES.has(host.type) ? [host] : rollsOf(host);
  return rolls.find(m => DAMAGE_TYPES.has(m.type)) ?? null;
}

/**
 * The message that owns a card's targets: its attack on attack and strike cards, as dnd5e
 * evaluates hit and miss from it; otherwise its usage card. A damage card of its own: its attack,
 * else its usage card.
 */
export function targetsOwner(host) {
  const attack = attackOf(host);
  if ( attack?.type === "attack" ) return attack;
  return usageOf(host);
}

/** Whether an activity rolls damage or healing. */
function rollsDamage(activity) {
  return hasDamage(activity) || !!activity?.healing;
}

/** Whether a card deals damage or healing (a damage card, or rolled or to roll), or has effects: its targets have something to take. */
function affects(host) {
  if ( damageRollOf(host) ) return true;
  const usage = usageOf(host);
  return rollsDamage(host.getAssociatedActivity?.()) || !!usage?.system?.effects?.length;
}

/** Whether a card's damage or healing is still to roll: its activity has some, and none was rolled into it, seen or not. */
function pendsDamage(host) {
  return rollsDamage(host.getAssociatedActivity?.()) && !damageRollOf(host);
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
 * miss and armor class follow dnd5e's visibility (attackRollVisibility), but for a target this user
 * may observe: its sheet shows its AC, and the attack its total, so both are known anyway. A user
 * who may not know the outcome ("unknown") is not shown what the target takes. A target whose AC changed since (armor.mjs) has `acNow`,
 * for who may change the attack.
 */
export function targetRows(host) {
  const attack = attackOf(host);
  const row = (key, data) => ({ key, ...data, target: true });
  const acText = ac => ((ac === null) ? "∞" : ac);
  if ( attack?.type === "attack" ) {
    const canEdit = editsTargets(attack);
    const rolling = isRolling(attack);
    // dnd5e's own context of the attack's targets (protected: none if it goes, the list empty, not broken).
    return (attack.system._prepareTargetsContext?.() ?? []).map(t => {
      const { ac: showAC, result: showResult } = attackSight(t, actorOf(targetKey(t)));
      const changed = (showAC && canEdit) ? changedAC(t) : null;
      // While the attack's dice roll, its outcome would tell the result: unknown, its AC alone.
      const outcome = (showResult && !rolling) ? attackOutcome(t.isMiss, attack.rolls[0]) : "unknown";
      const ac = showAC ? acText(t.hasAC ? t.ac : null) : null;
      return row(targetKey(t), {
        name: t.name, img: t.img, outcome, ac, shield: shieldOf(outcome, ac), hidden: !showResult,
        acNow: changed ? { label: format("STEADY_ROLLS.Target.ACChanged", { now: acText(changed.now) }) } : undefined
      });
    });
  }
  if ( !affects(host) ) return null;
  return (targetsOwner(host)?.system.targets ?? []).map(t => row(targetKey(t), { name: t.name, img: t.img }));
}

/** A pill's mark by outcome: its icon, tone and name. */
const GLANCES = {
  crit: ["fa-check-double", "good", "STEADY_ROLLS.Target.Critical"],
  hit: ["fa-check", "good", "STEADY_ROLLS.Target.Hit"],
  miss: ["fa-xmark", "bad", "STEADY_ROLLS.Target.Miss"],
  fumble: ["fa-xmark", "bad", "STEADY_ROLLS.Target.Fumble"],
  success: ["fa-check", "good", "STEADY_ROLLS.Target.Success"],
  resisted: ["fa-dragon", "good", "DND5E.LegendaryResistance.Resisted"],
  failure: ["fa-xmark", "bad", "STEADY_ROLLS.Target.Failure"],
  pending: ["fa-hourglass-half", null, "STEADY_ROLLS.Save.Pending"],
  rolling: ["fa-dice-d20 steady-rolls-spinner", null, "STEADY_ROLLS.Save.Rolling"]
};

/**
 * What a pill tells of its target, after its name: the outcome dnd5e lets this user know (hit or
 * miss, a save's success or failure), else a save's total, "?" for a save this user can't see, or
 * that it is still to come. Against an attack whose target's AC dnd5e shows this user
 * (attackRollVisibility "all"), the AC, as its row's shield shows it: the number on a shield, green
 * or red by the outcome. Null if nothing.
 */
function glanceOf(row) {
  const [icon, tone, key] = GLANCES[row.rolling ? "rolling" : (row.pending ? "pending" : (row.resisted ? "resisted" : (row.result ?? row.outcome)))] ?? [];
  // In a pill, a number says what it is: an AC wears the shield, a save's total the d20, as a damage taken wears its type (amountCell).
  if ( row.ac !== undefined && row.ac !== null ) return { text: String(row.ac), kind: "fa-shield", tone, label: row.shield?.label };
  if ( icon ) return { icon, tone, label: localize(key) };
  const die = "fa-dice-d20";
  if ( row.private ) return { text: "?", kind: die, label: localize("STEADY_ROLLS.Save.Private") };
  return Number.isFinite(row.total) ? { text: String(row.total), kind: die, label: format("STEADY_ROLLS.Target.SaveTotal", { total: row.total }) } : null;
}

/**
 * Whether a target that made its save gets anything from the card, as far as everyone knows (the
 * activity, not the target's defences): damage not negated by a success, or an effect dnd5e
 * applies on a save. Unknown (no activity): true, never claiming "nothing".
 */
function givesOnSuccess(host) {
  const activity = usageOf(host)?.getAssociatedActivity?.() ?? host.getAssociatedActivity?.();
  if ( !activity ) return true;
  const damage = hasDamage(activity) && (activity.damage?.onSave !== "none");
  return damage || !!activity.healing || !!activity.effects?.some(e => e.onSave);
}

/**
 * A pill's state at rest, before anything is given (markGiven: gold once given), from what everyone
 * knows of its target: nothing to apply, after a miss or a save that negates everything (grey);
 * waiting for its save; else none (as is: what it takes is not this user's to know).
 */
function restOf(host, row) {
  if ( row.pending || row.rolling ) return "waiting";
  if ( (row.outcome === "miss") || (row.outcome === "fumble") ) return "nothing";
  if ( (row.result === "success" || row.resisted) && !givesOnSuccess(host) ) return "nothing";
  return null;
}

/**
 * A card's list as its template draws it: a full row per target this user may see into, or act on
 * (an AC to update on its attack too), unless dnd5e hides from it whether the attack hit (its
 * amount and effects follow from that); a pill for each other target; how many; and whether this
 * user may change its targets. Every target with what a pill tells of it, rows too: folded, the
 * list is pills. Null without one.
 */
export function targetList(host, rows = targetRows(host)) {
  if ( !rows ) return null;
  // Its tier (access.mjs): a row for who observes it, a pill for anyone else.
  const all = rows.map(row => ({ ...row, access: tierOf(actorOf(row.key)) }));
  const full = row => isRow(row.access, row);
  return {
    rows: all.filter(full).map(row => ({ ...row, glance: glanceOf(row) })),
    pills: all.filter(row => !full(row)).map(row => ({ ...row, glance: glanceOf(row), rest: restOf(host, row) })),
    count: all.length,
    canEdit: editsTargets(targetsOwner(host))
  };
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

/** The targets removed by hand from a card's owner, by key: kept out of its save list and of joining (saves.mjs). */
export function removedFrom(owner) {
  return new Set(owner?.getFlag(MODULE_ID, "removed") ?? []);
}

/**
 * Add tokens to the targets a card's owner has, skipping those it has. By hand, a token removed
 * before comes back; joining (`joining`, saves.mjs) skips it.
 */
export async function addTargets(owner, tokens, { joining = false } = {}) {
  const { TargetsField } = dnd5e.dataModels.chatMessage.fields;
  const known = new Set(owner.system.targets.map(t => t.token));
  const removed = removedFrom(owner);
  const added = TargetsField.getDescriptors(tokens).filter(t => !known.has(t.token) && !(joining && removed.has(t.token)));
  if ( !added.length ) return;
  added.forEach(t => removed.delete(t.token));
  await owner.update({ "system.targets": [...owner.system.targets, ...added], [`flags.${MODULE_ID}.removed`]: [...removed] });
}

/**
 * Forget a target (the avatar's trash): its saves on the card deleted, where this user may (so it
 * can save again), and it is removed from the card's targets.
 */
async function forget(card, key) {
  memoOf(card.host).failures = [];
  const saves = card.host.getAssociatedRolls?.("save") ?? [];
  for ( const save of saves ) {
    if ( (rollerOf(save) === key) && save.canUserModify(game.user, "delete") ) await save.delete();
  }
  return removeTarget(card.owner, key);
}

/**
 * Remove a target, by its row's key, from those a card's owner has; remembered, so a save it made
 * doesn't list it again. In turn with other changes of its targets (saves joining, saves.mjs).
 */
function removeTarget(owner, key) {
  return inTurn(owner.id, () => owner.update({
    "system.targets": owner.system.targets.filter(t => targetKey(t) !== key),
    [`flags.${MODULE_ID}.removed`]: [...removedFrom(owner).add(key)]
  }));
}

/**
 * What this user's tokens do on a card: the tokens it targets, else those it selects, else its
 * character's token (the first of these with anything to do), split by what happens to them.
 * - `rolls`, on a save card: those it rolls for (rollsFor) still to save, listed or not (a token
 *   not listed joins the list with its save): the Save button's.
 * - `tokens`: those added without a roll, not listed yet (the card's own token may be: a heal on
 *   oneself): the Add button's, only for who may change the card's targets (its author, the GM),
 *   so it never waits for anyone else. Others act on their own tokens by rolling their saves.
 * One button under the list: with some to roll for and some only to add, all of them are added,
 * none rolled (`rolls` empty): Add, not Roll for.
 * Listed: a save card's targets and savers (but those removed by hand); another card's rows and
 * pills as drawn. With neither, why: the first tier with tokens already listed, else nothing
 * targeted or selected.
 * @param {ChatMessage5e} host       The card.
 * @param {HTMLElement|null} [list]  Its list as drawn (another card than a save card).
 * @returns {{ rolls: Token5e[], tokens: Token5e[], reason?: string, names?: string[] }}  The reason, a STEADY_ROLLS.Targets key.
 */
export function pick(host, list = null) {
  const save = isSaveCard(host);
  const none = reason => ({ rolls: [], tokens: [], reason });
  if ( !save && !list ) return none("AddNone");
  const rolled = save ? rolledOn(host) : new Set();
  const targets = save ? host.system.targets.map(targetKey) : [];
  const removed = save ? removedFrom(host) : new Set();
  const listed = save ? new Set([...targets, ...[...rolled].filter(key => !removed.has(key))])
    : new Set(Array.from(list.querySelectorAll("[data-key]"), row => row.dataset.key));
  const waiting = new Set(targets.filter(key => !rolled.has(key)));
  const has = (keys, token) => keys.has(token.document.uuid) || keys.has(token.actor.uuid);
  const adds = canAdd(host);
  const tiers = [Array.from(game.user.targets), canvas.tokens?.controlled ?? [], game.user.character?.getActiveTokens().slice(0, 1) ?? []];
  let why = null;
  for ( const tier of tiers ) {
    const actors = tier.filter(token => token?.actor);
    const rolls = save ? actors.filter(token => rollsFor(token) && (has(waiting, token) || !has(listed, token))) : [];
    const tokens = adds ? actors.filter(token => !has(listed, token) && !rolls.includes(token)) : [];
    // Some to roll for and some only to add (a player's character, for the GM): one button, Add,
    // for all of them; none rolled. Rolling for some would leave the others for later anyway.
    if ( rolls.length && tokens.length ) return { rolls: [], tokens: [...rolls.filter(token => !has(listed, token)), ...tokens] };
    if ( rolls.length || tokens.length ) return { rolls, tokens };
    const known = actors.filter(token => has(listed, token));
    if ( !why && known.length ) why = { reason: "AddListed", names: known.map(token => token.name) };
  }
  return { ...none("AddNone"), ...why };
}

/** Whether this user may add to a card's targets: who may change them (access.mjs editsTargets). */
function canAdd(host) {
  return editsTargets(targetsOwner(host));
}

/**
 * The Add button, for who may change the card's targets: always there (folded too), it names whom
 * it adds, or, disabled, why it adds no one (nothing targeted or selected, those already listed),
 * so a selection that adds nothing doesn't pass for a button that does nothing. Not while the
 * Save button rolls for the selection, adding no one else: that says it all (saves.mjs).
 */
function showNewcomers(button, list, host) {
  const { rolls, tokens, reason, names = [] } = pick(host, list);
  const all = tokens.map(token => token.name);
  const why = names => format(`STEADY_ROLLS.Targets.${reason}`, { names });
  button.querySelector(".steady-rolls-for").textContent = all.length ? fewNames(all) : why(fewNames(names));
  button.disabled = !all.length;
  button.ariaLabel = `${localize("STEADY_ROLLS.Targets.Add")}: ${all.length ? all.join(", ") : why(names.join(", "))}`;
  // One button under the list: Roll for (saves.mjs) while the selection is only to roll for; else Add.
  button.closest(".steady-rolls-adds").hidden = !canAdd(host) || (!all.length && !!rolls.length);
}

/** controlToken and targetToken: the Add buttons follow what this user targets and selects. */
export function refreshNewcomers() {
  for ( const button of document.querySelectorAll(".message .steady-rolls-adds button") ) {
    const message = button.closest(".message[data-message-id]");
    const host = game.messages.get(message?.dataset.messageId);
    if ( host ) showNewcomers(button, message.querySelector(".steady-rolls-targets"), host);
  }
}

/** The Add button (on a save card too: its Save button rolls, saves.mjs): whom it names (pick) join the card's targets. */
async function addNewcomers(card, button) {
  const { tokens } = pick(card.host, card.html.querySelector(".steady-rolls-targets"));
  if ( !tokens.length ) return;
  button.disabled = true;
  await attempt("add the targets", () => inTurn(card.owner.id, () => addTargets(card.owner, tokens)));
  if ( button.isConnected ) showNewcomers(button, card.html.querySelector(".steady-rolls-targets"), card.host);
}

/**
 * updateChatMessage: a message's targets changed. Damage cards of their own whose list shows them
 * are drawn again; Foundry draws the message itself, and dnd5e a usage card with its attack.
 */
export function onTargetsChanged(message, changes) {
  if ( !foundry.utils.hasProperty(changes, "system.targets") ) return;
  const usage = usageOf(message);
  if ( !isUsage(usage) ) return;
  for ( const roll of usage.getAssociatedRolls() ) {
    if ( isOwnCard(roll) && (targetsOwner(roll)?.id === message.id) ) redraw(roll, "its targets changed");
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
/*  Rows                                        */
/* -------------------------------------------- */

/** A save card's targets still to know: an hourglass before the save, a rolling die while it rolls. */
function waitingOn(card) {
  if ( !isSaveCard(card) ) return () => null;
  const rolled = rolledOn(card);
  const rolling = new Set(card.getAssociatedRolls("save").filter(isRolling).map(rollerOf));
  return key => (!rolled.has(key) ? PENDING : (rolling.has(key) ? ROLLING : null));
}

/*
 * A card's list remembers, in the card's memory (common.mjs memoOf), across redraws:
 * - `opened`: the key of the row whose drawer is open;
 * - `folded`: folded (true) or opened (false) by hand, until this user applies again; otherwise folded once
 *   everything this user may give is given;
 * - `failures`: the names of the targets its last Apply couldn't apply to;
 * - `choices`: effects chosen or left out by hand (choicesOn); `applier`: its effects' applier;
 * - `effects`: the card's effects, loaded once ({ source, loaded }: read again when they change).
 * A damage message's own: `engine`, its calculator, and `restored`, the choices last read back.
 */

/** A row's drawer, under it and as wide: made once, kept across fills. */
function drawerOf(row) {
  let drawer = row.querySelector(":scope > .steady-rolls-drawer");
  if ( drawer ) return drawer;
  drawer = row.appendChild(element("div", "steady-rolls-drawer"));
  setOpen(drawer, false);
  return drawer;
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
/*  Filling                                     */
/* -------------------------------------------- */

/**
 * Fill a row: its defences, what its target takes, its effects, its actions and its drawer. Its
 * actions only for who may act on the target (row.dataset.access, targetList): an observer sees
 * what it takes and what it was given, and its save's dice.
 * @returns {{ acts: boolean, pending: boolean, owed: boolean, got: boolean, waiting: boolean, ready: object|null, done: object|null }}
 *   Whether this user acts on it; whether its save is still to roll; whether it is still owed its
 *   amount, and got something from the card (by anyone: its record, its effects); whether Apply
 *   waits for its save; what Apply gives it, if anything: the damage's options (or null) and the
 *   effects not yet applied; what was applied to it, for Undo all.
 */
function fillRow(card, row, state) {
  const { key, outcome, name } = row.dataset;
  const actor = actorOf(key);
  const wait = state.waits(key);
  const missed = (outcome === "miss") || (outcome === "fumble");
  const target = { key, actor, missed, wait, known: !wait && (outcome !== "unknown"), canApply: appliesDamageTo(actor) };
  const [defences, cell, marks, who] = [".steady-rolls-defences", ".steady-rolls-takes", ".steady-rolls-marks",
    ".steady-rolls-who"].map(selector => row.querySelector(selector));
  for ( const node of [defences, cell, marks] ) node.replaceChildren();
  who.querySelectorAll(":scope > button").forEach(button => button.remove());
  const drawer = drawerOf(row);
  drawer.querySelectorAll(":scope > :not(.save)").forEach(node => node.remove());
  const taken = fillDamage(card, target, { defences, cell, drawer }, state);
  const states = fillEffects(card, target, { marks, drawer });
  // What Apply gives it: the damage (for who may apply it, if it changes anything, its dice landed), the effects to give.
  const options = (target.canApply && !state.rolling && taken?.calc && !taken.applied && matters(taken.calc)) ? taken.options : null;
  const given = states.filter(s => s.on && !s.applied && !s.readonly).map(s => s.effect);
  const ready = (target.known && (options || given.length)) ? { key, name, actor, options, effects: given } : null;
  // What this user gave and may take back: Undo all, the avatar's undo.
  const applied = target.canApply ? taken?.applied : null;
  const effectsApplied = states.filter(s => !s.readonly).map(s => s.applied).filter(Boolean);
  const done = (applied || effectsApplied.length) ? { key, actor, applied, effects: effectsApplied } : null;
  fillActions(row, who, drawer, { done, canEdit: state.canEdit, open: state.open === key, saves: isSaveCard(card.host) });
  // Whatever this user may do: what the card owes the target, given or not (by anyone).
  const owed = !!taken && matters(taken.calc) && !taken.applied;
  const got = gaveTo(card, actor);
  // Its state as a whole (the four states): a no-op (nothing to apply, nothing applied) is never gold.
  const something = !!taken?.calc || !!states.length;
  setState(row, got ? "applied" : (!target.known ? "waiting"
    : ((owed || states.some(s => s.on)) ? "apply" : (something ? "nothing" : null))));
  // What it shows of its actor (redraw.mjs): a change to it redraws the card only for these.
  const shows = cardShows(card);
  if ( taken?.calc ) shows.add("amount");
  if ( isOpen(drawer) && drawer.querySelector(".steady-rolls-hp") ) shows.add("hp");
  if ( outcome ) shows.add("ac");
  declare(row, actor, shows);
  const acts = row.dataset.access === "act";
  return { acts, pending: wait === PENDING, owed, got, waiting: acts && (wait === PENDING), ready, done };
}

/**
 * A row's damage: what its target takes (takes), once its outcome is known (a save still to know:
 * its outcome shows it, the cell stays empty; a miss takes 0 under Auto, unless a multiplier is set
 * by hand); its defences after its name, its amount, and for who may apply, the drawer's Damage section.
 */
function fillDamage(card, target, { defences, cell, drawer }, state) {
  const { damage } = card;
  const taken = (damage && target.known) ? takes(damage, target.key, { missed: target.missed }) : null;
  if ( !taken?.calc ) return taken;
  if ( state.rolling ) {
    cell.innerHTML = ROLLING;
    return taken;
  }
  const engine = engineFor(damage);
  if ( !taken.applied ) defences.append(...defenceChips(engine, taken));
  cell.append(...amountCell(engine, taken, { canApply: target.canApply }));
  const part = target.canApply ? damageSection(engine, target.key, taken) : null;
  if ( part ) drawer.append(part);
  return taken;
}

/**
 * A row's effects, as states ({ effect, on, applied, readonly }): who may give them chooses them;
 * who may only look sees those the card gave (access.mjs seesEffects). A toggle each, or past two, a
 * stack, each then chosen in the drawer. None while a save is still to roll (its row is its Roll button).
 */
function fillEffects(card, { key, actor, known, missed, wait }, { marks, drawer }) {
  const { host } = card;
  const sees = seesEffects(actor);
  const states = sees ? card.effects.flatMap(effect => {
    const applied = appliedEffect(actor, effect, host);
    if ( sees === "choose" ) return [{ effect, on: chosenFor(host, key, effect, { known, missed }), applied }];
    return applied ? [{ effect, on: true, applied, readonly: true }] : [];
  }) : [];
  if ( wait ) return states;
  if ( states.length > INLINE ) {
    marks.append(effectStack(states));
    const pills = element("div", "steady-rolls-sources");
    pills.append(...states.map(s => effectToggle(s, true)));
    drawer.append(section("DND5E.EFFECT.Tab", "effects", pills));
  }
  else marks.append(...states.map(s => effectToggle(s)));
  return states;
}

/**
 * A row's actions: on its avatar, undo everything this card gave the target, once it gave something
 * (a target can't be removed then), else remove it from the list (a target, or a saver joining);
 * its drawer open or not, its name opening it for the keyboard (a click anywhere on the row does too: onClick).
 */
function fillActions(row, who, drawer, { done, canEdit, open, saves = false }) {
  const { name } = row.dataset;
  const opens = !!drawer.textContent;
  // On the avatar (CSS): hovered, the chevron that opens the row; Shift held (dnd5e's
  // data-modifier-shift), undo while the card gave it something, else the trash that forgets it.
  if ( opens ) {
    const chevron = quiet("fa-chevron-down", localize("STEADY_ROLLS.Targets.Details"), "steady-rolls-open");
    chevron.dataset.steadyRollsDrawer = "";
    chevron.tabIndex = -1; // The name is the keyboard's opener.
    who.append(chevron);
  }
  if ( done ) who.append(undoButton(name, done.applied, done.effects));
  else if ( canEdit ) who.append(quiet("fa-trash", format(`STEADY_ROLLS.Targets.${saves ? "RemoveSave" : "Remove"}`, { name }), "steady-rolls-remove"));
  setOpen(drawer, open && opens);
  const caption = row.querySelector(".steady-rolls-name");
  caption?.toggleAttribute("data-steady-rolls-drawer", opens);
  if ( opens ) Object.assign(caption ?? {}, { role: "button", tabIndex: 0 });
  else ["role", "tabindex", "aria-expanded"].forEach(attribute => caption?.removeAttribute(attribute));
  for ( const opener of row.querySelectorAll("[data-steady-rolls-drawer]") ) opener.ariaExpanded = String(isOpen(drawer));
}

/** What every row and pill of a card shows of its actor (redraw.mjs): its tier, the card's record, the effects it gave. */
function cardShows(card) {
  const shows = new Set(["access"]);
  if ( card.record ) shows.add(`record:${card.record.id}`);
  if ( card.effects.length ) shows.add(`given:${card.host.id}`);
  return shows;
}

/**
 * Fill a card's rows with what each target takes and gets, and its Apply. Run again after each
 * change of a target's options or effects.
 * @param {{ host: ChatMessage5e, owner: ChatMessage5e|null, damage: ChatMessage5e|null, record: ChatMessage5e|null,
 *   effects: ActiveEffect5e[], html: HTMLElement, canEdit: boolean }} card  `record`: its damage roll
 *   (damageRollOf), what records are kept by; `damage`: the same, if this user sees its amounts.
 */
function fill(card) {
  const { damage, effects, html, host } = card;
  const memo = memoOf(host);
  const canApply = appliesDamage();
  const state = {
    canEdit: card.canEdit, waits: waitingOn(card.owner), rolling: !!damage && isRolling(damage), open: memo.opened
  };
  const list = html.querySelector(".steady-rolls-targets");
  // The amounts' column as wide as the rolled damage's digits (2 at least, and before it is rolled):
  // what is still to come (a Roll, an hourglass) keeps its place when the amounts land (CSS).
  const total = (card.record?.rolls ?? []).reduce((sum, roll) => sum + (roll.total ?? 0), 0);
  list.style.setProperty("--sr-amount-digits", String(Math.max(2, String(Math.abs(total)).length)));
  const rows = Array.from(list.querySelectorAll(".steady-rolls-target"), row => fillRow(card, row, state));
  markGiven(card, list);
  const ready = rows.map(r => r.ready).filter(Boolean);
  const done = rows.map(r => r.done).filter(Boolean);
  const waiting = rows.filter(r => r.waiting).length;
  const failed = memo.failures ?? [];
  const pends = pendsDamage(host);
  // Everything this user may give was given (whoever gave it), nothing left for it to give or wait
  // for: the list folds to pills (who, what each took), with Undo all, until opened again from its
  // caption. What only others may give (another's monster, for a player) doesn't keep it open.
  const settled = !pends && rows.some(r => r.got) && !rows.some(r => r.pending) && !ready.length && !failed.length;
  // A list with rows folds and opens from its caption, a chevron at its end, as a roll's breakdown
  // from its row; the caption's name is the keyboard's button. Pills alone would open to the same pills.
  const foldable = !!list.querySelector(".steady-rolls-target");
  const folded = foldable && (memo.folded ?? settled);
  // Folding closes its drawer: a pill shows none, and the list opens again closed.
  if ( folded && memo.opened ) {
    memo.opened = null;
    return fill(card);
  }
  list.toggleAttribute("data-steady-rolls-folded", folded);
  foldCaption(list, foldable, folded);
  // Folded, a summary: nothing in it to act on, or to tab to; a click lands on its target, which opens the list.
  for ( const part of list.querySelectorAll("[data-key] > :is(.steady-rolls-who, .steady-rolls-name, .steady-rolls-end)") ) part.inert = folded;
  const may = (!!damage && canApply) || (!!effects.length && givesEffects());
  const apply = html.querySelector(".steady-rolls-apply");
  apply.replaceChildren();
  // While the card's damage is still to roll, Apply is there, disabled (if there is anyone to apply to): its effects go with it.
  if ( pends ) {
    apply.hidden = !may || !rows.some(r => r.acts);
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

/**
 * A pill (a target this user can't see into) gold once the card gave it something, as an amount
 * given is: that it was given is no secret (its token shows it), how much is (its defences would
 * show), so the pill says only "given". Read from the target: its damage record, the card's effects.
 */
function markGiven(card, list) {
  for ( const pill of list.querySelectorAll(".steady-rolls-pill") ) {
    const actor = actorOf(pill.dataset.key);
    const given = gaveTo(card, actor);
    // Gold alone says it (no check: by an outcome's cross it read as a success); screen readers are told.
    setState(pill, given ? "applied" : (pill.dataset.steadyRollsRest || null));
    // What it shows of its actor (redraw.mjs): its tier, and whether the card gave it something.
    declare(pill, actor, cardShows(card));
    pill.ariaDescription = given ? localize("STEADY_ROLLS.Target.Given") : null;
    const trash = pill.querySelector(".steady-rolls-remove");
    if ( trash ) trash.ariaLabel = trash.dataset.tooltip = format(`STEADY_ROLLS.Targets.${isSaveCard(card.host) ? "RemoveSave" : "Remove"}`, { name: pill.dataset.name });
  }
}

/** A list's caption as its fold toggle: its name a button (for the keyboard), a chevron at its end, turned while open. */
function foldCaption(list, foldable, folded) {
  const caption = list.querySelector(":scope > .steady-rolls-caption");
  const name = caption?.querySelector(":scope > span");
  if ( !name ) return;
  const chevron = caption.querySelector(":scope > .steady-rolls-chevron");
  caption.toggleAttribute("data-steady-rolls-fold", foldable);
  if ( !foldable ) {
    chevron?.remove();
    ["role", "tabindex", "aria-expanded"].forEach(attribute => name.removeAttribute(attribute));
    return;
  }
  if ( !chevron ) caption.append(element("i", "fa-solid fa-chevron-down steady-rolls-chevron", { inert: true }));
  Object.assign(name, { role: "button", tabIndex: 0, ariaExpanded: String(!folded) });
}

/** A row's drawer opened or closed (its name, its save's total, a click on the row). */
function onDrawer(card, key) {
  const memo = memoOf(card.host);
  memo.opened = (memo.opened === key) ? null : key;
  fill(card);
}

/** A row's action that changes a document: disabled until the change redraws the card; enabled again if it failed (no redraw comes). */
function once(what, task) {
  return async (card, key, button) => {
    button.disabled = true;
    const done = await attempt(what, async () => {
      await task(card, key);
      return true;
    });
    if ( !done ) button.disabled = false;
  };
}

/**
 * The controls of a row the list handles, each with its handler (card, key, button); others (a
 * save's Roll) are dnd5e's. The first that matches the control clicked handles it.
 */
const ROW_ACTIONS = [
  ["[data-steady-rolls-drawer]", onDrawer],
  [".steady-rolls-effect", onEffect],
  [".steady-rolls-amount", onAmount],
  [".steady-rolls-drawer .multiplier-button", onMultiplier],
  [".steady-rolls-drawer button.steady-rolls-source", onDefence],
  [".steady-rolls-undo", (card, key, button) => undoAll(card, [key], button)],
  [".steady-rolls-ac-refresh", once("update the armor class", (card, key) => updateAC(card.owner, key))],
  [".steady-rolls-remove", once("remove the target", (card, key) => forget(card, key))]
];

/**
 * A click in the list: fold or open it from its caption; in a row (or a pill),
 * open or close its drawer, change an amount's options, undo an amount applied, remove the
 * target, or an effect's toggle. A folded list opens again on a click on any of its rows.
 */
async function onClick(event, card) {
  const memo = memoOf(card.host);
  const list = event.currentTarget;
  // A save's total offering Legendary Resistance is that control's (modes.mjs showResist), not the drawer's.
  if ( event.target.closest(".steady-rolls-resistible") ) return;
  const control = event.target.closest("button, a");
  if ( !control && event.target.closest(".steady-rolls-caption[data-steady-rolls-fold]") ) {
    event.stopPropagation();
    memo.folded = !list.hasAttribute("data-steady-rolls-folded");
    return morph(list, () => fill(card));
  }
  // Folded: a click on a target opens the list, and a row's drawer with it.
  const pill = list.hasAttribute("data-steady-rolls-folded") && !control && event.target.closest("[data-key]");
  if ( pill ) {
    event.stopPropagation();
    memo.folded = false;
    if ( pill.matches(".steady-rolls-target") ) memo.opened = pill.dataset.key;
    return morph(list, () => fill(card));
  }
  // A click on a row, outside its controls and its drawer: on a save still to roll, its Roll (dnd5e's
  // action, as the row is drawn over by it); otherwise as on its name, which opens the drawer.
  const row = event.target.closest(".steady-rolls-target");
  const bare = row && !event.target.closest("button, [data-steady-rolls-drawer], .steady-rolls-drawer, a");
  const roll = bare && row.querySelector(".steady-rolls-save:not([aria-busy])");
  if ( roll ) {
    event.stopPropagation();
    return roll.click();
  }
  const button = bare ? row.querySelector(".steady-rolls-name[data-steady-rolls-drawer]") : event.target.closest("button, [data-steady-rolls-drawer]");
  const key = button?.closest("[data-key]")?.dataset.key;
  const [, action] = (key && ROW_ACTIONS.find(([selector]) => button.matches(selector))) || [];
  if ( !action ) return;
  event.stopPropagation();
  return action(card, key, button);
}

/**
 * An attack's total in the outcome's colour when all its targets agree: every one hit, or every one
 * missed (`data-steady-rolls-outcome`); none while any is unknown (dice rolling, an outcome this user
 * can't see) or they differ. One roll against several targets is dnd5e's, not the rules'.
 */
function markAttack(html, list) {
  const roll = html.querySelector('.steady-rolls-roll[data-steady-rolls-d20="attack"]');
  const outcomes = [...list.querySelectorAll("[data-key]")].map(row => row.dataset.outcome);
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
  for ( const row of list.querySelectorAll("[data-key]") ) {
    const isToken = fromUuidSync(row.dataset.key, { strict: false })?.documentName === "Token";
    row.dataset[isToken ? "tokenUuid" : "actorUuid"] = row.dataset.key;
    row.addEventListener("pointerover", event => host._onTargetHoverIn?.(event));
    row.addEventListener("pointerout", event => host._onTargetHoverOut?.(event));
    moveSave(row);
  }
  markAttack(html, list);
  const owner = targetsOwner(host);
  const record = damageRollOf(host);
  const card = { host, owner, html, damage: visibleDamage(record), record, effects: [], canEdit: editsTargets(owner) };
  // Its parts (amounts.mjs, effects.mjs, apply.mjs) fill it again after a change, without importing the list.
  card.fill = () => fill(card);
  // Captured: dnd5e's listener on each roll button stops the click, and would only expand the roll.
  list.addEventListener("click", event => onClick(event, card), { capture: true });
  // A row's name opens its drawer, and the caption's name folds the list, from the keyboard, as buttons.
  list.addEventListener("keydown", event => {
    if ( !["Enter", " "].includes(event.key) || !event.target.matches?.(":is(.steady-rolls-name, .steady-rolls-caption > span)[role=button]") ) return;
    event.preventDefault();
    event.target.click();
  });
  // The Add button (on a save card, whom the selection rolls for has the Save button: saves.mjs).
  const add = html.querySelector(".steady-rolls-adds button");
  if ( add ) {
    showNewcomers(add, list, host);
    add.addEventListener("click", () => addNewcomers(card, add));
  }
  // The card's effects, loaded once per card (uuid lookups) and kept in its memory: filled once
  // with them, not first without them (a fold or a gold that would flicker).
  const memo = memoOf(host);
  const effects = isUsage(host) ? (host.system.effects ?? []) : [];
  // By content: Foundry makes the array anew on any change to the card (a target added, a save).
  const source = effects.length ? JSON.stringify(effects) : null;
  if ( memo.effects && (memo.effects.source === source) ) card.effects = memo.effects.loaded;
  fill(card);
  if ( source && (memo.effects?.source !== source) ) attempt("load the card's effects", async () => {
    memo.effects = { source, loaded: await host.system.getEffects() };
    card.effects = memo.effects.loaded;
    fill(card);
  });
}
