// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Message } from "./helpers/foundry.mjs";

class Actor {
  constructor(uuid, owner = true) { Object.assign(this, { uuid, name: uuid, isOwner: owner }); }
  getActiveTokens() { return []; }
}

/** A token on the canvas, owned or not. */
function token(id, owner = true) {
  const actor = new Actor(`Actor.${id}`, owner);
  return { actor, name: id, document: { uuid: `Scene.s.Token.${id}`, isOwner: owner } };
}

/** dnd5e's usage card model, enough to subclass: the Save button handler reads evaluatedTargets. */
class Usage {
  constructor(parent) { this.parent = parent; }
  get outcomes() { return this.cached ??= new Map(); } // By token, cached until the card is reset.
  get evaluatedTargets() { return "dnd5e"; }
  _onClickAction() { this.rolled = this.evaluatedTargets; }
  _getButtonGroupContextOptions() { return [{ onClick: () => (this.rolled = this.evaluatedTargets) }]; }
}

/** A save card with these targets (token uuids), whose saves were rolled by these token uuids. */
function saveCard(rolledBy = [], targets = []) {
  const card = new Message({ activity: { type: "save" }, system: { rendersSummaries: true, targets: targets.map(token => ({ token })) } });
  card.getAssociatedRolls = () => rolledBy.map(uuid => ({ getAssociatedToken: () => ({ uuid }) }));
  return card;
}

let model;
async function load(card) {
  const { withSaveList } = await import("../scripts/saves.mjs");
  model = new (withSaveList(Usage))(card);
  return model;
}
const click = (dataset = {}) => model._onClickAction({}, { dataset: { action: "rollSave", ...dataset } });

beforeEach(() => {
  game.settings.register("dnd5e", "chatCardSummary", { default: true });
  game.user.targets = new Set();
  Object.assign(globalThis, {
    Actor,
    canvas: { tokens: { controlled: [] } },
    fromUuidSync: uuid => ({ object: { uuid } })
  });
});

/** Tokens on the scene, found by their uuid. */
function onScene(...tokens) {
  const byUuid = new Map(tokens.map(t => [t.document.uuid, { object: t }]));
  globalThis.fromUuidSync = uuid => byUuid.get(uuid) ?? null;
}

describe("the Save button", () => {
  it("rolls for every target still to save that the user rolls for, whatever is selected or targeted", async () => {
    const [mine, theirs, done, fresh] = [token("mine"), token("theirs", false), token("done"), token("fresh")];
    onScene(mine, theirs, done, fresh);
    await load(saveCard([done.document.uuid], [mine.document.uuid, theirs.document.uuid, done.document.uuid]));
    canvas.tokens.controlled = [fresh, theirs];
    game.user.targets = new Set([fresh]);
    click();
    expect(model.rolled).toEqual([mine]);
  });

  it("rolls nothing once all the user's targets have saved, and warns", async () => {
    const done = token("done");
    onScene(done);
    await load(saveCard([done.document.uuid], [done.document.uuid]));
    canvas.tokens.controlled = [done];
    click();
    expect(model.rolled).toBeUndefined();
    expect(ui.notifications.warn).toHaveBeenCalledWith("DND5E.ActionWarningNoToken", { localize: true });
  });
});

describe("a save card's two buttons", () => {
  it("are Roll for the card's waiting targets the user rolls for, and Add for the selection not yet listed", async () => {
    game.user.isGM = true;
    const { pick } = await import("../scripts/picking.mjs");
    const piece = (id, hasPlayerOwner) => ({ name: id, actor: { uuid: `Actor.${id}`, isOwner: true, hasPlayerOwner }, document: { uuid: `Scene.s.Token.${id}` } });
    const [akra, spawn, ghost] = [piece("akra", true), piece("spawn", false), piece("ghost", false)];
    onScene(akra, spawn, ghost);
    const card = saveCard([], [ghost.document.uuid, akra.document.uuid]);
    await load(card);
    canvas.tokens.controlled = [akra, spawn, ghost];
    const { rolls, tokens } = pick(card);
    // Akra is a player's: its player rolls it. Spawn isn't listed: Add first, then Roll.
    expect([rolls, tokens]).toEqual([[ghost], [spawn]]);
    canvas.tokens.controlled = [];
    expect(pick(card).rolls).toEqual([ghost]);
  });

  it("add a whole selection none of which is listed, and roll for none of it", async () => {
    game.user.isGM = true;
    const { pick } = await import("../scripts/picking.mjs");
    const piece = (id, hasPlayerOwner) => ({ name: id, actor: { uuid: `Actor.${id}`, isOwner: true, hasPlayerOwner }, document: { uuid: `Scene.s.Token.${id}` } });
    const [merric, ghost, krusk] = [piece("merric", false), piece("ghost", false), piece("krusk", true)];
    const card = saveCard([], []);
    await load(card);
    canvas.tokens.controlled = [merric, ghost, krusk];
    const { rolls, tokens } = pick(card);
    expect(rolls).toEqual([]);
    expect(tokens.map(t => t.name)).toEqual(["merric", "ghost", "krusk"]);
  });

  it("roll for whom the user rolls: its own; for the GM, a creature no player owns", async () => {
    const { rollsFor } = await import("../scripts/access.mjs");
    const npc = { actor: { isOwner: true, hasPlayerOwner: false } };
    const pc = { actor: { isOwner: true, hasPlayerOwner: true } };
    const other = { actor: { isOwner: false, hasPlayerOwner: true } };
    game.user.isGM = true;
    expect([npc, pc].map(rollsFor)).toEqual([true, false]); // A player's character: its player rolls it.
    game.user.isGM = false;
    expect([pc, other].map(rollsFor)).toEqual([true, false]);
  });
});

describe("a row's roll button", () => {
  it("rolls for that row's token only, whatever is selected", async () => {
    await load(saveCard());
    canvas.tokens.controlled = [token("mine")];
    click({ steadyRollsSave: "Scene.s.Token.goblin" });
    expect(model.rolled).toEqual([{ uuid: "Scene.s.Token.goblin" }]);
  });

  it("does the same from a grouped button's menu", async () => {
    await load(saveCard());
    ui.context = { target: { dataset: { steadyRollsSave: "Scene.s.Token.goblin" } } };
    model._getButtonGroupContextOptions()[0].onClick();
    expect(model.rolled).toEqual([{ uuid: "Scene.s.Token.goblin" }]);
  });
});

it("keys a save's outcome by its actor when it was rolled without a token, as its row is keyed", async () => {
  const card = saveCard();
  const roll = isSuccess => Object.assign(new CONFIG.Dice.D20Roll("1d20"), { isSuccess, isFailure: !isSuccess });
  const save = (uuid, isSuccess, token = null) => ({
    timestamp: 1, rolls: [roll(isSuccess)], system: {}, getAssociatedToken: () => token, getAssociatedActor: () => ({ uuid })
  });
  card.getAssociatedRolls = () => [save("Actor.off", true), save("Actor.away", false), save("Actor.a", true, { uuid: "Scene.s.Token.a" })];
  const outcomes = (await load(card)).outcomes;
  expect(Object.fromEntries(outcomes)).toEqual({ "Actor.off": "success", "Actor.away": "failure" }); // dnd5e keys tokens itself.
  expect(model.outcomes).toBe(outcomes);
});

it("leaves other activities' cards to dnd5e", async () => {
  const card = new Message({ activity: { type: "check" } });
  await load(card);
  canvas.tokens.controlled = [token("mine")];
  click();
  expect(model.rolled).toBe("dnd5e");
});

describe("joining a save", () => {
  const doc = id => ({ uuid: `Scene.s.Token.${id}`, id, parent: "scene" });
  const save = tokenDoc => new Message({ type: "save", getAssociatedToken: () => tokenDoc });

  function setup({ targets, saves }) {
    dnd5e.dataModels.chatMessage = { fields: { TargetsField: {
      getDescriptors: tokens => tokens.map(t => ({ token: t.uuid }))
    } } };
    globalThis.canvas = { scene: "scene", tokens: { setTargets: vi.fn() } };
    game.users.activeGM = { isSelf: true };
    globalThis.fromUuidSync = uuid => doc(uuid.split(".").pop());
    game.settings.settings.set("dnd5e.chatCardSummary", { default: true });
    const card = game.messages.add(new Message({ activity: { type: "save" }, system: { rendersSummaries: true, targets } }));
    card.getAssociatedRolls = type => ((type === "save") ? saves : []);
    for ( const message of saves ) message.system.origin = card;
    return card;
  }

  it("adds a token that saved without being targeted to the card's targets, and nothing else changes them", async () => {
    const { onSaveCardRoll } = await import("../scripts/saves.mjs");
    const joiner = save(doc("joiner"));
    const card = setup({ targets: [{ token: "Scene.s.Token.target" }], saves: [joiner] });
    await onSaveCardRoll(joiner);
    expect(card.system.targets).toEqual([{ token: "Scene.s.Token.target" }, { token: "Scene.s.Token.joiner" }]);
    expect(canvas.tokens.setTargets).not.toHaveBeenCalled(); // The caster's targets stay theirs.
  });

  it("doesn't list or bring back a target removed by hand when another saves, but does once it saves again", async () => {
    const { onSaveCardRoll, saveRows } = await import("../scripts/saves.mjs");
    const named = id => new Message({ type: "save", alias: id, getAssociatedToken: () => doc(id) });
    const [gone, other] = [named("gone"), named("other")];
    const card = setup({ targets: [], saves: [gone, other] });
    card.flags["steady-rolls"] = { removed: ["Scene.s.Token.gone"] }; // Removed from its row after it saved.
    await onSaveCardRoll(other, { made: true });
    expect(card.system.targets.map(t => t.token)).toEqual(["Scene.s.Token.other"]);
    dnd5e.dataModels.chatMessage.fields.TargetsField.resolve = () => ({});
    expect(saveRows(card, []).map(r => r.key)).toEqual(["Scene.s.Token.other"]);
    await onSaveCardRoll(gone, { made: true }); // It saves again: it takes part.
    expect(card.system.targets.map(t => t.token)).toEqual(["Scene.s.Token.other", "Scene.s.Token.gone"]);
    expect(card.getFlag("steady-rolls", "removed")).toEqual([]);
  });

  it("keeps both of two saves made together, though the card's update takes time", async () => {
    const { onSaveCardRoll } = await import("../scripts/saves.mjs");
    const saves = [save(doc("one")), save(doc("two"))];
    const card = setup({ targets: [], saves });
    const update = card.update.bind(card);
    const delays = [20, 0]; // The first update lands last, if both are under way.
    card.update = (...args) => new Promise(resolve => setTimeout(resolve, delays.shift())).then(() => update(...args));
    let joined = 1; // The second save is made while the first joins.
    card.getAssociatedRolls = type => ((type === "save") ? saves.slice(0, joined) : []);
    const first = onSaveCardRoll(saves[0]);
    joined = 2;
    await Promise.all([first, onSaveCardRoll(saves[1])]);
    expect(card.system.targets.map(t => t.token)).toEqual(["Scene.s.Token.one", "Scene.s.Token.two"]);
  });
});

describe("the save list", () => {
  it("lists targets and anyone else who saved by name, rolled or not", async () => {
    const { saveRows } = await import("../scripts/saves.mjs");
    dnd5e.dataModels.chatMessage = { fields: { TargetsField: { resolve: () => ({}) } } };
    const save = (name, hidden = false) => game.messages.add(new Message({
      type: "save", alias: name, getAssociatedToken: () => ({ uuid: name, name, hidden })
    }));
    const bruna = save("Bruna");
    const zed = save("Zed");
    const card = new Message({ system: { targets: [{ token: "Carl", name: "Carl" }, { token: "Bruna", name: "Bruna" }] } });
    card.getAssociatedRolls = () => [zed, bruna];
    const rows = saveRows(card, [{ id: zed.id }, { id: bruna.id }]);
    expect(rows.map(r => r.name)).toEqual(["Bruna", "Carl", "Zed"]);
    expect(rows.map(r => r.id ?? r.key)).toEqual([bruna.id, "Carl", zed.id]);
  });

  it("shows a save this user can't see as private", async () => {
    const { saveRows } = await import("../scripts/saves.mjs");
    dnd5e.dataModels.chatMessage = { fields: { TargetsField: { resolve: () => ({}) } } };
    const lurker = game.messages.add(new Message({
      type: "save", alias: "Lurker", getAssociatedToken: () => ({ uuid: "lurker", name: "Lurker", hidden: true })
    }));
    const card = new Message({ system: { targets: [] } });
    card.getAssociatedRolls = () => [lurker];
    expect(saveRows(card, [])).toEqual([expect.objectContaining({ key: "lurker", name: "Lurker", private: true, target: false })]);
  });

  it("tells a pill a save's outcome only where dnd5e shows it to this user (the card's DC), else its total", async () => {
    const { saveRows } = await import("../scripts/saves.mjs");
    dnd5e.dataModels.chatMessage = { fields: { TargetsField: { resolve: () => ({}) } } };
    const card = new Message({ system: { targets: [] } });
    // dnd5e's displayResult: the challenge of the card it was made on; its own (this user's save) doesn't count.
    const save = name => game.messages.add(new Message({
      type: "save", alias: name, shouldDisplayChallenge: true, rolls: [{ total: 14, isSuccess: true, isFailure: false }],
      system: { get displayResult() { return !!card.shouldDisplayChallenge; } },
      getAssociatedToken: () => ({ uuid: name, name })
    }));
    card.getAssociatedRolls = () => [save("Mine"), save("Theirs")];
    // A GM's spell, challengeVisibility "player": its DC hidden, so no outcome, even of this user's own save.
    expect(saveRows(card, []).map(r => [r.name, r.outcome, r.total])).toEqual([["Mine", null, 14], ["Theirs", null, 14]]);
    card.shouldDisplayChallenge = true; // This user sees the DC they were against (its own spell): it knows both outcomes.
    expect(saveRows(card, []).map(r => r.outcome)).toEqual(["success", "success"]);
  });
});

describe("a concentration save in its prompt", () => {
  it("shows its success or failure as on its own card: by its own challenge, not the prompt's author's", async () => {
    const { withConcentrationResult } = await import("../scripts/concentration.mjs");
    class Save { get displayResult() { return "origin's"; } }
    const Model = withConcentrationResult(Save);
    const of = (origin, own) => Object.assign(new Model(), { origin, parent: { shouldDisplayChallenge: own } });
    const prompt = { type: "prompt", system: { buttons: [{ type: "concentration" }] } };
    expect([of(prompt, true), of(prompt, false)].map(s => s.displayResult)).toEqual([true, false]);
    // A save on an item card, or a prompt for something else: dnd5e's, from its origin.
    expect(of({ type: "usage", system: {} }, true).displayResult).toBe("origin's");
    expect(of({ type: "prompt", system: { buttons: [{ type: "save" }] } }, true).displayResult).toBe("origin's");
  });
});
