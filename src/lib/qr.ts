import qrcode from "qrcode-generator";

/** The dark squares of a QR code for `text`, row by row. Medium error correction: still scans when a bulletin is creased or smudged. */
export function qrMatrix(text: string): boolean[][] {
  const qr = qrcode(0, "M");
  qr.addData(text, "Byte");
  qr.make();
  const n = qr.getModuleCount();
  return Array.from({ length: n }, (_, r) => Array.from({ length: n }, (_, c) => qr.isDark(r, c)));
}

/** One SVG path that draws every dark square, in units of one square. */
export function qrPath(m: boolean[][], quiet = 4): string {
  let d = "";
  m.forEach((row, r) => row.forEach((dark, c) => { if (dark) d += `M${c + quiet} ${r + quiet}h1v1h-1z`; }));
  return d;
}

/** Draws the code onto a canvas: black squares on white, with the blank margin scanners need. */
export function drawQr(ctx: CanvasRenderingContext2D, m: boolean[][], x: number, y: number, size: number, quiet = 4) {
  const cells = m.length + quiet * 2;
  const s = size / cells;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(x, y, size, size);
  ctx.fillStyle = "#000000";
  m.forEach((row, r) => row.forEach((dark, c) => {
    // round out to whole pixels so neighbouring squares don't leave hairline gaps
    if (dark) {
      const x0 = Math.floor(x + (c + quiet) * s), y0 = Math.floor(y + (r + quiet) * s);
      ctx.fillRect(x0, y0, Math.ceil(x + (c + quiet + 1) * s) - x0, Math.ceil(y + (r + quiet + 1) * s) - y0);
    }
  }));
}
