/**
 * One card per attack. Every roll keeps the usage card as its origin, as in dnd5e; only
 * where rolls are shown changes:
 * - the usage card shows the first attack and its damage; each later attack gets its own
 *   "strike card" with its damage;
 * - the Attack button sits below the rolls; Damage (or Healing) is a box where its roll will
 *   show; once used, each becomes its "again" button below (its icon
 *   with a plus): a new card at its level, a strike card for Attack, a damage-only card for
 *   Damage and Healing.
 * Flags set at creation: `strike` (number) on attacks, `attack` (id of its attack) on damage,
 * `own` on damage with a card of its own.
 * dnd5e has no damage-to-attack link: its Damage button uses the latest attack.
 */
import { DAMAGE_TYPES, MODULE_ID, TEMPLATES, attempt, dropGroup, format, hasDamage, isUsage, named, summariesOn, tagIcon, typeStyle, usageOf } from "./common.mjs";
import { diceLanded, releaseDice } from "./dice.mjs";
import { redraw } from "./redraw.mjs";

const STRIKE_TEMPLATE = `${TEMPLATES}/strike-card.hbs`;
const USAGE_TEMPLATE = `${TEMPLATES}/usage-card.hbs`;
const DAMAGE_TEMPLATE = `${TEMPLATES}/damage-card.hbs`;
/** Damage types shown by their icon in a damage row; past that, a count. */
const SHOWN_TYPES = 3;

/** How an attack attacks: unarmed, or dnd5e's action type in its mode (melee or ranged, weapon or spell). */
function attackKind(activity, mode) {
  if ( activity?.attack?.type?.classification === "unarmed" ) return "unarmed";
  const type = activity?.getActionType?.(mode);
  return ATTACK_ICONS[type] ? type : "mwak";
}
/** An attack caption's icon, by its kind: fist, sword, bow, a hand or a wand with sparkles. */
const ATTACK_ICONS = {
  unarmed: "fa-hand-fist", mwak: "fa-sword", rwak: "fa-bow-arrow", msak: "fa-hand-sparkles", rsak: "fa-wand-sparkles"
};
/** Buttons rolled once per card, by the message type of their roll: "again" once rolled. */
const ONE_SHOT = { rollDamage: "damage", rollHealing: "healing" };
/** Card action for a damage roll that belongs to the card's attack. */
const DAMAGE_ACTION = "steadyRollsDamage";
/** Card action for a damage or healing roll with a card of its own. */
const AGAIN_ACTION = "steadyRollsAgain";
/** Tooltips of the "again" buttons, by dnd5e's action. */
const AGAIN_LABELS = {
  rollAttack: "STEADY_ROLLS.Again.attack",
  rollDamage: "STEADY_ROLLS.Again.damage",
  rollHealing: "STEADY_ROLLS.Again.healing"
};


/** Number of an attack on its usage card. */
function strikeNumber(attack) {
  return attack.getFlag(MODULE_ID, "strike") ?? 1;
}

/** Number of the latest attack on a usage card, 0 before any. */
function latestStrike(usage) {
  return usage.getAssociatedRolls("attack").reduce((n, a) => Math.max(n, strikeNumber(a)), 0);
}

/** Whether an attack has its own card: any attack after the first. */
function isStrikeCard(message) {
  return summariesOn() && (message?.type === "attack") && isUsage(message.system?.origin)
    && (strikeNumber(message) > 1);
}

/** Whether a damage or healing roll has a card of its own (an "again" roll). */
export function isOwnCard(message) {
  return summariesOn() && DAMAGE_TYPES.has(message?.type) && !!message.getFlag(MODULE_ID, "own");
}

/** The card that shows a roll: its usage card or its strike card. Null if not folded. */
export function hostOf(message) {
  const usage = message.system?.origin;
  if ( !isUsage(usage) || isStrikeCard(message) || isOwnCard(message) ) return null;
  if ( DAMAGE_TYPES.has(message.type) ) {
    const attack = game.messages.get(message.getFlag(MODULE_ID, "attack"));
    if ( isStrikeCard(attack) && (attack.system.origin?.id === usage.id) ) return attack;
  }
  return usage;
}

/** Rolls shown inside a card, in the order they were made. */
export function rollsOf(host) {
  return usageOf(host).getAssociatedRolls().filter(m => hostOf(m)?.id === host.id);
}

/** The attack a card is about: a strike card's own, a damage card's, or the usage card's first. */
export function attackOf(host) {
  if ( DAMAGE_TYPES.has(host.type) ) return game.messages.get(host.getFlag(MODULE_ID, "attack")) ?? null;
  if ( !isUsage(host) ) return host;
  return host.getAssociatedRolls("attack").find(a => !isStrikeCard(a)) ?? null;
}

/** Which of the card's actions are still open. */
function openActions(host) {
  const number = isUsage(host) ? 1 : strikeNumber(host);
  return {
    // Only the newest card offers the next attack.
    attack: number >= latestStrike(usageOf(host)),
    damage: !rollsOf(host).some(m => DAMAGE_TYPES.has(m.type))
  };
}

/**
 * The latest strike number given out on this client, by usage card, and when: attacks made before
 * the one before is created (a double click) are numbered apart. Only for a moment (NUMBERED_MS):
 * past it, the card's attacks say (one deleted, or not created after all, gives its number back).
 */
const numbered = new Map();

/** How long a number given out is held for an attack still being created. */
const NUMBERED_MS = 5000;

/** Number the attack, or link the damage to the latest attack, as the message is created. */
export function onPreCreateMessage(message) {
  const usage = message.system?.origin;
  if ( !isUsage(usage) ) return;
  if ( (message.type === "attack") && (message.getFlag(MODULE_ID, "strike") === undefined) ) {
    const held = numbered.get(usage.id);
    const reserved = (held && ((Date.now() - held.at) < NUMBERED_MS)) ? held.number : 0;
    const number = Math.max(latestStrike(usage), reserved) + 1;
    numbered.set(usage.id, { number, at: Date.now() });
    message.updateSource({ [`flags.${MODULE_ID}.strike`]: number });
  }
  else if ( DAMAGE_TYPES.has(message.type) && !message.getFlag(MODULE_ID, "attack") ) {
    const latest = usage.getAssociatedRolls("attack").at(-1);
    if ( latest ) message.updateSource({ [`flags.${MODULE_ID}.attack`]: latest.id });
  }
}

/**
 * On message create, update (with its changes) and delete: re-render the cards affected. dnd5e
 * refreshes only the usage card; strike card buttons depend on the other attacks.
 */
export function refreshCards(message, changes) {
  // Each card once, and not the message itself, which Foundry redraws.
  const cards = new Set();
  const createdOrDeleted = !changes;
  // Rolls changed (a switch, a reroll), or dice landed: the card showing the roll.
  changes ??= {};
  const landed = foundry.utils.hasProperty(changes, `flags.${MODULE_ID}`) && !message.getFlag(MODULE_ID, "rolling");
  // Its targets changed: a strike card showing it (dnd5e redraws a usage card for its system).
  const changed = landed || ("rolls" in changes);
  const host = (changed || ("system" in changes)) ? hostOf(message) : null;
  if ( host && (changed || !isUsage(host)) ) cards.add(host);
  const usage = message.system?.origin;
  const live = isUsage(usage) && game.messages.has(usage.id);
  // A save made, changed (advantage, a reroll, Legendary Resistance) or deleted: dnd5e caches the
  // usage card's outcomes, which halve the damage of those who saved; drawn again from scratch,
  // with its damage.
  const saveChanged = createdOrDeleted || changed || ("system" in changes);
  if ( live && (message.type === "save") && saveChanged ) {
    usage.reset();
    cards.add(usage);
    for ( const damage of usage.getAssociatedRolls("damage") ) cards.add(damage);
  }
  // A roll made or deleted: the other strike cards (their buttons follow which attacks and rolls
  // there are; a roll's own change reaches the card showing it, above).
  if ( live && createdOrDeleted ) {
    for ( const attack of usage.getAssociatedRolls("attack") ) {
      if ( isStrikeCard(attack) && (attack.id !== message.id) ) cards.add(attack);
    }
  }
  for ( const card of cards ) redraw(card, `${message.type} ${message.id} ${createdOrDeleted ? "made or deleted" : "changed"}`);
}

/**
 * Roll the damage (or healing) of a usage card, for one of its attacks if any: with that
 * attack's crit, ammunition and mode. Consumed resources and scaling come from the usage card,
 * as in Activity#onChatAction.
 * @param {ChatMessage5e} usage
 * @param {ChatMessage5e|null} attack
 * @param {PointerEvent} [event]         The button click, if any.
 * @param {object} [options]
 * @param {boolean} [options.configure]  Show the dialog regardless of fast-forward.
 * @param {boolean} [options.own]        Give the roll a card of its own.
 */
async function rollStrikeDamage(usage, attack, event, { configure, own } = {}) {
  const base = usage.getAssociatedActivity();
  if ( !base ) return;
  const consumed = base.createConsumedFlag(usage.getAssociatedActor(), usage.system.deltas);
  const scaling = usage.system.scaling ?? 0;
  const item = (consumed || scaling)
    ? base.item.clone({ "flags.dnd5e": { consumed, scaling } }, { keepId: true })
    : base.item;
  const activity = item.system.activities.get(base.id);
  const { ability, ammunitionItem: ammunition, mode: attackMode } = attack?.system ?? {};
  const isCritical = attack?.rolls[0]?.isCritical;
  const dialog = isCritical ? { options: { defaultButton: "critical" } } : {};
  if ( configure ) dialog.configure = true;
  const message = { data: { system: { origin: usage.id } } };
  if ( attack ) foundry.utils.setProperty(message.data, `flags.${MODULE_ID}.attack`, attack.id);
  if ( own ) foundry.utils.setProperty(message.data, `flags.${MODULE_ID}.own`, true);
  return activity.rollDamage({ event, ability, ammunition, attackMode, isCritical }, dialog, message);
}

/** Card action: roll the damage of the attack shown on the clicked card. */
async function onDamageAction(event, target) {
  return rollFromCard(this.parent, event, target);
}

/** Card action: roll the damage or healing of the clicked card again, as a card of its own. */
async function onAgainAction(event, target) {
  return rollFromCard(this.parent, event, target, { own: true });
}

/** Roll from a card's button, for the card it sits on (a strike or damage card, or the usage card). */
async function rollFromCard(usage, event, target, options) {
  const host = game.messages.get(target.closest("[data-steady-rolls-host]")?.dataset.steadyRollsHost) ?? usage;
  target.disabled = true;
  await attempt("roll the damage", () => rollStrikeDamage(usage, attackOf(host), event, options));
  target.disabled = false;
}

/** A button as its "again" version: its icon with a plus, its own tooltip, and optionally another action. */
function again(button, action = button.action) {
  // An icon: dnd5e's full label as its tooltip, no short label (which would make it a labelled button).
  return {
    ...button, action, label: { value: AGAIN_LABELS[button.action] ?? button.label?.value ?? button.label },
    dataset: { ...button.dataset, action, steadyRollsAgain: "" }
  };
}

/**
 * A button's label as dnd5e 6.1 names it. Cards made before 6.1 saved their buttons' labels as keys
 * that 6.1 split into a full and a short one ("DND5E.TARGET.Action.PlaceTemplate" became
 * ".Full" and ".Short"): such a key would show as it is.
 */
function relabel(button) {
  const value = button.label?.value;
  if ( !value || game.i18n.has(value) || !game.i18n.has(`${value}.Full`) ) return button;
  const short = button.label.short ?? (game.i18n.has(`${value}.Short`) ? `${value}.Short` : undefined);
  return { ...button, label: { ...button.label, value: `${value}.Full`, short } };
}

/** The summaries of a strike card's rolls, as dnd5e renders a usage card's. */
async function renderSummaries(messages) {
  const summaries = await Promise.all(messages.filter(m => m.visible).map(async m => ({
    id: m.id, html: await m.system.render({ summary: true })
  })));
  return summaries.filter(s => s.html);
}

/**
 * The card's damage (or healing) still to roll, out of its button row: drawn where it will show, as
 * its row will be, empty (pending-roll.hbs): its tag's icon (magical, mundane, healing), what to do,
 * then where the total goes, its types' icons and a die. It rolls it.
 */
function takePendingRoll(context, host) {
  if ( !summariesOn() ) return;
  takePendingAttack(context, host);
  const groups = context.buttonGroups;
  const action = [DAMAGE_ACTION, "rollDamage", "rollHealing"].find(a => groups?.[a]?.entries.length === 1);
  const usage = usageOf(host);
  const activity = usage.getAssociatedActivity();
  // Without its button (dnd5e gives it to the card's author only): waiting, if it is still to roll.
  if ( !action ) return void (context.pendingRoll = waitingRoll(host, usage, activity));
  const healing = action === "rollHealing";
  const [button] = groups[action].entries;
  dropGroup(context, action);
  context.pendingRoll = pendingRoll(host, usage, activity, healing, button);
}

/**
 * A usage card's first attack still to roll, out of its button row, as the attack's box will be
 * (pending-roll.hbs): its caption (its kind's icon, Attack), the call in its total's place; for who
 * has no button (dnd5e gives it to the card's author), waiting. Only a single Attack button (a
 * weapon with several modes keeps dnd5e's menu), and only before the first attack: then its again
 * button stays in the row.
 */
function takePendingAttack(context, host) {
  const usage = usageOf(host);
  const activity = usage?.getAssociatedActivity();
  if ( !isUsage(host) || (activity?.type !== "attack") || latestStrike(usage) ) return;
  const group = context.buttonGroups?.rollAttack;
  const button = (group?.entries.length === 1) ? group.entries[0] : null;
  if ( group && (!button || ("steadyRollsAgain" in (button.dataset ?? {}))) ) return;
  if ( button ) dropGroup(context, "rollAttack");
  const name = game.i18n.localize("DND5E.Attack");
  const label = activity.getActionLabel?.()?.join(" · ") || name;
  context.pendingAttack = {
    ...button, kind: "attack", host: host.id, usage: usage.id, die: "fa-dice-d20",
    caption: {
      icon: ATTACK_ICONS[attackKind(activity)], text: name, label,
      // Its bonus to hit, for who observes the attacker (its sheet shows it): a monster's is its stat block's.
      badge: usage.getAssociatedActor?.()?.testUserPermission(game.user, "OBSERVER") ? (activity.labels?.toHit || null) : null
    },
    label: format("STEADY_ROLLS.Roll.Call", { roll: name }),
    waiting: (!button || button.hidden) ? game.i18n.localize("STEADY_ROLLS.Roll.Pending") : null
  };
}

/** A card's damage or healing still to roll, as pending-roll.hbs draws it: its button's (dnd5e's), or waiting without one. */
function pendingRoll(host, usage, activity, healing, button = null) {
  const config = healing ? CONFIG.DND5E.healingTypes : CONFIG.DND5E.damageTypes;
  const parts = healing ? [activity?.healing].filter(Boolean) : (activity?.damage?.parts ?? []);
  const types = [...new Set(parts.flatMap(part => [...(part.types ?? [])]))]
    .map(key => ({ label: config[key]?.label, src: config[key]?.icon, style: typeStyle(key, config[key]?.color?.css) }))
    .filter(type => type.src).slice(0, SHOWN_TYPES);
  // A spell's item is magical too (dnd5e adds "mgc" to its properties), and so its rolls.
  const properties = activity?.item?.system.properties;
  const label = game.i18n.localize(`STEADY_ROLLS.Pending.${healing ? "healing" : "damage"}`);
  const name = game.i18n.localize(healing ? "DND5E.HEAL.FIELDS.healing.label" : "DND5E.Damage");
  const tag = { icon: tagIcon(healing, properties), label: name };
  return {
    ...button, host: host.id, usage: usage.id, types, label, die: "fa-dice-d6", tag, text: name,
    // Who can't roll it: waiting for it.
    waiting: (!button || button.hidden) ? game.i18n.localize("STEADY_ROLLS.Roll.Pending") : null
  };
}

/** For who has no button to roll it: a card's damage or healing, while still to roll; null otherwise. */
function waitingRoll(host, usage, activity) {
  const healing = !hasDamage(activity) && !!activity?.healing;
  if ( !hasDamage(activity) && !healing ) return null;
  if ( rollsOf(host).some(m => DAMAGE_TYPES.has(m.type)) ) return null;
  return pendingRoll(host, usage, activity, healing);
}

/** Usage card: buttons below the rolls, "again" once used; shows only its own rolls. */
export function withStrikeUsage(Base) {
  const Subclass = class extends Base {
    static metadata = Object.freeze(foundry.utils.mergeObject(super.metadata, {
      actions: { [DAMAGE_ACTION]: onDamageAction, [AGAIN_ACTION]: onAgainAction },
      template: USAGE_TEMPLATE
    }, { inplace: false }));

    /** @override */
    _prepareButtons() {
      return this.strikeButtons(super._prepareButtons().map(relabel), this.parent);
    }

    /** @inheritDoc */
    async _prepareContext(options) {
      const context = await super._prepareContext(options);
      if ( context.summaries ) {
        const shown = new Set(rollsOf(this.parent).map(m => m.id));
        // In the order they are made in play, not rolled: the attack, the others, then the damage.
        const rank = s => ({ attack: 0, damage: 2, healing: 2 }[game.messages.get(s.id)?.type] ?? 1);
        context.summaries = context.summaries.filter(s => shown.has(s.id)).sort((a, b) => rank(a) - rank(b));
      }
      if ( !context.content ) takePendingRoll(context, this.parent);
      return context;
    }

    /**
     * Used roll buttons become "again" buttons; on attack cards, Damage also goes to the card's
     * attack, and only the newest card offers the next attack.
     */
    strikeButtons(buttons, host) {
      if ( !summariesOn() ) return buttons;
      if ( this.parent.getAssociatedActivity()?.type !== "attack" ) {
        const rolled = new Set(rollsOf(host).map(m => m.type));
        return buttons.map(b => rolled.has(ONE_SHOT[b.action]) ? again(b, AGAIN_ACTION) : b);
      }
      const open = openActions(host);
      return buttons.map(button => {
        if ( button.action === "rollAttack" ) {
          if ( !open.attack ) return { ...button, hidden: true };
          return latestStrike(usageOf(host)) ? again(button) : button;
        }
        if ( button.action !== "rollDamage" ) return button;
        if ( !open.damage ) return again(button, AGAIN_ACTION);
        return { ...button, action: DAMAGE_ACTION, dataset: { ...button.dataset, action: DAMAGE_ACTION } };
      });
    }

    /** Button groups for a strike card (the attack actions) or a damage card (its "again" button). */
    strikeButtonGroups(host) {
      const buttons = Base.prototype._prepareButtons.call(this).map(relabel);
      const context = {
        buttons: isOwnCard(host)
          ? buttons.filter(b => ONE_SHOT[b.action] === host.type).map(b => again(b, AGAIN_ACTION))
          : this.strikeButtons(buttons, host)
            .filter(b => ["rollAttack", DAMAGE_ACTION, AGAIN_ACTION].includes(b.action)),
        rows: {}
      };
      this._prepareButtonGroups(context);
      return context.buttonGroups;
    }
  };
  return named(Subclass, Base);
}

/** Attack: attacks after the first render as their own card. */
export function withStrikeAttack(Base) {
  const Subclass = class extends Base {
    /** @override */
    get summaryTemplate() {
      return isStrikeCard(this.parent) ? "" : super.summaryTemplate;
    }

    /** @override */
    get template() {
      return isStrikeCard(this.parent) ? STRIKE_TEMPLATE : super.template;
    }

    /**
     * The attack's caption: its kind's icon (fist, sword, bow, hand, wand), named in full with
     * dnd5e's tags in its tooltip (Melee Weapon Attack…); Attack; its mode when the weapon has more
     * than one.
     * @inheritDoc
     */
    async _prepareContext(options) {
      const context = await super._prepareContext(options);
      const activity = this.parent.getAssociatedActivity();
      const modes = activity?.item?.system.attackModes?.length ?? 0;
      const kind = attackKind(activity, this.mode);
      context.caption = {
        icon: ATTACK_ICONS[kind],
        text: game.i18n.localize("DND5E.Attack"),
        label: activity?.getActionLabel?.(this.mode).join(" · ") || game.i18n.localize("DND5E.Attack"),
        context: (modes > 1) ? CONFIG.DND5E.attackModes[this.mode]?.label : null
      };
      if ( options?.summary || !isStrikeCard(this.parent) ) return context;
      const usage = this.origin;
      const number = strikeNumber(this.parent);
      if ( context.header ) context.header = {
        ...context.header, subtitle: `${game.i18n.localize("DND5E.Attack")} ${number}`
      };
      context.strike = { hostId: this.parent.id, usageId: usage.id, number };
      context.summaries = await renderSummaries(rollsOf(this.parent));
      if ( usage.getAssociatedActivity() ) context.buttonGroups = usage.system.strikeButtonGroups?.(this.parent);
      takePendingRoll(context, this.parent);
      return context;
    }
  };
  return named(Subclass, Base);
}

/** Damage and healing: an "again" roll is its own card, its header naming the attack it belongs to. */
export function withOwnCard(Base) {
  const Subclass = class extends Base {
    /** @override */
    get summaryTemplate() {
      return isOwnCard(this.parent) ? "" : super.summaryTemplate;
    }

    /** @override */
    get template() {
      return isOwnCard(this.parent) ? DAMAGE_TEMPLATE : super.template;
    }

    /**
     * The roll's tag, its icon (magical, mundane or healing; named in its tooltip), then as context,
     * of dnd5e's tags, only the properties, which decide what resists the damage (silvered): the
     * card says the rest. Its row shows the icon of each type, with how much of it, by its total.
     * @inheritDoc
     */
    async _prepareContext(options) {
      const context = await super._prepareContext(options);
      const rolled = new Set(this.parent.rolls.flatMap(roll => roll.options.properties ?? []));
      if ( (options?.summary || isOwnCard(this.parent)) && context.rows?.properties ) {
        const kept = new Set(Array.from(rolled, property => CONFIG.DND5E.itemProperties[property]?.label));
        context.rows.properties.entries = context.rows.properties.entries.filter(entry => kept.has(entry.label));
      }
      const healing = this.parent.type === "healing";
      const label = game.i18n.localize(healing ? "DND5E.HEAL.FIELDS.healing.label" : "DND5E.Damage");
      // Magical damage is its icon, a sparkle instead of a burst, and named in its tooltip; other properties in words.
      const magicLabel = CONFIG.DND5E.itemProperties?.mgc?.label;
      const magical = !healing && rolled.has("mgc");
      const properties = (context.rows?.properties?.entries ?? []).map(e => e.label).filter(l => !magical || (l !== magicLabel));
      context.tag = {
        icon: tagIcon(healing, rolled), text: label,
        label: magical ? `${label} · ${magicLabel}` : label, context: properties.join(" · ")
      };
      const types = damageTypes(context.isPrivate ? [] : (context.parts ?? []));
      context.types = { shown: types.slice(0, SHOWN_TYPES), more: types.length - SHOWN_TYPES };
      const attack = game.messages.get(this.parent.getFlag(MODULE_ID, "attack"));
      if ( isOwnCard(this.parent) && context.header && (attack?.type === "attack") ) {
        const strike = `${game.i18n.localize("DND5E.Attack")} ${strikeNumber(attack)}`;
        context.header = { ...context.header, subtitle: [context.header.subtitle, strike].filterJoin(" • ") };
      }
      return context;
    }
  };
  return named(Subclass, Base);
}

/**
 * A damage's types, one each with its total ("14 Fire"), its icon and its colour toned toward the
 * text colour (CSS), as dnd5e defines them.
 */
function damageTypes(parts) {
  const types = new Map();
  for ( const part of parts ) {
    const type = types.get(part.type) ?? { total: 0, label: part.label, src: part.config?.icon, style: typeStyle(part.type, part.config?.color?.css) };
    type.total += part.total;
    types.set(part.type, type);
  }
  return Array.from(types.values(), t => ({ ...t, label: `${t.total} ${t.label}` })).filter(t => t.src);
}

/** The buttons of a damage-only card, as on a strike card: the card acts for its usage card. */
let ownCardButtons;
export function addOwnCardButtons(message, html) {
  const usage = message.system?.origin;
  if ( !isOwnCard(message) || !isUsage(usage) || !usage.getAssociatedActivity() ) return;
  const buttonGroups = usage.system.strikeButtonGroups?.(message);
  if ( foundry.utils.isEmpty(buttonGroups ?? {}) ) return;
  ownCardButtons ??= Handlebars.compile(
    '<div data-message-id="{{ usageId }}" data-steady-rolls-host="{{ hostId }}">{{> "dnd5e.card-buttons" }}</div>'
  );
  html.querySelector(".message-content")?.insertAdjacentHTML("beforeend",
    ownCardButtons({ buttonGroups, usageId: usage.id, hostId: message.id }));
}

/**
 * Chat message: deleting a card deletes the cards that belong to it, as dnd5e does for folded
 * rolls: a usage card its strike and damage-only cards, a strike card its rolls and damage-only
 * cards. Only those the user can delete, so one card made by someone else doesn't block the rest.
 */
export function withStrikeCascade(Base) {
  const Subclass = class extends Base {
    /** @inheritDoc */
    static async _preDeleteOperation(documents, operation, user) {
      const ids = new Set(operation.ids);
      for ( const message of documents ) {
        if ( !isUsage(message) && !isStrikeCard(message) ) continue;
        for ( const roll of usageOf(message).getAssociatedRolls() ) {
          const ownCard = isOwnCard(roll);
          const belongs = isUsage(message) ? (isStrikeCard(roll) || ownCard)
            : ((hostOf(roll)?.id === message.id) || (ownCard && (roll.getFlag(MODULE_ID, "attack") === message.id)));
          if ( belongs && roll.canUserModify(user, "delete") ) ids.add(roll.id);
        }
      }
      operation.ids = Array.from(ids);
      return super._preDeleteOperation(documents, operation, user);
    }
  };
  return named(Subclass, Base);
}

/** dnd5e.postUseActivity: roll a save activity's damage with its card, if chosen (dnd5e waits for the button). */
export function onPostUseActivity(activity, usageConfig, results) {
  if ( (activity.type !== "save") || !activity.damage?.parts?.length ) return;
  if ( !game.settings.get(MODULE_ID, "autoSaveDamage") || (usageConfig.subsequentActions === false) ) return;
  const usage = results?.message;
  if ( usage?.id && game.messages.has(usage.id) ) attempt("roll the save's damage", () => rollStrikeDamage(usage, null, usageConfig.event));
}

/** Automatic damage after an attack from a card. */
export async function onRollAttack(rolls, { subject } = {}) {
  const mode = game.settings.get(MODULE_ID, "autoDamage");
  if ( mode === "never" ) return;
  const attack = rolls?.[0]?.parent;
  if ( (attack?.type !== "attack") || !isUsage(attack.system.origin) ) return;
  if ( !hasDamage(subject) ) return;
  const usage = attack.system.origin;
  const configure = !!attack.getFlag(MODULE_ID, "dialog");
  if ( mode === "always" ) {
    // With Dice So Nice, the attack's dice wait for this roll (dice.mjs).
    try {
      await rollStrikeDamage(usage, attack, undefined, { configure });
    } finally {
      releaseDice(attack);
    }
    return;
  }
  // On hit: at least one target hit (none without targets), after the attack's dice land.
  if ( !attack.system.evaluatedTargets.some(t => !t.isMiss) ) return;
  await diceLanded(attack);
  return rollStrikeDamage(usage, attack, undefined, { configure });
}
