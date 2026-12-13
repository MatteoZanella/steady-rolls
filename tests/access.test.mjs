// @vitest-environment node
import { beforeEach, describe, expect, it } from "vitest";

/**
 * The target list's visibility, as one table (scripts/access.mjs): who sees and does what, by the
 * user (GM, or a player and its permission on the target's actor) and dnd5e's settings.
 */

const MODULE = "steady-rolls";

/** A target's actor, as a user has it: its owner, an observer, or neither. */
const actor = tier => ({
  isOwner: tier === "owner",
  testUserPermission: (user, level) => (level === "OBSERVER") && ["owner", "observer"].includes(tier)
});

/** The policy, fresh, for a user (gm, or a player) with dnd5e's settings. */
async function load({ gm = false, damageTray = false, effectsTray = false, showResisted } = {}) {
  game.user.isGM = gm;
  dnd5e.settings = { allowPlayerDamageTray: damageTray, allowPlayerEffectsTray: effectsTray };
  const settings = await import("../scripts/settings.mjs");
  settings.registerSettings();
  if ( showResisted !== undefined ) await game.settings.set(MODULE, "showResisted", showResisted);
  return import("../scripts/access.mjs");
}

beforeEach(() => {
  globalThis.dnd5e ??= {};
});

describe("a target's tier", () => {
  it("is act for its owner (the GM owns every actor), see for an observer, glance for anyone else or no actor", async () => {
    const { tierOf, observes } = await load();
    expect(["owner", "observer", "none"].map(t => tierOf(actor(t)))).toEqual(["act", "see", "glance"]);
    expect(tierOf(null)).toBe("glance");
    expect(["owner", "observer", "none"].map(t => observes(actor(t)))).toEqual([true, true, false]);
  });

  it("is a row for who observes it, unless dnd5e hides the attack's result; a pill otherwise, but for an AC to update", async () => {
    const { isRow } = await load();
    const table = [
      ["act", {}, true], ["see", {}, true], ["glance", {}, false],
      ["act", { hidden: true }, false], ["see", { hidden: true }, false],
      ["glance", { acNow: { label: "AC 18" } }, true]
    ];
    for ( const [tier, row, expected] of table ) expect(isRow(tier, row), `${tier} ${JSON.stringify(row)}`).toBe(expected);
  });
});

describe("an attack's outcome and AC", () => {
  it("show as dnd5e shows them (attackRollVisibility), and always to who observes the target", async () => {
    const { attackSight } = await load();
    const hidden = { showAC: false, showResult: false };
    expect(attackSight(hidden, actor("none"))).toEqual({ ac: false, result: false });
    expect(attackSight(hidden, actor("observer"))).toEqual({ ac: true, result: true });
    expect(attackSight(hidden, actor("owner"))).toEqual({ ac: true, result: true });
    expect(attackSight({ showAC: true, showResult: false }, actor("none"))).toEqual({ ac: true, result: false });
  });
});

describe("a save on a card", () => {
  // `challenge`: dnd5e's displayResult, the DC of the card it was made on (its own author always sees its own: not asked).
  const save = ({ visible = true, challenge = false, success = false, resisted = false, owner = false } = {}) => ({
    rolls: [{ total: 7, isSuccess: success, isFailure: !success }], isContentVisible: visible,
    shouldDisplayChallenge: true, system: { resisted, forceSuccess: resisted, displayResult: challenge },
    getAssociatedActor: () => ({ isOwner: owner })
  });

  it("shows its total if its roll is visible, its result only to who sees the DC it was against (dnd5e), nothing while rolling", async () => {
    const { saveSight } = await load();
    // A player's own save against a GM's spell (challengeVisibility "player"): the GM's DC, no result.
    expect(saveSight(save())).toEqual({ total: true, result: null, resisted: false });
    expect(saveSight(save({ challenge: true }))).toMatchObject({ result: "failure" });
    expect(saveSight(save({ success: true, challenge: true }))).toMatchObject({ result: "success" });
    expect(saveSight(save({ visible: false, challenge: true }))).toEqual({ total: false, result: null, resisted: false });
    expect(saveSight(save({ challenge: true }), { rolling: true })).toEqual({ total: false, result: null, resisted: false });
  });

  it("follows the roll on its own: its own challenge, for a message without dnd5e's displayResult", async () => {
    const { seesChallenge } = await load();
    expect(seesChallenge({ shouldDisplayChallenge: true, system: {} })).toBe(true);
    expect(seesChallenge({ shouldDisplayChallenge: true, system: { displayResult: false } })).toBe(false);
  });

  it("shows Legendary Resistance to the GM and its owner always, to others as the GM chooses", async () => {
    let access = await load();
    const resisted = save({ resisted: true, challenge: true });
    expect(access.saveSight(resisted)).toMatchObject({ result: "success", resisted: true }); // Shown by default.
    access = await load({ showResisted: false });
    expect(access.saveSight(resisted).resisted).toBe(false);
    expect(access.saveSight(save({ resisted: true, owner: true }))).toMatchObject({ resisted: true });
    access = await load({ gm: true, showResisted: false });
    expect(access.saveSight(resisted).resisted).toBe(true);
  });

  it("lets Legendary Resistance be spent by who owns the actor and may change the save", async () => {
    const { resistsFor } = await load();
    const message = (owner, modifies) => ({ getAssociatedActor: () => ({ isOwner: owner }), canUserModify: () => modifies });
    expect([message(true, true), message(true, false), message(false, true), null].map(resistsFor)).toEqual([true, false, false, false]);
  });
});

describe("damage and effects", () => {
  it("show amounts of a visible damage roll to who observes the target", async () => {
    const { observes, visibleDamage } = await load();
    expect(visibleDamage({ isContentVisible: false })).toBeNull();
    expect(["owner", "observer", "none"].map(t => observes(actor(t)))).toEqual([true, true, false]);
  });

  it("let the GM apply to any target, a player only to its own if dnd5e lets players (allowPlayerDamageTray)", async () => {
    const table = [
      [{ gm: true }, ["owner"], true],
      [{}, ["owner"], false], [{ damageTray: true }, ["owner"], true],
      [{ damageTray: true }, ["observer"], false], [{ damageTray: true }, ["none"], false]
    ];
    for ( const [user, [tier], expected] of table ) {
      const { appliesDamageTo } = await load(user);
      expect(appliesDamageTo(actor(tier)), `${JSON.stringify(user)} ${tier}`).toBe(expected);
    }
  });

  it("let the GM choose any target's effects, a player its own if dnd5e lets players (allowPlayerEffectsTray); observers see those given", async () => {
    const table = [
      [{ gm: true }, "owner", "choose"],
      [{}, "owner", "given"], [{ effectsTray: true }, "owner", "choose"],
      [{ effectsTray: true }, "observer", "given"], [{ effectsTray: true }, "none", null]
    ];
    for ( const [user, tier, expected] of table ) {
      const { seesEffects } = await load(user);
      expect(seesEffects(actor(tier)), `${JSON.stringify(user)} ${tier}`).toBe(expected);
    }
  });

  it("show all of them, given or still to come, to who may read the card's item (its owner, an observer), on any target", async () => {
    const table = [
      // [user, target, item, expected]: the item as the user has it.
      [{}, "owner", "observer", "known"], [{}, "observer", "owner", "known"], [{}, "none", "observer", "known"],
      [{}, "none", "limited", null], [{}, "observer", "limited", "given"], [{}, "none", null, null],
      // Who may give them still chooses them.
      [{ effectsTray: true }, "owner", "observer", "choose"]
    ];
    for ( const [user, tier, item, expected] of table ) {
      const { seesEffects } = await load(user);
      const source = item && { testUserPermission: (u, level) => (level === "OBSERVER") && (item !== "limited") };
      expect(seesEffects(actor(tier), source), `${JSON.stringify(user)} ${tier} ${item}`).toBe(expected);
    }
  });

  it("show the hit points left to who observes the target: the GM, its owner, an observer", async () => {
    expect((await load({ gm: true })).seesHitPoints(actor("none"))).toBe(true);
    expect((await load()).seesHitPoints(actor("owner"))).toBe(true); // Its sheet shows them.
    expect((await load()).seesHitPoints(actor("observer"))).toBe(true);
    expect((await load()).seesHitPoints(actor("none"))).toBe(false);
  });

  it("leave a hidden token's target out for players, as Foundry draws it; the GM sees it", async () => {
    expect((await load({ gm: true })).seesTarget({ hidden: true })).toBe(true);
    const { seesTarget } = await load();
    expect([{ hidden: true }, { hidden: false }, null].map(seesTarget)).toEqual([false, true, true]);
  });
});

describe("a card's targets", () => {
  it("are changed by who may change their owner (its author, the GM); saves rolled by a target's owner", async () => {
    const { editsTargets, rollsSaveOf } = await load();
    expect(editsTargets({ canUserModify: () => true })).toBe(true);
    expect(editsTargets({ canUserModify: () => false })).toBe(false);
    expect(editsTargets(null)).toBe(false);
    expect([actor("owner"), actor("observer"), null].map(rollsSaveOf)).toEqual([true, false, false]);
  });

  it("have their saves as the next step for their players, and for the GM only those no player owns", async () => {
    const pc = { isOwner: true, hasPlayerOwner: true };
    const monster = { isOwner: true, hasPlayerOwner: false };
    const others = { isOwner: false, hasPlayerOwner: true };
    expect([pc, monster, others, null].map((await load({ gm: true })).savesAreMine)).toEqual([false, true, false, false]);
    expect([pc, { isOwner: false, hasPlayerOwner: false }, others, null].map((await load()).savesAreMine)).toEqual([true, false, false, false]);
  });

  it("are targeted from a template as Foundry lets: a hidden token by the GM only", async () => {
    expect((await load()).targetsToken({ hidden: true })).toBe(false);
    expect((await load()).targetsToken({ hidden: false })).toBe(true);
    expect((await load({ gm: true })).targetsToken({ hidden: true })).toBe(true);
  });
});
