import sharp from 'sharp';
import {
  type AdvisoryFlag,
  type Confidence,
  type DebugCrop,
  type DebugInfo,
  type OcrBlock,
  type OcrProvider,
  type OcrResult,
  type RawTextItem,
  type ScanMeta,
  type ScanResult,
  type ScanStatus,
  FULL_TIME_STAT_KEYS,
  type FullTimeStatKey,
  type Side,
  type StatDisagreement,
  type TeamStats,
} from './types.js';
import {
  createDefaultOcrProvider,
  recognizeBuffer,
  recognizeWithConfig,
  type OcrConfig,
} from './ocr.js';
import { TABLE_OCR_CONFIG } from '../crop/types.js';
import type { CropBounds, CropResult, PixelRoi } from '../crop/types.js';
import { flattenRawText, parseFullTime } from './parseFullTime.js';
import { buildAdvisories } from '../validate/advisories.js';
import { verifyScan } from '../verify/verifier.js';
import { detectRoi, hasUsableRoi } from '../crop/detectRoi.js';
import { cropRegions, cropRegionsMultiThreshold, cropRegionsContrastGrain } from '../crop/crop.js';
import { scanImageV2 } from './v2/scanFromFile.js';

export interface ScanOptions {
  ocrProvider?: OcrProvider;
  forceFullImage?: boolean;
  minStatsForOk?: number;
  preferV2?: boolean;
  debug?: boolean;
}

type EngineName = 'tesseract-default' | 'tesseract-bw' | 'tesseract-contrast_grain' | 'tesseract-vote';

function emptyTeamStats(): TeamStats {
  const stats: Partial<TeamStats> = {};
  for (const key of FULL_TIME_STAT_KEYS) stats[key] = 0;
  return stats as TeamStats;
}

function averageConfidence(values: ReadonlyArray<number>): number | null {
  if (values.length === 0) return null;
  let sum = 0;
  for (const value of values) sum += value;
  return sum / values.length;
}

function buildBase(imagePath: string): Omit<ScanResult, 'status' | 'scannedAt'> {
  return {
    schemaVersion: 'fulltime-scan/1',
    contractVersion: '1.0',
    imagePath,
    ocrProvider: 'tesseract-cli',
    homeStats: emptyTeamStats(),
    awayStats: emptyTeamStats(),
    confidence: { statsTable: null, overall: null },
    meta: {
      cropBounds: {
        scoreBanner: null,
        statsTable: null,
        homeValues: null,
        awayValues: null,
      },
      cropApplied: false,
      imageWidth: null,
      imageHeight: null,
    },
    advisories: [],
    rawText: [],
    rawBlocks: [],
    errors: [],
    verification: null,
    debug: null,
  };
}

function buildMeta(
  bounds: CropBounds,
  cropApplied: boolean,
): ScanMeta {
  return {
    cropBounds: {
      scoreBanner: bounds.scoreBanner !== null
        ? { x: bounds.scoreBanner.x, y: bounds.scoreBanner.y, width: bounds.scoreBanner.width, height: bounds.scoreBanner.height, confidence: bounds.scoreBanner.confidence }
        : null,
      statsTable: bounds.statsTable !== null
        ? { x: bounds.statsTable.x, y: bounds.statsTable.y, width: bounds.statsTable.width, height: bounds.statsTable.height, confidence: bounds.statsTable.confidence }
        : null,
      homeValues: bounds.homeValues !== null
        ? { x: bounds.homeValues.x, y: bounds.homeValues.y, width: bounds.homeValues.width, height: bounds.homeValues.height, confidence: bounds.homeValues.confidence }
        : null,
      awayValues: bounds.awayValues !== null
        ? { x: bounds.awayValues.x, y: bounds.awayValues.y, width: bounds.awayValues.width, height: bounds.awayValues.height, confidence: bounds.awayValues.confidence }
        : null,
    },
    cropApplied,
    imageWidth: null,
    imageHeight: null,
  };
}

async function doFullImageOcr(
  provider: OcrProvider,
  imagePath: string,
): Promise<OcrResult> {
  const psm3Ocr = await provider.recognize(imagePath);

  try {
    const psm6Config: OcrConfig = { psm: 6, oem: 3, upscale: 2, contrast: 1.2 };
    const psm6Ocr = await recognizeWithConfig(provider, imagePath, psm6Config);
    psm3Ocr.blocks.push(...psm6Ocr.blocks);
  } catch {
    // PSM 6 pass failed; continue with PSM 3 only
  }

  try {
    const psm11Config: OcrConfig = { psm: 11, oem: 3, upscale: 3, contrast: 1.5 };
    const psm11Ocr = await recognizeWithConfig(provider, imagePath, psm11Config);
    psm3Ocr.blocks.push(...psm11Ocr.blocks);
  } catch {
    // PSM 11 pass failed; continue with PSM 3+6 only
  }

  return psm3Ocr;
}

async function runOcrOnRegions(
  provider: OcrProvider,
  regions: { statsTable: CropResult[] | null; homeValues: CropResult[] | null; awayValues: CropResult[] | null } | null,
): Promise<RawTextItem[]> {
  const lines: RawTextItem[] = [];
  if (regions === null) return lines;

  const runOcrOnVariants = async (variants: CropResult[] | null) => {
    if (variants === null) return;
    for (const variant of variants) {
      if (variant.buffer === null) continue;
      try {
        const psm3Ocr = await recognizeBuffer(provider, variant.buffer, TABLE_OCR_CONFIG);
        lines.push(...flattenRawText(psm3Ocr.blocks));
      } catch {
        /* variant PSM 3 OCR failed */
      }
      try {
        const psm6Config: OcrConfig = { psm: 6, oem: 3, upscale: 2, contrast: 1.2 };
        const psm6Ocr = await recognizeBuffer(provider, variant.buffer, psm6Config);
        lines.push(...flattenRawText(psm6Ocr.blocks));
      } catch {
        /* variant PSM 6 OCR failed */
      }
    }
  };

  await runOcrOnVariants(regions.statsTable);
  await runOcrOnVariants(regions.homeValues);
  await runOcrOnVariants(regions.awayValues);

  return lines;
}

async function runOcrOnSingleRegions(
  provider: OcrProvider,
  regions: { statsTable: CropResult | null; homeValues: CropResult | null; awayValues: CropResult | null } | null,
): Promise<RawTextItem[]> {
  const lines: RawTextItem[] = [];
  if (regions === null) return lines;

  const runOcrOnRegion = async (region: CropResult | null) => {
    if (region === null || region.buffer === null) return;
    try {
      const psm3Ocr = await recognizeBuffer(provider, region.buffer, TABLE_OCR_CONFIG);
      lines.push(...flattenRawText(psm3Ocr.blocks));
    } catch {
      /* region PSM 3 OCR failed */
    }
    try {
      const psm6Config: OcrConfig = { psm: 6, oem: 3, upscale: 2, contrast: 1.2 };
      const psm6Ocr = await recognizeBuffer(provider, region.buffer, psm6Config);
      lines.push(...flattenRawText(psm6Ocr.blocks));
    } catch {
      /* region PSM 6 OCR failed */
    }
  };

  await runOcrOnRegion(regions.statsTable);
  await runOcrOnRegion(regions.homeValues);
  await runOcrOnRegion(regions.awayValues);

  return lines;
}

function mergeAndParse(
  fullLines: RawTextItem[],
  croppedLines: RawTextItem[],
): { parsed: ReturnType<typeof parseFullTime>; allLines: RawTextItem[] } {
  const allLines = [...fullLines, ...croppedLines];

  allLines.sort((a, b) => {
    const ay = a.bbox ? a.bbox.y : 0;
    const by = b.bbox ? b.bbox.y : 0;
    if (ay !== by) return ay - by;
    const ax = a.bbox ? a.bbox.x : 0;
    const bx = b.bbox ? b.bbox.x : 0;
    return ax - bx;
  });

  const mergedBlocks: OcrBlock[] = [
    {
      id: 'all-lines',
      text: allLines.map((l) => l.text).join(' '),
      confidence: null,
      bbox: null,
      lines: allLines,
    },
  ];

  const mergedOcr: OcrResult = { provider: 'tesseract-cli', blocks: mergedBlocks };
  const parsed = parseFullTime(mergedOcr);

  return { parsed, allLines };
}

async function buildFinalResult(
  base: Omit<ScanResult, 'status' | 'scannedAt'>,
  parsed: ReturnType<typeof parseFullTime>,
  engineName: EngineName,
  status: ScanStatus,
  bounds: CropBounds,
  cropApplied: boolean,
  allLines: RawTextItem[],
  now: string,
  imagePath: string,
  debug: DebugInfo | null,
  statDisagreements: StatDisagreement[],
  unresolvedAdvisories: AdvisoryFlag[],
): Promise<ScanResult> {
  // Advisories are recommendations only — never blocking.
  const advisories: AdvisoryFlag[] = unresolvedAdvisories;
  const overallConfidence = averageConfidence([parsed.confidence.overall].filter((c): c is number => c !== null));
  const verification = await verifyScan(imagePath, parsed.homeStats, parsed.awayStats, {
    statsTable: parsed.confidence.statsTable,
    overall: overallConfidence,
  }, statDisagreements);

  return {
    ...base,
    status,
    ocrProvider: engineName,
    homeStats: parsed.homeStats,
    awayStats: parsed.awayStats,
    // Ligi-aligned scanner draft fields (api.ts parseScannerDraft contract):
    // contractVersion is inherited from buildBase ('1.0').
    score: { home: null, away: null },
    stats: parsed.homeStats,
    missingKeys: parsed.missingStats,
    source: 'scanner_draft',
    trustTier: 'unverified',
    proofRef: null,
    confidence: {
      statsTable: parsed.confidence.statsTable,
      overall: overallConfidence,
    },
    meta: buildMeta(bounds, cropApplied),
    advisories,
    rawText: allLines,
    rawBlocks: [{ id: 'all-lines', text: allLines.map((l) => l.text).join(' '), confidence: null, bbox: null, lines: allLines }],
    errors: [],
    scannedAt: now,
    verification,
    debug,
  };
}

/**
 * Build the optional `debug` payload: the exact preprocessed crop buffers
 * (PNG data URLs) that the scanner feeds to OCR, with per-crop OCR text and
 * confidence, plus pixel and normalized bounding boxes.
 */
async function buildDebugCrop(
  provider: OcrProvider,
  buffer: Buffer | null,
  bounds: PixelRoi,
  imageWidth: number | null,
  imageHeight: number | null,
): Promise<DebugCrop | null> {
  if (buffer === null) return null;

  let ocrText = '';
  let ocrConfidence: number | null = null;
  try {
    const ocr = await recognizeBuffer(provider, buffer, TABLE_OCR_CONFIG);
    ocrText = ocr.blocks.map((block) => block.text).join('\n');
    const confidences = ocr.blocks
      .map((block) => block.confidence)
      .filter((confidence): confidence is number => confidence !== null);
    ocrConfidence =
      confidences.length > 0
        ? confidences.reduce((sum, confidence) => sum + confidence, 0) / confidences.length
        : null;
  } catch {
    /* per-crop OCR failed; keep text empty and confidence null */
  }

  return {
    bounds,
    boundsNormalized: normalizePixelRoi(bounds, imageWidth, imageHeight),
    dataUrl: `data:image/png;base64,${buffer.toString('base64')}`,
    size: buffer.length,
    ocrText,
    ocrConfidence,
  };
}

function normalizePixelRoi(
  bounds: PixelRoi,
  imageWidth: number | null,
  imageHeight: number | null,
): { x: number; y: number; width: number; height: number } | null {
  if (imageWidth === null || imageHeight === null || imageWidth <= 0 || imageHeight <= 0) {
    return null;
  }
  const clamp01 = (value: number): number => Math.max(0, Math.min(1, value));
  return {
    x: clamp01(bounds.x / imageWidth),
    y: clamp01(bounds.y / imageHeight),
    width: clamp01(bounds.width / imageWidth),
    height: clamp01(bounds.height / imageHeight),
  };
}

async function buildDebugInfo(
  imagePath: string,
  provider: OcrProvider,
  bounds: CropBounds,
  cropApplied: boolean,
  imageWidth: number | null,
  imageHeight: number | null,
): Promise<DebugInfo> {
  const regions = await cropRegions(imagePath, bounds);

  const debugRegion = async (
    region: CropResult | null,
    roi: PixelRoi | null,
  ): Promise<DebugCrop | null> => {
    if (region === null || roi === null) return null;
    return buildDebugCrop(provider, region.buffer, roi, imageWidth, imageHeight);
  };

  const [scoreBanner, tableCrop, homeValues, awayValues] = await Promise.all([
    debugRegion(regions.scoreBanner, bounds.scoreBanner),
    debugRegion(regions.statsTable, bounds.statsTable),
    debugRegion(regions.homeValues, bounds.homeValues),
    debugRegion(regions.awayValues, bounds.awayValues),
  ]);

  return {
    scoreBanner,
    tableCrop,
    homeValues,
    awayValues,
    fallback: !cropApplied,
    imageWidth,
    imageHeight,
  };
}

/**
 * Self-correction: retry reading a specific stat with a different OCR pipeline
 * when the engine's initial value was flagged by advisories or disagreements.
 * Returns { resolved: true } if the engine confirms its own value,
 * { newValue } if the engine corrected itself,
 * or { newValue: null, resolved: false } if still unresolved.
 */
async function retryStatOCR(
  imagePath: string,
  provider: OcrProvider,
  bounds: CropBounds,
  key: FullTimeStatKey,
  side: Side,
  currentValue: number,
): Promise<{ resolved: boolean; newValue: number | null }> {
  // Try PSM 6 on the full stats table crop with higher contrast.
  try {
    const psm6Config: OcrConfig = { psm: 6, oem: 3, upscale: 3, contrast: 1.5 };
    const statsTableCrop = bounds.statsTable;
    if (statsTableCrop !== null) {
      const pipeline = sharp(imagePath);
      const clampedRoi = {
        x: statsTableCrop.x,
        y: statsTableCrop.y,
        width: statsTableCrop.width,
        height: statsTableCrop.height,
        confidence: statsTableCrop.confidence,
      };
      const cropped = await pipeline
        .extract({
          left: clampedRoi.x,
          top: clampedRoi.y,
          width: clampedRoi.width,
          height: clampedRoi.height,
        })
        .resize({ width: clampedRoi.width * 4, height: clampedRoi.height * 4, withoutEnlargement: false })
        .grayscale()
        .normalize()
        .toBuffer();
      const ocr = await recognizeBuffer(provider, cropped, psm6Config);
      const lines = flattenRawText(ocr.blocks);
      const parsed = parseFullTime({ provider: 'tesseract-cli', blocks: [{ id: 'retry', text: lines.map((l) => l.text).join(' '), confidence: null, bbox: null, lines }] });
      const retriedValue = side === 'home' ? parsed.homeStats[key] : parsed.awayStats[key];
      if (retriedValue === currentValue) {
        return { resolved: true, newValue: currentValue };
      }
      if (retriedValue !== 0) {
        return { resolved: false, newValue: retriedValue };
      }
    }
  } catch {
    /* retry failed, continue */
  }

  // Try PSM 11 (sparse text) as a final attempt.
  try {
    const psm11Config: OcrConfig = { psm: 11, oem: 3, upscale: 4, contrast: 1.8 };
    const ocr = await recognizeWithConfig(provider, imagePath, psm11Config);
    const parsed = parseFullTime(ocr);
    const retriedValue = side === 'home' ? parsed.homeStats[key] : parsed.awayStats[key];
    if (retriedValue === currentValue) {
      return { resolved: true, newValue: currentValue };
    }
    if (retriedValue !== 0) {
      return { resolved: false, newValue: retriedValue };
    }
  } catch {
    /* retry failed */
  }

  return { resolved: false, newValue: null };
}

export async function scanImage(
  imagePath: string,
  options: ScanOptions = {},
): Promise<ScanResult> {
  const now = new Date().toISOString();
  const base = buildBase(imagePath);

  // Step 1: Try v2 registration-based pipeline first (experimental, disabled by default).
  let v2Result: Awaited<ReturnType<typeof scanImageV2>> | null = null;
  if (options.preferV2 === true) {
    try {
      v2Result = await scanImageV2(imagePath);
      base.ocrProvider = 'v2-registration';
    } catch {
      // v2 failed entirely, fall through to Tesseract engines
    }
  }

  if (v2Result && (v2Result.status === 'ok' || v2Result.status === 'low_confidence')) {
    const homeStats = v2Result.homeStats;
    const awayStats = v2Result.awayStats;
    const advisories: typeof base.advisories = [...v2Result.advisories];

    const v2ReadStats = new Set<string>([
      'possession', 'shots', 'shotsOnTarget', 'passes', 'interceptions', 'saves',
    ]);
    for (const key of FULL_TIME_STAT_KEYS) {
      if (!v2ReadStats.has(key)) {
        advisories.push({
          code: 'missing_stat',
          severity: 'warning',
          message: `Stat ${key} not read by v2 pipeline (defaulted to 0).`,
          stat: key,
        });
      }
    }

    const overallConfidence = v2Result.confidence.overall ?? null;
    const statsTableConfidence = v2Result.confidence.statsTable ?? null;

    const nonZeroCount = FULL_TIME_STAT_KEYS.filter(
      (k) => homeStats[k] !== 0 || awayStats[k] !== 0,
    ).length;

    const status = nonZeroCount === 0 ? 'needs_crop' : 'ok';

    const v2Confidence: Confidence = {
      statsTable: statsTableConfidence,
      overall: overallConfidence,
    };
    const verification = await verifyScan(imagePath, homeStats, awayStats, v2Confidence, []);

    return {
      ...base,
      status,
      homeStats,
      awayStats,
      // Ligi-aligned scanner draft fields (api.ts parseScannerDraft contract):
      // contractVersion is inherited from buildBase ('1.0').
      score: { home: null, away: null },
      stats: homeStats,
      missingKeys: [],
      source: 'scanner_draft',
      trustTier: 'unverified',
      proofRef: null,
      confidence: v2Confidence,
      meta: v2Result.meta,
      advisories,
      rawText: v2Result.rawText,
      rawBlocks: v2Result.rawBlocks,
      errors: v2Result.errors,
      scannedAt: now,
      verification,
      debug: null,
    };
  }

  // Step 2: Tesseract engines — try in sequence, first engine that reads any stats wins.
  const provider = options.ocrProvider ?? createDefaultOcrProvider();
  base.ocrProvider = provider.name;

  let fullOcr: OcrResult;
  try {
    fullOcr = await doFullImageOcr(provider, imagePath);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      ...base,
      status: 'failed' as ScanStatus,
      errors: [message],
      scannedAt: now,
      verification: null,
      debug: null,
    };
  }

  if (fullOcr.blocks.length === 0) {
    return {
      ...base,
      status: 'failed' as ScanStatus,
      errors: ['OCR returned no readable text.'],
      scannedAt: now,
      verification: null,
      debug: null,
    };
  }

  const fullLines = flattenRawText(fullOcr.blocks);

  const roiDetection = detectRoi({ blocks: fullOcr.blocks });
  const bounds = roiDetection.bounds;
  const cropApplied = hasUsableRoi(bounds) && !options.forceFullImage;

  // Optional debug payload: the exact preprocessed crops fed to OCR, with
  // per-crop OCR text/confidence and pixel + normalized bounding boxes.
  let debugInfo: DebugInfo | null = null;
  if (options.debug === true) {
    try {
      const metadata = await sharp(imagePath).metadata();
      debugInfo = await buildDebugInfo(
        imagePath,
        provider,
        bounds,
        cropApplied,
        metadata.width ?? null,
        metadata.height ?? null,
      );
    } catch {
      // Debug crop inspection failed; return the scan without a debug
      // payload rather than failing the whole request.
      debugInfo = null;
    }
  }

  // Run all three engines and pick the result with the most stats read.
  // Engine 1: default crop pipeline (grayscale + normalize)
  const engineResults: Array<{
    name: EngineName;
    parsed: ReturnType<typeof parseFullTime>;
    allLines: RawTextItem[];
  }> = [];

  // Engine 1: default
  let engine1Lines: RawTextItem[] = [];
  if (cropApplied) {
    try {
      const regions = await cropRegions(imagePath, bounds);
      // Only OCR the stats table crop for parsing — it contains merged
      // home+label+away lines that parseFullTime can split correctly.
      // Home/away value crops are computed for debug display only.
      engine1Lines = await runOcrOnSingleRegions(provider, {
        statsTable: regions.statsTable,
        homeValues: null,
        awayValues: null,
      });
    } catch {
      // cropping failed, engine 1 uses full image only
    }
  }
  engineResults.push({
    name: 'tesseract-default',
    ...mergeAndParse(fullLines, engine1Lines),
  });

  // Engine 2: black and white threshold pipeline
  let engine2Lines: RawTextItem[] = [];
  if (cropApplied) {
    try {
      const regions = await cropRegionsMultiThreshold(imagePath, bounds);
      engine2Lines = await runOcrOnRegions(provider, {
        statsTable: regions.statsTable,
        homeValues: null,
        awayValues: null,
      });
    } catch {
      // cropping failed, engine 2 uses full image only
    }
  }
  engineResults.push({
    name: 'tesseract-bw',
    ...mergeAndParse(fullLines, engine2Lines),
  });

  // Engine 3: contrast + grain enhancement pipeline
  let engine3Lines: RawTextItem[] = [];
  if (cropApplied) {
    try {
      const regions = await cropRegionsContrastGrain(imagePath, bounds);
      engine3Lines = await runOcrOnSingleRegions(provider, {
        statsTable: regions.statsTable,
        homeValues: null,
        awayValues: null,
      });
    } catch {
      // cropping failed, engine 3 uses full image only
    }
  }
  engineResults.push({
    name: 'tesseract-contrast_grain',
    ...mergeAndParse(fullLines, engine3Lines),
  });

  // Per-stat plurality voting across all three engines.
  // For each stat key and side, take the value that appears most frequently.
  // A stat is "read" if at least one engine read it.
  // Disagreements are tracked so the verifier can explain "why" consensus failed.
  const votedHomeStats: TeamStats = {} as TeamStats;
  const votedAwayStats: TeamStats = {} as TeamStats;
  const votedReadStats = new Set<FullTimeStatKey>();
  const votedConfidences: number[] = [];
  const statDisagreements: StatDisagreement[] = [];

  for (const key of FULL_TIME_STAT_KEYS) {
    const homeVotes: Map<number, number> = new Map();
    const awayVotes: Map<number, number> = new Map();
    const engineHomeValues: Array<{ engine: string; value: number }> = [];
    const engineAwayValues: Array<{ engine: string; value: number }> = [];

    for (const result of engineResults) {
      const homeVal = result.parsed.homeStats[key];
      const awayVal = result.parsed.awayStats[key];
      const isRead = result.parsed.readStats.has(key);

      if (isRead) {
        homeVotes.set(homeVal, (homeVotes.get(homeVal) ?? 0) + 1);
        awayVotes.set(awayVal, (awayVotes.get(awayVal) ?? 0) + 1);
        engineHomeValues.push({ engine: result.name, value: homeVal });
        engineAwayValues.push({ engine: result.name, value: awayVal });
      }
    }

    // Count total engines that read this stat on each side.
    let totalHomeReaders = 0;
    let totalAwayReaders = 0;
    for (const result of engineResults) {
      if (result.parsed.readStats.has(key)) {
        totalHomeReaders += 1;
        totalAwayReaders += 1;
      }
    }

    // Home: pick plurality winner (first encountered wins ties).
    let bestHomeVal: number | null = null;
    let bestHomeCount = 0;
    for (const [val, count] of homeVotes) {
      if (count > bestHomeCount) {
        bestHomeVal = val;
        bestHomeCount = count;
      }
    }
    // Disagreement only when no value has a majority (> half of readers).
    const homeHasDisagreement = homeVotes.size > 1 && bestHomeCount * 2 <= totalHomeReaders;
    if (bestHomeVal !== null) {
      votedHomeStats[key] = bestHomeVal;
      votedReadStats.add(key);
      votedConfidences.push(bestHomeCount / engineResults.length);
    } else {
      votedHomeStats[key] = 0;
    }
    if (homeHasDisagreement && bestHomeVal !== null) {
      statDisagreements.push({
        stat: key,
        side: 'home',
        engineValues: engineHomeValues,
        chosenValue: bestHomeVal,
        reason: `Engines disagreed on home ${key}: saw ${engineHomeValues.map((e) => `${e.engine}=${e.value}`).join(', ')}; chose ${bestHomeVal}.`,
      });
    }

    // Away: pick plurality winner (first encountered wins ties).
    let bestAwayVal: number | null = null;
    let bestAwayCount = 0;
    for (const [val, count] of awayVotes) {
      if (count > bestAwayCount) {
        bestAwayVal = val;
        bestAwayCount = count;
      }
    }
    const awayHasDisagreement = awayVotes.size > 1 && bestAwayCount * 2 <= totalAwayReaders;
    if (bestAwayVal !== null) {
      votedAwayStats[key] = bestAwayVal;
      votedReadStats.add(key);
      votedConfidences.push(bestAwayCount / engineResults.length);
    } else {
      votedAwayStats[key] = 0;
    }
    if (awayHasDisagreement && bestAwayVal !== null) {
      statDisagreements.push({
        stat: key,
        side: 'away',
        engineValues: engineAwayValues,
        chosenValue: bestAwayVal,
        reason: `Engines disagreed on away ${key}: saw ${engineAwayValues.map((e) => `${e.engine}=${e.value}`).join(', ')}; chose ${bestAwayVal}.`,
      });
    }
  }

  const consensusStatsTableConfidence = averageConfidence(votedConfidences);

  // Self-correction loop: advisories advise the engine, the engine retries,
  // and only unresolved issues reach the user.
  let correctedHomeStats: TeamStats = { ...votedHomeStats };
  let correctedAwayStats: TeamStats = { ...votedAwayStats };
  let correctedReadStats = new Set<FullTimeStatKey>(votedReadStats);
  let unresolvedAdvisories: AdvisoryFlag[] = [];
  let unresolvedDisagreements: StatDisagreement[] = [...statDisagreements];

  if (votedReadStats.size > 0) {
    const initialParsed: ReturnType<typeof parseFullTime> = {
      homeStats: votedHomeStats,
      awayStats: votedAwayStats,
      confidence: {
        statsTable: consensusStatsTableConfidence,
        overall: consensusStatsTableConfidence,
      },
      missingStats: FULL_TIME_STAT_KEYS.filter((k) => !votedReadStats.has(k)),
      ambiguousLines: [],
      readStats: votedReadStats,
    };

    // Advisories advise the engine (recommendations only).
    const advisories = buildAdvisories(initialParsed);

    // Verifier finds issues that the engine should self-correct.
    const initialVerification = await verifyScan(
      imagePath,
      votedHomeStats,
      votedAwayStats,
      { statsTable: consensusStatsTableConfidence, overall: consensusStatsTableConfidence },
      statDisagreements,
    );

    // Collect all stats that need self-correction.
    const statsToCorrect: Array<{ key: FullTimeStatKey; side: Side; currentValue: number }> = [];
    for (const flag of initialVerification.flags) {
      if (flag.stat && flag.side) {
        statsToCorrect.push({
          key: flag.stat,
          side: flag.side,
          currentValue: flag.side === 'home' ? votedHomeStats[flag.stat] : votedAwayStats[flag.stat],
        });
      }
    }
    for (const d of initialVerification.statDisagreements) {
      statsToCorrect.push({
        key: d.stat,
        side: d.side,
        currentValue: d.chosenValue,
      });
    }

    // Self-correction: retry reading each flagged stat with a different pipeline.
    if (statsToCorrect.length > 0 && cropApplied) {
      for (const { key, side, currentValue } of statsToCorrect) {
        const retried = await retryStatOCR(
          imagePath,
          provider,
          bounds,
          key,
          side,
          currentValue,
        );
        if (retried.resolved) {
          // Engine confirmed its own value — advisory resolved internally.
          continue;
        }
        if (retried.newValue !== null && retried.newValue !== currentValue) {
          // Engine corrected itself — update consensus.
          if (side === 'home') {
            correctedHomeStats[key] = retried.newValue;
          } else {
            correctedAwayStats[key] = retried.newValue;
          }
          correctedReadStats.add(key);
        } else {
          // Engine still disagrees — unresolved, goes to user.
          unresolvedDisagreements.push({
            stat: key,
            side,
            engineValues: [{ engine: 'self-correction', value: currentValue }],
            chosenValue: currentValue,
            reason: `Engine could not self-correct ${key} (${side}): still ${currentValue} after retry.`,
          });
        }
      }
    }

    // Advisories that remain after self-correction are recommendations only.
    unresolvedAdvisories = advisories;
  }

  // Build final consensus from potentially corrected stats.
  const finalParsed: ReturnType<typeof parseFullTime> = {
    homeStats: correctedHomeStats,
    awayStats: correctedAwayStats,
    confidence: {
      statsTable: consensusStatsTableConfidence,
      overall: consensusStatsTableConfidence,
    },
    missingStats: FULL_TIME_STAT_KEYS.filter((k) => !correctedReadStats.has(k)),
    ambiguousLines: [],
    readStats: correctedReadStats,
  };

  // Final verification happens inside buildFinalResult — unresolved issues go to user.
  const finalStatus = unresolvedDisagreements.length > 0 ? 'needs_review' : 'ok';

  return await buildFinalResult(
    base,
    finalParsed,
    'tesseract-vote',
    finalStatus,
    bounds,
    cropApplied,
    engineResults.flatMap((r) => r.allLines),
    now,
    imagePath,
    debugInfo,
    unresolvedDisagreements,
    unresolvedAdvisories,
  );

  // All engines failed to read any stats by majority.
  const emptyParsed: ReturnType<typeof parseFullTime> = {
    homeStats: votedHomeStats,
    awayStats: votedAwayStats,
    confidence: { statsTable: null, overall: null },
    missingStats: [...FULL_TIME_STAT_KEYS],
    ambiguousLines: [],
    readStats: new Set(),
  };

  return await buildFinalResult(
    base,
    emptyParsed,
    'tesseract-vote',
    'needs_crop',
    bounds,
    cropApplied,
    engineResults.flatMap((r) => r.allLines),
    now,
    imagePath,
    debugInfo,
    statDisagreements,
    [],
  );
}
