import { useEffect, useId, useRef } from "react";
import { useTranslation } from "react-i18next";
import { monthTitle } from "../../../schedule/formatDate";
import { planConfirmation, type PlanPreview } from "../../../schedule/templates/model";

export function ApplyPlanDialog({ preview, onConfirm, onClose }: {
  preview: PlanPreview; onConfirm: () => void; onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const dialog = useRef<HTMLDialogElement>(null), title = useId(), description = useId();
  useEffect(() => { const node = dialog.current; node?.showModal(); return () => node?.close(); }, []);
  const summary = planConfirmation(preview.cells);
  const month = monthTitle(+preview.month.slice(0, 4), +preview.month.slice(5) - 1, i18n.language);
  const hours = (value: number) => new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 1 }).format(value);
  return <dialog ref={dialog} className="template-own-dialog template-apply-dialog" aria-labelledby={title} aria-describedby={description}
    onCancel={event => { event.preventDefault(); onClose(); }}>
    <strong id={title}>{t("plans.confirm.title")}</strong>
    <p className="template-confirm-month">{t("plans.confirm.month", { month })}</p>
    <p id={description}>{t("plans.confirm.explain")}</p>
    <div className="template-confirm-scroll"><table>
      <thead><tr><th>{t("plans.confirm.pair")}</th><th>{t("plans.confirm.slots")}</th><th>{t("plans.confirm.hours")}</th></tr></thead>
      <tbody>{summary.rows.map(row => <tr key={`${row.variant}:${row.limit}`}><th scope="row">{row.variant === "nitro" ? "N" : "E"}{row.limit}</th><td>{row.slots}</td><td>{hours(row.hours)}</td></tr>)}</tbody>
      <tfoot><tr><th scope="row">{t("plans.confirm.total")}</th><td>{summary.slots}</td><td>{hours(summary.hours)}</td></tr></tfoot>
    </table></div>
    <p className="template-confirm-note">{t("plans.confirm.note")}</p>
    <div className="template-dialog-actions">
      <button type="button" className="v2-ctrl" autoFocus onClick={onClose}>{t("plans.confirm.cancel")}</button>
      <button type="button" className="v2-ctrl template-primary" disabled={!summary.slots} onClick={onConfirm}>{t("plans.confirm.agree")}</button>
    </div>
  </dialog>;
}
