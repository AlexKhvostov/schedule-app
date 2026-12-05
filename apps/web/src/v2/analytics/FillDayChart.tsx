import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { pctLabel } from "../../schedule/analytics";
import type { CetStamp } from "../../schedule/cet";
import { compareFillDays, type DayOrder, type DayScope } from "../../schedule/fillDays";
import { fillRatio, type FillReport } from "../../schedule/fillReport";
import { weekdayShort } from "../../schedule/formatDate";
import shared from "./fillAnalytics.module.css";
import styles from "./fillDayChart.module.css";

export function FillDayChart({ report, mode, onModeChange, day, onDayChange, year, monthIndex, today, scope, onScopeChange }: {
  report: FillReport; mode: "month" | "week"; onModeChange: (mode: "month" | "week") => void;
  day: number; onDayChange: (day: number) => void; year: number; monthIndex: number; today: CetStamp;
  scope: DayScope; onScopeChange: (scope: DayScope) => void;
}) {
  const { t, i18n } = useTranslation();
  const [order, setOrder] = useState<DayOrder>("calendar");
  const [week, setWeek] = useState<number | null>(null);
  const result = useMemo(() => compareFillDays(report, year, monthIndex, today, scope, mode, order), [report, year, monthIndex, today, scope, mode, order]);
  const selected = result.rows.find(row => row.key === (mode === "month" ? day + 1 : week)) ?? result.rows[0];
  const title = (key: number, weekday: number) => mode === "week"
    ? new Intl.DateTimeFormat(i18n.language, { weekday: "long", timeZone: "UTC" }).format(new Date(Date.UTC(2026, 10, 1 + weekday)))
    : new Intl.DateTimeFormat(i18n.language, { day: "numeric", month: "long", weekday: "short", timeZone: "UTC" }).format(new Date(Date.UTC(year, monthIndex, key)));
  const f = (key: string) => t(`schedule.fillReport.${key}`);
  const split = Math.ceil(result.rows.length / 2);
  const columns = mode === "month" ? [result.rows.slice(0, split), result.rows.slice(split)] : [result.rows];
  return <section className={`${shared.map} ${styles.panel}`} aria-label={f("daysTitle")}>
    <div className={styles.toolbar}>
    <div className={shared.mapHeader}>
      <h3>{f("daysTitle")}</h3>
      <div className={shared.mode} role="group" aria-label={f("rows")}>
        <button type="button" aria-pressed={mode === "week"} onClick={() => onModeChange("week")}>{f("weekDays")}</button>
        <button type="button" aria-pressed={mode === "month"} onClick={() => onModeChange("month")}>{f("monthDays")}</button>
      </div>
    </div>
    <div className={styles.controls}>
      <label>{f("period")}<select aria-label={f("period")} value={scope} onChange={event => onScopeChange(event.target.value as DayScope)}>
        <option value="completed">{f("completedDays")}</option><option value="month">{f("wholeMonth")}</option>
      </select></label>
      <label>{f("order")}<select aria-label={f("order")} value={order} onChange={event => setOrder(event.target.value as DayOrder)}>
        <option value="calendar">{f("calendarOrder")}</option><option value="asc">{f("weakestFirst")}</option><option value="desc">{f("strongestFirst")}</option>
      </select></label>
      <span className={styles.legend}><i />{f("average")}: <b>{result.average === null ? "—" : pctLabel(result.average)}</b></span>
    </div>
    </div>
    <p className={shared.caption}>{t("schedule.fillReport.includedDates", { count: result.dates })} · {scope === "completed" ? f("completedHint") : f("monthScope")}</p>
    {result.dates === 0 ? <p className={styles.empty} role="status">{f("noCompletedDays")}</p> : <>
      <div className={`${styles.columns} ${mode === "month" ? styles.month : ""}`} data-day-columns={mode === "month" ? 2 : 1}>
      {columns.map((rows, index) => <div className={styles.rows} key={index}>
        <div className={styles.axis} aria-hidden="true"><span /><div><span>0%</span><span>50%</span><span>100%</span></div><span /></div>
        {rows.map(row => {
          const ratio = fillRatio(row.total);
          return <button type="button" key={row.key} className={styles.row} data-day-bar={row.key} data-ratio={ratio ?? ""}
            aria-pressed={selected?.key === row.key} aria-label={`${title(row.key, row.weekday)}: ${!row.dates ? f("noDates") : ratio === null ? f("noCapacity") : pctLabel(ratio)}`}
            onClick={() => mode === "month" ? onDayChange(row.key - 1) : setWeek(row.key)}>
            <span className={styles.label}>{mode === "month" ? `${String(row.key).padStart(2, "0")} · ${weekdayShort(row.weekday, i18n.language)}` : title(row.key, row.weekday)}
              {mode === "week" && <small title={t("schedule.fillReport.includedDates", { count: row.dates })}>×{row.dates}</small>}</span>
            <span className={styles.track}><i className={ratio === 1 ? styles.full : undefined} style={{ width: `${(ratio ?? 0) * 100}%` }} />
              {ratio !== null && result.average !== null && <span className={styles.mean} style={{ left: `${result.average * 100}%` }} />}</span>
            <strong className={styles.value}>{ratio === null ? "—" : pctLabel(ratio)}</strong>
          </button>;
        })}
      </div>)}
      </div>
      {selected && <div className={styles.details} aria-live="polite">
        <div className={styles.detailTitle}><b>{title(selected.key, selected.weekday)}</b><span>{!selected.dates ? f("noDates") : selected.total.seats ? t("schedule.fillReport.includedDates", { count: selected.dates }) : f("noCapacity")}</span></div>
        <dl>{[["takenHours", selected.total.taken / 2], ["freeHours", (selected.total.seats - selected.total.taken) / 2], ["capacityHours", selected.total.seats / 2]].map(([key, value]) =>
          <div key={key}><dt>{f(String(key))}</dt><dd>{value.toLocaleString(i18n.language)}</dd></div>)}</dl>
      </div>}
    </>}
  </section>;
}
