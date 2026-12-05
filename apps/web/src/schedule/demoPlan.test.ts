import { afterEach, describe, expect, it, vi } from "vitest";
import { demoMonthPlan } from "./demoPlan";
import * as capacity from "./capacity";
import * as members from "./members";
import { buildFillReport, fillRatio } from "./fillReport";

afterEach(() => vi.restoreAllMocks());

describe("demoMonthPlan", () => {
  it("creates deterministic local marks without changing the month shape", () => {
    const first = demoMonthPlan(2026, 8, "nitro", "50");
    const second = demoMonthPlan(2026, 8, "nitro", "50");
    const marks = first.flat(2).filter(Boolean);

    expect(first).toHaveLength(30);
    expect(first.every((day) => day.length === 48)).toBe(true);
    expect(marks.length).toBeGreaterThan(0);
    expect(second).toEqual(first);
  });
});

it("seeds empty, partial and full slots within capacity, with varied weekly totals", () => {
  const caps = capacity.defaultCapacity();
  caps["50"].hours = Array(24).fill(4);
  caps["50"].days["2"] = Array(24).fill(2);
  vi.spyOn(capacity, "loadCapacity").mockReturnValue(caps);
  const grid = demoMonthPlan(2026, 11, "nitro", "50");
  const report = buildFillReport(grid, 2026, 11, "50", caps);
  const ratios = new Set(report.days.flatMap(day => day.cells.map(fillRatio)));
  expect(ratios).toEqual(new Set([0, .25, .5, .75, 1]));
  expect(report.outsideCapacity).toBe(0);
  expect(new Set(report.weekdays.map(day => fillRatio(day.total))).size).toBeGreaterThan(1);
  expect(report.weekdays.every(day => fillRatio(day.cells[36]) === 1)).toBe(true);
  for (const cell of grid.flat()) {
    const ids = cell.filter(Boolean).map(mark => mark!.memberId);
    expect(new Set(ids).size).toBe(ids.length);
  }
});

it("keeps a pair empty when no eligible demo members exist", () => {
  vi.spyOn(members, "loadMembers").mockReturnValue([]);
  expect(demoMonthPlan(2026, 11, "regular", "50").flat(2).filter(Boolean)).toEqual([]);
});
