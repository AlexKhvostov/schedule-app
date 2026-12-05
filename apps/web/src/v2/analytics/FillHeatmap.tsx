import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { pctLabel } from "../../schedule/analytics";
import { fillRatio, halfHourSpan, type FillCount, type FillReport, type FillReportRow } from "../../schedule/fillReport";
import { weekdayShort } from "../../schedule/formatDate";
import { fillCellLabel, fillClass, fillStyle } from "./fillAppearance";
import { FillDetails, FillTooltip } from "./FillDetails";
import styles from "./fillAnalytics.module.css";

export function FillHeatmap({ report, mode, onModeChange, day, onDayChange, year, monthIndex }: {
  report: FillReport; mode: "month" | "week"; onModeChange: (mode: "month" | "week") => void;
  day: number; onDayChange: (day: number) => void; year: number; monthIndex: number;
}) {
  const { t, i18n } = useTranslation();
  const [week, setWeek] = useState(0);
  const [half, setHalf] = useState(0);
  const [tip, setTip] = useState<{ rowIndex: number; mode: "month" | "week"; half: number; anchor: HTMLElement } | null>(null);
  const tipId = useId();
  const hideTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const keepTip = useCallback(() => clearTimeout(hideTimer.current), []);
  const closeTip = useCallback(() => { clearTimeout(hideTimer.current); setTip(null); }, []);
  const leaveTip = () => { clearTimeout(hideTimer.current); hideTimer.current = setTimeout(closeTip, 120); };
  useEffect(() => () => clearTimeout(hideTimer.current), []);
  const showTip = (rowIndex: number, h: number, anchor: HTMLElement) => {
    keepTip(); setTip({ rowIndex, mode, half: h, anchor });
  };
  const rows = mode === "month" ? report.days : report.weekdays;
  const selected = Math.min(mode === "month" ? day : week, rows.length - 1);
  const chooseRow = (index: number) => mode === "month" ? onDayChange(index) : setWeek(index);
  const rowLabel = (row: FillReportRow) => `${mode === "month" ? `${String(row.day).padStart(2, "0")} ` : ""}${weekdayShort(row.weekday, i18n.language)}`;
  const fullDay = (row: FillReportRow) => mode === "week"
    ? new Intl.DateTimeFormat(i18n.language, { weekday: "long", timeZone: "UTC" }).format(new Date(Date.UTC(2026, 10, 1 + row.weekday)))
    : new Intl.DateTimeFormat(i18n.language, { day: "numeric", month: "long", weekday: "long", timeZone: "UTC" }).format(new Date(Date.UTC(year, monthIndex, row.day)));
  const percent = (count: FillCount) => fillRatio(count) === null ? t("schedule.fillReport.closed") : pctLabel(fillRatio(count)!);
  const detail = (row: FillReportRow, h: number) => t("schedule.fillReport.cellHint", {
    day: rowLabel(row), time: halfHourSpan(h), pct: percent(row.cells[h]), taken: row.cells[h].taken, seats: row.cells[h].seats,
  });
  const details = (row: FillReportRow, h: number) => <FillDetails count={row.cells[h]} title={fullDay(row)} time={halfHourSpan(h)} dates={row.dates} />;
  return <section className={styles.map} aria-label={t("schedule.fillReport.map")}
    onKeyDown={event => { if (event.key === "Escape" && tip) { event.preventDefault(); event.stopPropagation(); closeTip(); } }}>
    <div className={styles.mapHeader}>
      <div><h3>{t("schedule.fillReport.map")}</h3><p className={styles.caption}>{t("schedule.fillReport.halfHour")}</p></div>
      <div className={styles.mode} role="group" aria-label={t("schedule.fillReport.rows")}>
        <button type="button" aria-pressed={mode === "month"} onClick={() => { closeTip(); onModeChange("month"); }}>{t("schedule.fillReport.monthDays")}</button>
        <button type="button" aria-pressed={mode === "week"} onClick={() => { closeTip(); onModeChange("week"); }}>{t("schedule.fillReport.weekDays")}</button>
      </div>
    </div>
    <div className={styles.mapScroll}>
      <div className={styles.mapGrid}>
        <span className={styles.rowLabel}>{t("schedule.fillReport.day")}</span>
        {Array.from({ length: 24 }, (_, hour) => <span key={hour} data-fill-hour={hour} className={styles.axis}>{String(hour).padStart(2, "0")}:00</span>)}
        <span className={styles.totalHeading}>{t("schedule.fillReport.total")}</span>
        {rows.map((row, index) => <div className={styles.mapRow} key={index}>
          <span className={styles.rowLabel}>{rowLabel(row)}{mode === "week" && <small> ×{row.dates}</small>}</span>
          {row.cells.map((count, h) => <button type="button" key={h} data-fill-cell={`${index}:${h}`}
            className={`${styles.cell} ${fillClass(count)}`} style={fillStyle(count)}
            tabIndex={selected === index && half === h ? 0 : -1} aria-pressed={selected === index && half === h}
            aria-label={detail(row, h)} aria-describedby={tip?.anchor.dataset.fillCell === `${index}:${h}` ? tipId : undefined}
            onMouseEnter={event => showTip(index, h, event.currentTarget)} onMouseLeave={leaveTip}
            onFocus={event => showTip(index, h, event.currentTarget)} onBlur={leaveTip}
            onClick={event => { chooseRow(index); setHalf(h); showTip(index, h, event.currentTarget); }}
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
            }}><span aria-hidden="true">{count.seats > 0 && count.taken === 0 ? "" : fillCellLabel(count)}</span></button>)}
          <span className={`${styles.rowTotal} ${fillClass(row.total)}`} style={fillStyle(row.total)}
            aria-label={`${rowLabel(row)} · ${t("schedule.fillReport.total")}: ${percent(row.total)}`}>
            {row.total.seats ? percent(row.total) : "—"}
          </span>
        </div>)}
      </div>
    </div>
    <div className={styles.legend}>
      <div className={styles.colorScale}><div /><span>0%</span><span>50%</span><span>100%</span></div>
      <span><i className={`${styles.swatch} ${styles.full}`} aria-hidden="true">✓</i>{t("schedule.fillReport.complete")}</span>
      <span><i className={`${styles.swatch} ${styles.closed}`} />{t("schedule.fillReport.closed")}</span>
      <span className={styles.legendHint}>{t("schedule.fillReport.valuesHint")}</span>
    </div>
    <div className={styles.inspect}>
      <label>{t("schedule.fillReport.day")}<select aria-label={t("schedule.fillReport.day")} value={selected} onChange={event => chooseRow(Number(event.target.value))}>
        {rows.map((row, index) => <option key={index} value={index}>{rowLabel(row)}</option>)}
      </select></label>
      <label>{t("schedule.fillReport.time")}<select aria-label={t("schedule.fillReport.time")} value={half} onChange={event => setHalf(Number(event.target.value))}>
        {Array.from({ length: 48 }, (_, h) => <option key={h} value={h}>{halfHourSpan(h)}</option>)}
      </select></label>
      <div className={styles.selectedDetail} role="status" aria-atomic="true">{details(rows[selected], half)}</div>
    </div>
    {tip && tip.mode === mode && <FillTooltip id={tipId} anchor={tip.anchor} onClose={closeTip} onEnter={keepTip} onLeave={leaveTip}>{details(rows[tip.rowIndex], tip.half)}</FillTooltip>}
  </section>;
}
