/**
 * The row under a target list. Add first, fixed: an icon, disabled with no one to add, counting whom it would add; alone in the row (nothing else to do), the whole row naming them. Add is the only control following the
 * canvas (refreshFeet). The rest of the row acts on the card, each part only with someone to act on: on a save card
 * Roll (every save this user still has to roll), Apply (every row's), and once this user has nothing left to give and
 * no save waits, Undo for whom this user gave to.
 */
import { appliesDamage, editsTargets, givesEffects } from "./access.mjs";
import { applyButton, pointsAt, stopPointing, undoMineButton } from "./apply.mjs";
import { attempt, element, format, inTurn, localize, namesLabel, whileBusy } from "./common.mjs";
import { addTargets, pick, targetsOwner } from "./picking.mjs";

/**
 * Fill the Apply area from the rows' results: Apply while this user has something to give; once nothing is left and
 * no save waits, Undo for whom this user gave to (mid-way, a row's amount undoes it); and what failed.
 * @param {{ ready: object[], mine: object[], failed: string[], pends: boolean, waits: boolean }} rows
 *   `pends`: damage still to roll; `waits`: saves still to roll.
 */
export function fillApply(card, { ready, mine, failed, pends, waits }) {
  const { damage, effects, html, host } = card;
  const may = (!!damage && appliesDamage()) || (!!effects.length && givesEffects());
  const apply = html.querySelector(".steady-rolls-apply");
  stopPointing(host);
  apply.replaceChildren();
  const ended = !ready.length && !waits && !!mine.length;
  // A card that gave no one anything shows nothing here.
  apply.hidden = pends || !may || !(ready.length || ended || failed.length);
  if ( !apply.hidden ) {
    if ( ready.length ) apply.append(applyButton(card, ready));
    else if ( ended ) apply.append(undoMineButton(card, mine));
    for ( const name of failed ) apply.append(element("p", "steady-rolls-failed", { textContent: format("STEADY_ROLLS.Apply.Failed", { name }) }));
  }
  fitAdd(apply.parentElement);
}

/* -------------------------------------------- */
/*  Roll                                        */
/* -------------------------------------------- */

/** A save card's Roll: whom it rolls for ("Roll for Krusk, Goblin"), shown on hover as Apply does; hidden with no one. */
export function showRoll(button, card) {
  const rolls = pick(card.host).rolls;
  const names = rolls.map(token => token.name);
  button.querySelectorAll(":scope > :is(.steady-rolls-for, .steady-rolls-count)").forEach(node => node.remove());
  button.append(...namesLabel("STEADY_ROLLS.Save.RollFor", names));
  button.dataset.steadyRollsLabel ??= button.ariaLabel ?? "";
  button.ariaLabel = names.length ? `${button.dataset.steadyRollsLabel}: ${names.join(", ")}` : button.dataset.steadyRollsLabel;
  button.closest(".steady-rolls-save-roll").hidden = !names.length;
  pointsAt(button, card, rolls.flatMap(token => [token.document.uuid, token.actor.uuid]));
  fitAdd(button.closest(".steady-rolls-foot"));
}

/* -------------------------------------------- */
/*  Add                                         */
/* -------------------------------------------- */

/** Whom each Add button would add, by name, for fitAdd. */
const newcomers = new WeakMap();

/** Wire the Add button: whom it adds, highlighted on hover. */
export function showAdd(button, card) {
  const list = () => card.html.querySelector(".steady-rolls-targets");
  showNewcomers(button, list(), card.host);
  button.addEventListener("click", () => addNewcomers(card, button));
  pointsAt(button, card, () => pick(card.host, list()).tokens.map(token => token.document.uuid));
}

/** Update Add: whom it adds, or (disabled) why no one, in its tooltip; shown to whoever may change the targets. */
function showNewcomers(button, list, host) {
  const { tokens, reason, names = [] } = pick(host, list);
  const all = tokens.map(token => token.name);
  const why = who => format(`STEADY_ROLLS.Targets.${reason}`, { names: who });
  button.disabled = !all.length;
  button.ariaLabel = `${localize("STEADY_ROLLS.Targets.Add")}: ${all.length ? all.join(", ") : why(names.join(", "))}`;
  button.dataset.tooltip = button.ariaLabel;
  button.closest(".steady-rolls-adds").hidden = !editsTargets(targetsOwner(host));
  newcomers.set(button, all);
  fitAdd(button.closest(".steady-rolls-foot"));
}

/**
 * Lay Add out: alone in the row, the whole row, naming whom it adds ("Add Krusk, Zanna"), or just "Add to the
 * targets" when disabled; else its icon, with a dot counting them.
 */
function fitAdd(foot) {
  const button = foot?.querySelector(":scope > .steady-rolls-adds > button");
  if ( !button ) return;
  const names = newcomers.get(button) ?? [];
  const wide = !foot.querySelector(":scope > :not(.steady-rolls-adds, [hidden])");
  button.parentElement.toggleAttribute("data-steady-rolls-wide", wide);
  button.querySelectorAll(":scope > :is(.steady-rolls-for, .steady-rolls-count, .steady-rolls-add-count)").forEach(node => node.remove());
  if ( wide ) {
    button.append(...(names.length ? namesLabel("STEADY_ROLLS.Targets.AddNames", names)
      : [element("span", "steady-rolls-for", { textContent: localize("STEADY_ROLLS.Targets.Add") })]));
  }
  else if ( names.length ) {
    // A round dot holds two characters at most; the tooltip names them all.
    const count = element("span", "steady-rolls-add-count", { textContent: (names.length > 9) ? "9+" : String(names.length) });
    count.setAttribute("aria-hidden", "true");
    count.toggleAttribute("data-steady-rolls-wide", names.length > 9);
    button.append(count);
  }
}

async function addNewcomers(card, button) {
  const { tokens } = pick(card.host, card.html.querySelector(".steady-rolls-targets"));
  if ( !tokens.length ) return;
  await whileBusy(button, () => attempt("add the targets", () => inTurn(card.owner.id, () => addTargets(card.owner, tokens))));
  if ( button.isConnected ) showNewcomers(button, card.html.querySelector(".steady-rolls-targets"), card.host);
}

/* -------------------------------------------- */
/*  Following the selection                     */
/* -------------------------------------------- */

/** controlToken and targetToken hooks: every Add follows the selection. */
export function refreshFeet() {
  for ( const button of document.querySelectorAll(".steady-rolls-foot > .steady-rolls-adds > button") ) {
    const message = button.closest("[data-message-id]");
    const host = game.messages.get(message?.dataset.messageId);
    if ( host ) showNewcomers(button, message.querySelector(".steady-rolls-targets"), host);
  }
}
