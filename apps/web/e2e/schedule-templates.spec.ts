import { expect, test, type Page } from "@playwright/test";
import path from "node:path";
import { LIMIT_OPTIONS } from "../src/schedule/capacity";
import { ME, MARKS } from "../src/schedule/marks";
import { SEED_MEMBERS } from "../src/schedule/members";

async function open(page: Page, theme = "dark") {
  await page.clock.setFixedTime(new Date("2026-12-15T08:00:00Z"));
  await page.addInitScript(({ limits, me, other, theme, members }) => {
    localStorage.setItem("v2-club-members", JSON.stringify(members));
    localStorage.setItem("v2-ui-theme", theme);
    localStorage.setItem("lang", "ru");
    const store: Record<string, unknown> = {};
    for (const kind of ["nitro", "regular"]) for (const limit of limits) store[`2027-01:${kind}:${limit}`] = { days: 31, cells: [] };
    store["2027-01:nitro:50"] = { days: 31, cells: [[9, 21, [other]]] };
    store["2026-12:nitro:50"] = { days: 31, cells: [[11, 20, [me]]] };
    localStorage.setItem("v2-demo-schedule-v1", JSON.stringify(store));
  }, { limits: [...LIMIT_OPTIONS], me: ME, other: MARKS[0], theme, members: SEED_MEMBERS });
  await page.goto("/");
  await page.getByRole("tab", { name: /Демо/ }).click();
  await page.getByRole("button", { name: "Войти для проверки" }).click();
  await expect(page.locator(".v2-opt-sheet")).toBeVisible();
  if (!await page.getByTitle("Мой календарь").isVisible()) await page.getByRole("button", { name: "Открыть инструменты", exact: true }).click();
  await page.getByRole("button", { name: "Мой календарь", exact: true }).click();
  await page.getByRole("tab", { name: "План месяца", exact: true }).click();
  await expect(page.getByText("Загружаем план…")).toBeHidden();
}
const shots = (name: string) => path.resolve(`../../memory/tasks/schedule-templates/functional-audit/${name}.png`);
async function paint(page: Page, day = 10, start = 20, end = 24) {
  const row = page.locator(".template-grid .v2-mine-track").nth(day - 1);
  await row.scrollIntoViewIfNeeded();
  const box = (await row.boundingBox())!;
  const x = (half: number) => box.x + (half + .5) / 48 * box.width;
  await page.mouse.move(x(start), box.y + box.height / 2); await page.mouse.down();
  await page.mouse.move(x(end - 1), box.y + box.height / 2, { steps: 4 }); await page.mouse.up();
}
async function saved(page: Page) { await expect(page.locator(".template-save-state")).toHaveText("Сохранено"); }
async function setTables(page: Page, value: string) { await page.locator(".template-brush").getByLabel("Столы", { exact: true }).fill(value); }

test.describe("calendar plans fit mobile like Fact", () => {
  test.use({ viewport: { width: 375, height: 812 }, hasTouch: true });

  async function fits(page: Page) {
    await expect.poll(async () => page.locator(".calendar-workspace").evaluate(node => {
      const box = node.getBoundingClientRect();
      const grid = node.querySelector(".template-grid-scroll")!;
      const track = node.querySelector(".v2-mine-track")!.getBoundingClientRect();
      return box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight
        && grid.scrollWidth <= grid.clientWidth && track.left >= box.left && track.right <= box.right;
    })).toBe(true);
    await expect(page.locator(".template-grid .v2-mine-hour")).toHaveCount(24);
    await expect(page.locator(".template-grid .v2-mine-hour").last()).toHaveText("23");
  }

  for (const theme of ["dark", "light"]) for (const mode of ["План месяца", "План недели"]) {
    test(`${mode}, ${theme}: full day, scaled input and preview`, async ({ page }) => {
      await open(page, theme);
      await page.getByRole("tab", { name: "Факт", exact: true }).click();
      const factWidth = (await page.locator(".v2-mine-track").first().boundingBox())!.width;
      await page.getByRole("tab", { name: mode, exact: true }).click();
      await fits(page);
      expect(Math.abs((await page.locator(".v2-mine-track").first().boundingBox())!.width - factWidth)).toBeLessThan(2);
      await setTables(page, "2");
      await paint(page, 1, 0, 4); await saved(page);
      await paint(page, 1, 44, 48); await saved(page);
      await page.getByRole("group", { name: "Метка для рисования", exact: true }).getByRole("button", { name: "N100", exact: true }).click();
      await paint(page, 1, 44, 48); await saved(page);
      const week = mode === "План недели", lastDay = week ? 7 : 31;
      const last = (await page.locator(".template-grid .v2-mine-track").nth(lastDay - 1).boundingBox())!;
      await page.touchscreen.tap(last.x + last.width * 47.5 / 48, last.y + last.height / 2);
      await saved(page);
      const entries = await page.evaluate(type => JSON.parse(localStorage.getItem(`redparty.demo.plan.v1:RP-415:${type}`)!).entries, week ? "week" : "month");
      expect(entries).toEqual(expect.arrayContaining([
        expect.objectContaining({ day: 1, start: 0, end: 4, limit: "50" }),
        expect.objectContaining({ day: 1, start: 44, end: 48, limit: "50" }),
        expect.objectContaining({ day: 1, start: 44, end: 48, limit: "100" }),
        expect.objectContaining({ day: lastDay, start: 47, end: 48, limit: "100" }),
      ]));
      for (const viewport of [{ width: 320, height: 740 }, { width: 375, height: 812 }, { width: 390, height: 844 }, { width: 812, height: 375 }, { width: 1280, height: 900 }]) {
        await page.setViewportSize(viewport); await fits(page);
        if (viewport.width === 375 || viewport.width === 812) await page.locator(".calendar-workspace").screenshot({ path: shots(`fit-${week ? "week" : "month"}-${theme}-${viewport.width}`) });
      }
      await page.setViewportSize({ width: 375, height: 812 });
      await page.getByRole("button", { name: "Применить план", exact: true }).click();
      await expect(page.locator(".template-preview-banner")).toBeVisible(); await fits(page);
      await expect(page.locator(".status-add").first()).toBeVisible();
      await page.locator(".calendar-workspace").screenshot({ path: shots(`fit-preview-${week ? "week" : "month"}-${theme}`) });
    });
  }
});

for (const theme of ["dark", "light"]) for (const mode of ["План месяца", "План недели"]) {
  test(`parallel limits persist, stack and apply independently: ${mode}, ${theme}`, async ({ page }) => {
    await open(page, theme); await page.getByRole("tab", { name: mode, exact: true }).click();
    const week = mode === "План недели", day = week ? 7 : 10; // Sundays include the occupied January 10.
    const brush = page.getByRole("group", { name: "Метка для рисования", exact: true });
    await setTables(page, "2"); await paint(page, day); await saved(page);
    await brush.getByRole("button", { name: "N100", exact: true }).click();
    await setTables(page, "3"); await paint(page, day); await saved(page);
    const row = page.locator(".template-grid .v2-mine-track").nth(day - 1);
    await expect(row.locator(".template-chip")).toHaveCount(2);
    const bands = await row.locator(".template-chip").evaluateAll(els => els.map(el => { const b=el.getBoundingClientRect();return {top:b.top,bottom:b.bottom,height:b.height}; }).sort((a,b)=>a.top-b.top));
    expect(bands[0].bottom).toBeLessThanOrEqual(bands[1].top);
    expect(bands[0].height).toBeLessThan(10);
    expect((await row.boundingBox())!.height).toBeLessThanOrEqual(18);
    await expect(page.locator(".template-summary")).toContainText("Смен: 2 · 2 ч");
    // Clicking/erasing the selected N50 never erases the coincident N100.
    await brush.getByRole("button", { name: "N50", exact: true }).click(); await setTables(page, "2");
    await paint(page, day, 20, 21); await saved(page);
    await expect(row.locator(".template-chip")).toHaveCount(1);
    await expect(row.locator(".template-chip")).toContainText("N100");
    await paint(page, day); await saved(page);
    await page.getByRole("tab", { name: "Факт", exact: true }).click();
    await page.getByRole("tab", { name: mode, exact: true }).click();
    await expect(row.locator(".template-chip")).toHaveCount(2);
    const draft=await page.evaluate(type=>JSON.parse(localStorage.getItem(`redparty.demo.plan.v1:RP-415:${type}`)!),week?'week':'month');
    expect(draft.entries).toHaveLength(2);
    const transfer=page.getByRole("group", {name:"Что перенести в расписание",exact:true});
    await transfer.getByRole("checkbox", {name:"N50",exact:true}).uncheck();
    await expect(row.locator(".template-chip")).toHaveCount(1);
    await transfer.getByRole("checkbox", {name:"N50",exact:true}).check();
    await page.locator(".calendar-workspace").screenshot({path:path.resolve(`../../memory/tasks/plan-overlaps/${week?'week':'month'}-${theme}.png`)});
    const viewport=page.viewportSize()!;
    await page.setViewportSize({width:390,height:844});
    expect((await page.locator(".calendar-workspace").boundingBox())!.width).toBeLessThanOrEqual(390);
    expect((await row.boundingBox())!.height).toBeLessThanOrEqual(18);
    await expect(row.locator(".template-chip")).toHaveCount(2);
    await page.locator(".calendar-workspace").screenshot({path:path.resolve(`../../memory/tasks/plan-overlaps/${week?'week':'month'}-${theme}-phone.png`)});
    await page.setViewportSize(viewport);
    await page.getByRole("button", {name:"Применить план",exact:true}).click();
    await expect(page.locator(".template-totals")).toContainText(`Добавится: ${week?39:7} слотов · ${week?10:2} ч`);
    await page.getByRole("radio", {name:"Только целые смены",exact:true}).check();
    await expect(page.locator(".template-totals")).toContainText(`Добавится: ${week?36:4}`);
    const previewRow=page.locator(".template-grid .v2-mine-track").nth(9);
    await expect(previewRow.locator(".status-add")).toHaveCount(1);
    await expect(previewRow.locator(".status-add")).toContainText("N100");
    await page.getByRole("radio", {name:"Включая разрывы",exact:true}).check();
    await page.locator(".calendar-workspace").screenshot({path:path.resolve(`../../memory/tasks/plan-overlaps/preview-${week?'week':'month'}-${theme}.png`)});
    await page.getByRole("button", {name:"Применить",exact:true}).click();
    const confirmation=page.locator(".template-apply-dialog");
    await expect(confirmation.locator("tbody tr")).toHaveCount(2);
    await expect(confirmation.locator("tfoot td").nth(0)).toHaveText(String(week?39:7));
    await expect(confirmation.locator("tfoot td").nth(1)).toHaveText(String(week?10:2));
    await page.getByRole("button", {name:"Согласен, записать",exact:true}).click();
    await expect(page.getByRole("tab", {name:"Факт",exact:true})).toHaveAttribute("aria-selected","true");
    await expect(page.locator(".template-notice")).toHaveText(`Добавлено ${week?39:7} слотов · ${week?10:2} ч.`);
    const store=await page.evaluate(()=>JSON.parse(localStorage.getItem("v2-demo-schedule-v1")!));
    expect(store["2027-01:nitro:50"].cells).toHaveLength(week?20:4);
    expect(store["2027-01:nitro:100"].cells).toHaveLength(week?20:4);
    expect(store["2027-01:nitro:50"].cells.find((c:unknown[])=>c[0]===9&&c[1]===21)[2]).toEqual([MARKS[0]]);
    await page.locator(".calendar-workspace").screenshot({path:path.resolve(`../../memory/tasks/plan-overlaps/applied-${week?'week':'month'}-${theme}.png`)});
  });
}

test("monthly autosave, both methods, exact apply and existing fact", async ({ page }) => {
  await open(page); await setTables(page, "2"); await paint(page); await saved(page);
  await expect(page.getByRole("button", { name: "Сохранить план", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Применить план", exact: true }).click();
  await expect(page.locator(".template-preview-banner")).toContainText("Изменения ещё не сохранены");
  await expect(page.locator(".template-totals")).toContainText("Добавится: 3 слотов · 1.5 ч");
  await expect(page.locator(".status-existing")).toHaveCount(0);
  await expect(page.locator(".status-occupied")).toHaveAttribute("aria-label", /polar/);
  await page.getByRole("radio", { name: "Только целые смены", exact: true }).check();
  await expect(page.locator(".template-totals")).toContainText("Добавится: 0");
  await expect(page.getByRole("button", { name: "Применить", exact: true })).toBeDisabled();
  await page.getByRole("radio", { name: "Включая разрывы", exact: true }).check();
  await expect(page.locator(".template-totals")).toContainText("Добавится: 3");
  await page.locator(".calendar-workspace").screenshot({ path: shots("preview-dark") });
  await page.getByRole("button", { name: "Применить", exact: true }).click();await page.getByRole("button",{name:"Согласен, записать",exact:true}).click();
  await expect(page.getByRole("tab", { name: "Факт", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(page.locator(".template-notice")).toContainText("Добавлено 3 слотов");
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("v2-demo-schedule-v1")!));
  expect(stored["2027-01:nitro:50"].cells.filter((c: unknown[]) => c[0] === 9)).toHaveLength(4);
  expect(Object.keys(stored._templateOperations.receipts)).toHaveLength(1);
  await page.getByRole("tab", { name: "План месяца", exact: true }).click();
  await page.getByRole("button", { name: "Применить план", exact: true }).click();
  await expect(page.getByRole("dialog", {name:"В расписании уже есть ваши метки",exact:true})).toBeVisible();
  await expect(page.locator(".template-preview-banner")).toHaveCount(0);
});

for (const theme of ["dark", "light"]) test(`four permitted compact brush pairs and E100 painting in ${theme}`, async ({ page }) => {
  await open(page, theme);
  await page.evaluate(() => {
    const members = JSON.parse(localStorage.getItem("v2-club-members")!);
    members.find((m: { discord: string }) => m.discord === "you").plays[0].kinds = ["nitro", "regular"];
    localStorage.setItem("v2-club-members", JSON.stringify(members));
  });
  await page.getByRole("tab", { name: "Факт", exact: true }).click();
  await page.getByRole("tab", { name: "План месяца", exact: true }).click();
  const brush = page.getByRole("group", { name: "Метка для рисования", exact: true });
  await expect(brush.getByRole("button")).toHaveCount(4);
  await brush.getByRole("button", { name: "E100", exact: true }).click();
  const contrast = await page.locator(".template-tables input").evaluate(el => {
    const style = getComputedStyle(el);
    const lum = (c: string) => { const v = c.match(/[\d.]+/g)!.slice(0,3).map(Number).map(x => x / 255).map(x => x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4); return v[0]*.2126+v[1]*.7152+v[2]*.0722; };
    const a=lum(style.color),b=lum(style.backgroundColor); return (Math.max(a,b)+.05)/(Math.min(a,b)+.05);
  });
  expect(contrast).toBeGreaterThanOrEqual(4.5);
  await paint(page, 15); await saved(page);
  await expect(page.locator(".template-chip.is-regular")).toContainText("E100");
  await expect(page.locator(".template-chip.is-regular .v2-chip-face")).toHaveCSS("color", theme === "dark" ? "rgb(0, 0, 0)" : "rgb(255, 255, 255)");
  await page.locator(".calendar-workspace").screenshot({ path: shots(`four-pairs-${theme}`) });
});

for (const theme of ["dark", "light"]) for (const mode of ["План месяца", "План недели"]) {
  test(`brush, autosave, live drag and selective application: ${mode}, ${theme}`, async ({ page }) => {
    await open(page, theme); await page.getByRole("tab", { name: mode, exact: true }).click();
    const brush = page.getByRole("group", { name: "Метка для рисования", exact: true });
    await expect(brush.getByRole("button", { name: "N50", exact: true })).toBeVisible();
    await expect(brush.getByRole("button", { name: /N250/ })).toHaveCount(0);
    await setTables(page,"3");
    const day = mode === "План недели" ? 2 : 10;
    const row = page.locator(".template-grid .v2-mine-track").nth(day-1);
    await row.scrollIntoViewIfNeeded(); let box=(await row.boundingBox())!;
    const point=(half: number) => box.x+(half+.5)/48*box.width;
    await page.mouse.move(point(20),box.y+8); await page.mouse.down();
    expect((await page.locator(".template-selection").boundingBox())!.width).toBeLessThanOrEqual(box.width/48+1);
    await page.mouse.move(point(23),box.y+8,{steps:5});
    await expect(page.locator(".template-selection")).toHaveAttribute("data-start","20");
    await expect(page.locator(".template-selection")).toHaveAttribute("data-end","24");
    await expect(page.locator(".template-selection > *")).toHaveCount(0);
    await page.locator(".calendar-workspace").screenshot({path:shots(`selection-${mode === "План недели" ? "week" : "month"}-${theme}`)});
    await page.mouse.up(); await saved(page);
    const chip=page.locator(".template-chip").first();
    await expect(chip.locator(".template-chip-tables")).toHaveText("3");
    const c=(await chip.boundingBox())!,tb=(await chip.locator(".template-chip-tables").boundingBox())!;
    expect(c.x+c.width-tb.x-tb.width).toBeLessThanOrEqual(3);
    expect(c.y+c.height-tb.y-tb.height).toBeLessThanOrEqual(2);
    await row.scrollIntoViewIfNeeded();box=(await row.boundingBox())!;
    await page.mouse.move(point(23),box.y+8);await page.mouse.down();await page.mouse.move(point(20),box.y+8,{steps:5});
    await expect(page.locator(".template-selection")).toHaveAttribute("data-start","20");
    await expect(page.locator(".template-selection")).toHaveAttribute("data-end","24");
    await page.mouse.up();
    await brush.getByRole("button",{name:"N100",exact:true}).click();await paint(page,day,26,30);await saved(page);
    await expect(page.locator(".template-summary")).toContainText("Смен: 2 · 4 ч · Столы: 3");
    const transfer=page.getByRole("group",{name:"Что перенести в расписание",exact:true});
    await transfer.getByRole("checkbox",{name:"N100",exact:true}).uncheck();
    await expect(page.locator(".template-chip")).toHaveCount(1);
    await page.locator(".calendar-workspace").screenshot({path:shots(`brush-${mode === "План недели" ? "week" : "month"}-${theme}`)});
    await page.getByRole("button",{name:"Применить план",exact:true}).click();
    await expect(page.locator(".template-preview-banner")).toContainText("Январь 2027");
    await expect(page.locator(".status-add")).not.toHaveCount(0);
    expect(await page.locator(".status-add").allTextContents()).not.toEqual(expect.arrayContaining([expect.stringContaining("N100")]));
    await page.getByRole("button",{name:"Применить",exact:true}).click();await page.getByRole("button",{name:"Согласен, записать",exact:true}).click();
    await expect(page.locator(".template-notice")).toContainText("Добавлено");
    const stored=await page.evaluate(()=>JSON.parse(localStorage.getItem("v2-demo-schedule-v1")!));
    expect(stored["2027-01:nitro:100"].cells).toHaveLength(0);
    const draft=await page.evaluate(type=>JSON.parse(localStorage.getItem(`redparty.demo.plan.v1:RP-415:${type}`)!),mode === "План недели" ? "week":"month");
    expect(draft.entries.map((e:{limit:string})=>e.limit)).toEqual(["50","100"]);
  });
}

test("changed schedule rejects the entire batch until a new preview is confirmed",async({page})=>{
  await open(page);await setTables(page,"2");await paint(page);await saved(page);
  await page.getByRole("button",{name:"Применить план",exact:true}).click();
  await expect(page.locator(".template-totals")).toContainText("Добавится: 3");
  const before=await page.evaluate(other=>{const store=JSON.parse(localStorage.getItem("v2-demo-schedule-v1")!);store["2027-01:nitro:50"].cells.push([9,23,[other]]);const raw=JSON.stringify(store);localStorage.setItem("v2-demo-schedule-v1",raw);return raw;},MARKS[1]);
  await page.getByRole("button",{name:"Применить",exact:true}).click();await page.getByRole("button",{name:"Согласен, записать",exact:true}).click();
  await expect(page.locator(".template-error")).toContainText("Ничего не записано");
  expect(await page.evaluate(()=>localStorage.getItem("v2-demo-schedule-v1"))).toBe(before);
  await page.getByRole("button",{name:"Обновить предпросмотр",exact:true}).click();
  await expect(page.locator(".template-totals")).toContainText("Добавится: 2");
  await page.getByRole("button",{name:"Применить",exact:true}).click();await page.getByRole("button",{name:"Согласен, записать",exact:true}).click();
  await expect(page.locator(".template-notice")).toContainText("Добавлено 2 слотов");
});

for(const theme of ["dark","light"])test(`weekly preview stays usable on a small phone in ${theme}`,async({page})=>{
  await open(page,theme);await page.getByRole("tab",{name:"План недели",exact:true}).click();await setTables(page,"2");await paint(page,2);await saved(page);
  await page.getByRole("button",{name:"Применить план",exact:true}).click();
  await expect(page.locator(".template-totals")).toContainText("Добавится: 16");
  await expect(page.locator(".template-grid .v2-mine-row")).toHaveCount(31);
  await page.setViewportSize({width:375,height:812});
  const calendar=page.locator(".calendar-workspace");
  await expect(page.getByRole("button",{name:"Применить",exact:true})).toBeVisible();
  const box=(await calendar.boundingBox())!;expect(box.x).toBeGreaterThanOrEqual(0);expect(box.x+box.width).toBeLessThanOrEqual(375);
  await calendar.screenshot({path:shots(`preview-mobile-${theme}`)});
});

for(const theme of ["dark","light"])test(`minimal controls and fact matrix geometry in ${theme}`,async({page})=>{
  await page.setViewportSize({width:1280,height:1000});await open(page,theme);await page.getByRole("tab",{name:"Факт",exact:true}).click();
  const calendar=page.locator(".calendar-workspace");
  const sizes=async()=>calendar.evaluate(el=>{const box=(s:string)=>{const r=el.querySelector(s)!.getBoundingClientRect();return{width:r.width,height:r.height};};return{window:{width:el.getBoundingClientRect().width,height:el.getBoundingClientRect().height},track:box(".v2-mine-track"),row:box(".v2-mine-row"),hours:box(".v2-mine-hours"),chip:box(".v2-mine-chip")};});
  const tabStyles=async()=>page.locator(".template-tabs").evaluate(el=>{
    const lum=(color:string)=>{const rgb=color.match(/[\d.]+/g)!.slice(0,3).map(Number).map(n=>n/255).map(n=>n<=.04045?n/12.92:((n+.055)/1.055)**2.4);return rgb[0]*.2126+rgb[1]*.7152+rgb[2]*.0722;};
    const contrast=(a:string,b:string)=>(Math.max(lum(a),lum(b))+.05)/(Math.min(lum(a),lum(b))+.05);
    const strip=getComputedStyle(el),active=getComputedStyle(el.querySelector('[aria-selected="true"]')!),inactive=getComputedStyle(el.querySelector('[aria-selected="false"]')!);
    return {active:active.backgroundColor,inactive:inactive.backgroundColor,strip:strip.backgroundColor,text:contrast(inactive.color,inactive.backgroundColor),activeText:contrast(active.color,active.backgroundColor),edge:contrast(inactive.borderTopColor,strip.backgroundColor),height:el.getBoundingClientRect().height};
  });
  const tabs=await tabStyles();expect(tabs.active).not.toBe(tabs.inactive);expect(tabs.inactive).not.toBe(tabs.strip);
  expect(tabs.text).toBeGreaterThanOrEqual(4.5);expect(tabs.activeText).toBeGreaterThanOrEqual(4.5);expect(tabs.edge).toBeGreaterThanOrEqual(3);expect(tabs.height).toBeLessThanOrEqual(32);
  await page.locator('.template-tabs').screenshot({path:shots(`tabs-fact-${theme}`)});
  const fact=await sizes();await calendar.screenshot({path:shots(`fact-${theme}`)});
  for(const mode of ["План месяца","План недели"]){
    await page.getByRole("tab",{name:mode,exact:true}).click();await setTables(page,"2");await paint(page,mode === "План месяца"?10:2);await saved(page);
    expect(await tabStyles()).toEqual(tabs);
    await page.locator('.template-tabs').screenshot({path:shots(`tabs-${mode === "План месяца"?"month":"week"}-${theme}`)});
    const plan=await sizes();expect(plan.window.width).toBe(fact.window.width);expect(plan.track).toEqual(fact.track);expect(plan.row).toEqual(fact.row);expect(plan.hours).toEqual(fact.hours);expect(plan.chip.height).toBe(fact.chip.height);
    expect(plan.window.height).toBeLessThan(fact.window.height+100);
    expect(await page.locator(".template-brush").evaluate(el=>el.getBoundingClientRect().height)).toBeLessThan(38);
    expect(await page.locator(".template-transfer").evaluate(el=>el.getBoundingClientRect().height)).toBeLessThan(100);
    await expect(page.getByRole("button",{name:"Интервал",exact:true})).toHaveCount(0);
    await expect(calendar.locator(".template-editor, .template-toolbar, select")).toHaveCount(0);
    await calendar.screenshot({path:shots(`minimal-${mode === "План месяца"?"month":"week"}-${theme}`)});
  }
});

test("rapid edits save before switching or closing without confirmation, and survive reload",async({page})=>{
  await open(page);let dialogs=0;page.on("dialog",async d=>{dialogs++;await d.dismiss();});
  await paint(page,1);await paint(page,2);await paint(page,3);
  await page.getByRole("tab",{name:"План недели",exact:true}).click();
  await page.getByRole("tab",{name:"План месяца",exact:true}).click();
  await expect(page.locator(".template-chip")).toHaveCount(3);
  await paint(page,4);
  await page.locator(".calendar-workspace").getByRole("button",{name:"close",exact:true}).click();
  await expect(page.locator(".calendar-workspace")).toHaveCount(0);
  await page.getByTitle("Мой календарь").click();await page.getByRole("tab",{name:"План месяца",exact:true}).click();
  await expect(page.locator(".template-chip")).toHaveCount(4);await saved(page);
  await page.reload();await page.getByTitle("Мой календарь").click();await page.getByRole("tab",{name:"План месяца",exact:true}).click();
  await expect(page.locator(".template-chip")).toHaveCount(4);expect(dialogs).toBe(0);
});

test("failed autosave keeps the shift visible and exposes an explicit retry",async({page})=>{
  await open(page);
  await page.evaluate(()=>{const original=Storage.prototype.setItem;let once=true;Storage.prototype.setItem=function(key,value){if(key.startsWith("redparty.demo.plan.v1:")&&once){once=false;throw Error("offline");}return original.call(this,key,value);};});
  await paint(page);await expect(page.locator(".template-save-state")).toHaveText("Не сохранено");
  await expect(page.locator(".template-chip")).toHaveCount(1);
  expect(await page.evaluate(()=>localStorage.getItem("redparty.demo.plan.v1:RP-415:month"))).toBeNull();
  await page.getByRole("button",{name:"Повторить сохранение",exact:true}).click();await saved(page);
  expect(await page.evaluate(()=>JSON.parse(localStorage.getItem("redparty.demo.plan.v1:RP-415:month")!).entries.length)).toBe(1);
});

for (const conflict of [false,true]) test(`unsaved plan survives navigation without overwriting server changes: ${conflict}`,async({page})=>{
  // Keep the draggable calendar below the navigation while leaving it open.
  await page.setViewportSize({width:1280,height:1000});
  await open(page);
  await page.evaluate(()=>{const original=Storage.prototype.setItem;let once=true;Storage.prototype.setItem=function(key,value){if(key.startsWith("redparty.demo.plan.v1:")&&once){once=false;throw Error("offline");}return original.call(this,key,value);};});
  await paint(page);await expect(page.locator(".template-save-state")).toHaveText("Не сохранено");
  await page.getByRole("navigation",{name:"Меню"}).getByRole("button",{name:"Dashboard",exact:true}).click();
  await expect(page.locator(".calendar-workspace")).toHaveCount(0);
  if(conflict)await page.evaluate(()=>localStorage.setItem("redparty.demo.plan.v1:RP-415:month",JSON.stringify({type:"month",revision:1,entries:[{day:1,start:0,end:2,variant:"nitro",limit:"50",tables:2}]})));
  const reopen=async()=>{
    await page.getByRole("navigation",{name:"Меню"}).getByRole("button",{name:"Расписание",exact:true}).click();
    await page.getByTitle("Мой календарь").click();await page.getByRole("tab",{name:"План месяца",exact:true}).click();
    await expect(page.locator(".template-notice")).toContainText("Восстановлены несохранённые изменения");
  };
  await reopen();
  if(conflict){
    await expect(page.locator(".template-error")).toContainText("План изменён в другом окне");
    await page.getByRole("navigation",{name:"Меню"}).getByRole("button",{name:"Dashboard",exact:true}).click();
    await reopen();await expect(page.locator(".template-error")).toContainText("План изменён в другом окне");
    expect(await page.evaluate(()=>JSON.parse(localStorage.getItem("redparty.demo.plan.v1:RP-415:month")!).entries[0].day)).toBe(1);
    await page.getByRole("button",{name:"Перезаписать моим вариантом",exact:true}).click();
  }
  await saved(page);
  expect(await page.evaluate(()=>JSON.parse(localStorage.getItem("redparty.demo.plan.v1:RP-415:month")!).entries[0].day)).toBe(10);
  expect(await page.evaluate(()=>sessionStorage.getItem("redparty.plan.draft.v1:RP-415:month"))).toBeNull();
});

test("keyboard paints and removes without the old interval form",async({page})=>{
  await open(page);const row=page.locator(".template-grid .v2-mine-track").first();await row.focus();await row.press("Home");await row.press("ArrowRight");await row.press("Enter");await saved(page);
  await expect(page.locator(".template-chip")).toHaveCount(1);await row.press("Enter");await saved(page);await expect(page.locator(".template-chip")).toHaveCount(0);
});

test("another window's plan is overwritten only by the explicit recovery action", async ({page}) => {
  await open(page);
  await page.evaluate(() => localStorage.setItem("redparty.demo.plan.v1:RP-415:month", JSON.stringify({type:"month",revision:1,entries:[{day:1,start:0,end:2,variant:"nitro",limit:"50",tables:2}]})));
  await paint(page,10); await expect(page.locator(".template-error")).toContainText("План изменён в другом окне");
  expect(await page.evaluate(()=>JSON.parse(localStorage.getItem("redparty.demo.plan.v1:RP-415:month")!).entries[0].day)).toBe(1);
  await page.getByRole("button",{name:"Перезаписать моим вариантом",exact:true}).click(); await saved(page);
  expect(await page.evaluate(()=>JSON.parse(localStorage.getItem("redparty.demo.plan.v1:RP-415:month")!).entries[0].day)).toBe(10);
});


for (const theme of ["dark", "light"]) test(`plan and preview help show real samples, clear reasons and public owners in ${theme}`, async ({page}) => {
  await open(page, theme);
  const info = page.getByRole("button", {name:"Как пользоваться планом",exact:true});
  await info.click();
  const help = page.getByRole("dialog", {name:"Как пользоваться планом",exact:true});
  await expect(help).toBeVisible();
  await expect(help.locator(".template-state-sample")).toHaveCount(4);
  await expect(help).toContainText("План сохраняется автоматически");
  await expect(help).toContainText("цвет обозначает лимит");
  await help.screenshot({path:shots(`help-plan-${theme}`)});
  await page.setViewportSize({width:1270,height:720});
  await expect(help).toBeHidden();
  await info.click();
  await page.keyboard.press("Escape");
  await expect(help).toBeHidden();
  await expect(info).toHaveAttribute("aria-expanded","false");
  await setTables(page,"2");
  await paint(page,10,20,24); await paint(page,12,20,22); await saved(page);
  await page.getByRole("button",{name:"Применить план",exact:true}).click();
  await page.getByRole("button",{name:"Как читать предпросмотр",exact:true}).click();
  const previewHelp=page.getByRole("dialog",{name:"Как читать предпросмотр",exact:true});
  await expect(previewHelp.locator(".template-state-sample")).toHaveCount(3);
  await expect(previewHelp).toContainText("штриховкой без рамки");
  await previewHelp.screenshot({path:shots(`help-preview-${theme}`)});
  await page.getByRole("button",{name:"Закрыть инструкцию",exact:true}).click();
  const skipped=page.locator(".status-occupied");
  await skipped.scrollIntoViewIfNeeded();await skipped.hover();
  const tip=page.getByRole("tooltip");
  await expect(tip).toContainText("свободных мест");
  await expect(tip).toContainText("Места заняли:");
  await expect(tip).toContainText("polar");
  await expect(tip).toContainText("10:30–11:00");
  const tipBox=(await tip.boundingBox())!, markBox=(await skipped.boundingBox())!;expect(tipBox.x).toBeGreaterThanOrEqual(0);expect(tipBox.x+tipBox.width).toBeLessThanOrEqual(1280);
  expect(Math.abs(tipBox.x-(markBox.x+markBox.width/2))).toBeLessThan(20);
  expect(Math.abs(tipBox.y-(markBox.y+markBox.height/2))).toBeLessThan(20);
  expect(tipBox.width).toBeLessThanOrEqual(230);
  await tip.screenshot({path:shots(`occupied-tip-${theme}`)});
  await tip.hover();await expect(tip).toBeVisible();
  await page.keyboard.press("Escape");await expect(tip).toHaveCount(0);
  await expect(page.locator(".status-add").first()).toHaveAttribute("data-state","add");
  expect(await page.locator(".status-add").first().evaluate(el=>getComputedStyle(el).outlineStyle)).toBe("solid");
  const occupiedAlpha=await skipped.evaluate(el=>Number(getComputedStyle(el).backgroundColor.match(/[\d.]+/g)?.[3]));
  expect(occupiedAlpha).toBeGreaterThanOrEqual(.05);expect(occupiedAlpha).toBeLessThanOrEqual(.2);
  await expect(skipped).toHaveCSS("outline-style","none");
  expect(await skipped.evaluate(el=>getComputedStyle(el).backgroundImage)).toContain("45deg");
  await expect(skipped.locator(".v2-chip-face")).toBeHidden();
  await skipped.focus(); await expect(skipped).toHaveCSS("outline-style","solid");
  await page.keyboard.press("Escape"); await skipped.evaluate(el=>(el as HTMLElement).blur());
  expect(await skipped.evaluate(el=>getComputedStyle(el).backgroundColor)).toBe(await page.locator(".template-legend [data-state=occupied]").evaluate(el=>getComputedStyle(el).backgroundColor));
  await expect(page.locator(".template-legend")).toContainText("Занято другим игроком");
  await expect(page.locator(".template-legend")).toContainText("Пропуск по правилам");
  await expect(page.locator(".template-legend")).toContainText("Добавится (рамка)");
  const skipSample=page.locator('.template-legend [data-state="skipped"]');
  await expect(skipSample).toHaveCSS("background-color","rgba(0, 0, 0, 0)");
  await expect(skipSample).toHaveCSS("outline-style","dashed");
  expect(await skipSample.evaluate(el=>getComputedStyle(el).backgroundImage)).toContain("135deg");
  const addSample=page.locator('.template-legend [data-state="add"]');
  await expect(addSample).toHaveCSS("background-color","rgba(0, 0, 0, 0)");
  await expect(addSample).toHaveCSS("outline-style","solid");
  await expect(addSample).toBeEmpty();
  const legendContrast=await page.locator('.template-legend').evaluate(el=>{
    const lum=(color:string)=>{const rgb=color.match(/[\d.]+/g)!.slice(0,3).map(Number).map(n=>n/255).map(n=>n<=.04045?n/12.92:((n+.055)/1.055)**2.4);return rgb[0]*.2126+rgb[1]*.7152+rgb[2]*.0722;};
    const ratio=(a:string,b:string)=>(Math.max(lum(a),lum(b))+.05)/(Math.min(lum(a),lum(b))+.05);
    const panel=getComputedStyle(el),add=getComputedStyle(el.querySelector('[data-state="add"]')!),skip=getComputedStyle(el.querySelector('[data-state="skipped"]')!);
    return {text:ratio(panel.color,panel.backgroundColor),green:ratio(add.outlineColor,panel.backgroundColor),skip:ratio(skip.outlineColor,panel.backgroundColor)};
  });
  expect(legendContrast.text).toBeGreaterThanOrEqual(4.5);expect(legendContrast.green).toBeGreaterThanOrEqual(3);expect(legendContrast.skip).toBeGreaterThanOrEqual(3);
  await page.locator(".calendar-workspace").screenshot({path:shots(`preview-states-${theme}`)});
  await page.getByRole("radio",{name:"Только целые смены",exact:true}).check();
  await expect(page.locator(".status-whole")).not.toHaveCount(0);
  await expect(page.locator(".status-whole").first()).toHaveCSS("background-color","rgba(0, 0, 0, 0)");
  await page.locator(".calendar-workspace").screenshot({path:shots(`preview-whole-${theme}`)});
  await page.locator(".status-whole").first().hover();
  await expect(tip).toContainText("Часть смены недоступна");
  await expect(tip).toContainText("Причина пропуска смены");
  await expect(tip).toContainText("polar");
});

test.describe("touch preview explanations",()=>{
  test.use({hasTouch:true});
  test("help and occupied reason are usable by tapping on a phone",async({page})=>{
    await open(page);await setTables(page,"2");await paint(page);await saved(page);
    await page.getByRole("button",{name:"Применить план",exact:true}).tap();
    await page.setViewportSize({width:375,height:812});
    await page.getByRole("button",{name:"Как читать предпросмотр",exact:true}).tap();
    const help=page.getByRole("dialog",{name:"Как читать предпросмотр",exact:true});
    await expect(help).toBeVisible();const h=(await help.boundingBox())!;expect(h.x).toBeGreaterThanOrEqual(0);expect(h.x+h.width).toBeLessThanOrEqual(375);expect(h.y+h.height).toBeLessThanOrEqual(812);
    await help.screenshot({path:shots("help-phone")});
    await page.getByRole("button",{name:"Закрыть инструкцию",exact:true}).tap();
    await page.locator(".status-occupied").tap();
    const tip=page.getByRole("tooltip");await expect(tip).toContainText("polar");
    const b=(await tip.boundingBox())!;expect(b.x).toBeGreaterThanOrEqual(0);expect(b.x+b.width).toBeLessThanOrEqual(375);expect(b.y+b.height).toBeLessThanOrEqual(812);
    await tip.screenshot({path:shots("occupied-tip-phone")});
  });
});


for (const theme of ["dark", "light"]) for (const mode of ["План месяца", "План недели"]) test(`own marks block ${mode}; explicit clear is scoped and allows preview in ${theme}`, async ({page}) => {
  await open(page,theme);await page.getByRole("tab",{name:mode,exact:true}).click();await setTables(page,"2");await paint(page,mode === "План недели" ? 2 : 10);await saved(page);
  await expect(page.locator(".template-target")).toContainText("2027");
  await page.evaluate(me=>{const s=JSON.parse(localStorage.getItem("v2-demo-schedule-v1")!);s["2027-01:regular:250"].cells.push([0,0,[me]]);s["2027-01:nitro:100"].cells.push([4,30,[me]]);localStorage.setItem("v2-demo-schedule-v1",JSON.stringify(s));},ME);
  const original=await page.evaluate(()=>localStorage.getItem("v2-demo-schedule-v1"));
  await page.getByRole("button",{name:"Применить план",exact:true}).click();
  const dialog=page.getByRole("dialog",{name:"В расписании уже есть ваши метки",exact:true});
  await expect(dialog).toContainText("ваших слотов — 2");await expect(dialog).toContainText("по всем видам и лимитам");await expect(page.locator(".template-preview-banner")).toHaveCount(0);
  expect(await page.evaluate(()=>localStorage.getItem("v2-demo-schedule-v1"))).toBe(original);
  await dialog.getByRole("button",{name:"Назад к плану",exact:true}).click();expect(await page.evaluate(()=>localStorage.getItem("v2-demo-schedule-v1"))).toBe(original);
  await page.getByRole("button",{name:"Применить план",exact:true}).click();
  if(mode === "План месяца") await dialog.screenshot({path:shots(`own-marks-${theme}`)});
  await dialog.getByRole("button",{name:"Убрать свои метки",exact:true}).click();await expect(dialog).toHaveCount(0);
  await expect(page.locator(".template-notice")).toContainText("Убрано ваших слотов: 2");
  const after=await page.evaluate(()=>JSON.parse(localStorage.getItem("v2-demo-schedule-v1")!));
  expect(after["2027-01:regular:250"].cells).toHaveLength(0);expect(after["2027-01:nitro:100"].cells).toHaveLength(0);
  expect(after["2027-01:nitro:50"].cells).toEqual(JSON.parse(original!)["2027-01:nitro:50"].cells);
  expect(after["2026-12:nitro:50"]).toEqual(JSON.parse(original!)["2026-12:nitro:50"]);
  await page.getByRole("button",{name:"Применить план",exact:true}).click();await expect(page.locator(".template-preview-banner")).toBeVisible();
  await expect(page.getByRole("group",{name:"Легенда",exact:true})).toBeVisible();await expect(page.getByRole("group",{name:"Итог заполнения",exact:true})).toBeVisible();
});

test("clear refuses a changed own-row snapshot and requires a reviewed retry",async({page})=>{
  await open(page);await paint(page);await saved(page);
  await page.evaluate(me=>{const s=JSON.parse(localStorage.getItem("v2-demo-schedule-v1")!);s["2027-01:nitro:100"].cells.push([0,0,[me]]);localStorage.setItem("v2-demo-schedule-v1",JSON.stringify(s));},ME);
  await page.getByRole("button",{name:"Применить план",exact:true}).click();
  await page.evaluate(me=>{const s=JSON.parse(localStorage.getItem("v2-demo-schedule-v1")!);s["2027-01:regular:250"].cells.push([1,4,[me]]);localStorage.setItem("v2-demo-schedule-v1",JSON.stringify(s));},ME);
  const before=await page.evaluate(()=>localStorage.getItem("v2-demo-schedule-v1"));
  const dialog=page.getByRole("dialog",{name:"В расписании уже есть ваши метки",exact:true});await dialog.getByRole("button",{name:"Убрать свои метки",exact:true}).click();
  await expect(dialog.getByRole("alert")).toContainText("Ничего не удалено");await expect(dialog).toContainText("ваших слотов — 2");expect(await page.evaluate(()=>localStorage.getItem("v2-demo-schedule-v1"))).toBe(before);
  await dialog.getByRole("button",{name:"Убрать свои метки",exact:true}).click();await expect(dialog).toHaveCount(0);
});

test("a manual own mark after preview cancels the entire apply across pairs",async({page})=>{
  await open(page);await paint(page);await saved(page);await page.getByRole("button",{name:"Применить план",exact:true}).click();
  await page.evaluate(me=>{const s=JSON.parse(localStorage.getItem("v2-demo-schedule-v1")!);s["2027-01:regular:250"].cells.push([30,47,[me]]);localStorage.setItem("v2-demo-schedule-v1",JSON.stringify(s));},ME);
  const before=await page.evaluate(()=>localStorage.getItem("v2-demo-schedule-v1"));await page.getByRole("button",{name:"Применить",exact:true}).click();await page.getByRole("button",{name:"Согласен, записать",exact:true}).click();
  await expect(page.getByRole("dialog",{name:"В расписании уже есть ваши метки",exact:true})).toContainText("ваших слотов — 1");expect(await page.evaluate(()=>localStorage.getItem("v2-demo-schedule-v1"))).toBe(before);
});

test("month rollover cancels an old preview; a reopened plan targets the new next month",async({page})=>{
  await open(page);await paint(page);await saved(page);await page.getByRole("button",{name:"Применить план",exact:true}).click();
  const before=await page.evaluate(()=>localStorage.getItem("v2-demo-schedule-v1"));
  await page.clock.setFixedTime(new Date("2026-12-31T23:00:00Z"));await page.getByRole("button",{name:"Применить",exact:true}).click();await page.getByRole("button",{name:"Согласен, записать",exact:true}).click();
  await expect(page.locator(".template-error")).toContainText("только к ближайшему следующему месяцу");expect(await page.evaluate(()=>localStorage.getItem("v2-demo-schedule-v1"))).toBe(before);
  await page.locator(".calendar-workspace").getByRole("button",{name:"close",exact:true}).click();await page.getByTitle("Мой календарь").click();await page.getByRole("tab",{name:"План месяца",exact:true}).click();
  await expect(page.locator(".template-target")).toContainText("Февраль 2027");
});

test("reopening an unresolved clear explains recovery and prevents a new action",async({page})=>{
  await open(page);await page.locator(".calendar-workspace").getByRole("button",{name:"close",exact:true}).click();
  await page.evaluate(()=>sessionStorage.setItem("redparty.template.clear.pending.v1",JSON.stringify({owner:"RP-415",state:{month:"2027-01",count:2,token:"server-own-row-token"},operationId:"8ad8acc3-dff9-4b7a-a075-50b3b62a1629"})));
  await page.getByTitle("Мой календарь").click();
  const dialog=page.getByRole("dialog",{name:"В расписании уже есть ваши метки",exact:true});
  await expect(dialog.getByRole("alert")).toContainText("Результат удаления пока неизвестен");
  await expect(dialog.getByRole("button",{name:"Проверить удаление",exact:true})).toBeEnabled();
  await expect(dialog.getByRole("button",{name:"Назад к плану",exact:true})).toBeDisabled();
  await expect(page.getByRole("tab",{name:"Факт",exact:true})).toBeDisabled();
  await page.setViewportSize({width:375,height:812});const box=(await dialog.boundingBox())!;expect(box.x).toBeGreaterThanOrEqual(0);expect(box.x+box.width).toBeLessThanOrEqual(375);expect(box.y+box.height).toBeLessThanOrEqual(812);
  await dialog.screenshot({path:shots("pending-clear-phone")});
});


for (const theme of ["dark", "light"]) test(`final consent shows exact totals, cancels safely and applies without edit mode in ${theme}`, async ({page}) => {
  await open(page, theme);
  const edit=page.getByTitle("Редактирование",{exact:true});
  if(await edit.getAttribute("aria-pressed")==="true") await edit.click();
  await expect(edit).toHaveAttribute("aria-pressed","false");
  await setTables(page,"2");await paint(page);await saved(page);
  await page.getByRole("group",{name:"Метка для рисования",exact:true}).getByRole("button",{name:"N100",exact:true}).click();
  await paint(page,11,20,22);await saved(page);
  await page.getByRole("button",{name:"Применить план",exact:true}).click();
  const before=await page.evaluate(()=>localStorage.getItem("v2-demo-schedule-v1"));
  await page.getByRole("button",{name:"Применить",exact:true}).click();
  const dialog=page.getByRole("dialog",{name:"Подтвердите запись плана",exact:true});
  await expect(dialog).toContainText("Январь 2027");
  await expect(dialog.locator("tbody tr")).toHaveText(["N5031,5","N10021"]);
  await expect(dialog.locator("tfoot")).toHaveText("Всего52,5");
  expect(await page.evaluate(()=>localStorage.getItem("v2-demo-schedule-v1"))).toBe(before);
  await dialog.screenshot({path:shots(`confirm-${theme}`)});
  await dialog.getByRole("button",{name:"Отмена",exact:true}).click();await expect(dialog).toHaveCount(0);
  expect(await page.evaluate(()=>localStorage.getItem("v2-demo-schedule-v1"))).toBe(before);
  await page.getByRole("button",{name:"Применить",exact:true}).click();await page.keyboard.press("Escape");await expect(dialog).toHaveCount(0);
  await page.getByRole("button",{name:"Применить",exact:true}).click();
  await page.setViewportSize({width:375,height:812});await dialog.screenshot({path:shots(`confirm-phone-${theme}`)});
  await page.evaluate(()=>{const original=Storage.prototype.setItem;let writes=0;Object.defineProperty(window,"planWrites",{get:()=>writes});Storage.prototype.setItem=function(key,value){if(key==="v2-demo-schedule-v1")writes++;return original.call(this,key,value);};});
  await dialog.getByRole("button",{name:"Согласен, записать",exact:true}).evaluate(el=>{(el as HTMLButtonElement).click();(el as HTMLButtonElement).click();});
  await expect(page.locator(".template-notice")).toContainText("Добавлено 5 слотов");
  expect(await page.evaluate(()=>Reflect.get(window,"planWrites"))).toBe(1);
  await page.setViewportSize({width:1280,height:720});
  await expect(edit).toHaveAttribute("aria-pressed","false");
});

test("schedule change while final consent is open cancels every addition",async({page})=>{
 await open(page);await paint(page);await saved(page);await page.getByRole("button",{name:"Применить план",exact:true}).click();
 await page.getByRole("button",{name:"Применить",exact:true}).click();
 const before=await page.evaluate(other=>{const store=JSON.parse(localStorage.getItem("v2-demo-schedule-v1")!);store["2027-01:nitro:50"].cells.push([9,23,[other]]);const raw=JSON.stringify(store);localStorage.setItem("v2-demo-schedule-v1",raw);return raw;},MARKS[1]);
 await page.getByRole("button",{name:"Согласен, записать",exact:true}).click();await expect(page.locator(".template-error")).toContainText("Ничего не записано");
 expect(await page.evaluate(()=>localStorage.getItem("v2-demo-schedule-v1"))).toBe(before);
});


for (const theme of ["dark", "light"]) test(`bulk plan write shows compact progress and prevents duplicate actions in ${theme}`, async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1000 });
  await open(page, theme); await paint(page); await saved(page);
  await page.getByRole("button", { name: "Применить план", exact: true }).click();
  await page.getByRole("button", { name: "Применить", exact: true }).click();
  const hold = () => page.evaluate(() => new Promise<void>(acquired => {
    void navigator.locks.request("redparty-demo-schedule", async () => {
      await new Promise<void>(release => {
        (window as unknown as { releasePlanTest: () => void }).releasePlanTest = release;
        acquired();
      });
    });
  }));
  const release = () => page.evaluate(() => (window as unknown as { releasePlanTest: () => void }).releasePlanTest());
  await hold();
  await page.getByRole("button", { name: "Согласен, записать", exact: true }).click();
  const progress = page.locator(".template-write-progress");
  await expect(progress).toContainText("Записываем смены в расписание…");
  await expect(progress).toContainText("до минуты");
  await expect(progress).toHaveAttribute("role", "status");
  await expect(page.getByRole("tab", { name: "План недели", exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Назад к плану", exact: true })).toBeDisabled();
  await page.locator(".calendar-workspace").screenshot({path:shots(`write-progress-${theme}`)});
  await page.setViewportSize({ width: 375, height: 812 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(page.locator(".template-write-spinner")).toHaveCSS("animation-name", "none");
  expect((await progress.boundingBox())!.width).toBeLessThanOrEqual(375);
  await page.locator(".calendar-workspace").screenshot({path:shots(`write-progress-${theme}-phone`)});
  await release();
  await expect(progress).toHaveCount(0);
  await expect(page.locator(".template-notice")).toHaveText("Добавлено 3 слотов · 1.5 ч.");
  await page.setViewportSize({ width: 1280, height: 1000 });
  await page.getByRole("tab", { name: "План месяца", exact: true }).click();
  await page.getByRole("button", { name: "Применить план", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "В расписании уже есть ваши метки", exact: true });
  await expect(dialog).toBeVisible();
  await hold();
  await dialog.getByRole("button", { name: "Убрать свои метки", exact: true }).click();
  await expect(dialog.locator(".template-write-progress")).toContainText("Удаляем ваши метки…");
  for (const button of await dialog.getByRole("button").all()) await expect(button).toBeDisabled();
  await page.keyboard.press("Escape"); await expect(dialog).toBeVisible();
  await dialog.screenshot({path:shots(`clear-progress-${theme}`)});
  await release();
  await expect(dialog).toHaveCount(0);
  await expect(progress).toHaveCount(0);
  const store = await page.evaluate(() => JSON.parse(localStorage.getItem("v2-demo-schedule-v1")!));
  expect(store["2027-01:nitro:50"].cells).toEqual([[9, 21, [MARKS[0]]]]);
});
