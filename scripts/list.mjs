/**
 * A card's target list, standing in for dnd5e's target pills and damage/effects trays: one row per
 * target with its outcome, what it takes and the effects it gets, and one Apply for all.
 */
import {
  appliesDamage, appliesDamageTo, attackSight, editsTargets, givesEffects, isRow, rollsFor, seesEffects, tierOf, visibleDamage
} from "./access.mjs";
import {
  INLINE, amountCell, amountLabel, damageSection, defenceChips, engineFor, matters, onDefence, onMultiplier, section, takes
} from "./amounts.mjs";
import { fitAbilities } from "./captions.mjs";
import { appliedLine, applyButton, applyTargets, gaveTo, givenNames, pointsAt, stopPointing, undoAll, undoAllIcon, undoButton } from "./apply.mjs";
import { changedAC, updateAC } from "./armor.mjs";
import {
  DAMAGE_TYPES, MODULE_ID, actorOf, glyph, attempt, element, format, hasDamage, inTurn, isOpen,
  isSaveCard, isUsage, localize, memoOf, named, quiet, rolledOn, rollerOf, setOpen, setState, summariesOn, targetKey, usageOf
} from "./common.mjs";
import { isRolling } from "./dice.mjs";
import { appliedEffect, chosenFor, effectStack, effectToggle, onEffect } from "./effects.mjs";
import { enterBeside, lookOf, morph, reshape, whenShown } from "./morph.mjs";
import { declare, redraw, redrawing } from "./redraw.mjs";
import { attackOf, isOwnCard, rollsOf } from "./strikes.mjs";

/**
 * A card's damage or healing roll, whether or not this user can see it (it keys the applied records),
 * so rows and pills always read the same roll.
 */
function damageRollOf(host) {
  const rolls = DAMAGE_TYPES.has(host.type) ? [host] : rollsOf(host);
  return rolls.find(m => DAMAGE_TYPES.has(m.type)) ?? null;
}

/** The message that owns a card's targets: its attack (dnd5e judges hits from it), else its usage card. */
export function targetsOwner(host) {
  const attack = attackOf(host);
  if ( attack?.type === "attack" ) return attack;
  return usageOf(host);
}

function rollsDamage(activity) {
  return hasDamage(activity) || !!activity?.healing;
}

/** Whether a card deals damage or healing (rolled or still to roll) or has effects. */
function affects(host) {
  if ( damageRollOf(host) ) return true;
  const usage = usageOf(host);
  return rollsDamage(host.getAssociatedActivity?.()) || !!usage?.system?.effects?.length;
}

function pendsDamage(host) {
  return rollsDamage(host.getAssociatedActivity?.()) && !damageRollOf(host);
}

function shieldOf(outcome, ac) {
  const key = { crit: "Critical", hit: "Hit", miss: "Miss", fumble: "Fumble" }[outcome];
  const label = [key ? localize(`STEADY_ROLLS.Target.${key}`) : null, (ac === null) ? null : `${localize("DND5E.ArmorClass")} ${ac}`];
  return label.some(Boolean) ? { label: label.filter(Boolean).join(" · ") } : null;
}

function attackOutcome(isMiss, roll) {
  if ( isMiss ) return roll?.isFumble ? "fumble" : "miss";
  return roll?.isCritical ? "crit" : "hit";
}

/**
 * The rows of a non-save card; null if it has no list. Hit/miss and AC follow dnd5e's
 * attackRollVisibility, except for a target this user observes, whose AC its sheet already shows.
 */
export function targetRows(host) {
  const attack = attackOf(host);
  const row = (key, data) => ({ key, ...data, target: true });
  const acText = ac => ((ac === null) ? "∞" : ac);
  if ( attack?.type === "attack" ) {
    const canEdit = editsTargets(attack);
    const rolling = isRolling(attack);
    // A protected dnd5e method: if it goes away, the list is empty rather than broken.
    return (attack.system._prepareTargetsContext?.() ?? []).map(t => {
      const { ac: showAC, result: showResult } = attackSight(t, actorOf(targetKey(t)));
      const changed = (showAC && canEdit) ? changedAC(t) : null;
      // While the dice roll, showing the outcome would spoil the result.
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

/** A pill's mark by outcome: icon, tone, label key. */
const GLANCES = {
  crit: ["fa-solid fa-check-double", "good", "STEADY_ROLLS.Target.Critical"],
  hit: ["fa-solid fa-check", "good", "STEADY_ROLLS.Target.Hit"],
  miss: ["fa-solid fa-xmark", "bad", "STEADY_ROLLS.Target.Miss"],
  fumble: ["fa-solid fa-xmark", "bad", "STEADY_ROLLS.Target.Fumble"],
  success: ["fa-solid fa-check", "good", "STEADY_ROLLS.Target.Success"],
  resisted: ["resist", "good", "DND5E.LegendaryResistance.Resisted"],
  failure: ["fa-solid fa-xmark", "bad", "STEADY_ROLLS.Target.Failure"],
  pending: ["pending", null, "STEADY_ROLLS.Save.Pending"],
  rolling: ["rolling", null, "STEADY_ROLLS.Save.Rolling"]
};

/** What a pill shows after its name: the AC, the outcome, or a save's total; null if nothing. */
function glanceOf(row) {
  const [icon, tone, key] = GLANCES[row.outcome] ?? [];
  // A bare number in a pill is ambiguous, so it carries an icon: a shield for AC, a d20 for a save.
  if ( row.ac !== undefined && row.ac !== null ) return { text: String(row.ac), kind: "fa-shield", tone, label: row.shield?.label };
  if ( icon ) return { icon, tone, label: localize(key) };
  const die = "fa-dice-d20";
  if ( row.private ) return { text: "?", kind: die, label: localize("STEADY_ROLLS.Save.Private") };
  return Number.isFinite(row.total) ? { text: String(row.total), kind: die, label: format("STEADY_ROLLS.Target.SaveTotal", { total: row.total }) } : null;
}

/**
 * Whether a successful save still gets something, judged from the activity only (not the target's
 * defences, which a pill must not reveal). Without an activity, true: never claim "nothing".
 */
function givesOnSuccess(host) {
  const activity = usageOf(host)?.getAssociatedActivity?.() ?? host.getAssociatedActivity?.();
  if ( !activity ) return true;
  const damage = hasDamage(activity) && (activity.damage?.onSave !== "none");
  return damage || !!activity.healing || !!activity.effects?.some(e => e.onSave);
}

/** A pill's state before anything is given, from what everyone may know of its target. */
function restOf(host, row) {
  const { outcome } = row;
  if ( (outcome === "pending") || (outcome === "rolling") ) return "waiting";
  if ( (outcome === "miss") || (outcome === "fumble") ) return "nothing";
  if ( ((outcome === "success") || (outcome === "resisted")) && !givesOnSuccess(host) ) return "nothing";
  return null;
}

/** A card's list for its template: full rows for targets this user may see into, pills for the rest. */
export function targetList(host, rows = targetRows(host)) {
  if ( !rows ) return null;
  const all = rows.map(row => ({ ...row, access: tierOf(actorOf(row.key)) }));
  const full = row => isRow(row.access, row);
  return {
    rows: all.filter(full).map(row => ({ ...row, glance: glanceOf(row) })),
    pills: all.filter(row => !full(row)).map(row => ({ ...row, glance: glanceOf(row), rest: restOf(host, row) })),
    count: all.length,
    canEdit: editsTargets(targetsOwner(host))
  };
}

/** Gives cards their target list, hiding dnd5e's damage and effects trays and target pills it replaces. */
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

/** Targets removed by hand, remembered so a later save doesn't add them back. */
export function removedFrom(owner) {
  return new Set(owner?.getFlag(MODULE_ID, "removed") ?? []);
}

/** Add tokens to a card's targets. `joining` (a save joining) skips tokens removed by hand. */
export async function addTargets(owner, tokens, { joining = false } = {}) {
  const { TargetsField } = dnd5e.dataModels.chatMessage.fields;
  // By targetKey (token, else actor), as everywhere: a tokenless actor's descriptor has no token.
  const known = new Set(owner.system.targets.map(targetKey));
  const removed = removedFrom(owner);
  const added = TargetsField.getDescriptors(tokens).filter(t => !known.has(targetKey(t)) && !(joining && removed.has(targetKey(t))));
  if ( !added.length ) return;
  added.forEach(t => removed.delete(targetKey(t)));
  await owner.update({ "system.targets": [...owner.system.targets, ...added], [`flags.${MODULE_ID}.removed`]: [...removed] });
}

/** Remove a target and delete its saves on the card (where allowed), so it can save again. */
async function forget(card, key) {
  memoOf(card.host).failures = [];
  const ids = (card.host.getAssociatedRolls?.("save") ?? [])
    .filter(save => (rollerOf(save) === key) && save.canUserModify(game.user, "delete")).map(save => save.id);
  if ( ids.length ) await ChatMessage.implementation.deleteDocuments(ids);
  return removeTarget(card.owner, key);
}

/** Queued with other target changes (saves joining) so concurrent updates don't overwrite each other. */
function removeTarget(owner, key) {
  return inTurn(owner.id, () => owner.update({
    "system.targets": owner.system.targets.filter(t => targetKey(t) !== key),
    [`flags.${MODULE_ID}.removed`]: [...removedFrom(owner).add(key)]
  }));
}

/**
 * This user's tokens for a card (targeted, else selected, else character's): `rolls` for the Save
 * button, `tokens` for the Add button; with neither, a STEADY_ROLLS.Targets `reason`.
 * @param {HTMLElement|null} [list]  The list as drawn; required unless a save card.
 * @returns {{ rolls: Token5e[], tokens: Token5e[], reason?: string, names?: string[] }}
 */
export function pick(host, list = null) {
  const save = isSaveCard(host);
  const none = reason => ({ rolls: [], tokens: [], reason });
  if ( !save && !list ) return none("AddNone");
  const { listed, waiting } = save ? saveKeys(host)
    : { listed: new Set(Array.from(list.querySelectorAll("[data-key]"), row => row.dataset.key)), waiting: new Set() };
  const has = (keys, token) => keys.has(token.document.uuid) || keys.has(token.actor.uuid);
  const adds = editsTargets(targetsOwner(host));
  // Targeted, else selected, else the user's character; on a save card, last, the targets still waiting (rollsFor keeps
  // the user's own: a player's characters, the GM's unowned), so Roll survives a reload, which clears the selection.
  const waitingTokens = () => Array.from(waiting, key => {
    const document = fromUuidSync(key, { strict: false });
    return document?.object ?? document?.getActiveTokens?.()[0] ?? null;
  });
  const tiers = [Array.from(game.user.targets), canvas.tokens?.controlled ?? [], game.user.character?.getActiveTokens().slice(0, 1) ?? [],
    ...(save ? [waitingTokens()] : [])];
  let why = null;
  for ( const tier of tiers ) {
    const actors = tier.filter(token => token?.actor);
    const rolls = save ? actors.filter(token => rollsFor(token) && (has(waiting, token) || !has(listed, token))) : [];
    const tokens = adds ? actors.filter(token => !has(listed, token) && !rolls.includes(token)) : [];
    // Mixed: one button only, so Add them all and roll for none.
    if ( rolls.length && tokens.length ) return { rolls: [], tokens: [...rolls.filter(token => !has(listed, token)), ...tokens] };
    if ( rolls.length || tokens.length ) return { rolls, tokens };
    const known = actors.filter(token => has(listed, token));
    if ( !why && known.length ) why = { reason: "AddListed", names: known.map(token => token.name) };
  }
  return { ...none("AddNone"), ...why };
}

/** A save card's listed keys (its targets and who rolled, less those removed by hand) and its targets still to roll. */
function saveKeys(host) {
  const rolled = rolledOn(host);
  const targets = host.system.targets.map(targetKey);
  const removed = removedFrom(host);
  return {
    listed: new Set([...targets, ...[...rolled].filter(key => !removed.has(key))]),
    waiting: new Set(targets.filter(key => !rolled.has(key)))
  };
}

/**
 * Update the Add icon: whom it adds, or (disabled) why no one, in its tooltip; hidden with no one to add, or while the
 * Save button covers the selection.
 */
function showNewcomers(button, list, host) {
  const { tokens, reason, names = [] } = pick(host, list);
  const all = tokens.map(token => token.name);
  const why = who => format(`STEADY_ROLLS.Targets.${reason}`, { names: who });
  button.disabled = !all.length;
  button.ariaLabel = `${localize("STEADY_ROLLS.Targets.Add")}: ${all.length ? all.join(", ") : why(names.join(", "))}`;
  button.dataset.tooltip = button.ariaLabel;
  button.closest(".steady-rolls-adds").hidden = !editsTargets(targetsOwner(host)) || !all.length;
}

/** controlToken and targetToken hooks. */
export function refreshNewcomers() {
  for ( const button of document.querySelectorAll(".message .steady-rolls-adds button") ) {
    const message = button.closest(".message[data-message-id]");
    const host = game.messages.get(message?.dataset.messageId);
    if ( host ) showNewcomers(button, message.querySelector(".steady-rolls-targets"), host);
  }
}

async function addNewcomers(card, button) {
  const { tokens } = pick(card.host, card.html.querySelector(".steady-rolls-targets"));
  if ( !tokens.length ) return;
  button.disabled = true;
  await attempt("add the targets", () => inTurn(card.owner.id, () => addTargets(card.owner, tokens)));
  if ( button.isConnected ) showNewcomers(button, card.html.querySelector(".steady-rolls-targets"), card.host);
}

/** updateChatMessage: redraw standalone damage cards showing these targets; Foundry and dnd5e redraw the rest. */
export function onTargetsChanged(message, changes) {
  if ( !foundry.utils.hasProperty(changes, "system.targets") ) return;
  const usage = usageOf(message);
  if ( !isUsage(usage) ) return;
  for ( const roll of usage.getAssociatedRolls() ) {
    if ( isOwnCard(roll) && (targetsOwner(roll)?.id === message.id) ) redraw(roll, "its targets changed");
  }
}

/** preCreateChatMessage: a self-only activity's usage card targets the user's token. */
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

/** Per key: "pending" before the save, "rolling" while its dice roll, else null. */
function waitingOn(card) {
  if ( !isSaveCard(card) ) return () => null;
  const rolled = rolledOn(card);
  const rolling = new Set(card.getAssociatedRolls("save").filter(isRolling).map(rollerOf));
  return key => !rolled.has(key) ? "pending" : rolling.has(key) ? "rolling" : null;
}

/*
 * Card memory (memoOf) used by the list, kept across redraws: `opened` (row key with open drawer),
 * `folded` (hand-set until next Apply), `failures`, `choices`, `applier`, `effects` ({ source, loaded }).
 * On the damage message: `engine`, `restored`.
 */

/** Made once and kept across fills. */
function drawerOf(row) {
  let drawer = row.querySelector(":scope > .steady-rolls-drawer");
  if ( drawer ) return drawer;
  drawer = row.appendChild(element("div", "steady-rolls-drawer"));
  setOpen(drawer, false);
  return drawer;
}

/** Move a save's breakdown (un-popovered) and other modules' bar controls into its row's drawer. */
function moveSave(row) {
  const summary = row.querySelector(".steady-rolls-outcome > .card-summary[data-message-id]");
  summary?.querySelector(".message-delete")?.remove(); // The avatar's trash stands for it.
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
 * @returns {{ acts: boolean, pending: boolean, owed: boolean, got: boolean, waiting: boolean, ready: object|null, done: object|null }}
 *   `got`: given something by anyone; `ready`: what Apply would give; `done`: what Undo all would take back.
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
  // Keep the chevron: a new one would appear already turned, skipping its transition.
  who.querySelectorAll(":scope > button:not(.steady-rolls-open)").forEach(button => button.remove());
  const drawer = drawerOf(row);
  // Multipliers are rebuilt each fill; remember their looks so they animate from the old state.
  const looks = new Map(Array.from(drawer.querySelectorAll(".multiplier-button"), button => [button.value, lookOf(button)]));
  drawer.querySelectorAll(":scope > :not(.save)").forEach(node => node.remove());
  const taken = fillDamage(card, target, { defences, cell, drawer }, state);
  for ( const button of drawer.querySelectorAll(".multiplier-button") ) reshape(button, looks.get(button.value));
  landChanged(card.host, `amount:${key}`, cell.querySelector(".steady-rolls-digits"));
  landChanged(card.host, `save:${key}`, row.querySelector(":scope > .steady-rolls-outcome button.dice-roll .total"));
  const states = fillEffects(card, target, { marks, drawer });
  const options = (target.canApply && !state.rolling && taken?.calc && !taken.applied && matters(taken.calc)) ? taken.options : null;
  const given = states.filter(s => s.on && !s.applied && !s.readonly).map(s => s.effect);
  const ready = (target.known && (options || given.length)) ? { key, name, actor, options, effects: given } : null;
  const applied = target.canApply ? taken?.applied : null;
  const effectsApplied = states.filter(s => !s.readonly).map(s => s.applied).filter(Boolean);
  const done = (applied || effectsApplied.length) ? { key, name, actor, applied, effects: effectsApplied } : null;
  readyOf.set(row, ready);
  actOnAmount(cell, { ready, done, calc: taken?.calc });
  fillActions(row, who, drawer, { done, canEdit: state.canEdit, open: state.open === key, saves: isSaveCard(card.host) });
  const owed = !!taken && matters(taken.calc) && !taken.applied;
  const got = gaveTo(card, actor);
  setState(row, rowState({ got, known: target.known, owed, anyOn: states.some(s => s.on), something: !!taken?.calc || !!states.length }));
  // Declares which actor changes should redraw the card (redraw.mjs).
  const shows = cardShows(card);
  if ( taken?.calc ) shows.add("amount");
  if ( isOpen(drawer) && drawer.querySelector(".steady-rolls-hp") ) shows.add("hp");
  if ( outcome && !isSaveCard(card.host) ) shows.add("ac");
  declare(row, actor, shows);
  const acts = row.dataset.access === "act";
  return { acts, pending: wait === "pending", owed, got, waiting: acts && (wait === "pending"), ready, done };
}

/** Animate a row's number when its text changed since this client last drew it; not on first draw. */
function landChanged(host, id, node) {
  const drawn = memoOf(host).numbers ??= new Map();
  const now = node?.textContent.trim() ?? "";
  const before = drawn.get(id);
  drawn.set(id, now);
  if ( now && (before !== undefined) && (before !== now) ) node.classList.add("steady-rolls-landed");
}

/** A row's state: given; waiting for its outcome; something to apply; else nothing, or none for a row with nothing at all (never gold). */
function rowState({ got, known, owed, anyOn, something }) {
  if ( got ) return "applied";
  if ( !known ) return "waiting";
  if ( owed || anyOn ) return "apply";
  return something ? "nothing" : null;
}

/** What Apply would give each row, for its own Apply. */
const readyOf = new WeakMap();

/** What a row's Apply would give, or once given, what its Undo would take back. */
function rowWhat({ ready, done, calc }) {
  return done ? givenNames(done.applied, done.effects)
    : [...((ready?.options && calc) ? [amountLabel(calc)] : []), ...(ready?.effects ?? []).map(e => e.name)];
}

/**
 * A row's amount, for who may act on it, is its Apply: a click gives everything the row gives, and once given,
 * takes it all back. A row with no amount (a card giving only effects) gets an icon button in its place, of its size.
 * Leaving the damage out (×0) is among the drawer's multipliers.
 */
function actOnAmount(cell, { ready, done, calc }) {
  if ( !(ready || done) ) return;
  const amount = cell.querySelector(".steady-rolls-amount");
  const button = element("button", amount?.className ?? "steady-rolls-amount steady-rolls-amount-icon", { type: "button" });
  if ( amount ) {
    for ( const { name, value } of amount.attributes ) button.setAttribute(name, value);
    button.append(...amount.childNodes);
  }
  else {
    button.append(glyph(done ? "undo" : "apply"));
    setState(button, done ? "applied" : "apply");
  }
  button.dataset.steadyRollsAct = done ? "undo" : "apply";
  const act = format(done ? "STEADY_ROLLS.Amount.Undo" : "STEADY_ROLLS.Amount.Apply", { what: rowWhat({ ready, done, calc }).join(", ") });
  button.dataset.tooltip = [amount?.dataset.tooltip, act].filter(Boolean).join("<br>");
  button.ariaLabel = act;
  if ( amount ) amount.replaceWith(button);
  else cell.append(button);
}

/** A row's amount: its Apply, or its Undo once given (actOnAmount). */
function onAmount(card, key, button) {
  if ( button.dataset.steadyRollsAct === "undo" ) return undoAll(card, [key], button);
  const ready = readyOf.get(button.closest("[data-key]"));
  // Stay open: don't fold away from what was just done.
  if ( ready ) return applyTargets(card, [ready], button, { stay: true });
}

function fillDamage(card, target, { defences, cell, drawer }, state) {
  const { damage } = card;
  const taken = (damage && target.known) ? takes(damage, target.key, { missed: target.missed, actor: target.actor }) : null;
  if ( !taken?.calc ) return taken;
  // Left empty while rolling so the amount animates in once rolled (landChanged).
  if ( state.rolling ) return taken;
  const engine = engineFor(damage);
  defences.append(...defenceChips(engine, taken));
  cell.append(...amountCell(engine, taken));
  if ( target.canApply ) drawer.append(damageSection(engine, target.key, taken));
  return taken;
}

/**
 * @returns {{ effect: ActiveEffect5e, on: boolean|null, applied: ActiveEffect5e|null, readonly?: boolean }[]}
 *   Observers see only effects already given (readonly).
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
  // The copy shown when the list is folded to pills.
  const given = states.filter(s => s.applied);
  if ( given.length ) marks.append(effectStack(given, { limit: 2, folded: true }));
  return states;
}

/** A row's avatar actions (undo once given, else remove) and its drawer openers. */
function fillActions(row, who, drawer, { done, canEdit, open, saves = false }) {
  const { name } = row.dataset;
  const opens = !!drawer.textContent;
  // Reuse the chevron across fills so its turn transitions both ways.
  const kept = who.querySelector(":scope > .steady-rolls-open");
  if ( !opens ) kept?.remove();
  else if ( !kept ) {
    const chevron = quiet("fa-chevron-down", localize("STEADY_ROLLS.Targets.Details"), "steady-rolls-open");
    chevron.dataset.steadyRollsDrawer = "";
    chevron.tabIndex = -1; // The name is the keyboard opener.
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

/** What every row and pill shows of its actor, for redraw.mjs. */
function cardShows(card) {
  const shows = new Set(["access"]);
  if ( card.record ) shows.add(`record:${card.record.id}`);
  if ( card.effects.length ) shows.add(`given:${card.host.id}`);
  return shows;
}

/**
 * Fill a card's rows and its Apply; run again after any change.
 * @param {{ host: ChatMessage5e, owner: ChatMessage5e|null, damage: ChatMessage5e|null, record: ChatMessage5e|null,
 *   effects: ActiveEffect5e[], html: HTMLElement, canEdit: boolean }} card  `damage`: `record`, if this user may see its amounts.
 */
function fill(card) {
  const { damage, effects, html, host } = card;
  const memo = memoOf(host);
  const canApply = appliesDamage();
  const state = {
    canEdit: card.canEdit, waits: waitingOn(card.owner), rolling: !!damage && isRolling(damage), open: memo.opened
  };
  const list = html.querySelector(".steady-rolls-targets");
  // Size the amount column to the damage total's digits, so all amounts share a right edge (CSS).
  const total = (card.record?.rolls ?? []).reduce((sum, roll) => sum + (roll.total ?? 0), 0);
  list.style.setProperty("--sr-amount-digits", String(String(Math.abs(total)).length));
  const rows = Array.from(list.querySelectorAll(".steady-rolls-target"), row => fillRow(card, row, state));
  markGiven(card, list);
  const ready = rows.map(r => r.ready).filter(Boolean);
  const done = rows.map(r => r.done).filter(Boolean);
  const failed = memo.failures ?? [];
  const pends = pendsDamage(host);
  // Fold once this user has nothing left to give or wait for; what only others may give doesn't keep it open.
  const settled = !pends && rows.some(r => r.got) && !rows.some(r => r.pending) && !ready.length && !failed.length;
  // Pills alone would open to the same pills, so only a list with rows folds.
  const foldable = !!list.querySelector(".steady-rolls-target");
  const folded = foldable && (memo.folded ?? settled);
  if ( folded && memo.opened ) {
    memo.opened = null;
    return fill(card);
  }
  // Folding by itself: draw the old state, then glide once shown; not on a copy about to be replaced.
  const glide = !morphing && (memo.drawnFolded !== undefined) && (memo.drawnFolded !== folded);
  const shown = glide ? memo.drawnFolded : folded;
  if ( glide && !redrawing(host) && !gliding.has(list) ) {
    gliding.add(list);
    whenShown(list, () => {
      gliding.delete(list);
      foldTo(list, card);
    });
  }
  memo.drawnFolded = shown;
  list.toggleAttribute("data-steady-rolls-folded", shown);
  foldCaption(list, foldable, shown);
  // Folded, nothing is focusable; a click on a target opens the list (onClick).
  for ( const part of list.querySelectorAll("[data-key] > :is(.steady-rolls-who, .steady-rolls-name, .steady-rolls-end)") ) part.inert = shown;
  const may = (!!damage && canApply) || (!!effects.length && givesEffects());
  const apply = html.querySelector(".steady-rolls-apply");
  stopPointing(host);
  apply.replaceChildren();
  // Shown only with someone to act on (it shares a row with Roll): not while damage is still to roll, nor with
  // only saves still waiting.
  apply.hidden = pends || !may || !(ready.length || done.length || failed.length);
  if ( apply.hidden ) return;
  if ( ready.length ) {
    apply.append(applyButton(card, ready));
    if ( done.length ) apply.append(undoAllIcon(card, done));
  }
  else if ( done.length ) apply.append(appliedLine(card, done));
  // Animate Undo all in beside Apply, but not on a copy about to be replaced.
  const undoIcon = apply.querySelector(":scope > .steady-rolls-undo-all");
  if ( undoIcon && (memo.drawnUndo === false) && !redrawing(host) ) whenShown(undoIcon, () => enterBeside(apply, undoIcon));
  memo.drawnUndo = !!undoIcon;
  for ( const name of failed ) apply.append(element("p", "steady-rolls-failed", { textContent: format("STEADY_ROLLS.Apply.Failed", { name }) }));
}

/** Gold pills once given: that is no secret (the token shows it), but how much is, so only "given" shows. */
function markGiven(card, list) {
  for ( const pill of list.querySelectorAll(".steady-rolls-pill") ) {
    const actor = actorOf(pill.dataset.key);
    const given = gaveTo(card, actor);
    // Gold only, no check mark: beside an outcome's cross it read as a success.
    setState(pill, given ? "applied" : (pill.dataset.steadyRollsRest || null));
    // An attack's pill shows its outcome, by the target's AC.
    const shows = cardShows(card);
    if ( pill.dataset.outcome && !isSaveCard(card.host) ) shows.add("ac");
    declare(pill, actor, shows);
    pill.ariaDescription = given ? localize("STEADY_ROLLS.Target.Given") : null;
    const trash = pill.querySelector(".steady-rolls-remove");
    if ( trash ) trash.ariaLabel = trash.dataset.tooltip = format(`STEADY_ROLLS.Targets.${isSaveCard(card.host) ? "RemoveSave" : "Remove"}`, { name: pill.dataset.name });
  }
}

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
  if ( !chevron ) caption.append(glyph("chevron", { className: "steady-rolls-chevron" }));
  Object.assign(name, { role: "button", tabIndex: 0, ariaExpanded: String(!folded) });
  // Folded and open, the caption is laid out apart (open, the list's grid contains it): refit its abilities.
  if ( caption.isConnected && caption.querySelector(".steady-rolls-ability") ) fitAbilities(caption);
}

/** Set during a hand fold so fill draws the target state instead of deferring to a glide. */
let morphing = false;

/** Lists with a glide pending, so repeated fills schedule only one. */
const gliding = new WeakSet();

function foldTo(list, card) {
  morphing = true;
  try { return morph(list, () => fill(card)); }
  finally { morphing = false; }
}

function onDrawer(card, key) {
  const memo = memoOf(card.host);
  memo.opened = (memo.opened === key) ? null : key;
  fill(card);
}

/** Disable the button until the redraw; re-enable on failure, since no redraw will come. */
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

/** Row controls the list handles, first match wins; others (a save's Roll) are dnd5e's. */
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

async function onClick(event, card) {
  const memo = memoOf(card.host);
  const list = event.currentTarget;
  // A save's total offering Legendary Resistance belongs to that control (modes.mjs showResist).
  if ( event.target.closest(".steady-rolls-resistible") ) return;
  const control = event.target.closest("button, a");
  if ( !control && event.target.closest(".steady-rolls-caption[data-steady-rolls-fold]") ) {
    event.stopPropagation();
    memo.folded = !list.hasAttribute("data-steady-rolls-folded");
    return foldTo(list, card);
  }
  const pill = list.hasAttribute("data-steady-rolls-folded") && !control && event.target.closest("[data-key]");
  if ( pill ) {
    event.stopPropagation();
    memo.folded = false;
    if ( pill.matches(".steady-rolls-target") ) memo.opened = pill.dataset.key;
    return foldTo(list, card);
  }
  // A bare click on a row: a save still to roll rolls it; otherwise it opens the drawer, like the name.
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

/** Colour an attack's total by outcome only when every target agrees (one roll for many is dnd5e's, not the rules'). */
function markAttack(html, list) {
  const roll = html.querySelector('.steady-rolls-roll[data-steady-rolls-d20="attack"]');
  const outcomes = [...list.querySelectorAll("[data-key]")].map(row => row.dataset.outcome);
  if ( !roll || !outcomes.length ) return;
  const all = kinds => outcomes.every(outcome => kinds.includes(outcome));
  const outcome = all(["hit", "crit"]) ? "hit" : all(["miss", "fumble"]) ? "miss" : null;
  if ( outcome ) roll.dataset.steadyRollsOutcome = outcome;
}

/** dnd5e.renderChatMessage, after the rolls are decorated: wire up and fill a card's target list. */
export function showAmounts(host, html) {
  const list = html.querySelector(".steady-rolls-targets");
  if ( !list ) return;
  for ( const row of list.querySelectorAll("[data-key]") ) {
    const isToken = /\.Token\.[^.]+$/.test(row.dataset.key); // A token's uuid ends with its id; no lookup.
    row.dataset[isToken ? "tokenUuid" : "actorUuid"] = row.dataset.key;
    row.addEventListener("pointerover", event => host._onTargetHoverIn?.(event));
    row.addEventListener("pointerout", event => host._onTargetHoverOut?.(event));
    moveSave(row);
  }
  markAttack(html, list);
  const owner = targetsOwner(host);
  const record = damageRollOf(host);
  const card = { host, owner, html, damage: visibleDamage(record), record, effects: [], canEdit: editsTargets(owner) };
  // Lets amounts.mjs, effects.mjs and apply.mjs refill without importing this module.
  card.fill = () => fill(card);
  // Capture phase: dnd5e's roll-button listener stops propagation and would only expand the roll.
  list.addEventListener("click", event => onClick(event, card), { capture: true });
  list.addEventListener("keydown", event => {
    if ( !["Enter", " "].includes(event.key) || !event.target.matches?.(":is(.steady-rolls-name, .steady-rolls-caption > span)[role=button]") ) return;
    event.preventDefault();
    event.target.click();
  });
  const add = html.querySelector(".steady-rolls-adds button");
  if ( add ) {
    showNewcomers(add, list, host);
    add.addEventListener("click", () => addNewcomers(card, add));
    pointsAt(add, card, () => pick(host, list).tokens.map(token => token.document.uuid));
  }
  // Effects are cached so a redraw fills once with them, not first without (which would flicker).
  const memo = memoOf(host);
  const effects = isUsage(host) ? (host.system.effects ?? []) : [];
  // Compared by content: Foundry rebuilds the array on any change to the card.
  const source = effects.length ? JSON.stringify(effects) : null;
  if ( memo.effects && (memo.effects.source === source) ) card.effects = memo.effects.loaded;
  fill(card);
  if ( source && (memo.effects?.source !== source) ) attempt("load the card's effects", async () => {
    memo.effects = { source, loaded: await host.system.getEffects() };
    card.effects = memo.effects.loaded;
    fill(card);
  });
}
