import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { defaultCapacity } from "../schedule/capacity";
import { emptyMonth } from "../schedule/plan";
import * as report from "../schedule/fillReport";
import * as days from "../schedule/fillDays";
import { ScheduleAnalytics, type ScheduleAnalyticsProps } from "./ScheduleAnalytics";

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: "ru" } }) }));
vi.mock("./V2Float", () => ({ V2Float: ({ children }: { children: React.ReactNode }) => children }));
vi.mock("./analytics/fillAnalytics.module.css", () => ({ default: {} }));
vi.mock("./analytics/fillDayChart.module.css", () => ({ default: {} }));
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("does not calculate or request data when closed, loading or failed; calculates only the active pair", () => {
  vi.stubGlobal("React", React);
  const fetch = vi.fn(() => { throw new Error("analytics must not request data"); });
  vi.stubGlobal("fetch", fetch);
  const aggregate = vi.spyOn(report, "buildFillReport");
  const compare = vi.spyOn(days, "compareFillDays");
  const items = ["50", "100"].map(limit => ({ key: `nitro:${limit}`, label: `N${limit}`, limit, variant: "nitro" as const, grid: emptyMonth(2026, 10) }));
  const props: ScheduleAnalyticsProps = { open: false, items, capacity: { nitro: defaultCapacity(), regular: defaultCapacity() }, year: 2026, monthIndex: 10, loading: false, failed: false, x: 0, y: 0, z: 1, onMove() {}, onFocus() {}, onClose() {} };
  const render = (changes: Partial<ScheduleAnalyticsProps>) => renderToStaticMarkup(<ScheduleAnalytics {...props} {...changes} />);
  expect(render({})).toBe("");
  render({ open: true, loading: true });
  expect(render({ open: true, failed: true, stale: true })).not.toContain("schedule.fillReport.stale");
  expect(aggregate).not.toHaveBeenCalled();
  expect(compare).not.toHaveBeenCalled();
  expect(render({ open: true })).toContain('data-fill-pair="nitro:50"');
  expect(aggregate).toHaveBeenCalledTimes(1);
  expect(aggregate.mock.calls[0][3]).toBe("50");
  // Closing with a changed snapshot and then another hidden update must remain inert.
  render({ open: false, items: [...items].reverse() });
  render({ open: false, monthIndex: 11 });
  expect(aggregate).toHaveBeenCalledTimes(1);
  expect(compare).toHaveBeenCalledTimes(1);
  expect(fetch).not.toHaveBeenCalled();
});
