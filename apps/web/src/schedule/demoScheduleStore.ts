import type { Mark } from "./marks";
import { emptyMonth, type Occupancy } from "./plan";

const KEY = "v2-demo-schedule-v1";

type SavedCell = [dayIndex: number, half: number, seats: (Mark | null)[]];
type SavedGrid = { days: number; cells: SavedCell[]; receipts?: Record<string, { hash: string; added: number }> };
type DemoScheduleStore = Record<string, SavedGrid>;
export const demoScheduleEvent = "redparty:demo-schedule";
export function demoScheduleToken() { return storage()?.getItem(KEY) ?? ""; }

/** Commit all pairs and the receipt together, without intermediate saved states. */
export function commitDemoTemplate(year: number, monthIndex: number, grids: Record<string, Occupancy>,
  token: string, operationId: string, hash: string, added: number) {
  const target = storage();
  if (!target) throw new Error("storage-unavailable");
  const store = readStore(), receipts = store._templateOperations?.receipts ?? {};
  if (receipts[operationId]) {
    if (receipts[operationId].hash !== hash) throw new Error("schedule-conflict");
    return receipts[operationId].added;
  }
  if (demoScheduleToken() !== token) throw new Error("schedule-conflict");
  for (const [key, grid] of Object.entries(grids)) {
    const [variant, limit] = key.split(":");
    if (variant !== "nitro" && variant !== "regular") throw new Error("invalid-plan");
    store[gridKey(year, monthIndex, variant, limit)] = pack(grid);
  }
  store._templateOperations = { days: 0, cells: [], receipts: { ...receipts, [operationId]: { hash, added } } };
  target.setItem(KEY, JSON.stringify(store));
  window.dispatchEvent(new Event(demoScheduleEvent));
  return added;
}
export function demoTemplateReceipt(operationId: string, hash: string) {
  const receipt = readStore()._templateOperations?.receipts?.[operationId];
  if (receipt && receipt.hash !== hash) throw new Error("schedule-conflict");
  return receipt?.added;
}
export async function withDemoScheduleLock<T>(work: () => Promise<T> | T): Promise<T> {
  if (typeof navigator !== "undefined" && navigator.locks) return navigator.locks.request("redparty-demo-schedule", work);
  return work();
}

function storage() {
  return typeof localStorage === "undefined" ? null : localStorage;
}

function gridKey(year: number, monthIndex: number, variant: "nitro" | "regular", limit: string) {
  return `${year}-${String(monthIndex + 1).padStart(2, "0")}:${variant}:${limit}`;
}

function readStore(): DemoScheduleStore {
  try {
    const raw = storage()?.getItem(KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as DemoScheduleStore) : {};
  } catch {
    return {};
  }
}

function pack(grid: Occupancy): SavedGrid {
  const cells: SavedCell[] = [];
  grid.forEach((day, dayIndex) => {
    day.forEach((seats, half) => {
      if (seats.some(Boolean)) cells.push([dayIndex, half, seats]);
    });
  });
  return { days: grid.length, cells };
}

function unpack(saved: SavedGrid, year: number, monthIndex: number): Occupancy | null {
  if (!saved || !Number.isInteger(saved.days) || !Array.isArray(saved.cells)) return null;
  const grid = emptyMonth(year, monthIndex);
  if (saved.days !== grid.length) return null;
  for (const cell of saved.cells) {
    if (!Array.isArray(cell) || cell.length !== 3) return null;
    const [dayIndex, half, seats] = cell;
    if (!Number.isInteger(dayIndex) || dayIndex < 0 || dayIndex >= grid.length) return null;
    if (!Number.isInteger(half) || half < 0 || half >= 48 || !Array.isArray(seats)) return null;
    grid[dayIndex][half] = seats;
  }
  return grid;
}

export function loadDemoSchedule(
  year: number,
  monthIndex: number,
  variant: "nitro" | "regular",
  limit: string,
  fallback: () => Occupancy,
) {
  const saved = readStore()[gridKey(year, monthIndex, variant, limit)];
  return (saved && unpack(saved, year, monthIndex)) || fallback();
}

export function saveDemoSchedule(
  year: number,
  monthIndex: number,
  variant: "nitro" | "regular",
  limit: string,
  grid: Occupancy,
) {
  const target = storage();
  if (!target) return;
  try {
    const current = readStore();
    current[gridKey(year, monthIndex, variant, limit)] = pack(grid);
    target.setItem(KEY, JSON.stringify(current));
    window.dispatchEvent(new Event(demoScheduleEvent));
  } catch {
    // Demo persistence is best-effort: a full/disabled browser store must not break the schedule.
  }
}

export function resetDemoSchedules() {
  storage()?.removeItem(KEY);
}
