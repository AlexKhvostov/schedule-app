import { hoursOf, weekdayOf, type CapacityMap } from "./capacity";
import { capFor, type Occupancy } from "./plan";

export type FillCount = { seats: number; taken: number };
export type FillReportRow = { day: number; weekday: number; dates: number; cells: FillCount[]; total: FillCount };
export type FillReport = { days: FillReportRow[]; weekdays: FillReportRow[]; hours: FillCount[]; total: FillCount; outsideCapacity: number };
const emptyCount = (): FillCount => ({ seats: 0, taken: 0 });
const emptyCells = () => Array.from({ length: 48 }, emptyCount);
const add = (to: FillCount, from: FillCount) => { to.seats += from.seats; to.taken += from.taken; };

export function fillRatio(count: FillCount): number | null {
  return count.seats ? count.taken / count.seats : null;
}

/** One pass over the active pair, using the same 48 civil half-hours and capacity rules as the grid.
 * Call only from mounted analytics content after the shared month snapshot is ready.
 * Tables on a mark and equalized/closed lanes are not additional available seats.
 */
export function buildFillReport(grid: Occupancy, year: number, monthIndex: number, limit: string, capacity: CapacityMap): FillReport {
  const weekdays: FillReportRow[] = Array.from({ length: 7 }, (_, index) => ({
    day: 0, weekday: (index + 1) % 7, dates: 0, cells: emptyCells(), total: emptyCount(),
  }));
  const hours = emptyCells(), total = emptyCount();
  let outsideCapacity = 0;
  const days = Array.from({ length: new Date(year, monthIndex + 1, 0).getDate() }, (_, index) => {
    const day = index + 1, weekday = weekdayOf(year, monthIndex, day);
    const dayHours = hoursOf(capacity, limit, day, weekday);
    const week = weekdays[(weekday + 6) % 7];
    week.dates++;
    const dayTotal = emptyCount();
    const cells = Array.from({ length: 48 }, (_, half) => {
      const marks = grid[index]?.[half] ?? [];
      const seats = capFor(half, dayHours);
      const cell = { seats, taken: marks.slice(0, seats).filter(Boolean).length };
      outsideCapacity += marks.slice(seats).filter(Boolean).length;
      add(dayTotal, cell); add(week.cells[half], cell); add(hours[half], cell);
      return cell;
    });
    add(week.total, dayTotal); add(total, dayTotal);
    return { day, weekday, dates: 1, cells, total: dayTotal };
  });
  return { days, weekdays, hours, total, outsideCapacity };
}

export function halfHourSpan(half: number): string {
  const format = (n: number) => `${String(Math.floor(n / 2)).padStart(2, "0")}:${n % 2 ? "30" : "00"}`;
  return `${format(half)}–${format(half + 1)}`;
}
