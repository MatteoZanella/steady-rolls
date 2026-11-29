import { describe, expect, it, vi } from "vitest";
import { Message } from "./helpers/foundry.mjs";

/**
 * Hit dice rolled one after another join one card (scripts/hitdice.mjs): only the newest card in the
 * chat, of the same actor, by this user, whispered alike, not long ago.
 */

const speaker = { actor: "krusk", token: "t1", alias: "Krusk" };

/** A hit die card, as dnd5e makes it, by this user unless said otherwise. */
const hitDie = (data = {}) => new Message({
  type: "hitDie", author: game.user.id, speaker, whisper: [], blind: false, timestamp: game.time.serverTime, ...data
});

describe("a hit die", () => {
  it("joins its actor's hit dice card when it is the newest card, by this user, whispered alike, recent", async () => {
    const { joinedCard } = await import("../scripts/hitdice.mjs");
    game.messages.clear();
    const card = game.messages.add(hitDie());
    expect(joinedCard(hitDie())).toBe(card);
    // Another actor, another user, another whisper, too long ago: a card of its own.
    expect(joinedCard(hitDie({ speaker: { ...speaker, actor: "akra" } }))).toBeNull();
    expect(joinedCard(hitDie({ whisper: ["gm"] }))).toBeNull();
    card.author = "someone else";
    expect(joinedCard(hitDie())).toBeNull();
    card.author = game.user.id;
    // Within 30 seconds of its last die, by the server's clock (the card's times are).
    card.timestamp = game.time.serverTime - 20_000;
    expect(joinedCard(hitDie())).toBe(card);
    card.timestamp = game.time.serverTime - 31_000;
    expect(joinedCard(hitDie())).toBeNull();
  });

  it("makes a card of its own once another card came after its actor's, and joins nothing else", async () => {
    const { joinedCard } = await import("../scripts/hitdice.mjs");
    game.messages.clear();
    game.messages.add(hitDie());
    game.messages.add(new Message({ type: "check", author: game.user.id, speaker }));
    expect(joinedCard(hitDie())).toBeNull();
    expect(joinedCard(new Message({ type: "save", author: game.user.id, speaker }))).toBeNull();
  });
});

describe("hit dice rolled one right after another", () => {
  it("all join the card, none lost, though each joins before the one before is saved (dnd5e's auto spend)", async () => {
    const { onPreCreateHitDie } = await import("../scripts/hitdice.mjs");
    const { DamageRoll } = await import("./helpers/foundry.mjs");
    game.messages.clear();
    const rolled = async () => { const roll = new DamageRoll("1d10"); await roll.evaluate(); return roll; };
    const card = game.messages.add(hitDie({ rolls: [await rolled()] }));
    // Two dice at once: neither waits for the other's update.
    const first = hitDie({ rolls: [await rolled()] });
    const second = hitDie({ rolls: [await rolled()] });
    expect(onPreCreateHitDie(first, {}, {}, game.user.id)).toBe(false);
    expect(onPreCreateHitDie(second, {}, {}, game.user.id)).toBe(false);
    await vi.waitFor(() => expect(card.rolls).toHaveLength(3));
  });
});

describe("a hit dice card", () => {
  /** A card's content as dnd5e draws it with modes.mjs decorating it: a box per roll, its total, its breakdown. */
  const drawn = totals => {
    const root = document.createElement("div");
    root.innerHTML = totals.map(total => `<section class="icon-row steady-rolls-roll"><span class="steady-rolls-bar">
      <button type="button" class="dice-roll"><span class="result"><strong class="total">${total}</strong></span></button></span>
      <div class="roll-breakdown"><div class="dice-tooltip"><section class="tooltip-part"><div class="dice">
      <ol class="dice-rolls"><li class="roll d10">${total}</li></ol><div class="total"><span class="value">${total}</span></div></div></section></div></div></section>`).join("");
    return root;
  };

  it("is one box summing every die, its breakdown one part with every die (as a damage's), masked while a die still rolls", async () => {
    const { collapseHitDice } = await import("../scripts/modes.mjs");
    const message = hitDie({ rolls: [{ total: 5 }, { total: 8 }, { total: 13 }] });
    const root = drawn([5, 8, 13]);
    collapseHitDice(message, root);
    expect(root.querySelectorAll(".steady-rolls-roll")).toHaveLength(1);
    expect(root.querySelector(".total").textContent).toBe("26");
    expect(root.querySelectorAll(".tooltip-part")).toHaveLength(1);
    expect([...root.querySelectorAll(".dice-rolls > li")].map(li => li.textContent)).toEqual(["5", "8", "13"]);
    expect(root.querySelector(".tooltip-part .total")).toBeNull(); // It would repeat the roll's total.
    // A bonus (Constitution, inside dnd5e's max(0, …)): after the dice, as a damage's constant.
    const bonus = drawn([5, 8]);
    collapseHitDice(hitDie({ rolls: [{ total: 7 }, { total: 10 }] }), bonus);
    expect([...bonus.querySelectorAll(".dice-rolls > li")].map(li => li.textContent)).toEqual(["5", "8", "+4"]);
    expect(bonus.querySelector(".dice-rolls > li.constant > .sign").textContent).toBe("+");
    expect(bonus.querySelector("button.dice-roll .total").textContent).toBe("17");
    // The newest die still rolling: no sum (it would tell its result).
    const rolling = drawn([5, 8, 13]);
    const last = rolling.querySelectorAll("button.dice-roll")[2];
    last.classList.add("steady-rolls-rolling");
    last.querySelector(".total").innerHTML = '<i class="fa-solid fa-dice-d6"></i>';
    collapseHitDice(message, rolling);
    expect(rolling.querySelector("button.dice-roll").matches(".steady-rolls-rolling")).toBe(true);
    expect(rolling.querySelector(".total").textContent).not.toContain("26");
  });
});
