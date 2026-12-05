import { expect, test } from "@playwright/test";

for (const theme of ["light", "dark"] as const) {
  test(`fill analytics: pair tabs, calendar, day bars and zero data requests (${theme})`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.clock.setFixedTime(new Date("2026-08-15T10:00:00Z"));
    await page.addInitScript(theme => {
      localStorage.setItem("v2-ui-theme", theme);
      // Multi-seat Demo slots expose partial values in the date view, not only weekdays.
      localStorage.setItem("v2-capacity-nitro", JSON.stringify({
        "50": { hours: Array(24).fill(4), days: {}, weekdays: {}, equalize: false, weekOn: true, monthOn: true },
      }));
      localStorage.setItem("v2-schedule-prefs", JSON.stringify({ limits: ["50", "100"], kinds: ["nitro", "regular"], hidePastDays: false }));
    }, theme);
    await page.goto("/");
    await page.getByRole("tab", { name: /Демо/ }).click();
    await page.getByRole("button", { name: "Войти для проверки" }).click();
    await expect(page.locator(".v2-opt-sheet")).toBeVisible();
    const dataRequests: string[] = [];
    page.on("request", request => { if (/\/(rest|auth|functions)\/v1|\/api\//.test(request.url())) dataRequests.push(request.url()); });
    const toggle = page.getByRole("button", { name: "Аналитика", exact: true });
    const dialog = page.getByRole("dialog", { name: "Заполнение поля", exact: true });
    await expect(dialog).toHaveCount(0);
    await toggle.click();
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("tab")).toHaveText(["N50", "N100", "E50", "E100"]);
    await expect(dialog.locator(".v2-fill-chart")).toHaveCount(1);
    const bars = dialog.locator("[data-day-bar]");
    await expect(bars).toHaveCount(7);
    await expect(dialog.getByLabel("Период", { exact: true })).toHaveValue("month");
    await expect(dialog.getByLabel("Порядок", { exact: true })).toHaveValue("calendar");
    expect(await bars.evaluateAll(nodes => nodes.map(n => n.getAttribute("data-day-bar")))).toEqual(["1", "2", "3", "4", "5", "6", "0"]);
    await dialog.getByLabel("Порядок", { exact: true }).selectOption("asc");
    const ratios = async () => bars.evaluateAll(nodes => nodes.map(node => node.getAttribute("data-ratio")).filter(value => value !== "").map(Number));
    const ascending = await ratios();
    expect(ascending).toEqual([...ascending].sort((a, b) => a - b));
    await dialog.getByLabel("Порядок", { exact: true }).selectOption("desc");
    const descending = await ratios();
    expect(descending).toEqual([...descending].sort((a, b) => b - a));
    await dialog.getByLabel("Порядок", { exact: true }).selectOption("calendar");
    await expect(bars).toHaveCount(7);
    expect(await bars.evaluateAll(nodes => nodes.map(n => n.getAttribute("data-day-bar")))).toEqual(["1", "2", "3", "4", "5", "6", "0"]);
    const chartHours = dialog.locator(".v2-opt-fill-hours span");
    await expect(chartHours).toHaveText(Array.from({ length: 24 }, (_, hour) => String(hour)));
    const calendar = dialog.getByRole("region", { name: "По дням месяца", exact: true });
    await expect(calendar.getByRole("button")).toHaveCount(31);
    const hourBox = (await dialog.locator(".v2-fill-chart").boundingBox())!;
    const calendarBox = (await calendar.boundingBox())!;
    expect(calendarBox.x).toBeGreaterThan(hourBox.x + hourBox.width);
    await dialog.getByRole("tab", { name: "N100", exact: true }).click();
    await expect(dialog.locator("[data-fill-pair]")).toHaveAttribute("data-fill-pair", "nitro:100");
    await dialog.getByRole("tab", { name: "N100", exact: true }).press("ArrowRight");
    await expect(dialog.getByRole("tab", { name: "E50", exact: true })).toBeFocused();
    await expect(dialog.locator("[data-fill-pair]")).toHaveAttribute("data-fill-pair", "regular:50");
    await dialog.getByRole("tab", { name: "N50", exact: true }).click();
    await dialog.screenshot({ path: `../../memory/tasks/fill-day-bars/desktop-${theme}.png` });
    await dialog.getByRole("button", { name: "Дни месяца", exact: true }).click();
    await expect(bars).toHaveCount(31);
    await expect(dialog.locator("[data-day-columns]")).toHaveAttribute("data-day-columns", "2");
    await expect.poll(() => dialog.locator(".v2-float-body").evaluate(node => node.scrollHeight - node.clientHeight)).toBeLessThanOrEqual(1);
    const firstDay = (await bars.nth(0).boundingBox())!;
    const secondColumn = (await bars.nth(16).boundingBox())!;
    expect(Math.abs(firstDay.y - secondColumn.y)).toBeLessThanOrEqual(1);
    expect(secondColumn.x).toBeGreaterThan(firstDay.x + firstDay.width);
    const viewportRows = await bars.evaluateAll(nodes => nodes.every(node => {
      const r = node.getBoundingClientRect(); return r.top >= 0 && r.bottom <= window.innerHeight;
    }));
    expect(viewportRows).toBe(true);
    await dialog.getByLabel("Период", { exact: true }).selectOption("completed");
    await expect(bars).toHaveCount(14);
    await calendar.getByRole("button").nth(4).click();
    await expect(dialog.getByLabel("Период", { exact: true })).toHaveValue("month");
    await expect(bars).toHaveCount(31);
    await expect(dialog.locator('[data-day-bar="5"]')).toHaveAttribute("aria-pressed", "true");
    await dialog.locator('[data-day-bar="6"]').focus();
    await page.keyboard.press("Enter");
    await expect(dialog.locator('[data-day-bar="6"]')).toHaveAttribute("aria-pressed", "true");
    await expect(dialog.locator('dl > div')).toHaveCount(3);
    await dialog.screenshot({ path: `../../memory/tasks/fill-day-bars/month-${theme}.png` });
    await dialog.getByRole("button", { name: "Дни недели", exact: true }).click();
    await dialog.getByRole("tab", { name: "E50", exact: true }).click();
    await dialog.getByRole("button", { name: "close", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await toggle.click();
    await expect(dialog.getByRole("tab", { name: "E50", exact: true })).toHaveAttribute("aria-selected", "true");
    await page.setViewportSize({ width: 320, height: 740 });
    const bounds = (await dialog.boundingBox())!;
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(320);
    expect(await dialog.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
    expect((await calendar.boundingBox())!.y).toBeGreaterThan((await dialog.locator(".v2-fill-chart").boundingBox())!.y);
    // Long calendar values must stay inside their day on a narrow phone.
    const calendarOverflow = await calendar.getByRole("button").evaluateAll(buttons => Math.max(...buttons.map(button => {
      const value = button.querySelector("small")!;
      const range = document.createRange(); range.selectNodeContents(value);
      const text = range.getBoundingClientRect(), cell = button.getBoundingClientRect();
      return Math.max(cell.left - text.left, text.right - cell.right, 0);
    })));
    expect(calendarOverflow).toBeLessThanOrEqual(1);
    await bars.last().scrollIntoViewIfNeeded();
    await dialog.screenshot({ path: `../../memory/tasks/fill-day-bars/mobile-${theme}.png` });
    expect(await dialog.locator("[data-day-bar]").first().evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
    await dialog.getByRole("button", { name: "close", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    expect(dataRequests).toEqual([]);
  });
}

test("fill analytics uses English labels and hides tabs for a single selected pair", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "EN", exact: true }).click();
  await page.getByRole("tab", { name: /Demo/ }).click();
  await page.getByRole("button", { name: "Open test session", exact: true }).click();
  await page.getByRole("button", { name: "Analytics", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("tablist")).toHaveCount(0);
  await expect(dialog.getByRole("heading", { name: "Occupancy by day" })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Weekdays", exact: true })).toBeVisible();
});
