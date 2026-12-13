import { describe, expect, it, vi } from "vitest";
import { DamageRoll, Message } from "./helpers/foundry.mjs";

const MODULE = "steady-rolls";

/**
 * dnd5e's tray, as far as the list uses it: each target's options, the save's half for those who
 * saved, and the damage a target takes: its multiplier, halved once more by a fire resistance.
 */
customElements.define("damage-application", class extends HTMLElement {
  #options = new Map();
  getTargetOptions(uuid) {
    if ( !this.#options.has(uuid) ) this.#options.set(uuid, {});
    return this.#options.get(uuid);
  }
  getMergedOptions(uuid) {
    const options = this.getTargetOptions(uuid);
    const saved = this.chatMessage.system.origin?.system.outcomes?.get(uuid) === "success";
    return { ...options, multiplier: options.multiplier ?? (saved ? 0.5 : 1) };
  }
  calculateDamage(actor, options) {
    const resists = actor.resistant && (options.ignore !== true) && !options.ignore?.resistance?.has("fire");
    const total = Math.floor(this.damages.reduce((sum, d) => sum + d.value, 0) * options.multiplier * (resists ? 0.5 : 1));
    // As dnd5e 6.1: potential, what the target has; active, what changes this amount.
    const potential = { resistance: new Set(actor.resistant ? ["fire"] : []), immunity: new Set(actor.immune ?? []), threshold: false };
    const active = { ...potential, resistance: new Set(resists ? ["fire"] : []) };
    return { total, temp: 0, tempMax: 0, active, potential };
  }
  getChangeSourceOptions(type, change, options) {
    const ignored = !!options.ignore?.[change]?.has(type);
    const downgraded = (change === "immunity") && !!options.downgrade?.has(type);
    const title = `${type} ${change}`;
    const mode = ignored ? "ignore" : (downgraded ? "downgrade" : "active");
    return { label: `${ignored ? "Ignoring " : ""}${title}`, title, mode, pressed: String(ignored) };
  }
  buildMultiplierButtons(active) {
    const pressed = (active instanceof Set) ? active : new Set([active]);
    return [0, 0.5, 1, 2].map(value => Object.assign(document.createElement("button"), {
      className: "multiplier-button", value, ariaPressed: String(pressed.has(value)), textContent: (value === 0.5) ? "½" : value
    }));
  }
});

/** dnd5e's effects tray, as far as the list uses it: the effects it applies, as [effect, actor] names. */
const given = [];
customElements.define("effect-application", class extends HTMLElement {
  async _applyEffectToActor(effect, actor) {
    given.push([effect.name, actor.name]);
  }
});

/** A token's actor, owned, observed or neither, which records the damage applied to it, with its effects and defences. */
function token(id, { owner = true, observer = false, resistant = false, immune } = {}) {
  const actor = {
    name: id, isOwner: owner, resistant, immune, token: null, effects: [], applyDamage: vi.fn(async () => {}), flags: {},
    getFlag: (scope, key) => foundry.utils.getProperty(actor.flags, `${scope}.${key}`),
    testUserPermission: (user, level) => owner || (observer && (level === "OBSERVER")),
    system: { attributes: { hp: { value: 30, temp: 0, damage: 10 } } }
  };
  // A token on the canvas is its own document here: dnd5e and Foundry read both.
  const token = { uuid: `Scene.s.Token.${id}`, documentName: "Token", name: id, actor };
  token.document = token;
  return token;
}

/** Damage a card applied to a token's actor, recorded on it (applied.mjs): its entries, without their target. */
function record(damage, token, entries) {
  ((token.actor.flags[MODULE] ??= {}).applied ??= {})[damage.id] = entries;
}

/** dnd5e's descriptors of tokens, as TargetsField makes them. */
const descriptors = tokens => tokens.map(t => ({ token: t.uuid, name: t.actor.name }));

/** An effect of a card, as a target has it once applied. */
const SLOWED = { id: "slowed", uuid: "Item.spell.ActiveEffect.slowed", name: "Slowed", img: "slowed.webp", inCompendium: false };
/** Slowed as given by the test card (`card`'s host, "host"). */
const appliedSlowed = (message = "ChatMessage.host") => ({
  disabled: false, _stats: { duplicateSource: SLOWED.uuid }, system: { origin: { message } }, delete: vi.fn(async () => {})
});

/**
 * A usage card with a damage of 28 rolled into it, and the card's element with a row per target.
 * `effects`: the card's effects, with the activity's entries for them (`onSave`). `visible`:
 * whether this user sees the damage; `playerEffects`: dnd5e lets players apply effects.
 */
async function card({
  tokens, type = "attack", saves = [], outcomes = {}, misses = [], effects = [], entries = [], visible = true, playerEffects = false, playerDamage = false,
  applied = [], pills = [], readsItem = false
}) {
  game.settings.register("dnd5e", "chatCardSummary", { default: true });
  (await import("../scripts/settings.mjs")).registerSettings();
  const byUuid = new Map([...tokens, ...pills].map(t => [t.uuid, t]));
  globalThis.fromUuidSync = uuid => byUuid.get(uuid) ?? null;
  Object.assign(dnd5e, {
    settings: { allowPlayerDamageTray: playerDamage, allowPlayerEffectsTray: playerEffects },
    dice: { aggregateDamageRolls: rolls => rolls },
    dataModels: { chatMessage: { fields: { TargetsField: { getDescriptors: descriptors } } } }
  });
  CONFIG.DND5E.damageTypes = { fire: { icon: "fire.svg" }, poison: { icon: "poison.svg" }, cold: { icon: "cold.svg" } };
  CONFIG.DND5E.healingTypes = {};
  const host = game.messages.add(new Message({
    id: "host",
    activity: { type, effects: entries, damage: { parts: [["28"]] } },
    system: {
      rendersSummaries: true, targets: tokens.map(t => ({ token: t.uuid })), outcomes: new Map(Object.entries(outcomes)),
      effects: effects.map(e => e.uuid), getEffects: async () => effects
    }
  }));
  const roll = new DamageRoll("28");
  roll._total = 28;
  const damage = game.messages.add(new Message({ type: "damage", visible, rolls: [roll], system: { origin: host } }));
  for ( const { target, ...entry } of applied ) record(damage, byUuid.get(target), [entry]);
  host.getAssociatedRolls = kind => ((kind === "save") ? saves : (kind ? [] : [damage, ...saves]));
  // The card's item, as this user has it: readable (its owner, an observer of its actor) or not.
  host.getAssociatedItem = () => ({ testUserPermission: (user, level) => readsItem && (level === "OBSERVER") });
  const html = document.createElement("div");
  html.innerHTML = `<section class="steady-rolls-roll" data-steady-rolls-d20="${type}"></section>
    <div class="steady-rolls-targets"><div class="steady-rolls-caption"><span>Targets</span></div>${tokens.map(t => `
    <div class="steady-rolls-target" data-key="${t.uuid}" data-name="${t.actor.name}" data-target
      data-access="${t.actor.isOwner ? "act" : (t.actor.testUserPermission(null, "OBSERVER") ? "see" : "glance")}"
      ${(type === "attack") ? `data-outcome="${misses.includes(t) ? "miss" : "hit"}"` : ""}>
      <span class="steady-rolls-who"></span>
      <span class="steady-rolls-name"><span></span><span class="steady-rolls-defences"></span></span>
      <span class="steady-rolls-takes"></span><span class="steady-rolls-marks"></span>
      </div>`).join("")}${pills.length ? `<div class="steady-rolls-pills">${pills.map(t => `
      <span class="steady-rolls-pill" data-key="${t.uuid}" data-name="${t.actor.name}" data-outcome="hit">
      <span class="steady-rolls-who"></span><span class="steady-rolls-name"><span>${t.actor.name}</span></span></span>`).join("")}</div>` : ""}</div>
    <div class="steady-rolls-apply" hidden></div>`;
  const { showAmounts } = await import("../scripts/list.mjs");
  showAmounts(host, html);
  await new Promise(resolve => setTimeout(resolve)); // The effects load.
  const row = (t, selector) => html.querySelector(`[data-key="${t.uuid}"] ${selector}`);
  const cell = t => row(t, ".steady-rolls-takes");
  return { host, damage, html, cell, row, apply: () => html.querySelector(".steady-rolls-apply > button") };
}

describe("a card's target list", () => {
  it("shows what each target takes: 0 on a miss (nothing to apply), less with a resistance; Apply goes to those that take something", async () => {
    game.user.isGM = true;
    const [hit, tough, missed] = [token("hit"), token("tough", { resistant: true }), token("missed")];
    const { damage, cell, row, apply } = await card({ tokens: [hit, tough, missed], misses: [missed] });
    expect([hit, tough, missed].map(t => cell(t).textContent)).toEqual(["28", "14", "0"]);
    expect(cell(missed).querySelector(".steady-rolls-amount[data-steady-rolls-state=nothing]:not(button)")).not.toBeNull(); // Auto's 0: a value, not a choice.
    expect(row(missed, "").closest("[data-key]").dataset.steadyRollsState).toBe("nothing"); // A no-op: never gold.
    expect(row(hit, "").closest("[data-key]").dataset.steadyRollsState).toBe("apply");
    expect(cell(tough).querySelector("button").dataset.tooltip).toContain("STEADY_ROLLS.Amount.Apply"); // Its amount is its Apply.
    expect(apply().textContent).toContain("STEADY_ROLLS.Apply.To"); // Whom, not what.
    expect(apply().textContent).not.toContain("STEADY_ROLLS.Apply.Damage");
    expect(apply().ariaLabel).toContain("STEADY_ROLLS.Apply.Damage");
    apply().click();
    await new Promise(resolve => setTimeout(resolve));
    expect(hit.actor.applyDamage).toHaveBeenCalledWith(expect.any(Array), expect.objectContaining({ isDelta: true, origin: damage, multiplier: 1 }));
    expect(tough.actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(missed.actor.applyDamage).not.toHaveBeenCalled();
  });

  it("on a save card, leaves out a target still to save; who saved takes half", async () => {
    game.user.isGM = true;
    const [saved, failed, waiting] = [token("saved"), token("failed"), token("waiting")];
    const save = t => new Message({ type: "save", getAssociatedToken: () => t });
    const { cell, apply, html } = await card({
      tokens: [saved, failed, waiting], type: "save", saves: [save(saved), save(failed)],
      outcomes: { [saved.uuid]: "success", [failed.uuid]: "failure" }
    });
    expect([saved, failed].map(t => cell(t).textContent)).toEqual(["14", "28"]);
    expect(cell(waiting).textContent).toBe(""); // Its row's own slot shows the hourglass.
    apply().click();
    await new Promise(resolve => setTimeout(resolve));
    expect(waiting.actor.applyDamage).not.toHaveBeenCalled();
    expect(saved.actor.applyDamage).toHaveBeenCalledWith(expect.any(Array), expect.objectContaining({ multiplier: 0.5 }));
  });

  it("colours the attack's total when all its targets agree: all hit, or all missed", async () => {
    game.user.isGM = true;
    const [a, b] = [token("a"), token("b")];
    const outcome = async misses => (await card({ tokens: [a, b], misses })).html.querySelector(".steady-rolls-roll").dataset.steadyRollsOutcome;
    expect(await outcome([])).toBe("hit");
    expect(await outcome([b])).toBeUndefined();
    expect(await outcome([a, b])).toBe("miss");
  });

  it("shows a target's defences after its name: resistance and immunity apart, two at most, then a count", async () => {
    game.user.isGM = true;
    const [tough, warded] = [token("tough", { resistant: true }), token("warded", { resistant: true, immune: ["poison", "cold"] })];
    const { row } = await card({ tokens: [tough, warded] });
    const chips = t => [...row(t, ".steady-rolls-defences").children].map(c => `${c.className} ${c.ariaLabel}`);
    expect(chips(tough)).toEqual(["steady-rolls-defence resistance fire resistance"]);
    expect(chips(warded)).toEqual([
      "steady-rolls-defence resistance fire resistance", "steady-rolls-defence immunity poison immunity", "steady-rolls-more cold immunity"
    ]);
  });

  it("opens a target's drawer from its row: the multiplier is the outcome alone, its defences still counted; Auto again", async () => {
    game.user.isGM = true;
    const tough = token("tough", { resistant: true });
    const { cell, row, html } = await card({ tokens: [tough] });
    const press = selector => html.querySelector(selector).click();
    const counted = () => [!!row(tough, ".steady-rolls-defences .steady-rolls-defence"), !html.querySelector(".steady-rolls-source").matches(".off")];
    expect(html.querySelector(".steady-rolls-drawer").hasAttribute("data-steady-rolls-closed")).toBe(true);
    press(".steady-rolls-target");
    expect(html.querySelector(".steady-rolls-drawer").hasAttribute("data-steady-rolls-closed")).toBe(false);
    expect(html.querySelector(".steady-rolls-hp").textContent).toBe("DND5E.HP 30 → 16"); // For the GM.
    expect(counted()).toEqual([true, true]);
    expect(html.querySelector(".steady-rolls-drawer .steady-rolls-resolves").textContent).toBe("×1"); // On Auto, what it comes to: a hit's ×1.
    const lands = () => cell(tough).querySelector(".steady-rolls-digits").classList.contains("steady-rolls-landed");
    expect(lands()).toBe(false); // Drawn again (opened), the same amount: it doesn't land again.
    press('.steady-rolls-drawer .multiplier-button[value="2"]');
    expect(cell(tough).textContent).toBe("28"); // What was rolled, times 2, halved by its resistance.
    expect(lands()).toBe(true); // Changed: it lands, as a total.
    expect(cell(tough).querySelector(".steady-rolls-amount").dataset.tooltip).toContain("STEADY_ROLLS.Amount.Set"); // Set by hand: marked, said on hover.
    expect("steadyRollsSet" in cell(tough).querySelector(".steady-rolls-amount").dataset).toBe(true);
    expect(counted()).toEqual([true, true]);
    press('.steady-rolls-drawer .multiplier-button[value=""]');
    expect(cell(tough).textContent).toBe("14");
    press(".steady-rolls-name");
    expect(html.querySelector(".steady-rolls-drawer").hasAttribute("data-steady-rolls-closed")).toBe(true);
  });

  it("lets who may apply bypass a defence on its own, and count it again, whatever the multiplier", async () => {
    game.user.isGM = true;
    const tough = token("tough", { resistant: true });
    const { cell, row, html } = await card({ tokens: [tough] });
    html.querySelector(".steady-rolls-target").click(); // Its drawer.
    const source = () => html.querySelector(".steady-rolls-drawer .steady-rolls-source");
    expect(source().tagName).toBe("BUTTON");
    expect(source().dataset.tooltip).toBeTruthy(); // Why it counts, and what a click does.
    source().click();
    expect(cell(tough).textContent).toBe("28"); // Its resistance bypassed: what was rolled.
    expect(source().matches(".off")).toBe(true);
    expect(row(tough, ".steady-rolls-defences .steady-rolls-defence")).toBeNull(); // The row shows what counts.
    html.querySelector('.steady-rolls-drawer .multiplier-button[value="2"]').click();
    expect(cell(tough).textContent).toBe("56"); // Still bypassed under another multiplier.
    source().click();
    expect(cell(tough).textContent).toBe("28");
  });

  it("applies everything a row gives with a click on its amount", async () => {
    game.user.isGM = true;
    const [hit, other] = [token("hit"), token("other")];
    const { html, cell } = await card({ tokens: [hit, other] });
    const amount = cell(hit).querySelector(".steady-rolls-amount");
    expect(amount.matches("button")).toBe(true);
    amount.click();
    await vi.waitFor(() => expect(hit.actor.applyDamage).toHaveBeenCalledTimes(1));
    expect(other.actor.applyDamage).not.toHaveBeenCalled();
    expect(html.querySelector(".steady-rolls-drawer").hasAttribute("data-steady-rolls-closed")).toBe(true); // Not the drawer.
  });

  it("takes back everything a row was given with a click on its amount, its effects included", async () => {
    game.user.isGM = true;
    const hit = token("hit");
    hit.actor.effects.push({ ...appliedSlowed(), id: "slowed", name: "Slowed" });
    hit.actor.deleteEmbeddedDocuments = vi.fn(async () => {});
    const { cell } = await card({ tokens: [hit], effects: [SLOWED] });
    const amount = cell(hit).querySelector(".steady-rolls-amount");
    expect(amount.dataset.steadyRollsAct).toBe("undo");
    amount.click();
    await vi.waitFor(() => expect(hit.actor.deleteEmbeddedDocuments).toHaveBeenCalledWith("ActiveEffect", ["slowed"]));
  });

  it("shows an amount applied as applied, refuses to remove its target until undone, and no longer applies it", async () => {
    game.user.isGM = true;
    const hit = token("hit");
    game.settings.register("dnd5e", "chatCardSummary", { default: true });
    const { damage, host, html, cell, row, apply } = await card({ tokens: [hit] });
    record(damage, hit, [{ amount: 14, hp: { value: -14 } }]);
    (await import("../scripts/list.mjs")).showAmounts(host, html);
    expect(cell(hit).querySelector(".steady-rolls-amount[data-steady-rolls-state=applied]").textContent).toBe("14");
    expect(cell(hit).querySelector(".steady-rolls-changed")).not.toBeNull(); // It would now take 28.
    const remove = row(hit, ".steady-rolls-who .steady-rolls-remove");
    expect(remove.getAttribute("aria-disabled")).toBe("true"); // Removed, what it was given couldn't be undone here.
    expect(remove.ariaLabel).toBe("STEADY_ROLLS.Targets.UndoFirst");
    expect(apply().ariaLabel).toContain("STEADY_ROLLS.Apply.UndoMine"); // All given: the card's Undo, no Apply.
  });

  it("undoes at the end only what this user applied: what another gave stays", async () => {
    game.user.isGM = true;
    const [mine, theirs] = [token("mine"), token("theirs")];
    const { damage, host, html, apply } = await card({ tokens: [mine, theirs] });
    record(damage, mine, [{ amount: 28, hp: { value: -28 }, by: game.user.id }]);
    record(damage, theirs, [{ amount: 28, hp: { value: -28 }, by: "someone else" }]);
    (await import("../scripts/list.mjs")).showAmounts(host, html);
    expect(apply().ariaLabel).toContain('"names":"mine"');
  });

  it("applies to one target with its drawer open; the drawer stays open, its choices still shown but disabled, its defences still by its name", async () => {
    game.user.isGM = true;
    const [tough, other] = [token("tough", { resistant: true }), token("other")];
    const { damage, host, html, row, cell } = await card({ tokens: [tough, other] });
    row(tough, "").closest("[data-key]").click(); // Its drawer.
    cell(tough).querySelector(".steady-rolls-amount").click();
    await new Promise(resolve => setTimeout(resolve));
    expect(tough.actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(other.actor.applyDamage).not.toHaveBeenCalled();
    record(damage, tough, [{ amount: 14, hp: { value: -14 } }]);
    (await import("../scripts/list.mjs")).showAmounts(host, html);
    expect(cell(tough).querySelector(".steady-rolls-amount").dataset.steadyRollsAct).toBe("undo");
    expect(html.querySelector(".steady-rolls-targets").hasAttribute("data-steady-rolls-folded")).toBe(false); // Stays open.
    const multipliers = [...row(tough, ".damage-multipliers").children];
    expect(multipliers.every(b => b.disabled)).toBe(true);
    expect(multipliers.find(b => b.ariaPressed === "true")?.value).toBe(""); // Auto, as applied.
    expect(row(tough, ".steady-rolls-drawer .steady-rolls-source").disabled).toBe(true);
    expect(row(tough, ".steady-rolls-defences .steady-rolls-defence")).not.toBeNull();
  });
  it("with some given and some still to give, shows Apply alone: Undo all comes once all is given", async () => {
    game.user.isGM = true;
    const [given, rest] = [token("given"), token("rest")];
    const { damage, host, html } = await card({ tokens: [given, rest] });
    record(damage, given, [{ amount: 28, hp: { value: -28 } }]);
    (await import("../scripts/list.mjs")).showAmounts(host, html);
    const buttons = html.querySelectorAll(".steady-rolls-apply > button");
    expect(buttons).toHaveLength(1);
    expect(buttons[0].textContent).toContain("STEADY_ROLLS.Apply.To");
    expect(html.querySelector(".steady-rolls-applied")).toBeNull();
  });

  it("shows Undo all only once no save is still to roll", async () => {
    game.user.isGM = true;
    const [failed, waiting] = [token("failed"), token("waiting")];
    const save = t => new Message({ type: "save", getAssociatedToken: () => t });
    const { damage, host, html } = await card({
      tokens: [failed, waiting], type: "save", saves: [save(failed)], outcomes: { [failed.uuid]: "failure" }
    });
    record(damage, failed, [{ amount: 28, hp: { value: -28 } }]);
    (await import("../scripts/list.mjs")).showAmounts(host, html);
    expect(html.querySelector(".steady-rolls-applied")).toBeNull();
    expect(html.querySelector(".steady-rolls-apply").hidden).toBe(true);
  });

  it("gives a save card's effect by outcome: a failure gets it, a success only if dnd5e applies it on a save; Apply gives damage and effect", async () => {
    game.user.isGM = true;
    given.length = 0;
    const [saved, failed, waiting] = [token("saved"), token("failed"), token("waiting")];
    const save = t => new Message({ type: "save", getAssociatedToken: () => t });
    const { row, apply } = await card({
      tokens: [saved, failed, waiting], type: "save", saves: [save(saved), save(failed)], effects: [SLOWED],
      entries: [{ _id: SLOWED.id, onSave: false }], outcomes: { [saved.uuid]: "success", [failed.uuid]: "failure" }
    });
    const toggle = t => row(t, ".steady-rolls-effect");
    expect([saved, failed].map(t => toggle(t).ariaPressed)).toEqual(["false", "true"]);
    expect(toggle(waiting)).toBeNull(); // No effects before its save: its row is its Roll button.
    toggle(saved).click();
    expect(toggle(saved).ariaPressed).toBe("true"); // Chosen by hand.
    apply().click();
    await new Promise(resolve => setTimeout(resolve));
    expect(given).toEqual([["Slowed", "saved"], ["Slowed", "failed"]]);
    expect(failed.actor.applyDamage).toHaveBeenCalledTimes(1);
  });

  it("leaves a missed target without the effect; an effect applied shows so and is removed with a click", async () => {
    game.user.isGM = true;
    const [hit, missed] = [token("hit"), token("missed")];
    const effect = appliedSlowed();
    hit.actor.effects.push(effect);
    const { row } = await card({ tokens: [hit, missed], misses: [missed], effects: [SLOWED] });
    expect(row(missed, ".steady-rolls-effect").ariaPressed).toBe("false");
    const mark = row(hit, ".steady-rolls-effect[data-steady-rolls-state=applied]");
    expect(mark.ariaLabel).toContain("STEADY_ROLLS.Effect.Remove");
    mark.click();
    await vi.waitFor(() => expect(effect.delete).toHaveBeenCalled());
  });

  it("doesn't count as given by this card the same effect given by another (an earlier cast): it can give it again", async () => {
    game.user.isGM = true;
    const hit = token("hit");
    hit.actor.effects.push(appliedSlowed("ChatMessage.earlier"));
    const { row } = await card({ tokens: [hit], effects: [SLOWED] });
    expect(row(hit, ".steady-rolls-effect[data-steady-rolls-state=applied]")).toBeNull();
    expect(row(hit, ".steady-rolls-effect").ariaPressed).toBe("true");
  });

  it("keeps what was set by hand with what it applied: a missed target given its damage still reads as given after a reload", async () => {
    game.user.isGM = true;
    const missed = token("missed");
    const { damage, host, html, cell, apply } = await card({ tokens: [missed], misses: [missed] });
    html.querySelector(".steady-rolls-target").click(); // Its drawer: a miss takes 0 under Auto.
    html.querySelector('.steady-rolls-drawer .multiplier-button[value="1"]').click();
    apply().click();
    await vi.waitFor(() => expect(missed.actor.applyDamage).toHaveBeenCalled());
    const choices = missed.actor.applyDamage.mock.calls[0][1][MODULE];
    expect(choices).toMatchObject({ multiplier: 1 }); // Given on a miss: ×1, set by hand.
    vi.resetModules(); // A reload: only the record is left.
    record(damage, missed, [{ amount: 28, hp: { value: -28 }, choices }]);
    (await import("../scripts/list.mjs")).showAmounts(host, html);
    expect(cell(missed).querySelector(".steady-rolls-amount[data-steady-rolls-state=applied]").textContent).toBe("28");
    expect(cell(missed).querySelector(".steady-rolls-changed")).toBeNull(); // Not "would now take 0".
  });

  it("stacks a target's effects past two: those it gets, three as three, more as two and how many more; a click opens the drawer, each its pill there", async () => {
    game.user.isGM = true;
    const hit = token("hit");
    const effects = ["a", "b", "c", "d"].map(id => ({ ...SLOWED, id, uuid: `Item.spell.ActiveEffect.${id}`, name: id, img: `${id}.webp` }));
    const { row } = await card({ tokens: [hit], effects });
    await vi.waitFor(() => expect(row(hit, ".steady-rolls-effect-stack")).not.toBeNull());
    const stack = () => row(hit, ".steady-rolls-effect-stack");
    const images = () => [...stack().querySelectorAll("img")].map(i => i.getAttribute("src"));
    expect(images()).toEqual(["a.webp", "b.webp"]);
    expect(stack().querySelector(".steady-rolls-fx-more").textContent).toBe("+2");
    expect(stack().hasAttribute("aria-pressed")).toBe(false); // Not a toggle.
    expect(row(hit, ".steady-rolls-marks > .steady-rolls-effect")).toBeNull();
    const drawer = row(hit, ".steady-rolls-drawer");
    const pills = drawer.querySelectorAll(".steady-rolls-effect-pill");
    expect(pills).toHaveLength(4);
    // One left out: the stack shows the three it gets, in order, as three.
    pills[1].click();
    await vi.waitFor(() => expect(images()).toEqual(["a.webp", "c.webp", "d.webp"]));
    expect(stack().querySelector(".steady-rolls-fx-more")).toBeNull();
    // A click on the stack opens the row's drawer.
    expect(stack().matches("[data-steady-rolls-drawer]")).toBe(true);
  });

  it("stacks a folded pill's given effects two at most: two as two, three as the first and \"+2\", gold as they are", async () => {
    const { effectStack } = await import("../scripts/effects.mjs");
    const given = ["a", "b", "c"].map(id => ({ effect: { ...SLOWED, id, uuid: `Item.spell.ActiveEffect.${id}`, name: id, img: `${id}.webp` }, on: true, applied: {} }));
    const images = stack => [...stack.querySelectorAll("img")].map(i => i.getAttribute("src"));
    const two = effectStack(given.slice(0, 2), { limit: 2, folded: true });
    expect(images(two)).toEqual(["a.webp", "b.webp"]);
    expect(two.querySelector(".steady-rolls-fx-more")).toBeNull();
    const three = effectStack(given, { limit: 2, folded: true });
    expect(three.matches(".steady-rolls-fold-fx")).toBe(true);
    expect(images(three)).toEqual(["a.webp"]);
    const more = three.querySelector(".steady-rolls-fx-more");
    expect(more.textContent).toBe("+2");
    expect(more.dataset.steadyRollsState).toBe("applied"); // All it stands for given: gold as they are.
  });

  it("is drawn again only for what its rows show of an actor that changed: not a Legendary Resistance spent, an item's uses, an effect's duration", async () => {
    game.user.isGM = true;
    const hit = token("hit");
    Object.assign(hit.actor, { documentName: "Actor", uuid: `${hit.uuid}.Actor` });
    const { host, damage, html } = await card({ tokens: [hit], effects: [SLOWED] });
    const message = document.body.appendChild(document.createElement("div"));
    message.className = "message";
    message.dataset.messageId = host.id;
    message.append(html);
    const { onActorChange, onEffectChange, onItemChange } = await import("../scripts/redraw.mjs");
    const redrawn = change => {
      ui.chat.updateMessage.mockClear();
      change();
      return ui.chat.updateMessage.mock.calls.length > 0;
    };
    const effect = (data, parent = hit.actor) => ({ name: "e", parent, system: { changes: [] }, ...data });
    const item = (data, diff) => onItemChange({ name: "i", parent: hit.actor, effects: [], ...data }, diff);
    const table = [
      ["a Legendary Resistance spent", () => onActorChange(hit.actor, { system: { resources: { legres: { spent: 1 } } } }), false],
      ["its hit points (no drawer open)", () => onActorChange(hit.actor, { system: { attributes: { hp: { value: 3 } } } }), false],
      ["a resistance gained", () => onActorChange(hit.actor, { system: { traits: { dr: { value: ["fire"] } } } }), true],
      ["its AC (an attack's row)", () => onActorChange(hit.actor, { system: { attributes: { ac: { flat: 18 } } } }), true],
      ["this card's damage recorded", () => onActorChange(hit.actor, { flags: { [MODULE]: { applied: { [damage.id]: [] } } } }), true],
      ["another card's damage recorded", () => onActorChange(hit.actor, { flags: { [MODULE]: { applied: { other: [] } } } }), false],
      ["its permission", () => onActorChange(hit.actor, { ownership: { someone: 2 } }), true],
      ["an effect's duration", () => onEffectChange(effect({ system: { changes: [{ key: "system.traits.dr.value" }] } }), { duration: { rounds: 2 } }), false],
      ["an effect granting a resistance", () => onEffectChange(effect({ system: { changes: [{ key: "system.traits.dr.value" }] } })), true],
      ["cover taken (a status: dnd5e's AC reads it, no change key)", () => onEffectChange(effect({ statuses: new Set(["coverHalf"]), system: { changes: [] } })), true],
      ["an effect of no interest (a speed)", () => onEffectChange(effect({ system: { changes: [{ key: "system.attributes.movement.walk" }] } })), false],
      ["this card's effect given", () => onEffectChange(effect({ system: { changes: [], origin: { message: host.uuid ?? `ChatMessage.${host.id}` } } })), true],
      ["an item's uses", () => item({ type: "spell" }, { system: { uses: { spent: 1 } } }), false],
      ["armor worn", () => item({ type: "equipment" }, { system: { equipped: true } }), true],
      ["a weapon worn", () => item({ type: "weapon" }, { system: { equipped: true } }), false]
    ];
    for ( const [what, change, expected] of table ) expect(redrawn(change), what).toBe(expected);
    message.remove();
  });

  it("lets a player give the card's effects though they can't see its damage, which isn't still to roll", async () => {
    const mine = token("mine");
    const { apply } = await card({ tokens: [mine], effects: [SLOWED], visible: false, playerEffects: true });
    expect(apply().disabled).toBe(false);
    expect(apply().ariaLabel).toContain("Slowed");
  });

  it("shows the effects still to come, read-only, to a player who may read the card's item, on a row and on a pill", async () => {
    game.user.isGM = false;
    const [watched, goblin] = [token("watched", { owner: false, observer: true }), token("goblin", { owner: false })];
    const { row, html } = await card({ tokens: [watched], pills: [goblin], effects: [SLOWED], readsItem: true });
    const toggle = row(watched, ".steady-rolls-effect");
    expect(toggle.dataset.steadyRollsState).toBe("apply"); // To come: a hit gets it.
    expect(toggle.getAttribute("aria-disabled")).toBe("true");
    const stack = html.querySelector(".steady-rolls-pill > .steady-rolls-effect-stack");
    expect(stack.ariaLabel).toContain("Slowed");
    expect(stack.matches("button, [data-steady-rolls-drawer]")).toBe(false); // Only shown.
    const concealed = await card({ tokens: [watched], effects: [{ ...SLOWED, isConcealed: true }], readsItem: true });
    expect(concealed.row(watched, ".steady-rolls-effect")).toBeNull(); // An unidentified item's: dnd5e hides it too.
    const unknown = await card({ tokens: [watched], pills: [goblin], effects: [SLOWED] });
    expect(unknown.row(watched, ".steady-rolls-effect")).toBeNull(); // Not given yet, and not this player's to know.
    expect(unknown.html.querySelector(".steady-rolls-pill .steady-rolls-effect-stack")).toBeNull();
  });

  it("leaves a target whose token is hidden out of a player's list (the GM still sees it)", async () => {
    const [watched, goblin] = [token("watched", { owner: false, observer: true }), token("goblin", { owner: false })];
    goblin.hidden = true;
    for ( const [gm, shown] of [[false, ["watched"]], [true, ["watched", "goblin"]]] ) {
      game.user.isGM = gm;
      const { targetList } = await import("../scripts/list.mjs");
      globalThis.fromUuidSync = uuid => [watched, goblin].find(t => t.uuid === uuid) ?? null;
      const host = { system: {} };
      const list = targetList(host, [watched, goblin].map(t => ({ key: t.uuid, name: t.name, target: true })));
      expect([...list.rows, ...list.pills].map(r => r.name), `gm: ${gm}`).toEqual(shown);
      expect(list.count).toBe(shown.length);
    }
  });

  it("shows an observer what a target takes, without acting on it", async () => {
    const watched = token("watched", { owner: false, observer: true });
    const { cell, apply } = await card({ tokens: [watched] });
    expect(cell(watched).textContent).toBe("28"); // A number, as for the GM: its colour tells its state.
    expect(cell(watched).querySelector("button")).toBeNull();
    expect(apply()).toBeNull();
  });

  it("folds once everything is given, to pills, a summary: nothing in it to press", async () => {
    game.user.isGM = true;
    const hit = token("hit");
    const { html } = await card({ tokens: [hit], applied: [{ target: hit.uuid, amount: 28, hp: { value: -28 } }] });
    expect(html.querySelector(".steady-rolls-targets").hasAttribute("data-steady-rolls-folded")).toBe(true);
    expect(html.querySelector(".steady-rolls-who").inert).toBe(true); // Its undo isn't there to press.
  });

  it("folds and opens from its caption; folded, opens on a click on a target, with its drawer", async () => {
    game.user.isGM = true;
    const hit = token("hit");
    const { html } = await card({ tokens: [hit] });
    const list = html.querySelector(".steady-rolls-targets");
    const name = list.querySelector(".steady-rolls-caption > span");
    expect([list.hasAttribute("data-steady-rolls-folded"), name.ariaExpanded]).toEqual([false, "true"]);
    name.click();
    expect([list.hasAttribute("data-steady-rolls-folded"), name.ariaExpanded]).toEqual([true, "false"]);
    html.querySelector(".steady-rolls-target").click();
    expect(list.hasAttribute("data-steady-rolls-folded")).toBe(false);
    expect(html.querySelector(".steady-rolls-drawer").hasAttribute("data-steady-rolls-closed")).toBe(false);
  });

  it("has nothing to fold without targets", async () => {
    game.user.isGM = true;
    const { html } = await card({ tokens: [] });
    expect(html.querySelector(".steady-rolls-caption").hasAttribute("data-steady-rolls-fold")).toBe(false);
    expect(html.querySelector(".steady-rolls-chevron")).toBeNull();
  });

  it("folds for a player once they gave all they may give, though another's monster still waits for the GM", async () => {
    const [mine, watched] = [token("mine"), token("watched", { owner: false, observer: true })];
    const { html } = await card({ tokens: [mine, watched], playerDamage: true, applied: [{ target: mine.uuid, amount: 28, hp: { value: -28 } }] });
    expect(html.querySelector(".steady-rolls-targets").hasAttribute("data-steady-rolls-folded")).toBe(true);
  });

  it("folds for a player too once the GM gave everything, though they can't apply", async () => {
    const mine = token("mine");
    const { html } = await card({ tokens: [mine], applied: [{ target: mine.uuid, amount: 28, hp: { value: -28 } }] });
    expect(html.querySelector(".steady-rolls-targets").hasAttribute("data-steady-rolls-folded")).toBe(true);
  });

  it("shows a player only what their own tokens take, in words, without Apply or options", async () => {
    const [mine, theirs] = [token("mine"), token("theirs", { owner: false })];
    const { cell, apply, html } = await card({ tokens: [mine, theirs] });
    expect(cell(mine).textContent).toBe("28");
    expect(cell(theirs).textContent).toBe("");
    expect(html.querySelector(".steady-rolls-takes button, .steady-rolls-drawer:not([data-steady-rolls-closed])")).toBeNull();
    expect(apply()).toBeNull();
  });
});

describe("a card's targets", () => {
  /**
   * An attack card, its targets on its attack (the goblin), with a row per target and its Add
   * button; what this user targets and selects, from the card's tokens and `others`.
   */
  async function attackCard(author = "player", { targeted = () => [], selected = () => [], others = [], beside = false } = {}) {
    game.settings.register("dnd5e", "chatCardSummary", { default: true });
    const [goblin, orc] = [token("goblin"), token("orc")];
    game.user.targets = new Set(targeted({ goblin, orc }));
    globalThis.canvas = { tokens: { controlled: selected({ goblin, orc }) } };
    globalThis.fromUuidSync = uuid => [goblin, orc, ...others].find(t => t.uuid === uuid) ?? null;
    dnd5e.settings = { allowPlayerDamageTray: false, allowPlayerEffectsTray: false };
    dnd5e.dataModels.chatMessage = { fields: { TargetsField: { getDescriptors: descriptors } } };
    const host = game.messages.add(new Message({ author, activity: { type: "attack" }, system: { rendersSummaries: true, targets: [] } }));
    const attack = game.messages.add(new Message({ type: "attack", author, system: { origin: host, targets: descriptors([goblin]) } }));
    host.getAssociatedRolls = kind => [attack].filter(m => !kind || (m.type === kind));
    const html = document.createElement("div");
    html.innerHTML = `<div class="steady-rolls-targets"><div class="steady-rolls-caption"><span>Targets</span></div>
      <div class="steady-rolls-target" data-key="${goblin.uuid}" data-name="goblin" data-target data-outcome="hit" data-access="act">
      <span class="steady-rolls-who"></span><span class="steady-rolls-defences"></span><span class="steady-rolls-takes"></span><span class="steady-rolls-marks"></span>
      </div></div>
      <div class="steady-rolls-foot"><div class="card-buttons steady-rolls-adds" hidden><button data-steady-rolls-add></button></div>
      <div class="steady-rolls-save-roll" ${beside ? "" : "hidden"}><button></button></div><div class="steady-rolls-apply" hidden></div></div>`;
    (await import("../scripts/list.mjs")).showAmounts(host, html);
    const click = selector => html.querySelector(selector).click();
    const add = () => html.querySelector(".steady-rolls-adds");
    return { goblin, orc, host, attack, html, click, add };
  }

  it("are added from the Add icon, which names them: the targeted tokens not listed yet, to the attack", async () => {
    const { goblin, orc, host, attack, add, click } = await attackCard("player", { targeted: t => [t.goblin, t.orc] });
    const label = () => add().querySelector("button").ariaLabel;
    expect(add().hidden).toBe(false);
    expect(label()).toContain("orc");
    expect(label()).not.toContain("goblin"); // Listed already.
    click(".steady-rolls-adds button");
    await vi.waitFor(() => expect(attack.system.targets.map(t => t.token)).toEqual([goblin.uuid, orc.uuid]));
    expect(host.system.targets).toEqual([]);
  });

  it("are added from the selection when nothing new is targeted; with no one new, Add stays, disabled", async () => {
    const { add } = await attackCard("player", { targeted: t => [t.goblin], selected: t => [t.orc] });
    expect(add().querySelector("button").ariaLabel).toContain("orc");
    for ( const none of [await attackCard("player", { targeted: t => [t.goblin] }), await attackCard("player", {})] ) {
      expect(none.add().hidden).toBe(false);
      expect(none.add().querySelector("button").disabled).toBe(true);
    }
  });

  it("are named across the row by Add when it is alone, even disabled, else counted on its icon", async () => {
    const alone = await attackCard("player", { targeted: t => [t.orc] });
    expect(alone.add().hasAttribute("data-steady-rolls-wide")).toBe(true);
    expect(alone.add().querySelector(".steady-rolls-for").textContent).toContain("orc");
    const beside = await attackCard("player", { targeted: t => [t.orc], beside: true });
    expect(beside.add().hasAttribute("data-steady-rolls-wide")).toBe(false);
    expect(beside.add().querySelector(".steady-rolls-add-count").textContent).toBe("1");
    const idle = await attackCard("player", {});
    expect(idle.add().hasAttribute("data-steady-rolls-wide")).toBe(true);
    expect(idle.add().querySelector("button").disabled).toBe(true);
    expect(idle.add().querySelector(".steady-rolls-for").textContent).toBe("STEADY_ROLLS.Targets.Add");
  });

  it("are added only by who may change the card: another player has no Add, even for their own token", async () => {
    const mine = token("mine");
    const { add } = await attackCard("someone else", { targeted: () => [mine], others: [mine] });
    expect(add().hidden).toBe(true);
  });

  it("are named on a button three at most, else two and a count after them, which the cut never reaches", async () => {
    const { namesLabel } = await import("../scripts/common.mjs");
    const text = names => namesLabel("STEADY_ROLLS.Apply.To", names).map(n => `${n.className}:${n.textContent}`);
    game.i18n.format = (key, { names }) => `To ${names}`;
    expect(text(["a", "b", "c"])).toEqual(["steady-rolls-for:To a, b, c"]);
    expect(text(["a", "b", "c", "d", "e"])).toEqual(["steady-rolls-for:To a, b", "steady-rolls-count:+3"]);
  });

  it("show a pill given something by the card as given, gold, without its amount", async () => {
    const theirs = token("theirs", { owner: false });
    const { html, damage, host } = await card({ tokens: [theirs] });
    // Drawn as the template draws another's target: a pill.
    html.querySelector(".steady-rolls-target").outerHTML = `<div class="steady-rolls-pills"><span class="steady-rolls-pill" data-key="${theirs.uuid}"
      data-name="theirs"><span class="steady-rolls-name"><span>theirs</span></span></span></div>`;
    const show = async () => (await import("../scripts/list.mjs")).showAmounts(host, html);
    const pill = () => html.querySelector(".steady-rolls-pill");
    await show();
    expect(pill().dataset.steadyRollsState).toBeUndefined();
    record(damage, theirs, [{ amount: 9, hp: { value: -9 } }]);
    await show();
    expect(pill().dataset.steadyRollsState).toBe("applied");
    expect(pill().textContent).not.toContain("9");
  });

  it("roll a save still to roll from a click anywhere on its row, as its Roll button", async () => {
    const { html } = await attackCard();
    const row = html.querySelector(".steady-rolls-target");
    const roll = Object.assign(document.createElement("button"), { className: "steady-rolls-save" });
    const rolled = vi.fn();
    roll.addEventListener("click", rolled);
    row.append(roll);
    row.querySelector(".steady-rolls-takes").click();
    expect(rolled).toHaveBeenCalledTimes(1);
    roll.dataset.steadyRollsBusy = ""; // Rolling already: once is enough.
    row.querySelector(".steady-rolls-takes").click();
    expect(rolled).toHaveBeenCalledTimes(1);
  });

  it("are removed from a row, by who may change the card only", async () => {
    const { goblin, attack, html, click } = await attackCard();
    click(".steady-rolls-remove");
    await vi.waitFor(() => expect(attack.system.targets).toEqual([]));
    const other = await attackCard("someone else");
    expect(other.html.querySelector(".steady-rolls-remove")).toBeNull();
    expect(html.querySelector(".steady-rolls-remove").ariaLabel).toContain(goblin.actor.name);
  });

  it("are owned by the attack on attack and strike cards, else by the usage card; a damage card of its own by its attack's owner", async () => {
    game.settings.register("dnd5e", "chatCardSummary", { default: true });
    const { targetsOwner } = await import("../scripts/picking.mjs");
    const usage = game.messages.add(new Message({ activity: { type: "attack" }, system: { rendersSummaries: true } }));
    const attack = game.messages.add(new Message({ type: "attack", system: { origin: usage } }));
    const strike = game.messages.add(new Message({ type: "attack", flags: { [MODULE]: { strike: 2 } }, system: { origin: usage } }));
    const damage = game.messages.add(new Message({ type: "damage", flags: { [MODULE]: { own: true, attack: strike.id } }, system: { origin: usage } }));
    const healing = game.messages.add(new Message({ type: "healing", flags: { [MODULE]: { own: true } }, system: { origin: usage } }));
    usage.getAssociatedRolls = kind => [attack, strike].filter(m => !kind || (m.type === kind));
    expect([usage, strike, damage, healing].map(m => targetsOwner(m).id)).toEqual([attack.id, strike.id, strike.id, usage.id]);
    usage.getAssociatedRolls = () => [];
    expect(targetsOwner(usage)).toBe(usage); // A save or utility card, or before the attack.
  });
});

describe("a card's list for this user", () => {
  it("has a row for each target it owns or observes, and a pill for the others, telling what dnd5e lets it know", async () => {
    game.settings.register("dnd5e", "chatCardSummary", { default: true });
    const [mine, watched, theirs] = [token("mine"), token("watched", { owner: false, observer: true }), token("theirs", { owner: false })];
    globalThis.fromUuidSync = uuid => [mine, watched, theirs].find(t => t.uuid === uuid) ?? null;
    const { targetList } = await import("../scripts/list.mjs");
    const host = game.messages.add(new Message({ activity: { type: "attack" }, system: { rendersSummaries: true, targets: [] } }));
    host.getAssociatedRolls = () => [];
    const row = (t, outcome) => ({ key: t.uuid, name: t.actor.name, outcome, target: true });
    const list = targetList(host, [row(mine, "hit"), row(watched, "miss"), row(theirs, "miss"), { ...row(theirs, "unknown"), key: "gone" }]);
    expect(list.rows.map(r => [r.name, r.access])).toEqual([["mine", "act"], ["watched", "see"]]);
    expect(list.pills.map(p => p.glance?.icon ?? null)).toEqual(["fa-solid fa-xmark", null]); // A miss; nothing known.
    expect(list.count).toBe(4);
  });

  it("shows another's pill its AC where dnd5e shows it, and grey after a miss or a save that negates all; waiting for a save", async () => {
    game.settings.register("dnd5e", "chatCardSummary", { default: true });
    const theirs = token("theirs", { owner: false });
    globalThis.fromUuidSync = uuid => ((uuid === theirs.uuid) ? theirs : null);
    const { targetList } = await import("../scripts/list.mjs");
    const activity = { type: "save", damage: { onSave: "none", parts: [{}] }, effects: [] };
    const host = game.messages.add(new Message({ activity, system: { rendersSummaries: true, targets: [] } }));
    host.getAssociatedRolls = () => [];
    host.getAssociatedActivity = () => activity;
    const pill = data => targetList(host, [{ key: theirs.uuid, name: "theirs", target: true, ...data }]).pills[0];
    // attackRollVisibility "all": the AC on a shield, red on a miss; "hideAC": the miss alone.
    expect(pill({ outcome: "miss", ac: 15, shield: { label: "Miss · AC 15" } }).glance).toMatchObject({ text: "15", kind: "fa-shield", tone: "bad" });
    expect(pill({ outcome: "miss", ac: null }).glance).toMatchObject({ icon: "fa-solid fa-xmark", tone: "bad" });
    expect([pill({ outcome: "miss" }), pill({ outcome: "hit" }), pill({ outcome: "unknown" })].map(p => p.rest)).toEqual(["nothing", null, null]);
    expect([pill({ outcome: "pending" }), pill({ outcome: "rolling" }), pill({ outcome: "success" }), pill({ outcome: "resisted" }), pill({ outcome: "failure" })].map(p => p.rest))
      .toEqual(["waiting", "waiting", "nothing", "nothing", null]);
    activity.damage.onSave = "half"; // Half on a success: something to give.
    expect(pill({ outcome: "success" }).rest).toBeNull();
  });

  it("finds a deleted token's actor, as dnd5e does, once: another target of that actor stands for it", async () => {
    game.settings.register("dnd5e", "chatCardSummary", { default: true });
    const mine = token("mine");
    Object.assign(mine.actor, { uuid: "Actor.mine", documentName: "Actor" });
    // Two old tokens of the same actor, both deleted, then the current one.
    const old = ["Scene.s.Token.old1", "Scene.s.Token.old2"];
    globalThis.fromUuidSync = uuid => ({ [mine.uuid]: mine, "Actor.mine": mine.actor })[uuid] ?? null;
    const { targetKey } = await import("../scripts/common.mjs");
    const { targetList } = await import("../scripts/list.mjs");
    const host = game.messages.add(new Message({ activity: { type: "attack" }, system: { rendersSummaries: true, targets: [] } }));
    host.getAssociatedRolls = () => [];
    const row = uuid => ({ key: targetKey({ token: uuid, actor: "Actor.mine" }), name: "mine", outcome: "hit", target: true });
    const keys = list => [...list.rows, ...list.pills].map(r => [r.key, r.access]);
    expect(keys(targetList(host, old.map(row)))).toEqual([[old[0], "act"]]);
    expect(keys(targetList(host, [...old, mine.uuid].map(row)))).toEqual([[mine.uuid, "act"]]);
  });
});

describe("an attack card's rows", () => {
  it("are its attack's targets, hits first as dnd5e sorts them, a critical hit as such", async () => {
    game.settings.register("dnd5e", "chatCardSummary", { default: true });
    globalThis.fromUuidSync = () => null;
    const { targetRows } = await import("../scripts/list.mjs");
    const host = game.messages.add(new Message({ activity: { type: "attack" }, system: { rendersSummaries: true, targets: [] } }));
    const targets = [];
    const attack = game.messages.add(new Message({ type: "attack", system: {
      origin: host, targets,
      _prepareTargetsContext: () => targets.map(t => ({ ...t, showResult: true, showAC: true, hasAC: true }))
    } }));
    host.getAssociatedRolls = kind => [attack].filter(m => !kind || (m.type === kind));
    targets.push({ token: "Scene.s.Token.goblin", name: "Goblin", img: "goblin.webp", ac: 15, isMiss: true });
    expect(targetRows(host)).toEqual([
      {
        key: "Scene.s.Token.goblin", name: "Goblin", img: "goblin.webp", outcome: "miss", ac: 15, target: true,
        shield: { label: "STEADY_ROLLS.Target.Miss · DND5E.ArmorClass 15" }, hidden: false
      }
    ]);
    attack.rolls = [{ isCritical: true, isFumble: false }];
    targets.push({ token: "Scene.s.Token.orc", name: "Orc", img: "orc.webp", ac: 13, isMiss: false });
    expect(targetRows(host).map(r => r.outcome)).toEqual(["miss", "crit"]); // A critical hit; its miss stays a miss.
    // While its dice roll, the outcome is not told: the AC alone, in grey.
    attack.flags = { ...attack.flags, "steady-rolls": { ...attack.flags?.["steady-rolls"], rolling: game.time.serverTime } };
    expect(targetRows(host).map(r => [r.outcome, r.shield.label])).toEqual([["unknown", "DND5E.ArmorClass 15"], ["unknown", "DND5E.ArmorClass 13"]]);
  });

  it("tell hit or miss and AC where dnd5e hides them, but for targets this user may observe: their sheet shows the AC", async () => {
    game.settings.register("dnd5e", "chatCardSummary", { default: true });
    const mine = { actor: { testUserPermission: () => true, statuses: new Set(), system: { attributes: { ac: { value: 15 } } } } };
    globalThis.fromUuidSync = uuid => (uuid.endsWith("mine") ? mine : { actor: { testUserPermission: () => false } });
    const { targetRows } = await import("../scripts/list.mjs");
    const host = game.messages.add(new Message({ activity: { type: "attack" }, system: { rendersSummaries: true, targets: [] } }));
    const targets = [
      { token: "Scene.s.Token.mine", name: "Mine", ac: 15, isMiss: false },
      { token: "Scene.s.Token.monster", name: "Monster", ac: 13, isMiss: false }
    ];
    const attack = game.messages.add(new Message({ type: "attack", rolls: [{ isCritical: false }], system: {
      origin: host, targets,
      _prepareTargetsContext: () => targets.map(t => ({ ...t, showResult: false, showAC: false, hasAC: true }))
    } }));
    host.getAssociatedRolls = kind => [attack].filter(m => !kind || (m.type === kind));
    expect(targetRows(host).map(r => [r.name, r.outcome, r.ac, r.hidden])).toEqual([
      ["Mine", "hit", 15, false], ["Monster", "unknown", null, true]
    ]);
  });
});
