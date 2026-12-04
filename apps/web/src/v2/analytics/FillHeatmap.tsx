import { useState } from "react";
import { useTranslation } from "react-i18next";
import { pctLabel } from "../../schedule/analytics";
import { fillRatio, halfHourSpan, type FillCount, type FillReport, type FillReportRow } from "../../schedule/fillReport";
import { weekdayShort } from "../../schedule/formatDate";
import { fillClass, fillStyle } from "./fillAppearance";
import styles from "./fillAnalytics.module.css";

export function FillHeatmap({ report, mode, onModeChange, day, onDayChange }: {
  report: FillReport; mode: "month" | "week"; onModeChange: (mode: "month" | "week") => void;
  day: number; onDayChange: (day: number) => void;
}) {
  const { t, i18n } = useTranslation();
  const [week, setWeek] = useState(0);
  const [half, setHalf] = useState(0);
  const rows = mode === "month" ? report.days : report.weekdays;
  const selected = Math.min(mode === "month" ? day : week, rows.length - 1);
  const chooseRow = (index: number) => mode === "month" ? onDayChange(index) : setWeek(index);
  const rowLabel = (row: FillReportRow) => `${mode === "month" ? `${String(row.day).padStart(2, "0")} ` : ""}${weekdayShort(row.weekday, i18n.language)}`;
  const percent = (count: FillCount) => fillRatio(count) === null ? t("schedule.fillReport.closed") : pctLabel(fillRatio(count)!);
  const detail = (row: FillReportRow, h: number) => t("schedule.fillReport.cellHint", {
    day: rowLabel(row), time: halfHourSpan(h), pct: percent(row.cells[h]), taken: row.cells[h].taken, seats: row.cells[h].seats,
  });
  return <section className={styles.map} aria-label={t("schedule.fillReport.map")}>
    <div className={styles.mapHeader}>
      <h3>{t("schedule.fillReport.map")}</h3>
      <div className={styles.mode} role="group" aria-label={t("schedule.fillReport.rows")}>
        <button type="button" aria-pressed={mode === "month"} onClick={() => onModeChange("month")}>{t("schedule.fillReport.monthDays")}</button>
        <button type="button" aria-pressed={mode === "week"} onClick={() => onModeChange("week")}>{t("schedule.fillReport.weekDays")}</button>
      </div>
      <span className={styles.caption}>{t("schedule.fillReport.halfHour")}</span>
    </div>
    <div className={styles.mapScroll}>
      <div className={styles.mapGrid}>
        <span className={styles.rowLabel}>{t("schedule.fillReport.day")}</span>
        {Array.from({ length: 12 }, (_, hour) => <span key={hour} className={styles.axis}>{String(hour * 2).padStart(2, "0")}:00</span>)}
        <span className={styles.rowTotal}>{t("schedule.fillReport.total")}</span>
        {rows.map((row, index) => <div className={styles.mapRow} key={index}>
          <span className={styles.rowLabel}>{rowLabel(row)}{mode === "week" && <small> ×{row.dates}</small>}</span>
          {row.cells.map((count, h) => <button type="button" key={h} data-fill-cell={`${index}:${h}`}
            className={`${styles.cell} ${fillClass(count)}`} style={fillStyle(count)}
            tabIndex={selected === index && half === h ? 0 : -1} aria-pressed={selected === index && half === h}
            aria-label={detail(row, h)} title={detail(row, h)}
            onClick={() => { chooseRow(index); setHalf(h); }}
            onKeyDown={event => {
              let r = index, next = h;
              if (event.key === "ArrowRight") next = Math.min(47, h + 1);
              else if (event.key === "ArrowLeft") next = Math.max(0, h - 1);
              else if (event.key === "ArrowDown") r = Math.min(rows.length - 1, index + 1);
              else if (event.key === "ArrowUp") r = Math.max(0, index - 1);
              else if (event.key === "Home") next = 0;
              else if (event.key === "End") next = 47;
              else return;
              event.preventDefault(); chooseRow(r); setHalf(next);
              event.currentTarget.closest(`.${styles.mapGrid}`)?.querySelector<HTMLButtonElement>(`[data-fill-cell="${r}:${next}"]`)?.focus();
            }} />)}
          <span className={styles.rowTotal}>{percent(row.total)}</span>
        </div>)}
      </div>
    </div>
    <div className={styles.legend}>
      {[0, 25, 50, 75, 100].map(value => <span key={value}><i className={`${styles.swatch} ${value === 100 ? styles.full : ""}`} style={fillStyle({ seats: 100, taken: value })} />{value}%</span>)}
      <span><i className={`${styles.swatch} ${styles.closed}`} />{t("schedule.fillReport.closed")}</span>
    </div>
    <div className={styles.inspect}>
      <label>{t("schedule.fillReport.day")}<select aria-label={t("schedule.fillReport.day")} value={selected} onChange={event => chooseRow(Number(event.target.value))}>
        {rows.map((row, index) => <option key={index} value={index}>{rowLabel(row)}</option>)}
      </select></label>
      <label>{t("schedule.fillReport.time")}<select aria-label={t("schedule.fillReport.time")} value={half} onChange={event => setHalf(Number(event.target.value))}>
        {Array.from({ length: 48 }, (_, h) => <option key={h} value={h}>{halfHourSpan(h)}</option>)}
      </select></label>
      <span className={styles.detail} role="status">{detail(rows[selected], half)}</span>
    </div>
  </section>;
}
