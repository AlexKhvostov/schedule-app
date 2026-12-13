import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getSupabase } from "./client";
import { applyPersonalPlan, clearPlanMonth, loadPlanMonthState, loadPlanPairs, savePersonalPlan } from "./scheduleTemplates";
import { loadMyPlays } from "./plays";
import { loadScheduleAccess } from "./scheduleAccess";
import { pendingPlanClear, pendingTemplate } from "../schedule/templates/pending";
import { ME } from "../schedule/marks";
import type { PlanPreview } from "../schedule/templates/model";
import type { VariantCapacityMap } from "../schedule/capacity";

vi.mock("./client", () => ({ getSupabase: vi.fn() }));
vi.mock("./config", () => ({ isLiveData: () => true }));
vi.mock("./plays", () => ({ loadMyPlays: vi.fn() }));
vi.mock("./scheduleAccess", () => ({ loadScheduleAccess: vi.fn() }));
vi.mock("./scheduleSettings", () => ({ loadScheduleSettings: async () => ({ filterLimits: { nitro: ["50", "100"], regular: ["50", "100"] } }) }));
const rpc = vi.fn();
const preview: PlanPreview = { id: "preview", month: "2027-01", type: "month", method: "free", revision: 1, cells: [], missingDays: [], fingerprint: "server", createdAt: 0 };
const source = { owner: "self", self: ME, capacity: {} as VariantCapacityMap };
beforeEach(() => {
  const values = new Map<string, string>();
  vi.stubGlobal("sessionStorage", { getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => values.set(k, v), removeItem: (k: string) => values.delete(k) });
  rpc.mockReset();
  vi.mocked(getSupabase).mockReturnValue({ rpc } as unknown as NonNullable<ReturnType<typeof getSupabase>>);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
function respond(data: unknown, error: unknown, status: number) { rpc.mockReturnValue({ abortSignal: async () => ({ data, error, status }) }); }
describe("template write recovery", () => {
  it("recognizes an autosave committed before its response was lost", async () => {
    const plan = { type: "week" as const, revision: 4, entries: [{ day: 2, start: 20, end: 24, tables: 3, variant: "nitro" as const, limit: "50" }] };
    rpc.mockReturnValueOnce({ abortSignal: async () => { throw Error("offline"); } });
    rpc.mockReturnValueOnce({ abortSignal: async () => ({ data: { ...plan, revision: 5 }, error: null }) });
    expect((await savePersonalPlan(plan, "self")).revision).toBe(5);
    expect(rpc.mock.calls.map(c => c[0])).toEqual(["save_schedule_plan", "load_schedule_plan"]);
  });
  it("does not overwrite another window's different plan when autosave conflicts", async () => {
    const plan = { type: "month" as const, revision: 2, entries: [] };
    rpc.mockReturnValueOnce({ abortSignal: async () => ({ data: null, error: { code: "PT409" } }) });
    rpc.mockReturnValueOnce({ abortSignal: async () => ({ data: { ...plan, revision: 3, entries: [{ day: 1, start: 0, end: 1, tables: 2, variant: "nitro", limit: "50" }] }, error: null }) });
    await expect(savePersonalPlan(plan, "self")).rejects.toThrow("plan-conflict");
    expect(rpc).toHaveBeenCalledTimes(2);
  });
  it("offers only enabled, permitted and personally selected pairs", async () => {
    vi.mocked(loadScheduleAccess).mockResolvedValue([{ variant: "nitro", limit: "50" }, { variant: "nitro", limit: "100" }, { variant: "regular", limit: "100" }, { variant: "regular", limit: "250" }]);
    vi.mocked(loadMyPlays).mockResolvedValue([{ id: "p", roomId: "winamax", nick: "fixture", limits: [], kinds: ["nitro", "regular"], nitroLimits: ["50"], regularLimits: ["50", "100", "250"], nickHistory: [] }]);
    expect(await loadPlanPairs("self")).toEqual(["nitro:50", "regular:100"]);
  });
  it("does not expose a permissive palette when access lookup fails", async () => {
    vi.mocked(loadScheduleAccess).mockRejectedValueOnce(new Error("offline"));
    await expect(loadPlanPairs("self")).rejects.toThrow("offline");
  });
  it("persists before a failed transport and retries the same server receipt", async () => {
    rpc.mockReturnValue({ abortSignal: async () => { expect(pendingTemplate("self")?.operationId).toBe("op"); throw new Error("offline"); } });
    await expect(applyPersonalPlan(preview, "op", source)).rejects.toThrow("schedule-write-unknown");
    expect(pendingTemplate("another")).toBeNull();
    respond(5, null, 200);
    expect(await applyPersonalPlan(preview, "op", source)).toBe(5);
    expect(rpc).toHaveBeenLastCalledWith("apply_schedule_plan", { p_preview_id: "preview", p_operation_id: "op" });
    expect(pendingTemplate("self")).toBeNull();
  });
  it("definite conflict requires a new preview", async () => {
    respond(null, { code: "PT409", message: "schedule-conflict" }, 409);
    await expect(applyPersonalPlan(preview, "op", source)).rejects.toThrow("schedule-conflict");
    expect(pendingTemplate("self")).toBeNull();
  });
  it("permission failure on the first request differs from an unknown write", async () => {
    respond(null, { code: "42501", message: "forbidden" }, 403);
    await expect(applyPersonalPlan(preview, "op", source)).rejects.toThrow("forbidden");
    expect(pendingTemplate("self")).toBeNull();
  });
  it("lost authorization after a lost response does not claim rollback", async () => {
    respond(null, { code: "", message: "offline" }, 0);
    await expect(applyPersonalPlan(preview, "op", source)).rejects.toThrow("schedule-write-unknown");
    respond(null, { code: "42501", message: "forbidden" }, 403);
    await expect(applyPersonalPlan(preview, "op", source)).rejects.toThrow("schedule-write-unknown");
    expect(pendingTemplate("self")?.operationId).toBe("op");
  });
  it("preserves the server's next-month and empty-month restrictions", async () => {
    respond(null, { code: "PT422", message: "plan-month-not-next" }, 422);
    await expect(loadPlanMonthState("2027-03", source)).rejects.toThrow("plan-month-not-next");
    respond(null, { code: "PT409", message: "plan-month-has-marks" }, 409);
    await expect(applyPersonalPlan(preview, "op", source)).rejects.toThrow("plan-month-has-marks");
    expect(pendingTemplate("self")).toBeNull();
  });
  it("persists a clear operation before sending and retries its same receipt", async () => {
    const state = { month: "2027-01", token: "own-row-token", count: 3 };
    rpc.mockReturnValue({ abortSignal: async () => { expect(pendingPlanClear("self")?.state).toEqual(state); throw Error("lost response"); } });
    await expect(clearPlanMonth(state, "clear-op", source)).rejects.toThrow("schedule-write-unknown");
    expect(pendingPlanClear("another")).toBeNull();
    respond(null, { code: "42501", message: "forbidden" }, 403);
    await expect(clearPlanMonth(state, "clear-op", source)).rejects.toThrow("schedule-write-unknown");
    respond(3, null, 200);
    expect(await clearPlanMonth(state, "clear-op", source)).toBe(3);
    expect(rpc).toHaveBeenLastCalledWith("clear_plan_month", { p_month: "2027-01-01", p_token: state.token, p_operation_id: "clear-op" });
    expect(pendingPlanClear("self")).toBeNull();
  });
  it("a stale clear snapshot is a definite failure, never an automatic delete retry", async () => {
    respond(null, { code: "PT409", message: "schedule-conflict" }, 409);
    await expect(clearPlanMonth({ month: "2027-01", token: "old", count: 1 }, "clear-op", source)).rejects.toThrow("schedule-conflict");
    expect(pendingPlanClear("self")).toBeNull();
    expect(rpc).toHaveBeenCalledTimes(1);
  });
});


for (const action of ["apply", "clear"] as const) {
  const write = () => action === "apply" ? applyPersonalPlan(preview, "op", source)
    : clearPlanMonth({ month: "2027-01", token: "own", count: 3 }, "op", source);
  it(`${action} waits beyond a minute for the server response without resending`, async () => {
    vi.useFakeTimers();
    let signal!: AbortSignal;
    rpc.mockReturnValue({ abortSignal: (value: AbortSignal) => { signal = value;
      return new Promise(resolve => setTimeout(() => resolve({ data: 3, error: null, status: 200 }), 65000));
    } });
    const result = write();
    await vi.advanceTimersByTimeAsync(60000);
    expect(signal.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(5000);
    expect(await result).toBe(3);
    expect(rpc).toHaveBeenCalledTimes(1);
  });
  it(`${action} stops waiting at 70 seconds and preserves its receipt for recovery`, async () => {
    vi.useFakeTimers();
    rpc.mockReturnValue({ abortSignal: () => new Promise(() => {}) });
    const result = expect(write()).rejects.toThrow("schedule-write-unknown");
    await vi.advanceTimersByTimeAsync(70000);
    await result;
    expect((action === "apply" ? pendingTemplate("self") : pendingPlanClear("self"))?.operationId).toBe("op");
    expect(rpc).toHaveBeenCalledTimes(1);
  });
}
