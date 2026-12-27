import type { Rect, Registration, Side, StatKey } from "./types.js";

/** Row pitch (px) of the summary table in the canonical 1280-wide frame. */
export const CANON_PITCH = 26;

/**
 * All geometry is in PITCH UNITS (p) relative to an origin O:
 *   O.x = centre of the label column (== centre between the two score pills)
 *   O.y = top edge of the Possession row (bottom edge of the yellow 'Full Time' bar)
 * Measured on a 506x490 crop (pitch 31.45 px): number columns at +-5.9p, pills at +-1.76p,
 * score digits span y -2.37p..-1.51p, row text spans +0.12p..+0.88p of each row.
 */
export const ROW_INDEX: Record<StatKey, number> = { possession: 0, shots: 1, shotsOnTarget: 2, passes: 7, interceptions: 10, saves: 12 };
export const STAT_ORDER = Object.keys(ROW_INDEX) as StatKey[];

export const LAYOUT = {
  numberCenterX: 5.9, numberHalfW: 1.15, rowInsetTop: 0.12, rowInsetBottom: 0.88,
  /** Inset INSIDE the pill so the navy border never enters the ROI (it would form a border-touching blob). */
  scoreInner: 1.0, scoreOuter: 2.5, scoreTop: -2.85, scoreBottom: -1.15,
} as const;

function rect(reg: Registration, x0p: number, y0p: number, x1p: number, y1p: number): Rect {
  return { x: reg.originX + x0p * reg.pitch, y: reg.originY + y0p * reg.pitch, w: (x1p - x0p) * reg.pitch, h: (y1p - y0p) * reg.pitch };
}
export function statRoi(reg: Registration, key: StatKey, side: Side): Rect {
  const r = ROW_INDEX[key], c = side === "home" ? -LAYOUT.numberCenterX : LAYOUT.numberCenterX;
  return rect(reg, c - LAYOUT.numberHalfW, r + LAYOUT.rowInsetTop, c + LAYOUT.numberHalfW, r + LAYOUT.rowInsetBottom);
}
export function scoreRoi(reg: Registration, side: Side): Rect {
  return side === "home"
    ? rect(reg, -LAYOUT.scoreOuter, LAYOUT.scoreTop, -LAYOUT.scoreInner, LAYOUT.scoreBottom)
    : rect(reg, LAYOUT.scoreInner, LAYOUT.scoreTop, LAYOUT.scoreOuter, LAYOUT.scoreBottom);
}


