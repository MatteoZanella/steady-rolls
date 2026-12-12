/**
 * Steady Rolls: attack, damage and healing rolls inside their dnd5e 6 item card. dnd5e folds in every
 * roll whose data model has a `summaryTemplate`; this module extends its registered classes to add one.
 * - strikes.mjs: one card per attack, damage-only cards, card buttons, automatic damage
 * - modes.mjs: every d20 shown; advantage, disadvantage and critical switched after the roll
 * - rerolls.mjs: a die rolled again from the breakdown, with an info card
 * - rebuild.mjs: rolls rebuilt with their dice kept
 * - dice.mjs: results masked while Dice So Nice rolls
 * - labels.mjs: bonus names in d20 breakdowns
 * - list.mjs: a card's target list and Apply
 * - saves.mjs: a save card's save list and Save button
 * - concentration.mjs: prompt cards as roll boxes; concentration saves folded in
 * - hitdice.mjs: hit dice rolled on one card
 * - armor.mjs: a target's changed AC, updated from its row
 * - applied.mjs: damage applied, recorded on the actor and undone
 * - targets.mjs: area template targeting and aids
 * - settings.mjs: settings and menus
 */
import { MODULE_ID, TEMPLATES, element, glyph, memoOf, named, summariesOn } from "./common.mjs";
import { glideFrom, lookOf, reshape, whenShown } from "./morph.mjs";
import { finishThrows, landNumbers, markLanded, markRolling, maskRolling, onDiceSoNicePreProcess, playDice } from "./dice.mjs";
import { labelBreakdowns, onPostBuildD20, onPreRollInitiative } from "./labels.mjs";
import { collapseHitDice, decorateRolls } from "./modes.mjs";
import { onDeathSave, onPostRollDeathSave, onRollDeathSave } from "./death.mjs";
import { onDeleteCombat, onDeleteCombatant, onInitiativeRoll, onUpdateCombatant } from "./initiative.mjs";
import { SAVE_ROLLS_QUERY, onPostBuildRoll, onPostDamageRollConfiguration, onSaveRollsQuery } from "./rebuild.mjs";
import { REROLL_TYPE, decorateRerolls, refreshRerollCards, rerollCardModel } from "./rerolls.mjs";
import { decorateBonuses } from "./bonuses.mjs";
import { onPreApplyDamage } from "./applied.mjs";
import { onPreCreateSelfTarget, onTargetsChanged, refreshNewcomers, showAmounts, withTargetList } from "./list.mjs";
import { onActorChange, onEffectChange, onItemChange } from "./redraw.mjs";
import { onSaveCardRoll, refreshSaveSubjects, withSaveList } from "./saves.mjs";
import { withConcentrationResult, withConcentrationSave } from "./concentration.mjs";
import { onPreCreateHitDie } from "./hitdice.mjs";
import { onPreRoll, onPreUseActivity, registerSettings } from "./settings.mjs";
import {
  hostOf, onPostUseActivity, onPreCreateMessage, onRollAttack, refreshCards,
  withOwnCard, withStrikeAttack, withStrikeCascade, withStrikeUsage
} from "./strikes.mjs";
import {
  onCanvasTearDown, onCreateTemplate, onDestroyRegion, onPostCreateTemplate, onPostUseTemplate, onPreCreateTemplate, onPreUseTemplate,
  onRefreshRegion, onPreUpdateRegion, withTemplateTargets
} from "./targets.mjs";

/** Summary template per roll message type; healing uses the damage card's layout. */
const SUMMARY_TEMPLATES = {
  attack: `${TEMPLATES}/attack-summary.hbs`,
  damage: `${TEMPLATES}/damage-summary.hbs`,
  healing: `${TEMPLATES}/damage-summary.hbs`
};

function withSummaryTemplate(Base, summaryTemplate) {
  const Subclass = class extends Base {
    static metadata = Object.freeze(foundry.utils.mergeObject(super.metadata, { summaryTemplate }, { inplace: false }));
  };
  return named(Subclass, Base);
}

/** Decorate a message's rolls inside `root`: its card, or `summary`, the summary it is folded into in another card. */
function decorate(message, root, summary = null) {
  labelBreakdowns(message, root, summary);
  decorateRolls(message, root, summary);
  decorateRerolls(message, root, summary);
  decorateBonuses(message, root, summary);
  maskRolling(message, root, summary);
  markLanded(message, root, summary);
  collapseHitDice(message, root, summary);
  landNumbers(message, root, summary);
}

/** dnd5e's description header (a div with a click action) as an accessible disclosure button. */
function discloseHeader(html) {
  const header = html.querySelector('.card-header[data-action="toggleDescription"]');
  const description = header?.parentElement.querySelector(":scope > .card-description");
  if ( !description ) return;
  Object.assign(header, { role: "button", tabIndex: 0 });
  const sync = () => (header.ariaExpanded = String(!description.classList.contains("collapsed")));
  sync();
  // dnd5e's own listener, on the message, runs after the header's.
  new MutationObserver(sync).observe(description, { attributeFilter: ["class"] });
  header.addEventListener("keydown", event => {
    if ( (event.target !== header) || !["Enter", " "].includes(event.key) ) return;
    event.preventDefault();
    header.click();
  });
}

/**
 * Mark dnd5e's button rows for the stylesheet: "rolls" or "actions". dnd5e draws both alike, told
 * apart only by the label it gives each; read here once so no CSS rule leans on an icon's class.
 */
function markButtonRows(html) {
  const actions = game.i18n.localize("DND5E.CHATMESSAGE.Row.Additional");
  // The card's next step: its first roll button, while nothing is rolled on it yet.
  const rolled = !!html.querySelector(".message-content > :is(.card-summary, .steady-rolls-save-roll)");
  for ( const row of html.querySelectorAll("section.icon-row:has(> ul > li > button)") ) {
    const icon = row.querySelector(":scope > i");
    const additional = icon?.ariaLabel ? (icon.ariaLabel === actions) : !!icon?.classList.contains("fa-toolbox");
    row.dataset.steadyRollsRow = additional ? "actions" : "rolls";
    if ( additional || rolled || !row.parentElement?.matches(".message-content") ) continue;
    row.querySelector("li:first-child > button:not([data-steady-rolls-again])")?.toggleAttribute("data-steady-rolls-primary", true);
  }
}

/** dnd5e's name header for a plain roll card, as its roll cards have (its _enrichHeader, without the avatar). */
function nameHeader(message, html) {
  const sender = html.querySelector(".message-sender");
  if ( !sender?.querySelector(":scope > .avatar") ) return;
  const whisper = message.whisper?.length ? sender.querySelector(".subtitle")?.textContent.trim() : "";
  sender.replaceChildren(message.alias ?? "");
  if ( whisper ) sender.after(element("span", "whisper-to", { textContent: whisper }));
  Promise.resolve(message._enrichHeader?.(html, { avatar: false })).catch(err => console.error(`${MODULE_ID} | Could not draw the card's header`, err));
}

/**
 * Move dnd5e's delete button of a folded roll (in the summary's first child, wherever that is) into the
 * roll's own box (list.mjs moveSave drops it in a target's row, where the avatar's trash stands for it).
 */
function leadDelete(summary) {
  const button = summary.querySelector(".message-delete");
  if ( !button ) return;
  const box = summary.querySelector(":scope > .steady-rolls-roll, :scope > section.icon-row");
  // dnd5e shows it to everyone; only who may delete the roll sees it, and only in a roll box.
  const folded = game.messages.get(summary.dataset.messageId);
  if ( !box || !folded?.canUserModify(game.user, "delete") ) button.remove();
  else if ( button.parentElement !== box ) box.prepend(button);
}

/** What reveals controls on hover (CSS). */
const HOVERS = ".steady-rolls-roll, .steady-rolls-target";
const RESHAPES = ".steady-rolls-segmented > .steady-rolls-mode, .steady-rolls-resist-face, .steady-rolls-drawer .multiplier-button";
/** A damage's types, which move as its "Roll" goes and its total lands: they glide there. */
const GLIDES = ".steady-rolls-roll:not([data-steady-rolls-d20]) > .steady-rolls-bar .steady-rolls-types";
const boxOfType = types => types.closest(".steady-rolls-roll");

/**
 * What a message about to be redrawn would lose in its new copy, read from the copy in view: what the
 * pointer is over (a copy put in under a still pointer isn't :hover until it moves) and each
 * switching control's look. Returns what puts both on the new copy.
 */
function carryOver(message) {
  const copies = [...document.querySelectorAll(`.message[data-message-id="${CSS.escape(message.id)}"]`)];
  const old = copies.find(c => c.matches(":hover")) ?? copies.find(c => c.getClientRects().length);
  if ( !old ) return () => {};
  const hovered = [...old.querySelectorAll(HOVERS)].map(node => node.matches(":hover"));
  const looks = [...old.querySelectorAll(RESHAPES)].map(lookOf);
  return html => {
    const held = [...html.querySelectorAll(HOVERS)].filter((node, i) => hovered[i]);
    for ( const node of held ) node.dataset.steadyRollsHover = "";
    if ( held.length ) document.addEventListener("pointermove", () => held.forEach(node => delete node.dataset.steadyRollsHover), { once: true, capture: true });
    html.querySelectorAll(RESHAPES).forEach((node, i) => reshape(node, looks[i]));
  };
}

/**
 * A damage's types glide from where they were last shown to where its redraw puts them. Kept in the
 * memo, not read from the old copy: a redraw overtaken by a later one must not replay a stale place.
 */
function glideTypes(message, html) {
  const memo = memoOf(message);
  whenShown(html, () => (memo.typeEnds = glideFrom([...html.querySelectorAll(GLIDES)], boxOfType, memo.typeEnds)));
}

/**
 * Captions name abilities in full ("Dexterity"); the ones a caption made itself (its data-steady-rolls-abilities, never
 * an item's name or a flavor) become spans that know their short form ("Dex"), and a caption too long for its line
 * shows the short forms instead of cutting itself with "…" (fitAbilities).
 */
function markAbilities(html) {
  const captions = [...html.querySelectorAll("[data-steady-rolls-abilities]")];
  for ( const caption of captions ) {
    for ( const key of caption.dataset.steadyRollsAbilities.split(",") ) {
      const ability = CONFIG.DND5E.abilities[key];
      const full = game.i18n.localize(ability?.label ?? "");
      const short = game.i18n.localize(ability?.abbreviation ?? "").capitalize();
      if ( !full || !short ) continue;
      // Its first mention in the caption's context, as plain text: no pattern, so any language's names match.
      const walker = document.createTreeWalker(caption, NodeFilter.SHOW_TEXT);
      while ( walker.nextNode() ) {
        const text = walker.currentNode;
        const at = text.data.indexOf(full);
        if ( (at < 0) || !text.parentElement.closest(".steady-rolls-context") || text.parentElement.closest(".steady-rolls-ability") ) continue;
        const span = element("span", "steady-rolls-ability", { textContent: full });
        Object.assign(span.dataset, { full, short });
        text.splitText(at + full.length);
        text.splitText(at).replaceWith(span);
        break;
      }
    }
  }
  const fitted = captions.filter(c => c.querySelector(".steady-rolls-ability"));
  if ( fitted.length ) whenShown(html, () => {
    fitted.forEach(fitAbilities);
    watchWidth(html.parentElement);
  });
}

/** Whether a caption needs more than its line: its width on one line, uncut, against the width it has. */
function overflows(caption) {
  const available = caption.clientWidth;
  const { flex, width } = caption.style;
  Object.assign(caption.style, { flex: "none", width: "max-content" });
  const needed = caption.getBoundingClientRect().width;
  Object.assign(caption.style, { flex, width });
  return needed > (available + 0.5);
}

/** Abilities in full if the caption fits its line, else all short, their full names in tooltips. */
function fitAbilities(caption) {
  const abilities = [...caption.querySelectorAll(".steady-rolls-ability")];
  const show = short => abilities.forEach(a => {
    a.textContent = short ? a.dataset.short : a.dataset.full;
    if ( short ) a.dataset.tooltip = a.dataset.full;
    else delete a.dataset.tooltip;
  });
  show(false);
  if ( caption.getClientRects().length && overflows(caption) ) show(true);
}

/** Refit the captions in a chat log (or popout) when its width changes; one observer for all, each log once. */
let widths = null;
const watched = new WeakSet();
function watchWidth(log) {
  if ( !log || watched.has(log) || !globalThis.ResizeObserver ) return;
  watched.add(log);
  widths ??= new ResizeObserver(entries => {
    for ( const { target } of entries ) target.querySelectorAll(".steady-rolls-caption:has(.steady-rolls-ability)").forEach(fitAbilities);
  });
  widths.observe(log);
}

/** Whether dnd5e shows this message inside its usage card (as ChatMessage5e#renderHTML). */
function isFolded(message) {
  return summariesOn()
    && !!message.system?.summaryTemplate
    && !!message.system.origin?.system?.rendersSummaries;
}

function notificationFor(messageId) {
  return document.getElementById("chat-notifications")
    ?.querySelector(`.message[data-message-id="${CSS.escape(messageId)}"]`) ?? null;
}

/** How long a card's header stays in place after its description is toggled: dnd5e's 250ms transition, and some. */
const ANCHOR_MS = 400;

/** Chat log elements already followed by withFoldedRolls#_onRender. */
const observed = new WeakSet();

/** Chat log that follows folded-in cards as they grow and notifies them once. */
function withFoldedRolls(Base) {
  const Subclass = class extends Base {
    /**
     * Stay at the bottom while the log grows, but keep a card's header in place while its description toggles.
     * ChatLog only follows new messages, and its isAtBottom updates on scroll, so it misses cards that grow.
     * @inheritDoc
     */
    async _onRender(context, options) {
      await super._onRender(context, options);
      // The log element can be replaced on re-render.
      const scroller = this.element.querySelector(".chat-scroll");
      const log = scroller?.querySelector(".chat-log");
      if ( !log || observed.has(log) ) return;
      observed.add(log);
      // A scroll event can fire after growth but before the observer: also test the old height.
      let height = scroller.scrollHeight;
      const atBottomOf = h => (h - scroller.clientHeight - scroller.scrollTop) <= 2;
      let pinned = true; // ChatLog opens at the bottom.
      // A description toggling: its header stays put, the card grows or shrinks under it.
      let anchor = null;
      // A target list folding or opening: its caption stays put.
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
     * A folded roll shows in its card: skip ChatLog's jump to the bottom for this user's own messages.
     * @inheritDoc
     */
    postOne(message, options = {}) {
      return super.postOne(message, isFolded(message) ? { ...options, scroll: options.scroll ?? false } : options);
    }

    /**
     * No notification for a folded roll while its card is shown in notifications: restart the card's timer and play the sound.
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
  // Without dnd5e 6.1's card summaries and protected button methods, register nothing: dnd5e's cards stay as they are.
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
  // {{{ steady-rolls-icon "pending" "a-class" label="…" }}}, as common.mjs glyph.
  Handlebars.registerHelper("steady-rolls-icon", (name, ...rest) => {
    const { hash } = rest.pop();
    const className = (typeof rest[0] === "string") ? rest[0] : "";
    return new Handlebars.SafeString(glyph(name, { className, label: hash.label ?? null }).outerHTML);
  });
  foundry.applications.handlebars.loadTemplates([
    `${TEMPLATES}/caption.hbs`, `${TEMPLATES}/damage-summary.hbs`, `${TEMPLATES}/mastery.hbs`, `${TEMPLATES}/pending-roll.hbs`, `${TEMPLATES}/roll-call.hbs`, `${TEMPLATES}/tag.hbs`, `${TEMPLATES}/types.hbs`,
    `${TEMPLATES}/target-rows.hbs`
  ]);
  // First: a hit die joining its card is not created at all.
  Hooks.on("preCreateChatMessage", onPreCreateHitDie);
  Hooks.on("preCreateChatMessage", onPreCreateMessage);
  Hooks.on("preCreateChatMessage", onPreCreateSelfTarget);
  // dnd5e renders its cards after renderChatMessageHTML, so its own hook is used. The list comes last:
  // it takes the saves' breakdowns and controls into its rows' drawers.
  Hooks.on("dnd5e.renderChatMessage", (message, html) => {
    const restore = carryOver(message);
    // A plain roll (/r 5d10 + 5): drawn as the module's roll boxes, under dnd5e's name header.
    if ( (message.type === "base") && html.querySelector(".message-content > .dice-roll") ) {
      html.classList.add("steady-rolls-plain", "compact");
      nameHeader(message, html);
    }
    markButtonRows(html);
    discloseHeader(html);
    decorate(message, html);
    for ( const summary of html.querySelectorAll(".card-summary[data-message-id]") ) {
      const folded = game.messages.get(summary.dataset.messageId);
      if ( folded ) decorate(folded, summary, summary);
      leadDelete(summary);
    }
    showAmounts(message, html);
    markAbilities(html);
    restore(html);
    glideTypes(message, html);
  });
  if ( game.modules.get("dice-so-nice")?.active ) {
    Hooks.on("preCreateChatMessage", markRolling);
    Hooks.on("diceSoNiceMessagePreProcess", onDiceSoNicePreProcess);
    Hooks.on("createChatMessage", playDice);
    Hooks.once("ready", finishThrows);
  }
  // null: created or deleted (these hooks pass options, not changes, second).
  Hooks.on("createChatMessage", message => refreshCards(message, null));
  Hooks.on("updateChatMessage", refreshCards);
  Hooks.on("deleteChatMessage", message => refreshCards(message, null));
  Hooks.on("updateChatMessage", (message, changes) => { if ( "rolls" in changes ) refreshRerollCards(message); });
  Hooks.on("deleteChatMessage", refreshRerollCards);
  Hooks.on("dnd5e.rollAttackV2", onRollAttack);
  Hooks.on("dnd5e.rollDeathSaveV2", onRollDeathSave);
  Hooks.on("dnd5e.postRollDeathSave", onPostRollDeathSave);
  Hooks.on("createChatMessage", onDeathSave);
  Hooks.on("deleteChatMessage", onDeathSave);
  Hooks.on("createChatMessage", onInitiativeRoll);
  Hooks.on("deleteChatMessage", onInitiativeRoll);
  Hooks.on("updateCombatant", onUpdateCombatant);
  Hooks.on("deleteCombatant", onDeleteCombatant);
  Hooks.on("deleteCombat", onDeleteCombat);
  Hooks.on("dnd5e.preRollV2", onPreRoll);
  Hooks.on("dnd5e.preUseActivity", onPreUseActivity);
  Hooks.on("dnd5e.postUseActivity", onPostUseActivity);
  Hooks.on("dnd5e.preUseActivity", onPreUseTemplate);
  Hooks.on("dnd5e.preCreateMeasuredTemplate", onPreCreateTemplate);
  Hooks.on("dnd5e.createMeasuredTemplate", onCreateTemplate);
  Hooks.on("refreshRegion", onRefreshRegion);
  Hooks.on("destroyRegion", onDestroyRegion);
  Hooks.on("canvasTearDown", onCanvasTearDown);
  Hooks.on("preUpdateRegion", onPreUpdateRegion);
  Hooks.on("dnd5e.postCreateMeasuredTemplate", onPostCreateTemplate);
  Hooks.on("updateChatMessage", onTargetsChanged);
  // The Save and Add buttons name whom they act for, so they follow the selection and targets.
  const refreshButtons = foundry.utils.debounce(() => {
    refreshSaveSubjects();
    refreshNewcomers();
  }, 50);
  Hooks.on("controlToken", refreshButtons);
  Hooks.on("targetToken", refreshButtons);
  // Only the cards showing what changed are redrawn (redraw.mjs).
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
  // After other modules' listeners, which may still add parts to the roll.
  Hooks.once("ready", () => {
    Hooks.on("dnd5e.postBuildRollConfig", onPostBuildRoll);
  });
  Hooks.on("dnd5e.postDamageRollConfiguration", onPostDamageRollConfiguration);
  Hooks.on("dnd5e.preRollInitiative", onPreRollInitiative);
});
