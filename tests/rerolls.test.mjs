import { describe, expect, it, vi } from "vitest";
import { D20Roll, Message, nextFaces } from "./helpers/foundry.mjs";

const MODULE = "steady-rolls";

async function load(who) {
  (await import("../scripts/settings.mjs")).registerSettings();
  if ( who ) await game.settings.set(MODULE, "rerolls", who);
  return import("../scripts/rerolls.mjs");
}

/** An attack rolled by this user, its d20 showing `result`. */
async function attack(result) {
  const roll = new D20Roll("1d20 + 5", {}, { advantageMode: 0 });
  roll.configureModifiers();
  nextFaces(result);
  await roll.evaluate();
  return game.messages.add(new Message({ type: "attack", author: game.user.id, rolls: [roll], flavor: "Longsword" }));
}

/** The attack's card with its breakdown, as dnd5e renders it, decorated. */
async function render(message) {
  const { decorateRerolls } = await import("../scripts/rerolls.mjs");
  const results = message.rolls[0].d20.results.filter(r => r.active || r.discarded);
  document.body.innerHTML = `<div class="card"><div class="roll-breakdown"><section class="tooltip-part">
    <ol class="dice-rolls">${results.map(r => `<li class="roll die d20">${r.result}</li>`).join("")}</ol>
  </section></div></div>`;
  const root = document.querySelector(".card");
  decorateRerolls(message, root);
  return root;
}

const result = message => message.rolls[0].d20.results[0].result;
const items = root => [...root.querySelectorAll("li.roll")];

describe("rerolling a die", () => {
  it("rolls the die again, keeps the old value before it, and posts an info card as the roll's actor, not the user's selection", async () => {
    await load();
    const message = await attack(3);
    message.speaker = { actor: "krusk", token: "t1", alias: "Krusk" }; // Another actor selected: getSpeaker would say it.
    const [die] = items(await render(message));
    expect(die.classList).toContain("steady-rolls-rerollable");
    nextFaces(17);
    die.click();
    await vi.waitFor(() => expect(ChatMessage.implementation.create).toHaveBeenCalled());
    expect(result(message)).toBe(17);
    const [card] = ChatMessage.implementation.create.mock.calls[0];
    expect(card).toMatchObject({
      type: `${MODULE}.reroll`, speaker: { actor: "krusk", token: "t1", alias: "Krusk" },
      system: { message: message.id, steps: [{ roll: 0, faces: 20, before: 3, after: 17 }] }
    });
    const [old, current] = items(await render(message));
    expect(old.textContent).toBe("3");
    expect(old.classList).toContain("steady-rolls-rerolled");
    expect(current.textContent).toBe("17");
  });

  it("goes back to an old value when it is clicked, undoing the rerolls after it", async () => {
    await load();
    const message = await attack(3);
    nextFaces(9);
    items(await render(message))[0].click();
    await vi.waitFor(() => expect(result(message)).toBe(9));
    nextFaces(14);
    items(await render(message))[1].click();
    await vi.waitFor(() => expect(result(message)).toBe(14));
    const [first] = items(await render(message));
    expect(first.classList).toContain("steady-rolls-undoable");
    first.click();
    await vi.waitFor(() => expect(result(message)).toBe(3));
    expect(message.rolls[0].options[MODULE].rerolls).toEqual([]);
    expect(items(await render(message))).toHaveLength(1);
  });

  it("refuses an undo once the die no longer shows its reroll's value", async () => {
    await load();
    const message = await attack(3);
    nextFaces(9);
    items(await render(message))[0].click();
    await vi.waitFor(() => expect(result(message)).toBe(9));
    const [old] = items(await render(message));
    message.rolls[0].d20.results[0].result = 11;
    old.click();
    const refused = ["STEADY_ROLLS.Reroll.CannotUndo", { localize: true }];
    await vi.waitFor(() => expect(ui.notifications.warn).toHaveBeenCalledWith(...refused));
    expect(result(message)).toBe(11);
  });

  it("follows the Rerolls setting and Foundry's permissions", async () => {
    await load("gm");
    const mine = await attack(3);
    expect(items(await render(mine))[0].classList).not.toContain("steady-rolls-rerollable");
    game.user.isGM = true;
    const theirs = await attack(3);
    theirs.author = "someone else";
    expect(items(await render(theirs))[0].classList).toContain("steady-rolls-rerollable");
    await game.settings.set(MODULE, "rerolls", "off");
    expect(items(await render(theirs))[0].classList).not.toContain("steady-rolls-rerollable");
  });
});

describe("info card", () => {
  async function card(who) {
    const { rerollCardModel } = await load(who);
    const message = await attack(3);
    nextFaces(9);
    items(await render(message))[0].click();
    await vi.waitFor(() => expect(ChatMessage.implementation.create).toHaveBeenCalled());
    const [{ system }] = ChatMessage.implementation.create.mock.calls[0];
    const Model = rerollCardModel();
    return { message, model: new Model(system), Model };
  }

  it("reads as undone once the roll no longer has the reroll: the first value counted again, no Undo", async () => {
    const { message, model } = await card();
    let [chain] = (await model._prepareContext({})).chains;
    expect(chain.dice.map(d => [d.value, d.classes.includes("steady-rolls-rerolled")])).toEqual([[3, true], [9, false]]);
    expect(chain.undo).not.toBeNull();
    message.rolls[0].options[MODULE].rerolls = [];
    [chain] = (await model._prepareContext({})).chains;
    expect(chain.dice.map(d => [d.value, d.classes.includes("steady-rolls-rerolled")])).toEqual([[3, false], [9, true]]);
    expect(chain.undo).toBeNull();
  });

  it("grows the newest card into a chain when the same roll is rerolled again, instead of posting another", async () => {
    await load();
    const message = await attack(3);
    nextFaces(9);
    items(await render(message))[0].click();
    await vi.waitFor(() => expect(ChatMessage.implementation.create).toHaveBeenCalledTimes(1));
    const [data] = ChatMessage.implementation.create.mock.calls[0];
    const posted = game.messages.add(new Message({ ...data, author: game.user.id }));
    nextFaces(14);
    items(await render(message)).at(-1).click();
    await vi.waitFor(() => expect(posted.system.steps).toHaveLength(2));
    expect(ChatMessage.implementation.create).toHaveBeenCalledTimes(1);
    expect(posted.system.steps.map(s => [s.before, s.after])).toEqual([[3, 9], [9, 14]]);
    expect(posted.content.split("<br>")).toHaveLength(2);
  });

  it("posts a card of its own rather than grow another user's", async () => {
    await load();
    game.user.isGM = true;
    const message = await attack(3);
    nextFaces(9);
    items(await render(message))[0].click();
    await vi.waitFor(() => expect(ChatMessage.implementation.create).toHaveBeenCalledTimes(1));
    const [data] = ChatMessage.implementation.create.mock.calls[0];
    const theirs = game.messages.add(new Message({ ...data, author: "someone else" }));
    nextFaces(14);
    items(await render(message)).at(-1).click();
    await vi.waitFor(() => expect(ChatMessage.implementation.create).toHaveBeenCalledTimes(2));
    expect(theirs.system.steps).toHaveLength(1);
  });

  it("drops an undone step from the chain when the die is rerolled from the value before it", async () => {
    const { rerollCardModel } = await load();
    const message = await attack(2);
    message.rolls[0].options[MODULE] = { rerolls: [{ id: "a" }, { id: "c" }] };
    const step = (reroll, before, after) => ({ roll: 0, reroll, key: "d20", index: 0, faces: 20, before, after });
    const Model = rerollCardModel();
    const model = new Model({ message: message.id, steps: [step("a", 2, 5), step("b", 5, 3), step("c", 5, 6)] });
    const chains = (await model._prepareContext({})).chains;
    expect(chains.map(c => c.dice.map(d => [d.value, d.classes.includes("steady-rolls-rerolled")])))
      .toEqual([[[2, true], [5, true], [6, false]]]);
  });

  it("is redrawn when its roll changes, other cards are not", async () => {
    const { refreshRerollCards } = await load();
    const target = new Message();
    const reroll = game.messages.add(new Message({ type: `${MODULE}.reroll`, system: { message: target.id } }));
    game.messages.add(new Message({ type: `${MODULE}.reroll`, system: { message: "other" } }));
    refreshRerollCards(target);
    expect(ui.chat.updateMessage.mock.calls.map(([m]) => m)).toEqual([reroll]);
  });
});
