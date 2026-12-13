import { describe, expect, it } from "vitest";
import { defaultCapacity } from "../capacity";
import { emptyMonth } from "../plan";
import { ME } from "../marks";
import { buildPreview, expandPlan, normalizePlan, paintPlan, planTotals, planConfirmation, previewCounts, selectPlanPairs, type PreviewContext, type SchedulePlan } from "./model";

const plan: SchedulePlan = { type: "month", revision: 1, entries: [{ day: 10, start: 20, end: 24, variant: "nitro", limit: "50", tables: 2 }] };
function context(): PreviewContext { return { grids: { "nitro:50": emptyMonth(2027, 0), "regular:100": emptyMonth(2027, 0) },
  capacity: { nitro: defaultCapacity(), regular: defaultCapacity() }, self: ME,
  now: { year: 2026, monthIndex: 11, day: 12, half: 24 }, allowedPairs: ["nitro:50", "regular:100"], lockedPairs: [], countTables: true }; }

describe("personal calendar plans", () => {
  it("counts planned hours and table-hours separately", () => {
    expect(planTotals([])).toEqual({ shifts: 0, hours: 0, tableHours: 0, minTables: 0, maxTables: 0 });
    expect(planTotals([plan.entries[0], { ...plan.entries[0], start: 24, end: 25, tables: 3 }]))
      .toEqual({ shifts: 2, hours: 2.5, tableHours: 5.5, minTables: 2, maxTables: 3 });
  });
  it("filters pairs before expanding a week without altering the saved draft", () => {
    const full: SchedulePlan = { ...plan, type: "week", entries: [{ ...plan.entries[0], day: 2 }, { ...plan.entries[0], day: 2, start: 24, end: 28, variant: "regular", limit: "100" }] };
    const filtered = selectPlanPairs(full, ["regular:100"]);
    expect(expandPlan(filtered, "2027-02").entries).toHaveLength(4);
    expect(filtered.entries.every(e => e.variant === "regular")).toBe(true);
    expect(full.entries).toHaveLength(2);
    expect(() => selectPlanPairs(full, [])).toThrow();
    expect(() => selectPlanPairs(full, ["nitro:999"])).toThrow();
  });
  it("uses existing dates only, retains template days and handles leap years", () => {
    const p = { ...plan, entries: [28, 29, 30, 31].map(day => ({ ...plan.entries[0], day })) };
    expect(expandPlan(p, "2027-02").missingDays).toEqual([29, 30, 31]);
    expect(expandPlan(p, "2028-02").entries.map(e => e.day)).toEqual([28, 29]);
    expect(p.entries).toHaveLength(4);
  });
  it("repeats Tuesdays over the full target month including partial weeks", () => {
    expect(expandPlan({ ...plan, type: "week", entries: [{ ...plan.entries[0], day: 2 }] }, "2027-02").entries.map(e => e.day)).toEqual([2, 9, 16, 23]);
  });
  it("keeps parallel pairs and replaces only painted halves within the chosen pair", () => {
    const next = paintPlan(plan, { day: 10, start: 21, end: 23, variant: "regular", limit: "100", tables: 3 });
    expect(next.entries.map(e => [e.start, e.end, e.variant])).toEqual([[20, 24, "nitro"], [21, 23, "regular"]]);
    const changed = paintPlan(next, { ...plan.entries[0], start: 21, end: 23, tables: 4 });
    expect(changed.entries.filter(e => e.variant === "regular")).toEqual(next.entries.filter(e => e.variant === "regular"));
    expect(changed.entries.filter(e => e.variant === "nitro").map(e => [e.start, e.end, e.tables])).toEqual([[20, 21, 2], [21, 23, 4], [23, 24, 2]]);
    expect(paintPlan(next, plan.entries[0], true).entries).toEqual([next.entries[1]]);
    expect(() => normalizePlan("month", [...plan.entries, ...plan.entries])).toThrow("overlapping");
    expect(() => normalizePlan("week", plan.entries)).toThrow();
    expect(() => normalizePlan("month", [{ ...plan.entries[0], tables: 0 }])).toThrow();
  });
  it("free mode preserves gaps, whole mode never treats remaining pieces as whole", () => {
    const c = context(); c.grids["nitro:50"][9][21] = [{ ...ME, t: "XX", discord: "Other" }];
    expect(previewCounts(buildPreview(plan, "2027-01", "free", c).cells).added).toBe(3);
    const strict = buildPreview(plan, "2027-01", "whole", c);
    expect(previewCounts(strict.cells).added).toBe(0);
    expect(strict.cells[0]).toMatchObject({ status: "whole", owners: ["Other"], cause: "occupied" });
  });
  it("counts matching own portions towards a complete shift and does not duplicate", () => {
    const c = context(); c.grids["nitro:50"][9][21] = [{ ...ME, tables: 2 }];
    expect(previewCounts(buildPreview(plan, "2027-01", "whole", c).cells)).toEqual({ added: 3, existing: 1, skipped: 0, hours: 1.5 });
    c.grids["nitro:50"][9][21][0]!.tables = 3;
    expect(previewCounts(buildPreview(plan, "2027-01", "whole", c).cells).added).toBe(0);
  });
  it("two adjacent pairs are distinct shifts, table changes alone are not", () => {
    const c = context(); c.grids["regular:100"][9][25] = [{ ...ME, t: "XX" }];
    const p = { ...plan, entries: [...plan.entries, { ...plan.entries[0], start: 24, end: 28, variant: "regular" as const, limit: "100" }] };
    expect(previewCounts(buildPreview(p, "2027-01", "whole", c).cells).added).toBe(4);
    const change = { ...plan, entries: [{ ...plan.entries[0], end: 22 }, { ...plan.entries[0], start: 22, tables: 3 }] };
    expect(new Set(buildPreview(change, "2027-01", "whole", c).cells.map(x => x.shift)).size).toBe(1);
  });
  it("finds free levels independently across pairs and checks access and queue", () => {
    const c = context(); c.capacity.nitro["50"].hours.fill(2);
    c.grids["nitro:50"][9][20] = [{ ...ME, t: "XX" }];
    expect(buildPreview(plan, "2027-01", "free", c).cells[0]).toMatchObject({ level: 1, status: "add" });
    c.grids["regular:100"][9][20] = [ME];
    expect(buildPreview(plan, "2027-01", "free", c).cells[0].status).toBe("add");
    c.lockedPairs = ["nitro:50"];
    expect(buildPreview(plan, "2027-01", "free", c).cells[0].status).toBe("queue");
    c.allowedPairs = [];
    expect(buildPreview(plan, "2027-01", "free", c).cells[0].status).toBe("access");
  });
});

it("merges touching intervals of the same pair even with a parallel pair in between", () => {
  const n = plan.entries[0];
  expect(normalizePlan("month", [{ ...n, end: 22 }, { ...n, start: 21, variant: "regular", limit: "100" }, { ...n, start: 22 }]))
    .toEqual([n, { ...n, start: 21, variant: "regular", limit: "100" }]);
});

it("whole shifts remain per-pair across table changes and interleaved other pairs", () => {
  const n = plan.entries[0], c = context();
  c.grids["nitro:50"][9][23] = [{ ...ME, t: "XX", discord: "Other" }];
  const p: SchedulePlan = { ...plan, entries: [{ ...n, end: 22 }, { ...n, start: 21, end: 23, variant: "regular", limit: "100" }, { ...n, start: 22, tables: 3 }] };
  const preview = buildPreview(p, "2027-01", "whole", c);
  expect(new Set(preview.cells.filter(e => e.variant === "nitro").map(e => e.shift)).size).toBe(1);
  expect(preview.cells.filter(e => e.variant === "nitro" && e.status === "add")).toHaveLength(0);
  expect(preview.cells.filter(e => e.variant === "regular" && e.status === "add")).toHaveLength(2);
  expect(buildPreview(p, "2027-01", "free", c).cells.filter(e => e.status === "add")).toHaveLength(5);
});

it("separates records and per-limit hours from total playing time and table-hours", () => {
  const n = plan.entries[0];
  const p: SchedulePlan = { ...plan, entries: [n, { ...n, variant: "regular", limit: "100", tables: 3 }] };
  expect(planTotals(p.entries)).toEqual({ shifts: 2, hours: 2, tableHours: 10, minTables: 2, maxTables: 3 });
  const cells = buildPreview(p, "2027-01", "free", context()).cells;
  expect(previewCounts(cells)).toEqual({ added: 8, existing: 0, skipped: 0, hours: 2 });
  expect(planConfirmation(cells)).toEqual({ slots: 8, hours: 2, rows: [
    { variant: "nitro", limit: "50", slots: 4, hours: 2 }, { variant: "regular", limit: "100", slots: 4, hours: 2 },
  ] });
  const weekly: SchedulePlan = { ...p, type: "week", entries: p.entries.map(e => ({ ...e, day: 2 })) };
  expect(expandPlan(weekly, "2027-02").entries).toHaveLength(8);
  expect(planTotals(expandPlan(weekly, "2027-02").entries).hours).toBe(8);
});

it("final consent counts only additions by type and limit, never tables as extra slots", () => {
  const preview = buildPreview({ ...plan, entries: [plan.entries[0], { ...plan.entries[0], day: 11, start: 0, end: 3, variant: "regular", limit: "100", tables: 11 }] }, "2027-01", "free", context());
  preview.cells[0].status = "occupied";
  preview.cells[1].status = "whole";
  expect(planConfirmation(preview.cells)).toEqual({ slots: 5, hours: 2.5, rows: [
    { variant: "nitro", limit: "50", slots: 2, hours: 1 },
    { variant: "regular", limit: "100", slots: 3, hours: 1.5 },
  ] });
  expect(planConfirmation([])).toEqual({ slots: 0, hours: 0, rows: [] });
});
