/**
 * A target list's rows and pills: what each target takes and gets, its Apply (its amount) and Undo, its drawer.
 * A row is computed first (what it takes, gives, could give and could take back), with no DOM work, then drawn.
 */
import { appliesDamageTo, seesEffects } from "./access.mjs";
import { INLINE, amountCell, amountLabel, damageSection, defenceChips, engineFor, matters, section, takes } from "./amounts.mjs";
import { appliedTo } from "./applied.mjs";
import { applyTargets, gaveTo, givenNames, undoAll } from "./apply.mjs";
import { actorOf, element, format, glyph, isOpen, isSaveCard, localize, memoOf, quiet, rolledOn, rollerOf, setOpen, setState } from "./common.mjs";
import { isRolling } from "./dice.mjs";
import { appliedEffect, chosenFor, effectStack, effectToggle, givenByMe } from "./effects.mjs";
import { declare } from "./redraw.mjs";

/*
 * Card memory (memoOf) used by the list, kept across redraws: `opened` (row key with open drawer),
 * `folded` (hand-set until next Apply), `failures`, `choices`, `applier`, `effects` ({ source, loaded }),
 * `numbers` (landChanged). On the damage message: `engine`, `restored`.
 */

/** Per key: "pending" before the save, "rolling" while its dice roll, else null. */
export function waitingOn(card) {
  if ( !isSaveCard(card) ) return () => null;
  const rolled = rolledOn(card);
  const rolling = new Set(card.getAssociatedRolls("save").filter(isRolling).map(rollerOf));
  return key => !rolled.has(key) ? "pending" : rolling.has(key) ? "rolling" : null;
}

/** Made once and kept across fills. */
function drawerOf(row) {
  let drawer = row.querySelector(":scope > .steady-rolls-drawer");
  if ( drawer ) return drawer;
  drawer = row.appendChild(element("div", "steady-rolls-drawer"));
  setOpen(drawer, false);
  return drawer;
}

/** Move a save's breakdown (un-popovered) and other modules' bar controls into its row's drawer. */
export function moveSave(row) {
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
/*  Computing                                   */
/* -------------------------------------------- */

/**
 * The card's effects as a target gets them (access.mjs seesEffects): to choose; all, read-only, given or still to
 * come as the card would give them (its outcome, its save); or only those given, read-only. Shown only, none that
 * dnd5e conceals (ActiveEffect5e#isConcealed).
 * @returns {{ effect: ActiveEffect5e, on: boolean|null, applied: ActiveEffect5e|null, readonly?: boolean }[]}
 */
export function effectStates(card, { key, actor, known, missed }) {
  const { host } = card;
  const sees = seesEffects(actor, host.getAssociatedItem?.());
  if ( !sees ) return [];
  return card.effects.flatMap(effect => {
    const applied = appliedEffect(actor, effect, host);
    if ( sees === "choose" ) return [{ effect, on: chosenFor(host, key, effect, { known, missed }), applied }];
    // Only shown, as dnd5e shows effects: not one it conceals from this user (an unidentified item's, one marked so).
    if ( (applied ?? effect).isConcealed ) return [];
    if ( applied ) return [{ effect, on: true, applied, readonly: true }];
    return (sees === "known") ? [{ effect, on: chosenFor(host, key, effect, { known, missed }), applied: null, readonly: true }] : [];
  });
}

/** What a row's Apply would give, or once given, what its Undo would take back. */
function rowWhat({ ready, done, calc }) {
  return done ? givenNames(done.applied, done.effects)
    : [...((ready?.options && calc) ? [amountLabel(calc)] : []), ...(ready?.effects ?? []).map(e => e.name)];
}

/**
 * A row's action, for who may act on it: Apply gives everything the row gives; once given, Undo takes it all back.
 * Leaving the damage out (×0) is among the drawer's multipliers.
 * @returns {{ kind: "apply"|"undo", label: string }|null}
 */
function rowAct({ ready, done, calc }) {
  if ( !(ready || done) ) return null;
  const kind = done ? "undo" : "apply";
  const key = done ? "STEADY_ROLLS.Amount.Undo" : "STEADY_ROLLS.Amount.Apply";
  return { kind, label: format(key, { what: rowWhat({ ready, done, calc }).join(", ") }) };
}

/** A row's state: given; waiting for its outcome; something to apply; else nothing, or none for a row with nothing at all (never gold). */
function rowState({ got, known, owed, anyOn, something }) {
  if ( got ) return "applied";
  if ( !known ) return "waiting";
  if ( owed || anyOn ) return "apply";
  return something ? "nothing" : null;
}

/** What every row and pill shows of its actor, for redraw.mjs. */
function cardShows(card) {
  const shows = new Set(["access"]);
  if ( card.record ) shows.add(`record:${card.record.id}`);
  if ( card.effects.length ) shows.add(`given:${card.host.id}`);
  return shows;
}

/* -------------------------------------------- */
/*  Filling                                     */
/* -------------------------------------------- */

/**
 * Fill a row: compute what it takes, gives and could give, then draw it.
 * @param {{ canEdit: boolean, waits: Function, rolling: boolean, open: string|null }} state  The card's, shared by its rows.
 * @returns {{ acts: boolean, pending: boolean, owed: boolean, got: boolean, waiting: boolean, ready: object|null,
 *   done: object|null, mine: object|null }}  `got`: given something by anyone; `ready`: what Apply would give; `done`:
 *   what this user may take back (the row's Undo); `mine`: of that, what this user gave (the card's Undo, foot.mjs).
 */
export function fillRow(card, row, state) {
  const { key, outcome, name } = row.dataset;
  const actor = actorOf(key);
  const wait = state.waits(key);
  const missed = (outcome === "miss") || (outcome === "fumble");
  const known = !wait && (outcome !== "unknown");
  const canApply = appliesDamageTo(actor);

  // Compute.
  const { damage } = card;
  const taken = (damage && known) ? takes(damage, key, { missed, actor }) : null;
  const calc = taken?.calc ?? null;
  const states = effectStates(card, { key, actor, known, missed });
  const options = (canApply && !state.rolling && calc && !taken.applied && matters(calc)) ? taken.options : null;
  const given = states.filter(s => s.on && !s.applied && !s.readonly).map(s => s.effect);
  const ready = (known && (options || given.length)) ? { key, name, actor, options, effects: given } : null;
  const applied = canApply ? taken?.applied : null;
  const effectsApplied = states.filter(s => !s.readonly).map(s => s.applied).filter(Boolean);
  const done = (applied || effectsApplied.length) ? { key, name, actor, applied, effects: effectsApplied } : null;
  const myDamage = applied && appliedTo(card.record, actor).every(entry => !entry.by || (entry.by === game.user.id)) ? applied : null;
  const myEffects = effectsApplied.filter(givenByMe);
  const mine = (myDamage || myEffects.length) ? { key, name, actor, applied: myDamage, effects: myEffects } : null;
  const act = rowAct({ ready, done, calc });
  const owed = !!calc && matters(calc) && !taken.applied;
  const got = gaveTo(card, actor);

  // Draw.
  const [defences, cell, marks, who] = [".steady-rolls-defences", ".steady-rolls-takes", ".steady-rolls-marks",
    ".steady-rolls-who"].map(selector => row.querySelector(selector));
  for ( const node of [defences, cell, marks] ) node.replaceChildren();
  // Keep the chevron: a new one would appear already turned, skipping its transition.
  who.querySelectorAll(":scope > button:not(.steady-rolls-open)").forEach(button => button.remove());
  const drawer = drawerOf(row);
  drawer.querySelectorAll(":scope > :not(.save)").forEach(node => node.remove());
  // The amount is left out while rolling, so it animates in once rolled (landChanged).
  if ( calc && !state.rolling ) {
    const engine = engineFor(damage);
    defences.append(...defenceChips(engine, taken));
    cell.append(...amountCell(engine, taken, act));
    if ( canApply ) drawer.append(damageSection(engine, key, taken));
  }
  // A row with no amount (a card giving only effects) gets an icon button in its place, of its size; kept, disabled,
  // while no effect is chosen, so the effects don't move as they are toggled.
  else if ( act || (known && states.some(s => !s.readonly)) ) cell.append(actIcon(act));
  landChanged(card.host, `amount:${key}`, cell.querySelector(".steady-rolls-digits"));
  landChanged(card.host, `save:${key}`, row.querySelector(":scope > .steady-rolls-outcome button.dice-roll .total"));
  if ( !wait ) drawEffects(states, { marks, drawer });
  readyOf.set(row, ready);
  fillActions(row, who, drawer, { got, canEdit: state.canEdit, open: state.open === key, saves: isSaveCard(card.host) });
  setState(row, rowState({ got, known, owed, anyOn: states.some(s => s.on), something: !!calc || !!states.length }));
  // Declares which actor changes should redraw the card (redraw.mjs).
  const shows = cardShows(card);
  if ( calc ) shows.add("amount");
  if ( isOpen(drawer) && drawer.querySelector(".steady-rolls-hp") ) shows.add("hp");
  if ( outcome && !isSaveCard(card.host) ) shows.add("ac");
  declare(row, actor, shows);
  const acts = row.dataset.access === "act";
  return { acts, pending: wait === "pending", owed, got, waiting: acts && (wait === "pending"), ready, done, mine };
}

/** Animate a row's number when its text changed since this client last drew it; not on first draw. */
function landChanged(host, id, node) {
  const drawn = memoOf(host).numbers ??= new Map();
  const now = node?.textContent.trim() ?? "";
  const before = drawn.get(id);
  drawn.set(id, now);
  if ( now && (before !== undefined) && (before !== now) ) node.classList.add("steady-rolls-landed");
}

/** What Apply would give each row, for its own Apply. */
const readyOf = new WeakMap();

/**
 * The Apply (or Undo) of a row with no amount: an icon button the amount's size, showing the action it takes. Without
 * `act` (no effect chosen), Apply disabled: aria-disabled, so its tooltip still says why.
 */
function actIcon(act) {
  const label = act?.label ?? localize("STEADY_ROLLS.Amount.NoneChosen");
  const button = element("button", "steady-rolls-amount steady-rolls-amount-icon", { type: "button", ariaLabel: label });
  button.append(glyph(act?.kind ?? "apply"));
  button.dataset.tooltip = label;
  if ( !act ) {
    button.setAttribute("aria-disabled", "true");
    return button;
  }
  setState(button, (act.kind === "undo") ? "applied" : "apply");
  button.dataset.steadyRollsAct = act.kind;
  return button;
}

/** A row's amount: its Apply, or its Undo once given (rowAct). */
export function onAmount(card, key, button) {
  if ( button.dataset.steadyRollsAct === "undo" ) return undoAll(card, [key], button);
  const ready = readyOf.get(button.closest("[data-key]"));
  // Stay open: don't fold away from what was just done.
  if ( ready ) return applyTargets(card, [ready], button, { stay: true });
}

/** A row's effects: toggles inline, or past INLINE a stack with the toggles in the drawer; plus the folded pill's copy. */
function drawEffects(states, { marks, drawer }) {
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
}

/** A row's avatar actions (remove, Shift held; refused once given: lockRemove) and its drawer openers. */
function fillActions(row, who, drawer, { got, canEdit, open, saves = false }) {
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
  if ( canEdit ) who.append(lockRemove(quiet("fa-trash", "", "steady-rolls-remove"), { name, got, saves }));
  setOpen(drawer, open && opens);
  const caption = row.querySelector(".steady-rolls-name");
  caption?.toggleAttribute("data-steady-rolls-drawer", opens);
  if ( opens ) Object.assign(caption ?? {}, { role: "button", tabIndex: 0 });
  else ["role", "tabindex", "aria-expanded"].forEach(attribute => caption?.removeAttribute(attribute));
  for ( const opener of row.querySelectorAll("[data-steady-rolls-drawer]") ) opener.ariaExpanded = String(isOpen(drawer));
}

/** Gold pills once given: that is no secret (the token shows it), but how much is, so only "given" shows. */
export function markGiven(card, list) {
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
    pillEffects(card, pill, actor);
    const trash = pill.querySelector(".steady-rolls-remove");
    if ( trash ) lockRemove(trash, { name: pill.dataset.name, got: given, saves: isSaveCard(card.host) });
  }
}

/**
 * A pill's effects, for who knows the card's item (access.mjs seesEffects "known"): given or still to come, a
 * read-only stack after its mark; a pill otherwise shows none (its target's are not this user's to see).
 */
function pillEffects(card, pill, actor) {
  pill.querySelector(":scope > .steady-rolls-effect-stack")?.remove();
  const { outcome } = pill.dataset;
  const missed = (outcome === "miss") || (outcome === "fumble");
  const states = effectStates(card, { key: pill.dataset.key, actor, known: outcome !== "unknown", missed });
  if ( states.length ) pill.append(effectStack(states, { limit: 2, still: true }));
}

/**
 * Label a target's remove; once it was given something, refuse (aria-disabled, so its tooltip still shows): removed,
 * its changes would stay on it with no row left to undo them from (list.mjs removes).
 */
function lockRemove(button, { name, got, saves }) {
  const label = got ? localize("STEADY_ROLLS.Targets.UndoFirst") : format(`STEADY_ROLLS.Targets.${saves ? "RemoveSave" : "Remove"}`, { name });
  button.ariaLabel = button.dataset.tooltip = label;
  if ( got ) button.setAttribute("aria-disabled", "true");
  else button.removeAttribute("aria-disabled");
  return button;
}
