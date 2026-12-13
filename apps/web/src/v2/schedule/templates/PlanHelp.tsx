import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { PlanStateSample } from "./PlanStateSample";
import type { PreviewKind } from "./presentation";

export function PlanHelp({ preview = false }: { preview?: boolean }) {
  const { t } = useTranslation();
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const close = (event: Event) => {
      if (event.type === "resize" || !panel.current?.contains(event.target as Node)) panel.current?.hidePopover();
    };
    window.addEventListener("resize", close);
    window.addEventListener("scroll", close, true);
    return () => { window.removeEventListener("resize", close); window.removeEventListener("scroll", close, true); };
  }, [open]);
  return <>
    <button ref={button} className="template-info" type="button" popoverTarget={id} aria-haspopup="dialog"
      aria-expanded={open} aria-controls={id} aria-label={t(preview ? "plans.help.previewTitle" : "plans.help.planTitle")}>i</button>
    <div ref={panel} id={id} role="dialog" aria-label={t(preview ? "plans.help.previewTitle" : "plans.help.planTitle")}
      popover="auto" className="template-help-popover" onToggle={event => {
        const node = event.currentTarget, shown = node.matches(":popover-open");
        setOpen(shown);
        if (!shown || !button.current) return;
        const anchor = button.current.getBoundingClientRect(), box = node.getBoundingClientRect();
        node.style.left = `${Math.max(8, Math.min(anchor.right - box.width, window.innerWidth - box.width - 8))}px`;
        node.style.top = `${Math.max(8, Math.min(anchor.bottom + 6, window.innerHeight - box.height - 8))}px`;
        node.querySelector<HTMLButtonElement>("button")?.focus();
      }}>
      <div className="template-help-head"><strong>{t(preview ? "plans.help.previewTitle" : "plans.help.planTitle")}</strong>
        <button type="button" aria-label={t("plans.help.close")} onClick={() => { panel.current?.hidePopover(); button.current?.focus(); }}>×</button></div>
      <ol>{(preview ? ["inspect", "confirm"] : ["paint", "erase", "save", "transfer", "emptyMonth"]).map(key => <li key={key}>{t(`plans.help.${key}`)}</li>)}</ol>
      <strong className="template-help-subtitle">{t("plans.help.appearance")}</strong>
      {!preview && <div className="template-help-state"><PlanStateSample kind="planned" /><div><b>{t("plans.states.planned")}</b><p>{t("plans.help.planned")}</p></div></div>}
      {(["add", "occupied", "skipped"] as PreviewKind[]).map(kind => <div className="template-help-state" key={kind}>
        <PlanStateSample kind={kind} legend /><div><b>{t(`plans.states.${kind}`)}</b><p>{t(`plans.help.${kind}`)}</p></div></div>)}
      <p className="template-help-note">{t("plans.help.colors")}</p>
      <p className="template-help-note">{t("plans.help.tables")}</p>
    </div>
  </>;
}

export function PlanLegend() {
  const { t } = useTranslation();
  return <div className="template-preview-box template-legend" role="group" aria-label={t("plans.legend")}>
    <strong className="template-box-title">{t("plans.legend")}</strong>
    {(["add", "occupied", "skipped"] as PreviewKind[]).map(kind => <span key={kind}><PlanStateSample kind={kind} legend />{t(`plans.states.${kind}`)}</span>)}
  </div>;
}
