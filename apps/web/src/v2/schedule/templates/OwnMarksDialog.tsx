import { useEffect, useId, useRef } from "react";
import { useTranslation } from "react-i18next";
import type { PlanMonthState } from "../../../schedule/templates/month";
import { PlanWriteProgress } from "./PlanWriteProgress";
import { monthTitle } from "../../../schedule/formatDate";

export function OwnMarksDialog({ state, busy, unknown, error, onClear, onClose }: {
  state: PlanMonthState; busy: boolean; unknown: boolean; error: string;
  onClear: () => void; onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const dialog = useRef<HTMLDialogElement>(null), title = useId();
  useEffect(() => { const node = dialog.current; node?.showModal(); return () => node?.close(); }, []);
  const month = monthTitle(+state.month.slice(0, 4), +state.month.slice(5) - 1, i18n.language);
  return <dialog ref={dialog} className="template-own-dialog" aria-labelledby={title}
    onCancel={event => { event.preventDefault(); if (!busy && !unknown) onClose(); }}>
    <strong id={title}>{t("plans.ownMarks.title")}</strong>
    <p>{t("plans.ownMarks.found", { month, count: state.count })}</p>
    <p>{t("plans.ownMarks.explain")}</p>
    <p className="template-clear-warning">{t("plans.ownMarks.warning", { month })}</p>
    {(unknown || error) && <p className="template-clear-error" role="alert">{t(`plans.errors.${unknown ? "clearUnknown" : error}`)}</p>}
    {busy && <PlanWriteProgress clearing />}
    <div className="template-dialog-actions" aria-busy={busy}>
      <button type="button" className="v2-ctrl" disabled={busy || unknown} autoFocus onClick={onClose}>{t("plans.ownMarks.cancel")}</button>
      <button type="button" className="v2-ctrl template-clear-button" disabled={busy} onClick={onClear}>{t(busy ? "plans.ownMarks.clearing" : unknown ? "plans.ownMarks.check" : "plans.ownMarks.clear")}</button>
    </div>
  </dialog>;
}
