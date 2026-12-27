import type { Plane, Rect, Rgba } from "./types.js";

export const CANON_W = 1280;

/** c = min(R,G). Navy (0,0,96)->0, yellow (224,224,0)->224, yellow-ish text (250,250,100)->250,
 *  navy ink on yellow (5,5,62)->5, pink crest (R high, G low)->low. One bimodal channel for the whole UI. */
export function toPlane(img: Rgba, r: Rect = { x: 0, y: 0, w: img.width, h: img.height }): Plane {
  const out = new Uint8Array(r.w * r.h);
  for (let y = 0; y < r.h; y++) {
    let s = ((r.y + y) * img.width + r.x) * 4;
    for (let x = 0; x < r.w; x++, s += 4) {
      const R = img.data[s]!, G = img.data[s + 1]!;
      out[y * r.w + x] = R < G ? R : G;
    }
  }
  return { data: out, width: r.w, height: r.h };
}

/** Strip near-black letterbox bars. Navy (max channel ~96) is NOT a bar; true bars have max(R,G,B) < 24. */
export function findContentBounds(img: Rgba, maxTrimFrac = 0.35): Rect {
  const { width: W, height: H, data } = img;
  const dark = (x: number, y: number) => {
    const i = (y * W + x) * 4;
    return Math.max(data[i]!, data[i + 1]!, data[i + 2]!) < 24;
  };
  const rowBar = (y: number, x0: number, x1: number) => { let n = 0; for (let x = x0; x < x1; x += 2) if (dark(x, y)) n++; return n >= 0.985 * Math.ceil((x1 - x0) / 2); };
  const colBar = (x: number, y0: number, y1: number) => { let n = 0; for (let y = y0; y < y1; y += 2) if (dark(x, y)) n++; return n >= 0.985 * Math.ceil((y1 - y0) / 2); };
  let top = 0, bottom = H, left = 0, right = W;
  while (top < H * maxTrimFrac && rowBar(top, 0, W)) top++;
  while (H - bottom < H * maxTrimFrac && bottom > top + 1 && rowBar(bottom - 1, 0, W)) bottom--;
  while (left < W * maxTrimFrac && colBar(left, top, bottom)) left++;
  while (W - right < W * maxTrimFrac && right > left + 1 && colBar(right - 1, top, bottom)) right--;
  return { x: left, y: top, w: right - left, h: bottom - top };
}

/** Area-coverage separable resize (good for both shrink and modest enlarge). */
export function resizePlane(p: Plane, nw: number, nh: number): Plane {
  nw = Math.max(1, Math.round(nw)); nh = Math.max(1, Math.round(nh));
  if (nw === p.width && nh === p.height) return p;
  const tmp = new Float32Array(nw * p.height);
  const sx = p.width / nw;
  for (let x = 0; x < nw; x++) {
    const a = x * sx, b = (x + 1) * sx;
    const i0 = Math.floor(a), i1 = Math.min(p.width, Math.ceil(b));
    for (let y = 0; y < p.height; y++) {
      let s = 0, wsum = 0;
      for (let i = i0; i < i1; i++) { const w = Math.min(i + 1, b) - Math.max(i, a); s += w * p.data[y * p.width + i]!; wsum += w; }
      tmp[y * nw + x] = s / wsum;
    }
  }
  const out = new Uint8Array(nw * nh);
  const sy = p.height / nh;
  for (let y = 0; y < nh; y++) {
    const a = y * sy, b = (y + sy);
    const j0 = Math.floor(a), j1 = Math.min(p.height, Math.ceil(b));
    for (let x = 0; x < nw; x++) {
      let s = 0, wsum = 0;
      for (let j = j0; j < j1; j++) { const w = Math.min(j + 1, b) - Math.max(j, a); s += w * tmp[j * nw + x]!; wsum += w; }
      out[y * nw + x] = Math.round(s / wsum);
    }
  }
  return { data: out, width: nw, height: nh };
}

export interface NormalizedFrame { plane: Plane; bounds: Rect; scale: number }

/** RGBA -> letterbox-free c-plane resampled to CANON_W wide. All later coordinates live in this frame. */
export function normalizeFrame(img: Rgba): NormalizedFrame {
  const bounds = findContentBounds(img);
  const plane = toPlane(img, bounds);
  const scale = CANON_W / bounds.w;
  return { plane: resizePlane(plane, CANON_W, bounds.h * scale), bounds, scale };
}


