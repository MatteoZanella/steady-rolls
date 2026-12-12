/**
 * The row under a target list: on a save card Roll (for this user's tokens), Apply or Undo all (for every row), then
 * Add as an icon. Each shows only with someone to act on, and Roll and Add follow the selection (refreshFeet).
 */
import { appliesDamage, editsTargets, givesEffects } from "./access.mjs";
import { appliedLine, applyButton, pointsAt, stopPointing, undoAllIcon } from "./apply.mjs";
import { attempt, element, fewNames, format, inTurn, localize } from "./common.mjs";
import { addTargets, pick, targetsOwner } from "./picking.mjs";

/**
 * Fill the Apply area from the rows' results: Apply (with Undo all beside it once some are given), else the line of
 * what was given; and what failed.
 * @param {{ ready: object[], done: object[], failed: string[], pends: boolean }} rows
 */
export function fillApply(card, { ready, done, failed, pends }) {
  const { damage, effects, html, host } = card;
  const may = (!!damage && appliesDamage()) || (!!effects.length && givesEffects());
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
  for ( const name of failed ) apply.append(element("p", "steady-rolls-failed", { textContent: format("STEADY_ROLLS.Apply.Failed", { name }) }));
}

/* -------------------------------------------- */
/*  Roll                                        */
/* -------------------------------------------- */

/** Wire a save card's Roll: whom it rolls for, shown on hover as Apply does (read then: they follow the selection). */
export function showRoll(button, card) {
  showSubjects(button, card.host);
  pointsAt(button, card, () => pick(card.host).rolls.flatMap(t => [t.document.uuid, t.actor.uuid]));
}

/** Show whom the Roll button rolls for ("Roll for Krusk, Goblin"); hide it with no one. */
function showSubjects(button, host) {
  const names = pick(host).rolls.map(subject => subject.name);
  button.querySelector(".steady-rolls-for").textContent = names.length ? format("STEADY_ROLLS.Save.RollFor", { names: fewNames(names) }) : "";
  button.dataset.steadyRollsLabel ??= button.ariaLabel ?? "";
  button.ariaLabel = names.length ? `${button.dataset.steadyRollsLabel}: ${names.join(", ")}` : button.dataset.steadyRollsLabel;
  button.closest(".steady-rolls-save-roll").hidden = !names.length;
}

/* -------------------------------------------- */
/*  Add                                         */
/* -------------------------------------------- */

/** Wire the Add icon: whom it adds, highlighted on hover. */
export function showAdd(button, card) {
  const list = () => card.html.querySelector(".steady-rolls-targets");
  showNewcomers(button, list(), card.host);
  button.addEventListener("click", () => addNewcomers(card, button));
  pointsAt(button, card, () => pick(card.host, list()).tokens.map(token => token.document.uuid));
}

/**
 * Update the Add icon: whom it adds, or (disabled) why no one, in its tooltip; hidden with no one to add, or while the
 * Roll button covers the selection.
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

async function addNewcomers(card, button) {
  const { tokens } = pick(card.host, card.html.querySelector(".steady-rolls-targets"));
  if ( !tokens.length ) return;
  button.disabled = true;
  await attempt("add the targets", () => inTurn(card.owner.id, () => addTargets(card.owner, tokens)));
  if ( button.isConnected ) showNewcomers(button, card.html.querySelector(".steady-rolls-targets"), card.host);
}

/* -------------------------------------------- */
/*  Following the selection                     */
/* -------------------------------------------- */

/** controlToken and targetToken hooks: every foot's Roll and Add follow the selection. */
export function refreshFeet() {
  for ( const foot of document.querySelectorAll(".steady-rolls-foot") ) {
    const message = foot.closest("[data-message-id]");
    const host = game.messages.get(message?.dataset.messageId);
    if ( !host ) continue;
    const roll = foot.querySelector(".steady-rolls-save-roll button");
    if ( roll ) showSubjects(roll, host);
    const add = foot.querySelector(".steady-rolls-adds button");
    if ( add ) showNewcomers(add, message.querySelector(".steady-rolls-targets"), host);
  }
}
