import { afterEach, expect, it, vi } from "vitest";
import { emptyPlan } from "./model";
import { readPlanDraft, recoverPlanDraft, storePlanDraft } from "./draft";

const draft = { ...emptyPlan("month"), revision: 3, entries: [{ day: 2, start: 20, end: 24, variant: "nitro" as const, limit: "50", tables: 2 }] };
afterEach(() => vi.unstubAllGlobals());
it("isolates recovered drafts by account and plan type and clears after saving", () => {
  const data = new Map<string, string>();
  vi.stubGlobal("sessionStorage", { getItem: (k: string) => data.get(k), setItem: (k: string, v: string) => data.set(k, v), removeItem: (k: string) => data.delete(k) });
  storePlanDraft("one", draft, "month");
  expect(readPlanDraft("one", "month")).toEqual(draft);
  expect(readPlanDraft("two", "month")).toBeNull(); expect(readPlanDraft("one", "week")).toBeNull();
  storePlanDraft("one", null, "month"); expect(readPlanDraft("one", "month")).toBeNull();
});
it("restores uncommitted work but requires consent when the server has changed", () => {
  expect(recoverPlanDraft({ ...emptyPlan("month"), revision: 3 }, draft)).toEqual({ plan: draft, restored: true, conflict: false });
  expect(recoverPlanDraft({ ...emptyPlan("month"), revision: 4 }, draft).conflict).toBe(true);
  const committed = { ...draft, revision: 4 };
  expect(recoverPlanDraft(committed, draft)).toEqual({ plan: committed, restored: false, conflict: false });
});
it("ignores invalid or unavailable browser checkpoints without blocking server autosave", () => {
  vi.stubGlobal("sessionStorage", { getItem: () => "{}", setItem: () => { throw Error("quota"); } });
  expect(readPlanDraft("one", "month")).toBeNull(); expect(() => storePlanDraft("one", draft, "month")).not.toThrow();
});
