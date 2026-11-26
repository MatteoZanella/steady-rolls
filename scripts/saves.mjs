/**
 * Saves on a save activity's card: the save and its DC as a caption after the card's rolls, then
 * the card's target list (list.mjs), which here is the save list:
 * - a row per target and per save rolled, by name: the save, a total "?" for one this user can't
 *   see, or, for a target still to roll, a Roll button for its owner;
 * - the card's Save button, "Roll for …", rolls for the user's tokens (targeted, else selected,
 *   else its character's: list.mjs pick) that it rolls for (access.mjs rollsFor), still to save:
 *   listed, or not yet (they join with their save); hidden without one;
 * - its Add button only adds, without a roll: anyone else's (list.mjs pick).
 * Every roll goes through dnd5e's own Save button handler, which reads the card's
 * `evaluatedTargets`.
 * A token that saves without being targeted joins the card's targets (written by the active GM,
 * or the card's author without one).
 */
import { rollsSaveOf, saveSight } from "./access.mjs";
import { attempt, dropGroup, fewNames, inTurn, isSaveCard, named, rollerOf, saveOutcome, summariesOn, targetKey } from "./common.mjs";
import { isRolling } from "./dice.mjs";
import { addTargets, pick, removedFrom, targetList } from "./list.mjs";
import { abbreviation } from "./modes.mjs";

/** Whom the Save button rolls for (list.mjs pick). */
function candidates(card) {
  return pick(card).rolls;
}

/**
 * A card's save list, by name: its targets, and anyone else who saved. Each row is a save rolled
 * (its summary), a save this user can't see (`private`: its total shown as "?", as dnd5e shows a
 * private roll's), or a target still to roll (`pending`, and whether this user can roll for it).
 * Every row has its key, name and token image; `target` if it is a target. A save rolled also has
 * what a pill shows of it (list.mjs): `rolling`; once landed, its `total` if this user sees it, and
 * its `result` ("success", "failure") if dnd5e lets this user know it.
 */
export function saveRows(card, summaries) {
  const shown = new Map(summaries.map(s => [s.id, s]));
  const targets = new Set(card.system.targets.map(targetKey));
  const removed = removedFrom(card);
  // A save by a target removed by hand isn't listed (it stays in the chat).
  const saves = card.getAssociatedRolls("save").filter(save => targets.has(rollerOf(save)) || !removed.has(rollerOf(save)));
  const rolled = new Map(saves.map(save => {
    const token = save.getAssociatedToken();
    const key = rollerOf(save);
    const rolling = isRolling(save);
    // What this user knows of it (access.mjs): its total, its success or failure, Legendary Resistance.
    const { total, result, resisted } = saveSight(save, { rolling });
    const row = {
      key, name: token?.name ?? save.alias, img: token?.texture?.src ?? save.getAssociatedActor?.()?.img,
      target: targets.has(key), rolling, total: total ? save.rolls[0].total : null, result, resisted
    };
    return [row.key, shown.has(save.id) ? { ...shown.get(save.id), ...row } : { ...row, private: true }];
  }));
  const { TargetsField } = dnd5e.dataModels.chatMessage.fields;
  const pending = card.system.targets.flatMap(descriptor => {
    const key = targetKey(descriptor);
    if ( rolled.has(key) ) return [];
    const { actor, token } = TargetsField.resolve(descriptor);
    return [{
      key, name: token?.name ?? descriptor.name, img: descriptor.img, target: true,
      pending: true, owner: rollsSaveOf(actor ?? token?.actor)
    }];
  });
  return [...rolled.values(), ...pending].sort((a, b) => a.name.localeCompare(b.name, game.i18n.lang));
}

/** The token or actor a key stands for, as dnd5e's handler takes it. */
function subjectOf(key) {
  const document = fromUuidSync(key, { strict: false });
  return document?.object ?? document ?? null;
}

/**
 * The tokens a row's Roll rolls for, by card id and token key, from its click until its roll is
 * made: by id, not on the card's data model, which an update in between (another adding a target,
 * a save joining) replaces, and which dnd5e's handler reads (evaluatedTargets).
 */
const pinned = new Map();

/** Roll (`roll`) a card's save for these keys only; an empty list rolls as the Save button. */
async function rollFor(card, keys, roll) {
  if ( !keys.length ) return roll();
  pinned.set(card.id, keys);
  try { return await roll(); }
  finally { pinned.delete(card.id); }
}

/** Saves' outcomes already keyed by actor as well (withSaveList#outcomes). */
const keyed = new WeakSet();

/**
 * Usage card of a save activity: the save list and the Save button's own subjects. Only where
 * dnd5e folds saves into their card: otherwise its card is dnd5e's.
 */
export function withSaveList(Base) {
  const Subclass = class extends Base {
    /** Whether this card shows the save list. */
    get #listed() {
      return summariesOn() && isSaveCard(this.parent);
    }

    /**
     * dnd5e's outcomes, by token, and here also by actor for a save rolled without one (an actor
     * off the scene), as its row is keyed: so its effects and its damage follow its save too.
     * @inheritDoc
     */
    get outcomes() {
      const outcomes = super.outcomes;
      if ( !isSaveCard(this.parent) || keyed.has(outcomes) ) return outcomes;
      keyed.add(outcomes); // dnd5e caches them until reset: a save made, changed or deleted.
      const saves = this.parent.getAssociatedRolls("save").toSorted((a, b) => a.timestamp - b.timestamp);
      for ( const save of saves ) {
        if ( save.getAssociatedToken() || !(save.rolls[0] instanceof CONFIG.Dice.D20Roll) ) continue;
        const outcome = saveOutcome(save);
        if ( outcome ) outcomes.set(rollerOf(save), outcome);
      }
      return outcomes;
    }

    /** @inheritDoc */
    get evaluatedTargets() {
      if ( !this.#listed ) return super.evaluatedTargets;
      const keys = pinned.get(this.parent.id);
      if ( keys ) return keys.map(subjectOf).filter(Boolean);
      return candidates(this.parent);
    }

    /**
     * The save as a caption (which, and its DC if this user may know), the save list (saves
     * rolled, targets still to roll) and the Save button with whom it rolls for. The button and
     * the save leave dnd5e's rows.
     * @inheritDoc
     */
    async _prepareContext(options) {
      const context = await super._prepareContext(options);
      if ( !this.#listed || context.content ) return context;
      const isSave = s => game.messages.get(s.id)?.type === "save";
      const activity = this.parent.getAssociatedActivity();
      const keys = Array.from(activity.save?.ability ?? []);
      const abilities = keys.map(a => CONFIG.DND5E.abilities[a]?.label).filter(Boolean);
      const dc = this.parent.shouldDisplayChallenge ? activity.save?.dc?.value : null;
      context.targetList = {
        ...targetList(this.parent, saveRows(this.parent, context.summaries?.filter(isSave) ?? [])),
        // The list's caption is the save, as a save's own caption: which, short, and its DC if this user may know.
        caption: {
          icon: "fa-shield-heart",
          // One ability by its full name ("Constitution save"); several, short ("Str / Dex save").
          label: game.i18n.format("STEADY_ROLLS.Title.save", { ability: (keys.length === 1) ? (abilities[0] ?? "") : keys.map(abbreviation).filter(Boolean).join(" / ") }),
          tooltip: game.i18n.format("DND5E.SavePromptTitle", { ability: abilities.join(" / ") }),
          // Its DC, and what a success still takes (dnd5e's damage on save), in place of the damage's "On Save" line (CSS).
          context: [dc ? `${game.i18n.localize("DND5E.AbbreviationDC")} ${dc}` : null, onSaveLabel(activity)].filter(Boolean).join(" · ") || null
        },
        saveButtons: context.buttonGroups?.rollSave?.entries ?? [],
        saveLabel: saveLabel(activity)
      };
      context.summaries = context.summaries?.filter(s => !isSave(s));
      delete context.rows?.rollSave;
      dropGroup(context, "rollSave");
      return context;
    }

    /** @inheritDoc */
    _onRender(element, options) {
      super._onRender(element, options);
      if ( !this.#listed ) return;
      const button = element.querySelector(".steady-rolls-save-roll button");
      if ( button ) showSubjects(button, this.parent);
    }

    /** @inheritDoc */
    _onClickAction(event, target) {
      if ( this.#listed && (target.dataset.action === "rollSave") ) {
        const key = target.dataset.steadyRollsSave;
        if ( key ) return rollingFrom(target, rollFor(this.parent, [key], () => super._onClickAction(event, target)));
        if ( !this.#canRoll() ) return;
      }
      return super._onClickAction(event, target);
    }

    /** @inheritDoc */
    _getButtonGroupContextOptions() {
      const options = super._getButtonGroupContextOptions();
      if ( !this.#listed ) return options;
      // The group's button, as Foundry's context menu holds it (its target; none: dnd5e's own options).
      const key = ui.context?.target?.dataset?.steadyRollsSave;
      return options.map(option => ({ ...option, onClick: (event, group) => {
        if ( key ) return rollFor(this.parent, [key], () => option.onClick(event, group));
        if ( this.#canRoll() ) return option.onClick(event, group);
      } }));
    }

    /** Whether the Save button has anyone to roll for; if not, say so. */
    #canRoll() {
      if ( candidates(this.parent).length ) return true;
      // dnd5e would roll for the character, even without a token on the scene.
      ui.notifications.warn("DND5E.ActionWarningNoToken", { localize: true });
      return false;
    }
  };
  return named(Subclass, Base);
}

/**
 * A row's Roll, clicked: at once the die the save shows while its dice roll, in its place (the
 * row's middle), so nothing moves when the save arrives; back to Roll if none does (a dialog
 * cancelled). The card is drawn again with the save.
 */
function rollingFrom(button, rolled) {
  if ( !button.isConnected ) return rolled;
  const label = Array.from(button.childNodes);
  button.setAttribute("aria-busy", "true");
  button.replaceChildren(Object.assign(document.createElement("i"), { className: "fa-regular fa-dice-d20", inert: true }));
  return Promise.resolve(rolled).finally(() => {
    if ( !button.isConnected ) return;
    button.removeAttribute("aria-busy");
    button.replaceChildren(...label);
  });
}

/** What a success still takes, as dnd5e names it ("Half Damage"), for a save with damage; null otherwise. */
function onSaveLabel(activity) {
  const onSave = activity?.damage?.parts?.length ? activity.damage.onSave : null;
  return onSave ? game.i18n.localize(`DND5E.SAVE.FIELDS.damage.onSave.${onSave.capitalize()}`) : null;
}

/** The Save button's label, for screen readers and its tooltip: the ability, if only one. */
function saveLabel(activity) {
  const abilities = activity?.save?.ability ?? new Set();
  const ability = (abilities.size === 1) ? CONFIG.DND5E.abilities[abilities.first()]?.label : null;
  return ability ? game.i18n.format("STEADY_ROLLS.Save.RollAbility", { ability }) : game.i18n.localize("STEADY_ROLLS.Save.Roll");
}

/** The Save button says whom it rolls for ("Roll for Krusk, Goblin"); with no one, it isn't there. */
function showSubjects(button, card) {
  const names = candidates(card).map(subject => subject.name);
  button.querySelector(".steady-rolls-for").textContent = names.length ? game.i18n.format("STEADY_ROLLS.Save.RollFor", { names: fewNames(names) }) : "";
  button.dataset.steadyRollsLabel ??= button.ariaLabel ?? "";
  button.ariaLabel = names.length ? `${button.dataset.steadyRollsLabel}: ${names.join(", ")}` : button.dataset.steadyRollsLabel;
  button.closest(".steady-rolls-save-roll").hidden = !names.length;
}

/** controlToken: the Save buttons' subjects follow the selection. */
export function refreshSaveSubjects() {
  for ( const button of document.querySelectorAll(".steady-rolls-save-roll button") ) {
    const card = game.messages.get(button.closest("[data-message-id]")?.dataset.messageId);
    if ( card ) showSubjects(button, card);
  }
}

/* -------------------------------------------- */
/*  Joining                                     */
/* -------------------------------------------- */

/** Whether this client writes a card's shared changes: the active GM, or its author without one. */
function writesFor(card) {
  const gm = game.users.activeGM;
  return gm ? gm.isSelf : !!card.author?.isSelf;
}

/**
 * createChatMessage and deleteChatMessage, for saves on a save card: see the module's doc. Saves
 * made together join one after another, none lost.
 */
export function onSaveCardRoll(message, { made = false } = {}) {
  const card = message.system?.origin;
  if ( (message.type !== "save") || !isSaveCard(card) ) return;
  return attempt("join the save list", () => inTurn(card.id, () => join(card, made ? message : null)));
}

/**
 * A card's savers become its targets, but those removed by hand; one that saves again (`saved`,
 * a save just made) is back.
 */
async function join(card, saved) {
  if ( !game.messages.has(card.id) || !writesFor(card) ) return;
  const again = saved?.getAssociatedToken();
  if ( again ) await addTargets(card, [again]);
  return addTargets(card, card.getAssociatedRolls("save").map(m => m.getAssociatedToken()).filter(Boolean), { joining: true });
}
