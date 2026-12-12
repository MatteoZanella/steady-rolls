/**
 * A target's armor class as its attack recorded it, and as it is now. dnd5e records each target's
 * AC on the attack when it is rolled and decides hit or miss from it; the card keeps it so, as a
 * record. When the target's AC changes (Shield, an effect, armor), its row shows a refresh button
 * to who may change the attack (redrawn as its actor changes: redraw.mjs, "ac"): clicked,
 * the recorded AC becomes the current one, and hit or miss follows. Nothing changes on its own:
 * when Shield ends, past attacks stay as they were.
 */
import { inTurn, targetKey } from "./common.mjs";

/** A target's AC now, as dnd5e records it (TargetsField.getDescriptors): null behind total cover; undefined if not found. */
export function currentAC({ actor, token } = {}) {
  const subject = (token && fromUuidSync(token, { strict: false })?.actor) ?? fromUuidSync(actor, { strict: false });
  if ( !subject ) return undefined;
  return subject.statuses?.has("coverTotal") ? null : (subject.system.attributes?.ac?.value ?? null);
}

/** Whether a target's AC changed since its attack recorded it; its AC now if so. */
export function changedAC(target) {
  const now = currentAC(target);
  return ((now !== undefined) && (now !== target.ac)) ? { now } : null;
}

/** Record a target's AC now on the attack that owns it, by its row's key. */
export function updateAC(owner, key) {
  // In turn with the other changes to its targets (picking.mjs: added, removed), read when its turn comes: none lost.
  return inTurn(owner.id, () => {
    const targets = owner.system.targets.map(t => {
      if ( targetKey(t) !== key ) return t;
      const now = currentAC(t);
      return (now === undefined) ? t : { ...t, ac: now };
    });
    return owner.update({ "system.targets": targets });
  });
}
