import type { OcrBlock, RawTextItem } from '../extract/types.js';
import type { CropBounds, PixelRoi } from './types.js';

const STAT_LABELS: ReadonlyArray<string> = [
  'possession',
  'total shots',
  'shots on target',
  'fouls',
  'offsides',
  'corner kicks',
  'free kicks',
  'passes',
  'successful passes',
  'crosses',
  'interceptions',
  'tackles',
  'saves',
];

// Score banner line: two digit groups separated by a dash/colon, no letters,
// e.g. "2 - 1", "2–1", "2:1". Anchored so partial digits don't match.
const SCORE_LINE = /(?<!\d)\d+\s*[-–—:]\s*\d+(?!\d)/;

function looksLikeScore(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed === '' || /[a-zA-Z]/.test(trimmed)) return false;
  return SCORE_LINE.test(trimmed);
}

function normalizeText(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function isStatLabel(text: string): boolean {
  const normalized = normalizeText(text);
  return STAT_LABELS.some((label) => normalized.includes(label));
}

function lineBottom(line: RawTextItem): number {
  if (line.bbox === null) return 0;
  return line.bbox.y + line.bbox.height;
}

function lineTop(line: RawTextItem): number {
  if (line.bbox === null) return 0;
  return line.bbox.y;
}

function unionRoi(lines: readonly RawTextItem[]): PixelRoi | null {
  const valid = lines.filter((l): l is RawTextItem & { bbox: BBox } => l.bbox !== null);
  if (valid.length === 0) return null;

  let left = valid[0]!.bbox.x;
  let top = valid[0]!.bbox.y;
  let right = valid[0]!.bbox.x + valid[0]!.bbox.width;
  let bottom = valid[0]!.bbox.y + valid[0]!.bbox.height;

  for (let i = 1; i < valid.length; i += 1) {
    const box = valid[i]!.bbox;
    left = Math.min(left, box.x);
    top = Math.min(top, box.y);
    right = Math.max(right, box.x + box.width);
    bottom = Math.max(bottom, box.y + box.height);
  }

  const confidences = valid.map((l) => l.confidence).filter((c): c is number => c !== null);
  const confidence =
    confidences.length > 0 ? confidences.reduce((a, b) => a + b, 0) / confidences.length : null;

  return {
    x: left,
    y: top,
    width: right - left,
    height: bottom - top,
    confidence,
  };
}

interface BBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

function expandRoi(roi: PixelRoi, paddingX: number, paddingY: number): PixelRoi {
  return {
    x: Math.max(0, roi.x - paddingX),
    y: Math.max(0, roi.y - paddingY),
    width: roi.width + paddingX * 2,
    height: roi.height + paddingY * 2,
    confidence: roi.confidence,
  };
}

export interface RoiDetectionInput {
  blocks: OcrBlock[];
}

export interface RoiDetectionOutput {
  bounds: CropBounds;
  fullTimeLine: RawTextItem | null;
  tableRows: RawTextItem[];
}

export function detectRoi(input: RoiDetectionInput): RoiDetectionOutput {
  const { blocks } = input;

  const allLines: RawTextItem[] = [];
  for (const block of blocks) {
    for (const line of block.lines) {
      if (line.text.trim() !== '') {
        allLines.push(line);
      }
    }
    if (block.lines.length === 0 && block.text.trim() !== '') {
      allLines.push({
        text: block.text,
        confidence: block.confidence,
        bbox: block.bbox,
      });
    }
  }

  // Sort lines by vertical position
  allLines.sort((a, b) => {
    const aTop = lineTop(a);
    const bTop = lineTop(b);
    if (aTop !== bTop) return aTop - bTop;
    const aLeft = a.bbox?.x ?? 0;
    const bLeft = b.bbox?.x ?? 0;
    return aLeft - bLeft;
  });

  // Find "Full Time" anchor line
  const fullTimeLine = allLines.find((line) => normalizeText(line.text) === 'full time') ?? null;

  // Find table rows: lines containing stat labels below Full Time
  let tableRows: RawTextItem[] = [];
  let tableStartY = 0;
  if (fullTimeLine !== null) {
    tableStartY = lineBottom(fullTimeLine);
    tableRows = allLines.filter(
      (line) => lineTop(line) >= tableStartY - 5 && isStatLabel(line.text),
    );
  } else {
    tableRows = allLines.filter((line) => isStatLabel(line.text));
    if (tableRows.length > 0) {
      tableStartY = Math.min(...tableRows.map((line) => lineTop(line)));
    }
  }

  // Build bounds
  const bounds: CropBounds = {
    scoreBanner: null,
    statsTable: null,
    homeValues: null,
    awayValues: null,
  };

  if (tableRows.length > 0) {
    const tableStartY = Math.min(...tableRows.map((line) => lineTop(line)));
    const tableBottom = Math.max(...tableRows.map((line) => lineBottom(line)));
    const tableLeft = Math.min(...tableRows.map((line) => line.bbox?.x ?? 0));
    const tableRight = Math.max(
      ...tableRows.map((line) => line.bbox ? line.bbox.x + line.bbox.width : 0),
    );
    const tableWidth = tableRight - tableLeft;
    const centerX = Math.round(tableLeft + tableWidth / 2);

    const tableConfidences = tableRows.map((line) => line.confidence).filter((c): c is number => c !== null);
    const tableConfidence =
      tableConfidences.length > 0
        ? tableConfidences.reduce((a, b) => a + b, 0) / tableConfidences.length
        : null;

    bounds.statsTable = {
      x: tableLeft,
      y: tableStartY,
      width: tableWidth,
      height: tableBottom - tableStartY,
      confidence: tableConfidence,
    };

    // Home values: left half of the table region (values sit to the left of labels).
    const homeWidth = Math.max(1, Math.round(centerX - tableLeft));
    bounds.homeValues = {
      x: tableLeft,
      y: tableStartY,
      width: homeWidth,
      height: tableBottom - tableStartY,
      confidence: tableConfidence,
    };

    // Away values: right half of the table region (values sit to the right of labels).
    const awayWidth = Math.max(1, Math.round(tableRight - centerX));
    bounds.awayValues = {
      x: centerX,
      y: tableStartY,
      width: awayWidth,
      height: tableBottom - tableStartY,
      confidence: tableConfidence,
    };

    // Score banner: the score pill above the stats table. Prefer an OCR line
    // that looks like a score (e.g. "2 - 1"); otherwise fall back to the
    // horizontal strip directly above the table, spanning the table width.
    let scoreBanner: PixelRoi | null = null;
    const bannerLines = allLines.filter(
      (line) => lineTop(line) < tableStartY - 2 && looksLikeScore(line.text),
    );
    const bannerBottom =
      fullTimeLine !== null ? lineTop(fullTimeLine) : tableStartY;
    if (bannerLines.length > 0) {
      const bannerRoi = unionRoi(bannerLines);
      if (bannerRoi !== null) {
        scoreBanner = expandRoi(bannerRoi, 8, 6);
      }
    } else if (bannerBottom > 0 && tableWidth > 0) {
      scoreBanner = {
        x: tableLeft,
        y: 0,
        width: tableWidth,
        height: bannerBottom,
        confidence: tableConfidence,
      };
    }
    bounds.scoreBanner = scoreBanner;
  }

  return {
    bounds,
    fullTimeLine,
    tableRows,
  };
}

export function hasUsableRoi(bounds: CropBounds): boolean {
  return bounds.statsTable !== null;
}
