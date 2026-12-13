import type { TFunction } from "i18next";
import type { MutableRefObject } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { isLiveData } from "../../data/config";
import { loadFillQueue } from "../../data/fillQueue";
import { notifyMarkRemoved } from "../../data/notifyMark";
import { accessKey } from "../../data/scheduleAccess";
import type { ScheduleFilterLimits } from "../../data/scheduleSettings";
import { applyScheduleEdit, monthGridKey, type ScheduleVariant } from "../../data/slots";
import { loadDemoSchedule, saveDemoSchedule, withDemoScheduleLock } from "../../schedule/demoScheduleStore";
import { applyGridEdits, gridEdits, type GridEdit } from "../../schedule/gridEdits";
import { fillQueueOf, scheduleMonth, waitingForFill } from "../../schedule/fillQueue";
import type { Occupancy } from "../../schedule/plan";
import type { OverwriteAsk } from "../optFieldModel";
import { showV2Toast } from "../V2Toast";
import type { useScheduleMonth } from "./useScheduleMonth";
import type { BrushAccessState } from "./useScheduleBrush";

type PlacementTarget = { memberId?: string; playerName: string };
function placementTarget(edits: GridEdit[], memberId?: string): PlacementTarget {
  const mark = edits.find((edit) => edit.after)?.after;
  return { memberId, playerName: mark?.discord || mark?.t || "" };
}

type Options = {
  year: number;
  monthIndex: number;
  month: ReturnType<typeof useScheduleMonth>;
  selfIdRef: MutableRefObject<string | undefined>;
  actingRef: MutableRefObject<string | undefined>;
  accessRef: MutableRefObject<Set<string>>;
  selectedPlayPairsRef: MutableRefObject<Set<string> | null>;
  brushAccessRef: MutableRefObject<BrushAccessState>;
  filterLimits: ScheduleFilterLimits;
  lockFillQueue?: boolean;
  t: TFunction;
  language: string;
  onSyncBlocked?: () => void;
};

export function useScheduleMutations({ year, monthIndex, month, selfIdRef, actingRef, accessRef, selectedPlayPairsRef, brushAccessRef, filterLimits, lockFillQueue, t, language, onSyncBlocked }: Options) {
  const { controller } = month;
  const current = useRef(controller);
  current.current = controller;
  const [overwriteAsk, setOverwriteAsk] = useState<OverwriteAsk | null>(null);
  const [overwriteBusy, setOverwriteBusy] = useState(false);
  const overwritePending = useRef(false);
  const [missingPlayPair, setMissingPlayPair] = useState<({ variant: ScheduleVariant; limit: string } & PlacementTarget) | null>(null);

  useEffect(() => {
    setOverwriteAsk(null);
    setOverwriteBusy(false);
    overwritePending.current = false;
    setMissingPlayPair(null);
  }, [controller]);

  useEffect(() => {
    if (isLiveData() && !controller.canEdit) setOverwriteAsk(null);
  }, [controller, month.canWrite]);

  const placementAllowed = useCallback((variant: ScheduleVariant, limit: string, edits: GridEdit[]) => {
    const access = brushAccessRef.current;
    if (access.memberId !== actingRef.current || access.status !== "ready") {
      showV2Toast("err", t(access.memberId === actingRef.current && access.status === "error"
        ? "schedule.brushAccessError" : "schedule.brushAccessLoading"));
      return false;
    }
    if (!edits.some((edit) => edit.after)) return true;
    if (edits.some((edit) => edit.after?.memberId && edit.after.memberId !== actingRef.current)) return false;
    if (edits.some((edit) => edit.after && !edit.after.t.trim())) return false;
    if (isLiveData() && !accessRef.current.has(accessKey(variant, limit))) {
      showV2Toast("err", t("schedule.toastNoAccess"));
      return false;
    }
    if (selectedPlayPairsRef.current !== null && !selectedPlayPairsRef.current.has(accessKey(variant, limit))) {
      setMissingPlayPair({ variant, limit, ...placementTarget(edits, actingRef.current) });
      return false;
    }
    if (!filterLimits[variant].includes(limit)) {
      showV2Toast("err", t("schedule.toastLimitDisabled"));
      return false;
    }
    return true;
  }, [accessRef, selectedPlayPairsRef, brushAccessRef, actingRef, filterLimits, t]);

  const showWriteError = (error: string, variant: ScheduleVariant, limit: string, target: PlacementTarget) => {
    if (error === "schedule-stale") { onSyncBlocked?.(); return; }
    if (error.includes("schedule-player-limit-not-selected")) setMissingPlayPair({ variant, limit, ...target });
    else showV2Toast("err", error.includes("schedule-fill-queue-locked") ? t("schedule.fill.editLocked")
      : error.includes("no schedule access") ? t("schedule.toastNoAccess")
      : error.includes("schedule-conflict") ? t("schedule.toastConflict") : t("schedule.toastSaveError"));
  };

  const demoFillAllowed = async (variant: ScheduleVariant, limit: string, edits: GridEdit[]) => {
    const queue = fillQueueOf(variant, limit);
    if (!queue) return true;
    const key = monthGridKey(variant, limit);
    const grid = controller.snapshot.grids[key];
    try {
      const state = await loadFillQueue(scheduleMonth(year, monthIndex), queue);
      if (current.current !== controller) return false;
      if (controller.snapshot.grids[key] !== grid) {
        showV2Toast("err", t("schedule.toastConflict"));
        return false;
      }
      if (waitingForFill(state, selfIdRef.current) || edits.some(edit => edit.after && waitingForFill(state, edit.after.memberId))) {
        showV2Toast("err", t("schedule.fill.editLocked"));
        return false;
      }
      return true;
    } catch {
      if (current.current === controller) showV2Toast("err", t("schedule.toastSaveError"));
      return false;
    }
  };

  const writeEdits = async (operationId: string, variant: ScheduleVariant, limit: string, edits: GridEdit[], self: string, painter: string,
    foreign: Parameters<typeof applyScheduleEdit>[0]["foreign"] = []) => {
    const place = edits.filter((edit) => edit.after).map((edit) => ({
      day: edit.dayIdx + 1, half: edit.half, level: edit.level, tables: edit.after!.tables,
    }));
    const remove = edits.filter((edit) => !edit.after && (!edit.before?.memberId || edit.before.memberId === self)).map((edit) => ({
      day: edit.dayIdx + 1, half: edit.half, level: edit.level,
    }));
    const expected = edits.map(edit => ({
      date: `${year}-${String(monthIndex + 1).padStart(2, "0")}-${String(edit.dayIdx + 1).padStart(2, "0")}`,
      half: edit.half, level: edit.level, member_id: edit.before?.memberId ?? null, tables: edit.before?.tables ?? null,
    }));
    const result = await applyScheduleEdit({ memberId: place.length ? painter : self, limit, variant, year, monthIndex, place, remove, foreign, operationId, expected });
    return result.error;
  };

  const onGridChange = async (variant: ScheduleVariant, limit: string, next: Occupancy) => {
    if (isLiveData() && !controller.canEdit) { onSyncBlocked?.(); return; }
    const key = monthGridKey(variant, limit);
    const previous = controller.snapshot.grids[key] ?? [];
    const edits = gridEdits(previous, next);
    if (!edits.length || !placementAllowed(variant, limit, edits)) return;
    if (!isLiveData()) {
      if (lockFillQueue && !await demoFillAllowed(variant, limit, edits)) return;
      await withDemoScheduleLock(() => {
        const latest = loadDemoSchedule(year, monthIndex, variant, limit, () => controller.snapshot.grids[key]);
        const next = applyGridEdits(latest, edits);
        controller.replaceLocal({ ...controller.snapshot.grids, [key]: next });
        saveDemoSchedule(year, monthIndex, variant, limit, next);
      });
      showV2Toast(edits[0].after ? "ok" : "off", t(edits[0].after ? "schedule.toastPlaced" : "schedule.toastRemoved"));
      return;
    }
    const self = selfIdRef.current;
    const painter = actingRef.current;
    if (!controller.snapshot.ready || !self || !painter) return;
    const target = placementTarget(edits, painter);
    const operationId = crypto.randomUUID();
    void controller.edit(key, edits, () => writeEdits(operationId, variant, limit, edits, self, painter)).then((error) => {
      if (current.current !== controller) return;
      if (error) showWriteError(error, variant, limit, target);
      else showV2Toast(edits[0].after ? "ok" : "off", t(edits[0].after ? "schedule.toastPlaced" : "schedule.toastRemoved"));
    });
  };

  const confirmOverwrite = async (action: "wipe" | "empty" = "wipe") => {
    if (isLiveData() && !controller.canEdit) { setOverwriteAsk(null); onSyncBlocked?.(); return; }
    const ask = overwriteAsk;
    if (!ask || overwritePending.current || ask.year !== year || ask.monthIndex !== monthIndex) return;
    const chosen = action === "empty" ? ask.empty : ask.next;
    if (!chosen) return;
    const key = monthGridKey(ask.variant, ask.limit);
    const edits = gridEdits(ask.before, chosen);
    if (!edits.length || !placementAllowed(ask.variant, ask.limit, edits)) {
      setOverwriteAsk(null);
      return;
    }
    const toastKey = ask.kind === "place" ? action === "empty" ? "schedule.toastPlaced" : "schedule.toastReplaced" : "schedule.toastRemoved";
    if (!isLiveData()) {
      if (lockFillQueue && !await demoFillAllowed(ask.variant, ask.limit, edits)) { setOverwriteAsk(null); return; }
      await withDemoScheduleLock(() => {
        const latest = loadDemoSchedule(year, monthIndex, ask.variant, ask.limit, () => controller.snapshot.grids[key]);
        const next = applyGridEdits(latest, edits);
        controller.replaceLocal({ ...controller.snapshot.grids, [key]: next });
        saveDemoSchedule(year, monthIndex, ask.variant, ask.limit, next);
      });
      setOverwriteAsk(null);
      showV2Toast(ask.kind === "place" && action === "empty" ? "ok" : "off", t(toastKey));
      return;
    }
    const self = selfIdRef.current;
    const painter = actingRef.current;
    if (!controller.snapshot.ready || !self || !painter) return;
    const target = placementTarget(edits, painter);
    const foreign = action === "wipe" ? ask.slots.map((slot) => ({
      ...slot, memberId: ask.before[Number(slot.date.slice(8, 10)) - 1]?.[slot.half]?.[slot.level]?.memberId ?? "",
    })) : [];
    if (foreign.some((slot) => !slot.memberId)) {
      showV2Toast("err", t("schedule.toastConflict"));
      setOverwriteAsk(null);
      return;
    }
    overwritePending.current = true;
    setOverwriteBusy(true);
    const operationId = crypto.randomUUID();
    void controller.edit(key, edits, () => writeEdits(operationId, ask.variant, ask.limit, edits, self, painter, foreign), false).then((error) => {
      if (!error && foreign.length) void notifyMarkRemoved(language);
      if (current.current !== controller) return;
      overwritePending.current = false;
      setOverwriteBusy(false);
      setOverwriteAsk(null);
      if (error) {
        if (error.includes("overwrite-off")) showV2Toast("err", t("schedule.overwrite.off"));
        else showWriteError(error, ask.variant, ask.limit, target);
      } else showV2Toast(ask.kind === "place" && action === "empty" ? "ok" : "off", t(toastKey));
    });
  };
  return { overwriteAsk, setOverwriteAsk, overwriteBusy, missingPlayPair, setMissingPlayPair, onGridChange, confirmOverwrite };
}
