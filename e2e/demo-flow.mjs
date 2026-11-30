// End-to-end walkthrough in demo mode, across two churches and every role.
// Run: node e2e/demo-flow.mjs [baseUrl]   (set CHROMIUM_PATH to use a specific Chromium; SHOTS=dir to save screenshots)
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
const download = async (click) => {
  const [d] = await Promise.all([p.waitForEvent("download"), click()]);
  return { name: d.suggestedFilename(), body: await readFile(await d.path()) };
};
const printed = async (fn) => { await p.emulateMedia({ media: "print" }); try { return await fn(); } finally { await p.emulateMedia({ media: "screen" }); } };
const go = async (label) => { await p.click(`a.navitem:has-text('${label}')`); };

await p.goto(base); await p.evaluate(() => localStorage.clear());

// 1. A church link shows that church's look before sign-in
await p.goto(base + "#/c/grace"); await p.reload();
await p.waitForSelector("text=Volunteer at Grace Community Church");
ok(await p.isVisible("h1:has-text('Serve at Grace')"), "church link shows that church's name and title on sign-in");
await shot("0-signin-grace", false);

// 2. A new volunteer signs up through St. Example's link
await signIn("newbie@example.org", "st-example");
await p.waitForSelector("text=Fill in your volunteer card");
ok(true, "volunteer joined St. Example through its link");
ok(!(await p.isVisible("a.navitem:has-text('Events')")), "volunteer has no coordinator menu");
await p.fill("#me-name", "Newbie Volunteer"); await p.fill("#me-phone", "5550100199");
await p.check("#me-m-pierogies"); await p.check("#me-m-movie-night");
await p.click("text=Save my card");
await p.waitForSelector("text=Edit my card");
ok(await p.isVisible("text=555-010-0199"), "phone was formatted and saved");
await shot("1-volunteer");

// 2b. Open sign-up: the volunteer sees open events in the areas they checked and signs up
const openEv = ".openev:has-text('Movie night setup')";
await p.waitForSelector(openEv);
ok(await p.isVisible(`${openEv} >> text=3 of 3 spots left`), "volunteer sees an open event for an area they checked, with the spots left");
ok(!(await p.isVisible(".openev:has-text('Fall pierogi batch')")) && !(await p.isVisible(".openev:has-text('Harvest potluck')")),
  "events not open for sign-up, or at another church, are not offered");
await shot("1b-open-spots");
await p.click(`${openEv} >> text=Sign me up`);
await p.waitForSelector(".myev:not(.openev):has-text('Movie night setup')");
ok(!(await p.isVisible(openEv)), "after signing up, the event moves to the volunteer's schedule");
await shot("1c-signed-up");
await signOut();

// 3. Coordinator (invited by email) runs St. Example
await signIn("coordinator@example.org");
await p.waitForSelector(".tile:has-text('Follow-ups due')");
ok(true, "invited coordinator lands on St. Example's dashboard");
await shot("2a-dashboard");
await go("Volunteers");
await p.waitForSelector("article.vol:has-text('Newbie Volunteer')");
ok(!(await p.isVisible("text=Grace Volunteer")), "coordinator does not see another church's volunteers");
await p.click("button.chip:has-text('Pierogies')");
const n = await p.locator("article.vol").count();
ok(n === 3, `pierogies filter shows 3 volunteers (got ${n})`);
{
  const { name, body } = await download(() => p.click("button:has-text('Download spreadsheet')"));
  const lines = body.toString("utf8").replace(/^\uFEFF/, "").trim().split("\r\n");
  ok(/^volunteers-pierogies-\d{4}-\d{2}-\d{2}\.csv$/.test(name), `directory spreadsheet is named for the filter (${name})`);
  ok(lines.length === 4 && lines[0].startsWith("Name,Phone,Email,Interests"), `spreadsheet has a header and the 3 filtered volunteers (${lines.length} lines)`);
  ok(lines.some((l) => l.startsWith("Newbie Volunteer,555-010-0199,newbie@example.org,")), "spreadsheet rows hold name, phone and email");
  const sheet = await printed(async () => ({
    title: await p.textContent(".printsheet h1"), rows: await p.locator(".printsheet tbody tr").count(), app: await p.isVisible("main.content"),
  }));
  ok(sheet.title === "Volunteers: Pierogies" && sheet.rows === 3 && !sheet.app, `printing the directory prints only the filtered list (${JSON.stringify(sheet)})`);
  ok(!(await p.isVisible(".printsheet")), "the printed list is hidden on screen");
}
await p.check("input[aria-label='Select Newbie Volunteer']");
const optVal = await p.locator("#assign-target option", { hasText: "Fall pierogi batch" }).getAttribute("value");
await p.selectOption("#assign-target", optVal);
await p.click(".selbar >> text=Assign");
await p.waitForSelector("text=Assigned 1");
await shot("2-directory");
await go("Events");
ok(!(await p.isVisible("text=Harvest potluck")), "coordinator does not see another church's events");
await p.waitForSelector("a.ev:has-text('Movie night setup') .pill.opensu");
ok(!(await p.isVisible("a.ev:has-text('Fall pierogi batch') .pill.opensu")), "events list shows which events are open for sign-up");
await p.click("a.ev:has-text('Movie night setup')");
await p.waitForSelector(".roster .rrow:has-text('Newbie Volunteer') .badge:has-text('Signed up online')");
ok(await p.isVisible(".tally b:has-text('1/3')"), "the volunteer who signed up counts toward the spots needed");
await p.click("text=Edit details");
ok(await p.isChecked("#ev-open"), "the event form shows it's open for sign-up");
await p.fill("#ev-needed", "1");
await p.click("dialog >> text=Save");
await p.waitForSelector(".tally b:has-text('1/1')");
await shot("3a-open-event");
await go("Events");
await p.click("a.ev:has-text('Fall pierogi batch')");
await p.click("text=Edit details");
ok(!(await p.isChecked("#ev-open")), "events start closed for sign-up");
await p.click("dialog >> text=Cancel");
await go("Events");
await p.click("a.ev:has-text('Fall pierogi batch')");
await p.waitForSelector(".rrow:has-text('Newbie Volunteer')");
await p.check(".plist label:has-text('Dan Placeholder') input");
await p.click("text=Add 1 to roster");
await p.waitForSelector(".rrow:has-text('Dan Placeholder')");
await p.click(".rrow:has-text('Dan Placeholder') button.s-attended");
await p.waitForSelector(".rrow:has-text('Dan Placeholder') button.s-attended[aria-pressed=true]");
ok(true, "roster and attendance work");
{
  const { name, body } = await download(() => p.click("button:has-text('Download roster')"));
  const text = body.toString("utf8");
  ok(name.startsWith("example-fall-pierogi-batch") && name.endsWith("-roster.csv"), `event roster downloads as ${name}`);
  ok(/Dan Placeholder,[^\r\n]*,Attended/.test(text) && text.includes("Newbie Volunteer"), "roster spreadsheet lists each person and their attendance");
  const sheet = await printed(async () => ({
    title: await p.textContent(".printsheet h1"), names: await p.locator(".printsheet tbody tr:not(.blankrow)").count(),
    blank: await p.locator(".printsheet tbody tr.blankrow").count(), boxes: await p.locator(".printsheet .tick").count(), app: await p.isVisible("main.content"),
  }));
  ok(sheet.title === "Example: Fall pierogi batch" && sheet.names >= 2 && sheet.blank >= 3 && sheet.boxes === sheet.names + sheet.blank && !sheet.app,
    `printed sign-in sheet has the roster, check-off boxes and walk-in lines (${JSON.stringify(sheet)})`);
  await shot("3b-sign-in-sheet-print");
}
await shot("3-event");
await go("Volunteers");
await p.click("article.vol:has-text('Newbie Volunteer') >> text=Follow up");
await p.fill("#fu-note", "Call about movie night setup");
await p.click("dialog >> text=Save");
await p.waitForSelector("article.vol:has-text('Newbie Volunteer') .fu-flag");
await go("Follow-ups");
await p.click(".fu:has-text('Call about movie night setup') input.pick");
await p.waitForSelector(".fu:has-text('Call about movie night setup')", { state: "detached" });
ok(true, "follow-up can be added and completed");
await go("Manage");
await p.fill("#new-area-event", "Fish Fry"); await p.click("form.newarea:has(#new-area-event) button");
await p.waitForSelector(".arearow:has-text('Fish Fry')");
ok(true, "coordinator can add an area of interest");
ok(!(await p.isVisible("button[role=tab]:has-text('Appearance')")), "coordinator cannot change appearance");
await p.click("button[role=tab]:has-text('Emails')");
await p.waitForSelector("#em-days:has-text('2 days before')");
ok(await p.isVisible("text=a church admin can change this"), "coordinator sees when reminder emails go out, but can't change it");
await p.click("button[role=tab]:has-text('Backup')");
{
  const { name, body } = await download(() => p.click("#backup-dl"));
  const s = body.toString("latin1");
  ok(/^st-example-volunteers-backup-\d{4}-\d{2}-\d{2}\.zip$/.test(name) && s.startsWith("PK\x03\x04"), `backup downloads as a zip (${name})`);
  ok(["volunteers.csv", "events.csv", "rosters.csv", "follow-ups.csv", "ministries.csv"].every((f) => s.includes(f)), "backup holds volunteers, events, rosters, follow-ups and ministries");
  ok(s.includes("Newbie Volunteer") && !s.includes("Grace Volunteer"), "backup holds only this church's people");
}
await signOut();

// 3b. Another volunteer finds the open event full
await signIn("late@example.org", "st-example");
await p.waitForSelector("text=Fill in your volunteer card");
await p.fill("#me-name", "Late Volunteer"); await p.check("#me-m-movie-night");
await p.click("text=Save my card");
await p.waitForSelector(".openev:has-text('Movie night setup')");
ok(await p.isVisible(".openev:has-text('Movie night setup') >> text=All spots are taken") && !(await p.isVisible(".openev:has-text('Movie night setup') >> text=Sign me up")),
  "a full event shows as full, with no sign-up button");

// 3c. Waitlist: the late volunteer joins it, and moves up when a spot opens
await p.click(".openev:has-text('Movie night setup') >> text=Join the waitlist");
await p.waitForSelector(".openev:has-text('Movie night setup') .pill.waitlist");
ok(await p.isVisible(".openev:has-text('Movie night setup') >> text=next in line"), "a volunteer can join a full event's waitlist and sees their place in line");
await shot("3c-waitlist");
await signOut();
await signIn("coordinator@example.org");
await go("Events");
await p.click("a.ev:has-text('Movie night setup')");
await p.waitForSelector(".waitlist-list .rrow.wait:has-text('Late Volunteer')");
ok(await p.isVisible(".tally:has-text('Waitlist')"), "the coordinator sees the waitlist under the roster");
await shot("3d-roster-waitlist");
await signOut();
await signIn("newbie@example.org");
await p.click(".myev:has-text('Movie night setup') >> button:has-text(\"Can't make it\")");
await p.click("dialog >> text=Let them know");
await p.waitForSelector(".myev:has-text('Movie night setup') .pill.s-cant_make_it");
await signOut();
await signIn("late@example.org");
await p.waitForSelector(".myev:not(.openev):has-text('Movie night setup') .pill.waitlist:has-text('From the waitlist')");
ok(!(await p.isVisible(".openev:has-text('Movie night setup')")), "when someone can't make it, the first person on the waitlist is put on the schedule");
await signOut();
await signIn("coordinator@example.org");
await go("Events");
await p.click("a.ev:has-text('Movie night setup')");
await p.waitForSelector(".roster .rrow:has-text('Late Volunteer') .badge:has-text('Moved up from waitlist')");
ok(!(await p.isVisible(".waitlist-list")), "the roster shows who moved up, and the waitlist is empty");
await go("Manage");
await p.click("button[role=tab]:has-text('Emails')");
await p.waitForSelector("#email-log td:has-text('A spot opened up for you: Example: Movie night setup')");
ok(true, "the person moved up gets a 'spot opened up' email");
await go("Home");
await p.waitForSelector(".tile:has-text('Follow-ups due')");
ok(!(await p.isVisible(".panel.alert .cantrow:has-text('Movie night setup')")), "a spot the waitlist filled isn't on the coordinator's 'Can't make it' list");
await signOut();
// a third volunteer joins and then leaves the waitlist
await signIn("third@example.org", "st-example");
await p.waitForSelector("text=Fill in your volunteer card");
await p.fill("#me-name", "Third Volunteer"); await p.check("#me-m-movie-night");
await p.click("text=Save my card");
await p.click(".openev:has-text('Movie night setup') >> text=Join the waitlist");
await p.waitForSelector(".openev:has-text('Movie night setup') .pill.waitlist");
await p.click(".openev:has-text('Movie night setup') >> text=Leave the waitlist");
await p.waitForSelector(".openev:has-text('Movie night setup') >> text=Join the waitlist");
ok(true, "a volunteer can leave the waitlist");
await signOut();

// 4. Volunteer sees their assignment
await signIn("newbie@example.org");
await p.waitForSelector("text=Example: Fall pierogi batch");
ok(true, "volunteer sees the event they were assigned to");

ok((await p.evaluate(() => location.hash)) === "#/me", "volunteer is on their own page");
await signOut();
// sign in again on the same page, without reloading, like someone sharing a computer
await p.fill("#signin-email", "coordinator@example.org"); await p.click("button[type=submit]");
await p.waitForSelector("main.content h1");
ok(await p.isVisible("main.content h1:has-text('Home')"), "a coordinator who signs in after a volunteer lands on Home, not the volunteer's page");
await signOut();
await signIn("newbie@example.org");
await p.waitForSelector("text=Example: Fall pierogi batch");

// 4b. "Can't make it": the volunteer backs out ahead of time, and the coordinator finds out
const myEv = ".myev:has-text('Fall pierogi batch')";
await p.click(`${myEv} >> button:has-text("Can't make it")`);
await p.fill("#cant-reason", "Out of town that weekend");
await p.click("dialog >> text=Let them know");
await p.waitForSelector(`${myEv} .pill.s-cant_make_it`);
ok(true, "volunteer can say they can't make it");
await p.click(`${myEv} >> text=I can make it after all`);
await p.waitForSelector(`${myEv} button:has-text("Can't make it")`);
ok(true, "volunteer can take it back");
await p.click(`${myEv} >> button:has-text("Can't make it")`);
await p.fill("#cant-reason", "Out of town that weekend");
await p.click("dialog >> text=Let them know");
await p.waitForSelector(`${myEv} .pill.s-cant_make_it`);
await shot("4b-cant-make-it");
await signOut();
await signIn("coordinator@example.org");
await p.waitForSelector(".panel.alert .cantrow:has-text('Newbie Volunteer')");
ok(await p.isVisible(".panel.alert .cantrow:has-text('Out of town that weekend')"), "coordinator's home page shows who can't make it, with their note");
ok(await p.isVisible(".fu:has-text(\"Can't make it to Example: Fall pierogi batch\")"), "a follow-up to fill the spot is on the coordinator's list");
await shot("4c-dashboard-cant");
await p.click(".panel.alert .cantrow:has-text('Newbie Volunteer')");
await p.waitForSelector(".cantlist .rrow:has-text('Newbie Volunteer')");
ok(!(await p.isVisible(".roster .rrow:has-text('Newbie Volunteer')")), "their spot is freed on the roster");
{
  const { body } = await download(() => p.click("button:has-text('Download roster')"));
  ok(!body.toString("utf8").includes("Newbie Volunteer"), "downloaded roster excludes volunteers who can't make it");
  ok(!(await p.locator(".printsheet tbody").textContent()).includes("Newbie Volunteer"), "printed roster excludes volunteers who can't make it");
  const rosterCount = (await p.locator(".tally b").first().textContent()).split("/")[0];
  await go("Manage");
  await p.click("button[role=tab]:has-text('Backup')");
  const backup = (await download(() => p.click("#backup-dl"))).body.toString("utf8");
  const eventRow = backup.split("\r\n").find((line) => line.includes("Example: Fall pierogi batch") && line.includes("Parish hall kitchen"));
  ok(eventRow?.includes(`,6,${rosterCount},`), "backup event roster count excludes volunteers who can't make it");
  ok(backup.includes("Can't make it") && backup.includes("Out of town that weekend") && backup.includes("Can't make it at"), "backup preserves availability status and note");
}
await go("Events");
await p.click("a.ev:has-text('Fall pierogi batch')");
await p.click(".cantlist .rrow:has-text('Newbie Volunteer') >> text=Put back on roster");
await p.waitForSelector(".roster .rrow:has-text('Newbie Volunteer')");
await go("Home");
await p.waitForSelector(".tile:has-text('Follow-ups due')");
ok(!(await p.isVisible(".fu:has-text(\"Can't make it to Example: Fall pierogi batch\")")) && !(await p.isVisible(".panel.alert")), "putting them back on the roster closes the follow-up");
await signOut();
await signIn("newbie@example.org");
await p.waitForSelector("text=Example: Fall pierogi batch");

ok(!(await p.isVisible("select[aria-label='Switch church']")), "a volunteer at one church sees no church picker");
await signOut();

// 5. The same volunteer opens a second church's link and can switch between their own two churches only
await signIn("newbie@example.org", "grace");
await p.waitForSelector("text=Fill in your volunteer card");
ok(await p.isVisible(".sidebar .apptitle:has-text('Serve at Grace')"), "volunteer joined a second church through its link and sees its look");
ok((await p.locator("select[aria-label='Switch church']").count()) === 0, "no church picker on the card page");
await signOut();
await signIn("newbie@example.org", "st-example");
await p.waitForSelector("text=Example: Fall pierogi batch");
ok(true, "opening a church's link switches to that church");
await signOut();

// 6. Someone who signs in without a church link sees no list of churches
await p.goto(base); await p.reload();
await p.fill("#signin-email", "stranger@example.org"); await p.click("button[type=submit]");
await p.waitForSelector("text=Open your church's link");
ok(!(await p.isVisible("text=Grace Community Church")) && !(await p.isVisible("text=St. Example Parish")), "no church names are shown to someone without a link");
await p.click("text=Sign out"); await p.waitForSelector("#signin-email");

// 7. Paper-card person opens their church's link and gets their card and history
await signIn("ann@example.org", "st-example");
await p.waitForSelector("text=You served");
ok(true, "paper-card volunteer is linked to their card after joining through the link");
await signOut();

// 8. Church admin: invites, roles, appearance
await signIn("admin@example.org");
await go("Manage");
await p.click("button[role=tab]:has-text('People')");
await p.waitForSelector("text=Volunteer sign-up link");
ok(await p.isVisible(".linkbox code:has-text('#/c/st-example')"), "admin sees the church's sign-up link");
await p.fill("#inv-email", "helper@example.org"); await p.selectOption("#inv-role", "coordinator");
await p.click("text=Send invite");
await p.waitForSelector(".inviterow:has-text('helper@example.org')");
await p.fill("#inv-email", "ann@example.org"); await p.selectOption("#inv-role", "volunteer");
await p.click("text=Send invite");
await p.waitForSelector("text=ann@example.org is now a volunteer");
await p.selectOption("select[aria-label='Role for newbie@example.org']", "coordinator");
await p.waitForSelector("text=Role updated");
ok(true, "admin can invite by email and change roles");
await shot("4a-people");
await p.click("button[role=tab]:has-text('Emails')");
await p.waitForSelector("text=Demo mode doesn't send any email");
await p.waitForSelector("#email-log tr:has-text('helper@example.org'):has-text(\"You're invited to\")");
ok(true, "the invited person gets an email with the church's link");
ok(await p.isVisible("#email-log tr:has-text('ann@example.org'):has-text(\"You're now a volunteer in\")"), "someone who already has an account gets a 'you're now' email");
await p.selectOption("#em-days", "7");
await p.waitForSelector("text=Reminders go out 1 week before");
await p.click("button[role=tab]:has-text('People')"); await p.click("button[role=tab]:has-text('Emails')");
await p.waitForSelector("#em-days:not([disabled])");
ok((await p.inputValue("#em-days")) === "7", "admin can change when reminder emails go out");
await shot("8b-emails");
await p.click("button[role=tab]:has-text('Appearance')");
await p.fill("#br-org", "St. Example Parish & School");
await p.click("button.preset:has-text('Plum')");
await p.click("text=Save appearance");
await p.waitForSelector("text=Appearance saved");
const brand = await p.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--brand").trim());
ok(brand === "#6b2259", "admin can change the church's colors (" + brand + ")");
await signOut();

// 9. Platform owner adds a church
await signIn("owner@example.org");
ok(await p.isVisible("main.content h1:has-text('All churches')"), "platform owner lands on All churches");
ok((await p.locator("select[aria-label='Switch church']").count()) === 0, "platform owner has no church picker either");
await go("All churches");
await p.fill("#ch-name", "St. Mary's Parish"); await p.fill("#ch-admin", "office@stmarys.example");
ok((await p.inputValue("#ch-slug")) === "st-mary-s-parish", "link name is suggested from the church name");
await p.fill("#ch-slug", "st-marys");
await p.click("text=Add church");
await p.waitForSelector(".churchrow:has-text(\"St. Mary's Parish\")");
ok(true, "platform owner can add a church");
await shot("5-churches");

// A platform owner who is also a church's admin is still "Platform owner (you)" in Help, even inside that church
await go("Help"); await p.waitForSelector("h1:has-text('Help')");
ok(await p.isVisible("[role=tab][aria-selected=true]:has-text('Platform owner (you)')"), "Help marks the platform owner as the platform owner");
await go("All churches");
await p.fill("#ch-name", "Owner Test Parish"); await p.fill("#ch-slug", "owner-test"); await p.fill("#ch-admin", "owner@example.org");
await p.click("text=Add church");
await p.click(".churchrow:has-text('Owner Test Parish') button:has-text('Open')");
await p.waitForSelector("a.navitem:has-text('Manage')");
await go("Help"); await p.waitForSelector("h1:has-text('Help')");
ok(await p.isVisible("[role=tab][aria-selected=true]:has-text('Platform owner (you)')") && await p.isVisible("[role=tab]:has-text('Church admins (also you)')"),
  "inside their own church, Help still marks the platform owner first and the church admin role as also theirs");
await go("All churches");

// Platform owner changes a church's settings without going into it
const settingsFor = async (name) => {
  await p.click(`.churchrow:has-text("${name}") button:has-text('Settings')`);
  await p.waitForSelector("dialog[open] h2:has-text('Church settings')");
  await p.waitForSelector("#cs-days:not([disabled])");
};
await settingsFor("Grace Community Church");
await p.fill("#cs-name", "Grace Community Church of Example");
await p.fill("#cs-slug", "grace-example");
ok(await p.isVisible("dialog .warn:has-text('old link stops working')"), "changing the link name warns that the old link stops working");
await p.selectOption("#cs-days", "7");
await p.click("dialog button[type=submit]:has-text('Save')");
await p.waitForSelector(".churchrow:has-text('Grace Community Church of Example'):has-text('grace-example')");
await settingsFor("Grace Community Church of Example");
ok((await p.inputValue("#cs-days")) === "7", "the platform owner can rename a church, change its link and its reminders");
ok(await p.isVisible(".adminrow:has-text('grace-admin@example.org'):has-text(\"Hasn't signed in yet\")"), "an invited admin who hasn't signed in is listed");
await p.fill("#cs-admin", "grace-typo@example.org"); await p.click("dialog button:has-text('Add admin')");
await p.waitForSelector(".adminrow:has-text('grace-typo@example.org')");
await p.click("button[aria-label='Cancel the invitation for grace-typo@example.org']");
await p.waitForSelector(".adminrow:has-text('grace-typo@example.org')", { state: "detached" });
ok(true, "a mistyped admin invitation can be cancelled");
await p.click("dialog .formfoot button:has-text('Cancel')");
await settingsFor("St. Example Parish");
await p.click("button[aria-label='Remove admin@example.org as admin']");
await p.waitForSelector("dialog .warn:has-text('Add the other admin')");
ok(await p.isVisible(".adminrow:has-text('admin@example.org')"), "a church's only admin can't be removed before a new one is added");
await p.fill("#cs-admin", "new-admin@example.org"); await p.click("dialog button:has-text('Add admin')");
await p.waitForSelector(".adminrow:has-text('new-admin@example.org')");
await p.click("button[aria-label='Remove admin@example.org as admin']");
await p.waitForSelector("button[aria-label='Remove admin@example.org as admin']", { state: "detached" });
ok(true, "the platform owner hands a church to a new admin");
await p.click("button[aria-label='Cancel the invitation for new-admin@example.org']");
await p.waitForSelector("dialog .warn:has-text('Add the other admin')");
ok(await p.isVisible(".adminrow:has-text('new-admin@example.org')"), "the replacement admin's invitation can't be cancelled while it's the only admin");
await shot("5a-church-settings", false);
await p.click("dialog .formfoot button:has-text('Cancel')");
await signOut();
await signIn("new-admin@example.org");
await p.waitForSelector(".tile:has-text('Volunteers')");
ok(await p.isVisible(".orgname:has-text('St. Example Parish')"), "the new admin runs the church on first sign-in");
await signOut();
await signIn("admin@example.org");
ok((await p.locator("a.navitem:has-text('Follow-ups')").count()) === 0, "the old admin stays in the church as a volunteer");
await signOut();
await signIn("office@stmarys.example");
await p.waitForSelector(".tile:has-text('Volunteers')");
ok(await p.isVisible(".orgname:has-text(\"St. Mary's Parish\")"), "the new church's invited admin runs it on first sign-in");
ok(await p.isVisible(".tile:has-text('Volunteers') b:has-text('0')"), "a new church starts empty");

// Help: welcome box, Help page, "?" tips
ok(await p.isVisible(".welcome:has-text('You run the app for your church')"), "a new admin sees the welcome box on their home page");
await p.click(".welcome button:has-text('Got it')");
ok(!(await p.isVisible(".welcome")), "Got it hides the welcome box");
await p.reload(); await p.waitForSelector(".tile:has-text('Volunteers')");
ok(!(await p.isVisible(".welcome")), "the welcome box stays hidden after a reload");
await go("Help");
await p.waitForSelector("h1:has-text('Help')");
await p.click("summary:has-text('How do I add a coordinator?')");
ok(await p.isVisible(".faqa:has-text('Invite someone')"), "Help answers open with a click");
await p.click("[role=tab]:has-text('Volunteers')");
ok(await p.isVisible("summary:has-text(\"I can't make it\")"), "staff can read the volunteers' answers too");
await p.click("[role=tab]:has-text('Church admins')");
await p.click("button:has-text('Show the welcome box again')");
await go("Home");
ok(await p.waitForSelector(".welcome", { timeout: 3000 }).then(() => true, () => false), "the welcome box can be brought back from Help");
await p.click(".panelhead .tipbtn");
ok(await p.isVisible(".tipbody:has-text('Volunteers needed')"), "a ? tip explains the panel");
await p.keyboard.press("Escape");
ok(!(await p.isVisible(".tipbody")), "Escape closes the tip");
await go("Events");
await p.click("button:has-text('+ New event or project')");
await p.fill("#ev-name", "Tip test");
await p.click("dialog .tipbtn");
await p.waitForSelector("dialog .tipbody");
await p.keyboard.press("Escape");
ok(!(await p.isVisible("dialog .tipbody")) && (await p.inputValue("#ev-name")) === "Tip test", "Escape on a tip inside a form keeps the form open");
await p.click("dialog button:has-text('Cancel')");
await shot("5b-help");

// 5c. Weekly repeating events: a Sunday schedule, its own roster each week, copy last week's roster
{
  const isoIn = (days) => { const d = new Date(); d.setDate(d.getDate() + days); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
  const plus = (iso, n) => { const [y, m, d] = iso.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };
  const first = isoIn(7 + ((7 - new Date().getDay()) % 7)); // a Sunday 1-2 weeks out
  const week = (n) => p.waitForSelector(`.series:has-text('week ${n} of')`);
  await signOut();
  await signIn("coordinator@example.org");
  await go("Events");
  ok(await p.waitForSelector("a.ev:has-text('Greeters & ushers') .pill.weekly", { timeout: 3000 }).then(() => true, () => false), "events list marks weekly events");
  await p.click("button:has-text('+ New event or project')");
  await p.fill("#ev-name", "Lectors, 9:00 Mass");
  await p.fill("#ev-date", first);
  await p.check("#ev-weekly");
  await p.fill("#ev-until", plus(first, 21));
  ok(await p.isVisible(".repeatopt .hint:has-text('Makes 4 events, one every Sunday')"), "the form says how many weeks it will make, and on which day");
  await p.click("dialog button[type=submit]");
  await week(1);
  ok(await p.isVisible(".series:has-text('Repeats every Sunday') >> text=week 1 of 4"), "a new weekly event makes 4 weeks, each its own event");
  await shot("5c-weekly");
  await p.check(".plist label:has-text('Ben Sample') input");
  await p.click("text=Add 1 to roster");
  await p.waitForSelector(".rrow:has-text('Ben Sample')");
  await p.click(".series a:has-text('›')");
  await week(2);
  ok(!(await p.isVisible(".rrow:has-text('Ben Sample')")), "each week has its own roster");
  await p.click(".series button:has-text('Copy roster from')");
  await p.waitForSelector(".rrow:has-text('Ben Sample')");
  ok(!(await p.isVisible(".series button:has-text('Copy roster from')")), "copy last week's roster puts the same people on this week");
  await p.click("button:has-text('Edit details')");
  ok(await p.isChecked("#ev-later") && await p.isVisible("label:has-text('Also change the 2 later weeks')"), "editing a week offers to change the later weeks too");
  await p.fill("#ev-time", "8:40 am");
  await p.click("dialog button[type=submit]");
  await p.waitForSelector(".meta:has-text('8:40 am')");
  await p.click(".series a:has-text('›')");
  await week(3);
  ok(await p.isVisible(".meta:has-text('8:40 am')"), "the change carried on to later weeks");
  await p.click(".series a:has-text('‹')"); await week(2);
  await p.click(".series a:has-text('‹')"); await week(1);
  ok(!(await p.isVisible(".meta:has-text('8:40 am')")), "earlier weeks keep their details");
  await p.click(".series button:has-text('Add more weeks')");
  await p.fill("#ev-more", plus(first, 35));
  await p.click("form.addweeks button[type=submit]");
  ok(await p.waitForSelector(".series:has-text('week 1 of 6')", { timeout: 3000 }).then(() => true, () => false), "more weeks can be added to a series");
  for (let i = 0; i < 4; i++) { await p.click(".series a:has-text('›')"); await week(i + 2); }
  await p.click("button:has-text('Edit details')");
  await p.click("dialog button:has-text('Delete')");
  await p.click("dialog button:has-text('This and 1 later week')");
  await p.waitForSelector("h1:has-text('Events')");
  await p.click("a.ev:has-text('Lectors, 9:00 Mass') >> nth=0");
  ok(await p.waitForSelector(".series:has-text('week 1 of 4')", { timeout: 3000 }).then(() => true, () => false), "this and later weeks can be deleted together");
  await go("Events");
  await p.click("a.ev:has-text('Fall pierogi batch')");
  ok(await p.waitForSelector(".series.quiet button:has-text('Repeat every')", { timeout: 3000 }).then(() => true, () => false), "a one-time event can be made weekly later");
}
await signOut();
await signIn("helpme@example.org", "st-example");
ok(await p.waitForSelector(".welcome:has-text(\"Here's how this works\")", { timeout: 3000 }).then(() => true, () => false), "a volunteer sees their own welcome");
ok(await p.isVisible("a.navitem:has-text('My volunteer page')") && await p.isVisible("a.navitem:has-text('Help')"), "a volunteer has a menu with their page and Help");
await p.click(".welcome button:has-text('Got it')");
ok(!(await p.isVisible(".welcome")), "a volunteer can hide their welcome box");
await p.click(".welcome-again button:has-text('Show welcome tips')");
ok(await p.isVisible(".welcome:has-text(\"Here's how this works\")"), "a volunteer can bring the welcome box back from their page");
await go("Help");
await p.waitForSelector("h1:has-text('Help')");
ok(!(await p.isVisible("[role=tab]")), "volunteers see only their own answers");
await go("My volunteer page");
await p.waitForSelector(".mypage");
ok(true, "a volunteer gets back to their page from Help through the menu");
await signOut();
await signIn("office@stmarys.example");

// phone width: no sideways scroll
await p.setViewportSize({ width: 390, height: 800 });
for (const path of ["#/home", "#/volunteers", "#/events", "#/followups", "#/manage", "#/me", "#/help"]) {
  await p.goto(base + path); await p.waitForTimeout(250);
  const w = await p.evaluate(() => document.documentElement.scrollWidth);
  ok(w <= 390, `no sideways scroll on ${path} at phone width (${w})`);
}
ok(!(await p.isVisible(".sidebar a.navitem")), "the closed phone menu can't be tabbed into");
await p.click("button[aria-label='Open menu']"); await p.waitForSelector(".sidebar.open"); await p.waitForTimeout(400);
ok(await p.isVisible(".sidebar a.navitem"), "phone menu opens");
await shot("6-phone-menu", false);
ok(errors.length === 0, "no console errors " + JSON.stringify(errors));
await b.close();
console.log("ALL E2E CHECKS PASSED");
