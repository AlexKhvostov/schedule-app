import { expect, test } from "@playwright/test";

test.use({ viewport: { width: 360, height: 740 }, hasTouch: true });

for (const theme of ["dark", "light"]) {
  for (const language of ["ru", "en"]) {
    test(`mobile pencil explains editing zoom in ${theme} ${language}`, async ({ page }, testInfo) => {
      await page.clock.setFixedTime(new Date("2026-12-12T09:00:00Z"));
      await page.addInitScript(theme => localStorage.setItem("v2-ui-theme", theme), theme);
      await page.goto("/#schedule");
      if (language === "en") await page.getByRole("button", { name: "EN", exact: true }).tap();
      await page.getByRole("tab", { name: language === "ru" ? /Демо/ : /Demo/ }).tap();
      await page.getByRole("button", { name: language === "ru" ? "Войти для проверки" : "Open test session" }).tap();
      const edit = page.locator(".v2-mobile-edit");
      const hint = page.locator(".v2-mobile-edit-tip");
      const grid = page.locator(".v2-opt");
      const zoomIn = page.locator(".v2-mobile-zoom button").last();
      await expect(edit).toHaveAttribute("aria-disabled", "true");
      await expect(hint).toBeHidden();

      // Real touch bypasses Playwright's aria-disabled guard, as a finger does.
      const tapPencil = async () => {
        const box = (await edit.boundingBox())!;
        await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
      };
      await tapPencil();
      await expect(hint).toBeVisible();
      await expect(hint).toHaveText(language === "ru"
        ? "Слишком мелкий масштаб. Увеличьте до 75%, чтобы включить редактирование."
        : "The grid is too small. Zoom in to 75% to enable editing.");
      await expect(edit).toHaveAttribute("aria-describedby", await hint.getAttribute("id") ?? "");
      await expect(edit).toHaveAttribute("aria-pressed", "false");
      await expect(grid).not.toHaveClass(/is-edit/);
      const box = (await hint.boundingBox())!;
      const pencil = (await edit.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(8);
      expect(box.x + box.width).toBeLessThanOrEqual(352);
      expect(box.y).toBeGreaterThanOrEqual(8);
      expect(box.y + box.height).toBeLessThanOrEqual(pencil.y);
      await page.screenshot({ path: testInfo.outputPath(`mobile-edit-hint-${theme}-${language}.png`) });

      // Toggle, Escape, outside touch, scrolling and keyboard activation.
      await tapPencil();
      await expect(hint).toBeHidden();
      await tapPencil();
      await page.keyboard.press("Escape");
      await expect(hint).toBeHidden();
      await tapPencil();
      await page.touchscreen.tap(4, 4);
      await expect(hint).toBeHidden();
      await edit.focus();
      await page.keyboard.press("Enter");
      await expect(hint).toBeVisible();
      await page.locator(".v2-opt-sheet").evaluate(node => node.scrollTop += 30);
      await expect(hint).toBeHidden();
      await tapPencil();
      await zoomIn.tap();
      await expect(hint).toBeHidden();
      for (let step = 0; step < 12 && await edit.getAttribute("aria-disabled") === "true"; step++) {
        await zoomIn.tap();
      }
      await expect(edit).toHaveAttribute("aria-disabled", "false");
      await edit.tap();
      await expect(edit).toHaveAttribute("aria-pressed", "true");
      await expect(grid).toHaveClass(/is-edit/);
      await expect(hint).toBeHidden();
      await edit.tap();
      await expect(edit).toHaveAttribute("aria-pressed", "false");
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    });
  }
}
