/**
 * Rerolls: click a die in a breakdown to roll it again (Heroic Inspiration, Indomitable...), with
 * undo, and an info card of the module's own message type. History is kept in the roll's options.
 */
import { MODULE_ID, TEMPLATES, attempt, element, labelled } from "./common.mjs";
import { diceLanded } from "./dice.mjs";
import { abilitiesIn, replaceRoll, titleFrom, titleOf } from "./modes.mjs";
import { redraw } from "./redraw.mjs";
import { buildSame, canChange, dieOf, evaluateWith, locateResults, rebuildKind, resultAt } from "./rebuild.mjs";

export const REROLL_TYPE = `${MODULE_ID}.reroll`;

/** Dice with an image of their own in Foundry's breakdowns; others show as a d6. */
const DIE_IMAGES = new Set([4, 6, 8, 10, 12, 20]);

/** Oldest first. */
function rerollsOf(roll) {
  return roll?.options?.[MODULE_ID]?.rerolls ?? [];
}

/** A reroll, and the later rerolls of the same die, which undoing it undoes too. */
function fromReroll(roll, id) {
  const history = rerollsOf(roll);
  const at = history.findIndex(e => e.id === id);
  if ( at < 0 ) return [];
  const { key, index } = history[at];
  return history.slice(at).filter(e => (e.key === key) && (e.index === index));
}

/** Whether this user can change a roll's dice now (reroll, undo, add a bonus), per canChange and the "Change rolls" setting. */
export function canReroll(message) {
  const who = game.settings.get(MODULE_ID, "rerolls");
  if ( (who === "off") || !rebuildKind(message) || !canChange(message) ) return false;
  return game.user.isGM || (who === "owner");
}

/* -------------------------------------------- */
/*  Breakdown                                   */
/* -------------------------------------------- */

/**
 * dnd5e.renderChatMessage: show replaced values before the die that replaced them, faded as no longer counted
 * (click to go back), and make rerollable dice buttons. Values are wrapped so the die can turn under them.
 * locateResults skips the replaced values by their class.
 */
export function decorateRerolls(message, root, summary = null) {
  const allowed = canReroll(message);
  if ( !allowed && !message.rolls.some(roll => rerollsOf(roll).length) ) return;
  for ( const { item, roll, key, index, first } of locateResults(message, root, summary) ) {
    const history = rerollsOf(message.rolls[roll]).filter(e => (e.key === key) && (e.index === index));
    const replaced = history.map(entry => {
      const li = element("li", item.className);
      li.classList.remove("min", "max", "discarded", "steady-rolls-tumbling");
      li.classList.add("steady-rolls-rerolled");
      li.append(face(entry.old));
      item.before(li);
      return li;
    });
    if ( replaced.length || (allowed && first) ) item.replaceChildren(face(...item.childNodes));
    history.forEach((entry, i) => {
      if ( !allowed ) return;
      const label = game.i18n.format("STEADY_ROLLS.Reroll.GoBack", { value: entry.old });
      asButton(replaced[i], "steady-rolls-undoable", label, () => undo(message, roll, entry.id));
      previewUndo(replaced[i], [...replaced.slice(i + 1), item]);
    });
    if ( !allowed || !first ) continue;
    const label = game.i18n.localize("STEADY_ROLLS.Reroll.Action");
    asButton(item, "steady-rolls-rerollable", label, () => reroll(message, roll, key, index));
  }
}

function face(...content) {
  const span = element("span", "steady-rolls-face");
  span.append(...content.map(c => (c instanceof Node) ? c : String(c)));
  return span;
}

/** While an undo is hovered or focused, mark the values it would remove. */
function previewUndo(button, removed) {
  const show = on => () => removed.forEach(li => li.classList.toggle("steady-rolls-undoing", on));
  for ( const type of ["pointerenter", "focus"] ) button.addEventListener(type, show(true));
  for ( const type of ["pointerleave", "blur"] ) button.addEventListener(type, show(false));
}

/** Make a breakdown die a one-shot button (click, Enter or Space). */
function asButton(item, className, label, action) {
  item.classList.add(className);
  Object.assign(labelled(item, label), { role: "button", tabIndex: 0 });
  const run = event => {
    if ( (event.type === "keydown") && !["Enter", " "].includes(event.key) ) return;
    event.preventDefault();
    item.removeEventListener("click", run);
    item.removeEventListener("keydown", run);
    attempt("change the die", action);
  };
  item.addEventListener("click", run);
  item.addEventListener("keydown", run);
}

/* -------------------------------------------- */
/*  Rerolling                                   */
/* -------------------------------------------- */

/** Roll one die again, then post the info card once the dice land. */
async function reroll(message, rollIndex, key, index) {
  let entry;
  const done = await replaceRoll(message, rollIndex, "reroll", async old => {
    const result = resultAt(old, key, index);
    if ( !result ) return null;
    const roll = buildSame(old);
    const dice = await evaluateWith([old], [roll], { replace: [{ [key]: { [index]: null } }] });
    entry = {
      id: foundry.utils.randomID(), key, index,
      old: result.result, new: resultAt(roll, key, index)?.result
    };
    roll.options[MODULE_ID].rerolls = [...rerollsOf(old), entry];
    return { roll, dice };
  });
  if ( !done ) return;
  await diceLanded(message);
  const step = {
    roll: rollIndex, reroll: entry.id, key, index, faces: dieOf(done.old, key).faces, before: entry.old, after: entry.new
  };
  // The newest message is this user's card of this roll: the step joins it. Another user's (a GM may change any
  // card) would show the reroll under their name.
  const last = game.messages.contents.at(-1);
  if ( (last?.type === REROLL_TYPE) && (last.system.message === message.id) && last.isAuthor ) {
    const steps = [...stepsOf(last.system), step];
    await last.update({ "system.steps": steps, content: contentOf(message, steps) });
    return;
  }
  // The roll's speaker, not getSpeaker(), which would take a controlled token first.
  await ChatMessage.implementation.create({
    type: REROLL_TYPE, system: { message: message.id, steps: [step] }, content: contentOf(message, [step]),
    whisper: message.whisper, blind: message.blind, speaker: { ...message.speaker }
  });
}

/** A card's plain content, one line per step: shown only if the module is disabled. */
function contentOf(message, steps) {
  const label = rollLabel(message);
  return steps.map(step => game.i18n.format("STEADY_ROLLS.Reroll.Card", {
    user: game.user.name, faces: step.faces, label, old: step.before, new: step.after
  })).join("<br>");
}

/**
 * Undo a reroll and the later rerolls of the same die. Refused unless the die still shows its
 * last reroll's value (another client may have changed it).
 */
async function undo(message, rollIndex, id) {
  let refused = false;
  await replaceRoll(message, rollIndex, "undo", async old => {
    const undone = fromReroll(old, id);
    const current = undone.length ? resultAt(old, undone[0].key, undone[0].index)?.result : undefined;
    if ( !canReroll(message) || !undone.length || (current !== undone.at(-1).new) ) {
      refused = true;
      return null;
    }
    const { key, index, old: value } = undone[0];
    const roll = buildSame(old);
    const dice = await evaluateWith([old], [roll], { replace: [{ [key]: { [index]: value } }] });
    roll.options[MODULE_ID].rerolls = rerollsOf(old).filter(e => !undone.includes(e));
    return { roll, dice };
  });
  if ( refused ) ui.notifications.warn("STEADY_ROLLS.Reroll.CannotUndo", { localize: true });
}

/* -------------------------------------------- */
/*  Info card                                   */
/* -------------------------------------------- */

/**
 * A reroll card's caption: the rerolled roll's own ("Save · DEX", "Check · STR (Athletics)", "Attack · Javelin");
 * its icon says it is a reroll.
 * @returns {[string, string?]}
 */
function rollTitle(message) {
  const system = message.system ?? {};
  if ( ["check", "save"].includes(message.type) ) {
    const title = titleFrom(message.type, system);
    if ( title ) return title;
  }
  if ( message.type === "hitDie" ) return titleOf(message);
  const item = message.getAssociatedItem?.()?.name ?? null;
  const healing = message.rolls?.[0]?.options?.type in (CONFIG.DND5E.healingTypes ?? {});
  const kind = { attack: "DND5E.Attack", damage: healing ? "DND5E.Healing" : "DND5E.Damage" }[message.type];
  if ( kind ) return [game.i18n.localize(kind), item];
  return [item ?? message.flavor ?? game.i18n.localize("STEADY_ROLLS.Reroll.Title")];
}

/** The same in one line ("Save · DEX"), for the card's plain content and its icon's tooltip. */
function rollLabel(message) {
  return rollTitle(message).filter(Boolean).join(" · ");
}

/**
 * A card's steps, oldest first. A card from before chains holds one in its own fields, without its die: that is
 * looked up on the roll, so a later reroll of the same die joins its chain.
 */
function stepsOf(system) {
  if ( system.steps?.length ) return system.steps;
  if ( !system.reroll ) return [];
  const { roll, reroll, faces, before, after } = system;
  const entry = rerollsOf(system.target?.rolls[roll]).find(e => e.id === reroll);
  return [{ roll, reroll, key: entry?.key, index: entry?.index, faces, before, after }];
}

/** A die drawn with the classes Foundry's breakdowns use; a value no longer counted is drawn as disabled. */
function dieChip(faces, value, replaced) {
  const classes = ["roll", "die", `d${DIE_IMAGES.has(faces) ? faces : 6}`];
  if ( replaced ) classes.push("steady-rolls-rerolled");
  else if ( value === 1 ) classes.push("min");
  else if ( value === faces ) classes.push("max");
  return { classes: classes.join(" "), value };
}

/**
 * A card's steps as chains, one per die: its first value, then each reroll's, left to right as in the breakdown.
 * Only the value the die shows now is drawn as counted; Undo takes back the chain's latest step still on the roll.
 */
function chainsOf(steps, message) {
  const live = new Set(message?.rolls.flatMap(roll => rerollsOf(roll).map(e => e.id)) ?? []);
  const dice = new Map();
  for ( const step of steps ) {
    const id = `${step.roll}|${step.key ?? ""}|${step.index ?? ""}`;
    if ( !dice.has(id) ) dice.set(id, [[]]);
    const chains = dice.get(id);
    let chain = chains.at(-1);
    // A step taken after an undo starts from an earlier value: the undone steps it replaced leave the chain.
    // If it still doesn't follow (the die changed some other way), it starts a chain of its own.
    while ( chain.length && (chain.at(-1).after !== step.before) && !live.has(chain.at(-1).reroll) ) chain.pop();
    if ( chain.length && (chain.at(-1).after !== step.before) ) chains.push(chain = []);
    chain.push(step);
  }
  return [...dice.values()].flat().filter(chain => chain.length).map(chain => {
    const kept = chain.filter(step => live.has(step.reroll));
    const values = [chain[0].before, ...chain.map(step => step.after)];
    // The value shown now: the latest step kept, else the first value.
    const at = kept.length ? (chain.lastIndexOf(kept.at(-1)) + 1) : 0;
    const faces = chain[0].faces;
    return {
      dice: values.map((value, i) => dieChip(faces, value, i !== at)),
      undo: (kept.length && message && canReroll(message)) ? { roll: chain[0].roll, reroll: kept.at(-1).reroll } : null
    };
  });
}

/**
 * The info card's data model, a dnd5e chat message model so dnd5e renders it and dispatches Undo.
 * Built on demand: dnd5e's classes exist only once dnd5e is loaded.
 */
export function rerollCardModel() {
  const { ChatMessageDataModel } = dnd5e.dataModels.abstract;
  const { ArrayField, NumberField, SchemaField, StringField } = foundry.data.fields;
  return class RerollCardData extends ChatMessageDataModel {
    static metadata = Object.freeze(foundry.utils.mergeObject(super.metadata, {
      actions: { undo: RerollCardData.#undo },
      template: `${TEMPLATES}/reroll-card.hbs`
    }, { inplace: false }));

    /** @override */
    static defineSchema() {
      return {
        message: new StringField({ required: true, blank: false }),
        // The rerolls of one roll's dice made one after another; a new card starts when another message comes between.
        steps: new ArrayField(new SchemaField({
          roll: new NumberField({ integer: true, min: 0 }),
          reroll: new StringField(),
          key: new StringField(),
          index: new NumberField({ integer: true, min: 0 }),
          faces: new NumberField({ integer: true, positive: true }),
          before: new NumberField(),
          after: new NumberField()
        })),
        // A card from before chains: one reroll.
        roll: new NumberField({ integer: true, min: 0 }),
        reroll: new StringField(),
        faces: new NumberField({ integer: true, positive: true }),
        label: new StringField(),
        before: new NumberField(),
        after: new NumberField()
      };
    }

    /** The rerolled message, if still there. */
    get target() {
      return game.messages.get(this.message) ?? null;
    }

    /** @inheritDoc */
    async _prepareContext(options) {
      const message = this.target;
      const reroll = game.i18n.localize("STEADY_ROLLS.Reroll.Title");
      const [text, context = null] = message ? rollTitle(message) : [this.label || reroll];
      return {
        caption: {
          icon: "fa-rotate", text, context, label: [reroll, text, context].filter(Boolean).join(" · "),
          abilities: message ? abilitiesIn(message.type, message.system ?? {}) : null
        },
        chains: chainsOf(stepsOf(this), message)
      };
    }

    /** No portrait, as dnd5e's roll cards. */
    _getEnrichmentOptions() {
      return { avatar: false };
    }

    /** @inheritDoc */
    _onRender(element, options = {}) {
      super._onRender?.(element, options);
      element.classList.add("compact");
    }

    static async #undo(event, button) {
      const message = this.target;
      if ( !message ) return;
      button.disabled = true;
      await attempt("undo the reroll", () => undo(message, Number(button.dataset.roll), button.dataset.reroll));
      button.disabled = false;
    }
  };
}

/** updateChatMessage and deleteChatMessage: redraw the info cards of a roll's rerolls. */
export function refreshRerollCards(message) {
  for ( const card of game.messages ) {
    if ( (card.type === REROLL_TYPE) && (card.system.message === message.id) ) redraw(card, `its roll ${message.id} changed`);
  }
}
