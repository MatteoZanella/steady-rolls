import { describe, expect, it, vi } from "vitest";
import { D20Roll, DamageRoll, Message, nextFaces } from "./helpers/foundry.mjs";

const MODULE = "steady-rolls";

async function load() {
  (await import("../scripts/settings.mjs")).registerSettings();
  return import("../scripts/modes.mjs");
}

async function d20(mode, ...results) {
  const roll = new D20Roll("1d20 + 5", {}, { advantageMode: mode });
  roll.configureModifiers();
  nextFaces(...results);
  return roll.evaluate();
}

/** A damage roll made as dnd5e does, `late` parts added after Steady Rolls read the base. */
async function damage({ isCritical = false, late = [], results = [] } = {}) {
  const { onPostBuildRoll, onPostDamageRollConfiguration } = await import("../scripts/rebuild.mjs");
  const config = { parts: ["1d8", "3"], data: {} };
  onPostBuildRoll({ hookNames: ["damage"] }, config);
  config.parts.push(...late);
  const roll = new DamageRoll(config.parts.join(" + "), {}, { ...config.options, isCritical });
  onPostDamageRollConfiguration([roll]);
  nextFaces(...results);
  return roll.evaluate();
}

/** A card with one roll button per roll, as dnd5e renders it. */
function card(message) {
  document.body.innerHTML = `<div class="card">${message.rolls.map(() => `
    <div><button class="dice-roll"><span class="d20die"></span><span class="total"></span></button></div>`
  ).join("")}</div>`;
  return document.querySelector(".card");
}

const toggles = root => [...root.querySelectorAll(".steady-rolls-mode")];
const pressed = root => toggles(root).map(t => t.ariaPressed);

describe("d20 rolls", () => {
  it("gives no toggles to a user who can't change the roll", async () => {
    const { decorateRolls } = await load();
    const message = new Message({ type: "attack", author: "someone else", rolls: [await d20(0, 7)] });
    const root = card(message);
    decorateRolls(message, root);
    expect(toggles(root)).toEqual([]);
  });

  it("shows the owner of the actor who rolled its toggles disabled, saying why, while no GM can save a change", async () => {
    const { decorateRolls } = await load();
    const message = new Message({ type: "attack", author: "the GM", rolls: [await d20(0, 7)] });
    message.getAssociatedActor = () => ({ testUserPermission: () => true });
    game.users.activeGM = null;
    const root = card(message);
    decorateRolls(message, root);
    expect(toggles(root).map(t => [t.ariaDisabled, t.ariaLabel])).toEqual([
      ["true", "DND5E.Disadvantage · STEADY_ROLLS.NeedsGM"], ["true", "DND5E.Advantage · STEADY_ROLLS.NeedsGM"]
    ]);
    game.users.activeGM = { query: vi.fn() };
    const again = card(message);
    decorateRolls(message, again);
    expect(toggles(again).map(t => !!t.ariaDisabled)).toEqual([false, false]); // The GM saves the change.
    delete game.users.activeGM;
  });

  it("switches to advantage keeping the die rolled, and tags the flavor", async () => {
    const { decorateRolls } = await load();
    const message = game.messages.add(new Message({
      type: "attack", author: game.user.id, flavor: "Longsword", rolls: [await d20(0, 7)]
    }));
    const root = card(message);
    decorateRolls(message, root);
    nextFaces(15);
    toggles(root)[1].click();
    await vi.waitFor(() => expect(message.rolls[0].options.advantageMode).toBe(1));
    expect(message.rolls[0].d20.results.map(r => r.result)).toEqual([7, 15]);
    expect(message.flavor).toBe("Longsword (DND5E.Advantage)");
  });

  it("shows advantage as one radio group: disadvantage or advantage checked, or neither; checking the checked one goes back to normal", async () => {
    const { decorateRolls } = await load();
    const message = game.messages.add(new Message({ type: "attack", author: game.user.id, rolls: [await d20(1, 7, 15)] }));
    let root = card(message);
    decorateRolls(message, root);
    const group = root.querySelector('[role="radiogroup"]');
    expect([...group.children].map(r => [r.role, r.ariaLabel, r.ariaChecked])).toEqual([
      ["radio", "DND5E.Disadvantage", "false"], ["radio", "DND5E.Advantage", "true"]
    ]);
    group.children[1].click();
    await vi.waitFor(() => expect(message.rolls[0].options.advantageMode).toBe(0));
    root = card(message);
    decorateRolls(message, root);
    expect([...root.querySelectorAll('[role="radio"]')].map(r => r.ariaChecked)).toEqual(["false", "false"]);
  });

  it("shows who can't change the roll only the mode in use, as a plain chip, and the dropped die behind the kept one", async () => {
    const { decorateRolls } = await load();
    const message = new Message({ type: "attack", author: "someone else", rolls: [await d20(-1, 7, 15)] });
    const root = card(message);
    decorateRolls(message, root);
    expect(root.querySelector("button.steady-rolls-mode")).toBeNull();
    expect(root.querySelector("span.steady-rolls-mode").ariaLabel).toBe("DND5E.Disadvantage");
    expect([...root.querySelectorAll(".steady-rolls-d20")].map(d => [d.className, d.textContent])).toEqual([
      ["steady-rolls-d20 dropped", "15"], ["steady-rolls-d20", "7"]
    ]);
    expect(root.querySelector("span.steady-rolls-mode").dataset.side).toBe("disadvantage");
  });

  it("colours a natural 20 or 1 on its die, kept or dropped", async () => {
    const { decorateRolls } = await load();
    const single = new Message({ type: "check", author: "someone else", rolls: [await d20(0, 1)] });
    let root = card(single);
    decorateRolls(single, root);
    expect(root.querySelector(".d20die").dataset.steadyRollsNatural).toBe("min");
    const pair = new Message({ type: "attack", author: "someone else", rolls: [await d20(1, 20, 1)] });
    root = card(pair);
    decorateRolls(pair, root);
    expect([...root.querySelectorAll(".steady-rolls-d20")].map(d => d.dataset.steadyRollsNatural)).toEqual(["min", "max"]);
  });

  it("shows the breakdown inline, opened by the roll, and keeps it open across a redraw", async () => {
    const { decorateRolls } = await load();
    const message = new Message({ type: "check", author: "someone else", rolls: [await d20(0, 7)] });
    const draw = () => {
      document.body.innerHTML = `<div class="card"><section class="icon-row"><button class="dice-roll">
        <span class="total"></span></button><div class="roll-breakdown" popover>7</div></section></div>`;
      const root = document.querySelector(".card");
      decorateRolls(message, root);
      return root;
    };
    let root = draw();
    const breakdown = () => root.querySelector(".roll-breakdown");
    expect(breakdown().hasAttribute("popover")).toBe(false);
    expect(breakdown().hasAttribute("data-steady-rolls-closed")).toBe(true);
    expect(root.querySelector(".steady-rolls-roll").dataset.steadyRollsD20).toBe("check");
    root.querySelector("button.dice-roll").click();
    expect(breakdown().hasAttribute("data-steady-rolls-closed")).toBe(false);
    expect(root.querySelector("button.dice-roll").ariaExpanded).toBe("true");
    root = draw();
    expect(breakdown().hasAttribute("data-steady-rolls-closed")).toBe(false);
    root.querySelector("button.dice-roll").click();
    root = draw();
    expect(breakdown().hasAttribute("data-steady-rolls-closed")).toBe(true);
  });
});

describe("death saves", () => {
  it("records on the save's message the tally after it, as dnd5e counts it, full once the count ends", async () => {
    const { onPostRollDeathSave, onRollDeathSave } = await import("../scripts/death.mjs");
    const subject = { system: { attributes: { death: { success: 1, failure: 2 } } } };
    const message = new Message({ type: "save", author: game.user.id });
    const tally = async (updates, outcome) => {
      onRollDeathSave([{ parent: message }], { subject, updates, outcome });
      await onPostRollDeathSave([{ parent: message }], { message, subject });
      return message.getFlag(MODULE, "death");
    };
    expect(await tally({ "system.attributes.death.success": 2 })).toEqual({ success: 2, failure: 2 });
    const reset = { "system.attributes.death.success": 0, "system.attributes.death.failure": 0 };
    expect(await tally(reset, "stable")).toEqual({ success: 3, failure: 2 });
    expect(await tally({ "system.attributes.death.failure": 3 }, "death")).toEqual({ success: 1, failure: 3 });
  });

  it("applies a changed roll from the counts before the save, taking back a revive's hit point", async () => {
    const { deathChange } = await import("../scripts/death.mjs");
    const message = new Message({ type: "save", system: { type: "death", outcome: "revive" },
      flags: { [MODULE]: { before: { success: 1, failure: 2, hp: 0 } } } });
    const roll = (total, flags = {}) => ({ total, options: {}, isCritical: false, isFumble: false, ...flags });
    const failed = deathChange(message, roll(4));
    expect(failed.actor).toEqual({ "system.attributes.death.failure": 3, "system.attributes.death.success": 1, "system.attributes.hp.value": 0 });
    expect(failed.message).toMatchObject({ "system.outcome": "death", "system.deltas": { actor: [{ keyPath: "system.attributes.death.failure", delta: 1 }] },
      [`flags.${MODULE}.death`]: { success: 1, failure: 3 } });
    message.system.outcome = null;
    const passed = deathChange(message, roll(12));
    expect(passed.actor).toEqual({ "system.attributes.death.success": 2, "system.attributes.death.failure": 2 });
    expect(passed.message[`flags.${MODULE}.death`]).toEqual({ success: 2, failure: 2 });
  });

  it("changes only its creature's newest death save, and only one that recorded its counts", async () => {
    const { changesDeath } = await import("../scripts/death.mjs");
    const speaker = { actor: "lich", token: "t1" };
    const save = (flags = { [MODULE]: { before: { success: 0, failure: 0, hp: 0 } } }, who = speaker) =>
      game.messages.add(new Message({ type: "save", system: { type: "death" }, speaker: who, flags }));
    const older = save();
    const newer = save();
    const other = save(undefined, { actor: "lich", token: "t2" });
    const unrecorded = save({}, { actor: "ghost", token: "t3" });
    expect([older, newer, other, unrecorded].map(changesDeath)).toEqual([false, true, true, false]);
  });

  it("marks the pips a change filled or emptied once, not again on a second redraw of the same tally", async () => {
    const { decorateRolls } = await load();
    const message = new Message({ type: "save", author: "someone else", system: { type: "death" }, rolls: [await d20(0, 12)],
      flags: { [MODULE]: { death: { success: 1, failure: 1 } } } });
    const draw = () => {
      document.body.innerHTML = `<div class="message-content"><button class="dice-roll"><span class="total"></span></button></div>`;
      const root = document.body;
      decorateRolls(message, root);
      const pips = [...root.querySelectorAll(".steady-rolls-pips > span")];
      return pips.map(p => (p.classList.contains("steady-rolls-filling") ? "in" : (p.classList.contains("steady-rolls-draining") ? "out" : "")));
    };
    expect(draw()).toEqual(["", "", "", "", "", ""]); // First drawn: nothing to animate from.
    message.flags[MODULE].death = { success: 2, failure: 0 };
    expect(draw()).toEqual(["", "in", "", "out", "", ""]);
    expect(draw()).toEqual(["", "", "", "", "", ""]); // The same change drawn again.
  });

  it("keeps the tally the dice will change while they roll, then plays the change once they land", async () => {
    const { decorateRolls } = await load();
    const message = new Message({ type: "save", author: "someone else", system: { type: "death" }, rolls: [await d20(0, 4)], speaker: { actor: "a", token: "t" },
      flags: { [MODULE]: { death: { success: 1, failure: 2 }, before: { success: 1, failure: 1 }, rolling: game.time.serverTime } } });
    const draw = () => {
      document.body.innerHTML = `<div class="message-content"><button class="dice-roll"><span class="total"></span></button></div>`;
      decorateRolls(message, document.body);
      return [...document.querySelectorAll(".steady-rolls-pips > span")].map(p => p.className);
    };
    expect(draw()).toEqual(["success", "", "", "failure", "", ""]); // As before the save: no spoiler.
    delete message.flags[MODULE].rolling;
    expect(draw()).toEqual(["success", "", "", "failure", "failure steady-rolls-filling", ""]);
  });
});

describe("critical damage", () => {
  const attackDamage = async (roll, author = game.user.id) => new Message({
    type: "damage", author, rolls: [roll], activity: { type: "attack" }
  });

  it("doesn't show the critical while the dice roll: it would tell the attack's", async () => {
    const { decorateRolls } = await load();
    const message = await attackDamage(await damage({ isCritical: true }));
    message.flags[MODULE] = { rolling: game.time.serverTime };
    const root = card(message);
    decorateRolls(message, root);
    expect(pressed(root)).toEqual(["false"]);
    expect(root.querySelector("span.steady-rolls-mode")).toBeNull();
  });

  it("shows a critical switched by hand at once, while its new dice roll", async () => {
    const { decorateRolls } = await load();
    const message = await attackDamage(await damage({ isCritical: true }));
    message.rolls[0].options[MODULE] = { ...message.rolls[0].options[MODULE], fresh: { "0": [1] } };
    // Its new dice are marked in its breakdown (none here): dnd5e's aggregation, stubbed.
    dnd5e.dice = { aggregateDamageRolls: rolls => rolls };
    message.rolls[0].constructor.prototype.aggregateTerms ??= function() { return { dice: [] }; };
    message.flags[MODULE] = { rolling: game.time.serverTime };
    const root = card(message);
    decorateRolls(message, root);
    expect(pressed(root)).toEqual(["true"]);
  });

  it("shows a critical switched by hand while the whole damage rolls again (switched while it rolled), and keeps one not shown from being switched off", async () => {
    const { decorateRolls } = await load();
    const message = await attackDamage(await damage({ isCritical: true }));
    message.flags[MODULE] = { rolling: game.time.serverTime };
    const root = card(message);
    decorateRolls(message, root);
    expect(toggles(root)[0].ariaDisabled).toBe("true"); // The attack's critical, not shown yet.
    message.rolls[0].options[MODULE] = { ...message.rolls[0].options[MODULE], hand: true };
    const again = card(message);
    decorateRolls(message, again);
    expect(pressed(again)).toEqual(["true"]);
  });

  it("shows the toggle disabled, with the reason, for damage changed by another module", async () => {
    const { decorateRolls } = await load();
    const message = await attackDamage(await damage({ isCritical: true, late: ["2"] }));
    const root = card(message);
    decorateRolls(message, root);
    const [toggle] = toggles(root);
    expect(toggle.ariaDisabled).toBe("true");
    expect(toggle.ariaLabel).toBe("STEADY_ROLLS.CriticalFixed");
  });

  it("offers no critical for a save's damage: saves don't crit", async () => {
    const { decorateRolls } = await load();
    const save = new Message({
      type: "damage", author: game.user.id, rolls: [await damage()], activity: { type: "save" }
    });
    const saveCard = card(save);
    decorateRolls(save, saveCard);
    expect(toggles(saveCard)).toEqual([]);
  });

  it("follows the attack: damage still matching the attack's old critical switches with it", async () => {
    const { decorateRolls } = await load();
    const usage = new Message({ type: "usage" });
    const attack = game.messages.add(new Message({
      type: "attack", author: game.user.id, rolls: [await d20(0, 7)], system: { origin: usage }
    }));
    const hit = game.messages.add(await attackDamage(await damage({ results: [5] })));
    hit.flags[MODULE] = { attack: attack.id };
    usage.getAssociatedRolls = type => [hit].filter(m => m.type === type);
    const root = card(attack);
    decorateRolls(attack, root);
    nextFaces(20, 8);
    toggles(root)[1].click();
    await vi.waitFor(() => expect(hit.rolls[0].isCritical).toBe(true));
    expect(hit.rolls[0].formula).toBe("2d8 + 3");
    expect(hit.rolls[0].dice[0].results.map(r => r.result)).toEqual([5, 8]);
  });
});

describe("roll card titles", () => {
  const titled = (type, system) => ({ type, system });

  it("reads Title · Type · DC: the test, the ability in full with what it is for, the DC", async () => {
    const { titleOf } = await load();
    CONFIG.DND5E.skills = { acr: { label: "Acrobatics" } };
    const [dex, str] = ["Dexterity", "Strength"];
    expect(titleOf(titled("check", { ability: "dex", skill: "acr" }))).toEqual(["STEADY_ROLLS.Title.check", `${dex} (Acrobatics)`]);
    expect(titleOf(titled("check", { ability: "dex", type: "initiative" }))).toEqual(["DND5E.Initiative", dex]);
    expect(titleOf(titled("check", { ability: "str" }))).toEqual(["STEADY_ROLLS.Title.check", str]);
    expect(titleOf(titled("save", { ability: "con", type: "concentration" }))).toEqual(["STEADY_ROLLS.Title.save", "DND5E.Concentration"]);
    expect(titleOf(titled("save", { type: "death" }))).toEqual(["STEADY_ROLLS.Title.save", "STEADY_ROLLS.Title.death"]);
    // Its DC, where dnd5e shows it.
    const save = { ...titled("save", { ability: "str" }), rolls: [{ options: { target: 13 } }] };
    expect(titleOf(save)).toEqual(["STEADY_ROLLS.Title.save", str]);
    expect(titleOf({ ...save, shouldDisplayChallenge: true })).toEqual(["STEADY_ROLLS.Title.save", `${str} · DND5E.AbbreviationDC 13`]);
    expect(titleOf({ ...save, system: { type: "concentration" }, shouldDisplayChallenge: true }))
      .toEqual(["STEADY_ROLLS.Title.save", "DND5E.Concentration · DND5E.AbbreviationDC 13"]);
  });

  it("leaves other rolls to their flavor", async () => {
    const { titleOf } = await load();
    expect(titleOf(titled("damage", {}))).toBeNull();
    expect(titleOf(titled("check", { ability: "spellcasting" }))).toBeNull();
  });
});
