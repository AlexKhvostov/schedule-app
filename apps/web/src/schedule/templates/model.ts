import { hoursOf, LIMIT_OPTIONS, type VariantCapacityMap } from "../capacity";
import type { MonthGridStore, ScheduleVariant } from "../../data/slots";
import { isSelfSeat, type Mark } from "../marks";

export type PlanType = "month" | "week";
export type FillMethod = "free" | "whole";
export type PlanEntry = { day: number; start: number; end: number; variant: ScheduleVariant; limit: string; tables: number };
export type SchedulePlan = { type: PlanType; revision: number; entries: PlanEntry[] };
export type PlanStatus = "add" | "existing" | "occupied" | "closed" | "past" | "access" | "queue" | "ownOther" | "tables" | "whole";
export type PlanCell = { day: number; half: number; variant: ScheduleVariant; limit: string; tables: number; level: number;
  status: PlanStatus; owners: string[]; shift: string; cause?: PlanStatus };
export type PlanPreview = { id: string; month: string; method: FillMethod; type: PlanType; revision: number;
  cells: PlanCell[]; actual?: PlanCell[]; selectedPairs?: string[]; missingDays: number[]; fingerprint: string; createdAt: number };
export type PreviewContext = { grids: MonthGridStore; capacity: VariantCapacityMap; self: Mark;
  now: { year: number; monthIndex: number; day: number; half: number };
  allowedPairs: string[]; lockedPairs: string[]; countTables: boolean };

export function validMonth(month: string) {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(month) && +month.slice(0, 4) >= 2000 && +month.slice(0, 4) <= 2100;
}
export function emptyPlan(type: PlanType): SchedulePlan { return { type, revision: 0, entries: [] }; }
export function pairKey(entry: Pick<PlanEntry, "variant" | "limit">) { return `${entry.variant}:${entry.limit}`; }
export function selectPlanPairs(plan: SchedulePlan, pairs: readonly string[]): SchedulePlan {
  const valid = new Set(["nitro", "regular"].flatMap(v => LIMIT_OPTIONS.map(l => `${v}:${l}`)));
  if (!pairs.length || pairs.some(p => !valid.has(p))) throw new Error("invalid-plan-pairs");
  return { ...plan, entries: plan.entries.filter(e => pairs.includes(pairKey(e))) };
}
export function clockHalf(half: number) { return `${String(Math.floor(half / 2)).padStart(2, "0")}:${half % 2 ? "30" : "00"}`; }

/** Intervals are independent per pair; only duplicates within a pair are forbidden. */
export function normalizePlan(type: PlanType, entries: readonly PlanEntry[]): PlanEntry[] {
  if (!["month", "week"].includes(type) || !Array.isArray(entries) || entries.length > 1488) throw new Error("invalid-plan");
  const occupied = new Set<string>();
  const result = entries.map(entry => {
    if (!entry || ![entry.day, entry.start, entry.end, entry.tables].every(Number.isInteger)
      || entry.day < 1 || entry.day > (type === "week" ? 7 : 31) || entry.start < 0 || entry.end > 48 || entry.start >= entry.end
      || entry.tables < 1 || entry.tables > 30 || !["nitro", "regular"].includes(entry.variant)
      || !(LIMIT_OPTIONS as readonly string[]).includes(entry.limit)) throw new Error("invalid-plan");
    for (let half = entry.start; half < entry.end; half++) {
      const key = `${entry.day}:${pairKey(entry)}:${half}`;
      if (occupied.has(key)) throw new Error("overlapping-plan");
      occupied.add(key);
    }
    return { day: entry.day, start: entry.start, end: entry.end, variant: entry.variant, limit: entry.limit, tables: entry.tables };
  }).sort((a, b) => a.day - b.day || pairKey(a).localeCompare(pairKey(b)) || a.start - b.start);
  const merged: PlanEntry[] = [];
  for (const entry of result) {
    const last = merged.at(-1);
    if (last && last.day === entry.day && last.end === entry.start && pairKey(last) === pairKey(entry) && last.tables === entry.tables) last.end = entry.end;
    else merged.push({ ...entry });
  }
  return merged.sort((a, b) => a.day - b.day || a.start - b.start || pairKey(a).localeCompare(pairKey(b)));
}

/** Painting/erasing touches only the selected pair, never parallel shifts. */
export function paintPlan(plan: SchedulePlan, entry: PlanEntry, erase = false): SchedulePlan {
  const kept = plan.entries.flatMap(old => {
    if (pairKey(old) !== pairKey(entry) || old.day !== entry.day || old.end <= entry.start || old.start >= entry.end) return [old];
    return [old.start < entry.start ? { ...old, end: entry.start } : null,
      old.end > entry.end ? { ...old, start: entry.end } : null].filter((x): x is PlanEntry => x !== null);
  });
  return { ...plan, entries: normalizePlan(plan.type, erase ? kept : [...kept, entry]) };
}

export function expandPlan(plan: SchedulePlan, month: string) {
  if (!validMonth(month)) throw new Error("invalid-month");
  const entries = normalizePlan(plan.type, plan.entries);
  const year = +month.slice(0, 4), monthIndex = +month.slice(5) - 1;
  const days = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  const expanded: PlanEntry[] = [];
  for (let day = 1; day <= days; day++) {
    const sourceDay = plan.type === "month" ? day : (new Date(Date.UTC(year, monthIndex, day)).getUTCDay() + 6) % 7 + 1;
    entries.filter(e => e.day === sourceDay).forEach(e => expanded.push({ ...e, day }));
  }
  return { entries: expanded, missingDays: plan.type === "month" ? [...new Set(entries.filter(e => e.day > days).map(e => e.day))] : [] };
}

export function previewFingerprint(context: PreviewContext) {
  // Conservative month-wide comparison. Includes names used in the visible preview.
  return JSON.stringify({ grids: Object.keys(context.grids).sort().map(k => [k, context.grids[k]]),
    capacity: context.capacity, self: context.self, allowed: [...context.allowedPairs].sort(),
    locked: [...context.lockedPairs].sort(), countTables: context.countTables });
}

export function buildPreview(plan: SchedulePlan, month: string, method: FillMethod, context: PreviewContext): PlanPreview {
  if (method !== "free" && method !== "whole") throw new Error("invalid-method");
  const { entries, missingDays } = expandPlan(plan, month);
  const year = +month.slice(0, 4), monthIndex = +month.slice(5) - 1;
  const cells: PlanCell[] = [];
  const priorByPair = new Map<string, PlanCell>();
  for (const entry of entries) {
    const key = pairKey(entry);
    const cap = hoursOf(context.capacity[entry.variant], entry.limit, entry.day, new Date(year, monthIndex, entry.day).getDay());
    for (let half = entry.start; half < entry.end; half++) {
      const prior = priorByPair.get(key);
      const seats = context.grids[key]?.[entry.day - 1]?.[half] ?? [];
      const mine = seats.findIndex(seat => isSelfSeat(seat, context.self));
      const capacity = cap[Math.floor(half / 2)] ?? 0;
      const free = Array.from({ length: capacity }, (_, i) => i).filter(i => !seats[i]);
      const continuing = prior && prior.day === entry.day && prior.half + 1 === half && pairKey(prior) === key;
      const level = mine >= 0 ? mine : continuing && free.includes(prior!.level) ? prior!.level : (free[0] ?? -1);
      const cell: PlanCell = { day: entry.day, half, variant: entry.variant, limit: entry.limit, tables: entry.tables, level,
        shift: continuing ? prior!.shift : `${entry.day}:${half}:${key}`, status: "add",
        owners: [...new Set(seats.filter((s): s is Mark => Boolean(s)).map(s => s.discord || s.t))] };
      const past = month < `${context.now.year}-${String(context.now.monthIndex + 1).padStart(2, "0")}`
        || (year === context.now.year && monthIndex === context.now.monthIndex && (entry.day < context.now.day || entry.day === context.now.day && half < context.now.half));
      if (mine >= 0) cell.status = context.countTables && seats[mine]!.tables !== entry.tables ? "tables" : "existing";
      else if (past) cell.status = "past";
      else if (!context.self.t.trim() || !context.allowedPairs.includes(key)) cell.status = "access";
      else if (context.lockedPairs.includes(key)) cell.status = "queue";
      else if (capacity === 0) cell.status = "closed";
      else if (level < 0) cell.status = "occupied";
      cells.push(cell); priorByPair.set(key, cell);
    }
  }
  if (method === "whole") {
    const failures = new Map<string, PlanCell>();
    for (const cell of cells) if (cell.status !== "add" && cell.status !== "existing" && !failures.has(cell.shift)) failures.set(cell.shift, cell);
    for (const cell of cells) {
      const cause = failures.get(cell.shift);
      if (cause && cell.status === "add") { cell.status = "whole"; cell.cause = cause.status; cell.owners = cause.owners; }
    }
  }
  const actual: PlanCell[] = [];
  for (const [key, grid] of Object.entries(context.grids)) {
    const [variant, limit] = key.split(":");
    grid.forEach((day, d) => day.forEach((seats, half) => seats.forEach((seat, level) => {
      if (isSelfSeat(seat, context.self)) actual.push({ day: d + 1, half, variant: variant as ScheduleVariant, limit,
        tables: seat!.tables || 1, level, status: "existing", owners: [], shift: `actual:${key}:${d}:${level}` });
    })));
  }
  return { id: "", month, method, type: plan.type, revision: plan.revision, cells, actual, missingDays,
    fingerprint: previewFingerprint(context), createdAt: Date.now() };
}

export function previewCounts(cells: PlanCell[]) {
  const added = cells.filter(c => c.status === "add").length;
  const existing = cells.filter(c => c.status === "existing").length;
  return { added, existing, skipped: cells.length - added - existing,
    hours: new Set(cells.filter(c => c.status === "add").map(c => `${c.day}:${c.half}`)).size / 2 };
}

export function planTotals(entries: readonly PlanEntry[]) {
  const halves = new Set(entries.flatMap(e => Array.from({ length: e.end - e.start }, (_, i) => `${e.day}:${e.start + i}`))).size;
  const tableHalves = entries.reduce((sum, e) => sum + (e.end - e.start) * e.tables, 0);
  const tables = entries.map(e => e.tables);
  return { shifts: entries.length, hours: halves / 2, tableHours: tableHalves / 2,
    minTables: tables.length ? Math.min(...tables) : 0, maxTables: tables.length ? Math.max(...tables) : 0 };
}

/** Only additions from the immutable preview are included in final consent. */
export function planConfirmation(cells: readonly PlanCell[]) {
  const groups = new Map<string, { variant: ScheduleVariant; limit: string; slots: number; hours: number }>();
  for (const cell of cells) {
    if (cell.status !== "add") continue;
    const key = pairKey(cell);
    const group = groups.get(key) ?? { variant: cell.variant, limit: cell.limit, slots: 0, hours: 0 };
    group.slots++; group.hours += .5; groups.set(key, group);
  }
  const rows = [...groups.values()].sort((a, b) => a.variant.localeCompare(b.variant) || Number(a.limit) - Number(b.limit));
  const slots = rows.reduce((sum, row) => sum + row.slots, 0);
  return { rows, slots, hours: previewCounts([...cells]).hours };
}
