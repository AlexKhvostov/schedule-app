import { expect, test } from "@playwright/test";
import path from "node:path";
import { LIMIT_OPTIONS } from "../src/schedule/capacity";
import { ME } from "../src/schedule/marks";

const artifact = (name: string) => path.resolve(`../../memory/tasks/calendar-overlaps/${name}`);
for (const theme of ["dark", "light"] as const) test(`overlapping fact shifts and compact online in ${theme}`, async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-11-05T10:00:00Z"));
  await page.addInitScript(({ theme, limits, me }) => {
    localStorage.setItem("lang", "ru"); localStorage.setItem("v2-ui-theme", theme);
    const store: Record<string, { days: number; cells: unknown[] }> = {};
    for (const kind of ["nitro", "regular"]) for (const limit of limits) store[`2026-11:${kind}:${limit}`] = { days: 30, cells: [] };
    const add = (day: number, start: number, end: number, limit: string, kind = "nitro") => {
      for (let half = start; half < end; half++) store[`2026-11:${kind}:${limit}`].cells.push([day - 1, half, [me]]);
    };
    add(4, 4, 8, "50"); add(4, 4, 8, "100");
    add(10, 4, 8, "50"); add(10, 4, 8, "100");
    add(11, 12, 20, "50"); add(11, 16, 24, "100"); add(11, 18, 22, "250", "regular");
    add(12, 4, 8, "50"); add(12, 8, 12, "100");
    add(13, 0, 48, "50"); add(13, 10, 12, "100"); add(13, 30, 32, "250");
    localStorage.setItem("v2-demo-schedule-v1", JSON.stringify(store));
  }, { theme, limits: [...LIMIT_OPTIONS], me: ME });
  await page.goto("/");
  await page.getByRole("tab", { name: /Демо/ }).click();
  await page.getByRole("button", { name: "Войти для проверки" }).click();
  await expect(page.locator(".v2-opt-sheet")).toBeVisible();
  const status = page.getByTestId("schedule-sync-status");
  await expect(status.locator("span")).toBeVisible();
  const stored = await page.evaluate(() => localStorage.getItem("v2-demo-schedule-v1"));
  await page.setViewportSize({ width: 375, height: 844 });
  await expect(status.locator("span")).toBeHidden();
  await expect(status).toHaveAccessibleName(/онлайн/i);
  expect((await status.boundingBox())!.width).toBeLessThanOrEqual(34);
  await status.click();
  await expect(page.locator(".v2-sync-card")).toBeVisible();
  await page.screenshot({ path: artifact(`online-${theme}.png`) });
  await page.locator(".v2-sync-heading button").click();
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(status.locator("span")).toBeVisible();
  await page.getByTitle("Мой календарь").click();
  const calendar = page.locator(".calendar-workspace");
  await expect(calendar).toBeVisible();
  const row = (day: number) => calendar.locator(".v2-mine-row").nth(day - 1);
  await expect(row(10).locator(".v2-mine-chip")).toHaveCount(2);
  await expect(row(11).locator(".v2-mine-chip")).toHaveCount(3);
  for (const day of [10, 11, 13]) {
    const boxes = await row(day).locator(".v2-mine-chip").evaluateAll(nodes => nodes.map(node => {
      const r = node.getBoundingClientRect(); return { x: r.x, right: r.right, y: r.y, bottom: r.bottom, height: r.height };
    }));
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i], b = boxes[j];
      if (a.x < b.right && b.x < a.right) expect(a.bottom <= b.y || b.bottom <= a.y).toBe(true);
    }
    expect(boxes.every(box => box.height < 14 && box.height > 3)).toBe(true);
  }
  for (const chip of await row(12).locator(".v2-mine-chip").all()) await expect(chip).toHaveCSS("height", "14px");
  expect((await row(10).boundingBox())!.height).toBe((await row(12).boundingBox())!.height);
  await expect(calendar.locator(".v2-mine-meta")).toContainText("38");
  for (const chip of await row(4).locator(".v2-mine-chip").all()) {
    await expect(chip).toHaveClass(/is-past/);
    await expect(chip).toHaveCSS("box-shadow", /inset/);
  }
  await calendar.locator(".v2-mine-toggle input").uncheck();
  await expect(row(4).locator(".is-past")).toHaveCount(0);
  await calendar.locator(".v2-mine-toggle input").check();
  await row(10).locator(".v2-mine-chip").first().focus();
  await expect(page.locator(".v2-tip")).toContainText("02:00 – 04:00");
  await page.locator(".v2-mine-toggle input").focus();
  await calendar.screenshot({ path: artifact(`fact-${theme}.png`) });
  await page.evaluate(() => {
    const paints: { text: string; x: number; y: number }[] = [];
    (window as unknown as { overlapPaints: typeof paints }).overlapPaints = paints;
    const original = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function(text, x, y, maxWidth) {
      paints.push({ text, x, y });
      if (maxWidth === undefined) original.call(this, text, x, y); else original.call(this, text, x, y, maxWidth);
    };
  });
  const downloading = page.waitForEvent("download");
  await calendar.getByRole("button", { name: "Скачать", exact: true }).click();
  await (await downloading).saveAs(artifact(`fact-${theme}.jpg`));
  const paints = await page.evaluate(() => (window as unknown as { overlapPaints: { text: string; x: number; y: number }[] }).overlapPaints);
  const double = paints.filter(p => p.text === "N" && p.y > 288 && p.y < 310);
  expect(double).toHaveLength(2);
  expect(double[0].x).toBe(double[1].x);
  expect(Math.abs(double[0].y - double[1].y)).toBeGreaterThan(5);
  for (const viewport of [{ width: 375, height: 844 }, { width: 720, height: 375 }]) {
    await page.setViewportSize(viewport);
    const box = (await calendar.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0); expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
    await calendar.screenshot({ path: artifact(`fact-${theme}-${viewport.width}.png`) });
  }
  expect(await page.evaluate(() => localStorage.getItem("v2-demo-schedule-v1"))).toBe(stored);
});
