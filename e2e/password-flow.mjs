// End-to-end check of password sign-in in demo mode, for every role: sign in with an email link, set a
// password, sign out, sign back in with it, a wrong password is refused, and "Forgot password?" asks for a new one.
// Run: node e2e/password-flow.mjs [baseUrl]   (set CHROMIUM_PATH to use a specific Chromium; SHOTS=dir to save screenshots)
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const base = process.argv[2] ?? "http://localhost:4173/";
const shots = process.env.SHOTS;
const errors = [];
const b = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const p = await (await b.newContext({ viewport: { width: 1100, height: 900 } })).newPage();
p.on("pageerror", (e) => errors.push(e.message));
p.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
const ok = (cond, msg) => { if (!cond) throw new Error("FAILED: " + msg); console.log("✓", msg); };
const shot = async (name) => { if (shots) await p.screenshot({ path: `${shots}/${name}.png` }); };

const signOut = async () => { await p.click("button[aria-label='Sign out'] >> visible=true"); await p.waitForSelector("#signin-email"); };

await p.goto(base); await p.evaluate(() => localStorage.clear()); await p.reload();

const roles = [
  { email: "volunteer@example.org", page: "#/me", home: "main.content h1:has-text('Welcome'), main.content h1:has-text('Hello')", pw: "loaves and fishes" },
  { email: "coordinator@example.org", page: "#/me", home: "main.content h1:has-text('Home')", pw: "coordinator pass 1" },
  { email: "admin@example.org", page: "#/me", home: "main.content h1:has-text('Home')", pw: "admin pass 12" },
  { email: "owner@example.org", page: "#/help", home: "main.content h1", pw: "owner pass 123" },
];

for (const r of roles) {
  // 1. First sign-in is always the email link (in demo mode it signs straight in)
  await p.click(".signin-tabs button:has-text('Email me a link')");
  await p.fill("#signin-email", r.email); await p.click("button[type=submit]");
  await p.waitForSelector(r.home);

  // 2. Set a password from their own page
  await p.goto(base + r.page);
  await p.waitForSelector("#signin-title");
  ok(await p.isVisible("button:has-text('Set a password')"), `${r.email}: "Set a password" is on their page`);
  await p.click("button:has-text('Set a password')");
  await p.fill("#setpw-title-pw", "short"); await p.fill("#setpw-title-again", "short");
  await p.click("dialog button:has-text('Save password')");
  ok(await p.isVisible("dialog .warn:has-text('at least 8')"), `${r.email}: a short password is refused`);
  await p.fill("#setpw-title-pw", r.pw); await p.fill("#setpw-title-again", r.pw + "x");
  await p.click("dialog button:has-text('Save password')");
  ok(await p.isVisible("dialog .warn:has-text(\"don't match\")"), `${r.email}: mismatched passwords are refused`);
  await p.fill("#setpw-title-again", r.pw);
  await shot(`set-password-${r.email.split("@")[0]}`);
  await p.click("dialog button:has-text('Save password')");
  await p.waitForSelector("button:has-text('Change password')");
  ok(true, `${r.email}: password saved, button now says "Change password"`);

  // 3. Sign out, then a wrong password is refused and the right one works
  await signOut();
  await p.click(".signin-tabs button:has-text('Use my password')");
  await p.fill("#signin-email", r.email); await p.fill("#signin-password", "wrong password");
  await p.click("button[type=submit]");
  await p.waitForSelector(".signin-card .warn");
  ok((await p.textContent(".signin-card .warn")).includes("don't match"), `${r.email}: a wrong password is refused`);
  await p.fill("#signin-password", r.pw);
  await shot(`signin-password-${r.email.split("@")[0]}`);
  await p.click("button[type=submit]");
  await p.waitForSelector(r.home);
  ok(true, `${r.email}: signed in with the password`);
  await signOut();
}

// 4. The sign-in page remembers "Use my password" on this device
ok(await p.isVisible("#signin-password"), "the sign-in page opens on the password tab next time");

// 5. Forgot password: a reset signs them in and asks for a new one
await p.click("button:has-text('Forgot password?')");
await p.fill("#signin-email", "volunteer@example.org");
await p.click("button[type=submit]:has-text('Reset my password')");
await p.waitForSelector("dialog #resetpw-title");
await shot("choose-new-password");
await p.fill("#resetpw-title-pw", "a brand new one"); await p.fill("#resetpw-title-again", "a brand new one");
await p.click("dialog button:has-text('Save password')");
await p.waitForSelector("dialog #resetpw-title", { state: "detached" });
await signOut();
await p.fill("#signin-email", "volunteer@example.org"); await p.fill("#signin-password", "loaves and fishes");
await p.click("button[type=submit]"); await p.waitForSelector(".signin-card .warn");
ok(true, "the old password no longer works after a reset");
await p.fill("#signin-password", "a brand new one"); await p.click("button[type=submit]");
await p.waitForSelector("main.content h1:has-text('Welcome'), main.content h1:has-text('Hello')");
ok(true, "the new password works");

// 6. "Not now" closes the reset box without changing the password
await signOut();
await p.click("button:has-text('Forgot password?')");
await p.fill("#signin-email", "coordinator@example.org"); await p.click("button[type=submit]");
await p.waitForSelector("dialog #resetpw-title");
await p.click("dialog button:has-text('Not now')");
await p.waitForSelector("dialog #resetpw-title", { state: "detached" });
await signOut();
await p.fill("#signin-email", "coordinator@example.org"); await p.fill("#signin-password", "coordinator pass 1");
await p.click("button[type=submit]"); await p.waitForSelector("main.content h1:has-text('Home')");
ok(true, "\"Not now\" keeps the old password");

// 7. Help mentions passwords
await p.goto(base + "#/help");
ok(await p.isVisible("summary:has-text('Do I need an email link every time')"), "Help answers \"Do I need an email link every time?\" for staff");

ok(errors.length === 0, "no page errors" + (errors.length ? ": " + errors.join(" | ") : ""));
await b.close();
