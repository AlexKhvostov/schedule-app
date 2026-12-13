import type { CetStamp } from "../cet";
import { isSelfSeat, type Mark } from "../marks";
import type { MonthGridStore } from "../../data/slots";

export type PlanMonthState = { month: string; count: number; token: string };
export function nextPlanMonth(now: Pick<CetStamp, "year" | "monthIndex">) {
  return `${now.year + (now.monthIndex === 11 ? 1 : 0)}-${String((now.monthIndex + 1) % 12 + 1).padStart(2, "0")}`;
}
export function assertPlanMonth(month: string, now: Pick<CetStamp, "year" | "monthIndex">) {
  if (month !== nextPlanMonth(now)) throw new Error("plan-month-not-next");
}
/** Every pair is checked, including hidden or no longer permitted limits. */
export function demoPlanMonthState(month: string, grids: MonthGridStore, self: Mark): PlanMonthState {
  const seats = Object.keys(grids).sort().flatMap(pair => grids[pair].flatMap((day, d) => day.flatMap((half, h) =>
    half.flatMap((seat, level) => isSelfSeat(seat, self) ? [[pair, d, h, level, seat]] : []))));
  return { month, count: seats.length, token: JSON.stringify([month, seats]) };
}
