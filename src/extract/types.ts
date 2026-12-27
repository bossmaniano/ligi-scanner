import type { PixelRoi } from '../crop/types.js';

export const FULL_TIME_STAT_KEYS = [
  'possession',
  'totalShots',
  'shotsOnTarget',
  'fouls',
  'offsides',
  'cornerKicks',
  'freeKicks',
  'passes',
  'successfulPasses',
  'crosses',
  'interceptions',
  'tackles',
  'saves',
] as const;

export type FullTimeStatKey = (typeof FULL_TIME_STAT_KEYS)[number];

export type ScanStatus = 'ok' | 'needs_crop' | 'low_confidence' | 'failed' | 'needs_review';

export type Side = 'home' | 'away';

export interface BBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface RawTextItem {
  text: string;
  confidence: number | null;
  bbox: BBox | null;
}

export interface OcrBlock {
  id: string;
  text: string;
  confidence: number | null;
  bbox: BBox | null;
  lines: RawTextItem[];
}

export interface OcrResult {
  provider: string;
  blocks: OcrBlock[];
}

export interface OcrProvider {
  readonly name: string;
  recognize(imagePath: string): Promise<OcrResult>;
}

export type TeamStats = Record<FullTimeStatKey, number>;

export interface ParsedValues {
  homeStats: TeamStats;
  awayStats: TeamStats;
}

export interface AdvisoryFlag {
  code:
    | 'score_above_20'
    | 'shots_on_target_gt_shots'
    | 'possession_sum_far_from_100'
    | 'missing_stat'
    | 'suspicious_zero'
    | 'suspicious_high_value'
    | 'imbalanced_possession'
    | 'stat_pair_violation'
    | 'value_mismatch';
  severity: 'warning' | 'info';
  message: string;
  side?: Side;
  stat?: FullTimeStatKey;
  value?: number;
  expected?: number | null;
}

export interface Confidence {
  statsTable: number | null;
  overall: number | null;
}

export interface StatDisagreement {
  stat: FullTimeStatKey;
  side: Side;
  engineValues: Array<{ engine: string; value: number }>;
  chosenValue: number;
  reason: string;
}

export interface VerificationResult {
  verified: boolean;
  decision: 'approve' | 'reject' | 'needs_review';
  flags: AdvisoryFlag[];
  zeroStats: Array<{ stat: FullTimeStatKey; side: Side; value: number }>;
  abnormalStats: Array<{ stat: FullTimeStatKey; side: Side; value: number; reason: string }>;
  statDisagreements: StatDisagreement[];
  confidence: number | null;
}

export interface ScanMeta {
  cropBounds: {
    scoreBanner: { x: number; y: number; width: number; height: number; confidence: number | null } | null;
    statsTable: { x: number; y: number; width: number; height: number; confidence: number | null } | null;
    homeValues: { x: number; y: number; width: number; height: number; confidence: number | null } | null;
    awayValues: { x: number; y: number; width: number; height: number; confidence: number | null } | null;
  };
  cropApplied: boolean;
  imageWidth: number | null;
  imageHeight: number | null;
}

/**
 * Debug crop inspection payload, only attached when the caller requests it
 * (`debug: true` / `?debug=1`). Each entry holds the exact preprocessed
 * buffer that was fed to OCR (as a PNG data URL), the pixel + normalized
 * bounding box it came from, and the raw OCR text/confidence for that crop.
 */
export interface DebugCrop {
  bounds: PixelRoi;
  boundsNormalized: { x: number; y: number; width: number; height: number } | null;
  dataUrl: string; // data:image/png;base64,...
  size: number;
  ocrText: string;
  ocrConfidence: number | null;
}

export interface DebugInfo {
  scoreBanner: DebugCrop | null;
  tableCrop: DebugCrop | null;
  homeValues: DebugCrop | null;
  awayValues: DebugCrop | null;
  fallback: boolean;
  imageWidth: number | null;
  imageHeight: number | null;
}

export interface ScanResult {
  schemaVersion: 'fulltime-scan/1';
  contractVersion: '1.0';
  status: ScanStatus;
  imagePath: string;
  ocrProvider: string;
  homeStats: TeamStats;
  awayStats: TeamStats;
  // Ligi-aligned scanner draft fields (api.ts parseScannerDraft contract):
  score: { home: number | null; away: number | null };
  stats: TeamStats;
  missingKeys: string[];
  source: string;
  trustTier: string;
  proofRef: string | null;
  confidence: Confidence;
  meta: ScanMeta;
  debug: DebugInfo | null;
  advisories: AdvisoryFlag[];
  rawText: RawTextItem[];
  rawBlocks: OcrBlock[];
  errors: string[];
  scannedAt: string;
  verification: VerificationResult | null;
}
