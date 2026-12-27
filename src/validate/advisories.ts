import {
  type AdvisoryFlag,
} from '../extract/types.js';
import type { ParsedFullTime } from '../extract/parseFullTime.js';

export function buildAdvisories(parsed: ParsedFullTime): AdvisoryFlag[] {
  const flags: AdvisoryFlag[] = [];

  for (const key of parsed.missingStats) {
    flags.push({
      code: 'missing_stat',
      severity: 'warning',
      message: `Missing stat row for ${key} (home and away). Consider re-scanning the image.`,
      stat: key,
    });
  }

  return flags;
}
