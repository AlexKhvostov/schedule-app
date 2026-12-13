type Interval = { day: number; start: number; end: number; label: string };

/** Stable interval colouring: touching ends do not overlap; independent groups use full height. */
export function calendarLanes<T extends Interval>(runs: readonly T[]): (T & { lane: number; lanes: number })[] {
  const sorted = [...runs].sort((a, b) => a.day - b.day || a.start - b.start || a.label.localeCompare(b.label) || a.end - b.end);
  const result: (T & { lane: number; lanes: number })[] = [];
  let group: (T & { lane: number; lanes: number })[] = [];
  let ends: number[] = [], groupEnd = -1, day = -1;
  const finish = () => {
    for (const run of group) run.lanes = ends.length;
    result.push(...group);
    group = []; ends = []; groupEnd = -1;
  };
  for (const run of sorted) {
    if (run.day !== day || run.start >= groupEnd) finish();
    day = run.day;
    let lane = ends.findIndex(end => end <= run.start);
    if (lane < 0) lane = ends.length;
    ends[lane] = run.end;
    groupEnd = Math.max(groupEnd, run.end);
    group.push({ ...run, lane, lanes: 1 });
  }
  finish();
  return result;
}

/** Shared proportions for DOM and JPEG. Keep a visible gap without losing narrow lanes. */
export function calendarLaneBand(totalHeight: number, lane: number, lanes: number) {
  const gap = Math.min(1, totalHeight / (lanes * 3));
  const height = (totalHeight - gap * (lanes - 1)) / lanes;
  return { top: lane * (height + gap), height };
}
