import { describe, expect, it } from "vitest";
import { initialsOf, TILE_COLOURS, tileColourOf } from "./tab-strip-bridge.ts";

describe("initialsOf", () => {
  it("takes the first letters of a name's first two words, those with capitals where two have them", () => {
    expect(initialsOf("Friends of Pete")).toBe("FP");
    expect(initialsOf("garden club")).toBe("GC");
    expect(initialsOf("the Garden club")).toBe("TG");
    expect(initialsOf("ONE Build Room")).toBe("OB");
  });

  it("takes a single word's first two letters, whole, in capitals", () => {
    expect(initialsOf("Fernwood")).toBe("FE");
    expect(initialsOf("LIØNSBERG")).toBe("LI");
    expect(initialsOf("éa")).toBe("ÉA");
    expect(initialsOf("X")).toBe("X");
  });

  it("passes over what isn't a letter or a digit, and answers nothing for a name without either", () => {
    expect(initialsOf("  #general — 2026 ")).toBe("G2");
    expect(initialsOf("(Fernwood)")).toBe("FE");
    expect(initialsOf("···")).toBe("");
    expect(initialsOf("")).toBe("");
  });
});

describe("tileColourOf", () => {
  it("gives a site the same colour each time, one of the tiles' colours", () => {
    const ids = ["a", "b", "0b0f3c5e-9a53-4d3e-8a55-5a1d3a0f6a11", "9e107d9d-372b-4b6c-a8f1-1f0d2c1e4b22"];
    for (const id of ids) {
      expect(tileColourOf(id)).toBe(tileColourOf(id));
      expect(tileColourOf(id)).toBeGreaterThanOrEqual(0);
      expect(tileColourOf(id)).toBeLessThan(TILE_COLOURS);
    }
    expect(new Set(ids.map(tileColourOf)).size).toBeGreaterThan(1);
  });
});
