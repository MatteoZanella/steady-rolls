/**
 * Whom a card acts on: the message that owns its targets, the tokens its buttons act for (targeted, else selected,
 * else the user's character, else a save card's waiting targets), and changes to its targets (added, removed by hand).
 */
import { editsTargets, rollsFor } from "./access.mjs";
import { MODULE_ID, inTurn, isSaveCard, isUsage, memoOf, rolledOn, rollerOf, targetKey, usageOf } from "./common.mjs";
import { redraw } from "./redraw.mjs";
import { attackOf, isOwnCard } from "./strikes.mjs";

/** The message that owns a card's targets: its attack (dnd5e judges hits from it), else its usage card. */
export function targetsOwner(host) {
  const attack = attackOf(host);
  if ( attack?.type === "attack" ) return attack;
  return usageOf(host);
}

/** Targets removed by hand, remembered so a later save doesn't add them back. */
export function removedFrom(owner) {
  return new Set(owner?.getFlag(MODULE_ID, "removed") ?? []);
}

/** Add tokens to a card's targets. `joining` (a save joining) skips tokens removed by hand. */
export async function addTargets(owner, tokens, { joining = false } = {}) {
  const { TargetsField } = dnd5e.dataModels.chatMessage.fields;
  // By targetKey (token, else actor), as everywhere: a tokenless actor's descriptor has no token.
  const known = new Set(owner.system.targets.map(targetKey));
  const removed = removedFrom(owner);
  const added = TargetsField.getDescriptors(tokens).filter(t => !known.has(targetKey(t)) && !(joining && removed.has(targetKey(t))));
  if ( !added.length ) return;
  added.forEach(t => removed.delete(targetKey(t)));
  await owner.update({ "system.targets": [...owner.system.targets, ...added], [`flags.${MODULE_ID}.removed`]: [...removed] });
}

/** Remove a target and delete its saves on the card (where allowed), so it can save again. */
export async function forget(card, key) {
  memoOf(card.host).failures = [];
  const ids = (card.host.getAssociatedRolls?.("save") ?? [])
    .filter(save => (rollerOf(save) === key) && save.canUserModify(game.user, "delete")).map(save => save.id);
  if ( ids.length ) await ChatMessage.implementation.deleteDocuments(ids);
  return removeTarget(card.owner, key);
}

/** Queued with other target changes (saves joining) so concurrent updates don't overwrite each other. */
function removeTarget(owner, key) {
  return inTurn(owner.id, () => owner.update({
    "system.targets": owner.system.targets.filter(t => targetKey(t) !== key),
    [`flags.${MODULE_ID}.removed`]: [...removedFrom(owner).add(key)]
  }));
}

/**
 * This user's tokens for a card. `rolls`, for Roll: on a save card, every target still to roll that this user rolls for
 * (rollsFor: a player's characters, the GM's unowned), whatever is selected, as Apply acts on every row. `tokens`, for
 * Add, the only control following the canvas: the targeted, else selected, else the user's character, not yet listed;
 * with none, a STEADY_ROLLS.Targets `reason`.
 * @param {HTMLElement|null} [list]  The list as drawn; required unless a save card.
 * @returns {{ rolls: Token5e[], tokens: Token5e[], reason?: string, names?: string[] }}
 */
export function pick(host, list = null) {
  const save = isSaveCard(host);
  const { listed, waiting } = save ? saveKeys(host)
    : { listed: new Set(list ? Array.from(list.querySelectorAll("[data-key]"), row => row.dataset.key) : []), waiting: new Set() };
  const rolls = Array.from(waiting, key => {
    const document = fromUuidSync(key, { strict: false });
    return document?.object ?? document?.getActiveTokens?.()[0] ?? null;
  }).filter(token => token?.actor && rollsFor(token));
  const none = { rolls, tokens: [], reason: "AddNone" };
  if ( !save && !list ) return none;
  if ( !editsTargets(targetsOwner(host)) ) return none;
  const has = token => listed.has(token.document.uuid) || listed.has(token.actor.uuid);
  const tiers = [Array.from(game.user.targets), canvas.tokens?.controlled ?? [], game.user.character?.getActiveTokens().slice(0, 1) ?? []];
  let why = null;
  for ( const tier of tiers ) {
    const actors = tier.filter(token => token?.actor);
    const tokens = actors.filter(token => !has(token));
    if ( tokens.length ) return { rolls, tokens };
    const known = actors.filter(has);
    if ( !why && known.length ) why = { reason: "AddListed", names: known.map(token => token.name) };
  }
  return { ...none, ...why };
}

/** A save card's listed keys (its targets and who rolled, less those removed by hand) and its targets still to roll. */
function saveKeys(host) {
  const rolled = rolledOn(host);
  const targets = host.system.targets.map(targetKey);
  const removed = removedFrom(host);
  return {
    listed: new Set([...targets, ...[...rolled].filter(key => !removed.has(key))]),
    waiting: new Set(targets.filter(key => !rolled.has(key)))
  };
}

/** updateChatMessage: redraw standalone damage cards showing these targets; Foundry and dnd5e redraw the rest. */
export function onTargetsChanged(message, changes) {
  if ( !foundry.utils.hasProperty(changes, "system.targets") ) return;
  const usage = usageOf(message);
  if ( !isUsage(usage) ) return;
  for ( const roll of usage.getAssociatedRolls() ) {
    if ( isOwnCard(roll) && (targetsOwner(roll)?.id === message.id) ) redraw(roll, "its targets changed");
  }
}

/** preCreateChatMessage: a self-only activity's usage card targets the user's token. */
export function onPreCreateSelfTarget(message) {
  if ( !isUsage(message) || message.system.targets?.length ) return;
  const activity = message.getAssociatedActivity?.();
  const token = (activity?.target?.affects?.type === "self") ? activity.getUsageToken?.() : null;
  if ( !token ) return;
  const { TargetsField } = dnd5e.dataModels.chatMessage.fields;
  message.updateSource({ "system.targets": TargetsField.getDescriptors([token]) });
}
