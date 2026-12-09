import { describe, expect, it } from "vitest";
import { D20Roll } from "./helpers/foundry.mjs";

const load = () => import("../scripts/labels.mjs");
const MODULE = "steady-rolls";

/** An actor whose effect bonus rules are `rules` ({ value, name }). */
function actor({ rules = [] } = {}) {
  class Rules {
    static collect() {
      const list = rules.map(({ value, name }) => ({ value, effect: { name } }));
      return { filterWith: () => ({ toArray: () => list }) };
    }
  }
  return {
    appliedRules: new Rules(), appliedEffects: [], items: new Map(), system: {}, _source: { system: {} },
    getRollData: () => ({})
  };
}

/** An attack's roll config, built as dnd5e does, then labelled. */
async function attack(parts, data, owner = actor()) {
  const { onPostBuildD20 } = await load();
  const activity = { actor: owner, item: { name: "Longsword" }, getActionType: () => "mwak" };
  const config = { parts, data: { abilityId: "str", ...data }, options: {} };
  onPostBuildD20({ hookNames: ["attack", "d20Test"], subject: activity }, config);
  return { parts: config.parts, labels: config.options[MODULE].labels };
}

describe("onPostBuildD20", () => {
  it("names the parts that are plain numbers, and gives a formula part one term", async () => {
    expect(await attack(["@mod", "@prof", "@bonus"], { mod: 3, prof: 2, bonus: "1d4 + 1" })).toEqual({
      parts: ["@mod", "@prof", "(@bonus)"], labels: ["Strength", "DND5E.Proficiency", null]
    });
  });

  it("splits the effect bonus per effect when the pieces add up to it", async () => {
    const owner = actor({ rules: [{ value: "1", name: "Bless" }, { value: "2", name: "Ring" }] });
    expect(await attack(["@mod", "@ruleBonus"], { mod: 3, ruleBonus: "1 + 2" }, owner)).toEqual({
      parts: ["@mod", "1", "2"], labels: ["Strength", "Bless", "Ring"]
    });
  });

  it("splits it whatever the spacing, and with a penalty among the pieces", async () => {
    const owner = actor({ rules: [{ value: "3", name: "Bless" }, { value: "-1", name: "Curse" }] });
    expect(await attack(["@ruleBonus"], { ruleBonus: "3-1" }, owner)).toEqual({
      parts: ["3", "-1"], labels: ["Bless", "Curse"]
    });
  });

  it("keeps the effect bonus whole, under a generic label, when the pieces don't add up", async () => {
    const owner = actor({ rules: [{ value: "2", name: "Bless" }] });
    expect(await attack(["@ruleBonus"], { ruleBonus: "3" }, owner)).toEqual({
      parts: ["@ruleBonus"], labels: ["DND5E.Bonus"]
    });
  });

});

describe("labelBreakdowns", () => {
  function card() {
    document.body.innerHTML = `
      <div class="card">
        <div class="roll-breakdown">
          <section class="tooltip-part"><div class="total"><span class="label">d20</span></div></section>
          <section class="tooltip-part constant-term"><span class="flavor"></span></section>
          <section class="tooltip-part constant-term"><span class="flavor"></span></section>
        </div>
      </div>`;
    return document.querySelector(".card");
  }

  it("writes the labels on the breakdown's rows, in roll order", async () => {
    const { labelBreakdowns } = await load();
    const roll = new D20Roll("1d20 + 3 + 2", {}, { [MODULE]: { labels: ["Strength", "Proficiency"] } });
    const root = card();
    labelBreakdowns({ rolls: [roll] }, root);
    expect([...root.querySelectorAll(".flavor")].map(e => e.textContent)).toEqual(["Strength", "Proficiency"]);
    expect(root.querySelector(".label").textContent).toBe("d20");
  });

  it("adds up two or more modifiers after their badges, apart from the parts", async () => {
    const { labelBreakdowns } = await load();
    document.body.innerHTML = `
      <div class="card"><div class="roll-breakdown"><div class="dice-tooltip">
        <section class="tooltip-part"><div class="total"><span class="value">14</span></div></section>
        <section class="tooltip-part constant-term"><div class="total"><span class="value">+3</span></div></section>
        <section class="tooltip-part constant-term"><div class="total"><span class="value">−1</span></div></section>
      </div></div></div>`;
    const root = document.querySelector(".card");
    const message = { rolls: [new D20Roll("1d20 + 3 - 1", {}, {})] };
    labelBreakdowns(message, root);
    labelBreakdowns(message, root);
    const totals = root.querySelectorAll(".dice-tooltip > .steady-rolls-modifiers");
    expect(totals).toHaveLength(1);
    expect(totals[0].querySelectorAll(".steady-rolls-badges > .constant-term")).toHaveLength(2);
    expect(totals[0].querySelector(".steady-rolls-sum .value").textContent).toBe("+2");
    expect(totals[0].querySelector(".steady-rolls-sum .value > .sign").textContent).toBe("+");
    expect(root.querySelectorAll(".tooltip-part:not(.constant-term)")).toHaveLength(1);
  });

  it("adds no total for a single modifier", async () => {
    const { labelBreakdowns } = await load();
    document.body.innerHTML = `
      <div class="card"><div class="roll-breakdown"><div class="dice-tooltip">
        <section class="tooltip-part constant-term"><div class="total"><span class="value">+3</span></div></section>
      </div></div></div>`;
    const root = document.querySelector(".card");
    labelBreakdowns({ rolls: [new D20Roll("1d20 + 3", {}, {})] }, root);
    expect(root.querySelector(".steady-rolls-modifiers")).toBeNull();
  });

  it("leaves the breakdown alone when the roll's terms don't match the labels", async () => {
    const { labelBreakdowns } = await load();
    const roll = new D20Roll("1d20 + 3 + 2", {}, { [MODULE]: { labels: ["Strength"] } });
    const root = card();
    labelBreakdowns({ rolls: [roll] }, root);
    expect([...root.querySelectorAll(".flavor")].map(e => e.textContent)).toEqual(["", ""]);
  });
});
