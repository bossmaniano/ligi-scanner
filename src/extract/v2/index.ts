import { normalizeFrame } from "./image.js";
import { scoreRoi, statRoi, STAT_ORDER } from "./layout.js";
import { segmentField } from "./mask.js";
import { registerSummary, type RegisterOptions } from "./register.js";
import { REFERENCE_STRIP } from "./referenceStrip.js";
import type { FieldSegmentation, Plane, Registration, Rgba, Side, StatKey } from "./types.js";

export * from "./types.js";
export { normalizeFrame } from "./image.js";

export interface SegmentedScan {
  registration: Registration;
  plane: Plane;
  fields: Record<string, FieldSegmentation>; // "score.home", "possession.away", ...
}

/** Stage 1-3: normalise -> register -> mask/segment every ROI. Classification + validation plug in after this. */
export function segmentSummary(img: Rgba, regOpts?: RegisterOptions): SegmentedScan {
  const { plane } = normalizeFrame(img);
  const registration = registerSummary(plane, REFERENCE_STRIP, regOpts);
  const fields: Record<string, FieldSegmentation> = {};
  if (!registration.ok) return { registration, plane, fields };
  for (const side of ["home", "away"] as Side[]) {
    fields[`score.${side}`] = segmentField(plane, scoreRoi(registration, side), "dark-on-light", registration.pitch);
    for (const key of STAT_ORDER as StatKey[]) fields[`${key}.${side}`] = segmentField(plane, statRoi(registration, key, side), "light-on-dark", registration.pitch, key === "possession");
  }
  return { registration, plane, fields };
}


