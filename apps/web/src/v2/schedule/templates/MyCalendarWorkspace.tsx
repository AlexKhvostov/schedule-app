import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { CalendarSurface, type CalendarSurfaceProps } from "../../CalendarSurface";
import { PlanGrid } from "./PlanGrid";
import { PlanHelp, PlanLegend } from "./PlanHelp";
import { OwnMarksDialog } from "./OwnMarksDialog";
import { PlanWriteProgress } from "./PlanWriteProgress";
import { ApplyPlanDialog } from "./ApplyPlanDialog";
import { limitTone, type VariantCapacityMap } from "../../../schedule/capacity";
import { emptyPlan, paintPlan, pairKey, planTotals, previewCounts, type FillMethod, type PlanEntry, type PlanPreview, type PlanType, type SchedulePlan } from "../../../schedule/templates/model";
import { applyPersonalPlan, clearPlanMonth, loadPlanMonthState, loadPersonalPlan, loadPlanPairs, previewPersonalPlan, savePersonalPlan } from "../../../data/scheduleTemplates";
import { PlanAutosave, type PlanSaveState } from "../../../schedule/templates/autosave";
import { readPlanDraft, recoverPlanDraft, storePlanDraft } from "../../../schedule/templates/draft";
import { pendingPlanClear, pendingTemplate } from "../../../schedule/templates/pending";
import { nextPlanMonth, type PlanMonthState } from "../../../schedule/templates/month";
import { readCet } from "../../../schedule/cet";
import type { Mark } from "../../../schedule/marks";
import { monthTitle } from "../../../schedule/formatDate";
import "./templates.css";

type Props = CalendarSurfaceProps & { self: Mark; capacity: VariantCapacityMap; canWrite: boolean;
  onWriteState: (busy: boolean) => void; onApplied: (month: string) => void };

export function MyCalendarWorkspace(props: Props) {
  const { t, i18n } = useTranslation();
  const [pending] = useState(() => pendingTemplate(props.self.memberId || props.self.t));
  const [pendingClear] = useState(() => pendingPlanClear(props.self.memberId || props.self.t));
  const [tab, setTab] = useState<"fact" | PlanType>(pending?.preview.type || (pendingClear ? "month" : "fact"));
  const [ownMarks, setOwnMarks] = useState<PlanMonthState | null>(pendingClear?.state || null);
  const [clearUnknown, setClearUnknown] = useState(Boolean(pendingClear));
  const [clearError, setClearError] = useState("");
  const clearOperation = useRef<string | null>(pendingClear?.operationId || null);
  const [plan, setPlan] = useState<SchedulePlan>(emptyPlan("month"));
  const [dirty, setDirty] = useState(false);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [method, setMethod] = useState<FillMethod>("free");
  const [preview, setPreview] = useState<PlanPreview | null>(pending?.preview || null);
  const [confirmPreview, setConfirmPreview] = useState<PlanPreview | null>(null);
  const applyInFlight = useRef(false);
  const [applying, setApplying] = useState(false);
  const [unknown, setUnknown] = useState(Boolean(pending));
  const [conflict, setConflict] = useState(false);
  const [entry, setEntry] = useState<PlanEntry>({ day: 1, start: 20, end: 24, variant: "nitro", limit: "50", tables: props.self.tables || 2 });
  const [saveState, setSaveState] = useState<PlanSaveState>("saved");
  const autosave = useRef<PlanAutosave | null>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [availablePairs, setAvailablePairs] = useState<string[]>([]);
  const [selectedPairs, setSelectedPairs] = useState<string[] | null>(null);
  const generation = useRef(0);
  const operation = useRef<string | null>(pending?.operationId || null);
  const owner = props.self.memberId || props.self.t;
  const [month, setMonth] = useState(() => nextPlanMonth(readCet()));
  useEffect(() => { const timer = setInterval(() => setMonth(nextPlanMonth(readCet())), 30000); return () => clearInterval(timer); }, []);
  useEffect(() => { if (pendingClear) props.onWriteState(true); }, [pendingClear, props.onWriteState]);
  const targetMonth = preview?.month || month;
  const targetTitle = monthTitle(+targetMonth.slice(0, 4), +targetMonth.slice(5) - 1, i18n.language);
  const context = { owner, self: props.self, capacity: props.capacity };
  const source = useRef(context); source.current = context;
  const oldMonth = useRef(month);
  useEffect(() => {
    if (oldMonth.current !== month) {
      oldMonth.current = month;
      if (!unknown && !clearUnknown) { setPreview(null); setConflict(false); setOwnMarks(null); }
    }
  }, [month, unknown, clearUnknown, busy]);
  useEffect(() => {
    if (!dirty && !unknown && !clearUnknown && !busy) return;
    const guard = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [dirty, unknown, clearUnknown, busy]);
  useEffect(() => {
    if (tab === "fact") return;
    if (pending && unknown) { props.onWriteState(true); setError("unknown"); return; }
    const request = ++generation.current;
    let queue: PlanAutosave | null = null;
    setLoading(true); setPlan(emptyPlan(tab)); setError(""); setDirty(false); setPreview(null); setSaveState("saved"); autosave.current = null;
    setAvailablePairs([]); setSelectedPairs(null);
    void Promise.all([loadPersonalPlan(tab, owner), loadPlanPairs(owner)]).then(([next, pairs]) => {
      if (request !== generation.current) return;
      setPlan(next); setAvailablePairs(pairs);
      const recovered = recoverPlanDraft(next, readPlanDraft(owner, tab));
      queue = new PlanAutosave(recovered.plan, value => savePersonalPlan(value, owner), (value, state) => {
        if (request !== generation.current) return;
        storePlanDraft(owner, state === "saved" ? null : value, value.type);
        setPlan(value); setSaveState(state); setDirty(state !== "saved");
      });
      autosave.current = queue;
      if (recovered.restored) {
        queue.replace(recovered.plan);
        setNotice(t("plans.draftRestored"));
        if (recovered.conflict) { setSaveState("error"); setError("planConflict"); }
        else saveTimer.current = setTimeout(() => { void queue?.flush().catch(e => { if (request === generation.current) setError(message(e)); }); }, 250);
      } else storePlanDraft(owner, null, tab);
      setEntry(current => {
        if (pairs.includes(pairKey(current)) || !pairs.length) return current;
        const [variant, limit] = pairs[0].split(":");
        return { ...current, variant: variant as PlanEntry["variant"], limit };
      });
    })
      .catch(() => { if (request === generation.current) setError("unavailable"); })
      .finally(() => { if (request === generation.current) setLoading(false); });
    return () => {
      generation.current++;
      if (saveTimer.current) clearTimeout(saveTimer.current);
      queue?.stop();
      if (autosave.current === queue) autosave.current = null;
    };
  // Pending writes must be resolved before loading a new draft.
  }, [tab, owner]);
  const message = (cause: unknown) => {
    const text = cause instanceof Error ? cause.message : "";
    return text.includes("plan-month-not-next") ? "nextMonth" : text.includes("plan-conflict") ? "planConflict" : text.includes("schedule-conflict") ? "conflict" : "unavailable";
  };
  const persist = async () => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    return autosave.current ? await autosave.current.flush() : plan;
  };
  const retrySave = async () => {
    if (busy) return;
    const overwrite = error === "planConflict";
    setBusy(true); setError("");
    try {
      if (overwrite && autosave.current) {
        const saved = await loadPersonalPlan(autosave.current.plan.type, owner);
        autosave.current.plan = { ...autosave.current.plan, revision: saved.revision };
      }
      await persist();
    } catch (e) { setError(message(e)); }
    finally { setBusy(false); }
  };
  const updatePlan = (next: SchedulePlan) => {
    autosave.current?.replace(next);
    setError(""); setNotice("");
    if (saveTimer.current) clearTimeout(saveTimer.current);
    const request = generation.current;
    saveTimer.current = setTimeout(() => { void persist().catch(e => { if (request === generation.current) setError(message(e)); }); }, 250);
  };
  const changeTab = async (next: typeof tab) => {
    if (busy || unknown || clearUnknown || next === tab) return;
    setBusy(true);
    try {
      await persist();
      generation.current++; setTab(next); setPreview(null); setError(""); setNotice(""); setConflict(false);
    } catch (e) { setError(message(e)); }
    finally { setBusy(false); }
  };
  const makePreview = async (nextMethod = method) => {
    const request = generation.current;
    setBusy(true); setError(""); setNotice(""); setConflict(false);
    try {
      const saved = await persist();
      if (request !== generation.current) return;
      setPlan(saved); setDirty(false);
      const state = await loadPlanMonthState(month, source.current);
      if (request !== generation.current || month !== oldMonth.current) return;
      if (state.count) { setOwnMarks(state); setClearError(""); clearOperation.current = null; setPreview(null); return; }
      const next = await previewPersonalPlan(saved, month, nextMethod, source.current, preview?.selectedPairs ?? transferPairs);
      if (request !== generation.current || month !== oldMonth.current) return;
      setPreview(next); operation.current = null;
    } catch (e) {
      if (request === generation.current) {
        setPreview(null);
        if (e instanceof Error && e.message === "plan-month-has-marks") {
          try { const state = await loadPlanMonthState(month, source.current); setOwnMarks(state); setClearError(""); clearOperation.current = null; }
          catch (cause) { setError(message(cause)); }
        } else setError(message(e));
      }
    }
    finally { if (request === generation.current) setBusy(false); }
  };
  const apply = async (confirmed = preview) => {
    if (!preview || busy || applyInFlight.current || (!unknown && (!props.canWrite || confirmed !== preview || confirmed !== confirmPreview))) return;
    applyInFlight.current = true; setApplying(true); setConfirmPreview(null);
    setBusy(true); setError(""); props.onWriteState(true);
    operation.current ??= crypto.randomUUID();
    try {
      const added = await applyPersonalPlan(preview, operation.current, source.current);
      setUnknown(false); setPreview(null); setTab("fact"); setNotice(t("plans.applied", { count: added, hours: previewCounts(preview.cells).hours }));
      props.onWriteState(false); props.onApplied(preview.month);
    } catch (e) {
      if (e instanceof Error && e.message === "schedule-write-unknown") { setUnknown(true); setError("unknown"); }
      else {
        setUnknown(false); props.onWriteState(false);
        if (e instanceof Error && e.message === "plan-month-has-marks") {
          setPreview(null); setConflict(false);
          try { setOwnMarks(await loadPlanMonthState(preview.month, source.current)); setClearError(""); clearOperation.current = null; }
          catch (cause) { setError(message(cause)); }
        } else { setError(message(e)); setConflict(true); }
      }
    } finally { applyInFlight.current = false; setApplying(false); setBusy(false); }
  };
  const clearOwnMarks = async () => {
    if (!ownMarks || busy) return;
    setBusy(true); setClearError(""); props.onWriteState(true);
    clearOperation.current ??= crypto.randomUUID();
    try {
      const removed = await clearPlanMonth(ownMarks, clearOperation.current, source.current);
      setClearUnknown(false); setOwnMarks(null); setPreview(null); setConflict(false); setError("");
      setNotice(t("plans.ownMarks.cleared", { count: removed }));
      props.onWriteState(false); props.onApplied(ownMarks.month);
    } catch (cause) {
      if (cause instanceof Error && cause.message === "schedule-write-unknown") { setClearUnknown(true); setClearError("clearUnknown"); }
      else {
        setClearUnknown(false); props.onWriteState(false);
        clearOperation.current = null;
        try { setOwnMarks(await loadPlanMonthState(ownMarks.month, source.current)); }
        catch { /* Keep the original month visible. The server still enforces the boundary. */ }
        setClearError(message(cause) === "conflict" ? "clearConflict" : message(cause));
      }
    } finally { setBusy(false); }
  };
  const counts = preview ? previewCounts(preview.cells) : null;
  const totals = planTotals(plan.entries);
  const close = async () => {
    if (busy || unknown || clearUnknown) return;
    setBusy(true);
    try { await persist(); props.onClose(); }
    catch (e) { setError(message(e)); }
    finally { setBusy(false); }
  };
  const select = (day: number, start: number, end: number, drag: boolean) => {
    if (busy || loading || preview || !availablePairs.includes(pairKey(entry))) return;
    const current = autosave.current?.plan ?? plan;
    const existing = current.entries.find(e => pairKey(e) === pairKey(entry) && e.day === day && e.start <= start && e.end > start);
    const erase = !drag && existing && pairKey(existing) === pairKey(entry) && existing.tables === entry.tables;
    try { updatePlan(paintPlan(current, { ...entry, day, start, end }, Boolean(erase))); }
    catch { setError("invalid"); }
  };
  const planPairs = [...new Set(plan.entries.map(pairKey))];
  const transferPairs = selectedPairs === null ? planPairs : planPairs.filter(p => selectedPairs.includes(p));
  const visibleEntries = plan.entries.filter(e => transferPairs.includes(pairKey(e)));
  const pairLabel = (key: string) => `${key.startsWith("nitro:") ? "N" : "E"}${key.split(":")[1]}`;
  const pairButton = (key: string, active: boolean, onClick: () => void, disabled = false) => <button key={key} type="button"
    className={`template-pair${active ? " is-selected" : ""}`} aria-pressed={active} disabled={disabled} onClick={onClick}>
    <i style={{ background: limitTone(key.split(":")[1]) }} />{pairLabel(key)}{active && <span aria-hidden="true">✓</span>}</button>;
  const nav = <>
    <div className="template-tabs" role="tablist" aria-label={t("plans.tabs")}>
      {(["fact", "month", "week"] as const).map(value => <button key={value} role="tab" aria-selected={tab === value} className={`v2-ctrl${tab === value ? " is-active" : ""}`} disabled={busy || unknown || clearUnknown} onClick={() => changeTab(value)}>{t(`plans.${value}`)}</button>)}
    </div>
    {notice && <div className="template-notice" role="status">{notice}</div>}
  </>;
  const content = tab === "fact" ? undefined : <div className="template-content">
    {preview && <div className="template-preview-banner"><strong>{t("plans.previewTitle")} · {t("plans.notSaved")}</strong><span>{targetTitle}</span><PlanHelp preview /></div>}
    {loading ? <p className="template-detail" role="status">{t("plans.loading")}</p> : <>
      {!preview && <div className="template-brush" role="group" aria-label={t("plans.shiftSettings")}>
        <div className="template-pairs" role="group" aria-label={t("plans.paintPair")}>
          {availablePairs.map(key => pairButton(key, pairKey(entry) === key, () => { const [variant, limit] = key.split(":"); setEntry({ ...entry, variant: variant as PlanEntry["variant"], limit }); }, busy))}
          {!availablePairs.length && <span>{t("plans.noPairs")}</span>}
        </div>
        <PlanHelp />
        <label className="template-tables">{t("plans.tables")}<input type="number" min={1} max={30} disabled={busy} value={entry.tables} onChange={e => setEntry({ ...entry, tables: +e.target.value })} /></label>
      </div>}
      <PlanGrid days={preview ? new Date(+preview.month.slice(0, 4), +preview.month.slice(5), 0).getDate() : tab === "week" ? 7 : 31}
        weekly={!preview && tab === "week"} month={preview?.month} entries={visibleEntries} cells={preview?.cells} actual={preview?.actual}
        brushPair={pairKey(entry)} brushLabel={pairLabel(pairKey(entry))} brushTone={limitTone(entry.limit)} onSelect={preview || busy ? undefined : select} />
      {preview ? <><div className="template-preview-summary"><PlanLegend />
        <div className="template-preview-box template-totals" role="group" aria-label={t("plans.statistics")}><strong className="template-box-title">{t("plans.statistics")}</strong><strong>{t("plans.addCount", { count: counts!.added, hours: counts!.hours })}</strong><span>{t("plans.skippedCount", { count: counts!.skipped })}</span></div></div>
        {preview.missingDays.length > 0 && <div className="template-detail">{t("plans.missingDays", { days: preview.missingDays.join(", ") })}</div>}</>
        : <div className="template-summary"><span title={t("plans.tableHours", totals)}>{t("plans.summary", { ...totals, tables: totals.minTables === totals.maxTables ? totals.minTables : `${totals.minTables}–${totals.maxTables}` })}</span><span className={`template-save-state is-${saveState}`} role="status">{t(`plans.autosave.${saveState}`)}</span></div>}
    </>}
    {error && <div className="template-error" role="alert">{t(`plans.errors.${error}`)}{saveState === "error" && <button className="v2-ctrl" onClick={() => void retrySave()}>{t(error === "planConflict" ? "plans.overwritePlan" : "plans.retrySave")}</button>}</div>}
    {applying && <PlanWriteProgress />}
    <div className="template-transfer" aria-busy={applying}>
      <div className="template-transfer-options">
        <fieldset className="template-pair-filter" disabled={busy || unknown || Boolean(preview)}><legend>{t("plans.transferPairs")}</legend>
          <div className="template-pairs" role="group" aria-label={t("plans.transferPairs")}>
            {(preview?.selectedPairs ?? planPairs).map(key => <label key={key} className="template-check"><input type="checkbox" checked={preview ? true : transferPairs.includes(key)} onChange={() => setSelectedPairs(transferPairs.includes(key) ? transferPairs.filter(p => p !== key) : [...transferPairs, key])} /><i style={{ background: limitTone(key.split(":")[1]) }} />{pairLabel(key)}</label>)}
            {!planPairs.length && !preview && <span>{t("plans.emptyPlan")}</span>}
          </div>
        </fieldset>
        <fieldset className="template-method" disabled={busy || unknown}><legend>{t("plans.method")}</legend>
          {(["whole", "free"] as const).map(value => <label className="template-check" key={value}><input type="radio" name="plan-method" value={value} checked={method === value} onChange={() => { setMethod(value); if (preview) void makePreview(value); }} />{t(`plans.${value === "free" ? "withBreaks" : "whole"}`)}</label>)}
        </fieldset>
      </div>
      <div className="template-actions"><span className="template-target" title={t("plans.onlyNextMonth")}>{targetTitle}</span>
        {!preview ? <button className="v2-ctrl template-primary" disabled={loading || busy || !transferPairs.length} onClick={() => void makePreview()}>{t("plans.applyPlan")}</button>
          : <><button className="v2-ctrl" disabled={busy || unknown} onClick={() => { setPreview(null); setConflict(false); setError(""); }}>{t("plans.back")}</button>
            {conflict ? <button className="v2-ctrl template-primary" disabled={busy} onClick={() => void makePreview()}>{t("plans.refresh")}</button>
              : <button className="v2-ctrl template-primary" disabled={busy || (!unknown && (!counts?.added || !props.canWrite))} onClick={() => { if (unknown) void apply(); else setConfirmPreview(preview); }}>{t(busy ? "plans.saving" : unknown ? "plans.checkSave" : "plans.apply")}</button>}</>}
      </div>
    </div>
    {confirmPreview && confirmPreview === preview && !busy && !unknown && <ApplyPlanDialog preview={confirmPreview} onConfirm={() => void apply(confirmPreview)} onClose={() => setConfirmPreview(null)} />}
    {ownMarks && <OwnMarksDialog state={ownMarks} busy={busy} unknown={clearUnknown} error={clearError} onClear={() => void clearOwnMarks()} onClose={() => { setOwnMarks(null); setClearError(""); }} />}
  </div>;
  return <CalendarSurface {...props} title={tab === "fact" ? props.title : targetTitle} onClose={close} navigation={nav} content={content} workspaceMode={tab !== "fact"} />;
}
