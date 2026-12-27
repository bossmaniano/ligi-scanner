import type { FieldSegmentation, Glyph, Plane, Polarity, Rect } from "./types.js";

/** Otsu threshold over a 256-bin histogram. */
export function otsu(hist: Uint32Array): number {
  let total = 0, sumAll = 0;
  for (let i = 0; i < 256; i++) { total += hist[i]!; sumAll += i * hist[i]!; }
  let wB = 0, sumB = 0, best = -1, thr = 128;
  for (let t = 0; t < 256; t++) {
    wB += hist[t]!; if (wB === 0) continue;
    const wF = total - wB; if (wF === 0) break;
    sumB += t * hist[t]!;
    const mB = sumB / wB, mF = (sumAll - sumB) / wF, v = wB * wF * (mB - mF) * (mB - mF);
    if (v > best) { best = v; thr = t; }
  }
  return thr;
}

export interface Blob { x0: number; y0: number; x1: number; y1: number; area: number }

/** 8-connected components of a binary mask (iterative flood fill). */
export function components(mask: Uint8Array, w: number, h: number, minArea = 3): Blob[] {
  const seen = new Uint8Array(mask.length), stack = new Int32Array(mask.length), out: Blob[] = [];
  for (let s = 0; s < mask.length; s++) {
    if (!mask[s] || seen[s]) continue;
    let sp = 0, area = 0, x0 = w, y0 = h, x1 = 0, y1 = 0;
    stack[sp++] = s; seen[s] = 1;
    while (sp) {
      const i = stack[--sp]!, x = i % w, y = (i / w) | 0;
      area++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const n = ny * w + nx;
        if (mask[n] && !seen[n]) { seen[n] = 1; stack[sp++] = n; }
      }
    }
    if (area >= minArea) out.push({ x0, y0, x1, y1, area });
  }
  return out;
}

/** Binary ink mask for an ROI. light-on-dark: stats text (c~250 on navy c~0). dark-on-light: score digits (c~5 on yellow c~224). */
export function inkMask(plane: Plane, roi: Rect, polarity: Polarity, minContrast = 90) {
  const x0 = Math.max(0, Math.round(roi.x)), y0 = Math.max(0, Math.round(roi.y));
  const w = Math.min(plane.width, Math.round(roi.x + roi.w)) - x0, h = Math.min(plane.height, Math.round(roi.y + roi.h)) - y0;
  if (w < 4 || h < 4) return { mask: new Uint8Array(0), w: 0, h: 0, x0, y0, threshold: 0, contrast: 0 };
  const hist = new Uint32Array(256);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) hist[plane.data[(y0 + y) * plane.width + x0 + x]!]!++;
  const thr = otsu(hist);
  let sLo = 0, nLo = 0, sHi = 0, nHi = 0;
  for (let i = 0; i < 256; i++) { if (i <= thr) { sLo += i * hist[i]!; nLo += hist[i]!; } else { sHi += i * hist[i]!; nHi += hist[i]!; } }
  const contrast = nLo && nHi ? sHi / nHi - sLo / nLo : 0;
  const mask = new Uint8Array(w * h);
  if (contrast >= minContrast)
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const v = plane.data[(y0 + y) * plane.width + x0 + x]!;
      mask[y * w + x] = (polarity === "light-on-dark" ? v > thr : v <= thr) ? 1 : 0;
    }
  return { mask, w, h, x0, y0, threshold: thr, contrast };
}

/**
 * ROI -> glyphs. Blobs whose x-ranges overlap are merged (the '%' is circle + slash + circle),
 * blobs touching the ROI border are dropped (rules, pill edge, neighbours), tiny specks are dropped.
 */
export function segmentField(plane: Plane, roi: Rect, polarity: Polarity, pitch: number, expectPercent = false): FieldSegmentation {
  const m = inkMask(plane, roi, polarity), issues: string[] = [];
  const base = { rect: roi, threshold: m.threshold, contrast: m.contrast };
  if (m.w === 0) return { ...base, glyphs: [], issues: ["roi outside frame"] };
  if (m.contrast < 90) return { ...base, glyphs: [], issues: ["low contrast: roi empty or misplaced"] };
  const minArea = Math.max(3, (pitch * pitch) * 0.004);
  let blobs = components(m.mask, m.w, m.h, minArea).filter((b) => !(b.x0 === 0 || b.y0 === 0 || b.x1 === m.w - 1 || b.y1 === m.h - 1));
  if (blobs.length === 0) return { ...base, glyphs: [], issues: ["no ink blobs"] };
  const maxH = Math.max(...blobs.map((b) => b.y1 - b.y0 + 1));
  blobs = blobs.filter((b) => b.y1 - b.y0 + 1 >= maxH * 0.3 || b.area >= minArea * 4).sort((a, b) => a.x0 - b.x0);
  const merged: Blob[] = [];
  for (const b of blobs) {
    const last = merged[merged.length - 1];
    if (last && b.x0 <= last.x1) { last.x1 = Math.max(last.x1, b.x1); last.y0 = Math.min(last.y0, b.y0); last.y1 = Math.max(last.y1, b.y1); last.area += b.area; }
    else merged.push({ ...b });
  }
  const tall = merged.filter((b) => b.y1 - b.y0 + 1 >= maxH * 0.6);
  const glyphs: Glyph[] = [];
  const push = (kind: Glyph["kind"], x0: number, x1: number, b: Blob) =>
    glyphs.push({ kind, rect: { x: m.x0 + x0, y: m.y0 + b.y0, w: x1 - x0 + 1, h: b.y1 - b.y0 + 1 }, area: b.area });
  tall.forEach((b, idx) => {
    const h = b.y1 - b.y0 + 1;
    let x1 = b.x1;
    // '%' (w/h ~1.27 in the game font) is the trailing glyph of the possession field; blur may fuse it to the digits.
    if (expectPercent && idx === tall.length - 1 && b.x1 - b.x0 + 1 > h * 1.05) {
      const pw = Math.round(h * 1.27);
      push("percent", Math.max(b.x0, b.x1 - pw + 1), b.x1, b);
      x1 = b.x1 - pw;
      if (x1 - b.x0 + 1 < h * 0.3) return;
    }
    for (const [a, z] of splitByValleys(m.mask, m.w, b, b.x0, x1, h)) push("digit", a, z, b);
  });
  glyphs.sort((a, b) => a.rect.x - b.rect.x);
  return { ...base, glyphs, issues };
}

/** Split a fused run of digits at column-ink valleys. A single digit is ~0.67h wide, so only runs wider than ~0.95h are split. */
function splitByValleys(mask: Uint8Array, w: number, b: Blob, x0: number, x1: number, h: number): Array<[number, number]> {
  const width = x1 - x0 + 1;
  if (width <= h * 0.95) return [[x0, x1]];
  const cnt: number[] = [];
  for (let x = x0; x <= x1; x++) { let c = 0; for (let y = b.y0; y <= b.y1; y++) c += mask[y * w + x]!; cnt.push(c); }
  const peak = Math.max(...cnt), minPiece = Math.max(2, Math.round(h * 0.35));
  const cuts: number[] = [];
  for (let i = minPiece; i < width - minPiece; i++) {
    if (cnt[i]! <= peak * 0.45 && cnt[i]! <= cnt[i - 1]! && cnt[i]! <= cnt[i + 1]! && (cuts.length === 0 || i - cuts[cuts.length - 1]! >= minPiece)) cuts.push(i);
  }
  const out: Array<[number, number]> = []; let start = x0;
  for (const c of cuts) { out.push([start, x0 + c - 1]); start = x0 + c + 1; }
  out.push([start, x1]);
  return out;
}


