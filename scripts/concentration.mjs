/**
 * dnd5e's prompt cards (concentration prompts, /request) as roll boxes. A concentration save is
 * rolled with the prompt as its origin, so dnd5e folds it into the prompt instead of a second card.
 */
import { savesAreMine } from "./access.mjs";
import { TEMPLATES, attempt, format, named, summariesOn } from "./common.mjs";
import { CAPTION_ICONS, abilitiesIn, titleFrom } from "./modes.mjs";

/** Whether a prompt asks for a concentration save. */
function asksConcentration(prompt) {
  return prompt.buttons.some(button => button.type === "concentration");
}

/**
 * Save data model that shows a folded concentration save's result as on its own card.
 * dnd5e asks the origin (the GM's prompt) for displayResult, which hid it from the saving player.
 */
export function withConcentrationResult(Base) {
  const Subclass = class extends Base {
    /** @override */
    get displayResult() {
      const origin = this.origin;
      if ( (origin?.type === "prompt") && asksConcentration(origin.system) ) return this.parent.shouldDisplayChallenge;
      return super.displayResult;
    }
  };
  return named(Subclass, Base);
}

/** A prompt button's type, as the roll box it is drawn as. */
const CALL_KINDS = { concentration: "save", save: "save", check: "check", skill: "check", tool: "check" };

/** A prompt's button as its roll box (roll-call.hbs), or null when it isn't a check or a save. */
function callOf(prompt, button) {
  const concentration = button.type === "concentration";
  const kind = CALL_KINDS[button.type] ?? null;
  if ( !kind ) return null;
  const actor = prompt.broadcast ? null : prompt.parent.getAssociatedActor();
  const owner = !!actor?.isOwner;
  const dc = (prompt.parent.shouldDisplayChallenge || (concentration && owner)) ? Number(button.dc) || null : null;
  const system = { ability: button.ability, skill: button.skill, tool: button.tool, type: concentration ? "concentration" : null };
  const [text, context] = titleFrom(kind, system) ?? [];
  if ( !text ) return null;
  const dcText = dc ? `${game.i18n.localize("DND5E.AbbreviationDC")} ${dc}` : null;
  const label = [text, context, dcText].filter(Boolean).join(" · ");
  const waits = concentration && !prompt.broadcast && !owner;
  // Only for who observes the actor: the sheet shows it to them anyway.
  const bonus = (concentration && actor?.testUserPermission(game.user, "OBSERVER")) ? actor.system.attributes?.concentration?.save : null;
  const badge = Number.isFinite(bonus) ? `${bonus < 0 ? "−" : "+"}${Math.abs(bonus)}` : null;
  const later = prompt.broadcast ? game.user.isGM : !savesAreMine(actor);
  return {
    kind, later, caption: { icon: CAPTION_ICONS[kind], text, context, label, badge, abilities: abilitiesIn(kind, system) }, die: "die", dc,
    label: format("STEADY_ROLLS.Roll.Call", { roll: label }),
    waiting: waits ? format("STEADY_ROLLS.Roll.Waiting", { name: actor?.name ?? "" }) : null
  };
}

/** Prompt card data model: its rolls as roll boxes; a concentration save folds into it. */
export function withConcentrationSave(Base) {
  const roll = Base.metadata.actions.roll;

  /**
   * Rolls a concentration save with the prompt as its origin; dnd5e's own roll passes no message data.
   * @this {PromptMessageData}
   */
  async function rollFrom(event, target) {
    const button = this.buttons[Number(target.dataset.index)];
    const actor = this.parent.getAssociatedActor();
    if ( (button?.type !== "concentration") || this.broadcast || !actor ) return roll.call(this, event, target);
    const config = { event };
    if ( button.ability in CONFIG.DND5E.abilities ) config.ability = button.ability;
    if ( button.dc ) config.target = Number(button.dc);
    target.disabled = true;
    await attempt("roll the concentration save", () => actor.rollConcentration(config, {}, { data: { system: { origin: this.parent.id } } }));
    target.disabled = false;
  }

  const Subclass = class extends Base {
    static metadata = Object.freeze(foundry.utils.mergeObject(super.metadata, {
      actions: { roll: rollFrom },
      template: `${TEMPLATES}/prompt-card.hbs`
    }, { inplace: false }));

    /** @override */
    get rendersSummaries() {
      return super.rendersSummaries || (summariesOn() && asksConcentration(this));
    }

    /**
     * The saves this user can see, in place of the concentration button, with whether each can break concentration.
     * @inheritDoc
     */
    async _prepareContext(options) {
      const context = await super._prepareContext(options);
      // A concentration save made from the prompt takes its button's place.
      const saves = (asksConcentration(this) && summariesOn()) ? this.parent.getAssociatedRolls("save").filter(m => m.visible) : [];
      if ( saves.length ) context.summaries = await Promise.all(saves.map(async save => ({
        id: save.id, html: await save.system.render({ summary: true }), canBreak: save.system.canBreakConcentration
      })));
      // Checks and saves as the roll boxes they become (`calls`); dnd5e's other buttons as they are.
      const buttons = (context.buttons ?? []).map(button => {
        const call = callOf(this, this.buttons[button.index] ?? button);
        return { button, call: call && { ...call, action: button.action, index: button.index } };
      });
      const answered = saves.length ? (b => this.buttons[b.index]?.type === "concentration") : () => false;
      context.calls = buttons.filter(({ button, call }) => call && !button.hidden && !answered(button)).map(({ call }) => call);
      context.buttons = buttons.filter(({ call }) => !call).map(({ button }) => button);
      return context;
    }
  };
  return named(Subclass, Base);
}
