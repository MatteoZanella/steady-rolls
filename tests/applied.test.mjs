// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Message } from "./helpers/foundry.mjs";

const MODULE = "steady-rolls";
const HP = "system.attributes.hp";

/** An actor with hit points and flags, which its updates change as Foundry's do (`_del` deletes a key). */
function actor({ value = 30, temp = 0, max = 40, flags = {} } = {}) {
  const subject = {
    flags,
    system: { attributes: { hp: { value, temp, max } }, _source: { attributes: { hp: { tempmax: 0 } } } },
    getFlag: (scope, key) => foundry.utils.getProperty(subject.flags, `${scope}.${key}`),
    update: vi.fn(async changes => {
      for ( const [key, change] of Object.entries(changes) ) {
        if ( key.startsWith("flags.") ) {
          const path = key.slice("flags.".length).split(".");
          const last = path.pop();
          const parent = path.reduce((o, k) => (o[k] ??= {}), subject.flags);
          if ( change === _del ) delete parent[last];
          else parent[last] = change;
        }
        else if ( key === `${HP}.value` ) subject.system.attributes.hp.value = change;
        else if ( key === `${HP}.temp` ) subject.system.attributes.hp.temp = change;
      }
    })
  };
  return subject;
}

/** Apply damage as dnd5e does: the pre hook sees the updates, which are then made. */
async function applyDamage(module, subject, amount, updates, origin, options = {}) {
  module.onPreApplyDamage(subject, amount, updates, { origin, ...options });
  await subject.update(updates);
}

beforeEach(() => {
  globalThis._del = Symbol("delete");
});

describe("applied damage", () => {
  it("is recorded on the actor, in the update that applies it, per card and application, with what was set by hand", async () => {
    const applied = await import("../scripts/applied.mjs");
    const card = game.messages.add(new Message({ type: "damage", author: "the GM" }));
    const goblin = actor();
    await applyDamage(applied, goblin, 7, { [`${HP}.value`]: 23, [`${HP}.temp`]: 0 }, card, { [MODULE]: { multiplier: 1 } });
    await applyDamage(applied, goblin, 5, { [`${HP}.value`]: 18, [`${HP}.temp`]: 0 }, card);
    expect(goblin.update).toHaveBeenCalledTimes(2); // No other write: no GM needed.
    expect(applied.appliedTo(card, goblin)).toEqual([
      { amount: 7, hp: { value: -7, temp: 0, tempmax: 0 }, by: game.user.id, choices: { multiplier: 1 } },
      { amount: 5, hp: { value: -5, temp: 0, tempmax: 0 }, by: game.user.id }
    ]);
    expect(applied.appliedTo(game.messages.add(new Message({ type: "damage" })), goblin)).toEqual([]);
  });

  it("records temporary hit points granted, which have no amount, so they can be undone", async () => {
    const applied = await import("../scripts/applied.mjs");
    const card = game.messages.add(new Message({ type: "healing" }));
    const cleric = actor();
    await applyDamage(applied, cleric, 0, { [`${HP}.value`]: 30, [`${HP}.temp`]: 8 }, card);
    expect(applied.appliedTo(card, cleric)).toEqual([{ amount: 0, hp: { value: 0, temp: 8, tempmax: 0 }, by: game.user.id }]);
    await applied.undoDamage(card, cleric);
    expect(cleric.system.attributes.hp.temp).toBe(0);
  });

  it("is undone by taking back its changes, keeping what happened since, and drops its record in the same update", async () => {
    const applied = await import("../scripts/applied.mjs");
    const card = game.messages.add(new Message({ type: "damage" }));
    const goblin = actor({ value: 30, temp: 5 });
    await applyDamage(applied, goblin, 12, { [`${HP}.value`]: 23, [`${HP}.temp`]: 0 }, card);
    goblin.system.attributes.hp.value = 20; // Hit again by something else.
    await applied.undoDamage(card, goblin);
    expect(goblin.update).toHaveBeenLastCalledWith(
      { [`${HP}.value`]: 27, [`${HP}.temp`]: 5, [`${HP}.tempmax`]: 0, [`flags.${MODULE}.applied.${card.id}`]: _del },
      { dnd5e: { concentrationCheck: false } } // Hit points taken back are not damage.
    );
    expect(applied.appliedTo(card, goblin)).toEqual([]);
  });

  it("is undone up to the hit point maximum with its temporary maximum, as it will be", async () => {
    const applied = await import("../scripts/applied.mjs");
    const card = game.messages.add(new Message({ type: "damage" }));
    const goblin = actor({ value: 45, max: 40 });
    goblin.system._source.attributes.hp.tempmax = 10; // 50 in all, with a temporary +10.
    await applyDamage(applied, goblin, 12, { [`${HP}.value`]: 33 }, card);
    await applied.undoDamage(card, goblin);
    expect(goblin.update.mock.lastCall[0][`${HP}.value`]).toBe(45); // Not cut to the base 40.
  });

  it("records nothing for damage from no card, and drops the records of cards deleted since", async () => {
    const applied = await import("../scripts/applied.mjs");
    const goblin = actor({ flags: { [MODULE]: { applied: { gone: [{ amount: 3, hp: { value: -3 } }] } } } });
    const updates = { [`${HP}.value`]: 23 };
    applied.onPreApplyDamage(goblin, 7, updates, {});
    expect(updates).toEqual({ [`${HP}.value`]: 23 });
    const card = game.messages.add(new Message({ type: "damage" }));
    await applyDamage(applied, goblin, 7, updates, card);
    expect(Object.keys(goblin.flags[MODULE].applied)).toEqual([card.id]);
  });

  it("drops the records of cards deleted since when undone too, in the same update", async () => {
    const applied = await import("../scripts/applied.mjs");
    const card = game.messages.add(new Message({ type: "damage" }));
    const goblin = actor({ value: 30, flags: { [MODULE]: { applied: { gone: [{ amount: 3, hp: { value: -3 } }] } } } });
    await applyDamage(applied, goblin, 7, { [`${HP}.value`]: 23 }, card);
    goblin.flags[MODULE].applied.gone = [{ amount: 3, hp: { value: -3 } }]; // Recorded again elsewhere, its card deleted.
    await applied.undoDamage(card, goblin);
    const [changes] = goblin.update.mock.lastCall;
    expect(changes[`flags.${MODULE}.applied.gone`]).toBe(_del);
    expect(changes[`flags.${MODULE}.applied.${card.id}`]).toBe(_del);
  });
});
