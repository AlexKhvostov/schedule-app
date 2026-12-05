import { useLayoutEffect, useRef } from "react";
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

/** Mounted only while inspecting a cell. Native top layer avoids clipping by the scrollable map. */
export function FillTooltip({ id, anchor, children, onClose, onEnter, onLeave }: {
  id: string; anchor: HTMLElement; children: React.ReactNode;
  onClose: () => void; onEnter: () => void; onLeave: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const tip = ref.current;
    if (!tip) return;
    tip.showPopover();
    const box = tip.getBoundingClientRect(), cell = anchor.getBoundingClientRect();
    const margin = 8, gap = 8;
    tip.style.left = `${Math.max(margin, Math.min(cell.left + cell.width / 2 - box.width / 2, window.innerWidth - box.width - margin))}px`;
    const top = cell.top - box.height - gap >= margin ? cell.top - box.height - gap : cell.bottom + gap;
    tip.style.top = `${Math.max(margin, Math.min(top, window.innerHeight - box.height - margin))}px`;
    window.addEventListener("scroll", onClose, true);
    window.addEventListener("resize", onClose);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); onClose(); }
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      tip.hidePopover();
      window.removeEventListener("scroll", onClose, true);
      window.removeEventListener("resize", onClose);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [anchor, onClose]);
  return <div id={id} ref={ref} role="tooltip" popover="manual" className={styles.tooltip}
    onMouseEnter={onEnter} onMouseLeave={onLeave}>{children}</div>;
}
