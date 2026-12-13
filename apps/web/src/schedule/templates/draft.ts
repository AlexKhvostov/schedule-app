import { normalizePlan, type PlanType, type SchedulePlan } from "./model";

const key = (owner: string, type: PlanType) => `redparty.plan.draft.v1:${owner}:${type}`;

/** Per-tab, per-account recovery; never silently overwrite another server revision. */
export function readPlanDraft(owner: string, type: PlanType): SchedulePlan | null {
  try {
    const plan = JSON.parse(sessionStorage.getItem(key(owner, type)) || "null") as SchedulePlan | null;
    if (!plan || plan.type !== type || !Number.isInteger(plan.revision) || plan.revision < 0) return null;
    return { type, revision: plan.revision, entries: normalizePlan(type, plan.entries) };
  } catch { return null; }
}

export function storePlanDraft(owner: string, plan: SchedulePlan | null, type: PlanType) {
  try {
    if (plan) sessionStorage.setItem(key(owner, type), JSON.stringify(plan));
    else sessionStorage.removeItem(key(owner, type));
  } catch { /* Autosave/beforeunload still work if browser storage is unavailable. */ }
}

export function recoverPlanDraft(saved: SchedulePlan, draft: SchedulePlan | null) {
  if (!draft || JSON.stringify(normalizePlan(saved.type, saved.entries)) === JSON.stringify(draft.entries)) {
    return { plan: saved, restored: false, conflict: false };
  }
  return { plan: draft, restored: true, conflict: draft.revision !== saved.revision };
}
