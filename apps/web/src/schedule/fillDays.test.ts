import { expect, it } from "vitest";
import { compareFillDays } from "./fillDays";
import type { FillReport } from "./fillReport";

const report = { days: [
  { day: 1, weekday: 1, total: { seats: 2, taken: 2 } },
  { day: 2, weekday: 2, total: { seats: 0, taken: 0 } },
  { day: 8, weekday: 1, total: { seats: 8, taken: 0 } },
  { day: 9, weekday: 2, total: { seats: 4, taken: 2 } },
  { day: 15, weekday: 1, total: { seats: 10, taken: 10 } },
] } as FillReport;
const today = { year: 2026, monthIndex: 5, day: 15 };

it("weights weekdays by available seats and excludes today/future from completed dates", () => {
  const result = compareFillDays(report, 2026, 5, today, "completed", "week", "asc");
  expect(result.dates).toBe(4);
  expect(result.rows[0]).toMatchObject({ key: 1, dates: 2, total: { seats: 10, taken: 2 } });
  expect(result.rows[1]).toMatchObject({ key: 2, total: { seats: 4, taken: 2 } });
  expect(result.average).toBe(4 / 14);
  expect(compareFillDays(report, 2026, 5, today, "month", "week", "asc").total.taken).toBe(14);
});
it("sorts dates by exact occupancy, keeps unavailable rows last and preserves source order", () => {
  expect(compareFillDays(report, 2026, 5, today, "month", "month", "asc").rows.map(r => r.key)).toEqual([8, 9, 1, 15, 2]);
  expect(compareFillDays(report, 2026, 5, today, "month", "month", "desc").rows.map(r => r.key)).toEqual([1, 15, 9, 8, 2]);
  expect(compareFillDays(report, 2026, 5, today, "month", "month", "calendar").rows.map(r => r.key)).toEqual([1, 2, 8, 9, 15]);
});
it("handles past/future months across years and no completed dates", () => {
  expect(compareFillDays(report, 2025, 11, today, "completed", "month", "calendar").dates).toBe(5);
  const future = compareFillDays(report, 2027, 0, today, "completed", "month", "asc");
  expect(future.rows).toEqual([]); expect(future.average).toBeNull();
  expect(compareFillDays(report, 2026, 5, { ...today, day: 1 }, "completed", "week", "asc").rows.every(r => r.dates === 0)).toBe(true);
});
