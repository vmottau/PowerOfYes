// End-to-end check that a church's sign-in page shows that church's colors, both from its link and
// when someone who signed out comes back to the plain address. Demo mode.
// Run: node e2e/signin-look-flow.mjs [baseUrl]   (set CHROMIUM_PATH to use a specific Chromium; SHOTS=dir to save screenshots)
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const base = process.argv[2] ?? "http://localhost:4173/";
const shots = process.env.SHOTS;
const errors = [];
const b = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const p = await (await b.newContext({ viewport: { width: 1100, height: 800 } })).newPage();
p.on("pageerror", (e) => errors.push(e.message));
p.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
const ok = (cond, msg) => { if (!cond) throw new Error("FAILED: " + msg); console.log("✓", msg); };
const shot = async (name) => { if (shots) await p.screenshot({ path: `${shots}/${name}.png` }); };
const brand = () => p.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--brand").trim());
const GRACE = "#24613f", DEFAULT = "#5b2a86";

await p.goto(base); await p.evaluate(() => localStorage.clear()); await p.reload();
await p.waitForSelector("#signin-email");
ok(await brand() === DEFAULT, "a first visit with no church link uses the app's own colors");

// 1. Grace's link opened in a tab that already has the app open (only the # part changes, no reload)
await p.evaluate(() => { location.hash = "#/c/grace"; });
await p.waitForSelector("h2:has-text('Volunteer at Grace Community Church')");
ok(await brand() === GRACE, "Grace's link opened in an open tab shows Grace's sign-in page and colors");

// 2. Grace's link in a fresh page: its sign-in page is in Grace's colors
await p.goto(base + "#/c/grace"); await p.reload();
await p.waitForSelector("h2:has-text('Volunteer at Grace Community Church')");
ok(await brand() === GRACE, "Grace's link shows Grace's colors on its sign-in page");
await shot("grace-link");

// 3. Sign up through the link, then sign out: the sign-in page keeps Grace's look
await p.fill("#signin-email", "newcomer@example.org"); await p.click("button[type=submit]");
await p.waitForSelector("main.content"); await p.waitForFunction((c) => getComputedStyle(document.documentElement).getPropertyValue("--brand").trim() === c, GRACE, { timeout: 5000 }).catch(() => {});
ok(await brand() === GRACE, "signed in at Grace, the app is in Grace's colors");
await p.locator("button[aria-label='Sign out']:visible").first().click();
await p.waitForSelector("#signin-email");
ok(await brand() === GRACE, "after signing out, the sign-in page is still in Grace's colors");
ok(await p.waitForSelector("h2:has-text('Volunteer at Grace Community Church')").then(() => true, () => false), "and names Grace");

// 4. Coming back later to the plain address (no link) shows Grace's look, from the first paint
await p.goto(base); await p.reload();
await p.waitForFunction(() => getComputedStyle(document.documentElement).getPropertyValue("--brand").trim() !== "");
ok(await brand() === GRACE, "the plain address starts in Grace's colors, even before sign-in is checked");
await p.waitForSelector("h2:has-text('Volunteer at Grace Community Church')");
ok(await brand() === GRACE, "and its sign-in page is Grace's");
await shot("grace-return");

// 5. Another church's link still wins over the remembered one
await p.goto(base + "#/c/st-example"); await p.reload();
await p.waitForSelector("h2:has-text('Volunteer at St. Example Parish')");
ok(await brand() === DEFAULT, "St. Example's link shows St. Example's colors, not Grace's");

// 6. Signed in at Grace, a St. Example link opened in the same tab joins and switches to St. Example
await p.goto(base); await p.evaluate(() => localStorage.removeItem("pov-pending-church-slug")); await p.reload();
await p.fill("#signin-email", "newcomer@example.org"); await p.click("button[type=submit]");
await p.waitForSelector("main.content");
await p.waitForFunction((c) => getComputedStyle(document.documentElement).getPropertyValue("--brand").trim() === c, GRACE);
await p.evaluate(() => { location.hash = "#/c/st-example"; });
await p.waitForFunction(() => !location.hash.startsWith("#/c/") && document.body.textContent.includes("St. Example Parish"));
ok(await brand() === DEFAULT, "signed in, a church link opened in the same tab switches to that church");

ok(errors.length === 0, "no page errors" + (errors.length ? ": " + errors.join(" | ") : ""));
await b.close();
