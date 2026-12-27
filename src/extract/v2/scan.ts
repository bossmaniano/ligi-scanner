import { readNumber } from "./classify.js";
import { segmentSummary } from "./index.js";
import { GLYPH_TEMPLATES } from "./glyphTemplates.js";
import { validate } from "./validate.js";
import type { Rgba, Registration, Polarity } from "./types.js";
import type { RegisterOptions } from "./register.js";

export interface ScanResult {
  status: "accepted" | "review" | "rejected";
  registration: Registration;
  values: Record<string, number | null>;
  confidence: Record<string, number>;
  issues: string[];
}
/** A field is auto-accepted only above this joint-selected probability. Provisional: calibrate on more fixtures. */
export const ACCEPT_P = 0.5;

export function scanSummary(img: Rgba, regOpts?: RegisterOptions): ScanResult {
  const seg = segmentSummary(img, regOpts);
  if (!seg.registration.ok) return { status: "rejected", registration: seg.registration, values: {}, confidence: {}, issues: [seg.registration.reason ?? "not a supported summary screen"] };
  const reads: Record<string, ReturnType<typeof readNumber>> = {}, issues: string[] = [];
  for (const [name, f] of Object.entries(seg.fields)) {
    const pol: Polarity = name.startsWith("score.") ? "dark-on-light" : "light-on-dark";
    reads[name] = readNumber(seg.plane, f.glyphs, pol, GLYPH_TEMPLATES);
    for (const i of f.issues) issues.push(`${name}: ${i}`);
  }
  const v = validate(Object.fromEntries(Object.entries(reads).map(([k, r]) => [k, r?.candidates ?? null])));
  const weak = Object.entries(v.confidence).filter(([, p]) => p < ACCEPT_P).map(([k]) => k);
  const missing = Object.values(v.values).some((x) => x === null);
  const all = [...issues, ...v.issues, ...weak.map((k) => `low confidence: ${k}`)];
  return { status: missing ? "review" : all.length ? "review" : "accepted", registration: seg.registration, values: v.values, confidence: v.confidence, issues: all };
}


