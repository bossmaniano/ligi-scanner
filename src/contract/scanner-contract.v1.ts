import type {
  AdvisoryFlag,
  Confidence,
  DebugInfo,
  FullTimeStatKey,
  ScanStatus,
  TeamStats,
} from '../extract/types.js';

/**
 * Frozen v1 wire contract for scanner draft responses.
 *
 * This is the canonical API shape emitted by the lab scanner (`:4000`)
 * and consumed by Ligi's Dual Sign-Off flow. It is intentionally narrower
 * than the internal `ScanResult`: it exposes only fields that are safe to
 * send over the wire, with explicit nullability for scores and an optional
 * debug payload that is included only when the caller requests it.
 *
 * Contract version: 1.0
 * Orientation: left column = home, right column = away (strict geometry,
 * no silent side-swaps).
 */
export const CONTRACT_VERSION = '1.0' as const;
export const ORIENTATION = 'left_home_right_away' as const;

export interface ScannerDraftResponse {
  contractVersion: typeof CONTRACT_VERSION;
  orientation: typeof ORIENTATION;
  status: ScanStatus;
  homeScore: number | null;
  awayScore: number | null;
  homeStats: TeamStats;
  awayStats: TeamStats;
  missingKeys: FullTimeStatKey[];
  confidence: Confidence;
  advisories: AdvisoryFlag[];
  debug: DebugInfo | null;
  scannedAt: string;
  errors: string[];
}

/**
 * Map an internal `ScanResult` to the frozen v1 wire contract.
 * Missing stat values default to 0 (never undefined / null).
 * Scores are nullable — only the score banner and impossible stat pairs
 * emit advisory flags; stats are never null-clobbered.
 */
export function mapScanResultToContract(
  result: { status: ScanStatus; homeStats: TeamStats; awayStats: TeamStats; confidence: Confidence; advisories: AdvisoryFlag[]; debug: DebugInfo | null; scannedAt: string; errors: string[]; homeScore?: number | null; awayScore?: number | null; },
): ScannerDraftResponse {
  return {
    contractVersion: CONTRACT_VERSION,
    orientation: ORIENTATION,
    status: result.status,
    homeScore: result.homeScore ?? null,
    awayScore: result.awayScore ?? null,
    homeStats: result.homeStats,
    awayStats: result.awayStats,
    missingKeys: result.advisories
      .filter((a): a is AdvisoryFlag & { stat: FullTimeStatKey } => a.code === 'missing_stat' && a.stat !== undefined)
      .map((a) => a.stat)
      .filter((k, i, arr) => arr.indexOf(k) === i),
    confidence: result.confidence,
    advisories: result.advisories,
    debug: result.debug,
    scannedAt: result.scannedAt,
    errors: result.errors,
  };
}
