import type { Glyph, StatKey } from "../types";

/** One fixture = NAME.png + NAME.json next to each other in eval/fixtures/. */
export interface Truth {
  id: string;
  /** Where the image came from. Only 'raw-capture' fixtures count toward the accuracy gate. */
  quality: "raw-capture" | "debug-ui-crop";
  source: "phone" | "console-capture" | "stream-frame" | "pc-screenshot" | "debug-ui";
  score: [number, number];
  stats: Record<StatKey, [number, number]>;
  notes?: string;
}

/** Expected glyph pattern for a value, e.g. 55 on possession -> "dd%". */
export function expectedPattern(value: number, percent: boolean): string {
  return "d".repeat(String(value).length) + (percent ? "%" : "");
}
export function patternOf(glyphs: Glyph[]): string {
  return glyphs.map((g) => (g.kind === "percent" ? "%" : "d")).join("");
}

/** Plug a classifier in later: crops in, candidate list out. The eval prints value accuracy once one is supplied. */
export type FieldReader = (glyphs: Glyph[], plane: import("../types").Plane) => number | null;
