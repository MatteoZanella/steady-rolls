import { describe, expect, it } from "vitest";
import { Message } from "./helpers/foundry.mjs";

const MODULE = "steady-rolls";

/** dnd5e's target-pill, as far as the mask uses it: its targets, and a pane built by callbacks. */
customElements.define("target-pill", class extends HTMLElement {
  get targets() {
    return Array.from(this.querySelectorAll("option"), o => o.value);
  }
  onBuildPane = (pill, pane) => pane.insertAdjacentHTML("afterbegin", `<header class="menu-header">
    <button class="back" hidden></button><span class="calculated damage">-28</span></header>
    <button class="multiplier-button" aria-pressed="true"></button>`);
  onBuildMenuEntry = (pill, { uuid }) => {
    const li = document.createElement("li");
    li.innerHTML = '<span class="calculated damage">-28</span>';
    li.dataset.uuid = uuid;
    return li;
  };
  onEntryClick = () => {};
  buildPane() {
    this.pane ??= this.appendChild(document.createElement("div"));
    this.pane.replaceChildren(document.createElement("menu"));
    this.onBuildPane(this, this.pane);
    this.pane.firstChild.append(...this.targets.map(uuid => this.onBuildMenuEntry(this, { uuid })));
  }
});

describe("the Apply tray of a save card's damage", () => {
  /** A tray with a pill per group of targets, ×1 pressed. */
  function tray(damage, groups) {
    const root = document.createElement("div");
    const pills = groups.map(ids => `<target-pill>${[ids].flat().map(id => `<option value="Token.${id}"></option>`).join("")}
      <span class="calculated damage"><span class="value">28</span></span></target-pill>`).join("");
    root.innerHTML = `<div data-message-id="${damage.id}"><damage-application>
      <div class="multiplier-row"><button class="multiplier-button" aria-pressed="true"></button></div>
      <recorded-targets>${pills}</recorded-targets></damage-application></div>`;
    return root;
  }

  it("shows an hourglass for a target still to save, a rolling die for one whose save rolls, and no multiplier; others keep their amounts", async () => {
    await import("../scripts/settings.mjs").then(m => m.registerSettings());
    const { maskSaveOutcomes } = await import("../scripts/saves.mjs");
    const save = (id, flags = {}) => new Message({ type: "save", flags, getAssociatedToken: () => ({ uuid: `Token.${id}` }) });
    const saves = [save("krusk"), save("zanna", { [MODULE]: { rolling: game.time.serverTime } })];
    const targets = ["krusk", "zanna", "akra"].map(id => ({ token: `Token.${id}`, actor: `Actor.${id}` }));
    const card = new Message({ activity: { type: "save" }, system: { rendersSummaries: true, targets } });
    card.getAssociatedRolls = type => ((type === "save") ? saves : []);
    const damage = game.messages.add(new Message({ type: "damage", system: { origin: card } }));
    const root = tray(damage, ["krusk", "zanna", "akra", "selected"]);
    maskSaveOutcomes({ target: root.querySelector("recorded-targets") });
    await Promise.resolve();
    const values = [...root.querySelectorAll(".value")];
    expect(values[0].textContent).toBe("28");
    expect(values[1].querySelector(".fa-dice-d20")).not.toBeNull();
    expect(values[2].querySelector(".fa-hourglass-half")).not.toBeNull();
    expect(values[3].textContent).toBe("28");
    expect(root.querySelector(".multiplier-button").ariaPressed).toBe("false");
  });

  it("masks the pane a pill opens the same way: its total, each target's, no multiplier pressed", async () => {
    const { maskSaveOutcomes } = await import("../scripts/saves.mjs");
    const save = id => new Message({ type: "save", getAssociatedToken: () => ({ uuid: `Token.${id}` }) });
    const saves = [save("krusk")];
    const targets = ["krusk", "akra"].map(id => ({ token: `Token.${id}`, actor: `Actor.${id}` }));
    const card = new Message({ activity: { type: "save" }, system: { rendersSummaries: true, targets } });
    card.getAssociatedRolls = type => ((type === "save") ? saves : []);
    const damage = game.messages.add(new Message({ type: "damage", system: { origin: card } }));
    const root = tray(damage, [["krusk", "akra"]]);
    maskSaveOutcomes({ target: root.querySelector("recorded-targets") });
    const pane = root.querySelector("target-pill").pane;
    expect(pane.querySelector(".menu-header .fa-hourglass-half")).not.toBeNull();
    expect(pane.querySelector(".multiplier-button").ariaPressed).toBe("false");
    const [krusk, akra] = pane.querySelectorAll("li");
    expect(krusk.textContent).toBe("-28");
    expect(akra.querySelector(".fa-hourglass-half")).not.toBeNull();
  });
});
