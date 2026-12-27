import { resizePlane } from "./image.js";
import { CANON_PITCH } from "./layout.js";
import type { Plane, ReferenceStrip, Registration } from "./types.js";

export interface RegisterOptions {
  scaleMin?: number; scaleMax?: number; scaleStep?: number;
  /** Minimum NCC for a supported summary screen. Provisional: clean matches scored 0.88-0.94; recalibrate on raw fixtures. */
  minScore?: number;
}

interface Integral { sum: Float64Array; sq: Float64Array; w: number; h: number }

function downsample(p: Plane, f: number): Plane {
  return f === 1 ? p : resizePlane(p, Math.floor(p.width / f), Math.floor(p.height / f));
}
function integral(p: Plane): Integral {
  const w = p.width + 1, h = p.height + 1;
  const sum = new Float64Array(w * h), sq = new Float64Array(w * h);
  for (let y = 1; y < h; y++) {
    let rs = 0, rq = 0;
    for (let x = 1; x < w; x++) {
      const v = p.data[(y - 1) * p.width + (x - 1)]!;
      rs += v; rq += v * v;
      sum[y * w + x] = sum[(y - 1) * w + x]! + rs;
      sq[y * w + x] = sq[(y - 1) * w + x]! + rq;
    }
  }
  return { sum, sq, w: p.width, h: p.height };
}

interface Template { data: Float32Array; w: number; h: number; norm: number; ox: number; oy: number }
function makeTemplate(ref: ReferenceStrip, k: number): Template {
  const t = resizePlane({ data: ref.data, width: ref.width, height: ref.height }, ref.width * k, ref.height * k);
  let mean = 0; for (const v of t.data) mean += v; mean /= t.data.length;
  const d = new Float32Array(t.data.length); let n2 = 0;
  for (let i = 0; i < d.length; i++) { const v = t.data[i]! - mean; d[i] = v; n2 += v * v; }
  return { data: d, w: t.width, h: t.height, norm: Math.sqrt(n2), ox: ref.originX * k, oy: ref.originY * k };
}

interface Hit { score: number; x: number; y: number } // top-left of template in plane coords
function search(p: Plane, ig: Integral, t: Template, x0: number, x1: number, y0: number, y1: number, stride: number): Hit {
  let best: Hit = { score: -1, x: 0, y: 0 };
  if (t.norm < 1e-6) return best;
  const W1 = ig.w + 1, n = t.w * t.h;
  x0 = Math.max(0, x0); y0 = Math.max(0, y0);
  x1 = Math.min(p.width - t.w, x1); y1 = Math.min(p.height - t.h, y1);
  for (let y = y0; y <= y1; y += stride) for (let x = x0; x <= x1; x += stride) {
    const s = ig.sum[(y + t.h) * W1 + x + t.w]! - ig.sum[y * W1 + x + t.w]! - ig.sum[(y + t.h) * W1 + x]! + ig.sum[y * W1 + x]!;
    const q = ig.sq[(y + t.h) * W1 + x + t.w]! - ig.sq[y * W1 + x + t.w]! - ig.sq[(y + t.h) * W1 + x]! + ig.sq[y * W1 + x]!;
    const varW = q - (s * s) / n;
    if (varW < 1e-3) continue;
    let num = 0;
    for (let ty = 0; ty < t.h; ty++) {
      const po = (y + ty) * p.width + x, to = ty * t.w;
      for (let tx = 0; tx < t.w; tx++) num += p.data[po + tx]! * t.data[to + tx]!;
    }
    const sc = num / (Math.sqrt(varW) * t.norm);
    if (sc > best.score) best = { score: sc, x, y };
  }
  return best;
}

/** Coarse-to-fine NCC of the label-column reference against the normalised frame -> layout origin + pitch. */
export function registerSummary(frame: Plane, ref: ReferenceStrip, opt: RegisterOptions = {}): Registration {
  const { scaleMin = 0.7, scaleMax = 1.45, scaleStep = 1.07, minScore = 0.7 } = opt;
  const base = CANON_PITCH / ref.pitch;           // stored strip -> canonical px
  const levels = new Map<number, { p: Plane; ig: Integral }>();
  const level = (d: number) => { let l = levels.get(d); if (!l) { const p = downsample(frame, d); l = { p, ig: integral(p) }; levels.set(d, l); } return l; };

  // 1) coarse: whole frame, 1/4 resolution, stride 2
  let best = { score: -2, s: 1, x: 0, y: 0, t: null as Template | null, d: 4 };
  { const { p, ig } = level(4);
    for (let s = scaleMin; s <= scaleMax + 1e-9; s *= scaleStep) {
      const t = makeTemplate(ref, (s * base) / 4);
      if (t.w >= p.width || t.h >= p.height) continue;
      const h = search(p, ig, t, 0, p.width, 0, p.height, 2);
      if (h.score > best.score) best = { score: h.score, s, x: h.x, y: h.y, t, d: 4 };
    } }
  if (best.t === null) return fail(best.score, "frame too small for the reference strip");

  // 2) refine at 1/2 then 1/1 around the coarse hit
  let cx = (best.x + best.t!.ox) * 4, cy = (best.y + best.t!.oy) * 4, cs = best.s, score = best.score;
  for (const [d, rad, factors] of [[2, 10, [0.96, 1, 1.04]], [1, 3, [0.985, 1, 1.015]]] as const) {
    const { p, ig } = level(d);
    let lb = { score: -2, s: cs, cx, cy };
    for (const f of factors) {
      const s = cs * f, t = makeTemplate(ref, (s * base) / d);
      const gx = Math.round(cx / d - t.ox), gy = Math.round(cy / d - t.oy), r = Math.ceil(rad / d);
      const h = search(p, ig, t, gx - r, gx + r, gy - r, gy + r, 1);
      if (h.score > lb.score) lb = { score: h.score, s, cx: (h.x + t.ox) * d, cy: (h.y + t.oy) * d };
    }
    cx = lb.cx; cy = lb.cy; cs = lb.s; score = lb.score;
  }
  const pitch = CANON_PITCH * cs;
  const ok = score >= minScore;
  return { ok, score, scale: cs, originX: cx, originY: cy, pitch, reason: ok ? undefined : `registration score ${score.toFixed(2)} < ${minScore}: not a supported summary screen` };
}

function fail(score: number, reason: string): Registration {
  return { ok: false, score, scale: 1, originX: 0, originY: 0, pitch: CANON_PITCH, reason };
}


