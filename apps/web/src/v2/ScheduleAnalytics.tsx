import { memo, useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { pctLabel } from "../schedule/analytics";
import { type VariantCapacityMap } from "../schedule/capacity";
import { buildFillReport, fillRatio, type FillCount } from "../schedule/fillReport";
import { monthTitle, weekdayShort } from "../schedule/formatDate";
import { FillByHourChart } from "./FillByHourChart";
import { FillDayChart } from "./analytics/FillDayChart";
import { readCet } from "../schedule/cet";
import type { DayScope } from "../schedule/fillDays";
import { fillCellLabel, fillClass, fillStyle } from "./analytics/fillAppearance";
import { PairLabel } from "./PairLabel";
import { V2Float } from "./V2Float";
import type { VariantGridItem } from "./variantSchedule";
import styles from "./analytics/fillAnalytics.module.css";

const PAIR_KEY = "v2-fill-analytics-pair";
function rememberedPair() {
  try { return localStorage.getItem(PAIR_KEY) ?? ""; } catch { return ""; }
}
export type ScheduleAnalyticsProps = {
  open: boolean; items: readonly VariantGridItem[]; capacity: VariantCapacityMap;
  year: number; monthIndex: number; loading: boolean; failed: boolean; stale?: boolean;
  x: number; y: number; z: number;
  onMove: (x: number, y: number) => void; onFocus: () => void; onClose: () => void;
};

/** This boundary unmounts all hooks/aggregates when closed, including during hidden updates. */
export function ScheduleAnalytics({ open, ...props }: ScheduleAnalyticsProps) {
  return open ? <AnalyticsWindow {...props} /> : null;
}

function AnalyticsWindow(props: Omit<ScheduleAnalyticsProps, "open">) {
  const { t, i18n } = useTranslation();
  const [selected, setSelected] = useState(rememberedPair);
  const id = useId();
  const active = props.items.find(item => item.key === selected) ?? props.items[0];
  const choose = (key: string) => {
    setSelected(key);
    try { localStorage.setItem(PAIR_KEY, key); } catch { /* Preferences are optional. */ }
  };
  return <V2Float title={t("schedule.analyticsTitle")} x={props.x} y={props.y} width={1040}
    z={props.z} compact role="dialog" className={styles.window}
    onMove={props.onMove} onFocus={props.onFocus} onClose={props.onClose}>
    <div className={`v2-analytics ${styles.root}`}>
      <div className={styles.header}>
        <div className={styles.topline}>
          <strong>{monthTitle(props.year, props.monthIndex, i18n.language)}</strong>
          <span>{t("schedule.fillReport.monthScope")}</span>
        </div>
        {props.items.length > 1 ? <div className={styles.tabs} role="tablist" aria-label={t("schedule.fillReport.pairs")}>
          {props.items.map((item, index) => <button key={item.key} type="button" role="tab"
            id={`${id}-tab-${index}`} aria-selected={item.key === active?.key} aria-controls={`${id}-panel`}
            tabIndex={item.key === active?.key ? 0 : -1} onClick={() => choose(item.key)}
            onKeyDown={event => {
              const next = event.key === "ArrowRight" ? (index + 1) % props.items.length
                : event.key === "ArrowLeft" ? (index + props.items.length - 1) % props.items.length
                : event.key === "Home" ? 0 : event.key === "End" ? props.items.length - 1 : -1;
              if (next < 0) return;
              event.preventDefault(); choose(props.items[next].key);
              document.getElementById(`${id}-tab-${next}`)?.focus();
            }}><PairLabel label={item.label} /></button>)}
        </div> : active ? <div className={styles.singlePair}><PairLabel label={active.label} /></div> : null}
      </div>
      {props.stale && !props.loading && !props.failed && <p className={styles.notice} role="status">{t("schedule.fillReport.stale")}</p>}
      <div id={`${id}-panel`} role={props.items.length > 1 ? "tabpanel" : undefined}
        aria-labelledby={props.items.length > 1 ? `${id}-tab-${props.items.indexOf(active)}` : undefined}>
        {props.loading ? <p role="status">{t("schedule.loading")}</p>
          : props.failed ? <p role="alert">{t("schedule.fillReport.failed")}</p>
          : active ? <ActiveReport item={active} capacity={props.capacity[active.variant]} year={props.year} monthIndex={props.monthIndex} />
          : <p>{t("schedule.fillReport.empty")}</p>}
      </div>
    </div>
  </V2Float>;
}

const ActiveReport = memo(function ActiveReport({ item, capacity, year, monthIndex }: {
  item: VariantGridItem; capacity: VariantCapacityMap["nitro"]; year: number; monthIndex: number;
}) {
  const { t, i18n } = useTranslation();
  const report = useMemo(() => buildFillReport(item.grid, year, monthIndex, item.limit, capacity), [item.grid, item.limit, capacity, year, monthIndex]);
  const cols = useMemo(() => report.hours.map(count => fillRatio(count) ?? 0), [report]);
  const [mode, setMode] = useState<"month" | "week">("week");
  const [day, setDay] = useState(0);
  const [scope, setScope] = useState<DayScope>("month");
  const [today] = useState(readCet);
  const label = (count: FillCount) => count.seats ? pctLabel(count.taken / count.seats) : t("schedule.fillReport.closed");
  const weekdays = [1, 2, 3, 4, 5, 6, 0];
  return <div className={styles.report} data-fill-pair={item.key}>
    <div className={styles.overview}>
      <div className={styles.hourPanel}>
        <FillByHourChart limit={item.limit} label={item.label} heading={t("schedule.fillByHour")}
          cols={cols} fill={{ ...report.total, pct: fillRatio(report.total) ?? 0 }} />
        <div className={styles.summary}>
          <div><span>{t("schedule.fillReport.monthOccupancy")}</span><b>{label(report.total)}</b></div>
          <div><span>{t("schedule.fillReport.takenHours")}</span><b>{(report.total.taken / 2).toLocaleString(i18n.language)}</b></div>
          <div><span>{t("schedule.fillReport.freeHours")}</span><b>{((report.total.seats - report.total.taken) / 2).toLocaleString(i18n.language)}</b></div>
          <div className={styles.summaryTrack} style={fillStyle(report.total)}><div className={styles.progress} aria-hidden="true"><i /></div></div>
        </div>
        <p className={styles.caption}>{t("schedule.fillReport.hourHint")}</p>
      </div>
      <section className={styles.calendar} aria-label={t("schedule.fillReport.calendar")}>
        <h3>{t("schedule.fillReport.calendar")}</h3>
        <p className={styles.caption}>{t("schedule.fillReport.calendarHint")}</p>
        <div className={styles.calendarGrid}>
          {weekdays.map(w => <span key={`w${w}`} className={styles.weekday}>{weekdayShort(w, i18n.language)}</span>)}
          {Array.from({ length: (report.days[0].weekday + 6) % 7 }, (_, index) => <span key={`blank${index}`} />)}
          {report.days.map(row => <button type="button" key={row.day} className={`${styles.calendarDay} ${fillClass(row.total)}`}
            style={fillStyle(row.total)} aria-pressed={mode === "month" && day === row.day - 1}
            aria-label={t("schedule.fillReport.dayHint", { day: row.day, pct: label(row.total), taken: row.total.taken, seats: row.total.seats })}
            onClick={() => { setMode("month"); setScope("month"); setDay(row.day - 1); }}>
            <span className={styles.date}>{row.day}</span><small className={styles.dayPercent}>{row.total.seats ? `${fillRatio(row.total) === 1 ? "100" : fillCellLabel(row.total)}%` : "—"}</small>
            <span className={styles.dayBar} aria-hidden="true"><i /></span>
          </button>)}
        </div>
      </section>
    </div>
    <FillDayChart key={`${item.key}:${year}:${monthIndex}`} report={report} mode={mode} onModeChange={setMode} day={day} onDayChange={setDay} year={year} monthIndex={monthIndex} today={today} scope={scope} onScopeChange={setScope} />
    {report.outsideCapacity > 0 && <p className={styles.notice}>{t("schedule.fillReport.outside", { count: report.outsideCapacity })}</p>}
    <p className={styles.caption}>{t("schedule.fillReport.note")}</p>
  </div>;
});
