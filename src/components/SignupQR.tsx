import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { churchLink } from "../api/churchChoice";
import { useAppState } from "../App";
import { Logo, useBranding } from "../lib/branding";
import { copyText, useToast } from "../lib/hooks";
import { downloadBlob } from "../lib/export";
import { drawQr, qrMatrix, qrPath } from "../lib/qr";
import { Modal } from "./Modal";

const SCAN_LINE = "Scan with your phone's camera to sign up or sign in.";
const EMAIL_LINE = "We'll email you a link to finish. You can set a password later.";

/**
 * A QR code for the church's volunteer sign-up link. It holds only the public link (the same one under
 * Manage → People & roles): scanning it opens the church's sign-in page, and the person still has to
 * confirm their email address, so the code can't sign anyone in by itself.
 */
export function SignupQRButton({ className = "btn" }: { className?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className={className} type="button" onClick={() => setOpen(true)}>Sign-up QR code</button>
      <SignupQR open={open} onClose={() => setOpen(false)} />
    </>
  );
}

export function SignupQR({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { church } = useAppState();
  const [big, setBig] = useState(false);
  useEffect(() => { if (!open) setBig(false); }, [open]);
  if (!church) return null;
  return (
    <Modal open={open} onClose={() => (big ? setBig(false) : onClose())} labelledBy="qr-dlg-title">
      {open && <QRPanel slug={church.slug} active={church.active} big={big} setBig={setBig} onClose={onClose} />}
    </Modal>
  );
}

function QRPanel({ slug, active, big, setBig, onClose }: { slug: string; active: boolean; big: boolean; setBig: (b: boolean) => void; onClose: () => void }) {
  const toast = useToast();
  const { branding } = useBranding();
  const link = churchLink(slug);
  const matrix = useMemo(() => qrMatrix(link), [link]);
  const cells = matrix.length + 8;
  const path = useMemo(() => qrPath(matrix), [matrix]);
  const [printing, setPrinting] = useState(false);
  const bigRef = useRef<HTMLDivElement>(null);
  const org = branding.org_name || "our church";
  const fileName = `volunteer-qr-${slug}.png`;

  const code = (cls: string) => (
    <svg className={cls} viewBox={`0 0 ${cells} ${cells}`} role="img" aria-label={`QR code for ${link}`} shapeRendering="crispEdges">
      <rect width={cells} height={cells} fill="#fff" />
      <path d={path} fill="#000" />
    </svg>
  );

  // Show it full screen, for a projector or TV in the hall. Esc or a click goes back.
  useEffect(() => {
    if (!big) return;
    const el = bigRef.current;
    el?.requestFullscreen?.().catch(() => { /* fine: it already fills the window */ });
    const onFs = () => { if (!document.fullscreenElement) setBig(false); };
    document.addEventListener("fullscreenchange", onFs);
    return () => {
      document.removeEventListener("fullscreenchange", onFs);
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    };
  }, [big, setBig]);

  // Print just the poster: mount it, print, then take it away again.
  useEffect(() => {
    if (!printing) return;
    const done = () => setPrinting(false);
    window.addEventListener("afterprint", done);
    const t = setTimeout(() => window.print(), 50);
    return () => { clearTimeout(t); window.removeEventListener("afterprint", done); };
  }, [printing]);

  // Make the picture as soon as the dialog opens, so Share can open the phone's share sheet straight from
  // the tap (browsers refuse to share if the tap was too long ago).
  const [png, setPng] = useState<Blob | null>(null);
  useEffect(() => {
    let live = true;
    setPng(null);
    posterPng(matrix, org, link, branding.logo).then((b) => { if (live) setPng(b); }, () => {});
    return () => { live = false; };
  }, [matrix, org, link, branding.logo]);
  async function image(): Promise<Blob> {
    return png ?? await posterPng(matrix, org, link, branding.logo);
  }
  async function download() {
    try { downloadBlob(fileName, await image()); toast("Downloaded the QR code"); }
    catch { toast("Couldn't make the image. Try Print instead."); }
  }
  async function share() {
    const text = `Volunteer at ${org}: sign up or sign in here.`;
    try {
      // No waiting before navigator.share: if the picture isn't ready yet, share just the link.
      const file = png ? new File([png], fileName, { type: "image/png" }) : null;
      if (file && navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file], title: `Volunteer at ${org}`, text: `${text} ${link}` }); return; }
      if (navigator.share) { await navigator.share({ title: `Volunteer at ${org}`, text, url: link }); return; }
      await copyText(link, "sign-up link", toast);
    } catch (e) {
      if (!(e instanceof DOMException && e.name === "AbortError")) await copyText(link, "sign-up link", toast);
    }
  }
  const mailto = `mailto:?subject=${encodeURIComponent(`Volunteer at ${org}`)}&body=${encodeURIComponent(
    `Hello,\n\nYou can sign up to volunteer at ${org}, or sign in if you already have, here:\n${link}\n\nType your email and we'll send you a link to finish. If you've already set a password, you can use that instead.\n\nThank you!`)}`;

  if (big) {
    return (
      <div className="qrbig" ref={bigRef} onClick={() => setBig(false)}>
        <div className="qrbig-org">{org}</div>
        <h2 id="qr-dlg-title">Scan to volunteer</h2>
        {code("qrbig-code")}
        <p>{SCAN_LINE}</p>
        <button className="btn small" type="button" onClick={() => setBig(false)}>Done</button>
      </div>
    );
  }

  return (
    <div className="qrpanel">
      <h2 id="qr-dlg-title">Sign-up QR code</h2>
      <p className="muted small">Volunteers scan it with their phone's camera. It opens {org}'s sign-up page, where new volunteers sign up and returning ones sign in. Put it in the bulletin, on a poster, on the screen before Mass, or send it.</p>
      {!active && <p className="warn">{org} is paused, so the code shows "not taking sign-ups" until the church is turned back on.</p>}
      <div className="qrframe">{code("qrcode")}</div>
      <div className="linkbox"><code>{link}</code><button className="btn small" type="button" onClick={() => void copyText(link, "sign-up link", toast)}>Copy link</button></div>
      <div className="qractions">
        <button className="btn primary" type="button" onClick={() => setPrinting(true)}>Print poster</button>
        <button className="btn" type="button" onClick={() => void download()}>Download image</button>
        <button className="btn" type="button" onClick={() => setBig(true)}>Show full screen</button>
        <button className="btn" type="button" onClick={() => void share()}>Share…</button>
        <a className="btn" href={mailto}>Email it</a>
      </div>
      <p className="muted small qrsafe">The code only opens the sign-up page. It never signs anyone in: each person still types their email and opens the link we send them. If your church's link name ever changes, print a new code.</p>
      <div className="formfoot"><div className="right"><button className="btn" type="button" onClick={onClose}>Close</button></div></div>
      {printing && createPortal(
        <section className="printposter" aria-hidden="true">
          <div className="pp-brand"><Logo size={72} /><span>{org}</span></div>
          <h1>Volunteer with us</h1>
          <p className="pp-lead">Scan to sign up or sign in</p>
          {code("pp-code")}
          <p>{SCAN_LINE} {EMAIL_LINE}</p>
          <p className="pp-link">Or go to: {link}</p>
        </section>,
        document.body,
      )}
    </div>
  );
}

/** A shareable picture: church name, the code, and what to do with it. */
async function posterPng(matrix: boolean[][], org: string, link: string, logo: string): Promise<Blob> {
  const W = 1200, H = 1560, pad = 80;
  const canvas = document.createElement("canvas");
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no canvas");
  try { await document.fonts?.ready; } catch { /* use fallback fonts */ }
  ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = "#000000"; ctx.textAlign = "center"; ctx.textBaseline = "alphabetic";
  const fit = (text: string, weight: number, size: number, family: string, maxW: number) => {
    let s = size;
    do { ctx.font = `${weight} ${s}px ${family}`; s -= 2; } while (ctx.measureText(text).width > maxW && s > 14);
  };
  const display = `"Barlow Condensed", "Arial Narrow", Arial, sans-serif`;
  const body = `"Source Sans 3", "Segoe UI", Arial, sans-serif`;
  let y = pad;
  if (logo.startsWith("data:")) {
    const img = await loadImage(logo).catch(() => null);
    if (img && img.width && img.height) {
      // fit inside the page width and 130px tall, keeping its shape (wide logos shrink instead of being cut off)
      const k = Math.min((W - pad * 2) / img.width, 130 / img.height);
      const w = img.width * k, h = img.height * k;
      ctx.drawImage(img, (W - w) / 2, y, w, h); y += h + 30;
    }
  }
  fit(org, 700, 60, body, W - pad * 2); y += 56; ctx.fillText(org, W / 2, y);
  fit("SCAN TO VOLUNTEER", 800, 96, display, W - pad * 2); y += 108; ctx.fillText("SCAN TO VOLUNTEER", W / 2, y);
  const size = 860; y += 30;
  drawQr(ctx, matrix, (W - size) / 2, y, size);
  y += size + 64;
  ctx.fillStyle = "#000000";
  fit(SCAN_LINE, 400, 38, body, W - pad * 2); ctx.fillText(SCAN_LINE, W / 2, y);
  y += 52; fit(EMAIL_LINE, 400, 34, body, W - pad * 2); ctx.fillText(EMAIL_LINE, W / 2, y);
  ctx.fillStyle = "#444444";
  y += 64; fit(link, 400, 30, body, W - pad * 2); ctx.fillText(link, W / 2, y);
  return await new Promise<Blob>((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error("no image"))), "image/png"));
}

function loadImage(src: string) {
  return new Promise<HTMLImageElement>((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; });
}
