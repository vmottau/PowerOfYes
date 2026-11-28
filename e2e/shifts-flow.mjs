// End-to-end check of jobs and shifts in demo mode: a coordinator sets up a picnic with jobs and time shifts,
// volunteers pick shifts (one fills up and gets a waitlist), and the coordinator copies the picnic to next year.
// Run: node e2e/shifts-flow.mjs [baseUrl]   (set CHROMIUM_PATH to use a specific Chromium; SHOTS=dir to save screenshots)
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
const go = async (label) => { await p.click(`a.navitem:has-text('${label}')`); };
const download = async (click) => {
  const [d] = await Promise.all([p.waitForEvent("download"), click()]);
  return { name: d.suggestedFilename(), body: await readFile(await d.path(), "utf8") };
};
const inDays = (n) => { const d = new Date(Date.now() + n * 86400000); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
const noSideScroll = async (what) => {
  await p.setViewportSize({ width: 390, height: 800 });
  ok(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), `no sideways scroll on ${what} at phone width`);
  await p.setViewportSize({ width: 1100, height: 900 });
};

await p.goto(base); await p.evaluate(() => localStorage.clear());

// 1. The coordinator makes a big event with jobs and shifts
await signIn("coordinator@example.org");
await go("Events");
await p.click("button:has-text('+ New event or project')");
ok(await p.isChecked("#ev-kind-simple"), "a new event starts as one list of volunteers");
await p.check("#ev-kind-jobs");
ok(!(await p.isVisible("#ev-needed")), "an event with jobs has no single 'Volunteers needed' number");
await p.fill("#ev-name", "Spring picnic 2027");
await p.fill("#ev-date", inDays(40));
await p.fill("#ev-place", "Parish grounds");
await p.fill("#ev-notes", "Check in at the welcome tent.");
await shot("s1-new-event-kind", false);
await p.click("dialog button:has-text('Save')");
await p.waitForSelector("#job-name");
ok(true, "after saving, the coordinator goes straight to adding the first job");
await p.fill("#job-name", "Raffle tickets");
await p.fill("#shift-time-0", "12:00 – 3:00 pm"); await p.fill("#shift-needed-0", "1");
await p.click("button:has-text('+ Add another shift')");
await p.fill("#shift-time-1", "3:00 – 6:00 pm");
ok(await p.inputValue("#shift-needed-1") === "1", "a new shift row starts with the last shift's number of spots");
await p.click("button:has-text('+ Add another shift')");
await p.fill("#shift-time-2", "6:00 – 9:00 pm");
await p.fill("#job-notes", "Cash box is in the parish office.");
await shot("s2-add-job", false);
await p.click("dialog button:has-text('Save')");
await p.waitForSelector(".job:has-text('Raffle tickets') .shiftline >> nth=2");
ok(await p.locator(".job:has-text('Raffle tickets') .shiftline").count() === 3, "the job shows its three shifts");
await p.click("button:has-text('+ Add a job')");
await p.fill("#job-name", "Cleanup");
await p.fill("#shift-time-0", "9:00 – 10:30 pm"); await p.fill("#shift-needed-0", "4");
await p.click("dialog button:has-text('Save')");
await p.waitForSelector(".job:has-text('Cleanup')");
ok(await p.isVisible(".tally:has-text('Jobs') b:text-is('2')") && await p.isVisible(".tally:has-text('Shifts') b:text-is('4')"), "the event counts its jobs and shifts");
// open it for sign-up: every shift opens with it
await p.click("button:has-text('Edit details')");
ok(!(await p.isVisible("#ev-kind-jobs")) && !(await p.isVisible("#ev-needed")), "editing a big event doesn't ask for one 'Volunteers needed' number");
await p.check("#ev-open");
await p.click("dialog button:has-text('Save')");
await p.waitForSelector(".meta .pill.opensu");
const picnicUrl = p.url();
await shot("s3-big-event");

// a simple event still works the old way
await go("Events");
await p.waitForSelector(".ev:has-text('Spring picnic 2027')");
ok(await p.isVisible(".ev:has-text('Spring picnic 2027') .pill.jobs:has-text('2 jobs · 4 shifts')"), "the events list shows a big event's jobs and shifts");
ok(await p.isVisible(".ev:has-text('Spring picnic 2027') .counts:has-text('0/7')"), "the events list adds up the spots on every shift");
ok(!(await p.isVisible(".ev h3:text-is('Raffle tickets')")), "shifts aren't listed as separate events");
await p.click(".ev:has-text('Fall pierogi batch')");
await p.waitForSelector("h2:has-text('Roster')");
ok(await p.isVisible("text=Add volunteers"), "an ordinary event still has one list of volunteers");
await signOut();

// 2. Volunteers pick shifts
await signIn("pat@example.org", "st-example");
await p.fill("#me-name", "Pat Picnic"); await p.click("text=Save my card");
await p.waitForSelector(".bigopen:has-text('Spring picnic 2027')");
const big = ".bigopen:has-text('Spring picnic 2027')";
ok(await p.isVisible(`${big} .openjob:has-text('Raffle tickets') .shiftopt >> nth=2`), "a volunteer sees the picnic with each job and its shifts");
ok(await p.isVisible(`${big} >> text=Cash box is in the parish office.`), "and the job's notes");
await shot("s4-volunteer-shifts");
await p.click(`button[aria-label='Sign me up for Spring picnic 2027: Raffle tickets, 12:00 – 3:00 pm']`);
await p.waitForSelector(".myev:not(.openev):has-text('Spring picnic 2027: Raffle tickets')");
await p.click(`button[aria-label='Sign me up for Spring picnic 2027: Cleanup, 9:00 – 10:30 pm']`);
await p.waitForSelector(".myev:not(.openev):has-text('Spring picnic 2027: Cleanup')");
ok(await p.locator(".myev:not(.openev):has-text('Spring picnic 2027')").count() === 2, "a volunteer can take more than one shift of the same event");
ok(await p.isVisible(".myev:not(.openev):has-text('Spring picnic 2027: Raffle tickets') >> text=Check in at the welcome tent."), "their schedule shows the event's notes with the shift");
ok(!(await p.isVisible(`button[aria-label='Sign me up for Spring picnic 2027: Raffle tickets, 12:00 – 3:00 pm']`)), "a shift they're on isn't offered again");
await shot("s5-volunteer-scheduled");
await noSideScroll("the volunteer's page with shifts");
await signOut();

await signIn("sam@example.org", "st-example");
await p.fill("#me-name", "Sam Second"); await p.click("text=Save my card");
await p.waitForSelector(big);
const fullShift = `${big} .shiftopt:has-text('12:00 – 3:00 pm')`;
ok(await p.isVisible(`${fullShift} >> text=All spots are taken`), "a full shift says so, while the other shifts are open");
ok(await p.isVisible(`${big} .shiftopt:has-text('3:00 – 6:00 pm') >> text=1 of 1 spot left`), "another shift of the same job still has room");
await p.click(`${fullShift} >> text=Join the waitlist`);
await p.waitForSelector(`${fullShift} .pill.waitlist`);
ok(true, "a full shift has its own waitlist");
await signOut();

// 3. The coordinator sees who's on each shift
await signIn("coordinator@example.org");
await p.goto(picnicUrl);
await p.waitForSelector(".job:has-text('Raffle tickets')");
const raffle12 = ".shiftline:has-text('12:00 – 3:00 pm')";
ok(await p.isVisible(`${raffle12}:has-text('Pat Picnic')`) && await p.isVisible(`${raffle12} .pill.waitlist:has-text('1 waiting')`), "each shift shows its people and waitlist");
ok(await p.isVisible(".tally:has-text('On shifts') b:text-is('2/7')"), "the event adds up everyone on its shifts");
const csv = await download(() => p.click("button:has-text('Download roster')"));
ok(csv.name.startsWith("spring-picnic-2027") && csv.body.includes("Job,Shift") && csv.body.includes("Raffle tickets,12:00 – 3:00 pm,Pat Picnic"), "the roster download has the job and shift for each person");
await p.emulateMedia({ media: "print" });
ok(await p.isVisible(".printsheet td:text-is('Cleanup')") && await p.locator(".printsheet tbody tr").count() === 7, "the printed sheet lists every shift, with a blank line for each open spot");
await p.emulateMedia({ media: "screen" });
// a shift's own page: roster, attendance, waitlist
await p.click(raffle12);
await p.waitForSelector(".roster .rrow:has-text('Pat Picnic')");
ok(await p.isVisible(".eyebrow:has-text('Spring picnic 2027')") && await p.isVisible("h2.title:has-text('Raffle tickets')"), "a shift's page names its event and job");
ok(await p.isVisible(".waitlist-list .rrow:has-text('Sam Second')"), "and has its own waitlist");
await shot("s6-shift-page");
await p.click(".roster .rrow:has-text('Pat Picnic') button.x");
await p.waitForSelector(".roster .rrow:has-text('Sam Second')");
ok(true, "a spot freed on a shift goes to the next person on that shift's waitlist");
// rename a job: every shift follows
await p.click("button:has-text(\"Edit this job's shifts\")");
await p.fill("#job-name", "Raffle table");
await p.click("dialog button:has-text('Save')");
await p.waitForSelector("h2.title:has-text('Raffle table')");
ok(true, "renaming a job renames its shifts");
await p.click("a.back");
await p.waitForSelector(".job:has-text('Raffle table') .shiftline >> nth=2");
ok(!(await p.isVisible(".job h3:text-is('Raffle tickets')")), "the event page shows the job's new name");
await noSideScroll("the big event's page");

// 4. Copy the picnic to next year
await p.click("button:has-text('Copy to a new date')");
ok(await p.inputValue("#copy-name") === "Spring picnic 2028", "the copy's name moves the year along");
ok(await p.inputValue("#copy-date") === `${Number(inDays(40).slice(0, 4)) + 1}${inDays(40).slice(4)}`, "the copy's date starts a year later");
await shot("s7-copy", false);
await p.click("dialog button:has-text('Make the copy')");
await p.waitForSelector("h2.title:has-text('Spring picnic 2028')");
ok(await p.locator(".shiftline").count() === 4, "the copy has every job and shift");
ok(await p.isVisible(".tally:has-text('On shifts') b:text-is('0/7')"), "nobody is on the copy's shifts");
ok(!(await p.isVisible(".meta .pill.opensu")), "the copy starts closed for sign-up");
// a big event can repeat every week: each week gets the same jobs and shifts
await p.click(".series.quiet button:has-text('Repeat every')");
{
  const first = await p.getAttribute("#ev-more", "min"); // the week after
  await p.fill("#ev-more", first);
}
await p.click("form.addweeks button[type=submit]");
await p.waitForSelector(".series:has-text('week 1 of 2')");
await p.click(".series a:has-text('›')");
await p.waitForSelector(".series:has-text('week 2 of 2')");
ok(await p.locator(".shiftline").count() === 4 && await p.isVisible(".tally:has-text('On shifts') b:text-is('0/7')"),
  "a weekly big event's next week has every job and shift, with nobody on them");
// an ordinary event can be copied too, and split into jobs later
await go("Events");
await p.click(".ev:has-text('Fall pierogi batch')");
await p.click("button:has-text('Copy to a new date')");
await p.fill("#copy-date", inDays(70));
await p.click("dialog button:has-text('Make the copy')");
await p.waitForSelector("text=No one is assigned yet");
ok(await p.isVisible("h2:has-text('Roster')"), "an ordinary event copies without its roster");
await p.click("button:has-text('Split into jobs and shifts')");
await p.waitForSelector("#job-name");
await p.click("dialog button:has-text('Cancel')");
ok(await p.isVisible("text=No jobs yet"), "an ordinary event can be split into jobs and shifts");

// 5. Delete the big event: its shifts go with it
await p.goto(picnicUrl);
await p.click("button:has-text('Edit details')");
await p.click("dialog button:has-text('Delete')");
ok(await p.isVisible("text=Delete this event, all its shifts and their rosters?"), "deleting warns that the shifts go too");
await p.click("dialog button:has-text('Yes, delete')");
await p.waitForSelector("text=Events & projects");
await signOut();
await signIn("pat@example.org", "st-example");
ok(!(await p.isVisible(".myev:has-text('Spring picnic 2027')")), "a deleted event's shifts leave the volunteer's schedule");

ok(errors.length === 0, `no console errors ${JSON.stringify(errors)}`);
await b.close();
console.log("ALL SHIFT CHECKS PASSED");
