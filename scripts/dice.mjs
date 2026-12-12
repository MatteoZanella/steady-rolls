/**
 * Dice So Nice: cards stay visible while dice roll, results masked until they land. The rolling
 * client flags the message, plays the dice itself (public API only), then clears the flag.
 */
import { MODULE_ID, attempt, glyph, hasDamage, isUsage, memoOf, ownIn } from "./common.mjs";
import { fastForward } from "./settings.mjs";
import { SAVE_ROLLS_QUERY } from "./rebuild.mjs";
import { redraw } from "./redraw.mjs";

/** Recharges are left out: their flavor tells the result. */
const MASKED_TYPES = new Set(["attack", "check", "save", "damage", "healing", "generic", "hitDie", "hitPoints"]);

/** Marks older than this are ignored, in case the rolling client left mid-roll. */
const MAX_AGE = 30_000;

/**
 * This window: a user may have several open, and only the one that rolled throws the dice. Kept in the tab's
 * session storage, so a reload is still the same window and can finish what it was throwing (finishThrows).
 * Only a reload takes the stored one: a duplicated tab copies session storage, but is another window.
 */
const CLIENT = (() => {
  const key = `${MODULE_ID}.client`;
  try {
    const reloaded = performance.getEntriesByType("navigation")[0]?.type === "reload";
    const id = (reloaded && sessionStorage.getItem(key)) || foundry.utils.randomID();
    sessionStorage.setItem(key, id);
    return id;
  }
  catch {
    return foundry.utils.randomID();
  }
})();

const playing = new Map();

/** Whether Dice So Nice holds back roll results on this client. */
export function diceSoNiceHides() {
  return !!game.dice3d && !game.settings.get("dice-so-nice", "immediatelyDisplayChatMessages");
}

/** The flag holds the server time it was set, so a stale one expires. */
export function isRolling(message) {
  const since = message?.getFlag(MODULE_ID, "rolling");
  return Number.isFinite(since) && ((game.time.serverTime - since) < MAX_AGE);
}

/** preCreateChatMessage: mark the roll, and drop the dice sound as Dice So Nice does. */
export function markRolling(message) {
  if ( !diceSoNiceHides() || !MASKED_TYPES.has(message.type) ) return;
  if ( !message.rolls.some(roll => roll.dice.length) ) return;
  message.updateSource({ [`flags.${MODULE_ID}.rolling`]: game.time.serverTime, [`flags.${MODULE_ID}.thrower`]: CLIENT, sound: null });
}

/**
 * dnd5e.renderChatMessage: hide a message's results while its dice roll. After a switch or reroll
 * only the changed rolls' new dice are masked.
 */
export function maskRolling(message, root, summary = null) {
  const memo = memoOf(message);
  if ( !isRolling(message) ) {
    clearTimeout(memo.unmask);
    delete memo.unmask;
    return;
  }
  // If the flag is never cleared (the rolling client left), redraw once it expires.
  memo.unmask ??= setTimeout(() => {
    delete memo.unmask;
    redraw(message, "its rolling mark expired");
  }, Math.max(0, MAX_AGE - (game.time.serverTime - message.getFlag(MODULE_ID, "rolling"))) + 100);
  const mine = selector => ownIn(root, selector, summary);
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
    total?.replaceChildren(glyph(d20 ? "die" : "d6", { className: "steady-rolls-spinner" }), "\u200b");
  }
  for ( const pill of mine("target-pill") ) {
    pill.removeAttribute("data-hit");
    pill.removeAttribute("data-miss");
  }
  const parts = changed.length ? ".roll-breakdown [data-steady-rolls-new].tooltip-part" : ".roll-breakdown .tooltip-part:not(.constant-term)";
  const dice = changed.length ? "li.roll[data-steady-rolls-new]" : "li.roll";
  const tumble = li => {
    li.classList.remove("min", "max"); // Their colours tell the result.
    li.classList.add("steady-rolls-tumbling");
    li.textContent = "\u00a0";
  };
  // A d20's bonus dice sit in a chip among its modifiers (bonuses.mjs), out of the parts.
  mine(`.roll-breakdown .steady-rolls-modifiers .steady-rolls-bonus ${dice}`).forEach(tumble);
  for ( const part of mine(parts) ) {
    part.querySelectorAll("li.roll").forEach(li => li.classList.remove("discarded"));
    part.querySelectorAll(dice).forEach(tumble);
    const value = part.querySelector(".total .value");
    value?.replaceChildren(glyph("rolling"));
  }
  const outcomes = ["damage-application", ".deltas"];
  if ( message.type === "save" ) outcomes.push(".supplement");
  mine(outcomes.join(", ")).forEach(el => el.remove());
}

/** A card and its summaries redraw one after another, so each gets this long to land. */
const LANDING_MS = 600;

/** dnd5e.renderChatMessage: animate the totals of a roll this client saw rolling, as they land (for LANDING_MS). */
export function markLanded(message, root, summary = null) {
  const memo = memoOf(message);
  if ( isRolling(message) ) {
    memo.sawRolling = true;
    delete memo.landedAt;
    return;
  }
  if ( !memo.sawRolling ) return;
  memo.landedAt ??= Date.now();
  if ( (Date.now() - memo.landedAt) > LANDING_MS ) {
    delete memo.sawRolling;
    delete memo.landedAt;
    return;
  }
  for ( const total of ownIn(root, "button.dice-roll .total", summary) ) total.classList.add("steady-rolls-landed");
}

/** A roll's numbers, by place: its totals, its breakdown's line totals and its modifiers' sum. */
const NUMBERS = {
  total: "button.dice-roll .total",
  part: ".roll-breakdown .tooltip-part .total .value",
  sum: ".roll-breakdown .steady-rolls-sum .value"
};

/**
 * dnd5e.renderChatMessage: every number of a roll that changed since this client last drew it lands (pops in),
 * whatever changed it: dice landing, a bonus, a switch, a reroll. Not on its first draw. A card redraws a few
 * times in a row, so a change keeps landing for LANDING_MS.
 */
export function landNumbers(message, root, summary = null) {
  const drawn = memoOf(message).drawnNumbers ??= new Map();
  const time = Date.now();
  for ( const [kind, selector] of Object.entries(NUMBERS) ) {
    ownIn(root, selector, summary).forEach((node, i) => {
      const id = `${kind}${i}`;
      const text = node.textContent.trim();
      const before = drawn.get(id);
      const changed = text && before && (before.text !== text);
      const at = changed ? time : before?.at;
      drawn.set(id, { text, at });
      if ( text && at && ((time - at) < LANDING_MS) ) node.classList.add("steady-rolls-landed");
    });
  }
}

/** diceSoNiceMessagePreProcess: we play the dice of flagged rolls ourselves. */
export function onDiceSoNicePreProcess(messageId, interception) {
  if ( isRolling(game.messages.get(messageId)) ) interception.willTrigger3DRoll = false;
}

/** Attacks waiting to be thrown with their automatic damage, by id. */
const waiting = new Map();

/** Whether this attack's dice wait to be thrown with its automatic damage (no damage dialog). */
function joinsDamage(message) {
  // Must match strikes.mjs onRollAttack, or no damage ever comes to release the attack.
  return (message.type === "attack") && isUsage(message.system?.origin) && (game.settings.get(MODULE_ID, "autoDamage") === "always")
    && fastForward("damage") && !message.getFlag(MODULE_ID, "dialog")
    && hasDamage(message.getAssociatedActivity());
}

/** createChatMessage: only the window that rolled throws, or each of its author's windows would. */
export function playDice(message) {
  if ( (message.getFlag(MODULE_ID, "thrower") !== CLIENT) || !isRolling(message) || !game.dice3d ) return;
  if ( joinsDamage(message) ) {
    waiting.set(message.id, message);
    return;
  }
  const attack = waiting.get(message.getFlag(MODULE_ID, "attack"));
  if ( attack ) waiting.delete(attack.id);
  throwDice(attack ? [attack, message] : [message]);
}

/** Throw a waiting attack alone when its damage isn't coming (e.g. a cancelled dialog). */
export function releaseDice(attack) {
  if ( waiting.delete(attack?.id) ) throwDice([attack]);
}

/** One throw for several messages, then reveal them; a message thrown again is revealed by its latest throw. */
export function throwDice(messages, dice = messages.flatMap(m => m.rolls.flatMap(roll => roll.dice))) {
  const latest = m => playing.get(m.id) === animation;
  const animation = (async () => {
    // Reveal even if the animation failed.
    await attempt("animate the dice (Dice So Nice)", () => game.dice3d.animateRoll({ dice }, messages[0]));
    await attempt("reveal the roll", () => Promise.all(messages
      .filter(m => latest(m) && game.messages.has(m.id) && m.getFlag(MODULE_ID, "rolling")).map(reveal)));
  })().finally(() => messages.filter(latest).forEach(m => playing.delete(m.id)));
  for ( const m of messages ) playing.set(m.id, animation);
  return animation;
}

/** Clear the rolling flag; an actor's owner can't update another's message, so the GM does it. */
function reveal(message) {
  if ( message.canUserModify(game.user, "update") ) return message.unsetFlag(MODULE_ID, "rolling");
  return game.users.activeGM?.query(SAVE_ROLLS_QUERY, { message: message.id, data: { [`flags.${MODULE_ID}.rolling`]: null } });
}

/**
 * ready: reveal the rolls this window was throwing when it was reloaded; no one else would until their
 * mark expires (MAX_AGE), and their dice are not thrown again.
 */
export function finishThrows() {
  const mine = game.messages.filter(m => (m.getFlag(MODULE_ID, "thrower") === CLIENT) && m.getFlag(MODULE_ID, "rolling"));
  for ( const message of mine ) attempt("reveal the roll", () => reveal(message));
}

export function isPlaying(message) {
  return playing.has(message?.id);
}

/** Resolves when this client's animation of a message ends (at once if none). */
export function diceLanded(message) {
  return playing.get(message?.id) ?? Promise.resolve();
}
