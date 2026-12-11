/**
 * Rebuild a roll after the fact (mode switch, reroll) keeping its dice: each new die is fed its
 * source die's results, and unused results are kept as spares so switching can't fish for a better die.
 * Dice are matched by identity (source tag + copy), not value; untrackable dice block a rebuild.
 */
import { DAMAGE_TYPES, MODULE_ID, inTurn, memoOf, ownIn } from "./common.mjs";
import { changesDeath, deathChange } from "./death.mjs";
import { diceSoNiceHides, isPlaying, isRolling, throwDice } from "./dice.mjs";
import { changesInitiative, initiativeChange } from "./initiative.mjs";

/** Term option holding a damage die's position in the formula before critical scaling. */
const SOURCE = "steadyRollsSource";

/** A queued result to roll anew instead of reusing. */
const FRESH = Symbol("fresh");

const changing = new Set();

/* -------------------------------------------- */
/*  Dice identity                               */
/* -------------------------------------------- */

/** A roll's dice in evaluation order, or null if any dice cannot be tracked. */
export function diceOf(roll) {
  const { DiceTerm, ParentheticalTerm, PoolTerm, FunctionTerm } = foundry.dice.terms;
  const dice = [];
  const visit = terms => terms.every(term => {
    if ( term instanceof DiceTerm ) {
      const random = [term._number, term._faces].some(r => (r instanceof Roll) && !r.isDeterministic);
      if ( !random ) dice.push(term);
      return !random;
    }
    if ( term instanceof ParentheticalTerm ) return visit((term.roll ??= Roll.create(term.term)).terms);
    if ( (term instanceof PoolTerm) || (term instanceof FunctionTerm) ) return term.isDeterministic;
    return true;
  });
  return visit(roll.terms) ? dice : null;
}

/** Each die with its identity: source and copy number ("0#0" for the first copy of source 0). */
export function keyed(dice) {
  const copies = {};
  return dice.map((die, index) => {
    const source = die.options?.[SOURCE] ?? `u${index}`;
    copies[source] = (copies[source] ?? -1) + 1;
    return { die, key: `${source}#${copies[source]}` };
  });
}

/** How many of a die's results are first rolls; the rest are its rerolls and explosions. */
function firstCount(die) {
  return Number.isInteger(die.number) ? Math.abs(die.number) : die.results.length;
}

export function dieOf(roll, key) {
  return keyed(diceOf(roll) ?? []).find(k => k.key === key)?.die;
}

export function resultAt(roll, key, index) {
  return dieOf(roll, key)?.results[index];
}

/**
 * How a message's rolls can be rebuilt. Not once their result can't follow (a resisted or concluded
 * save, a death save another came after, an initiative the tracker no longer holds), nor damage
 * with untagged dice.
 * @returns {"d20"|"damage"|null}
 */
export function rebuildKind(message) {
  if ( !message.rolls.length ) return null;
  if ( ["attack", "check", "save"].includes(message.type) ) {
    if ( message.getFlag("core", "initiativeRoll") && !changesInitiative(message) ) return null;
    const { type, resisted, outcome } = message.system;
    if ( (message.type === "save") && (resisted || ((type === "death") ? !changesDeath(message) : outcome)) ) return null;
    return message.rolls.every(roll => roll.validD20Roll && diceOf(roll)) ? "d20" : null;
  }
  if ( !DAMAGE_TYPES.has(message.type) ) return null;
  return message.rolls.every(roll => {
    const dice = roll.options?.[MODULE_ID]?.base && diceOf(roll);
    return dice && dice.every(die => die.options?.[SOURCE] !== undefined);
  }) ? "damage" : null;
}

/** A damage roll another module changed after it was built: kept as rolled. */
export function isFixed(message) {
  return message.rolls.some(roll => roll.options?.[MODULE_ID]?.fixed);
}

/* -------------------------------------------- */
/*  Building                                    */
/* -------------------------------------------- */

/**
 * dnd5e.postBuildRollConfig: keep a damage roll's formula before critical scaling. Later
 * listeners can still add parts, so it is checked once the roll is built.
 */
export function onPostBuildRoll(process, config) {
  if ( !process.hookNames?.includes("damage") || !config.parts?.length ) return;
  const base = Roll.replaceFormulaData(config.parts.join(" + "), config.data ?? {});
  foundry.utils.setProperty(config, `options.${MODULE_ID}.base`, base);
}

/**
 * dnd5e.postDamageRollConfiguration: tag each die with its source. If rebuilding doesn't give the
 * same formula, another module added a part late: the roll is kept as rolled (`fixed`).
 */
export function onPostDamageRollConfiguration(rolls) {
  for ( const roll of rolls ) {
    const summary = roll.options?.[MODULE_ID];
    if ( !summary?.base ) continue;
    if ( !roll.isCritical ) summary.base = roll.formula;
    const reference = buildDamage(roll, roll.isCritical);
    const dice = diceOf(roll);
    if ( !dice || (reference.formula !== roll.formula) ) {
      delete summary.base;
      summary.fixed = reference.formula !== roll.formula;
      continue;
    }
    diceOf(reference).forEach((die, i) => dice[i].options[SOURCE] = die.options[SOURCE]);
  }
}

/**
 * Bonuses added after the roll (bonuses.mjs): one term each, appended in order after what was rolled.
 * @typedef {{ id: string, sign: "+"|"-", term: string, type?: string }} Bonus  A damage bonus's type, when added to a line of its own.
 */

/** @returns {Bonus[]} */
export function bonusesOf(roll) {
  return roll?.options?.[MODULE_ID]?.bonuses ?? [];
}

/** The formula with each bonus appended; a damage bonus carries its type as a flavor ("+ 1d4[fire]"). */
function withBonuses(formula, bonuses) {
  return bonuses.reduce((sum, b) => `${sum} ${b.sign} ${b.term}${b.type ? `[${b.type}]` : ""}`, formula);
}

/**
 * Tag each dice bonus's die with its bonus, so evaluateWith keeps its results whatever else changes (a bonus
 * removed before it, a switch). They are the last dice before any the critical adds.
 */
function tagBonusDice(roll, bonuses) {
  const dice = diceOf(roll) ?? [];
  const tagged = bonuses.filter(b => /d/i.test(b.term));
  const first = dice.length - tagged.length;
  tagged.forEach((bonus, k) => { if ( dice[first + k] ) dice[first + k].options[SOURCE] = `b${bonus.id}`; });
}

/** Keep the bonuses on the roll, or drop the key without any. */
function storeBonuses(options, bonuses) {
  if ( bonuses.length ) options[MODULE_ID].bonuses = bonuses;
  else delete options[MODULE_ID].bonuses;
}

/** A damage roll rebuilt from its formula before scaling (and its bonuses), its dice tagged, then scaled by dnd5e. */
export function buildDamage(old, isCritical, bonuses = bonusesOf(old)) {
  const options = foundry.utils.deepClone(old.options);
  delete options[MODULE_ID].spare;
  delete options[MODULE_ID].fresh;
  storeBonuses(options, bonuses);
  const roll = new old.constructor(withBonuses(options[MODULE_ID].base, bonuses), old.data, {
    ...options, isCritical, configured: true, preprocessed: false
  });
  diceOf(roll)?.forEach((die, i) => die.options[SOURCE] = i);
  tagBonusDice(roll, bonuses);
  roll.options.configured = false;
  roll.configureDamage();
  // Dice added by the critical itself (its bonus damage) have no source: tag them by position.
  diceOf(roll)?.forEach((die, i) => die.options[SOURCE] ??= `c${i}`);
  return roll;
}

/**
 * A d20 roll in another mode (and with other bonuses). With bonuses, its formula is kept without them (`plain`),
 * so one can be taken out.
 */
export function buildD20(old, mode = old.options.advantageMode, bonuses = bonusesOf(old)) {
  const { ADVANTAGE, DISADVANTAGE } = CONFIG.Dice.D20Roll.ADV_MODE;
  const options = foundry.utils.deepClone(old.options);
  options[MODULE_ID] ??= {};
  const plain = options[MODULE_ID].plain ?? (bonuses.length ? old.formula : undefined);
  const roll = (plain === undefined) ? old.clone() : new old.constructor(withBonuses(plain, bonuses), old.data, options);
  roll.options = options;
  storeBonuses(options, bonuses);
  if ( bonuses.length ) options[MODULE_ID].plain = plain;
  else delete options[MODULE_ID].plain;
  Object.assign(roll.options, {
    advantageMode: mode, advantage: mode === ADVANTAGE, disadvantage: mode === DISADVANTAGE, configured: false
  });
  roll.configureModifiers();
  tagBonusDice(roll, bonuses);
  return roll;
}

export function buildSame(old) {
  return old.validD20Roll ? buildD20(old) : buildDamage(old, old.isCritical);
}

/* -------------------------------------------- */
/*  Evaluation                                  */
/* -------------------------------------------- */

/**
 * Evaluate new rolls, each die fed its old die's results, then its spares. Missing results go
 * through DiceTerm#_roll, Foundry's fulfillment point, so the user's dice configuration applies.
 * @param {Roll[]} oldRolls
 * @param {Roll[]} rolls
 * @param {object} [options]
 * @param {Record<string, Record<number, number|null>>[]} [options.replace]  Per roll, first
 *   results to replace by die identity and index: with a value, or rolled anew if null.
 * @returns {Promise<Die[]>}  The dice rolled anew, for Dice So Nice.
 */
export async function evaluateWith(oldRolls, rolls, { replace = [] } = {}) {
  const { Die } = foundry.dice.terms;
  const fresh = {};
  for ( const [i, roll] of rolls.entries() ) {
    const old = oldRolls[i];
    const queues = {};
    for ( const { die, key } of keyed(diceOf(old)) ) {
      const values = die.results.map(r => r.result);
      const count = firstCount(die);
      queues[key] = { first: values.slice(0, count), extra: values.slice(count) };
      for ( const [index, value] of Object.entries(replace[i]?.[key] ?? {}) ) {
        if ( index < count ) queues[key].first[index] = value ?? FRESH;
      }
    }
    for ( const [key, spare] of Object.entries(old.options[MODULE_ID]?.spare ?? {}) ) {
      queues[key] ??= { first: [], extra: [] };
      queues[key].first.push(...spare.first);
      queues[key].extra.push(...spare.extra);
    }
    const added = {};
    const tracked = keyed(diceOf(roll)).map(({ die, key }) => {
      const queue = queues[key] ?? { first: [], extra: [] };
      delete queues[key];
      die._roll = async (options = {}) => {
        const values = queue[(options.reroll || options.explode) ? "extra" : "first"];
        const value = values.length ? values.shift() : FRESH;
        if ( value !== FRESH ) return value;
        const result = (await Object.getPrototypeOf(die)._roll.call(die, options)) ?? die.randomFace();
        (added[key] ??= []).push(die.results.length);
        (fresh[die.faces] ??= []).push(result);
        return result;
      };
      return { key, queue };
    });
    await roll.evaluate({ allowInteractive: false });
    const spare = { ...queues };
    for ( const { key, queue } of tracked ) if ( queue.first.length || queue.extra.length ) spare[key] = queue;
    roll.options[MODULE_ID] ??= {};
    roll.options[MODULE_ID].spare = spare;
    roll.options[MODULE_ID].fresh = added;
  }
  return Object.entries(fresh).map(([faces, values]) => new Die({
    faces: Number(faces), number: values.length, results: values.map(result => ({ result, active: true }))
  }));
}

/* -------------------------------------------- */
/*  Changing                                    */
/* -------------------------------------------- */

/** Author and GM save a change themselves; the roller's owner has the active GM save it. */
export function canModify(message) {
  if ( !message.isContentVisible ) return false;
  return message.canUserModify(game.user, "update") || (ownsRoller(message, game.user) && !!game.users.activeGM);
}

/** Whether this user could change the rolls if a GM were connected to save it. */
export function waitsForGM(message) {
  return !!message.isContentVisible && !message.canUserModify(game.user, "update") && ownsRoller(message, game.user)
    && !game.users.activeGM;
}

function ownsRoller(message, user) {
  return !!message.getAssociatedActor?.()?.testUserPermission(user, "OWNER");
}

export const SAVE_ROLLS_QUERY = `${MODULE_ID}.saveRolls`;

/** CONFIG.queries: the GM saves a change of rolls made by the owner of the actor who rolled. */
/**
 * What a roll's owner may have the GM save on another's message: its rolls, the flavor advantage writes,
 * the rolling mark, and a death save's result (death.mjs deathChange).
 */
const QUERY_KEYS = new Set(["rolls", "flavor", `flags.${MODULE_ID}.rolling`, "system.deltas", "system.outcome", `flags.${MODULE_ID}.death`]);

export async function onSaveRollsQuery({ message, data }, { user }) {
  const target = game.messages.get(message);
  if ( !target || !ownsRoller(target, user) || (typeof data !== "object") || !data ) return false;
  if ( !Object.keys(data).every(key => QUERY_KEYS.has(key)) ) return false;
  if ( ("flavor" in data) && (typeof data.flavor !== "string") ) return false;
  // One change at a time per message: two owners clicking at once can't interleave.
  await inTurn(target.id, () => target.update(data));
  return true;
}

/** Not while dice roll, unless this client throws them. */
export function canChange(message) {
  return canModify(message) && (!isRolling(message) || isPlaying(message));
}

/**
 * Change a message's rolls, one change at a time; dropped if another client changed them meanwhile.
 * Fires `steady-rolls.preChangeRolls(message, rolls, cause)` (false cancels) and
 * `steady-rolls.changeRolls(message, previous, cause)`, as dnd5e's roll hooks don't fire.
 * @param {ChatMessage5e} message
 * @param {"advantage"|"critical"|"reroll"|"undo"|"bonus"|"unbonus"} cause
 * @param {(rolls: Roll[]) => Promise<{ rolls: Roll[], dice: Die[], mask?: boolean }|null>} build
 *   The new rolls, their new dice, and other changes to save; null to change nothing.
 * @returns {Promise<{ message: ChatMessage5e, dice: Die[], masked: boolean }|null>}
 */
export async function changeRolls(message, cause, build) {
  if ( changing.has(message.id) || !canChange(message) ) return null;
  changing.add(message.id);
  try {
    const current = message.rolls;
    const before = JSON.stringify(current);
    const built = await build(current);
    if ( !built ) return null;
    if ( JSON.stringify(message.rolls) !== before ) {
      ui.notifications.warn("STEADY_ROLLS.Changed", { localize: true });
      return null;
    }
    const { rolls, dice, ...changes } = built;
    if ( Hooks.call(`${MODULE_ID}.preChangeRolls`, message, rolls, cause) === false ) return null;
    const saved = await save(message, rolls, dice, changes);
    Hooks.callAll(`${MODULE_ID}.changeRolls`, message, current, cause);
    return saved;
  }
  finally {
    changing.delete(message.id);
  }
}

/**
 * Save the new rolls; with new dice (or `mask`) the message is masked until the dice land.
 * @returns {Promise<{ message: ChatMessage5e, dice: Die[], masked: boolean }>}
 */
async function save(message, rolls, dice, { mask = false, ...changes } = {}) {
  for ( const roll of rolls ) {
    if ( !message.rolls.includes(roll) ) continue;
    delete roll.options[MODULE_ID]?.fresh;
  }
  const masked = (mask || (dice.length > 0)) && diceSoNiceHides();
  if ( masked ) changes[`flags.${MODULE_ID}.rolling`] = game.time.serverTime;
  // A death save's result is the actor's: apply the new one.
  const death = deathChange(message, rolls[0]);
  if ( death ) Object.assign(changes, death.message);
  const initiative = initiativeChange(message, rolls[0]);
  const data = { ...changes, rolls: rolls.map(roll => roll.toJSON()) };
  if ( message.canUserModify(game.user, "update") ) await message.update(data);
  else if ( !(await game.users.activeGM?.query(SAVE_ROLLS_QUERY, { message: message.id, data })) ) {
    throw new Error("The GM did not save the change");
  }
  if ( death ) await message.getAssociatedActor()?.update(death.actor);
  // An initiative's total is its combatants'.
  for ( const [combatant, total] of initiative ?? [] ) await combatant.update({ initiative: total });
  return { message, dice, masked };
}

/** One Dice So Nice throw for every new die, then reveal the messages. */
export function throwAll(thrown) {
  const dice = thrown.flatMap(t => t.dice);
  if ( dice.length && game.dice3d ) throwDice(thrown.filter(t => t.masked || t.dice.length).map(t => t.message), dice);
}

/* -------------------------------------------- */
/*  Breakdown                                   */
/* -------------------------------------------- */

/** A message's breakdowns inside `root`, without those of rolls folded into it. */
export function breakdownsOf(root, summary) {
  return ownIn(root, ".roll-breakdown", summary);
}

/**
 * Copies of the rolls with each result replaced by a code, laid out as dnd5e's breakdown. Cached
 * until the rolls change (Foundry makes new roll objects on any change).
 * @returns {{ where: object[], parts: object[][][] }}
 */
function layoutOf(message) {
  const memo = memoOf(message);
  if ( memo.layout?.rolls === message.rolls ) return memo.layout;
  const where = [];
  const copies = message.rolls.map((roll, i) => {
    const copy = roll.constructor.fromData(foundry.utils.deepClone(roll.toJSON()));
    for ( const { die, key } of keyed(diceOf(copy) ?? []) ) {
      const count = firstCount(die);
      die.results.forEach((result, index) => {
        result.result = -(where.length + 2); // No die rolls a negative number.
        where.push({ roll: i, key, index, first: index < count });
      });
    }
    return copy;
  });
  const parts = DAMAGE_TYPES.has(message.type)
    ? [(CONFIG.DND5E.aggregateDamageDisplay ? dnd5e.dice.aggregateDamageRolls(copies) : copies)
      .map(roll => roll.aggregateTerms().dice)]
    : copies.map(roll => roll.dice.map(die => die.getTooltipData().rolls));
  return (memo.layout = { rolls: message.rolls, where, parts });
}

/**
 * Find the breakdown item for each result. dnd5e regroups damage by type, so results are traced
 * by building the breakdown from coded copies (layoutOf).
 * @returns {{ item: HTMLElement, part: HTMLElement, roll: number, key: string, index: number, first: boolean }[]}
 */
export function locateResults(message, root, summary) {
  const { where, parts } = layoutOf(message);
  const breakdowns = breakdownsOf(root, summary);
  const found = [];
  parts.forEach((rolls, i) => {
    const sections = breakdowns[i]?.querySelectorAll(".tooltip-part:not(.constant-term)") ?? [];
    rolls.forEach((results, k) => {
      // Skip the replaced values rerolls.mjs puts back in the breakdown.
      const items = sections[k]?.querySelectorAll(".dice-rolls > li.roll:not(.steady-rolls-rerolled)") ?? [];
      results.forEach((result, j) => {
        const at = where[-Number(result.result) - 2];
        if ( at && items[j] ) found.push({ ...at, item: items[j], part: sections[k] });
      });
    });
  });
  return found;
}
