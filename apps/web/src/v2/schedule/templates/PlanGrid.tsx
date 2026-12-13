import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { limitTone } from "../../../schedule/capacity";
import { hourBoundaries } from "../../myShifts";
import { calendarLanes, calendarLaneBand } from "../../calendarLanes";
import { AnchoredTooltip } from "../../AnchoredTooltip";
import { applyPlanInk, PlanStateSample } from "./PlanStateSample";
import { previewDisplayCells, slotReason } from "./presentation";
import { clockHalf, type PlanCell, type PlanEntry, type PlanStatus } from "../../../schedule/templates/model";

type Segment = { start: number; end: number; variant: string; limit: string; tables: number; status?: PlanStatus; owners?: string[]; cause?: PlanStatus };

type Props = { days: number; weekly?: boolean; month?: string; entries: PlanEntry[]; cells?: PlanCell[]; actual?: PlanCell[];
  brushPair?: string; brushLabel?: string; brushTone?: string;
  onSelect?: (day: number, start: number, end: number, drag: boolean) => void };
export function PlanGrid({ days, weekly, month, entries, cells, actual, brushPair, brushLabel, brushTone, onSelect }: Props) {
  const { t, i18n } = useTranslation();
  const pointer = useRef<{ day: number; half: number; type: string } | null>(null);
  const [detail, setDetail] = useState<string | null>(null);
  const [selection, setSelection] = useState<{ day: number; start: number; end: number } | null>(null);
  const isPreview = cells !== undefined;
  const tooltipId = useId();
  const [tip, setTip] = useState<{ anchor: HTMLElement; segment: Segment; day: number; point?: { x: number; y: number } } | null>(null);
  const cursor = useRef<{ x: number; y: number } | undefined>(undefined);
  const leaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const openTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closeTip = useCallback(() => { setTip(null); }, []);
  const keepTip = () => { if (leaveTimer.current) clearTimeout(leaveTimer.current); };
  const leaveTip = () => { keepTip(); if (openTimer.current) clearTimeout(openTimer.current); leaveTimer.current = setTimeout(closeTip, 150); };
  const showTip = (anchor: HTMLElement, segment: Segment, day: number, point?: { x: number; y: number }) => { keepTip(); if (!pointer.current) setTip({ anchor, segment, day, point }); };
  const hoverTip = (anchor: HTMLElement, segment: Segment, day: number) => {
    keepTip(); if (openTimer.current) clearTimeout(openTimer.current);
    if (!pointer.current) openTimer.current = setTimeout(() => showTip(anchor, segment, day, cursor.current), 300);
  };
  useEffect(() => { if (openTimer.current) clearTimeout(openTimer.current); setTip(null); }, [cells, actual, month, weekly, entries]);
  useEffect(() => () => { if (leaveTimer.current) clearTimeout(leaveTimer.current); if (openTimer.current) clearTimeout(openTimer.current); }, []);
  useEffect(() => {
    if (!tip) return;
    const outside = (event: PointerEvent) => { if (!tip.anchor.contains(event.target as Node) && !(event.target as Element).closest?.(".template-slot-tip")) closeTip(); };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [tip, closeTip]);
  const displayCells = cells ? previewDisplayCells(cells, actual) : undefined;
  const rows = Array.from({ length: days }, (_, index) => index + 1);
  const slot = (event: React.PointerEvent<HTMLElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return Math.max(0, Math.min(47, Math.floor((event.clientX - rect.left) / rect.width * 48)));
  };
  const labelDay = (day: number) => weekly ? t(`plans.days.${day}`) : month
    ? `${String(day).padStart(2, "0")} ${new Intl.DateTimeFormat(i18n.language, { weekday: "short", timeZone: "UTC" }).format(new Date(`${month}-${String(day).padStart(2, "0")}T12:00:00Z`))}` : String(day).padStart(2, "0");
  return <>
    <div className="template-grid-scroll">
      <div className="v2-mine-sheet template-grid">
        <div className="v2-mine-hours"><div className="v2-mine-date">{t("v2.day")}<small>CET</small></div>
          <div className="v2-mine-hours-grid">{Array.from({ length: 24 }, (_, h) => <span key={h} className={`v2-mine-hour${(h + 1) % 6 === 0 ? " is-major" : ""}`} style={{ gridColumn: "span 2" }}>{h}</span>)}</div>
        </div>
        {rows.map(day => {
          const weekday = month ? new Date(`${month}-${String(day).padStart(2, "0")}T12:00:00Z`).getUTCDay() : null;
          const dayEntries = entries.filter(e => e.day === day);
          const dayCells = displayCells?.filter(c => c.day === day).sort((a,b) => a.half-b.half || a.variant.localeCompare(b.variant) || a.limit.localeCompare(b.limit));
          const segments: Segment[] = [];
          if (dayCells) for (const cell of dayCells) {
            const prev = segments.find(s => s.end === cell.half && s.variant === cell.variant && s.limit === cell.limit && s.tables === cell.tables && s.status === cell.status && s.cause === cell.cause && JSON.stringify(s.owners) === JSON.stringify(cell.owners));
            if (prev && prev.end === cell.half && prev.variant === cell.variant && prev.limit === cell.limit && prev.tables === cell.tables
              && prev.status === cell.status && prev.cause === cell.cause && JSON.stringify(prev.owners) === JSON.stringify(cell.owners)) prev.end++;
            else segments.push({ start: cell.half, end: cell.half + 1, ...cell });
          }
          else segments.push(...dayEntries);
          const placed = calendarLanes(segments.map(segment => ({ ...segment, day, label: `${segment.variant}:${segment.limit}` })));
          const selectedEntry = (half: number) => dayEntries.find(e => `${e.variant}:${e.limit}` === brushPair && e.start <= half && e.end > half);
          return <div className={`v2-mine-row${weekly && day >= 6 || weekday === 0 || weekday === 6 ? " is-weekend" : ""}${month && day > 1 && weekday === 1 ? " is-week-start" : ""}`} key={day}>
            <div className="v2-mine-date">{labelDay(day)}</div>
            <div className="v2-mine-track" tabIndex={onSelect ? 0 : undefined} role={onSelect ? "group" : undefined}
              aria-label={onSelect ? `${labelDay(day)} · ${t("plans.keyboardPaint")}` : undefined}
              onBlur={() => { if (!pointer.current) setSelection(null); }}
              onKeyDown={onSelect ? event => {
                if (event.target !== event.currentTarget) return;
                const current = selection?.day === day ? selection.start : 0;
                if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) {
                  event.preventDefault();
                  const half = event.key === "Home" ? 0 : event.key === "End" ? 47 : Math.max(0, Math.min(47, current + (event.key === "ArrowRight" ? 1 : -1)));
                  setSelection({ day, start: half, end: half + 1 });
                } else if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  const existing = selectedEntry(current);
                  onSelect(day, existing?.start ?? current, existing?.end ?? current + 1, false);
                }
              } : undefined} onPointerDown={onSelect ? event => {
              if (event.button !== 0) return;
              keepTip(); if (openTimer.current) clearTimeout(openTimer.current); closeTip();
              pointer.current = { day, half: slot(event), type: event.pointerType };
              setSelection({ day, start: slot(event), end: slot(event) + 1 });
              event.currentTarget.setPointerCapture(event.pointerId);
            } : undefined} onPointerMove={onSelect ? event => {
              const from = pointer.current;
              if (!from || from.day !== day) return;
              const half = slot(event);
              setSelection({ day, start: Math.min(from.half, half), end: Math.max(from.half, half) + 1 });
            } : undefined} onPointerCancel={() => { pointer.current = null; setSelection(null); }} onPointerUp={onSelect ? event => {
              const from = pointer.current; pointer.current = null;
              setSelection(null);
              if (!from || from.day !== day) return;
              const end = slot(event), start = from.half;
              const selected = selectedEntry(start);
              if (start === end) onSelect(day, selected?.start ?? start, selected?.end ?? Math.min(48, start + 1), false);
              else onSelect(day, Math.min(start, end), Math.max(start, end) + 1, true);
            } : undefined}>
              {Array.from({ length: 24 }, (_, h) => <i key={h} className={`v2-mine-hcell${(h + 1) % 6 === 0 ? " is-major" : ""}`} style={{ gridColumn: "span 2" }} />)}
              {placed.map((segment, index) => {
                const band = calendarLaneBand(14, segment.lane, segment.lanes);
                const info = `${labelDay(day)} · ${clockHalf(segment.start)}–${clockHalf(segment.end)} CET · ${segment.variant === "nitro" ? "N" : "E"}${segment.limit} · ${t("plans.tableCount", { count: segment.tables })}${segment.status ? ` · ${t(`plans.status.${segment.status}`)}` : ""}${segment.cause ? `: ${t(`plans.status.${segment.cause}`)}` : ""}${slotReason(segment.status, segment.cause).showOwners && segment.owners?.length ? ` · ${segment.owners.join(", ")}` : ""}`;
                return <button type="button" key={index} className={`v2-mine-chip is-${segment.variant} template-chip${segment.end - segment.start < 3 ? " is-short" : ""} ${segment.status ? `status-${segment.status}` : ""}`}
                  ref={applyPlanInk} data-state={slotReason(segment.status, segment.cause).kind}
                  style={{ left: `${segment.start / 48 * 100}%`, width: `${(segment.end - segment.start) / 48 * 100}%`, backgroundColor: segment.status === "existing" ? "var(--plan-recorded)" : segment.status === "occupied" ? "var(--plan-occupied-fill)" : segment.status && segment.status !== "add" ? "transparent" : limitTone(segment.limit), top: 2 + band.top, height: band.height,
                    ...(segment.lanes > 1 ? { ["--plan-lane-font" as string]: `${Math.min(7, band.height)}px`, ["--plan-lane-line" as string]: `${band.height}px`, ["--plan-lane-tables" as string]: `${Math.min(6, band.height)}px`, ["--plan-chip-inset" as string]: "0px", outlineWidth: segment.status === "add" ? 1 : undefined, outlineOffset: segment.status === "add" ? -1 : undefined } : {}) }}
                  aria-label={info} aria-describedby={tip?.day === day && tip.segment.start === segment.start && tip.segment.variant === segment.variant && tip.segment.limit === segment.limit && tip.segment.status === segment.status ? tooltipId : undefined}
                  onFocus={event => { setDetail(info); showTip(event.currentTarget, segment, day); }} onBlur={leaveTip}
                  onMouseEnter={event => { cursor.current = { x: event.clientX, y: event.clientY }; setDetail(info); hoverTip(event.currentTarget, segment, day); }} onMouseLeave={leaveTip}
                  onMouseMove={event => { cursor.current = { x: event.clientX, y: event.clientY }; if (tip?.anchor === event.currentTarget) setTip({ ...tip, point: cursor.current }); }}
                  onClick={event => { setDetail(info); if (isPreview) showTip(event.currentTarget, segment, day, event.detail ? { x: event.clientX, y: event.clientY } : undefined); else if (event.detail === 0) { const chosen = selectedEntry(segment.start); onSelect?.(day, chosen?.start ?? segment.start, chosen?.end ?? segment.start + 1, false); } }}>
                  <span className="v2-chip-ticks" aria-hidden="true">{hourBoundaries(segment.start, segment.end).map(at => <i key={at} className="is-hour" style={{ left: `${(at - segment.start) / (segment.end - segment.start) * 100}%` }} />)}</span>
                  <span className="v2-chip-face">{segment.variant === "nitro" ? "N" : "E"}{segment.end - segment.start > 2 ? segment.limit : ""}</span>
                  <span className="template-chip-tables" aria-hidden="true">{segment.tables}</span>
                </button>;
              })}
              {selection?.day === day && <div className="template-selection" data-start={selection.start} data-end={selection.end} aria-hidden="true" style={{ left: `${selection.start / 48 * 100}%`, width: `${(selection.end - selection.start) / 48 * 100}%`, backgroundColor: brushTone }} />}
            </div>
          </div>;
        })}
      </div>
    </div>
    {tip && (() => {
      const { segment, day } = tip;
      const reason = slotReason(segment.status, segment.cause);
      const recordedTables = [...new Set((actual || []).filter(c => c.day === day && c.variant === segment.variant && c.limit === segment.limit && c.half >= segment.start && c.half < segment.end).map(c => c.tables))].join(", ");
      return <AnchoredTooltip id={tooltipId} anchor={tip.anchor} point={tip.point} className="template-slot-tip" onClose={closeTip} onEnter={keepTip} onLeave={leaveTip}>
        <div className="template-slot-title"><PlanStateSample kind={reason.kind} limit={segment.limit} variant={segment.variant} tables={segment.tables} /><strong>{t(`plans.states.${reason.kind}`)}</strong></div>
        <div className="template-slot-time">{labelDay(day)} · {clockHalf(segment.start)}–{clockHalf(segment.end)} CET/CEST</div>
        <div className="template-slot-pair">{segment.variant === "nitro" ? "N" : "E"}{segment.limit} · {t("plans.tableCount", { count: segment.tables })}</div>
        {reason.whole && <p>{t("plans.reasons.whole")}</p>}
        {(!reason.whole || reason.reason && reason.reason !== "whole") && <p>{reason.whole ? `${t("plans.help.cause")} ` : ""}{t(`plans.reasons.${reason.reason || "planned"}`)}</p>}
        {reason.showOwners && <p className="template-slot-owners"><b>{t("plans.help.occupiedBy")}</b> {segment.owners?.length ? segment.owners.join(", ") : t("plans.help.ownersUnavailable")}</p>}
        {reason.reason === "tables" && recordedTables && <p>{t("plans.help.recordedTables", { tables: recordedTables })}</p>}
      </AnchoredTooltip>;
    })()}
    <div className="sr-only" role="status">{selection ? `${brushLabel} · ${labelDay(selection.day)} · ${clockHalf(selection.start)}–${clockHalf(selection.end)} CET/CEST` : detail || t(isPreview ? "plans.previewHint" : "plans.paintHint")}</div>
  </>;
}
