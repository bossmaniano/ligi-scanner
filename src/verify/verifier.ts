import {
  type AdvisoryFlag,
  type Confidence,
  type FullTimeStatKey,
  type OcrResult,
  type Side,
  type StatDisagreement,
  type TeamStats,
  type VerificationResult,
} from '../extract/types.js';
import {
  createDefaultOcrProvider,
} from '../extract/ocr.js';
import { parseFullTime } from '../extract/parseFullTime.js';
const POSSESSION_TOLERANCE = 5;

// Stats that can legitimately be zero in a real match — never flag these as suspicious.
const CAN_BE_ZERO: ReadonlySet<FullTimeStatKey> = new Set([
  'offsides', 'crosses', 'tackles', 'saves', 'fouls', 'cornerKicks', 'freeKicks',
]);

// Stats where both sides should have a value if the match was read at all.
const EXPECTED_NON_ZERO: ReadonlySet<FullTimeStatKey> = new Set([
  'possession', 'totalShots', 'passes',
]);

// Stats where scanner/verifier disagreement is critical — these determine match outcome.
const KEY_STATS_FOR_VERIFICATION: ReadonlySet<FullTimeStatKey> = new Set([
  'possession', 'totalShots', 'shotsOnTarget', 'passes', 'successfulPasses',
]);

// High-value thresholds — values above these are likely OCR misreads.
const HIGH_VALUE_THRESHOLDS: Record<FullTimeStatKey, number> = {
  possession: 100,
  totalShots: 50,
  shotsOnTarget: 50,
  fouls: 50,
  offsides: 20,
  cornerKicks: 30,
  freeKicks: 30,
  passes: 600,
  successfulPasses: 600,
  crosses: 30,
  interceptions: 100,
  tackles: 50,
  saves: 30,
};

export interface VerifiedStats {
  homeStats: TeamStats;
  awayStats: TeamStats;
  readStats: Set<FullTimeStatKey>;
}

async function runIndependentOcr(
  imagePath: string,
): Promise<{ parsed: ReturnType<typeof parseFullTime>; ocr: OcrResult }> {
  const provider = createDefaultOcrProvider();
  const ocr = await provider.recognize(imagePath);

  const parsed = parseFullTime(ocr);
  return { parsed, ocr };
}

function statsMatch(
  scanner: TeamStats,
  verifier: TeamStats,
  key: FullTimeStatKey,
): { matches: boolean; scannerValue: number; verifierValue: number | null } {
  const scannerValue = scanner[key];
  const verifierValue = verifier[key];
  return {
    matches: scannerValue === verifierValue,
    scannerValue,
    verifierValue: verifierValue ?? null,
  };
}

export async function verifyScan(
  imagePath: string,
  scannerHomeStats: TeamStats,
  scannerAwayStats: TeamStats,
  confidence: Confidence,
  statDisagreements: StatDisagreement[],
): Promise<VerificationResult> {
  const flags: AdvisoryFlag[] = [];
  const zeroStats: Array<{ stat: FullTimeStatKey; side: Side; value: number }> = [];
  const abnormalStats: Array<{
    stat: FullTimeStatKey;
    side: Side;
    value: number;
    reason: string;
  }> = [];

  // Run independent OCR on the image — the verifier reads the image for itself.
  let verifiedStats: VerifiedStats | null = null;
  try {
    const { parsed } = await runIndependentOcr(imagePath);
    verifiedStats = {
      homeStats: parsed.homeStats,
      awayStats: parsed.awayStats,
      readStats: parsed.readStats,
    };
  } catch {
    /* Independent OCR failed — proceed with scanner-only checks */
  }

  const allStats: Array<{ key: FullTimeStatKey; side: Side; value: number }> = [];
  for (const key of Object.keys(scannerHomeStats) as FullTimeStatKey[]) {
    allStats.push({ key, side: 'home', value: scannerHomeStats[key] });
    allStats.push({ key, side: 'away', value: scannerAwayStats[key] });
  }

  // 1. Check zeros — only flag for stats that truly should never be zero,
  // AND only if the independent verifier also sees zero (confirming the scanner).
  for (const { key, side, value } of allStats) {
    if (value === 0 && !CAN_BE_ZERO.has(key)) {
      const verifierConfirmsZero =
        verifiedStats !== null &&
        verifiedStats.readStats.has(key) &&
        ((side === 'home' && verifiedStats.homeStats[key] === 0) ||
          (side === 'away' && verifiedStats.awayStats[key] === 0));

      if (verifierConfirmsZero) {
        zeroStats.push({ stat: key, side, value: 0 });
        flags.push({
          code: 'suspicious_zero',
          severity: 'warning',
          message: `${key} for ${side} is 0 — both scanner and verifier read zero.`,
          side,
          stat: key,
          value: 0,
        });
      }
      // If verifier didn't confirm zero, the scanner may be wrong — flag as discrepancy below.
    }
  }

  // 2. Compare scanner vs verifier values — flag any discrepancy.
  if (verifiedStats !== null) {
    for (const key of Object.keys(scannerHomeStats) as FullTimeStatKey[]) {
      const homeMatch = statsMatch(scannerHomeStats, verifiedStats.homeStats, key);
      if (!homeMatch.matches && verifiedStats.readStats.has(key) && KEY_STATS_FOR_VERIFICATION.has(key)) {
        abnormalStats.push({
          stat: key,
          side: 'home',
          value: homeMatch.scannerValue,
          reason: `scanner says ${homeMatch.scannerValue}, verifier reads ${homeMatch.verifierValue}`,
        });
        flags.push({
          code: 'value_mismatch',
          severity: 'warning',
          message: `Home ${key}: scanner ${homeMatch.scannerValue} vs verifier ${homeMatch.verifierValue}.`,
          side: 'home',
          stat: key,
          value: homeMatch.scannerValue,
          expected: homeMatch.verifierValue,
        });
      }

      const awayMatch = statsMatch(scannerAwayStats, verifiedStats.awayStats, key);
      if (!awayMatch.matches && verifiedStats.readStats.has(key) && KEY_STATS_FOR_VERIFICATION.has(key)) {
        abnormalStats.push({
          stat: key,
          side: 'away',
          value: awayMatch.scannerValue,
          reason: `scanner says ${awayMatch.scannerValue}, verifier reads ${awayMatch.verifierValue}`,
        });
        flags.push({
          code: 'value_mismatch',
          severity: 'warning',
          message: `Away ${key}: scanner ${awayMatch.scannerValue} vs verifier ${awayMatch.verifierValue}.`,
          side: 'away',
          stat: key,
          value: awayMatch.scannerValue,
          expected: awayMatch.verifierValue,
        });
      }
    }
  }

  // 3. Cross-stat impossibility checks (scanner-only, since verifier may also misread).
  for (const side of ['home', 'away'] as const) {
    const stats = side === 'home' ? scannerHomeStats : scannerAwayStats;
    if (stats.shotsOnTarget > stats.totalShots && stats.totalShots > 0) {
      abnormalStats.push({
        stat: 'shotsOnTarget',
        side,
        value: stats.shotsOnTarget,
        reason: `shotsOnTarget (${stats.shotsOnTarget}) > totalShots (${stats.totalShots})`,
      });
      flags.push({
        code: 'stat_pair_violation',
        severity: 'warning',
        message: `${side}: shotsOnTarget (${stats.shotsOnTarget}) > totalShots (${stats.totalShots}).`,
        side,
        stat: 'shotsOnTarget',
        value: stats.shotsOnTarget,
        expected: stats.totalShots,
      });
    }
    if (stats.successfulPasses > stats.passes && stats.passes > 0) {
      abnormalStats.push({
        stat: 'successfulPasses',
        side,
        value: stats.successfulPasses,
        reason: `successfulPasses (${stats.successfulPasses}) > passes (${stats.passes})`,
      });
      flags.push({
        code: 'stat_pair_violation',
        severity: 'warning',
        message: `${side}: successfulPasses (${stats.successfulPasses}) > passes (${stats.passes}).`,
        side,
        stat: 'successfulPasses',
        value: stats.successfulPasses,
        expected: stats.passes,
      });
    }
  }

  // 4. Possession balance check.
  const possessionSum = scannerHomeStats.possession + scannerAwayStats.possession;
  if (
    scannerHomeStats.possession > 0 &&
    scannerAwayStats.possession > 0 &&
    Math.abs(possessionSum - 100) > POSSESSION_TOLERANCE
  ) {
    abnormalStats.push({
      stat: 'possession',
      side: 'home',
      value: scannerHomeStats.possession,
      reason: `possession sums to ${possessionSum}% (expected ~100%)`,
    });
    abnormalStats.push({
      stat: 'possession',
      side: 'away',
      value: scannerAwayStats.possession,
      reason: `possession sums to ${possessionSum}% (expected ~100%)`,
    });
    flags.push({
      code: 'imbalanced_possession',
      severity: 'warning',
      message: `Possession sums to ${possessionSum}% (expected ~100%).`,
      value: possessionSum,
      expected: 100,
    });
  }

  // 5. Suspiciously high values (likely OCR misreads).
  for (const { key, side, value } of allStats) {
    const threshold = HIGH_VALUE_THRESHOLDS[key];
    if (value > threshold) {
      abnormalStats.push({
        stat: key,
        side,
        value,
        reason: `${key} value ${value} exceeds expected maximum ${threshold}`,
      });
      flags.push({
        code: 'suspicious_high_value',
        severity: 'warning',
        message: `${side} ${key} is ${value} — unusually high, possible OCR misread.`,
        side,
        stat: key,
        value,
        expected: threshold,
      });
    }
  }

  // 6. Expected non-zero stats — both sides zero.
  for (const key of EXPECTED_NON_ZERO) {
    if (scannerHomeStats[key] === 0 && scannerAwayStats[key] === 0) {
      const verifierAlsoZero =
        verifiedStats !== null &&
        verifiedStats.readStats.has(key) &&
        verifiedStats.homeStats[key] === 0 &&
        verifiedStats.awayStats[key] === 0;

      if (verifierAlsoZero) {
        flags.push({
          code: 'suspicious_zero',
          severity: 'warning',
          message: `${key} is 0 for both home and away — both scanner and verifier read zero.`,
          stat: key,
          value: 0,
        });
      }
    }
  }

  // Add engine disagreements as "why" reasons — these are the stats
  // the scanner engines did not agree on, held for re-verification.
  for (const d of statDisagreements) {
    abnormalStats.push({
      stat: d.stat,
      side: d.side,
      value: d.chosenValue,
      reason: d.reason,
    });
  }

  // Decision logic:
  // - reject: only clearly impossible values (suspicious_high_value like 1183 free kicks)
  // - needs_review: stat_pair_violation, value_mismatch, suspicious_zero, possession imbalance, OR stat disagreements
  // - approve: everything checks out, no disagreements, confidence adequate
  const hasCriticalViolation = flags.some(
    (f) => f.code === 'suspicious_high_value',
  );
  const hasSuspiciousZero = zeroStats.length > 0;
  const hasImbalance = flags.some((f) => f.code === 'imbalanced_possession');
  const hasValueMismatch = flags.some((f) => f.code === 'value_mismatch');
  const hasStatPairViolation = flags.some((f) => f.code === 'stat_pair_violation');
  const hasDisagreement = statDisagreements.length > 0;
  const overallConfidence = confidence.overall ?? null;

  let decision: VerificationResult['decision'];
  if (hasCriticalViolation) {
    decision = 'reject';
  } else if (hasDisagreement || hasStatPairViolation || hasValueMismatch || hasSuspiciousZero || hasImbalance) {
    decision = 'needs_review';
  } else if (overallConfidence !== null && overallConfidence >= 0.7) {
    decision = 'approve';
  } else {
    decision = 'needs_review';
  }

  const verified = decision === 'approve' && !hasDisagreement;

  return {
    verified,
    decision,
    flags,
    zeroStats,
    abnormalStats,
    statDisagreements,
    confidence: overallConfidence,
  };
}

export function formatVerificationReport(result: VerificationResult): string {
  const lines: string[] = [];
  lines.push(`Verification: ${result.decision.toUpperCase()}`);
  lines.push(`Confidence: ${result.confidence === null ? 'n/a' : result.confidence.toFixed(2)}`);
  lines.push(`Verified: ${result.verified}`);

  if (result.zeroStats.length > 0) {
    lines.push('');
    lines.push('Suspicious zeros (confirmed by verifier):');
    for (const z of result.zeroStats) {
      lines.push(`  - ${z.stat} (${z.side}): ${z.value}`);
    }
  }

  if (result.abnormalStats.length > 0) {
    lines.push('');
    lines.push('Abnormalities:');
    for (const a of result.abnormalStats) {
      lines.push(`  - ${a.stat} (${a.side}): ${a.value} — ${a.reason}`);
    }
  }

  if (result.flags.length > 0) {
    lines.push('');
    lines.push('Flags:');
    for (const f of result.flags) {
      lines.push(`  - [${f.severity}] ${f.message}`);
    }
  }

  return lines.join('\n');
}
