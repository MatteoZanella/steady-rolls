import { describe, expect, it } from "vitest";
import { D20Roll, DamageRoll, Message, nextFaces } from "./helpers/foundry.mjs";

const MODULE = "steady-rolls";

async function d20(mode, ...results) {
  const roll = new D20Roll("1d20 + 5", {}, { advantageMode: mode });
  roll.configureModifiers();
  nextFaces(...results);
  return roll.evaluate();
}

async function damage(results = []) {
  const { onPostBuildRoll, onPostDamageRollConfiguration } = await import("../scripts/rebuild.mjs");
  const config = { parts: ["1d8", "3"], data: {} };
  onPostBuildRoll({ hookNames: ["damage"] }, config);
  const roll = new DamageRoll(config.parts.join(" + "), {}, { ...config.options });
  onPostDamageRollConfiguration([roll]);
  nextFaces(...results);
  return roll.evaluate();
}

/** Rebuild as bonuses.mjs does, with `bonuses` and optionally another mode or critical. */
async function rebuilt(old, bonuses, { mode, critical } = {}) {
  const { buildD20, buildDamage, evaluateWith } = await import("../scripts/rebuild.mjs");
  const roll = old.validD20Roll ? buildD20(old, mode, bonuses) : buildDamage(old, critical ?? old.isCritical, bonuses);
  await evaluateWith([old], [roll]);
  return roll;
}

describe("bonuses after the roll", () => {
  it("reads a sign and a number or dice; refuses anything else, names included", async () => {
    const { parseBonus } = await import("../scripts/bonuses.mjs");
    const read = text => {
      const bonus = parseBonus(text);
      return bonus && [bonus.sign, bonus.term];
    };
    expect(read("+2")).toEqual(["+", "2"]);
    expect(read(" 1d4 ")).toEqual(["+", "1d4"]);
    expect(read("-d4")).toEqual(["-", "1d4"]);
    expect(read("−3")).toEqual(["-", "3"]); // A minus sign, as dnd5e writes it.
    for ( const bad of ["", "Bless", "1d4 Bless", "+0", "1d4+2", "2d", "@prof", "1d1"] ) expect(read(bad)).toBeNull();
  });

  it("keeps a d20's bonus and its die through a switch of advantage, and removes only the one taken out", async () => {
    const old = await d20(0, 12);
    nextFaces(3);
    const bless = { id: "bless", sign: "+", term: "1d4" };
    const flat = { id: "flat", sign: "+", term: "2" };
    const blessed = await rebuilt(old, [bless, flat]);
    expect(blessed.total).toBe(12 + 5 + 3 + 2);
    nextFaces(18); // The second d20 of advantage; the d4 keeps its 3.
    const advantaged = await rebuilt(blessed, [bless, flat], { mode: 1 });
    expect(advantaged.total).toBe(18 + 5 + 3 + 2);
    const unblessed = await rebuilt(advantaged, [flat]);
    expect(unblessed.total).toBe(18 + 5 + 2);
    expect(unblessed.options[MODULE].bonuses).toEqual([flat]);
    const plain = await rebuilt(unblessed, []);
    expect(plain.total).toBe(18 + 5);
    expect(plain.options[MODULE].bonuses).toBeUndefined();
  });

  it("keeps the dice of a later bonus when an earlier one is removed", async () => {
    const old = await d20(0, 10);
    const [first, second] = [{ id: "a", sign: "+", term: "1d4" }, { id: "b", sign: "-", term: "1d6" }];
    nextFaces(4, 5);
    const both = await rebuilt(old, [first, second]);
    expect(both.total).toBe(10 + 5 + 4 - 5);
    const left = await rebuilt(both, [second]);
    expect(left.total).toBe(10 + 5 - 5); // Not the d4's 4 fed to the d6.
  });

  it("keeps a damage bonus through a switch to critical", async () => {
    const old = await damage([6]);
    nextFaces(2);
    const hex = { id: "hex", sign: "+", term: "1d6" };
    const hexed = await rebuilt(old, [hex]);
    expect(hexed.total).toBe(6 + 3 + 2);
    nextFaces(5, 4); // The critical's extra d8 and d6.
    const critical = await rebuilt(hexed, [hex], { critical: true });
    expect(critical.options[MODULE].bonuses).toEqual([hex]);
    expect(critical.dice.flatMap(d => d.results.map(r => r.result))).toEqual(expect.arrayContaining([6, 2]));
  });

  it("gives a damage bonus the type of the line it was added to", async () => {
    const old = await damage([6]);
    nextFaces(3);
    const fire = await rebuilt(old, [{ id: "fire", sign: "+", term: "1d4", type: "fire" }]);
    expect(fire.formula).toMatch(/1d4\[fire\]$/);
    expect(fire.total).toBe(6 + 3 + 3);
  });

  it("shows a damage bonus whose type no line is known by, so it can still be removed", async () => {
    (await import("../scripts/settings.mjs")).registerSettings();
    const { decorateBonuses } = await import("../scripts/bonuses.mjs");
    const roll = await rebuilt(await damage([6]), [{ id: "flat", sign: "+", term: "2" }]);
    roll.options.type = "fire";
    const message = game.messages.add(new Message({ type: "damage", author: game.user.id, rolls: [roll] }));
    // A line without a type icon: its type isn't known.
    document.body.innerHTML = `<div class="card"><div class="roll-breakdown"><section class="tooltip-part">
      <ol class="dice-rolls"><li class="roll die d8">6</li><li class="constant"><span class="sign">+</span>5</li></ol>
    </section></div></div>`;
    decorateBonuses(message, document.querySelector(".card"));
    const chip = document.querySelector(".steady-rolls-bonus");
    expect(chip?.querySelector(".steady-rolls-remove-bonus")).not.toBeNull();
    expect(document.querySelector("li.constant:not(.steady-rolls-bonus)").textContent).toBe("+3");
  });
});
