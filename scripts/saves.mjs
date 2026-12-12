/**
 * Saves on a save activity's card: a caption with the save and DC, then the target list as a save list.
 * Every roll goes through dnd5e's Save button handler, which reads the card's `evaluatedTargets`.
 */
import { rollsSaveOf, saveSight, savesAreMine } from "./access.mjs";
import { MULTIPLIERS } from "./amounts.mjs";
import { pointsAt } from "./apply.mjs";
import { attempt, dropGroup, fewNames, glyph, inTurn, isSaveCard, named, rollerOf, saveOutcome, summariesOn, targetKey } from "./common.mjs";
import { isRolling } from "./dice.mjs";
import { addTargets, pick, removedFrom, targetList } from "./list.mjs";

/** Whom the Save button rolls for (list.mjs pick). */
function candidates(card) {
  return pick(card).rolls;
}

/**
 * A card's save list: its targets, and anyone else who saved. Each row is a save rolled, a `private`
 * one (total "?", as dnd5e shows a private roll), or a target still to roll (`pending`).
 */
export function saveRows(card, summaries) {
  const shown = new Map(summaries.map(s => [s.id, s]));
  const targets = new Set(card.system.targets.map(targetKey));
  const removed = removedFrom(card);
  // A save by a target removed by hand stays in the chat, not in the list.
  const saves = card.getAssociatedRolls("save").filter(save => targets.has(rollerOf(save)) || !removed.has(rollerOf(save)));
  const rolled = new Map(saves.map(save => {
    const token = save.getAssociatedToken();
    const key = rollerOf(save);
    const rolling = isRolling(save);
    const { total, result, resisted } = saveSight(save, { rolling });
    const row = {
      key, name: token?.name ?? save.alias, img: token?.texture?.src ?? save.getAssociatedActor?.()?.img,
      target: targets.has(key), total: total ? save.rolls[0].total : null,
      outcome: rolling ? "rolling" : (resisted ? "resisted" : result)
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
      outcome: "pending", owner: rollsSaveOf(actor ?? token?.actor), mine: savesAreMine(actor ?? token?.actor)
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
 * The tokens a row's Roll is for, by card id, from click to roll. Not on the data model: an update
 * in between replaces it before dnd5e's handler reads evaluatedTargets.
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

/** Usage card of a save activity: the save list and the Save button's subjects, where dnd5e folds saves into cards. */
export function withSaveList(Base) {
  const Subclass = class extends Base {
    get #listed() {
      return summariesOn() && isSaveCard(this.parent);
    }

    /**
     * dnd5e's outcomes by token, plus by actor for a save rolled without one (an actor off the scene), as its row is keyed.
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
     * The save as a caption, the save list and the Save button; the button and saves leave dnd5e's rows.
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
        caption: {
          icon: "fa-shield-heart",
          // "Save · Constitution · DC 15", as every caption (modes.mjs titleFrom); too long, they shorten (fitAbilities).
          label: game.i18n.localize("STEADY_ROLLS.Title.save"),
          tooltip: game.i18n.format("DND5E.SavePromptTitle", { ability: abilities.join(" / ") }),
          // Replaces the damage's "On Save" line, which CSS hides.
          context: [
            abilities.map(a => game.i18n.localize(a)).join(" / "),
            dc ? `${game.i18n.localize("DND5E.AbbreviationDC")} ${dc}` : null
          ].filter(Boolean).join(" · ") || null,
          abilities: keys.join(",") || null,
          onSave: onSaveOf(activity)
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
      if ( !button ) return;
      showSubjects(button, this.parent);
      // Pointed at, it shows whom it rolls for, as Apply does: they follow the selection, so read when pointed at.
      pointsAt(button, { host: this.parent, html: element }, () => candidates(this.parent).flatMap(t => [t.document.uuid, t.actor.uuid]));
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
      // The button Foundry's context menu was opened on; none: dnd5e's own options.
      const key = ui.context?.target?.dataset?.steadyRollsSave;
      return options.map(option => ({ ...option, onClick: (event, group) => {
        if ( key ) return rollFor(this.parent, [key], () => option.onClick(event, group));
        if ( this.#canRoll() ) return option.onClick(event, group);
      } }));
    }

    /** Whether the Save button has anyone to roll for; warns if not. */
    #canRoll() {
      if ( candidates(this.parent).length ) return true;
      // Otherwise dnd5e would roll for the character, even without a token on the scene.
      ui.notifications.warn("DND5E.ActionWarningNoToken", { localize: true });
      return false;
    }
  };
  return named(Subclass, Base);
}

/**
 * Swap a clicked Roll for the rolling die at once, so nothing moves when the save arrives;
 * back to Roll if none does (dialog cancelled).
 */
function rollingFrom(button, rolled) {
  if ( !button.isConnected ) return rolled;
  const label = Array.from(button.childNodes);
  button.setAttribute("aria-busy", "true");
  button.replaceChildren(glyph("rolling"));
  return Promise.resolve(rolled).finally(() => {
    if ( !button.isConnected ) return;
    button.removeAttribute("aria-busy");
    button.replaceChildren(...label);
  });
}

/** What a success still takes, as dnd5e names it ("Half Damage"); null without damage. */
/** What a success takes, as the multiplier group's icon for it, named on hover ("On Save: Half Damage"). */
const ON_SAVE = { none: "0", half: "0.5", full: "1" };
function onSaveOf(activity) {
  const onSave = activity?.damage?.parts?.length ? activity.damage.onSave : null;
  const icon = MULTIPLIERS[ON_SAVE[onSave]]?.icon;
  if ( !icon ) return null;
  const what = game.i18n.localize(`DND5E.SAVE.FIELDS.damage.onSave.${onSave.capitalize()}`);
  return { icon, label: `${game.i18n.localize("DND5E.SAVE.OnSave")}: ${what}` };
}

/** The Save button's label for screen readers and tooltip: the ability, if only one. */
function saveLabel(activity) {
  const abilities = activity?.save?.ability ?? new Set();
  const ability = (abilities.size === 1) ? CONFIG.DND5E.abilities[abilities.first()]?.label : null;
  return ability ? game.i18n.format("STEADY_ROLLS.Save.RollAbility", { ability }) : game.i18n.localize("STEADY_ROLLS.Save.Roll");
}

/** Show whom the Save button rolls for ("Roll for Krusk, Goblin"); hide it with no one. */
function showSubjects(button, card) {
  const names = candidates(card).map(subject => subject.name);
  button.querySelector(".steady-rolls-for").textContent = names.length ? game.i18n.format("STEADY_ROLLS.Save.RollFor", { names: fewNames(names) }) : "";
  button.dataset.steadyRollsLabel ??= button.ariaLabel ?? "";
  button.ariaLabel = names.length ? `${button.dataset.steadyRollsLabel}: ${names.join(", ")}` : button.dataset.steadyRollsLabel;
  button.closest(".steady-rolls-save-roll").hidden = !names.length;
}

/** controlToken: the Save buttons follow the selection. */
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

/** createChatMessage and deleteChatMessage: savers join the card's targets, one at a time so none is lost. */
export function onSaveCardRoll(message, { made = false } = {}) {
  const card = message.system?.origin;
  if ( (message.type !== "save") || !isSaveCard(card) ) return;
  return attempt("join the save list", () => inTurn(card.id, () => join(card, made ? message : null)));
}

/** A card's savers become its targets, except those removed by hand, unless they save again (`saved`). */
async function join(card, saved) {
  if ( !game.messages.has(card.id) || !writesFor(card) ) return;
  const again = saved?.getAssociatedToken();
  if ( again ) await addTargets(card, [again]);
  return addTargets(card, card.getAssociatedRolls("save").map(m => m.getAssociatedToken()).filter(Boolean), { joining: true });
}
