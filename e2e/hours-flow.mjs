// Service hours walkthrough in demo mode: a coordinator totals hours and prints a summary to sign; a student sees and prints their own.
// Run: node e2e/hours-flow.mjs [baseUrl]   (set CHROMIUM_PATH to use a specific Chromium; SHOTS=dir to save screenshots)
import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";
const { chromium } = createRequire(import.meta.url)("playwright");

const base = process.argv[2] ?? "http://localhost:4173/";
const shots = process.env.SHOTS;
const errors = [];
const b = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const ctx = await b.newContext({ viewport: { width: 1100, height: 900 } });
const p = await ctx.newPage();
p.on("pageerror", (e) => errors.push(e.message));
p.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
const ok = (cond, msg) => { if (!cond) throw new Error("FAILED: " + msg); console.log("✓", msg); };
const shot = async (name, full = true) => { if (shots) await p.screenshot({ path: `${shots}/${name}.png`, fullPage: full }); };
const signIn = async (email, slug) => {
  await p.goto(base + (slug ? `#/c/${slug}` : "")); await p.reload();
  await p.fill("#signin-email", email); await p.click("button[type=submit]");
  await p.waitForSelector("main.content h1");
};
const signOut = async () => { await p.locator("button[aria-label='Sign out']:visible").first().click(); await p.waitForSelector("#signin-email"); };
const printed = async (fn) => { await p.emulateMedia({ media: "print" }); try { return await fn(); } finally { await p.emulateMedia({ media: "screen" }); } };
const download = async (click) => {
  const [d] = await Promise.all([p.waitForEvent("download"), click()]);
  return { name: d.suggestedFilename(), body: await readFile(await d.path()) };
};

await p.goto(base); await p.evaluate(() => localStorage.clear());

// 1. Coordinator opens Service hours
await signIn("coordinator@example.org");
await p.click("a.navitem:has-text('Service hours')");
await p.waitForSelector("h1:has-text('Service hours')");
await p.click("button:has-text('All time')");
const eli = "tr:has-text('Eli Student')";
await p.waitForSelector(eli);
ok((await p.textContent(`${eli} td.hrs >> nth=1`)).trim() === "5.5", "Eli's hours add up: 3 from the cleanup's time + 2.5 set on the pantry");
ok((await p.textContent(`${eli} td.hrs >> nth=0`)).trim() === "3", "Eli attended 3 events");
ok((await p.textContent("tr:has-text('Ann Example') td.hrs >> nth=1")).trim() === "3", "Ann's hours count only events she attended");
ok(!(await p.isVisible("tr:has-text('Dan Placeholder')")), "someone marked Missed has no hours");
ok(await p.isVisible(".notice:has-text('no service hours yet') >> text=Pancake breakfast"), "an attended event with no hours is pointed out");
await shot("h1-hours");

// 2. Details and the printed summary
await p.click(`${eli} >> text=Details & print`);
await p.waitForSelector(".hourlines");
ok(await p.isVisible(".hourlines >> text=from the time"), "hours worked out from the time are marked");
const sheet = await printed(async () => ({
  title: await p.textContent(".printsheet h1"), rows: await p.locator(".printsheet tbody tr").count(),
  total: await p.textContent(".printsheet .totalrow"), sign: await p.textContent(".printsheet .signoff"), app: await p.isVisible("main.content"),
}));
ok(sheet.title === "Service hours" && sheet.rows === 3 && !sheet.app, `printing shows only the summary, with one row per event (${sheet.rows})`);
ok(sheet.total.includes("5.5") && sheet.total.includes("3 events"), `summary has the total (${sheet.total})`);
ok(sheet.sign.includes("Eli Student completed 5.5 hours") && sheet.sign.includes("Coordinator signature"), "summary has a sentence and lines for a coordinator to sign");
await shot("h2-detail");

// 3. Setting hours on the breakfast counts for everyone who attended
await p.click(".notice >> text=Pancake breakfast");
await p.waitForSelector("h2.title:has-text('Pancake breakfast')");
await p.click("text=Edit details");
ok((await p.getAttribute("#ev-hours", "placeholder")).includes("Optional"), "a time that isn't a range suggests no hours");
await p.fill("#ev-hours", "abc"); await p.click("dialog button:has-text('Save')");
ok(await p.isVisible("dialog .warn:has-text('Service hours should be a number')"), "hours that aren't a number are refused");
await p.fill("#ev-hours", "2"); await p.click("dialog button:has-text('Save')");
await p.waitForSelector(".meta >> text=2 hours of service");
ok(true, "event page shows its service hours");
await p.click("a.navitem:has-text('Service hours')");
await p.click("button:has-text('All time')");
await p.waitForSelector(eli);
ok((await p.textContent(`${eli} td.hrs >> nth=1`)).trim() === "7.5", "the new hours are added to Eli's total");
ok((await p.textContent("tr:has-text('Ann Example') td.hrs >> nth=1")).trim() === "5", "and to Ann's");
ok(!(await p.isVisible(".notice:has-text('no service hours yet')")), "no more warning once every event has hours");

// 4. Dates and search
await p.fill("#hr-q", "eli");
ok(await p.locator("tbody tr").count() === 1, "search finds one volunteer");
await p.fill("#hr-q", "");
const ymd = (d) => new Date(Date.now() + d * 86400000 - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
await p.fill("#hr-from", ymd(-25)); await p.fill("#hr-to", ymd(0));
await p.waitForTimeout(200);
ok((await p.textContent(`${eli} td.hrs >> nth=1`)).trim() === "4.5", "dates narrow the hours to the events in them (pantry + breakfast)");
ok((await p.textContent("tr:has-text('Ann Example') td.hrs >> nth=1")).trim() === "2", "Ann's cleanup, before these dates, isn't counted");
await p.fill("#hr-from", ymd(-11));
await p.waitForTimeout(200);
ok(!(await p.isVisible(eli)) && (await p.isVisible(".empty:has-text('No hours in these dates')")), "volunteers with no hours in the dates are left out");
await p.fill("#hr-from", ymd(-25));
await p.waitForTimeout(200);
{
  const { name, body } = await download(() => p.click("button:has-text('Download spreadsheet')"));
  const lines = body.toString("utf8").replace(/^﻿/, "").trim().split("\r\n");
  ok(/^service-hours-.*\.csv$/.test(name) && lines[0] === "Name,Email,Phone,From,To,Events attended,Hours", `spreadsheet has a header (${name})`);
  ok(lines.some((l) => l.startsWith("Example: Eli Student,eli@example.org") && l.endsWith(",2,4.5")), "spreadsheet has Eli's events and hours");
}

// 4b. A shift of a big event counts its own hours (BBQ booth 12:00 – 4:00 pm = 4), not the whole picnic's
await p.click("a.navitem:has-text('Events')");
await p.click(".ev:has-text('Church picnic')");
await p.click(".shiftline:has-text('12:00 – 4:00 pm')");
await p.waitForSelector("h2.title:has-text('BBQ booth')");
ok(await p.isVisible(".meta >> text=4 hours of service (from the time)"), "a shift's page shows its own hours");
await p.fill("#pick-q", "Eli");
await p.click(".plist label:has-text('Eli Student') input");
await p.click("button:has-text('Add 1 to roster')");
await p.click(".rrow:has-text('Eli Student') button.s-attended");
await p.waitForSelector(".rrow:has-text('Eli Student') button.s-attended[aria-pressed=true]");
await p.click("a.navitem:has-text('Service hours')");
await p.click("button:has-text('All time')");
await p.waitForSelector(eli);
ok((await p.textContent(`${eli} td.hrs >> nth=1`)).trim() === "11.5", "the shift adds its 4 hours to Eli's total");
await p.click(`${eli} >> text=Details & print`);
ok(await p.isVisible(".hourlines >> text=Example: Church picnic: BBQ booth, 12:00 – 4:00 pm"), "a shift is listed with its event, job and time");

// 5. New events: hours come from the time
await p.click("a.navitem:has-text('Events')");
await p.click("text=+ New event or project");
await p.fill("#ev-name", "Shift test"); await p.fill("#ev-time", "12–3");
ok((await p.getAttribute("#ev-hours", "placeholder")).startsWith("3 "), "the form suggests hours from the time (12–3 is 3)");
await p.fill("#ev-time", "11–1 am");
ok((await p.getAttribute("#ev-hours", "placeholder")).startsWith("2 "), "a late-night time without am/pm on the start counts 2, not 14 (11–1 am)");
await p.fill("#ev-hours", "1.1"); await p.fill("#ev-time", "");

await p.click("dialog button:has-text('Cancel')");
await signOut();

// 6. The student sees and prints their own hours
await signIn("eli@example.org", "st-example");
await p.waitForSelector("#hours-title");
await p.selectOption("select[aria-label='Which hours']", "all");
ok((await p.textContent(".hourstotal b")).trim() === "11.5", "a volunteer sees their own hours total, shift included");
ok(await p.isVisible(".hourlines >> text=Example: Church picnic: BBQ booth"), "their shift is named with its event and job");
const mine = await printed(async () => ({ rows: await p.locator(".printsheet tbody tr").count(), sign: await p.textContent(".printsheet .signoff") }));
ok(mine.rows === 4 && mine.sign.includes("Coordinator signature"), "a volunteer can print their hours for a coordinator to sign");
await shot("h3-mypage");
await signOut();

// 7. Volunteers can't open the coordinator page; phone width
await signIn("newbie@example.org", "st-example");
ok(!(await p.isVisible("a.navitem:has-text('Service hours')")), "volunteers have no Service hours page in the menu");
await signOut();
await signIn("coordinator@example.org");
await p.setViewportSize({ width: 390, height: 800 });
await p.goto(base + "#/hours"); await p.waitForTimeout(300);
const w = await p.evaluate(() => document.documentElement.scrollWidth);
ok(w <= 390, `no sideways scroll on #/hours at phone width (${w})`);

ok(errors.length === 0, `no console errors ${JSON.stringify(errors)}`);
console.log("ALL HOURS CHECKS PASSED");
await b.close();
