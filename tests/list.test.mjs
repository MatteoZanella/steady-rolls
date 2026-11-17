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
    const resists = actor.resistant && !options.ignore?.resistance?.has("fire");
    const total = Math.floor(this.damages.reduce((sum, d) => sum + d.value, 0) * options.multiplier * (resists ? 0.5 : 1));
    // As dnd5e 6.1: potential, what the target has; active, what changes this amount.
    const potential = { resistance: new Set(actor.resistant ? ["fire"] : []), immunity: new Set(actor.immune ?? []), threshold: false };
    const active = { ...potential, resistance: new Set(resists ? ["fire"] : []) };
    return { total, temp: 0, tempMax: 0, active, potential };
  }
  getChangeSourceOptions(type, change, options) {
    const ignored = !!options.ignore?.[change]?.has(type);
    const title = `${type} ${change}`;
    return { label: `${ignored ? "Ignoring " : ""}${title}`, title, mode: ignored ? "ignore" : "active", pressed: String(ignored) };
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

/** A token's actor, owned or not, which records the damage applied to it, with its effects and defences. */
function token(id, { owner = true, resistant = false, immune } = {}) {
  const actor = {
    name: id, isOwner: owner, resistant, immune, token: null, effects: [], applyDamage: vi.fn(async () => {}),
    system: { attributes: { hp: { value: 30, temp: 0, damage: 10 } } }
  };
  return { uuid: `Scene.s.Token.${id}`, documentName: "Token", actor };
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
  tokens, type = "attack", saves = [], outcomes = {}, misses = [], effects = [], entries = [], visible = true, playerEffects = false
}) {
  game.settings.register("dnd5e", "chatCardSummary", { default: true });
  (await import("../scripts/settings.mjs")).registerSettings();
  const byUuid = new Map(tokens.map(t => [t.uuid, t]));
  globalThis.fromUuidSync = uuid => byUuid.get(uuid) ?? null;
  Object.assign(dnd5e, {
    settings: { allowPlayerDamageTray: false, allowPlayerEffectsTray: playerEffects },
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
  host.getAssociatedRolls = kind => ((kind === "save") ? saves : (kind ? [] : [damage, ...saves]));
  const html = document.createElement("div");
  html.innerHTML = `<section class="steady-rolls-roll" data-steady-rolls-d20="${type}"></section>
    <div class="steady-rolls-targets">${tokens.map(t => `
    <div class="steady-rolls-target" data-key="${t.uuid}" data-name="${t.actor.name}" data-target
      ${(type === "attack") ? `data-outcome="${misses.includes(t) ? "miss" : "hit"}"` : ""}>
      <span class="steady-rolls-who"></span>
      <span class="steady-rolls-name"><span></span><span class="steady-rolls-defences"></span></span>
      <span class="steady-rolls-takes"></span><span class="steady-rolls-marks"></span>
      </div>`).join("")}</div>
    <div class="steady-rolls-apply" hidden></div>`;
  const { showAmounts } = await import("../scripts/list.mjs");
  showAmounts(host, html);
  await new Promise(resolve => setTimeout(resolve)); // The effects load.
  const row = (t, selector) => html.querySelector(`[data-key="${t.uuid}"] ${selector}`);
  const cell = t => row(t, ".steady-rolls-takes");
  return { host, damage, html, cell, row, apply: () => html.querySelector(".steady-rolls-apply > button") };
}

describe("a card's target list", () => {
  it("shows what each target takes: nothing on a miss, less with a resistance; Apply goes to those that take something", async () => {
    game.user.isGM = true;
    const [hit, tough, missed] = [token("hit"), token("tough", { resistant: true }), token("missed")];
    const { damage, cell, apply } = await card({ tokens: [hit, tough, missed], misses: [missed] });
    expect([hit, tough, missed].map(t => cell(t).textContent)).toEqual(["28", "14", "28"]);
    expect(cell(missed).querySelector(".steady-rolls-amount.off")).not.toBeNull(); // What it would take, struck through.
    expect(cell(tough).querySelector("button").dataset.tooltip).toContain("STEADY_ROLLS.Amount.LeaveOut");
    expect(apply().textContent).toContain("STEADY_ROLLS.Apply.Many");
    expect(apply().textContent).toContain("STEADY_ROLLS.Apply.Damage");
    apply().click();
    await new Promise(resolve => setTimeout(resolve));
    expect(hit.actor.applyDamage).toHaveBeenCalledWith(expect.any(Array), expect.objectContaining({ isDelta: true, origin: damage, multiplier: 1 }));
    expect(tough.actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(missed.actor.applyDamage).not.toHaveBeenCalled();
  });

  it("on a save card, leaves out a target still to save, and says so; who saved takes half", async () => {
    game.user.isGM = true;
    const [saved, failed, waiting] = [token("saved"), token("failed"), token("waiting")];
    const save = t => new Message({ type: "save", getAssociatedToken: () => t });
    const { cell, apply, html } = await card({
      tokens: [saved, failed, waiting], type: "save", saves: [save(saved), save(failed)],
      outcomes: { [saved.uuid]: "success", [failed.uuid]: "failure" }
    });
    expect([saved, failed].map(t => cell(t).textContent)).toEqual(["14", "28"]);
    expect(cell(waiting).textContent).toBe(""); // Its row's own slot shows the hourglass.
    expect(html.querySelector(".steady-rolls-hint").textContent).toContain('"count":1');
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

  it("opens a target's drawer from its row: a multiplier set by hand, a resistance ignored (its chip goes), Auto again", async () => {
    game.user.isGM = true;
    const tough = token("tough", { resistant: true });
    const { cell, row, html } = await card({ tokens: [tough] });
    const press = selector => html.querySelector(selector).click();
    expect(html.querySelector(".steady-rolls-drawer").hasAttribute("data-steady-rolls-closed")).toBe(true);
    press(".steady-rolls-target");
    expect(html.querySelector(".steady-rolls-drawer").hasAttribute("data-steady-rolls-closed")).toBe(false);
    expect(html.querySelector(".steady-rolls-hp").textContent).toBe("DND5E.HP 30 → 16"); // For the GM.
    press('.steady-rolls-drawer .multiplier-button[value="2"]');
    expect(cell(tough).textContent).toBe("×228");
    press(".steady-rolls-source");
    expect(cell(tough).textContent).toBe("×256");
    expect(row(tough, ".steady-rolls-defence")).toBeNull();
    press('.steady-rolls-drawer .multiplier-button[value=""]');
    expect(cell(tough).textContent).toBe("28");
    press(".steady-rolls-name");
    expect(html.querySelector(".steady-rolls-drawer").hasAttribute("data-steady-rolls-closed")).toBe(true);
  });

  it("leaves an amount out with a click on it, keeping its value, and puts it back", async () => {
    game.user.isGM = true;
    const hit = token("hit");
    const { cell, html, apply } = await card({ tokens: [hit] });
    const amount = () => cell(hit).querySelector(".steady-rolls-amount");
    amount().click();
    expect([amount().textContent, amount().matches(".off")]).toEqual(["28", true]);
    expect(html.querySelector(".steady-rolls-drawer").hasAttribute("data-steady-rolls-closed")).toBe(true); // Not the drawer.
    expect(apply()?.querySelector("button")?.disabled ?? true).toBe(true); // Nothing to give.
    amount().click();
    expect(amount().matches(".off")).toBe(false);
  });

  it("shows an amount applied as applied, with its undo, and no longer applies it", async () => {
    game.user.isGM = true;
    const hit = token("hit");
    game.settings.register("dnd5e", "chatCardSummary", { default: true });
    const { damage, host, html, cell, row, apply } = await card({ tokens: [hit] });
    damage.flags[MODULE] = { applied: [{ target: hit.uuid, amount: 14, hp: { value: -14 } }] };
    (await import("../scripts/list.mjs")).showAmounts(host, html);
    expect(cell(hit).querySelector(".steady-rolls-amount.applied").textContent).toBe("14");
    expect(cell(hit).querySelector(".steady-rolls-changed")).not.toBeNull(); // It would now take 28.
    expect(row(hit, ".steady-rolls-who .steady-rolls-undo")).not.toBeNull(); // In place of remove.
    expect(row(hit, ".steady-rolls-remove")).toBeNull();
    expect(apply()).toBeNull();
    expect(html.querySelector(".steady-rolls-applied").textContent).toContain("STEADY_ROLLS.Apply.Done");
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
    const mark = row(hit, ".steady-rolls-effect.applied");
    expect(mark.ariaLabel).toContain("STEADY_ROLLS.Effect.Remove");
    mark.click();
    await vi.waitFor(() => expect(effect.delete).toHaveBeenCalled());
  });

  it("doesn't count as given by this card the same effect given by another (an earlier cast): it can give it again", async () => {
    game.user.isGM = true;
    const hit = token("hit");
    hit.actor.effects.push(appliedSlowed("ChatMessage.earlier"));
    const { row } = await card({ tokens: [hit], effects: [SLOWED] });
    expect(row(hit, ".steady-rolls-effect.applied")).toBeNull();
    expect(row(hit, ".steady-rolls-effect").ariaPressed).toBe("true");
  });

  it("undoes from the avatar everything the card gave a target, its effects included", async () => {
    game.user.isGM = true;
    const hit = token("hit");
    const effect = { ...appliedSlowed(), id: "slowed", name: "Slowed" };
    hit.actor.effects.push(effect);
    hit.actor.deleteEmbeddedDocuments = vi.fn(async () => {});
    const { row } = await card({ tokens: [hit], effects: [SLOWED] });
    const undo = row(hit, ".steady-rolls-who .steady-rolls-undo");
    expect(undo.ariaLabel).toContain(SLOWED.name);
    undo.click();
    await vi.waitFor(() => expect(hit.actor.deleteEmbeddedDocuments).toHaveBeenCalledWith("ActiveEffect", ["slowed"]));
  });

  it("keeps what was set by hand with what it applied: a missed target given its damage still reads as given after a reload", async () => {
    game.user.isGM = true;
    const missed = token("missed");
    const { damage, host, html, cell, apply } = await card({ tokens: [missed], misses: [missed] });
    cell(missed).querySelector(".steady-rolls-amount").click(); // Put back.
    apply().click();
    await vi.waitFor(() => expect(missed.actor.applyDamage).toHaveBeenCalled());
    const choices = missed.actor.applyDamage.mock.calls[0][1][MODULE];
    expect(choices).toMatchObject({ given: true });
    vi.resetModules(); // A reload: only the record is left.
    damage.flags[MODULE] = { applied: [{ target: missed.uuid, amount: 28, hp: { value: -28 }, choices }] };
    (await import("../scripts/list.mjs")).showAmounts(host, html);
    expect(cell(missed).querySelector(".steady-rolls-amount.applied").textContent).toBe("28");
    expect(cell(missed).querySelector(".steady-rolls-changed")).toBeNull(); // Not "would now take 0".
  });

  it("lets a player give the card's effects though they can't see its damage, which isn't still to roll", async () => {
    const mine = token("mine");
    const { apply } = await card({ tokens: [mine], effects: [SLOWED], visible: false, playerEffects: true });
    expect(apply().disabled).toBe(false);
    expect(apply().textContent).toContain("Slowed");
  });

  it("shows a player only what their own tokens take, in words, without Apply or options", async () => {
    const [mine, theirs] = [token("mine"), token("theirs", { owner: false })];
    const { cell, apply, html } = await card({ tokens: [mine, theirs] });
    expect(cell(mine).textContent).toBe('STEADY_ROLLS.Amount.Incoming {"amount":"28"}');
    expect(cell(theirs).textContent).toBe("");
    expect(html.querySelector(".steady-rolls-takes button, .steady-rolls-drawer:not([data-steady-rolls-closed])")).toBeNull();
    expect(apply()).toBeNull();
  });
});

describe("a card's targets", () => {
  /** An attack card, its targets on its attack, with a caption's add buttons and a row per target. */
  async function attackCard(author = "player") {
    game.settings.register("dnd5e", "chatCardSummary", { default: true });
    const [goblin, orc] = [token("goblin"), token("orc")];
    globalThis.fromUuidSync = uuid => [goblin, orc].find(t => t.uuid === uuid) ?? null;
    dnd5e.settings = { allowPlayerDamageTray: false, allowPlayerEffectsTray: false };
    dnd5e.dataModels.chatMessage = { fields: { TargetsField: { getDescriptors: descriptors } } };
    const host = game.messages.add(new Message({ author, activity: { type: "attack" }, system: { rendersSummaries: true, targets: [] } }));
    const attack = game.messages.add(new Message({ type: "attack", author, system: { origin: host, targets: descriptors([goblin]) } }));
    host.getAssociatedRolls = kind => [attack].filter(m => !kind || (m.type === kind));
    const html = document.createElement("div");
    html.innerHTML = `<div class="steady-rolls-targets"><div class="steady-rolls-caption">
      <button data-steady-rolls-targets="targeted"></button><button data-steady-rolls-targets="selected"></button></div>
      <div class="steady-rolls-target" data-key="${goblin.uuid}" data-name="goblin" data-target data-outcome="hit">
      <span class="steady-rolls-who"></span><span class="steady-rolls-defences"></span><span class="steady-rolls-takes"></span><span class="steady-rolls-marks"></span>
      </div></div><div class="steady-rolls-apply" hidden></div>`;
    (await import("../scripts/list.mjs")).showAmounts(host, html);
    const click = selector => html.querySelector(selector).click();
    return { goblin, orc, host, attack, html, click };
  }

  it("are added from the user's targeted or selected tokens to the message that owns them, the attack, once each", async () => {
    const { goblin, orc, host, attack, click } = await attackCard();
    game.user.targets = new Set([goblin, orc]);
    click('[data-steady-rolls-targets="targeted"]');
    await vi.waitFor(() => expect(attack.system.targets.map(t => t.token)).toEqual([goblin.uuid, orc.uuid]));
    expect(host.system.targets).toEqual([]);
    globalThis.canvas = { tokens: { controlled: [orc] } };
    const update = vi.spyOn(attack, "update");
    click('[data-steady-rolls-targets="selected"]');
    expect(update).not.toHaveBeenCalled(); // The orc is already a target.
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
    const { targetsOwner } = await import("../scripts/list.mjs");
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
        shield: { label: "STEADY_ROLLS.Target.Miss · DND5E.ArmorClass 15" }
      }
    ]);
    attack.rolls = [{ isCritical: true, isFumble: false }];
    targets.push({ token: "Scene.s.Token.orc", name: "Orc", img: "orc.webp", ac: 13, isMiss: false });
    expect(targetRows(host).map(r => r.outcome)).toEqual(["miss", "crit"]); // A critical hit; its miss stays a miss.
    // While its dice roll, the outcome is not told: the AC alone, in grey.
    attack.flags = { ...attack.flags, "steady-rolls": { ...attack.flags?.["steady-rolls"], rolling: game.time.serverTime } };
    expect(targetRows(host).map(r => [r.outcome, r.shield.label])).toEqual([["unknown", "DND5E.ArmorClass 15"], ["unknown", "DND5E.ArmorClass 13"]]);
  });
});
