/**
 * dnd5e's prompt cards: a concentration prompt (Actor5e#challengeConcentration, after damage) and
 * a roll request (the /request enricher). Each check or save they ask for is the roll box it will
 * become (roll-call.hbs), its caption from the start ("Concentration · DC 12"), the call where its
 * total will land; for who can't roll it, waiting. A concentration save is rolled with the prompt
 * as its origin, so dnd5e folds it in as it folds saves into an item card: it takes the place of
 * its box, with Break Concentration under it while it failed. No second card.
 */
import { TEMPLATES, attempt, format, named, summariesOn } from "./common.mjs";
import { CAPTION_ICONS, titleFrom } from "./modes.mjs";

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

/**
 * A prompt's button as the roll box it asks for (roll-call.hbs), or null for one that isn't a check
 * or a save (dnd5e's button stays). Its DC where dnd5e shows it (the prompt's challenge), and to
 * who makes a concentration save (its own save shows it). A concentration save is made by the
 * prompt's actor's owner: others wait for it; a broadcast request, by anyone, for their tokens.
 * @this {PromptMessageData}
 */
function callOf(button) {
  const concentration = button.type === "concentration";
  const kind = (concentration || (button.type === "save")) ? "save" : (["check", "skill", "tool"].includes(button.type) ? "check" : null);
  if ( !kind ) return null;
  const actor = this.broadcast ? null : this.parent.getAssociatedActor();
  const owner = !!actor?.isOwner;
  const dc = (this.parent.shouldDisplayChallenge || (concentration && owner)) ? Number(button.dc) || null : null;
  const system = { ability: button.ability, skill: button.skill, tool: button.tool, type: concentration ? "concentration" : null };
  const [text, context] = titleFrom(kind, system, dc) ?? [];
  if ( !text ) return null;
  const label = [text, context].filter(Boolean).join(" · ");
  const waits = concentration && !this.broadcast && !owner;
  // A concentration save's bonus, for who observes the actor (its sheet shows it).
  const bonus = (concentration && actor?.testUserPermission(game.user, "OBSERVER")) ? actor.system.attributes?.concentration?.save : null;
  const badge = Number.isFinite(bonus) ? `${bonus < 0 ? "−" : "+"}${Math.abs(bonus)}` : null;
  return {
    kind, caption: { icon: CAPTION_ICONS[kind], text, context, label, badge }, die: "fa-dice-d20",
    label: format("STEADY_ROLLS.Roll.Call", { roll: label }),
    waiting: waits ? format("STEADY_ROLLS.Roll.Waiting", { name: actor?.name ?? "" }) : null
  };
}

/** Prompt card data model: its rolls as roll boxes; a concentration save folds into it. */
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
      return super.rendersSummaries || (summariesOn() && asksConcentration(this));
    }

    /**
     * Once rolled, the saves this user can see, in place of the concentration button, each with
     * whether it can break concentration (a failed save, by an owner).
     * @inheritDoc
     */
    async _prepareContext(options) {
      const context = await super._prepareContext(options);
      for ( const button of context.buttons ?? [] ) {
        const call = callOf.call(this, this.buttons[button.index] ?? button);
        if ( call ) button.call = { ...call, action: button.action, index: button.index };
      }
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
