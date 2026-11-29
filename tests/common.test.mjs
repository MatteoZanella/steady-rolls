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
