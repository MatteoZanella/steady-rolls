import { describe, expect, it } from "vitest";
import "./helpers/foundry.mjs";

describe("glyph", () => {
  it("draws an icon by role or by classes, solid only when no style is named", async () => {
    const { glyph } = await import("../scripts/common.mjs");
    expect(glyph("die").className).toBe("fa-light fa-dice-d20");
    expect(glyph("fa-regular fa-circle").className).toBe("fa-regular fa-circle");
    expect(glyph("fa-trash").className).toBe("fa-solid fa-trash");
    expect(glyph("fa-trash", { className: "x" }).className).toBe("fa-solid fa-trash x");
    expect(glyph("fa-trash").inert).toBe(true);
    expect(glyph("fa-trash", { label: "Delete" }).ariaLabel).toBe("Delete");
  });
});

describe("whileBusy", () => {
  it("runs a button's task once at a time: aria-disabled, not disabled (it keeps focus), and freed after, even on failure", async () => {
    const { isBusy, whileBusy } = await import("../scripts/common.mjs");
    const button = document.createElement("button");
    let finish;
    let runs = 0;
    const task = () => { runs++; return new Promise(resolve => { finish = resolve; }); };
    const first = whileBusy(button, task);
    await whileBusy(button, task); // Ignored while busy.
    expect(runs).toBe(1);
    expect(button.disabled).toBe(false);
    expect(button.getAttribute("aria-disabled")).toBe("true");
    expect(isBusy(button)).toBe(true);
    finish();
    await first;
    expect(button.hasAttribute("aria-disabled")).toBe(false);
    expect(isBusy(button)).toBe(false);
    await whileBusy(button, async () => { throw new Error("refused"); }).catch(() => {});
    expect(isBusy(button)).toBe(false);
  });

  it("gives back a button's own aria-disabled after", async () => {
    const { whileBusy } = await import("../scripts/common.mjs");
    const button = document.createElement("button");
    button.setAttribute("aria-disabled", "true");
    await whileBusy(button, async () => {});
    expect(button.getAttribute("aria-disabled")).toBe("true");
  });
});
