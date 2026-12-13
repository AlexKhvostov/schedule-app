import type { PlanCell, PlanStatus } from "../../../schedule/templates/model";

export type PreviewKind = "add" | "existing" | "occupied" | "skipped";
export function previewKind(status: PlanStatus): PreviewKind {
  return status === "add" || status === "existing" || status === "occupied" ? status : "skipped";
}

export function slotReason(status?: PlanStatus, cause?: PlanStatus) {
  return { kind: status ? previewKind(status) : "planned" as const,
    reason: cause && status === "whole" ? cause : status,
    whole: status === "whole",
    showOwners: status === "occupied" || status === "whole" && cause === "occupied" };
}

/** Keep real shifts even when a planned shift is skipped (e.g. tables differ). */
export function previewDisplayCells(cells: PlanCell[], actual: PlanCell[] = []) {
  const key = (c: PlanCell) => `${c.day}:${c.half}:${c.variant}:${c.limit}`;
  const recorded = new Set(actual.map(key));
  return [...actual, ...cells.filter(c => c.status !== "existing" || !recorded.has(key(c)))].map(c =>
    slotReason(c.status, c.cause).showOwners ? c : { ...c, owners: [] });
}
