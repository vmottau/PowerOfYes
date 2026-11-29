// End-to-end check of the coordinator's sign-up QR code in demo mode: it shows, decodes to the church's
// sign-up link, downloads, prints as a poster, goes full screen, and a scan lands on the sign-in page.
// Run: node e2e/qr-flow.mjs [baseUrl]   (set CHROMIUM_PATH to use a specific Chromium; SHOTS=dir to save screenshots)
import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const jsQR = require("jsqr");

const base = process.argv[2] ?? "http://localhost:4173/";
const shots = process.env.SHOTS;
const errors = [];
const b = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const p = await (await b.newContext({ viewport: { width: 1100, height: 900 } })).newPage();
p.on("pageerror", (e) => errors.push(e.message));
p.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
const ok = (cond, msg) => { if (!cond) throw new Error("FAILED: " + msg); console.log("✓", msg); };
const shot = async (name, full = false) => { if (shots) await p.screenshot({ path: `${shots}/${name}.png`, fullPage: full }); };

/** Reads a QR code out of an image (a data URL), the way a phone camera would. */
async function decode(src) {
  const px = await p.evaluate(async (src) => {
    const img = new Image(); img.src = src; await img.decode();
    // Read big images at full size: shrinking the poster to an odd scale blurs its squares, which no phone camera does.
    const w = Math.max(600, Math.min(img.width, 1600)), h = Math.round((img.height / img.width) * w);
    const c = document.createElement("canvas"); c.width = w; c.height = h;
    const ctx = c.getContext("2d"); ctx.drawImage(img, 0, 0, w, h);
    return { w, h, data: Array.from(ctx.getImageData(0, 0, w, h).data) };
  }, src);
  return jsQR(Uint8ClampedArray.from(px.data), px.w, px.h)?.data ?? null;
}

await p.goto(base); await p.evaluate(() => localStorage.clear());
await p.goto(base + "#/c/st-example"); await p.reload();
await p.fill("#signin-email", "coordinator@example.org"); await p.click("button[type=submit]");
await p.waitForSelector("main.content h1:has-text('Home')");
const link = new URL("#/c/st-example", base).href;

// 1. From Home, the coordinator opens the QR code
await p.click("button:has-text('Sign-up QR code')");
await p.waitForSelector("dialog .qrcode");
ok(await p.isVisible("dialog code:has-text('#/c/st-example')"), "dialog shows the church's sign-up link");
ok(await p.isVisible("dialog >> text=It never signs anyone in"), "dialog says the code can't sign anyone in by itself");
await shot("qr-1-dialog");

// 2. The code on screen decodes to exactly the church's link
const svg = await p.evaluate(() => new XMLSerializer().serializeToString(document.querySelector("dialog .qrcode")));
ok(await decode("data:image/svg+xml;base64," + Buffer.from(svg).toString("base64")) === link, "on-screen code scans to " + link);

// 3. Download image: a PNG that also scans
const [d] = await Promise.all([p.waitForEvent("download"), p.click("dialog button:has-text('Download image')")]);
ok(d.suggestedFilename() === "volunteer-qr-st-example.png", "downloads volunteer-qr-st-example.png");
const png = await readFile(await d.path());
ok(png.subarray(1, 4).toString() === "PNG", "download is a PNG image");
ok(await decode("data:image/png;base64," + png.toString("base64")) === link, "downloaded image scans to the sign-up link");

// 4. Email it: a pre-filled email with the link
const href = await p.getAttribute("dialog a:has-text('Email it')", "href");
ok(href.startsWith("mailto:?subject=") && decodeURIComponent(href).includes(link), "Email it opens an email with the link in it");

// 4b. Share…: the picture is ready, so the phone's share sheet opens with it straight from the tap
await p.evaluate(() => {
  navigator.canShare = (d) => !!d.files;
  navigator.share = async (d) => { window.__shared = { files: (d.files ?? []).map((f) => f.name), text: d.text }; };
});
await p.waitForTimeout(300);
await p.click("dialog button:has-text('Share')");
await p.waitForFunction(() => !!window.__shared, null, { timeout: 3000 });
const shared = await p.evaluate(() => window.__shared);
ok(shared.files[0] === "volunteer-qr-st-example.png" && shared.text.includes(link), "Share sends the QR picture and the link");

// 5. Print poster: only the poster prints
await p.evaluate(() => { window.print = () => { window.__printed = true; }; });
await p.click("dialog button:has-text('Print poster')");
await p.waitForSelector(".printposter", { state: "attached" });
await p.emulateMedia({ media: "print" });
ok(await p.isVisible(".printposter h1:has-text('Volunteer with us')") && !(await p.isVisible("#root")), "print shows only the poster");
ok(await p.isVisible(".printposter >> text=Or go to: " + link), "poster prints the link for people without a camera");
await shot("qr-2-poster", true);
await p.emulateMedia({ media: "screen" });
await p.waitForFunction(() => window.__printed === true, null, { timeout: 3000 });
ok(true, "Print poster opens the print dialog");
await p.evaluate(() => window.dispatchEvent(new Event("afterprint"))); // the print dialog closes
await p.waitForSelector(".printposter", { state: "detached" });

// 6. Show full screen, then back
await p.click("dialog button:has-text('Show full screen')");
await p.waitForSelector(".qrbig .qrbig-code");
ok(await p.isVisible(".qrbig h2:has-text('Scan to volunteer')"), "full-screen view for a projector or TV");
await shot("qr-3-fullscreen");
await p.click(".qrbig button:has-text('Done')");
await p.waitForSelector("dialog .qrcode");
ok(true, "Done goes back to the QR dialog");
await p.click("dialog button:has-text('Close')");

// 7. It's also under Manage → People & roles, next to the link
await p.click("a.navitem:has-text('Manage')"); await p.click("button[role=tab]:has-text('People & roles')");
await p.click("button:has-text('Sign-up QR code')");
await p.waitForSelector("dialog .qrcode");
ok(true, "QR code opens from Manage → People & roles");
await p.click("dialog button:has-text('Close')");

// 8. Scanning it opens the sign-in page for that church, and nobody is signed in by it
await p.locator("button[aria-label='Sign out']:visible").first().click(); await p.waitForSelector("#signin-email");
await p.evaluate(() => localStorage.clear());
await p.goto(link); await p.reload();
await p.waitForSelector("text=Volunteer at St. Example Parish");
ok(await p.isVisible("#signin-email") && !(await p.isVisible("main.content")), "a scan opens St. Example's sign-in page and signs no one in");
await p.fill("#signin-email", "scanned@example.org"); await p.click("button[type=submit]");
await p.waitForSelector("text=Fill in your volunteer card");
ok(true, "after signing in with their email, the new volunteer has joined St. Example");

// 9. Phone width: the dialog fits
await p.setViewportSize({ width: 375, height: 760 });
await p.goto(base); await p.evaluate(() => localStorage.clear()); await p.reload();
await p.fill("#signin-email", "coordinator@example.org"); await p.click("button[type=submit]");
await p.waitForSelector("main.content h1");
await p.click("button:has-text('Sign-up QR code')"); await p.waitForSelector("dialog .qrcode");
ok(await p.evaluate(() => { const d = document.querySelector("dialog"); return d.scrollWidth <= d.clientWidth + 1; }), "QR dialog fits a phone screen without sideways scrolling");
await shot("qr-4-phone");

await b.close();
ok(errors.length === 0, "no page errors" + (errors.length ? ": " + errors.join(" | ") : ""));
console.log("QR FLOW PASSED");
