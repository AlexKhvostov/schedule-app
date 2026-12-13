import type { SchedulePlan } from "./model";

export type PlanSaveState = "saved" | "pending" | "saving" | "error";

/** One writer per open plan. Edits made during a request use its new revision. */
export class PlanAutosave {
  private version = 0;
  private savedVersion = 0;
  private writing: Promise<SchedulePlan> | null = null;
  private stopped = false;
  state: PlanSaveState = "saved";

  constructor(public plan: SchedulePlan,
    private save: (plan: SchedulePlan) => Promise<SchedulePlan>,
    private changed: (plan: SchedulePlan, state: PlanSaveState) => void) {}

  replace(plan: SchedulePlan) {
    if (this.stopped) return;
    this.plan = { ...plan, revision: this.plan.revision };
    this.version++;
    this.publish(this.writing ? "saving" : "pending");
  }

  private publish(state: PlanSaveState) {
    this.state = state;
    this.changed(this.plan, state);
  }

  flush(): Promise<SchedulePlan> {
    if (this.stopped) return Promise.reject(new Error("plan-closed"));
    if (this.writing) return this.writing;
    if (this.version === this.savedVersion) return Promise.resolve(this.plan);
    this.publish("saving");
    this.writing = this.write().finally(() => { this.writing = null; });
    return this.writing;
  }

  stop() { this.stopped = true; }

  private async write() {
    try {
      while (!this.stopped && this.savedVersion !== this.version) {
        const version = this.version;
        const saved = await this.save(this.plan);
        this.plan = { ...this.plan, revision: saved.revision };
        this.savedVersion = version;
      }
      if (!this.stopped) this.publish("saved");
      return this.plan;
    } catch (error) {
      this.publish("error");
      throw error;
    }
  }
}
