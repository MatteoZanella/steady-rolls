/**
 * A card's target list, standing in for dnd5e's target pills and damage/effects trays: one row per
 * target with its outcome, what it takes and the effects it gets, and one Apply for all. This module gives the
 * template its data and orchestrates a fill; picking.mjs says whom a card acts on, rows.mjs draws each row,
 * fold.mjs folds the list, foot.mjs draws the row of buttons under it.
 */
import { attackSight, editsTargets, isRow, seesTarget, tierOf, visibleDamage } from "./access.mjs";
import { onDefence, onMultiplier } from "./amounts.mjs";
import { changedAC, updateAC } from "./armor.mjs";
import {
  DAMAGE_TYPES, actorOf, attempt, format, hasDamage, isBusy, isSaveCard, isUsage, localize, memoOf, named, summariesOn, targetKey, usageOf, whileBusy
} from "./common.mjs";
import { isRolling } from "./dice.mjs";
import { onEffect } from "./effects.mjs";
import { foldTo, showFold } from "./fold.mjs";
import { fillApply, showAdd } from "./foot.mjs";
import { forget, targetsOwner } from "./picking.mjs";
import { fillRow, markGiven, moveSave, onAmount, waitingOn } from "./rows.mjs";
import { attackOf, isOwnCard, rollsOf } from "./strikes.mjs";

/**
 * A card's damage or healing roll, whether or not this user can see it (it keys the applied records),
 * so rows and pills always read the same roll.
 */
function damageRollOf(host) {
  const rolls = DAMAGE_TYPES.has(host.type) ? [host] : rollsOf(host);
  return rolls.find(m => DAMAGE_TYPES.has(m.type)) ?? null;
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

/** A target's token, if its key is one (a target may be an actor alone). */
function tokenOf(key) {
  const document = fromUuidSync(key, { strict: false });
  return (document?.documentName === "Token") ? document : null;
}

/** A card's list for its template: full rows for targets this user may see into, pills for the rest; none hidden from it. */
export function targetList(host, rows = targetRows(host)) {
  if ( !rows ) return null;
  const seen = rows.filter(row => seesTarget(tokenOf(row.key))).map(row => ({ ...row, actor: actorOf(row.key) }));
  // A deleted token stands for its actor, so it goes when another target already does.
  const gone = row => row.actor && !tokenOf(row.key) && (row.key !== row.actor.uuid);
  const all = seen
    .filter((row, i) => !gone(row) || !seen.some((other, j) => (j !== i) && (other.actor === row.actor) && (!gone(other) || (j < i))))
    .map(({ actor, ...row }) => ({ ...row, access: tierOf(actor) }));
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
/*  Filling                                     */
/* -------------------------------------------- */

/**
 * Fill a card's rows, fold and Apply; run again after any change. Rows first (rows.mjs), then what depends on them
 * all: whether the list folds (fold.mjs), then the Apply area (foot.mjs).
 * @param {{ host: ChatMessage5e, owner: ChatMessage5e|null, damage: ChatMessage5e|null, record: ChatMessage5e|null,
 *   effects: ActiveEffect5e[], html: HTMLElement, canEdit: boolean }} card  `damage`: `record`, if this user may see its amounts.
 */
function fill(card) {
  const { damage, html, host } = card;
  const memo = memoOf(host);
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
  showFold(list, { foldable, folded });
  const mine = rows.map(r => r.mine).filter(Boolean);
  fillApply(card, { ready, mine, failed, pends, waits: rows.some(r => r.pending) });
}

function onDrawer(card, key) {
  const memo = memoOf(card.host);
  memo.opened = (memo.opened === key) ? null : key;
  fill(card);
}

/** One at a time per button, busy until the task ends (common.mjs whileBusy). */
function once(what, task) {
  return (card, key, button) => whileBusy(button, () => attempt(what, () => task(card, key)));
}

const remove = once("remove the target", (card, key) => forget(card, key));

/** A target given something is not removed: its changes would stay on it with nothing left to undo them from. */
function removes(card, key, button) {
  if ( isBusy(button) ) return;
  if ( button.getAttribute("aria-disabled") !== "true" ) return remove(card, key, button);
  ui.notifications.info("STEADY_ROLLS.Targets.UndoFirst", { localize: true });
}

/** Row controls the list handles, first match wins; others (a save's Roll) are dnd5e's. */
const ROW_ACTIONS = [
  ["[data-steady-rolls-drawer]", onDrawer],
  [".steady-rolls-effect", onEffect],
  [".steady-rolls-amount", onAmount],
  [".steady-rolls-drawer .multiplier-button", onMultiplier],
  [".steady-rolls-drawer button.steady-rolls-source", onDefence],
  [".steady-rolls-ac-refresh", once("update the armor class", (card, key) => updateAC(card.owner, key))],
  [".steady-rolls-remove", removes]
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
  const roll = bare && row.querySelector(".steady-rolls-save:not([data-steady-rolls-busy])");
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
  if ( add ) showAdd(add, card);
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
