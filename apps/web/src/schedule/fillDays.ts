import type { CetStamp } from "./cet";
import { fillRatio, type FillCount, type FillReport } from "./fillReport";

export type DayScope = "completed" | "month";
export type DayOrder = "calendar" | "asc" | "desc";
export type DayBar = { key: number; weekday: number; dates: number; total: FillCount };

/** Derives daily comparisons from the existing snapshot; no I/O or clock reads. */
export function compareFillDays(report: FillReport, year: number, monthIndex: number,
  today: Pick<CetStamp, "year" | "monthIndex" | "day">, scope: DayScope, mode: "week" | "month", order: DayOrder) {
  const monthOffset = (year - today.year) * 12 + monthIndex - today.monthIndex;
  const days = report.days.filter(row => scope === "month" || monthOffset < 0 || (monthOffset === 0 && row.day < today.day));
  const total = days.reduce((sum, row) => ({ seats: sum.seats + row.total.seats, taken: sum.taken + row.total.taken }), { seats: 0, taken: 0 });
  const rows: DayBar[] = mode === "month"
    ? days.map(row => ({ key: row.day, weekday: row.weekday, dates: 1, total: row.total }))
    : Array.from({ length: 7 }, (_, index) => {
      const weekday = (index + 1) % 7;
      const matches = days.filter(row => row.weekday === weekday);
      return { key: weekday, weekday, dates: matches.length, total: matches.reduce((sum, row) => ({
        seats: sum.seats + row.total.seats, taken: sum.taken + row.total.taken,
      }), { seats: 0, taken: 0 }) };
    });
  if (order !== "calendar") rows.sort((a, b) => {
    const left = fillRatio(a.total), right = fillRatio(b.total);
    // No sample / no open capacity is not zero occupancy and must not rank as worst.
    if (left === null) return right === null ? 0 : 1;
    if (right === null) return -1;
    return (left - right) * (order === "asc" ? 1 : -1);
  });
  return { rows, total, dates: days.length, average: fillRatio(total) };
}
