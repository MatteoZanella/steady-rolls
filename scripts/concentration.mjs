/**
 * dnd5e's concentration prompt (Actor5e#challengeConcentration, after damage) with its save in
 * it: the save is rolled with the prompt as its origin, so dnd5e folds it in as it folds saves into
 * an item card; it takes the place of the prompt's button, with Break Concentration under it while
 * it failed. No second card.
 */
import { TEMPLATES, attempt, named, summariesOn } from "./common.mjs";

/** Whether a prompt asks for a concentration save. */
function asksConcentration(prompt) {
  return prompt.buttons.some(button => button.type === "concentration");
}

/**
 * Save data model whose success or failure, folded into a concentration prompt, shows as on its
 * own card. dnd5e asks the save's origin (RollMessageData#displayResult): folded, that is the
 * prompt, made by whoever applied the damage, usually the GM, so with challengeVisibility "player"
 * the player who saved saw no green or red. dnd5e's own concentration save has no origin: the save
 * itself is asked (its author, the player, always sees it), and so it is here.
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

/** Prompt card data model whose concentration save folds into it. */
export function withConcentrationSave(Base) {
  const roll = Base.metadata.actions.roll;

  /**
   * A concentration button rolls for the prompt's actor with the prompt as the save's origin
   * (dnd5e's own roll passes no message data); other buttons, and broadcast prompts, as dnd5e.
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
      return super.rendersSummaries || asksConcentration(this);
    }

    /**
     * Once rolled, the saves this user can see, in place of the concentration button, each with
     * whether it can break concentration (a failed save, by an owner).
     * @inheritDoc
     */
    async _prepareContext(options) {
      const context = await super._prepareContext(options);
      if ( !asksConcentration(this) || !summariesOn() ) return context;
      const saves = this.parent.getAssociatedRolls("save").filter(m => m.visible);
      if ( !saves.length ) return context;
      context.summaries = await Promise.all(saves.map(async save => ({
        id: save.id, html: await save.system.render({ summary: true }), canBreak: save.system.canBreakConcentration
      })));
      for ( const button of context.buttons ) {
        if ( this.buttons[button.index].type === "concentration" ) button.hidden = true;
      }
      return context;
    }
  };
  return named(Subclass, Base);
}
