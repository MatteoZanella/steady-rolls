/**
 * Dice So Nice: cards stay visible while the dice roll, with results masked until they land.
 * Public API only: the rolling client marks the roll `rolling`; every client tells Dice So
 * Nice to skip marked rolls (`diceSoNiceMessagePreProcess`); the rolling client plays the
 * dice everywhere (`animateRoll`), then clears the mark, which re-renders the cards.
 * "Always" automatic damage is thrown together with its attack.
 */
import { MODULE_ID, attempt, hasDamage, isUsage, memoOf, ownIn } from "./common.mjs";
import { fastForward } from "./settings.mjs";
import { SAVE_ROLLS_QUERY } from "./rebuild.mjs";
import { redraw } from "./redraw.mjs";

/** Rolls masked while their dice roll. Recharges are left out: their flavor tells the result. */
const MASKED_TYPES = new Set(["attack", "check", "save", "damage", "healing", "generic", "hitDie", "hitPoints"]);

/** Marks older than this are ignored, in case the rolling client left mid-roll. */
const MAX_AGE = 30_000;

/** Animations playing on this client, by message id. */
const playing = new Map();

/** Whether Dice So Nice holds back roll results on this client. */
export function diceSoNiceHides() {
  return !!game.dice3d && !game.settings.get("dice-so-nice", "immediatelyDisplayChatMessages");
}

/** Whether a roll's result is still masked. The mark is the server time it was set. */
export function isRolling(message) {
  const since = message?.getFlag(MODULE_ID, "rolling");
  return Number.isFinite(since) && ((game.time.serverTime - since) < MAX_AGE);
}

/** preCreateChatMessage: mark the roll, and drop the dice sound as Dice So Nice does. */
export function markRolling(message) {
  if ( !diceSoNiceHides() || !MASKED_TYPES.has(message.type) ) return;
  if ( !message.rolls.some(roll => roll.dice.length) ) return;
  message.updateSource({ [`flags.${MODULE_ID}.rolling`]: game.time.serverTime, sound: null });
}

/**
 * dnd5e.renderChatMessage: hide a message's results while its dice roll, inside `root` (its card,
 * or its summary in another card: `own`), leaving those of other rolls folded into it. After a
 * switch or a reroll (modes.mjs, rerolls.mjs), only the changed rolls are masked, and of their
 * dice only the new ones roll; otherwise every roll and die is. Its breakdown still opens (the
 * button is busy, not disabled): its modifiers show, its dice rolling tumble without their number,
 * and the totals they make are spinners.
 */
export function maskRolling(message, root, own = null) {
  const memo = memoOf(message);
  if ( !isRolling(message) ) {
    clearTimeout(memo.unmask);
    return void delete memo.unmask;
  }
  // Should its mark never be cleared (the rolling client left, no GM to clear it), drawn again once
  // it expires, revealed: never left masked until something else redraws it.
  memo.unmask ??= setTimeout(() => {
    delete memo.unmask;
    redraw(message, "its rolling mark expired");
  }, Math.max(0, MAX_AGE - (game.time.serverTime - message.getFlag(MODULE_ID, "rolling"))) + 100);
  const mine = selector => ownIn(root, selector, own);
  const buttons = mine("button.dice-roll");
  const changed = buttons.filter(b => b.matches("[data-steady-rolls-changed]"));
  for ( const button of changed.length ? changed : buttons ) {
    button.classList.remove("success", "failure", "critical", "fumble");
    button.classList.add("steady-rolls-rolling");
    button.setAttribute("aria-busy", "true");
    button.querySelector(".icons")?.replaceChildren();
    const d20 = button.querySelector(".d20die");
    if ( d20 ) {
      const dice = d20.matches(".steady-rolls-d20s") ? [...d20.children] : [d20];
      dice.forEach(d => d.classList.remove("dropped")); // Which die is kept is not known yet.
      const rolling = changed.length ? dice.filter(d => d.matches("[data-steady-rolls-new]")) : dice;
      rolling.forEach(d => {
        d.classList.add("steady-rolls-tumbling");
        delete d.dataset.steadyRollsNatural; // Its colour tells a natural 20 or 1.
      });
    }
    const total = button.querySelector(".total");
    if ( total ) total.innerHTML = `<i class="fa-solid ${d20 ? "fa-dice-d20" : "fa-dice-d6"}" inert></i>\u200b`;
  }
  for ( const pill of mine("target-pill") ) {
    pill.removeAttribute("data-hit");
    pill.removeAttribute("data-miss");
  }
  // In the breakdown, a die rolling (every die, but after a change only the new ones) tumbles
  // without its number, and its part's total is a spinner.
  const parts = changed.length ? ".roll-breakdown [data-steady-rolls-new].tooltip-part" : ".roll-breakdown .tooltip-part:not(.constant-term)";
  const dice = changed.length ? "li.roll[data-steady-rolls-new]" : "li.roll";
  for ( const part of mine(parts) ) {
    part.querySelectorAll("li.roll").forEach(li => li.classList.remove("discarded"));
    part.querySelectorAll(dice).forEach(li => {
      li.classList.remove("min", "max"); // Their colours tell the result.
      li.classList.add("steady-rolls-tumbling");
      li.textContent = "\u00a0";
    });
    const value = part.querySelector(".total .value");
    if ( value ) value.innerHTML = '<i class="fa-regular fa-dice-d20 steady-rolls-spinner" inert></i>';
  }
  // Applied damage and outcomes (death saves, resisted, recovered hit points).
  const outcomes = ["damage-application", ".deltas"];
  if ( message.type === "save" ) outcomes.push(".supplement");
  mine(outcomes.join(", ")).forEach(el => el.remove());
}

/** How long after its dice land a roll drawn again still lands (its card and summaries are drawn one after another). */
const LANDING_MS = 600;

/**
 * dnd5e.renderChatMessage: a roll seen rolling on this client, drawn once its dice land: its totals
 * land, settling in place of the spinner (CSS), so the eye goes to the result as it appears. The
 * message's memory keeps `landing`: null while seen rolling, then when it landed; gone with it.
 */
export function markLanded(message, root, own = null) {
  const memo = memoOf(message);
  if ( isRolling(message) ) return void (memo.landing = null);
  if ( memo.landing === undefined ) return;
  const at = memo.landing ?? Date.now();
  if ( (Date.now() - at) > LANDING_MS ) return void delete memo.landing;
  memo.landing = at;
  for ( const total of ownIn(root, "button.dice-roll .total", own) ) total.classList.add("steady-rolls-landed");
}

/** diceSoNiceMessagePreProcess: Steady Rolls plays the dice of marked rolls. */
export function onDiceSoNicePreProcess(messageId, interception) {
  if ( isRolling(game.messages.get(messageId)) ) interception.willTrigger3DRoll = false;
}

/** Attacks waiting to be thrown with their automatic damage, by id. */
const waiting = new Map();

/**
 * Whether this attack's dice wait for its automatic damage ("always"): only when the damage
 * has no dialog. With a dialog, the attack is thrown at once and the damage after the dialog.
 */
function joinsDamage(message) {
  // As strikes.mjs onRollAttack rolls it: only for an attack from a card (no damage comes otherwise, to release it).
  return (message.type === "attack") && isUsage(message.system?.origin) && (game.settings.get(MODULE_ID, "autoDamage") === "always")
    && fastForward("damage") && !message.getFlag(MODULE_ID, "dialog")
    && hasDamage(message.getAssociatedActivity());
}

/** createChatMessage: the rolling client throws the dice; an attack waits for its automatic damage. */
export function playDice(message) {
  if ( !message.isAuthor || !isRolling(message) || !game.dice3d ) return;
  if ( joinsDamage(message) ) {
    waiting.set(message.id, message);
    return;
  }
  const attack = waiting.get(message.getFlag(MODULE_ID, "attack"));
  if ( attack ) waiting.delete(attack.id);
  throwDice(attack ? [attack, message] : [message]);
}

/** Throw a waiting attack alone, if its damage was not rolled (e.g. a cancelled dialog). */
export function releaseDice(attack) {
  if ( waiting.delete(attack?.id) ) throwDice([attack]);
}

/**
 * One throw for several messages (all their dice, unless given), then reveal them together. A
 * message thrown again before it lands (advantage switched while its die rolls) is revealed by
 * its latest throw.
 */
export function throwDice(messages, dice = messages.flatMap(m => m.rolls.flatMap(roll => roll.dice))) {
  const latest = m => playing.get(m.id) === animation;
  const animation = (async () => {
    // Revealed even if the animation failed: a roll is never left masked.
    await attempt("animate the dice (Dice So Nice)", () => game.dice3d.animateRoll({ dice }, messages[0]));
    await attempt("reveal the roll", () => Promise.all(messages
      .filter(m => latest(m) && game.messages.has(m.id) && m.getFlag(MODULE_ID, "rolling")).map(reveal)));
  })().finally(() => messages.filter(latest).forEach(m => playing.delete(m.id)));
  for ( const m of messages ) playing.set(m.id, animation);
}

/**
 * Clear a message's mark once its dice land, for every client. An owner who changed a roll they
 * didn't make (rebuild.mjs) can't update its message: the active GM clears it, as it saved it.
 */
function reveal(message) {
  if ( message.canUserModify(game.user, "update") ) return message.unsetFlag(MODULE_ID, "rolling");
  return game.users.activeGM?.query(SAVE_ROLLS_QUERY, { message: message.id, data: { [`flags.${MODULE_ID}.rolling`]: null } });
}

/** Whether this client is throwing a message's dice now. */
export function isPlaying(message) {
  return playing.has(message?.id);
}

/** Resolves when this client's animation of a message ends (at once if none). */
export function diceLanded(message) {
  return playing.get(message?.id) ?? Promise.resolve();
}
