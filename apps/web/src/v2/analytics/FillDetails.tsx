import { AnchoredTooltip, type AnchoredTooltipProps } from "../AnchoredTooltip";
import { useTranslation } from "react-i18next";
import { pctLabel } from "../../schedule/analytics";
import { fillRatio, type FillCount } from "../../schedule/fillReport";
import { fillStyle } from "./fillAppearance";
import styles from "./fillAnalytics.module.css";

export function FillDetails({ count, title, time, dates }: { count: FillCount; title: string; time: string; dates: number }) {
  const { t } = useTranslation();
  const ratio = fillRatio(count);
  return <div className={styles.detailCard} style={fillStyle(count)}>
    <div className={styles.detailHeading}><strong>{title}</strong><span>{time} · CET</span></div>
    <div className={styles.detailPercent}><b>{ratio === null ? "—" : pctLabel(ratio)}</b><span>{t(`schedule.fillReport.${ratio === null ? "closed" : ratio === 1 ? "fullyBooked" : "occupancy"}`)}</span></div>
    <div className={styles.progress} aria-hidden="true"><i /></div>
    <dl className={styles.detailNumbers}>
      <div><dt>{t("schedule.fillReport.taken")}</dt><dd>{count.taken}</dd></div>
      <div><dt>{t("schedule.fillReport.available")}</dt><dd>{count.seats - count.taken}</dd></div>
      <div><dt>{t("schedule.fillReport.capacity")}</dt><dd>{count.seats}</dd></div>
    </dl>
    {dates > 1 && <small>{t("schedule.fillReport.sampleDates", { count: dates })}</small>}
  </div>;
}

/** Preserve the analytics appearance while sharing the positioning mechanism. */
export function FillTooltip(props: Omit<AnchoredTooltipProps, "className">) {
  return <AnchoredTooltip {...props} className={styles.tooltip} />;
}
