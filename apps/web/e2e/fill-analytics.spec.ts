import { expect, test } from "@playwright/test";

for (const theme of ["light", "dark"] as const) {
  test(`fill analytics: pair tabs, calendar, half-hour map and zero data requests (${theme})`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.clock.setFixedTime(new Date("2026-11-15T10:00:00Z"));
    await page.addInitScript(theme => {
      localStorage.setItem("v2-ui-theme", theme);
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
    await expect(dialog.locator("[data-fill-cell]")).toHaveCount(7 * 48);
    const calendar = dialog.getByRole("region", { name: "По дням месяца", exact: true });
    await expect(calendar.getByRole("button")).toHaveCount(30);
    const hourBox = (await dialog.locator(".v2-fill-chart").boundingBox())!;
    const calendarBox = (await calendar.boundingBox())!;
    expect(calendarBox.x).toBeGreaterThan(hourBox.x + hourBox.width);
    await dialog.getByRole("tab", { name: "N100", exact: true }).click();
    await expect(dialog.locator("[data-fill-pair]")).toHaveAttribute("data-fill-pair", "nitro:100");
    await dialog.getByRole("tab", { name: "N100", exact: true }).press("ArrowRight");
    await expect(dialog.getByRole("tab", { name: "E50", exact: true })).toBeFocused();
    await expect(dialog.locator("[data-fill-pair]")).toHaveAttribute("data-fill-pair", "regular:50");
    await dialog.getByRole("tab", { name: "N50", exact: true }).click();
    await dialog.screenshot({ path: `../../memory/tasks/fill-analytics/desktop-${theme}.png` });
    await calendar.getByRole("button").nth(4).click();
    await expect(dialog.getByRole("button", { name: "Дни месяца", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(dialog.locator("[data-fill-cell]")).toHaveCount(30 * 48);
    await expect(dialog.getByLabel("День", { exact: true })).toHaveValue("4");
    await dialog.getByLabel("Время", { exact: true }).selectOption("47");
    await expect(dialog.getByRole("status")).toContainText("23:30–24:00");
    await dialog.locator('[data-fill-cell="4:47"]').press("ArrowUp");
    await expect(dialog.locator('[data-fill-cell="3:47"]')).toBeFocused();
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
    await dialog.screenshot({ path: `../../memory/tasks/fill-analytics/mobile-${theme}.png` });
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
  await expect(dialog.getByRole("heading", { name: "Occupancy heatmap" })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Weekdays", exact: true })).toBeVisible();
});
