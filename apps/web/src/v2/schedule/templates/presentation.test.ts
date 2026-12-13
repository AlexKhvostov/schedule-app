import ru from "../../../locales/ru.json";
import en from "../../../locales/en.json";
import { describe, expect, it } from "vitest";
import type { PlanCell, PlanStatus } from "../../../schedule/templates/model";
import { previewDisplayCells, previewKind, slotReason } from "./presentation";

const cell: PlanCell = { day: 1, half: 20, variant: "nitro", limit: "50", tables: 2, level: 0, status: "existing", owners: [], shift: "actual" };
describe("preview presentation", () => {
  it("does not fragment past or available ranges because irrelevant occupants change", () => {
    const past = { ...cell, status: "past" as const, owners: ["public-name"] };
    const add = { ...cell, status: "add" as const, owners: ["other-player"] };
    const occupied = { ...cell, status: "occupied" as const, owners: ["blocker"] };
    expect(previewDisplayCells([past, add, occupied]).map(c => c.owners)).toEqual([[], [], ["blocker"]]);
    expect(past.owners).toEqual(["public-name"]);
  });
  it("has a readable reason in both languages for every server status", () => {
    const statuses: PlanStatus[] = ["add", "existing", "occupied", "closed", "past", "access", "queue", "ownOther", "tables", "whole"];
    for (const locale of [ru, en]) for (const status of statuses) {
      expect(locale.plans.reasons[status].length).toBeGreaterThan(15);
      expect(locale.plans.states[previewKind(status)].length).toBeGreaterThan(3);
    }
  });
  it("separates gray occupied marks from other skips and never labels unrelated occupants as blockers", () => {
    const skipped: PlanStatus[] = ["closed", "past", "access", "queue", "ownOther", "tables", "whole"];
    expect(skipped.map(previewKind)).toEqual(skipped.map(() => "skipped"));
    expect(previewKind("occupied")).toBe("occupied");
    expect(slotReason("add").showOwners).toBe(false);
    expect(slotReason("past").showOwners).toBe(false);
    expect(slotReason("occupied").showOwners).toBe(true);
    expect(slotReason("whole", "occupied")).toMatchObject({ reason: "occupied", whole: true, showOwners: true });
  });
  it("shows real tables, deduplicates a match, and retains actual shifts beside skipped plans", () => {
    const planned = { ...cell, tables: 3 };
    expect(previewDisplayCells([planned], [cell])).toEqual([cell]);
    expect(previewDisplayCells([{ ...planned, status: "tables" }], [cell])).toEqual([cell, { ...planned, status: "tables" }]);
    expect(previewDisplayCells([planned])).toEqual([planned]);
  });
});
