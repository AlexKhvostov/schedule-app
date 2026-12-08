import { expect, test, type Page } from "@playwright/test";
import { fixture } from "./scheduleLiveFixture";
import { entryFixture } from "./entryFixture";

async function authEvent(page: Page, userId?: string) {
  await page.evaluate(id => {
    const key = "sb-schedule-fixture-auth-token";
    const session = JSON.parse(localStorage.getItem(key)!);
    if (id) {
      session.user.id = id;
      const payload = { sub: id, exp: 2208988800 };
      session.access_token = `${btoa(JSON.stringify({ alg: "HS256", typ: "JWT" }))}.${btoa(JSON.stringify(payload))}.fixture`;
      localStorage.setItem(key, JSON.stringify(session));
    }
    const channel = new BroadcastChannel(key);
    channel.postMessage({ event: "SIGNED_IN", session }); channel.close();
  }, userId);
}

test("entry uses one Auth verification and one snapshot; schedule does not reload the profile", async ({ page }) => {
  const requests: string[] = [];
  page.on("request", request => requests.push(new URL(request.url()).pathname));
  await fixture(page);
  expect(requests.filter(path => path === "/auth/v1/user")).toHaveLength(1);
  expect(requests.filter(path => path.endsWith("/rpc/load_member_entry"))).toHaveLength(1);
  expect(requests.filter(path => path.endsWith("/rpc/member_access_context"))).toHaveLength(0);
  // Navigating away/back reuses the verified parent profile as well.
  await page.goto("/#profile");
  await expect(page.getByRole("button", { name: "На сайте", exact: true })).toBeVisible();
  await page.goto("/#schedule");
  await expect(page.locator(".v2-opt-sheet")).toBeVisible();
  expect(requests.filter(path => path.endsWith("/rpc/load_member_entry"))).toHaveLength(1);
});

test("directory changes refresh the shared profile once and update the brush", async ({ page }) => {
  const state = await fixture(page);
  let reads = 0;
  await page.route("**/rpc/load_member_entry", route => {
    reads++;
    return route.fulfill({ json: entryFixture({ markTag: "ZZ", markBg: "#ff0000", tables: 3 }) });
  });
  state.network.broadcast("directory");
  await expect.poll(() => page.evaluate(() => JSON.parse(sessionStorage.getItem("v2-session")!).markTag)).toBe("ZZ");
  await expect(page.locator(".v2-sched-bar")).toContainText("ZZ");
  expect(reads).toBe(1);
});

test("RPC failure cannot grant access or recreate a profile", async ({ page }) => {
  const requests: string[] = [];
  await fixture(page);
  page.on("request", request => requests.push(request.url()));
  await page.route("**/rpc/load_member_entry", route => route.fulfill({ status: 503, json: { message: "snapshot unavailable" } }));
  await page.reload();
  await expect(page.locator(".v2-boot button")).toBeVisible({ timeout: 20000 });
  await expect(page.locator(".v2-opt-sheet")).not.toBeVisible();
  expect(requests.some(url => url.includes("self_create_profile"))).toBe(false);
});

test("profile refresh preserves the selected table preset", async ({ page }) => {
  const state = await fixture(page);
  state.configuration.settings.count_tables = true;
  await page.route("**/member_table_presets?**", route => route.fulfill({ json: [{ tables: 1 }, { tables: 6 }] }));
  await page.reload();
  await expect(page.locator(".v2-opt-sheet")).toBeVisible();
  await page.getByTitle("Редактирование", { exact: true }).click();
  await page.getByRole("button", { name: "Выбор кисти столов" }).click();
  await page.getByRole("button", { name: "6 столов", exact: true }).click();
  let reads = 0;
  await page.route("**/rpc/load_member_entry", route => {
    reads++;
    return route.fulfill({ json: entryFixture({ markTag: "ZZ" }) });
  });
  await authEvent(page);
  await expect(page.locator(".v2-sched-bar")).toContainText("ZZ");
  expect(reads).toBe(1);
  const cell = page.locator('[data-slot][data-variant="nitro"][data-limit="50"]:not(.is-past):not(.is-lock):not(.is-on)').first();
  await cell.click();
  await expect.poll(() => state.writes.length).toBe(1);
  expect(state.writes[0].p_place).toEqual(expect.arrayContaining([expect.objectContaining({ tables: 6 })]));
});

test("switching accounts discards the pending old profile and its late block response", async ({ page }) => {
  await fixture(page);
  let release!: () => void;
  const delayed = new Promise<void>(resolve => { release = resolve; });
  let first = true, oldStarted = false, oldFinished = false;
  await page.route("**/rpc/load_member_entry", async route => {
    if (first) {
      first = false; oldStarted = true; await delayed;
      await route.fulfill({ json: entryFixture({ access: "blocked", blockReason: "manual", permissions: [] }) }).catch(() => {});
      oldFinished = true;
    } else {
      await route.fulfill({ json: entryFixture({ id: "member-new", nick: "New", markTag: "NN" }, "auth-new") });
    }
  });
  await authEvent(page);
  await expect.poll(() => oldStarted).toBe(true);
  await page.route("**/auth/v1/user", route => route.fulfill({ json: {
    id: "auth-new", aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {},
  } }));
  await authEvent(page, "auth-new");
  await expect.poll(() => page.evaluate(() => JSON.parse(sessionStorage.getItem("v2-session") ?? "null")?.memberId)).toBe("member-new");
  release(); await expect.poll(() => oldFinished).toBe(true);
  await expect(page.locator(".v2-opt-sheet")).toBeVisible();
  await expect(page.locator(".v2-sched-bar")).toContainText("NN");
  expect(await page.evaluate(() => JSON.parse(sessionStorage.getItem("v2-session")!).memberId)).toBe("member-new");
});
