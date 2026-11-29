import { describe, expect, it } from "vitest";
import { resolveSmokeArgs } from "../../scripts/smoke.js";

describe("resolveSmokeArgs", () => {
  it("defaults to main-campus CSCI in the current term", () => {
    expect(resolveSmokeArgs([], new Date("2026-11-29T16:00:00Z"))).toEqual({
      campId: "1",
      termId: "202603",
      subjId: "CSCI",
    });
  });

  it("uses campus, term, and subject when they are passed", () => {
    expect(resolveSmokeArgs(["3", "202101", "MAE"])).toEqual({
      campId: "3",
      termId: "202101",
      subjId: "MAE",
    });
  });
});
