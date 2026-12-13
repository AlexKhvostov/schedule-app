import { useTranslation } from "react-i18next";

export function PlanWriteProgress({ clearing = false }: { clearing?: boolean }) {
  const { t } = useTranslation();
  return <div className="template-write-progress" role="status" aria-live="polite" aria-atomic="true">
    <span className="template-write-spinner" aria-hidden="true" />
    <div><strong>{t(clearing ? "plans.progress.clearing" : "plans.progress.saving")}</strong>
      <span>{t("plans.progress.wait")}</span></div>
  </div>;
}
