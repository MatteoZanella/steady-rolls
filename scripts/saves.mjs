/**
 * Saves on a save activity's card: the save and its DC as a caption after the card's rolls, then
 * the card's target list (list.mjs), which here is the save list:
 * - a row per target and per save rolled, by name: the save, a total "?" for one this user can't
 *   see, or, for a target still to roll, a Roll button for its owner;
 * - the card's Save button rolls for the user's selected tokens, or their character's token on
 *   this scene, not for the card's targets, and names them; those who already rolled are struck
 *   through and not rolled again (rerolling their dice changes a save).
 * Every roll goes through dnd5e's own Save button handler, which reads the card's
 * `evaluatedTargets`.
 * A token that saves without being targeted joins the card's targets (written by the active GM,
 * or the card's author without one).
 */
import { inTurn, isSaveCard, named, rolledOn, rollerOf, summariesOn, targetKey } from "./common.mjs";
import { addTargets, targetList } from "./list.mjs";
import { abbreviation } from "./modes.mjs";

/** A token's or actor's key on a card: the token's uuid, or the actor's without a token. */
function keyOf(subject) {
  return (subject instanceof Actor) ? subject.uuid : (subject.document ?? subject).uuid;
}

/**
 * Whom the Save button rolls for: the user's selected tokens, or their character's token on this
 * scene. A character without one rolls from its sheet: a save card's targets are tokens.
 */
function candidates() {
  const selected = canvas.tokens?.controlled.filter(t => t.actor && t.document.isOwner) ?? [];
  if ( selected.length ) return selected;
  const token = game.user.character?.getActiveTokens()[0];
  return token ? [token] : [];
}

/**
 * A card's save list, by name: its targets, and anyone else who saved. Each row is a save rolled
 * (its summary), a save this user can't see (`private`: its total shown as "?", as dnd5e shows a
 * private roll's), or a target still to roll (`pending`, and whether this user can roll for it).
 * Every row has its key, name and token image; `target` if it is a target.
 */
export function saveRows(card, summaries) {
  const shown = new Map(summaries.map(s => [s.id, s]));
  const targets = new Set(card.system.targets.map(targetKey));
  const rolled = new Map(card.getAssociatedRolls("save").map(save => {
    const token = save.getAssociatedToken();
    const key = rollerOf(save);
    const row = {
      key, name: token?.name ?? save.alias, img: token?.texture?.src ?? save.getAssociatedActor?.()?.img,
      target: targets.has(key)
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
      pending: true, owner: !!(actor ?? token?.actor)?.isOwner
    }];
  });
  return [...rolled.values(), ...pending].sort((a, b) => a.name.localeCompare(b.name, game.i18n.lang));
}

/** The token or actor a key stands for, as dnd5e's handler takes it. */
function subjectOf(key) {
  const document = fromUuidSync(key, { strict: false });
  return document?.object ?? document ?? null;
}

/** Saves' outcomes already keyed by actor as well (withSaveList#outcomes). */
const keyed = new WeakSet();

/**
 * Usage card of a save activity: the save list and the Save button's own subjects. Only where
 * dnd5e folds saves into their card: otherwise its card is dnd5e's.
 */
export function withSaveList(Base) {
  const Subclass = class extends Base {
    /** The token a row's button rolls for, set by the button that triggers the roll. */
    #only = null;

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
        const [roll] = save.rolls;
        if ( save.getAssociatedToken() || !(roll instanceof CONFIG.Dice.D20Roll) ) continue;
        const key = rollerOf(save);
        if ( roll.isSuccess || save.system.forceSuccess ) outcomes.set(key, "success");
        else if ( roll.isFailure ) outcomes.set(key, "failure");
      }
      return outcomes;
    }

    /** @inheritDoc */
    get evaluatedTargets() {
      if ( !this.#listed ) return super.evaluatedTargets;
      if ( this.#only ) return [subjectOf(this.#only)].filter(Boolean);
      const rolled = rolledOn(this.parent);
      return candidates().filter(s => !rolled.has(keyOf(s)));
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
          label: game.i18n.format("STEADY_ROLLS.Title.save", { ability: keys.map(abbreviation).filter(Boolean).join(" / ") }),
          tooltip: game.i18n.format("DND5E.SavePromptTitle", { ability: abilities.join(" / ") }),
          context: dc ? `${game.i18n.localize("DND5E.AbbreviationDC")} ${dc}` : null
        },
        saveButtons: context.buttonGroups?.rollSave?.entries ?? [],
        saveLabel: saveLabel(activity)
      };
      context.summaries = context.summaries?.filter(s => !isSave(s));
      delete context.rows?.rollSave;
      delete context.buttonGroups?.rollSave;
      if ( foundry.utils.isEmpty(context.buttonGroups) ) delete context.buttonGroups;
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
        this.#only = target.dataset.steadyRollsSave ?? null;
        if ( !this.#canRoll() ) return;
      }
      return super._onClickAction(event, target);
    }

    /** @inheritDoc */
    _getButtonGroupContextOptions() {
      const options = super._getButtonGroupContextOptions();
      if ( !this.#listed ) return options;
      const only = ui.context.target.dataset.steadyRollsSave ?? null;
      return options.map(option => ({ ...option, onClick: (event, group) => {
        this.#only = only;
        if ( this.#canRoll() ) return option.onClick(event, group);
      } }));
    }

    /** Whether the Save button has anyone to roll for; if all already rolled, say so. */
    #canRoll() {
      if ( this.#only ) return true;
      const subjects = candidates();
      if ( !subjects.length ) {
        // dnd5e would roll for the character, even without a token on the scene.
        ui.notifications.warn("DND5E.ActionWarningNoToken", { localize: true });
        return false;
      }
      const rolled = rolledOn(this.parent);
      if ( subjects.some(s => !rolled.has(keyOf(s))) ) return true;
      ui.notifications.warn("STEADY_ROLLS.Save.AllRolled", { localize: true });
      return false;
    }
  };
  return named(Subclass, Base);
}

/** The Save button's label, for screen readers and its tooltip: the ability, if only one. */
function saveLabel(activity) {
  const abilities = activity?.save?.ability ?? new Set();
  const ability = (abilities.size === 1) ? CONFIG.DND5E.abilities[abilities.first()]?.label : null;
  return ability ? game.i18n.format("STEADY_ROLLS.Save.RollAbility", { ability }) : game.i18n.localize("STEADY_ROLLS.Save.Roll");
}

/**
 * The Save button shows whom it rolls for, those who already rolled struck through; with no one
 * to roll for, a hint, and it is disabled.
 */
function showSubjects(button, card) {
  const rolled = rolledOn(card);
  const subjects = candidates();
  const names = subjects.map(subject => {
    const name = document.createElement(rolled.has(keyOf(subject)) ? "s" : "span");
    name.textContent = subject.name;
    return name;
  });
  const text = button.querySelector(".steady-rolls-for");
  if ( !names.length ) text.replaceChildren(game.i18n.localize("STEADY_ROLLS.Save.SelectTokens"));
  else text.replaceChildren(...names.flatMap((n, i) => i ? [", ", n] : [n]));
  button.disabled = !names.length || subjects.every(s => rolled.has(keyOf(s)));
  button.toggleAttribute("data-tooltip", !button.disabled); // Inactive: no tooltip either.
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
export function onSaveCardRoll(message) {
  const card = message.system?.origin;
  if ( (message.type !== "save") || !isSaveCard(card) ) return;
  return inTurn(card.id, () => join(card));
}

/** A card's savers become its targets. */
function join(card) {
  if ( !game.messages.has(card.id) || !writesFor(card) ) return;
  return addTargets(card, card.getAssociatedRolls("save").map(m => m.getAssociatedToken()).filter(Boolean));
}
