import { describe, expect, it } from "vitest";
import { Message } from "./helpers/foundry.mjs";

const MODULE = "steady-rolls";

/** A message's model, with what dnd5e's own context gives it: its trays and target pills shown. */
async function contextOf(message, options = {}, summaries = true) {
  game.settings.register("dnd5e", "chatCardSummary", { default: summaries });
  globalThis.fromUuidSync = () => null;
  const { withTargetList } = await import("../scripts/list.mjs");
  const Model = withTargetList(class {
    async _prepareContext() { return { showTray: true, effects: ["effect"], showTargets: true }; }
  });
  return Object.assign(new Model(), { parent: message })._prepareContext(options);
}

describe("dnd5e's trays", () => {
  it("give way to the list for damage in a card or on a card of its own; a damage roll of its own elsewhere keeps its tray", async () => {
    const usage = game.messages.add(new Message({ activity: { type: "damage" }, system: { rendersSummaries: true, targets: [] } }));
    usage.getAssociatedRolls = () => [];
    const folded = new Message({ type: "damage", system: { origin: usage } });
    expect((await contextOf(folded, { summary: true })).showTray).toBe(false);
    const own = new Message({ type: "damage", flags: { [MODULE]: { own: true } }, system: { origin: usage } });
    const context = await contextOf(own);
    expect(context.showTray).toBe(false);
    expect(context.targetList).toEqual({ rows: [], pills: [], count: 0, canEdit: true }); // Empty: its add buttons, "No Targets".
    expect((await contextOf(new Message({ type: "damage" }))).showTray).toBe(true);
  });

  it("give way to the list on a usage card with effects: no effects tray, no target pills; a card without a list keeps them", async () => {
    const card = game.messages.add(new Message({ activity: { type: "utility" }, system: { rendersSummaries: true, targets: [], effects: ["slowed"] } }));
    card.getAssociatedRolls = () => [];
    expect(await contextOf(card)).toMatchObject({ effects: [], showTargets: false, targetList: { rows: [] } });
    card.system.effects = [];
    expect(await contextOf(card)).toMatchObject({ effects: ["effect"], showTargets: true, targetList: null });
  });

  it("stay dnd5e's when its card summaries are off: each damage roll keeps its own Apply, the card no list", async () => {
    const card = game.messages.add(new Message({ activity: { type: "utility" }, system: { rendersSummaries: true, targets: [], effects: ["slowed"] } }));
    card.getAssociatedRolls = () => [];
    expect(await contextOf(card, {}, false)).toEqual({ showTray: true, effects: ["effect"], showTargets: true });
    const damage = new Message({ type: "damage", system: { origin: card } });
    expect((await contextOf(damage, {}, false)).showTray).toBe(true);
  });
});
