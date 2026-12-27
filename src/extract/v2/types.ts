/** v2 pipeline contracts. Self-contained: does not touch ../types.ts or generated.ts. */

export interface Rgba { data: Uint8ClampedArray | Uint8Array; width: number; height: number }
/** Single 8-bit plane. The pipeline works on c = min(R,G), see mask.ts. */
export interface Plane { data: Uint8Array; width: number; height: number }
export interface Rect { x: number; y: number; w: number; h: number }

export interface ReferenceStrip {
  width: number; height: number;
  /** Row pitch (px) inside the stored strip. */
  pitch: number;
  /** Position of the layout origin (label-column centre, top of Possession row) inside the strip. */
  originX: number; originY: number;
  data: Uint8Array;
}

export interface Registration {
  ok: boolean;
  /** Normalised cross-correlation of the best match, -1..1. */
  score: number;
  /** Scale relative to the canonical 1280-wide frame. */
  scale: number;
  /** Layout origin in normalised-frame pixels. */
  originX: number; originY: number;
  /** Row pitch in normalised-frame pixels. */
  pitch: number;
  reason?: string;
}

export type Polarity = "light-on-dark" | "dark-on-light";
export type GlyphKind = "digit" | "percent";
export interface Glyph { kind: GlyphKind; rect: Rect; area: number }

export interface FieldSegmentation {
  rect: Rect;
  threshold: number;
  /** Separation between ink and background means (0..255). Low => ROI is empty/misplaced. */
  contrast: number;
  glyphs: Glyph[];
  issues: string[];
}

export type StatKey = "possession" | "shots" | "shotsOnTarget" | "passes" | "interceptions" | "saves";
export type Side = "home" | "away";


