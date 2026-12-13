import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { Button } from "../components/ui/button";
import { Dialog } from "../components/ui/dialog";
import { isLiveData } from "../data/config";
import { pendingPlanClear, pendingTemplate } from "../schedule/templates/pending";
import { confirmFill, previewFill } from "../data/fillQueue";
import { loadPublicNames } from "../data/people";
import { listLimitMarks } from "../data/players";
import {
  monthGridKey
} from "../data/slots";
import { LIMIT_OPTIONS, formatLimit, type VariantCapacityMap } from "../schedule/capacity";
import { readCet } from "../schedule/cet";
import { deadTimeBreakdownsByMember, deadTimeMemberKey } from "../schedule/deadTimeStats";
import { demoMonthPlan } from "../schedule/demoPlan";
import { resetDemoSchedules } from "../schedule/demoScheduleStore";
import { monthTitle } from "../schedule/formatDate";
import { scheduleMonth } from "../schedule/fillQueue";
import { type HourLoadMap } from "../schedule/hourLoad";
import { markKey, type Mark } from "../schedule/marks";
import { emptyMonth } from "../schedule/plan";
import { orderRosterRows, rosterFromGrids, type RosterRow } from "../schedule/roster";
import { isPriorityPreliminary, priorityGroupLimits } from "../schedule/priorities";
import { OptField } from "./OptField";
import { OverwriteConfirm } from "./OverwriteConfirm";
import { HoursPanel, MobileScheduleDock } from "./SchedulePanels";
import { V2Float } from "./V2Float";
import { showV2Toast } from "./V2Toast";
import { V2UserCard } from "./V2UserCard";
import {
  limitsWithMyMarks,
  mergeOccupiedPairs,
  myHoursMatrix
} from "./myShifts";
import { loadPrefs, savePrefs } from "./prefs";
import { PriorityTabLabel, priorityTabs } from "./PriorityTabLabel";
import { loadRosterTab, saveRosterTab } from "./rosterPrefs";
import { rosterTableWidth, ScheduleRoster } from "./schedule/ScheduleRoster";
import { ScheduleSyncStatus, ScheduleSyncNotice } from "./schedule/ScheduleSyncStatus";
import { ScheduleToolbar } from "./schedule/ScheduleToolbar";
import { ScheduleLoading } from "./schedule/ScheduleLoading";
import { ScheduleViewSettings } from "./schedule/ScheduleViewSettings";
import { CALENDAR_VARIANTS } from "./schedule/constants";
import { useScheduleBrush } from "./schedule/useScheduleBrush";
import { useScheduleMonth } from "./schedule/useScheduleMonth";
import { useScheduleMutations } from "./schedule/useScheduleMutations";
import { useSchedulePreferences } from "./schedule/useSchedulePreferences";
import { useScheduleRules } from "./schedule/useScheduleRules";
import { ScheduleRosterHelp } from "./schedule/ScheduleRosterHelp";
import { FillConfirm, type FillConfirmContent } from "./schedule/FillConfirm";
import { useFillQueue } from "./schedule/useFillQueue";
import { useRosterSource } from "./schedule/useRosterSource";
import { useScheduleToolbar } from "./schedule/useScheduleToolbar";
import { scheduleZoomCanEdit, stepScheduleCellWidth } from "./scheduleZoom";
import { gridsByVariantLabel, schedulePairRows, variantGridItems } from "./variantSchedule";
import { centerPos, loadWindowSize, saveWindowSize, useWindowPos } from "./windowPos";

const MyCalendarWorkspace = lazy(() => import("./schedule/templates/MyCalendarWorkspace").then(module => ({ default: module.MyCalendarWorkspace })));
const OriginalCalendar = lazy(() => import("./V2MyCalendar").then(module => ({ default: module.V2MyCalendar })));
const Calendar = process.env.NEXT_PUBLIC_CALENDAR_PLANS === "off" ? OriginalCalendar : MyCalendarWorkspace;

const ScheduleAnalytics = lazy(() => import("./ScheduleAnalytics").then(module => ({ default: module.ScheduleAnalytics })));

const ScheduleMemberProfile = lazy(() => import("./ScheduleMemberProfile").then(module => ({ default: module.ScheduleMemberProfile })));

type Props = {
  cursor: Date;
  onCursorChange: (value: Date) => void;
  capacity: VariantCapacityMap;
  hourLoad?: HourLoadMap;
  skin?: "classic" | "theme";
  memberId?: string;
  selfProfile?: import("./session").Session;
  highlightPreferencesKey?: string | null;
  canActAs?: boolean;
  canManagePeople?: boolean;
  onKindChange?: (kind: "nitro" | "regular") => void;
};

export function V2Schedule({ cursor, onCursorChange, capacity: initialCapacity, hourLoad, skin = "theme", memberId, selfProfile, highlightPreferencesKey, canActAs = false, canManagePeople = false, onKindChange }: Props) {
  const { t, i18n } = useTranslation();
  const isKit = skin === "theme";
  const year = cursor.getFullYear();
  const monthIndex = cursor.getMonth();
  const preferences = useSchedulePreferences(onKindChange, highlightPreferencesKey);
  const { hideSlotHighlight, hideTables, dimPast, hidePastDays, displayRange, workHours, showTip, editPulse, busyHint, setBusyHint, limits, setLimits, kinds, setKinds, kind, setKind, kindsRef } = preferences;
  const toolbar = useScheduleToolbar(year);
  const { focus, setToolsOpen } = toolbar;
  const [showMine, setShowMine] = useState(() => Boolean(isLiveData() && memberId && (pendingTemplate(memberId) || pendingPlanClear(memberId))));
  const [calendarWriteBusy, setCalendarWriteBusy] = useState(() => Boolean(isLiveData() && memberId && (pendingTemplate(memberId) || pendingPlanClear(memberId))));
  const [showSettings, setShowSettings] = useState(false);
  const [canEdit, setCanEdit] = useState(false);
  const [touchLayout, setTouchLayout] = useState(false);
  const [mobileEditOn, setMobileEditOn] = useState(false);
  const [mobileCellWidth, setMobileCellWidth] = useState(20);
  const [mobileFitWidth, setMobileFitWidth] = useState(6);
  const mobileZoomReady = useRef(false);
  const [showAnalytics, setShowAnalytics] = useState(false);
  const [showHours, setShowHours] = useState(false);
  const [showPeople, setShowPeople] = useState(false);
  const [rosterNameWidth, setRosterNameWidth] = useState(100);
  const [rosterScrollbarWidth, setRosterScrollbarWidth] = useState(0);
  const [rosterSizeBoot] = useState(() => loadWindowSize("people"));
  const [savedRosterWidth, setSavedRosterWidth] = useState(rosterSizeBoot.width ?? 190);
  const [rosterWidthAdjusted, setRosterWidthAdjusted] = useState(rosterSizeBoot.width !== undefined);
  const [rosterDeadHoursVisible, setRosterDeadHoursVisible] = useState(true);
  const [manualRosterHeight, setManualRosterHeight] = useState<number | undefined>(
    rosterSizeBoot.height === undefined ? undefined : Math.max(160, rosterSizeBoot.height),
  );
  const [rosterQueue, setRosterQueue] = useState(() => loadRosterTab(kind));
  const rosterGroup = rosterQueue === "both" ? "250" : "50-100";
  const rosterKind = rosterQueue === "both" ? kind : rosterQueue;
  const [profileMemberId, setProfileMemberId] = useState<string | null>(null);
  const [peek, setPeek] = useState<RosterRow | null>(null);
  const [limitMarks, setLimitMarks] = useState<Mark[] | null>(null);
  const [publicNames, setPublicNames] = useState<Map<string, string>>(() => new Map());
  const [analyticsPos, setAnalyticsPos] = useWindowPos("analytics", () => centerPos(1040, 660));
  const [peoplePos, setPeoplePos] = useWindowPos("people", () => centerPos(420, 360));
  const [hoursPos, setHoursPos] = useWindowPos("hours", () => centerPos(312, 340));
  const [calPos, setCalPos] = useWindowPos("calendar", () => centerPos(640, 480));
  const [settingsPos, setSettingsPos] = useWindowPos("settings", () => centerPos(300, 360));
  const [userPos, setUserPos] = useWindowPos("user-card", () => centerPos(360, 320));
  const [front, setFront] = useState<"fill" | "people" | "hours" | "calendar" | "settings" | "user">("fill");
  const [cetTick, setCetTick] = useState(() => readCet());
  const month = useScheduleMonth({ year, monthIndex, selfId: memberId, t });
  const capacity = month.context?.capacity ?? initialCapacity;
  const { editByButton, allowOverwrite, allowActAs, lockFillQueue, countTables, mergeAdjacentSlots, showSlotHistory, deadTimeIntervals, filterLimits } = useScheduleRules({ kindsRef, setLimits, t, context: month.context });
  const brush = useScheduleBrush({
    memberId, selfProfile, mayActAs: canActAs || allowActAs, editByButton, canEdit, limitMarks,
  });
  const { selfMark, me, actingId, actingRef, selfId, selfIdRef, accessRef, selectedPlayPairsRef, brushAccessRef, players, tablePresets, tablePresetOwnerId, actPlayers, applyActAs, loadTablePresetsForPlayer, selectTablePreset } = brush;
  const { setGridStore, busyRemote, requestedLimits, fetchKey, gridLoading, shownGridStore } = month;

  const { overwriteAsk, setOverwriteAsk, overwriteBusy, missingPlayPair, setMissingPlayPair, onGridChange, confirmOverwrite } = useScheduleMutations({
    year, monthIndex, month, selfIdRef, actingRef, accessRef, selectedPlayPairsRef, brushAccessRef, filterLimits, lockFillQueue, t, language: i18n.language,
  });
  const paintOn = touchLayout ? mobileEditOn : !editByButton || canEdit;
  const { prepareEditing } = month;
  useEffect(() => { if (paintOn) prepareEditing(); }, [paintOn, prepareEditing]);
  const mayActAs = canActAs || allowActAs;
  const canRemoveForeign = canActAs || allowOverwrite;
  const editGlow = touchLayout ? mobileEditOn : editByButton && canEdit;
  const mobileEditEnabled = scheduleZoomCanEdit(mobileCellWidth);
  const showBusy = isKit && busyHint;
  const pairRows = useMemo(
    () => schedulePairRows(filterLimits, kinds, limits, shownGridStore),
    [filterLimits, kinds, limits, shownGridStore],
  );
  const filterOptionLimits = useMemo(
    () => LIMIT_OPTIONS.filter((limit) => kinds.some((variant) => filterLimits[variant].includes(limit))),
    [filterLimits, kinds],
  );
  const auxiliaryItems = useMemo(
    () => variantGridItems(shownGridStore, kinds, limits, pairRows),
    [shownGridStore, kinds, limits, pairRows],
  );
  const auxiliaryLabels = useMemo(() => auxiliaryItems.map((item) => item.label), [auxiliaryItems]);
  const auxiliaryGrids = useMemo(() => gridsByVariantLabel(auxiliaryItems), [auxiliaryItems]);
  const rosterItems = useMemo(() => auxiliaryItems.filter((item) => rosterQueue === "both" || item.variant === rosterQueue), [auxiliaryItems, rosterQueue]);
  const rosterLabels = useMemo(() => rosterItems.map((item) => item.label), [rosterItems]);
  // The server resolves the shared active rating, independently of the open schedule month.
  const rosterSource = useRosterSource(showPeople, null, rosterQueue, priorityGroupLimits[rosterGroup], rosterGroup, memberId);
  const rosterMonth = scheduleMonth(year, monthIndex);
  const fillScope = `${rosterMonth}:${rosterQueue}:${selfId ?? ""}`;
  const { state: fillState, failed: fillFailed, refresh: refreshFill } = useFillQueue(showPeople && Boolean(rosterSource.source),
    rosterMonth, rosterQueue, selfId, `${rosterSource.source?.revision}:${rosterSource.directoryRevision}`);
  const [fillDialog, setFillDialog] = useState<(FillConfirmContent & { scope: string }) | null>(null);
  const fillOffer = fillDialog && "offer" in fillDialog ? fillDialog.offer : null;
  const finisherAvatar = fillOffer ? rosterSource.faces.find(face => face.memberId === fillOffer.member)?.avatarUrl : undefined;
  const nextFillAvatar = fillOffer?.next ? rosterSource.faces.find(face => face.memberId === fillOffer.next)?.avatarUrl : undefined;
  const [fillBusy, setFillBusy] = useState(false);
  const fillRequest = useRef(false);
  useEffect(() => { setFillDialog(null); }, [fillScope, showPeople]);

  const openFillOffer = async (row: RosterRow) => {
    if (fillRequest.current || !selfId) return;
    const target = row.mark.memberId;
    if (!fillState?.current || !target || !fillState.order.includes(target) || (target !== fillState.current && target !== selfId)) {
      const notice = !fillState ? "unavailable" : !target || !fillState.order.includes(target) ? "outside"
        : fillState.current ? "waiting" : "unavailable";
      setFillDialog({ scope: fillScope, notice, player: row.mark.discord || row.mark.t });
      return;
    }
    fillRequest.current = true;
    try { setFillDialog({ scope: fillScope, offer: await previewFill(rosterMonth, rosterQueue, selfId, target) }); }
    catch { refreshFill(); showV2Toast("err", t("schedule.fill.changed")); }
    finally { fillRequest.current = false; }
  };

  const confirmFillOffer = async (notify: boolean) => {
    if (fillRequest.current || !selfId || fillDialog?.scope !== fillScope || !("offer" in fillDialog)) return;
    fillRequest.current = true;
    setFillBusy(true);
    try {
      const result = await confirmFill(rosterMonth, rosterQueue, selfId, fillDialog.offer, notify);
      setFillDialog(result.offer ? { scope: fillScope, offer: result.offer } : null);
      if (result.offer) showV2Toast("err", t("schedule.fill.changed"));
      else showV2Toast("ok", t(fillDialog.offer.mode === "skip" ? "schedule.fill.skipSaved" : "schedule.fill.saved"));
    } catch (error) {
      if (String(error).includes("fill-queue-stale")) setFillDialog(null);
      showV2Toast("err", t("schedule.fill.changed"));
    } finally {
      refreshFill();
      setFillBusy(false);
      fillRequest.current = false;
    }
  };
  const calendarItems = useMemo(
    () => variantGridItems(shownGridStore, [...CALENDAR_VARIANTS], requestedLimits),
    [shownGridStore, fetchKey],
  );
  const calendarGrids = useMemo(() => gridsByVariantLabel(calendarItems), [calendarItems]);

  useEffect(() => {
    const query = window.matchMedia("(max-width: 720px), (pointer: coarse) and (hover: none)");
    const sync = () => setTouchLayout(query.matches);
    sync();
    query.addEventListener("change", sync);
    return () => query.removeEventListener("change", sync);
  }, []);

  useEffect(() => {
    if (!touchLayout) {
      setMobileEditOn(false);
      mobileZoomReady.current = false;
      return;
    }
    setCanEdit(false);
  }, [touchLayout]);

  useEffect(() => {
    setMobileEditOn(false);
  }, [year, monthIndex, kind, fetchKey]);

  useEffect(() => {
    if (!showHours && !showPeople && !showMine && !showBusy) return;
    setCetTick(readCet());
    const id = window.setInterval(() => setCetTick(readCet()), 15000);
    return () => window.clearInterval(id);
  }, [showHours, showPeople, showMine, showBusy]);

  useEffect(() => {
    if (editByButton) setCanEdit(false);
  }, [editByButton]);

  const visibleGrids = useMemo(() => auxiliaryItems.map((item) => item.grid), [auxiliaryItems]);
  const fieldMarks = useMemo(() => {
    const seen = new Map<string, Mark>();
    for (const grid of visibleGrids) {
      for (const row of grid) {
        for (const cell of row) {
          for (const mark of cell) {
            if (mark && !seen.has(markKey(mark))) seen.set(markKey(mark), mark);
          }
        }
      }
    }
    return [...seen.values()].sort((a, b) => a.t.localeCompare(b.t));
  }, [visibleGrids]);

  useEffect(() => {
    if (!paintOn && !showPeople && !mayActAs) return;
    let alive = true;
    void Promise.all(kinds.map((variant) => listLimitMarks(variant, limits))).then((groups) => {
      if (!alive) return;
      const seen = new Map<string, Mark>();
      for (const mark of groups.flat()) seen.set(markKey(mark), mark);
      setLimitMarks([...seen.values()]);
    });
    return () => {
      alive = false;
    };
  }, [kinds, limits, paintOn, showPeople, mayActAs]);

  const roster = useMemo(() => {
    if (!showPeople || !rosterSource.source) return [];
    const items = rosterItems.map((item) => ({ limit: item.label, grid: item.grid }));
    const rows = rosterFromGrids(items, year, monthIndex, cetTick, rosterSource.faces, rosterKind);
    const ordered = orderRosterRows(rows, rosterSource.source, rosterKind);
    if (!fillState || !isLiveData()) return ordered;
    const positions = new Map(fillState.order.map((id, index) => [id, index + 1]));
    // Keep the existing roster if the two reads straddle a directory change.
    const numbered = ordered.filter(row => row.n > 0);
    if (numbered.length !== positions.size || numbered.some(row => !positions.has(row.mark.memberId ?? ""))) return ordered;
    return ordered.map(row => row.n > 0 ? { ...row, n: positions.get(row.mark.memberId!)! } : row)
      .sort((a, b) => (a.n || Infinity) - (b.n || Infinity));
  }, [showPeople, rosterItems, year, monthIndex, cetTick, rosterSource.source, rosterSource.faces, rosterKind, fillState]);
  useEffect(() => { setPeek(null); }, [rosterQueue, year, monthIndex]);

  const peopleIdsKey = useMemo(() => {
    if (!showPeople) return "";
    return [...new Set(roster.map((row) => row.mark.memberId).filter((id): id is string => Boolean(id)))].sort().join(",");
  }, [showPeople, roster]);

  useEffect(() => {
    if (!showPeople) {
      setPeek(null);
      return;
    }
    const ids = peopleIdsKey ? peopleIdsKey.split(",") : [];
    let alive = true;
    void loadPublicNames(ids).then((next) => {
      if (alive) setPublicNames(next);
    });
    return () => {
      alive = false;
    };
  }, [showPeople, peopleIdsKey]);
  const hoursGrids = auxiliaryGrids;
  const dockLimits = useMemo(() => {
    const marked = limitsWithMyMarks(hoursGrids, me, auxiliaryLabels);
    return marked.length ? marked : auxiliaryLabels;
  }, [hoursGrids, me, auxiliaryLabels]);
  const hoursMatrix = useMemo(
    () => (showHours ? myHoursMatrix(hoursGrids, me, dockLimits, { year, monthIndex, cet: cetTick }) : null),
    [showHours, hoursGrids, me, dockLimits, year, monthIndex, cetTick],
  );
  const showDeadTime = Boolean(deadTimeIntervals?.length);
  const rosterHasDeadTime = deadTimeIntervals?.some(({ variant, limit }) =>
    rosterItems.some((item) => item.variant === variant && item.limit === limit),
  ) ?? false;
  const showRosterDeadTime = rosterHasDeadTime && rosterDeadHoursVisible;
  const rosterFrameWidth = 18 + rosterScrollbarWidth;
  const rosterMinWidth = Math.max(190, rosterTableWidth(rosterLabels.length, showRosterDeadTime) + 18) + rosterScrollbarWidth;
  const rosterWidth = Math.max(rosterMinWidth, savedRosterWidth,
    rosterWidthAdjusted ? 0 : rosterTableWidth(rosterLabels.length, showRosterDeadTime, rosterNameWidth) + rosterFrameWidth);
  useLayoutEffect(() => {
    // Remember content-driven growth across queues; only an explicit resize may shrink it.
    if (showPeople && rosterWidth > savedRosterWidth) setSavedRosterWidth(rosterWidth);
  }, [showPeople, rosterWidth, savedRosterWidth]);
  useEffect(() => {
    if (showPeople) saveWindowSize("people", { width: rosterWidth, height: manualRosterHeight });
  }, [showPeople, rosterWidth, manualRosterHeight]);
  const deadTimeByMember = useMemo(
    () => deadTimeIntervals ? deadTimeBreakdownsByMember(auxiliaryItems, deadTimeIntervals) : null,
    [auxiliaryItems, deadTimeIntervals],
  );
  const rosterDeadTime = useMemo(
    () => deadTimeIntervals ? deadTimeBreakdownsByMember(rosterItems, deadTimeIntervals) : null,
    [rosterItems, deadTimeIntervals],
  );
  const myDeadTime = useMemo(() => {
    if (!deadTimeByMember) return null;
    return deadTimeByMember[deadTimeMemberKey(me)] ?? { byPair: {}, total: 0 };
  }, [deadTimeByMember, me]);
  const busyMap = useMemo(
    () => (showBusy ? mergeOccupiedPairs(busyRemote, shownGridStore, me, { year, monthIndex, cet: cetTick }) : undefined),
    [showBusy, busyRemote, shownGridStore, me, year, monthIndex, cetTick],
  );

  const toggleLimit = (value: string) => {
    setLimits((prev) => {
      const next = prev.includes(value)
        ? prev.length === 1 ? prev : prev.filter((item) => item !== value)
        : [...prev, value].sort((a, b) => Number(a) - Number(b));
      savePrefs({ ...loadPrefs(), limits: next });
      return next;
    });
    setGridStore((store) => {
      let next = store;
      for (const variant of kinds) {
        const key = monthGridKey(variant, value);
        if (!next[key]) next = { ...next, [key]: emptyMonth(year, monthIndex) };
      }
      return next;
    });
  };

  const toggleKind = (value: "nitro" | "regular") => {
    setKinds((current) => {
      const next = current.includes(value)
        ? current.length === 1 ? current : current.filter((item) => item !== value)
        : (["nitro", "regular"] as const).filter((item) => current.includes(item) || item === value);
      const available = new Set(next.flatMap((variant) => filterLimits[variant]));
      setLimits((currentLimits) => {
        const normalized = currentLimits.filter((limit) => available.has(limit));
        const result = normalized.length ? normalized : [next.flatMap((variant) => filterLimits[variant])[0] ?? "50"];
        savePrefs({ ...loadPrefs(), kinds: next, limits: result });
        return result;
      });
      const primary = next.includes(kind) ? kind : next[0];
      setKind(primary);
      onKindChange?.(primary);
      return next;
    });
  };

  const changeCursor = (value: Date) => { if (!calendarWriteBusy) onCursorChange(value); };
  const shiftMonth = (delta: number) => changeCursor(new Date(year, monthIndex + delta, 1));

  const toggleEdit = () => {
    if (touchLayout) {
      if (!mobileEditOn && !mobileEditEnabled) return;
      setMobileEditOn((on) => !on);
      setToolsOpen(false);
      return;
    }
    setCanEdit((on) => !on);
    setToolsOpen(false);
  };

  const updateMobileFitWidth = useCallback((value: number) => {
    setMobileFitWidth(value);
    if (!touchLayout || mobileZoomReady.current) return;
    mobileZoomReady.current = true;
    setMobileCellWidth(value);
  }, [touchLayout]);

  const tools = [
    {
      key: "mine",
      icon: "fa-regular fa-calendar",
      title: t("schedule.myCalendar"),
      on: showMine,
      run: () => {
        if (!calendarWriteBusy) setShowMine(true);
        setFront("calendar");
        setToolsOpen(false);
      },
    },
    {
      key: "hours",
      icon: "fa-solid fa-clock",
      title: t("schedule.hours"),
      on: showHours,
      run: () => {
        setShowHours((open) => !open);
        setFront("hours");
        setToolsOpen(false);
      },
    },
    {
      key: "analytics",
      icon: "fa-solid fa-chart-column",
      title: t("schedule.analytics"),
      on: showAnalytics,
      run: () => {
        setShowAnalytics((open) => !open);
        setFront("fill");
        setToolsOpen(false);
      },
    },
    {
      key: "people",
      icon: "fa-solid fa-users",
      title: t("schedule.players"),
      on: showPeople,
      run: () => {
        setShowPeople((open) => !open);
        setFront("people");
        setToolsOpen(false);
      },
    },
    {
      key: "settings",
      icon: "fa-solid fa-gear",
      title: t("schedule.settings"),
      on: showSettings,
      run: () => {
        setShowSettings((open) => !open);
        setFront("settings");
        setToolsOpen(false);
      },
    },
  ];

  const zOf = (id: typeof front) => (front === id ? 56 : 48);

  const mobileScheduleTools = touchLayout ? (
    <MobileScheduleDock
      me={me}
      tables={me.tables}
      tablePresets={tablePresets}
      tablePresetOwnerId={tablePresetOwnerId}
      onTableSelect={selectTablePreset}
      onLoadTablePresets={loadTablePresetsForPlayer}
      canActAs={mayActAs && mobileEditOn}
      players={actPlayers}
      selfId={selfId}
      actingId={actingId || selfId}
      onActAs={applyActAs}
      countTables={countTables}
      showBusyToggle={isKit}
      busyOn={busyHint}
      onToggleBusy={() => {
        const next = !busyHint;
        setBusyHint(next);
        savePrefs({ ...loadPrefs(), busyHint: next });
      }}
      cellWidth={mobileCellWidth}
      fitWidth={mobileFitWidth}
      editEnabled={mobileEditEnabled}
      editOn={mobileEditOn}
      onZoomOut={() => setMobileCellWidth((value) => stepScheduleCellWidth(value, -1, mobileFitWidth))}
      onFit={() => setMobileCellWidth(mobileFitWidth)}
      onZoomIn={() => setMobileCellWidth((value) => stepScheduleCellWidth(value, 1, mobileFitWidth))}
      onToggleEdit={toggleEdit}
    />
  ) : undefined;

  return (
    <main className="flex min-h-0 flex-1 flex-col">
      <ScheduleToolbar
        controls={toolbar}
        brush={brush}
        filters={{ year, monthIndex, onCursorChange: changeCursor, shiftMonth, limits, kinds, filterOptionLimits, toggleLimit, toggleKind, fieldMarks }}
        display={{ editGlow, editPulse, touchLayout, mayActAs, paintOn, countTables, editByButton, canEdit, toggleEdit, isKit, busyHint, setBusyHint }}
        tools={tools}
        syncStatus={<ScheduleSyncStatus month={month} />}
      />

      <ScheduleSyncNotice month={month} />
      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
        <div className="relative flex min-h-0 flex-1 flex-col">
          <div className="v2-sched-field" inert={gridLoading} aria-busy={gridLoading} style={gridLoading ? { visibility: "hidden" } : undefined}>
            <OptField
              initialScrollReady={!gridLoading}
              year={year}
              monthIndex={monthIndex}
              me={me}
              self={selfMark}
              showTables={countTables && !hideTables}
              countTables={countTables}
              mergeAdjacentSlots={mergeAdjacentSlots}
              showSlotHistory={showSlotHistory}
              dimPast={dimPast}
              hidePastDays={hidePastDays}
              displayRange={displayRange}
              workHours={workHours}
              showTip={showTip}
              canEdit={paintOn && !gridLoading && month.canWrite && !calendarWriteBusy}
              quietEdit={!editGlow || !editPulse}
              focus={focus}
              kinds={kinds}
              limits={limits}
              pairRows={pairRows}
              capacity={capacity}
              grids={shownGridStore}
              players={players}
              hourLoad={hideSlotHighlight ? undefined : hourLoad}
              onGridChange={onGridChange}
              canRemoveForeign={canRemoveForeign}
              onOverwriteAsk={setOverwriteAsk}
              onForeignKept={() => showV2Toast("off", t("schedule.toastForeignKept"))}
              skin={skin}
              busy={busyMap}
              cellWidth={touchLayout ? mobileCellWidth : 20}
              zoomEnabled={touchLayout && !mobileEditOn}
              onCellWidthChange={touchLayout ? setMobileCellWidth : undefined}
              onFitWidthChange={updateMobileFitWidth}
              footerTools={mobileScheduleTools}
            />
          </div>
          {gridLoading ? (
            <ScheduleLoading error={month.gridLoadError} progress={month.gridLoadProgress} onRetry={() => void month.retryLoad()} t={t} />
          ) : null}
        </div>
        {showMine && (
          <Suspense fallback={null}><Calendar
            self={selfMark}
            capacity={capacity}
            canWrite={month.canWrite}
            onWriteState={setCalendarWriteBusy}
            onApplied={(appliedMonth: string) => { onCursorChange(new Date(+appliedMonth.slice(0, 4), +appliedMonth.slice(5) - 1, 1)); if (isLiveData()) month.retryLoad(); }}
            year={year}
            monthIndex={monthIndex}
            title={monthTitle(year, monthIndex, i18n.language)}
            tag={selfMark.t}
            columns={calendarItems}
            grids={calendarGrids}
            today={cetTick.year === year && cetTick.monthIndex === monthIndex ? cetTick.day : null}
            x={calPos.x}
            y={calPos.y}
            z={zOf("calendar")}
            onMove={setCalPos}
            onFocus={() => setFront("calendar")}
            onClose={() => setShowMine(false)}
          /></Suspense>
        )}
        {showSettings && (
          <ScheduleViewSettings
            preferences={preferences}
            year={year}
            monthIndex={monthIndex}
            cetTick={cetTick}
            countTables={countTables}
            window={{ settingsPos, z: zOf("settings"), setSettingsPos, onFocus: () => setFront("settings"), onClose: () => setShowSettings(false) }}
            onResetDemo={!isLiveData() ? () => {
              resetDemoSchedules();
              setGridStore(Object.fromEntries(kinds.flatMap((variant) => limits.map((limit) => [
                monthGridKey(variant, limit),
                demoMonthPlan(year, monthIndex, variant, limit),
              ]))));
              showV2Toast("ok", t("schedule.demoResetDone"));
            } : undefined}
          />
        )}
        {showHours && hoursMatrix ? (
          <HoursPanel
            matrix={hoursMatrix}
            deadTime={myDeadTime}
            showDeadTime={showDeadTime}
            year={year}
            monthIndex={monthIndex}
            x={hoursPos.x}
            y={hoursPos.y}
            z={zOf("hours")}
            onMove={setHoursPos}
            onFocus={() => setFront("hours")}
            onClose={() => setShowHours(false)}
          />
        ) : null}
        {showAnalytics && (
          <Suspense fallback={null}>
            <ScheduleAnalytics open={showAnalytics} items={auxiliaryItems} capacity={capacity}
              year={year} monthIndex={monthIndex} loading={gridLoading} failed={month.gridLoadError}
              stale={Boolean(month.syncError)} x={analyticsPos.x} y={analyticsPos.y} z={zOf("fill")}
              onMove={setAnalyticsPos} onFocus={() => setFront("fill")} onClose={() => setShowAnalytics(false)} />
          </Suspense>
        )}
        {showPeople && (
          <V2Float
            title={t("schedule.playersTitle")}
            className="v2-roster-float"
            headerActions={<>
              {rosterGroup === "50-100" && rosterSource.source && <div className="v2-roster-active-period">
                <span>{t("schedule.rosterPriorityPeriod")}</span>
                <strong>{new Intl.DateTimeFormat(i18n.language, { month: "long", timeZone: "UTC" }).format(new Date(rosterSource.source.periodStart))} {rosterSource.source.periodStart.slice(0, 4)}</strong>
              </div>}
              <ScheduleRosterHelp group={rosterGroup} lockFillQueue={lockFillQueue} preliminary={Boolean(rosterGroup === "50-100" && rosterSource.source && isPriorityPreliminary(rosterSource.source))} />
            </>}
            x={peoplePos.x}
            y={peoplePos.y}
            width={rosterWidth}
            height={manualRosterHeight}
            maxHeight={manualRosterHeight === undefined ? 560 : undefined}
            resizeLabel={t("schedule.playersResize")}
            onResizeWidth={(width) => {
              setRosterWidthAdjusted(true);
              setSavedRosterWidth(Math.max(rosterMinWidth, Math.min(width, window.innerWidth - 16)));
            }}
            onResizeHeight={(height) => setManualRosterHeight(Math.max(160, height))}
            compact
            z={zOf("people")}
            onMove={setPeoplePos}
            onFocus={() => setFront("people")}
            onClose={() => setShowPeople(false)}
          >
            <div className="v2-roster-controls">
              <div className="v2-roster-tabs" role="group" aria-label={t("priorities.limitGroup")}>
                {priorityTabs.map((queue) => <button type="button" key={queue} aria-pressed={rosterQueue === queue} onClick={() => {
                  setRosterQueue(queue);
                  saveRosterTab(queue);
                }}>
                  <PriorityTabLabel tab={queue} />
                </button>)}
              </div>
              {rosterHasDeadTime && <label className="v2-roster-dead-toggle" title={t("schedule.rosterShowDeadHours")}>
                <input type="checkbox" checked={rosterDeadHoursVisible}
                  aria-label={t("schedule.rosterShowDeadHours")}
                  onChange={(event) => setRosterDeadHoursVisible(event.target.checked)} />
                <span aria-hidden="true">{t("schedule.rosterDeadHoursShort")}</span>
              </label>}
            </div>
            <div id="roster-panel">
            {fillFailed && <button type="button" className="v2-fill-retry" onClick={refreshFill}>{t("schedule.fill.retry")}</button>}
            <ScheduleRoster
              roster={rosterSource.source ? roster : []}
              fillState={fillState}
              fillActor={selfId}
              onFill={selfId ? openFillOffer : undefined}
              emptyContent={rosterSource.loading ? <p className="v2-people-empty" role="status">{t("priorities.loading")}</p>
                : rosterSource.error ? <div role="alert"><p className="v2-people-empty">{t("schedule.rosterLoadError")}</p><Button size="sm" onClick={rosterSource.retry}>{t("priorities.retry")}</Button></div>
                : undefined}
              onNameWidth={setRosterNameWidth}
              onScrollbarWidth={setRosterScrollbarWidth}
              auxiliaryLabels={rosterLabels}
              deadTimeByMember={rosterDeadTime}
              showDeadTime={showRosterDeadTime}
              showTables={countTables && !hideTables}
              onPeek={(row) => { setPeek(row); setFront("user"); }}
            />
            </div>
          </V2Float>
        )}
        {showPeople && selfId && fillDialog?.scope === fillScope && <FillConfirm month={rosterMonth} queue={rosterQueue}
          content={fillDialog} actor={selfId} finisherAvatar={finisherAvatar} nextAvatar={nextFillAvatar} busy={fillBusy}
          onCancel={() => setFillDialog(null)} onConfirm={confirmFillOffer} />}
        {peek ? (
          <V2UserCard
            row={peek}
            limits={rosterLabels}
            canManageProfile={canManagePeople}
            onOpenProfile={canManagePeople ? setProfileMemberId : undefined}
            givenName={peek.mark.memberId ? publicNames.get(peek.mark.memberId) : undefined}
            monthLabel={monthTitle(year, monthIndex, i18n.language)}
            x={userPos.x}
            y={userPos.y}
            z={zOf("user")}
            onMove={setUserPos}
            onFocus={() => setFront("user")}
            onClose={() => setPeek(null)}
            showTables={countTables && !hideTables}
          />
        ) : null}
        {canManagePeople && profileMemberId && <Suspense fallback={null}>
          <ScheduleMemberProfile key={profileMemberId} memberId={profileMemberId} countTables={countTables}
            onClose={() => setProfileMemberId(null)} onSaved={() => {
              void loadPublicNames([profileMemberId]).then(names => setPublicNames(current => new Map([...current, ...names])));
            }} />
        </Suspense>}
        <Dialog
          open={Boolean(missingPlayPair)}
          title={t("schedule.playLimitRequiredTitle")}
          onClose={() => setMissingPlayPair(null)}
          footer={(
            <>
              <Button variant="outline" onClick={() => setMissingPlayPair(null)}>{t("schedule.close")}</Button>
              {missingPlayPair?.memberId === selfId && <Button
                onClick={() => {
                  setMissingPlayPair(null);
                  window.location.hash = "cabinet-game";
                }}
              >
                {t("schedule.openGameSettings")}
              </Button>}
            </>
          )}
        >
          {missingPlayPair ? (
            <p className="v2-play-limit-required">
              {t(missingPlayPair.memberId === selfId ? "schedule.playLimitRequiredBody" : "schedule.playLimitRequiredOther", {
                variant: missingPlayPair.variant === "nitro" ? "Nitro" : "Expresso",
                limit: formatLimit(missingPlayPair.limit),
                player: missingPlayPair.playerName,
              })}
            </p>
          ) : null}
        </Dialog>
        {overwriteAsk
          ? createPortal(
            <OverwriteConfirm
              kind={overwriteAsk.kind}
              people={overwriteAsk.people}
              limitLabel={formatLimit(overwriteAsk.limit)}
              busy={overwriteBusy}
              onCancel={() => {
                if (overwriteBusy) return;
                setOverwriteAsk(null);
              }}
              onConfirm={() => confirmOverwrite("wipe")}
              onEmpty={overwriteAsk.empty ? () => confirmOverwrite("empty") : undefined}
            />,
            document.body,
          )
          : null}
      </div>
    </main>
  );
}
