import { describe, expect, it } from "vitest";
import { applyHours, defaultCapacity, setEqualize } from "./capacity";
import { columnFill, fieldFill } from "./analytics";
import { readCet } from "./cet";
import { emptyMonth } from "./plan";
import { buildFillReport, fillRatio, halfHourSpan } from "./fillReport";

const mark = { discord: "QA", room: "", t: "QA", bg: "#000", fg: "#fff", tables: 8 };
describe("fill report", () => {
  it("weights weekdays by open seats, preserves date counts and excludes closed levels", () => {
    // November 2026 has five Mondays; only the first has capacity three.
    const grid = emptyMonth(2026, 10);
    const capacity = setEqualize(applyHours(defaultCapacity(), "50", Array(24).fill(3), "month", [2]), "50", true);
    grid[1][0] = [mark, mark, mark];
    grid[8][0] = [null, mark]; // old mark above today's capacity
    const report = buildFillReport(grid, 2026, 10, "50", capacity);
    expect(report.weekdays[0].dates).toBe(5);
    expect(report.weekdays[1].dates).toBe(4);
    expect(report.weekdays[0].cells[0]).toEqual({ taken: 3, seats: 7 });
    expect(fillRatio(report.weekdays[0].cells[0])).toBe(3 / 7);
    expect(report.total).toEqual({ seats: 32 * 48, taken: 3 });
    expect(report.outsideCapacity).toBe(1);
    expect(report.hours.map(c => fillRatio(c) ?? 0)).toEqual(columnFill({ "50": grid }, ["50"], capacity, 2026, 10));
    expect(fieldFill(grid, 2026, 10, readCet(), "50", undefined, capacity)).toMatchObject(report.total);
  });
  it.each([[2024, 1, 29], [2026, 1, 28], [2026, 2, 31], [2026, 9, 31]])("uses calendar dates and 48 civil slots even across DST: %s/%s", (year, month, count) => {
    const report = buildFillReport(emptyMonth(year, month), year, month, "50", defaultCapacity());
    expect(report.days).toHaveLength(count);
    expect(report.total).toEqual({ seats: count * 48, taken: 0 });
    expect(report.weekdays.reduce((n, row) => n + row.dates, 0)).toBe(count);
    expect(report.days.every(day => day.cells.length === 48)).toBe(true);
  });
  it("keeps capacities and marks of each pair independent and honours weekday/month intersections", () => {
    const grid = emptyMonth(2026, 10); grid[1][20] = [mark, mark, mark];
    let capacity = applyHours(defaultCapacity(), "50", Array(24).fill(3), "month", [2]);
    capacity = applyHours(capacity, "50", Array(24).fill(2), "week", [1]);
    expect(buildFillReport(grid, 2026, 10, "50", capacity).days[1].cells[20]).toEqual({ seats: 2, taken: 2 });
    expect(buildFillReport(grid, 2026, 10, "100", capacity).days[1].cells[20]).toEqual({ seats: 1, taken: 1 });
    expect(buildFillReport(emptyMonth(2026, 10), 2026, 10, "50", capacity).total.taken).toBe(0);
  });
  it("distinguishes no capacity from empty capacity and keeps the final midnight explicit", () => {
    expect(fillRatio({ seats: 0, taken: 0 })).toBeNull();
    expect(fillRatio({ seats: 3, taken: 0 })).toBe(0);
    expect(halfHourSpan(0)).toBe("00:00–00:30");
    expect(halfHourSpan(47)).toBe("23:30–24:00");
  });
});
