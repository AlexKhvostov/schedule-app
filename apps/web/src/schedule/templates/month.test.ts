import { describe, expect, it } from "vitest";
import { assertPlanMonth, demoPlanMonthState, nextPlanMonth } from "./month";
import { emptyMonth } from "../plan";
import { ME, MARKS } from "../marks";
import { readCet } from "../cet";

describe("plan month boundary", () => {
  it("allows exactly next month, including the year boundary", () => {
    expect(nextPlanMonth({ year: 2026, monthIndex: 11 })).toBe("2027-01");
    expect(nextPlanMonth({ year: 2026, monthIndex: 1 })).toBe("2026-03");
    for (const month of ["2026-01", "2026-02", "2026-04", "2027-03"]) expect(() => assertPlanMonth(month, { year: 2026, monthIndex: 1 })).toThrow("plan-month-not-next");
    expect(() => assertPlanMonth("2026-03", { year: 2026, monthIndex: 1 })).not.toThrow();
  });
  it("uses the Madrid month boundary, including summer time", () => {
    expect(nextPlanMonth(readCet(new Date("2026-12-31T23:00:00Z")))).toBe("2027-02");
    expect(nextPlanMonth(readCet(new Date("2026-05-31T22:00:00Z")))).toBe("2026-07");
  });
  it("finds own marks across all pairs; other users do not change the clear token", () => {
    const first = emptyMonth(2027, 0), hidden = emptyMonth(2027, 0);
    hidden[0][0][0] = { ...ME, tables: 4 };
    const grids = { "nitro:50": first, "regular:250": hidden };
    const state = demoPlanMonthState("2027-01", grids, ME);
    expect(state.count).toBe(1);
    first[3][20][0] = MARKS[0];
    expect(demoPlanMonthState("2027-01", grids, ME)).toEqual(state);
    hidden[0][0][0] = { ...ME, tables: 5 };
    expect(demoPlanMonthState("2027-01", grids, ME).token).not.toBe(state.token);
  });
});
