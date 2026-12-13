import type { PlanPreview } from "./model";
import type { PlanMonthState } from "./month";

export const pendingTemplateKey = "redparty.template.pending.v1";
export function pendingTemplate(owner?: string) {
  if (typeof sessionStorage === "undefined") return null;
  try {
    const value = JSON.parse(sessionStorage.getItem(pendingTemplateKey) || "null") as { owner: string; preview: PlanPreview; operationId: string } | null;
    return value && (!owner || value.owner === owner) ? value : null;
  } catch { return null; }
}

export const pendingPlanClearKey = "redparty.template.clear.pending.v1";
export function pendingPlanClear(owner: string) {
  if (typeof sessionStorage === "undefined") return null;
  try {
    const value = JSON.parse(sessionStorage.getItem(pendingPlanClearKey) || "null") as { owner: string; state: PlanMonthState; operationId: string } | null;
    return value?.owner === owner ? value : null;
  } catch { return null; }
}
