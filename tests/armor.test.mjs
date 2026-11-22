import { describe, expect, it, vi } from "vitest";
import { Message } from "./helpers/foundry.mjs";

/** Actors by uuid, as fromUuidSync finds them; a token's resolves to its actor. */
function world(actors) {
  globalThis.fromUuidSync = uuid => (uuid?.includes(".Token.") ? { actor: actors[uuid] } : actors[uuid]) ?? null;
}
const actor = (ac, statuses = []) => ({ statuses: new Set(statuses), system: { attributes: { ac: { value: ac } } }, testUserPermission: () => false });

describe("a target's armor class", () => {
  it("is compared with the one its attack recorded; total cover is no AC", async () => {
    const { changedAC, currentAC } = await import("../scripts/armor.mjs");
    world({ "Scene.s.Token.a": actor(20), "Actor.b": actor(15, ["coverTotal"]) });
    expect(changedAC({ token: "Scene.s.Token.a", ac: 15 })).toEqual({ now: 20 });
    expect(changedAC({ token: "Scene.s.Token.a", ac: 20 })).toBeNull();
    expect(currentAC({ actor: "Actor.b" })).toBeNull();
    expect(changedAC({ actor: "Actor.gone", ac: 12 })).toBeNull(); // Not found: nothing to say.
  });

  it("is updated on the attack for one target only", async () => {
    const { updateAC } = await import("../scripts/armor.mjs");
    world({ "Scene.s.Token.a": actor(20), "Scene.s.Token.b": actor(18) });
    const owner = { system: { targets: [{ token: "Scene.s.Token.a", ac: 15 }, { token: "Scene.s.Token.b", ac: 13 }] }, update: vi.fn() };
    await updateAC(owner, "Scene.s.Token.a");
    expect(owner.update).toHaveBeenCalledWith({ "system.targets": [{ token: "Scene.s.Token.a", ac: 20 }, { token: "Scene.s.Token.b", ac: 13 }] });
  });

  it("shows on an attack card's row when it changed, for who may change the attack", async () => {
    game.settings.register("dnd5e", "chatCardSummary", { default: true });
    world({ "Scene.s.Token.a": actor(20) });
    const { targetRows } = await import("../scripts/list.mjs");
    const host = game.messages.add(new Message({ activity: { type: "attack" }, system: { rendersSummaries: true, targets: [] } }));
    const targets = [{ token: "Scene.s.Token.a", name: "A", img: "a.webp", ac: 15, isMiss: false }];
    const attack = game.messages.add(new Message({ type: "attack", system: {
      origin: host, targets, _prepareTargetsContext: () => targets.map(t => ({ ...t, showResult: true, showAC: true, hasAC: true }))
    } }));
    host.getAssociatedRolls = kind => [attack].filter(m => !kind || (m.type === kind));
    attack.canUserModify = () => true;
    expect(targetRows(host)[0].acNow).toEqual({ label: 'STEADY_ROLLS.Target.ACChanged {"now":20}' });
    attack.canUserModify = () => false;
    expect(targetRows(host)[0].acNow).toBeUndefined();
  });
});
