import fs from "fs";
import sharp from "sharp";
import { PNG } from "pngjs";
import { scanSummary, type ScanResult as V2ScanResult } from "./scan.js";
import type { Rgba } from "./types.js";
import type { ScanResult, ScanStatus, FullTimeStatKey, TeamStats, AdvisoryFlag, ScanMeta, OcrBlock, RawTextItem } from "../types.js";

const V2_STAT_KEYS: FullTimeStatKey[] = ["possession", "totalShots", "shotsOnTarget", "passes", "interceptions", "saves"];
const ALL_STAT_KEYS: FullTimeStatKey[] = [
  "possession", "totalShots", "shotsOnTarget", "fouls", "offsides", "cornerKicks",
  "freeKicks", "passes", "successfulPasses", "crosses", "interceptions", "tackles", "saves",
];

function loadRgba(imagePath: string): Promise<Rgba> {
  const ext = imagePath.toLowerCase().endsWith(".png");
  if (ext) {
    return new Promise<Rgba>((resolve, reject) => {
      try {
        const pngBuf = fs.readFileSync(imagePath);
        const png = PNG.sync.read(pngBuf);
        resolve({ data: png.data, width: png.width, height: png.height });
      } catch (error) {
        reject(error);
      }
    });
  }
  return sharp(imagePath)
    .ensureAlpha()
    .raw()
    .toBuffer()
    .then(async (buf: Buffer) => {
      const meta = await sharp(imagePath).metadata();
      return { data: buf, width: meta.width!, height: meta.height! };
    });
}

function v2StatusToScanStatus(v2Status: string, hasMissing: boolean): ScanStatus {
  if (v2Status === "rejected") return "needs_crop";
  if (v2Status === "review") return hasMissing ? "low_confidence" : "low_confidence";
  return hasMissing ? "low_confidence" : "ok";
}

function buildHomeAwayStats(v2Values: Record<string, number | null>): { homeStats: TeamStats; awayStats: TeamStats } {
  const homeStats: Partial<TeamStats> = {};
  const awayStats: Partial<TeamStats> = {};
  for (const key of ALL_STAT_KEYS) { homeStats[key] = 0; awayStats[key] = 0; }
  for (const key of V2_STAT_KEYS) {
    const h = v2Values[`${key}.home`];
    const a = v2Values[`${key}.away`];
    if (h !== null) homeStats[key] = h;
    if (a !== null) awayStats[key] = a;
  }
  return { homeStats: homeStats as TeamStats, awayStats: awayStats as TeamStats };
}

function buildAdvisoriesFromV2(v2Result: V2ScanResult, { homeStats, awayStats }: { homeStats: TeamStats; awayStats: TeamStats }): AdvisoryFlag[] {
  const flags: AdvisoryFlag[] = [];
  const readStats = new Set<FullTimeStatKey>();
  for (const key of V2_STAT_KEYS) {
    const h = v2Result.values[`${key}.home`];
    const a = v2Result.values[`${key}.away`];
    if (h !== null && a !== null) readStats.add(key);
  }
  for (const key of ALL_STAT_KEYS) {
    if (!readStats.has(key)) {
      flags.push({
        code: "missing_stat",
        severity: "warning",
        message: `Missing stat row for ${key} (home and away).`,
        stat: key,
      });
    }
  }
  for (const side of ["home", "away"] as const) {
    const scoreKey = `score.${side}`;
    const score = v2Result.values[scoreKey];
    if (score !== null && score! > 20) {
      flags.push({
        code: "score_above_20",
        severity: "warning",
        message: `Score above 20 for ${side}: ${score}.`,
        side,
        value: score,
        expected: 20,
      });
    }
  }
  const homePossession = homeStats.possession;
  const awayPossession = awayStats.possession;
  const sum = homePossession + awayPossession;
  if (Math.abs(sum - 100) > 5) {
    flags.push({
      code: "possession_sum_far_from_100",
      severity: "warning",
      message: `Possession sums to ${sum}% (expected ~100%).`,
      value: sum,
      expected: 100,
    });
  }
  return flags;
}

export async function scanImageV2(imagePath: string): Promise<ScanResult> {
  const now = new Date().toISOString();
  let rgba: Rgba;
  try {
    rgba = await loadRgba(imagePath);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      schemaVersion: "fulltime-scan/1",
      status: "failed",
      imagePath,
      ocrProvider: "v2-registration",
      homeStats: {} as TeamStats,
      awayStats: {} as TeamStats,
      confidence: { statsTable: null, overall: null },
      meta: {
        cropBounds: { scoreBanner: null, statsTable: null, homeValues: null, awayValues: null },
        cropApplied: false,
        imageWidth: null,
        imageHeight: null,
      },
      advisories: [],
      rawText: [],
      rawBlocks: [],
      errors: [message],
      scannedAt: now,
      verification: null,
      debug: null,
    };
  }

  let v2Result: V2ScanResult;
  try {
    v2Result = scanSummary(rgba, { minScore: 0.85 });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      schemaVersion: "fulltime-scan/1",
      status: "failed",
      imagePath,
      ocrProvider: "v2-registration",
      homeStats: {} as TeamStats,
      awayStats: {} as TeamStats,
      confidence: { statsTable: null, overall: null },
      meta: {
        cropBounds: { scoreBanner: null, statsTable: null, homeValues: null, awayValues: null },
        cropApplied: false,
        imageWidth: null,
        imageHeight: null,
      },
      advisories: [],
      rawText: [],
      rawBlocks: [],
      errors: [message],
      scannedAt: now,
      verification: null,
      debug: null,
    };
  }

  const { homeStats, awayStats } = buildHomeAwayStats(v2Result.values);
  const advisories = buildAdvisoriesFromV2(v2Result, { homeStats, awayStats });

  const hasMissing = V2_STAT_KEYS.some((k) =>
    v2Result.values[`${k}.home`] === null || v2Result.values[`${k}.away`] === null,
  );
  const scoreMissing = v2Result.values["score.home"] === null || v2Result.values["score.away"] === null;

  const status = v2StatusToScanStatus(v2Result.status, hasMissing || scoreMissing);

  const allConfidences = Object.values(v2Result.confidence).filter((p): p is number => p !== null && p !== undefined);
  const overallConfidence = allConfidences.length > 0
    ? allConfidences.reduce((a, b) => a + b, 0) / allConfidences.length
    : null;

  const meta: ScanMeta = {
    cropBounds: {
      scoreBanner: null,
      statsTable: v2Result.registration.ok
        ? { x: v2Result.registration.originX, y: v2Result.registration.originY, width: 0, height: 0, confidence: v2Result.registration.score }
        : null,
      homeValues: null,
      awayValues: null,
    },
    cropApplied: v2Result.registration.ok,
    imageWidth: rgba.width,
    imageHeight: rgba.height,
  };

  const errors: string[] = [];
  if (!v2Result.registration.ok) errors.push(v2Result.registration.reason ?? "registration failed");

  const rawBlocks: OcrBlock[] = v2Result.registration.ok
    ? [{
        id: "v2-registration",
        text: Object.entries(v2Result.values).map(([k, v]) => `${k}=${v ?? "?"}`).join(" "),
        confidence: null,
        bbox: null,
        lines: [],
      }]
    : [];

  const rawText: RawTextItem[] = [];

  return {
    schemaVersion: "fulltime-scan/1",
    status,
    imagePath,
    ocrProvider: "v2-registration",
    homeStats,
    awayStats,
    confidence: { statsTable: v2Result.registration.ok ? v2Result.registration.score : null, overall: overallConfidence },
    meta,
    advisories,
    rawText,
    rawBlocks,
    errors,
    scannedAt: now,
    verification: null,
    debug: null,
  };
}


