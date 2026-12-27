import { describe, expect, it } from "vitest";
import { averageTimings, describeTimings } from "../app/timings";

describe("timings", () => {
  it("lists the steps in order, in seconds", () => {
    expect(describeTimings({ model: 2400, embed: 300 })).toBe("embedding 0.3s · answer model 2.4s");
  });

  it("averages each step over the cases that have it", () => {
    expect(averageTimings([{ embed: 100, model: 1000 }, { embed: 300 }])).toEqual({ embed: 200, model: 1000 });
    expect(averageTimings([])).toBeNull();
    expect(averageTimings([{}])).toBeNull();
  });
});
