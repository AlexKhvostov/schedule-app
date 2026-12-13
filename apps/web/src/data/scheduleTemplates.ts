import { getSupabase } from "./client";
import { isLiveData } from "./config";
import { requestWithDeadline } from "./readDeadline";
import { loadScheduleSettings } from "./scheduleSettings";
import { loadFillQueue } from "./fillQueue";
import { fillQueueOf, waitingForFill } from "../schedule/fillQueue";
import { readCet } from "../schedule/cet";
import { demoMonthPlan } from "../schedule/demoPlan";
import { LIMIT_OPTIONS, type VariantCapacityMap } from "../schedule/capacity";
import { commitDemoTemplate, demoScheduleToken, demoTemplateReceipt, loadDemoSchedule, withDemoScheduleLock } from "../schedule/demoScheduleStore";
import { buildPreview, emptyPlan, normalizePlan, previewFingerprint, selectPlanPairs, type FillMethod, type PlanPreview, type PlanType, type SchedulePlan } from "../schedule/templates/model";
import { loadMyPlays } from "./plays";
import { loadScheduleAccess } from "./scheduleAccess";
import { loadMembers } from "../schedule/members";
import { schedulePlayPairKeys } from "../schedule/playerScheduleLimits";
import type { Mark } from "../schedule/marks";
import { pendingTemplate, pendingTemplateKey as pendingKey, pendingPlanClear, pendingPlanClearKey } from "../schedule/templates/pending";
import { assertPlanMonth, demoPlanMonthState, type PlanMonthState } from "../schedule/templates/month";
import { isSelfSeat } from "../schedule/marks";

const key = (owner: string, type: PlanType) => `redparty.demo.plan.v1:${owner}:${type}`;
export type TemplateContext = { owner: string; self: Mark; capacity: VariantCapacityMap };
export async function loadPlanPairs(owner: string): Promise<string[]> {
  const settings = await loadScheduleSettings();
  const enabled = ["nitro", "regular"].flatMap(v => settings.filterLimits[v as "nitro" | "regular"].map(l => `${v}:${l}`));
  if (!isLiveData()) {
    const member = loadMembers().find(m => m.id === owner);
    const selected = schedulePlayPairKeys(member?.plays ?? []);
    if (!selected.size) for (const l of member?.limits ?? []) selected.add(`nitro:${l}`);
    return enabled.filter(p => selected.has(p));
  }
  const [access, plays] = await Promise.all([loadScheduleAccess(owner, true), loadMyPlays(owner, true)]);
  const rights = new Set(access.map(p => `${p.variant}:${p.limit}`));
  const selected = schedulePlayPairKeys(plays);
  return enabled.filter(p => rights.has(p) && selected.has(p));
}
export async function loadPersonalPlan(type: PlanType, owner: string): Promise<SchedulePlan> {
  if (isLiveData()) {
    const { data, error } = await requestWithDeadline(async signal => await getSupabase()!.rpc("load_schedule_plan", { p_type: type }).abortSignal(signal), 20000);
    if (error) throw new Error(error.message);
    return data as SchedulePlan;
  }
  const raw = localStorage.getItem(key(owner, type));
  if (!raw) return emptyPlan(type);
  const plan = JSON.parse(raw) as SchedulePlan;
  return { type, revision: plan.revision, entries: normalizePlan(type, plan.entries) };
}
export async function savePersonalPlan(plan: SchedulePlan, owner: string): Promise<SchedulePlan> {
  const entries = normalizePlan(plan.type, plan.entries);
  if (isLiveData()) {
    try {
      const { data, error } = await requestWithDeadline(async signal => await getSupabase()!.rpc("save_schedule_plan", {
        p_type: plan.type, p_revision: plan.revision, p_entries: entries,
      }).abortSignal(signal), 20000);
      if (error) throw new Error(["40001", "PT409"].includes(error.code) ? "plan-conflict" : error.message);
      return data as SchedulePlan;
    } catch (error) {
      // A lost response may have committed. Reconcile without overwriting a newer draft.
      try {
        const saved = await loadPersonalPlan(plan.type, owner);
        if (saved.revision > plan.revision && JSON.stringify(normalizePlan(saved.type, saved.entries)) === JSON.stringify(entries)) return saved;
      } catch { /* Keep the original write error and the local draft. */ }
      throw error;
    }
  }
  return withDemoScheduleLock(async () => {
    const old = await loadPersonalPlan(plan.type, owner);
    if (old.revision !== plan.revision) throw new Error("plan-conflict");
    const next = { ...plan, entries, revision: old.revision + 1 };
    localStorage.setItem(key(owner, plan.type), JSON.stringify(next));
    return next;
  });
}
async function demoContext(month: string, source: TemplateContext) {
  const year = +month.slice(0, 4), monthIndex = +month.slice(5) - 1;
  const settings = await loadScheduleSettings();
  const pairs = ["nitro", "regular"] as const;
  const allowedPairs = await loadPlanPairs(source.owner);
  const lockedPairs: string[] = [];
  if (settings.lockFillQueue) {
    const states = await Promise.all(["nitro", "regular", "both"].map(async q => [q, await loadFillQueue(`${month}-01`, q as "nitro" | "regular" | "both")] as const));
    for (const v of pairs) for (const l of LIMIT_OPTIONS) {
      const q = fillQueueOf(v, l), state = states.find(s => s[0] === q)?.[1];
      if (state && waitingForFill(state, source.self.memberId)) lockedPairs.push(`${v}:${l}`);
    }
  }
  const grids = Object.fromEntries(pairs.flatMap(v => LIMIT_OPTIONS.map(l => [`${v}:${l}`,
    loadDemoSchedule(year, monthIndex, v, l, () => demoMonthPlan(year, monthIndex, v, l))])));
  return { grids, capacity: source.capacity, self: source.self, now: readCet(), allowedPairs, lockedPairs, countTables: settings.countTables };
}
export async function previewPersonalPlan(plan: SchedulePlan, month: string, method: FillMethod, source: TemplateContext, selectedPairs?: string[]): Promise<PlanPreview> {
  if (isLiveData()) {
    const { data, error } = await requestWithDeadline(async signal => await getSupabase()!.rpc("preview_schedule_plan", {
      p_type: plan.type, p_revision: plan.revision, p_month: `${month}-01`, p_method: method, p_pairs: selectedPairs ?? null,
    }).abortSignal(signal), 20000);
    if (error) throw new Error(error.message);
    return data as PlanPreview;
  }
  assertPlanMonth(month, readCet());
  const saved = await loadPersonalPlan(plan.type, source.owner);
  if (saved.revision !== plan.revision) throw new Error("plan-conflict");
  const context = await demoContext(month, source);
  if (demoPlanMonthState(month, context.grids, source.self).count) throw new Error("plan-month-has-marks");
  const result = buildPreview(selectedPairs ? selectPlanPairs(saved, selectedPairs) : saved, month, method, context);
  result.selectedPairs = selectedPairs;
  result.id = crypto.randomUUID();
  return result;
}
export async function applyPersonalPlan(preview: PlanPreview, operationId: string, source: TemplateContext): Promise<number> {
  if (isLiveData()) {
    // Persist before sending. Reload/navigation can recover the same operation.
    const recovering = pendingTemplate(source.owner)?.operationId === operationId;
    sessionStorage.setItem(pendingKey, JSON.stringify({ owner: source.owner, preview, operationId }));
    let response;
    try {
      response = await requestWithDeadline(async signal => await getSupabase()!.rpc("apply_schedule_plan", {
        p_preview_id: preview.id, p_operation_id: operationId,
      }).abortSignal(signal), 70000);
    } catch {
      throw new Error("schedule-write-unknown");
    }
    const { data, error, status } = response;
    if (error && (status === 0 || status >= 500 || status === 408 || (recovering && [401, 403].includes(status)))) throw new Error("schedule-write-unknown");
    sessionStorage.removeItem(pendingKey);
    if (error) throw new Error(error.message?.startsWith("plan-month-") ? error.message : ["40001", "PT409", "23505", "40P01", "55P03"].includes(error.code) ? "schedule-conflict" : error.message);
    return Number(data);
  }
  if (typeof navigator === "undefined" || !navigator.locks) throw new Error("storage-lock-unavailable");
  return withDemoScheduleLock(async () => {
    const hash = preview.id;
    const receipt = demoTemplateReceipt(operationId, hash);
    if (receipt !== undefined) return receipt;
    assertPlanMonth(preview.month, readCet());
    const saved = await loadPersonalPlan(preview.type, source.owner);
    if (saved.revision !== preview.revision || Date.now() - preview.createdAt > 15 * 60000) throw new Error("schedule-conflict");
    const context = await demoContext(preview.month, source);
    if (demoPlanMonthState(preview.month, context.grids, source.self).count) throw new Error("plan-month-has-marks");
    const token = demoScheduleToken();
    const current = buildPreview(preview.selectedPairs ? selectPlanPairs(saved, preview.selectedPairs) : saved, preview.month, preview.method, context);
    if (preview.fingerprint !== previewFingerprint(context) || JSON.stringify(preview.cells) !== JSON.stringify(current.cells)) throw new Error("schedule-conflict");
    const additions = current.cells.filter(c => c.status === "add");
    for (const c of additions) context.grids[`${c.variant}:${c.limit}`][c.day - 1][c.half][c.level] = { ...source.self, tables: c.tables };
    return commitDemoTemplate(+preview.month.slice(0, 4), +preview.month.slice(5) - 1, context.grids, token, operationId, hash, additions.length);
  });
}

export async function loadPlanMonthState(month: string, source: TemplateContext): Promise<PlanMonthState> {
  if (isLiveData()) {
    const { data, error } = await requestWithDeadline(async signal => await getSupabase()!.rpc("load_plan_month_state", { p_month: `${month}-01` }).abortSignal(signal), 20000);
    if (error) throw new Error(error.message);
    return data as PlanMonthState;
  }
  assertPlanMonth(month, readCet());
  return demoPlanMonthState(month, (await demoContext(month, source)).grids, source.self);
}

/** Separate explicit action. A receipt and own-row token make retries safe. */
export async function clearPlanMonth(state: PlanMonthState, operationId: string, source: TemplateContext): Promise<number> {
  if (isLiveData()) {
    const recovering = pendingPlanClear(source.owner)?.operationId === operationId;
    sessionStorage.setItem(pendingPlanClearKey, JSON.stringify({ owner: source.owner, state, operationId }));
    let response;
    try {
      response = await requestWithDeadline(async signal => await getSupabase()!.rpc("clear_plan_month", {
        p_month: `${state.month}-01`, p_token: state.token, p_operation_id: operationId,
      }).abortSignal(signal), 70000);
    } catch { throw new Error("schedule-write-unknown"); }
    const { data, error, status } = response;
    if (error && (status === 0 || status >= 500 || status === 408 || recovering && [401, 403].includes(status))) throw new Error("schedule-write-unknown");
    sessionStorage.removeItem(pendingPlanClearKey);
    if (error) throw new Error(error.message?.startsWith("plan-month-") ? error.message : ["PT409", "40001", "40P01", "55P03"].includes(error.code) ? "schedule-conflict" : error.message);
    return Number(data);
  }
  if (typeof navigator === "undefined" || !navigator.locks) throw new Error("storage-lock-unavailable");
  return withDemoScheduleLock(async () => {
    const hash = `clear:${source.owner}:${state.month}:${state.token}`;
    const receipt = demoTemplateReceipt(operationId, hash);
    if (receipt !== undefined) return receipt;
    assertPlanMonth(state.month, readCet());
    const context = await demoContext(state.month, source), token = demoScheduleToken();
    const current = demoPlanMonthState(state.month, context.grids, source.self);
    if (current.token !== state.token) throw new Error("schedule-conflict");
    for (const grid of Object.values(context.grids)) for (const day of grid) for (const half of day) half.forEach((seat, i) => { if (isSelfSeat(seat, source.self)) half[i] = null; });
    return commitDemoTemplate(+state.month.slice(0, 4), +state.month.slice(5) - 1, context.grids, token, operationId, hash, current.count);
  });
}
