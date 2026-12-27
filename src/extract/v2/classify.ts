import { resizePlane } from "./image.js";
import type { Glyph, Plane, Polarity } from "./types.js";

export const GLYPH_W = 12, GLYPH_H = 18;
export interface Sample { digit: number; vec: Float32Array }
export interface Candidate { value: number; p: number }
export interface NumberRead { candidates: Candidate[]; /** per-digit best probability, for diagnostics */ digitP: number[] }

/** Glyph crop -> fixed-size vector with ink = high, contrast-stretched. Aspect ratio is appended (separates 1 from 0/8/etc). */
export function glyphVector(plane: Plane, g: Glyph, polarity: Polarity): Float32Array {
  const pad = 1, x0 = Math.max(0, g.rect.x - pad), y0 = Math.max(0, g.rect.y - pad);
  const w = Math.min(plane.width - x0, g.rect.w + 2 * pad), h = Math.min(plane.height - y0, g.rect.h + 2 * pad);
  const crop = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const v = plane.data[(y0 + y) * plane.width + x0 + x]!;
    crop[y * w + x] = polarity === "dark-on-light" ? 255 - v : v;
  }
  const r = resizePlane({ data: crop, width: w, height: h }, GLYPH_W, GLYPH_H);
  let lo = 255, hi = 0; for (const v of r.data) { if (v < lo) lo = v; if (v > hi) hi = v; }
  const out = new Float32Array(GLYPH_W * GLYPH_H + 1), span = Math.max(1, hi - lo);
  for (let i = 0; i < r.data.length; i++) out[i] = (r.data[i]! - lo) / span;
  out[out.length - 1] = Math.min(1.5, g.rect.w / g.rect.h) * 3; // aspect feature, weighted
  return out;
}

function dist(a: Float32Array, b: Float32Array): number { let s = 0; for (let i = 0; i < a.length; i++) { const d = a[i]! - b[i]!; s += d * d; } return Math.sqrt(s); }

/** Per-digit class probabilities by softmax over negative nearest-neighbour distance per class. */
export function classifyDigit(vec: Float32Array, samples: Sample[], tau = 0.9): Float32Array {
  const best = new Float32Array(10).fill(Infinity);
  for (const s of samples) { const d = dist(vec, s.vec); if (d < best[s.digit]!) best[s.digit] = d; }
  const p = new Float32Array(10); let z = 0;
  for (let k = 0; k < 10; k++) { p[k] = Number.isFinite(best[k]!) ? Math.exp(-best[k]! / tau) : 0; z += p[k]!; }
  for (let k = 0; k < 10; k++) p[k] = z > 0 ? p[k]! / z : 0;
  return p;
}

/** Digit glyphs of one field -> ranked integer candidates (beam over each digit's top-3). Percent glyphs are ignored. */
export function readNumber(plane: Plane, glyphs: Glyph[], polarity: Polarity, samples: Sample[], topK = 5): NumberRead | null {
  const digits = glyphs.filter((g) => g.kind === "digit");
  if (digits.length === 0 || samples.length === 0) return null;
  let beam: Array<{ s: string; p: number }> = [{ s: "", p: 1 }]; const digitP: number[] = [];
  for (const g of digits) {
    const p = classifyDigit(glyphVector(plane, g, polarity), samples);
    const order = [...p.keys()].sort((a, b) => p[b]! - p[a]!).slice(0, 3);
    digitP.push(p[order[0]!]!);
    beam = beam.flatMap((b) => order.map((d) => ({ s: b.s + d, p: b.p * p[d]! }))).sort((a, b) => b.p - a.p).slice(0, 12);
  }
  return { candidates: beam.slice(0, topK).map((b) => ({ value: Number(b.s), p: b.p })), digitP };
}


