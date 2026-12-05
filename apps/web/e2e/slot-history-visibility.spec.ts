import { expect, test } from "@playwright/test";

for (const theme of ["dark", "light"]) {
  test(`shared history visibility persists and updates an ordinary reader in ${theme}`, async ({ page, context }, info) => {
    test.setTimeout(60_000);
    await page.addInitScript(theme => localStorage.setItem("v2-ui-theme", theme), theme);
    await page.goto("/#admin-schedule");
    await page.getByRole("tab", { name: /Демо/ }).click();
    await page.getByRole("button", { name: "Войти для проверки" }).click();
    const toggle = page.getByRole("button", { name: "Показывать историю", exact: true });
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    await page.reload();
    await expect(toggle).toHaveAttribute("aria-pressed", "false");

    const reader = await context.newPage();
    await reader.goto("/#schedule");
    await reader.getByRole("tab", { name: /Демо/ }).click();
    await reader.locator(".v2-dev-login select").selectOption("RP-221");
    await reader.getByRole("button", { name: "Войти для проверки" }).click();
    const slot = reader.locator('[data-slot][data-mark="PL"]').first();
    const history = reader.locator(".v2-opt-tip").getByRole("button", { name: "История", exact: true });
    // The dense Demo may place the first mark outside the viewport. Finish
    // auto-scroll before opening a tooltip, which intentionally closes on scroll.
    await slot.scrollIntoViewIfNeeded();
    await reader.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await slot.click({ button: "right" });
    await expect(reader.locator(".v2-opt-tip")).toBeVisible();
    await expect(history).toHaveCount(0);

    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    await slot.click({ button: "right" });
    await expect(history).toBeVisible();
    await history.click();
    await expect(reader.getByRole("dialog", { name: "История слота", exact: true })).toBeVisible();
    await page.reload();
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    const controls = page.locator("section.v2-admin-card").filter({ has: page.getByRole("heading", { name: "Управление расписанием", exact: true }) });
    await controls.screenshot({ path: info.outputPath(`history-toggle-${theme}.png`) });
  });
}

test("the history control is translated and fits a phone", async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#admin-schedule");
  await page.getByRole("button", { name: "EN", exact: true }).click();
  await page.getByRole("tab", { name: /Demo/ }).click();
  await page.getByRole("button", { name: "Open test session" }).click();
  const toggle = page.getByRole("button", { name: "Show slot history", exact: true });
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect(toggle).toContainText("Events continue to be recorded when hidden.");
  const box = await toggle.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  await toggle.screenshot({ path: info.outputPath("history-toggle-phone-en.png") });
});
