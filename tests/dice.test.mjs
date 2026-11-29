import { describe, expect, it, vi } from "vitest";
import { Message } from "./helpers/foundry.mjs";

const MODULE = "steady-rolls";

async function load({ diceSoNice = true, immediate = false } = {}) {
  (await import("../scripts/settings.mjs")).registerSettings();
  game.settings.register("dice-so-nice", "immediatelyDisplayChatMessages", { default: immediate });
  if ( diceSoNice ) game.dice3d = {};
  return import("../scripts/dice.mjs");
}

/** A message being created, with dice or not. */
function creating(type, dice = true) {
  return new Message({ type, rolls: [{ dice: dice ? [{}] : [] }], sound: "dice.wav" });
}

describe("isRolling", () => {
  it("is true from the mark until the dice land, and for 30 seconds at most", async () => {
    const { isRolling } = await load();
    const marked = since => new Message({ flags: { [MODULE]: { rolling: since } } });
    expect(isRolling(marked(game.time.serverTime - 1000))).toBe(true);
    expect(isRolling(marked(game.time.serverTime - 31_000))).toBe(false);
    expect(isRolling(new Message())).toBe(false);
    expect(isRolling(undefined)).toBe(false);
  });
});

describe("markRolling", () => {
  it("marks rolls with dice while Dice So Nice holds results back, and drops their sound", async () => {
    const { markRolling } = await load();
    const attack = creating("attack");
    markRolling(attack);
    expect(attack.getFlag(MODULE, "rolling")).toBe(game.time.serverTime);
    expect(attack.sound).toBeNull();
  });

  it("leaves recharges, rolls without dice, and Dice So Nice showing results at once", async () => {
    const { markRolling } = await load();
    for ( const message of [creating("recharge"), creating("damage", false)] ) {
      markRolling(message);
      expect(message.getFlag(MODULE, "rolling")).toBeUndefined();
    }
    const immediate = await load({ immediate: true });
    const attack = creating("attack");
    immediate.markRolling(attack);
    expect(attack.getFlag(MODULE, "rolling")).toBeUndefined();
  });
});

describe("markLanded", () => {
  it("lands the totals of a roll seen rolling on this client, drawn once its dice land; not those of other rolls, nor later", async () => {
    const { markLanded } = await load();
    const root = () => {
      document.body.innerHTML = '<div><button class="dice-roll"><span class="total">12</span></button></div>';
      return document.body.firstChild;
    };
    const message = new Message({ flags: { [MODULE]: { rolling: game.time.serverTime } } });
    const landed = r => r.querySelector(".total").classList.contains("steady-rolls-landed");
    let r = root();
    markLanded(message, r);
    expect(landed(r)).toBe(false); // Still rolling.
    delete message.flags[MODULE].rolling;
    markLanded(message, r = root());
    expect(landed(r)).toBe(true);
    markLanded(new Message({}), r = root());
    expect(landed(r)).toBe(false); // Never seen rolling.
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 5000);
    markLanded(message, r = root());
    expect(landed(r)).toBe(false);
    vi.restoreAllMocks();
  });
});

describe("maskRolling", () => {
  function card(...rolls) {
    document.body.innerHTML = `<div class="card">${rolls.map(changed => `
      <div><button class="dice-roll" ${changed ? "data-steady-rolls-changed" : ""}>
        <span class="d20die" ${changed ? "data-steady-rolls-new" : ""}>7</span><span class="total">12</span>
      </button>
      <div class="roll-breakdown"><section class="tooltip-part" ${changed ? "data-steady-rolls-new" : ""}>
        <ol class="dice-rolls"><li class="roll max" ${changed ? "data-steady-rolls-new" : ""}>7</li></ol>
        <div class="total"><span class="value">7</span></div>
      </section></div></div>`).join("")}
      <damage-application></damage-application>
    </div>`;
    return document.querySelector(".card");
  }
  const rolling = () => new Message({ flags: { [MODULE]: { rolling: game.time.serverTime } } });

  it("hides every result of a new roll and its applied damage; its breakdown still opens, its dice tumbling", async () => {
    const { maskRolling } = await load();
    const root = card(false);
    maskRolling(rolling(), root);
    const button = root.querySelector("button.dice-roll");
    expect(button.disabled).toBe(false);
    expect(button.getAttribute("aria-busy")).toBe("true");
    expect(button.classList).toContain("steady-rolls-rolling");
    expect(root.querySelector(".total").textContent).not.toContain("12");
    expect(root.querySelector(".d20die").classList).toContain("steady-rolls-tumbling");
    const die = root.querySelector(".roll-breakdown li.roll");
    expect([die.classList.contains("steady-rolls-tumbling"), die.textContent.trim()]).toEqual([true, ""]);
    expect(root.querySelector(".roll-breakdown .total .value").textContent).not.toContain("7");
    expect(root.querySelector("damage-application")).toBeNull();
  });

  it("after a change, hides only the changed roll's new dice and keeps the breakdown", async () => {
    const { maskRolling } = await load();
    const root = card(false, true);
    maskRolling(rolling(), root);
    const [kept, changed] = root.querySelectorAll("button.dice-roll");
    expect(kept.hasAttribute("aria-busy")).toBe(false);
    expect(changed.getAttribute("aria-busy")).toBe("true");
    const [, newDie] = root.querySelectorAll(".roll-breakdown li.roll");
    expect(root.querySelectorAll(".roll-breakdown")).toHaveLength(2);
    expect(newDie.classList).toContain("steady-rolls-tumbling");
    expect(newDie.classList).not.toContain("max");
    expect(newDie.textContent.trim()).toBe("");
  });

});

describe("playDice", () => {
  /** A roll this window just made, marked rolling (markRolling), with one die. */
  function rolled(type, flags = {}, markRolling = dice.markRolling) {
    const made = new Message({
      type, author: game.user.id, rolls: [{ dice: [`${type} die`] }],
      flags: { [MODULE]: flags },
      activity: { damage: { parts: [["1d8"]] } }
    });
    markRolling(made);
    const message = game.messages.add(made);
    // From a card, as strikes.mjs rolls automatic damage only then.
    message.system.origin = { system: { rendersSummaries: true } };
    return message;
  }

  let dice;
  async function always() {
    dice = await load();
    await game.settings.set(MODULE, "autoDamage", "always");
    await game.settings.set(MODULE, "fastForward", { damage: true });
    game.dice3d.animateRoll = vi.fn(async () => {});
    return dice;
  }

  it("throws an attack with its automatic damage, then reveals both", async () => {
    const { playDice, diceLanded } = await always();
    const attack = rolled("attack");
    playDice(attack);
    expect(game.dice3d.animateRoll).not.toHaveBeenCalled();
    const damage = rolled("damage", { attack: attack.id });
    playDice(damage);
    expect(game.dice3d.animateRoll).toHaveBeenCalledWith({ dice: ["attack die", "damage die"] }, attack);
    await diceLanded(damage);
    expect([attack, damage].map(m => m.getFlag(MODULE, "rolling"))).toEqual([undefined, undefined]);
  });

  it("throws only the rolls this window made, not those of the author's other windows", async () => {
    const { playDice } = await always();
    const elsewhere = rolled("save", {}, message => message.updateSource({ [`flags.${MODULE}`]: { rolling: game.time.serverTime, thrower: "another window" } }));
    playDice(elsewhere);
    expect(game.dice3d.animateRoll).not.toHaveBeenCalled();
    const here = rolled("save");
    playDice(here);
    expect(game.dice3d.animateRoll).toHaveBeenCalledWith({ dice: ["save die"] }, here);
  });

  it("throws a waiting attack alone when its damage isn't rolled", async () => {
    const { playDice, releaseDice } = await always();
    const attack = rolled("attack");
    playDice(attack);
    releaseDice(attack);
    expect(game.dice3d.animateRoll).toHaveBeenCalledWith({ dice: ["attack die"] }, attack);
  });

  it("reveals a roll thrown again before it lands only when its last throw lands", async () => {
    const { isPlaying, throwDice, diceLanded } = await load();
    const throws = [];
    game.dice3d.animateRoll = vi.fn(() => new Promise(resolve => throws.push(resolve)));
    const attack = rolled("attack");
    throwDice([attack]);
    throwDice([attack], ["second die"]); // Advantage switched while the first die rolls.
    expect(isPlaying(attack)).toBe(true);
    throws[0]();
    await new Promise(resolve => setTimeout(resolve));
    expect(attack.getFlag(MODULE, "rolling")).toBeDefined();
    throws[1]();
    await diceLanded(attack);
    expect(attack.getFlag(MODULE, "rolling")).toBeUndefined();
    expect(isPlaying(attack)).toBe(false);
  });

  it("has the GM reveal a roll this user changed but can't update (the GM's save, rerolled by its owner)", async () => {
    const { throwDice, diceLanded } = await load();
    game.dice3d.animateRoll = vi.fn(async () => {});
    const save = rolled("save");
    save.author = "gm";
    const query = vi.fn(async () => true);
    game.users.activeGM = { query };
    throwDice([save]);
    await diceLanded(save);
    expect(query).toHaveBeenCalledWith(`${MODULE}.saveRolls`, { message: save.id, data: { [`flags.${MODULE}.rolling`]: null } });
  });

  it("leaves rolls made by other users, and rolls not marked, to their own client", async () => {
    const { playDice } = await always();
    const theirs = rolled("damage", {}, message => message.updateSource({ [`flags.${MODULE}`]: { rolling: game.time.serverTime, thrower: "their window" } }));
    theirs.author = "someone else";
    playDice(theirs);
    playDice(game.messages.add(new Message({ type: "damage", author: game.user.id })));
    expect(game.dice3d.animateRoll).not.toHaveBeenCalled();
  });
});
