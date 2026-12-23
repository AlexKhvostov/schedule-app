import { expect, test, type Page } from "@playwright/test";
import { SEED_MEMBERS } from "../src/schedule/members";

const discordId = "123456789012345678";
async function demo(page: Page, theme: string, language = "ru", player = "RP-415") {
  await page.clock.setFixedTime(new Date("2026-11-03T08:00:00Z"));
  const members = SEED_MEMBERS.map(member => ({ ...member, plays: [{ id: `discord-${member.id}`, roomId: "winamax", nick: member.room,
    limits: ["50"], nitroLimits: ["50"], regularLimits: ["50"], kinds: ["nitro", "regular"], nickHistory: [] }] })).map(member => member.id === "RP-104"
    ? { ...member, discordId, discordDisplay: "Discord Player", name: "Алексей" }
    : member.id === "RP-221" ? { ...member, discordId: "" } : member);
  await page.addInitScript(({ members, theme, language }) => {
    localStorage.setItem("v2-club-members", JSON.stringify(members));
    localStorage.setItem("v2-ui-theme", theme);
    localStorage.setItem("lang", language);
  }, { members, theme, language });
  await page.goto("/#schedule");
  await page.getByRole("tab", { name: /Демо|Demo/ }).click();
  await page.locator(".v2-dev-login select").selectOption(player);
  await page.getByRole("button", { name: /Войти для проверки|Open test session/ }).click();
}

for (const theme of ["dark", "light"]) test(`player names open the internal card; Discord opens only from its actions (${theme})`, async ({ page, context }, testInfo) => {
  await demo(page, theme);
  const popups: Page[] = [];
  context.on("page", popup => popups.push(popup));
  await context.route("https://discord.com/users/**", route => route.fulfill({ contentType: "text/html", body: "<title>Discord profile fixture</title>Profile destination" }));
  await page.getByRole("button", { name: "Игроки", exact: true }).click();
  const row = page.locator('.v2-people-row[data-member="RP-104"]');
  const checked = await row.getByRole("switch").getAttribute("aria-checked");
  await expect(page.locator('.v2-roster-float a[href*="discord"]')).toHaveCount(0);
  await row.locator(".v2-person-identity-primary").click();
  const card = page.locator(".v2-user-card");
  await expect(card).toBeVisible();
  expect(popups).toHaveLength(0);
  await expect(card.locator(".v2-user-accounts dd")).toHaveText(["Discord Player", "PolarWin"]);
  await expect(card.locator(".v2-user-accounts a, .v2-user-account-details a")).toHaveCount(0);
  const browser = card.locator(".v2-discord-profile-browser");
  const app = card.locator(".v2-discord-profile-app");
  await expect(app).toHaveText("Профиль Discord");
  await expect(app).toHaveAttribute("href", `discord://-/users/${discordId}`);
  await expect(browser).toHaveText("В браузере");
  await expect(browser).toHaveAttribute("href", `https://discord.com/users/${discordId}`);
  const popup = page.waitForEvent("popup");
  await browser.click();
  const profile = await popup;
  await expect(profile).toHaveURL(`https://discord.com/users/${discordId}`);
  await profile.close();
  await browser.focus();
  const keyboardPopup = page.waitForEvent("popup");
  await browser.press("Enter");
  await (await keyboardPopup).close();
  // Inspect the native destination without launching an external application during tests.
  await page.evaluate(() => document.addEventListener("click", event => {
    if ((event.target as Element).closest('a[href^="discord://"]')) event.preventDefault();
  }, true));
  await app.click();
  await expect(card).toBeVisible();
  await expect(row.getByRole("switch")).toHaveAttribute("aria-checked", checked!);
  await expect(card.getByRole("button", { name: "Открыть профиль", exact: true })).toBeEnabled();
  await page.locator(".v2-user-float").screenshot({ path: testInfo.outputPath(`discord-card-${theme}.png`) });
  await page.locator(".v2-user-float").getByRole("button", { name: "close", exact: true }).click();
  await row.focus(); await row.press("Enter");
  await expect(card).toBeVisible();
  expect(popups).toHaveLength(2);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(app).toBeVisible(); await expect(browser).toBeVisible();
  expect(await card.evaluate(node => node.getBoundingClientRect().right <= innerWidth && node.scrollWidth <= node.clientWidth)).toBe(true);
  await page.locator(".v2-user-float").screenshot({ path: testInfo.outputPath(`discord-card-mobile-${theme}.png`) });
  await expect(page).toHaveURL(/#schedule$/);
});

test("online names stay plain and a card without a Discord ID has no external actions", async ({ page }) => {
  await demo(page, "dark");
  await page.getByRole("button", { name: "На сайте", exact: true }).click();
  const panel = page.getByRole("dialog", { name: "На сайте", exact: true });
  await expect(panel.locator('a[href*="discord"]')).toHaveCount(0);
  await panel.getByRole("button", { name: "close", exact: true }).click();
  await page.getByRole("button", { name: "Игроки", exact: true }).click();
  await page.locator('.v2-people-row[data-member="RP-221"] .v2-person-identity-primary').click();
  await expect(page.locator(".v2-user-card")).toBeVisible();
  await expect(page.locator(".v2-user-card .v2-discord-actions")).toHaveCount(0);
});

test("ordinary players can use explicit Discord actions on a phone in English", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await demo(page, "dark", "en", "RP-221");
  await page.getByRole("button", { name: "Open tools", exact: true }).click();
  await page.getByRole("button", { name: "Players", exact: true }).click();
  await page.locator('.v2-people-row[data-member="RP-104"] .v2-person-identity-primary').click();
  const card = page.locator(".v2-user-card");
  await expect(card.getByRole("button", { name: "Open profile", exact: true })).toBeDisabled();
  await expect(card.locator(".v2-discord-profile-app")).toHaveText("Discord profile");
  await expect(card.locator(".v2-discord-profile-browser")).toHaveText("In browser");
  await expect(card.locator(".v2-discord-profile-app")).toHaveAttribute("href", `discord://-/users/${discordId}`);
  expect(await card.evaluate(node => node.getBoundingClientRect().right <= innerWidth && node.scrollWidth <= node.clientWidth)).toBe(true);
  await page.locator(".v2-user-float").screenshot({ path: testInfo.outputPath("discord-card-mobile-en.png") });
});
