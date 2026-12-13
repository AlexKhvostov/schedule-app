import { describe, expect, it } from "vitest";
import { PlanAutosave } from "./autosave";
import { emptyPlan, type SchedulePlan } from "./model";

const entry = (day: number) => ({ day, start: 20, end: 24, variant: "nitro" as const, limit: "50", tables: 2 });
describe("personal plan autosave", () => {
  it("does not start a follow-up write after the owner or window is detached", async () => {
    let calls = 0;
    let release!: (plan: SchedulePlan) => void;
    const queue = new PlanAutosave(emptyPlan("week"), () => { calls++; return new Promise(resolve => { release = resolve; }); }, () => {});
    queue.replace({ ...queue.plan, entries: [entry(1)] });
    const pending = queue.flush();
    queue.replace({ ...queue.plan, entries: [entry(1), entry(2)] });
    queue.stop();
    release({ ...queue.plan, revision: 1 });
    await pending;
    expect(calls).toBe(1);
    await expect(queue.flush()).rejects.toThrow("plan-closed");
  });
  it("serializes edits made while saving and carries forward the server revision", async () => {
    const calls: SchedulePlan[] = [];
    let release!: (plan: SchedulePlan) => void;
    const queue = new PlanAutosave(emptyPlan("month"), plan => {
      calls.push(plan);
      return calls.length === 1 ? new Promise(resolve => { release = resolve; }) : Promise.resolve({ ...plan, revision: plan.revision + 1 });
    }, () => {});
    queue.replace({ ...queue.plan, entries: [entry(1)] });
    const first = queue.flush();
    queue.replace({ ...queue.plan, entries: [entry(1), entry(2)] });
    expect(queue.flush()).toBe(first);
    expect(calls).toHaveLength(1);
    release({ ...calls[0], revision: 1 });
    await first;
    expect(calls[1].revision).toBe(1);
    expect(calls[1].entries).toHaveLength(2);
    expect(queue.plan.revision).toBe(2);
    expect(queue.state).toBe("saved");
  });
  it("retains a failed draft and retries only when requested", async () => {
    let attempts = 0;
    const queue = new PlanAutosave(emptyPlan("week"), async plan => {
      if (++attempts === 1) throw Error("offline");
      return { ...plan, revision: 1 };
    }, () => {});
    queue.replace({ ...queue.plan, entries: [entry(3)] });
    await expect(queue.flush()).rejects.toThrow("offline");
    expect(queue.state).toBe("error");
    expect(queue.plan.entries).toEqual([entry(3)]);
    expect(attempts).toBe(1);
    await queue.flush();
    expect(queue.state).toBe("saved");
    expect(attempts).toBe(2);
  });
});
