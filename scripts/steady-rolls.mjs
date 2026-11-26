/**
 * Steady Rolls: attack, damage and healing rolls inside their dnd5e 6 item card.
 *
 * dnd5e folds into a usage card every roll whose data model has a `summaryTemplate`; out of
 * the box only saves and checks have one. This module gives one to attack, damage and
 * healing, extending dnd5e's registered classes rather than patching them.
 * - strikes.mjs: one card per attack, damage-only cards, card buttons, automatic damage
 * - modes.mjs: every d20 of a roll shown; advantage, disadvantage and critical switched after the roll
 * - rerolls.mjs: a die rolled again from the breakdown, with an info card; undone from either
 * - rebuild.mjs: rolls rebuilt with their dice kept and changed one at a time, for both
 * - dice.mjs: results masked while Dice So Nice rolls
 * - labels.mjs: names of the bonuses in d20 breakdowns
 * - list.mjs: a card's target list: its targets, what happened to each, what it takes, and Apply
 * - saves.mjs: a save card's list of saves and targets still to roll; its Save button rolls for the selection
 * - concentration.mjs: a prompt's rolls as roll boxes; a concentration save inside the prompt that asked for it
 * - hitdice.mjs: hit dice rolled one after another on one card
 * - armor.mjs: a target's armor class changed since its attack, updated from its row
 * - applied.mjs: damage applied, recorded on the actor it was applied to and undone from it
 * - targets.mjs: the tokens inside a placed template targeted, on the user and the item card
 * - settings.mjs: settings and the fast-forward menu
 */
import { MODULE_ID, TEMPLATES, named, summariesOn } from "./common.mjs";
import { markLanded, markRolling, maskRolling, onDiceSoNicePreProcess, playDice } from "./dice.mjs";
import { labelBreakdowns, onPostBuildD20, onPreRollInitiative } from "./labels.mjs";
import { collapseHitDice, decorateRolls, onPostRollDeathSave, onRollDeathSave } from "./modes.mjs";
import { SAVE_ROLLS_QUERY, onPostBuildRoll, onPostDamageRollConfiguration, onSaveRollsQuery } from "./rebuild.mjs";
import { REROLL_TYPE, decorateRerolls, refreshRerollCards, rerollCardModel } from "./rerolls.mjs";
import { onPreApplyDamage } from "./applied.mjs";
import { onPreCreateSelfTarget, onTargetsChanged, refreshNewcomers, showAmounts, withTargetList } from "./list.mjs";
import { onActorChange, onEffectChange, onItemChange } from "./redraw.mjs";
import { onSaveCardRoll, refreshSaveSubjects, withSaveList } from "./saves.mjs";
import { withConcentrationResult, withConcentrationSave } from "./concentration.mjs";
import { onPreCreateHitDie } from "./hitdice.mjs";
import { onPreRoll, onPreUseActivity, registerSettings } from "./settings.mjs";
import {
  addOwnCardButtons, hostOf, onPostUseActivity, onPreCreateMessage, onRollAttack, refreshCards,
  withOwnCard, withStrikeAttack, withStrikeCascade, withStrikeUsage
} from "./strikes.mjs";
import {
  onCreateTemplate, onDestroyRegion, onPostCreateTemplate, onPostUseTemplate, onPreCreateTemplate, onPreUseTemplate,
  onRefreshRegion, onPreUpdateRegion, withTemplateTargets
} from "./targets.mjs";

/** Summary template per roll message type. Healing has the damage card's layout. */
const SUMMARY_TEMPLATES = {
  attack: `${TEMPLATES}/attack-summary.hbs`,
  damage: `${TEMPLATES}/damage-summary.hbs`,
  healing: `${TEMPLATES}/damage-summary.hbs`
};

/** Roll message data model with a summary template. */
function withSummaryTemplate(Base, summaryTemplate) {
  const Subclass = class extends Base {
    static metadata = Object.freeze(foundry.utils.mergeObject(super.metadata, { summaryTemplate }, { inplace: false }));
  };
  return named(Subclass, Base);
}

/**
 * A message's rolls inside `root` (its card, or its summary in another card: `own`): breakdown
 * labels, d20s and mode toggles, rerolls, and masking while dice roll (then their landing).
 */
function decorate(message, root, own = null) {
  labelBreakdowns(message, root, own);
  decorateRolls(message, root, own);
  decorateRerolls(message, root, own);
  maskRolling(message, root, own);
  markLanded(message, root, own);
  collapseHitDice(message, root, own);
}

/**
 * dnd5e's card header that opens the item's description, as a disclosure button: focusable, opened
 * from the keyboard too, saying whether it is open (dnd5e: a div with a click action).
 */
function discloseHeader(html) {
  const header = html.querySelector('.card-header[data-action="toggleDescription"]');
  const description = header?.parentElement.querySelector(":scope > .card-description");
  if ( !description ) return;
  Object.assign(header, { role: "button", tabIndex: 0 });
  const sync = () => (header.ariaExpanded = String(!description.classList.contains("collapsed")));
  sync();
  // Whenever dnd5e toggles it (its listener, on the message, runs after the header's own).
  new MutationObserver(sync).observe(description, { attributeFilter: ["class"] });
  header.addEventListener("keydown", event => {
    if ( (event.target !== header) || !["Enter", " "].includes(event.key) ) return;
    event.preventDefault();
    header.click();
  });
}

/**
 * dnd5e's button rows, said for the stylesheet (`data-steady-rolls-row`): "rolls" (Attack, Damage…)
 * or "actions" (Place Template, Consume…). dnd5e draws both alike, told apart by the label it gives
 * each (its row label, else its icon): read here once, so no rule leans on an icon's class.
 */
function markButtonRows(html) {
  const actions = game.i18n.localize("DND5E.CHATMESSAGE.Row.Additional");
  for ( const row of html.querySelectorAll("section.icon-row:has(> ul > li > button)") ) {
    const icon = row.querySelector(":scope > i");
    const additional = icon?.ariaLabel ? (icon.ariaLabel === actions) : !!icon?.classList.contains("fa-toolbox");
    row.dataset.steadyRollsRow = additional ? "actions" : "rolls";
  }
}

/**
 * dnd5e's name header on a card it gave its portrait header (a message without a data model: a
 * plain roll), as its roll cards have: the speaker's name, then whom it is whispered to; its name
 * hovers and pans to the token, as dnd5e's does (its _enrichHeader, without the avatar).
 */
function nameHeader(message, html) {
  const sender = html.querySelector(".message-sender");
  if ( !sender?.querySelector(":scope > .avatar") ) return;
  const whisper = message.whisper?.length ? sender.querySelector(".subtitle")?.textContent.trim() : "";
  sender.replaceChildren(message.alias ?? "");
  if ( whisper ) sender.after(Object.assign(document.createElement("span"), { className: "whisper-to", textContent: whisper }));
  Promise.resolve(message._enrichHeader?.(html, { avatar: false })).catch(err => console.error(`${MODULE_ID} | Could not draw the card's header`, err));
}

/**
 * dnd5e's delete button of a roll folded into a card (shown while Shift is held), which it puts in
 * the summary's first child, wherever that is (an "On Save" line, a save in a target's row): into
 * the roll's own box, where CSS draws it over the box's leading icon, a red trash. In a target's row
 * the avatar's trash stands for it (list.mjs): there it is left out of sight (CSS).
 */
function leadDelete(summary) {
  const button = summary.querySelector(".message-delete");
  const box = summary.querySelector(":scope > .steady-rolls-roll, :scope > section.icon-row");
  if ( button && box && (button.parentElement !== box) ) box.prepend(button);
}

/** Whether dnd5e shows this message inside its usage card (as in ChatMessage5e#renderHTML). */
function isFolded(message) {
  return summariesOn()
    && !!message.system?.summaryTemplate
    && !!message.system.origin?.system?.rendersSummaries;
}

/** The notification showing a message, if any. */
function notificationFor(messageId) {
  return document.getElementById("chat-notifications")
    ?.querySelector(`.message[data-message-id="${CSS.escape(messageId)}"]`) ?? null;
}

/** How long a card's header stays in place after its description is toggled: dnd5e's transition (250ms), and some. */
const ANCHOR_MS = 400;

/** Chat log elements already followed by withFoldedRolls#_onRender. */
const observed = new WeakSet();

/** Chat log for cards whose rolls fold in: follows them as they grow, stays put for their rolls, notifies them once. */
function withFoldedRolls(Base) {
  const Subclass = class extends Base {
    /**
     * Keep the log at the bottom while it grows, if it was there; but keep a card's header in place
     * while its description opens or closes. ChatLog only follows new messages, and its
     * isAtBottom is updated on scroll, so it misses cards that grow.
     * @inheritDoc
     */
    async _onRender(context, options) {
      await super._onRender(context, options);
      // The log element can be replaced on re-render: observe each one.
      const scroller = this.element.querySelector(".chat-scroll");
      const log = scroller?.querySelector(".chat-log");
      if ( !log || observed.has(log) ) return;
      observed.add(log);
      // A scroll event can fire after growth but before the observer: also test the old height.
      let height = scroller.scrollHeight;
      const atBottomOf = h => (h - scroller.clientHeight - scroller.scrollTop) <= 2;
      let pinned = true; // ChatLog opens at the bottom.
      // A card's description opening or closing: its header stays where it is, the card grows or shrinks under it.
      let anchor = null;
      // A target list folding or opening (from its caption, or a click on it folded): its caption stays.
      scroller.addEventListener("click", event => {
        const list = event.target.closest?.(".steady-rolls-targets");
        const folds = list && !event.target.closest("button, a")
          && (list.hasAttribute("data-steady-rolls-folded") || event.target.closest(".steady-rolls-caption[data-steady-rolls-fold]"));
        const header = event.target.closest?.('.card-header[data-action="toggleDescription"]')
          ?? (folds ? list.querySelector(":scope > .steady-rolls-caption") : null);
        if ( !header ) return;
        const top = header.getBoundingClientRect().top;
        clearTimeout(anchor?.timer);
        anchor = { header, top, timer: setTimeout(() => anchor = null, ANCHOR_MS) };
      }, { capture: true });
      scroller.addEventListener("scroll", () => {
        pinned = atBottomOf(scroller.scrollHeight) || atBottomOf(height);
      }, { passive: true });
      new ResizeObserver(() => {
        if ( !scroller.isConnected ) return;
        if ( anchor?.header.isConnected ) scroller.scrollTop += anchor.header.getBoundingClientRect().top - anchor.top;
        else if ( pinned ) scroller.scrollTop = scroller.scrollHeight;
        height = scroller.scrollHeight;
      }).observe(log);
    }

    /**
     * A folded roll is shown in its card, wherever that is: no jump to the bottom of the log,
     * which ChatLog makes for this user's own new messages. If the log was at the bottom, the
     * observer above keeps it there as the card grows.
     * @inheritDoc
     */
    postOne(message, options = {}) {
      return super.postOne(message, isFolded(message) ? { ...options, scroll: options.scroll ?? false } : options);
    }

    /**
     * No notification for a folded roll while its card is in the notifications: the card
     * shows it. Restart the card's timer and play the roll's sound instead.
     * @override
     */
    notify(message, options = {}) {
      const host = (options.newMessage && isFolded(message)) ? hostOf(message) : null;
      const card = host ? notificationFor(host.id) : null;
      if ( !card ) return super.notify(message, options);
      if ( "_lifeSpan" in card ) card._lifeSpan = 0;
      if ( message.sound ) game.audio.play(message.sound, { context: game.audio.interface });
    }
  };
  return named(Subclass, Base);
}

/** Extend what is registered, so modules doing the same stack instead of replacing each other. */
function register(config) {
  const models = config.ChatMessage?.dataModels;
  // What the module builds on (dnd5e 6.1's card summaries and its card's protected button methods):
  // without them, a dnd5e it doesn't know; nothing registered, dnd5e's cards as they are.
  const usage = models?.usage?.prototype;
  const needs = ["_prepareButtons", "_prepareButtonGroups", "_prepareContext"];
  if ( !usage || !("rendersSummaries" in usage) || needs.some(name => typeof usage[name] !== "function") ) {
    console.warn(`${MODULE_ID} | dnd5e card summaries not found; nothing registered.`);
    return false;
  }
  for ( const [type, template] of Object.entries(SUMMARY_TEMPLATES) ) {
    if ( models[type] ) models[type] = withSummaryTemplate(models[type], template);
  }
  if ( models.attack ) models.attack = withTargetList(withStrikeAttack(models.attack));
  for ( const type of ["damage", "healing"] ) if ( models[type] ) models[type] = withTargetList(withOwnCard(models[type]));
  models.usage = withTemplateTargets(withSaveList(withTargetList(withStrikeUsage(models.usage))));
  if ( models.prompt?.metadata?.actions?.roll ) models.prompt = withConcentrationSave(models.prompt);
  if ( models.save ) models.save = withConcentrationResult(models.save);
  models[REROLL_TYPE] = rerollCardModel();
  if ( config.ChatMessage.documentClass ) {
    config.ChatMessage.documentClass = withStrikeCascade(config.ChatMessage.documentClass);
  }
  if ( config.ui?.chat ) config.ui.chat = withFoldedRolls(config.ui.chat);
  return true;
}

// dnd5e registers its classes in its own init hook, which runs first; CONFIG.ui is created later.
Hooks.once("init", () => {
  if ( game.system.id !== "dnd5e" ) return;
  registerSettings();
  if ( !register(CONFIG) ) return;
  CONFIG.queries[SAVE_ROLLS_QUERY] = onSaveRollsQuery;
  // Partials of the card templates, registered under their paths.
  foundry.applications.handlebars.loadTemplates([
    `${TEMPLATES}/caption.hbs`, `${TEMPLATES}/damage-summary.hbs`, `${TEMPLATES}/pending-roll.hbs`, `${TEMPLATES}/roll-call.hbs`, `${TEMPLATES}/tag.hbs`, `${TEMPLATES}/types.hbs`,
    `${TEMPLATES}/target-rows.hbs`
  ]);
  // First: a hit die joining its card is not created at all.
  Hooks.on("preCreateChatMessage", onPreCreateHitDie);
  Hooks.on("preCreateChatMessage", onPreCreateMessage);
  Hooks.on("preCreateChatMessage", onPreCreateSelfTarget);
  // Every rendered message and the rolls folded into it. dnd5e renders its cards after
  // renderChatMessageHTML, so its own hook is used. The list comes last: it takes the saves'
  // breakdowns and controls into its rows' drawers.
  Hooks.on("dnd5e.renderChatMessage", (message, html) => {
    // A plain roll (/r 5d10 + 5): drawn as the module's roll boxes (CSS), under dnd5e's name header.
    if ( (message.type === "base") && html.querySelector(".message-content > .dice-roll") ) {
      html.classList.add("steady-rolls-plain", "compact");
      nameHeader(message, html);
    }
    addOwnCardButtons(message, html);
    markButtonRows(html);
    discloseHeader(html);
    decorate(message, html);
    for ( const summary of html.querySelectorAll(".card-summary[data-message-id]") ) {
      const folded = game.messages.get(summary.dataset.messageId);
      if ( folded ) decorate(folded, summary, summary);
      leadDelete(summary);
    }
    showAmounts(message, html);
  });
  if ( game.modules.get("dice-so-nice")?.active ) {
    Hooks.on("preCreateChatMessage", markRolling);
    Hooks.on("diceSoNiceMessagePreProcess", onDiceSoNicePreProcess);
    Hooks.on("createChatMessage", playDice);
  }
  Hooks.on("createChatMessage", message => refreshCards(message));
  Hooks.on("updateChatMessage", refreshCards);
  Hooks.on("deleteChatMessage", message => refreshCards(message));
  Hooks.on("updateChatMessage", (message, changes) => { if ( "rolls" in changes ) refreshRerollCards(message); });
  Hooks.on("deleteChatMessage", refreshRerollCards);
  Hooks.on("dnd5e.rollAttackV2", onRollAttack);
  Hooks.on("dnd5e.rollDeathSaveV2", onRollDeathSave);
  Hooks.on("dnd5e.postRollDeathSave", onPostRollDeathSave);
  Hooks.on("dnd5e.preRollV2", onPreRoll);
  Hooks.on("dnd5e.preUseActivity", onPreUseActivity);
  Hooks.on("dnd5e.postUseActivity", onPostUseActivity);
  Hooks.on("dnd5e.preUseActivity", onPreUseTemplate);
  Hooks.on("dnd5e.preCreateMeasuredTemplate", onPreCreateTemplate);
  Hooks.on("dnd5e.createMeasuredTemplate", onCreateTemplate);
  Hooks.on("refreshRegion", onRefreshRegion);
  Hooks.on("destroyRegion", onDestroyRegion);
  Hooks.on("preUpdateRegion", onPreUpdateRegion);
  Hooks.on("dnd5e.postCreateMeasuredTemplate", onPostCreateTemplate);
  Hooks.on("updateChatMessage", onTargetsChanged);
  // The Save and Add buttons name whom they act for: they follow what this user selects and targets.
  const refreshButtons = foundry.utils.debounce(() => {
    refreshSaveSubjects();
    refreshNewcomers();
  }, 50);
  Hooks.on("controlToken", refreshButtons);
  Hooks.on("targetToken", refreshButtons);
  // A target's actor changed, or an effect or item in it: only the cards showing what changed (redraw.mjs).
  Hooks.on("updateActor", onActorChange);
  Hooks.on("createActiveEffect", effect => onEffectChange(effect));
  Hooks.on("updateActiveEffect", onEffectChange);
  Hooks.on("deleteActiveEffect", effect => onEffectChange(effect));
  Hooks.on("createItem", item => onItemChange(item));
  Hooks.on("updateItem", onItemChange);
  Hooks.on("deleteItem", item => onItemChange(item));
  Hooks.on("createChatMessage", message => onSaveCardRoll(message, { made: true }));
  Hooks.on("deleteChatMessage", onSaveCardRoll);
  Hooks.on("dnd5e.preApplyDamage", onPreApplyDamage);
  Hooks.on("dnd5e.postUseActivity", onPostUseTemplate);
  Hooks.on("dnd5e.postBuildD20TestRollConfig", onPostBuildD20);
  // Last, after the listeners of other modules, which may still add parts to the roll.
  Hooks.once("ready", () => {
    Hooks.on("dnd5e.postBuildRollConfig", onPostBuildRoll);
  });
  Hooks.on("dnd5e.postDamageRollConfiguration", onPostDamageRollConfiguration);
  Hooks.on("dnd5e.preRollInitiative", onPreRollInitiative);
});
