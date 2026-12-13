import { describe, expect, it } from "vitest";
import { calendarLaneBand, calendarLanes } from "./calendarLanes";

const run = (label: string, start: number, end: number, day = 1) => ({ label, start, end, day });

describe("calendar overlap lanes", () => {
  it("stacks equal-time limits deterministically without mutating their data", () => {
    const input = [run("N50", 4, 8), run("N100", 4, 8)];
    const before = structuredClone(input);
    const result = calendarLanes(input);
    expect(result.map(r => [r.label, r.lane, r.lanes])).toEqual([["N100", 0, 2], ["N50", 1, 2]]);
    expect(calendarLanes([...input].reverse())).toEqual(result);
    expect(input).toEqual(before);
  });
  it("does not shrink touching, isolated, or different-day intervals", () => {
    const result = calendarLanes([run("N50", 4, 8), run("N100", 8, 12), run("E50", 4, 8, 2)]);
    expect(result.every(r => r.lane === 0 && r.lanes === 1)).toBe(true);
    expect(calendarLanes([])).toEqual([]);
  });
  it("finds three lanes for nested/partial overlaps and releases them for later groups", () => {
    const result = calendarLanes([run("N50", 12, 20), run("N100", 16, 24), run("E250", 18, 22), run("E50", 24, 26)]);
    expect(result.map(r => [r.lane, r.lanes])).toEqual([[0, 3], [1, 3], [2, 3], [0, 1]]);
  });
  it("reuses a lane inside a long enclosing shift instead of using the group size", () => {
    const result = calendarLanes([run("N50", 0, 48), run("N100", 10, 12), run("N250", 30, 32)]);
    expect(result.map(r => [r.lane, r.lanes])).toEqual([[0, 2], [1, 2], [1, 2]]);
  });
  it("never lets time-overlapping intervals share a lane", () => {
    const input = Array.from({ length: 48 }, (_, start) => run(`N${start}`, start, Math.min(48, start + (start % 7) + 1)));
    const result = calendarLanes(input);
    for (let i = 0; i < result.length; i++) for (let j = i + 1; j < result.length; j++) {
      const a = result[i], b = result[j];
      if (a.start < b.end && b.start < a.end) expect(a.lane).not.toBe(b.lane);
    }
    expect(result.map(({ label, day, start, end }) => ({ label, day, start, end }))).toEqual(input);
  });
  it("fits bands and gaps inside the original DOM/JPEG height even for many limits", () => {
    for (const height of [14, 16]) for (const count of [1, 2, 3, 20]) {
      let bottom = 0;
      for (let lane = 0; lane < count; lane++) {
        const band = calendarLaneBand(height, lane, count);
        expect(band.height).toBeGreaterThan(0);
        expect(band.top).toBeGreaterThanOrEqual(bottom - 1e-9);
        bottom = band.top + band.height;
      }
      expect(bottom).toBeCloseTo(height);
    }
  });
});
