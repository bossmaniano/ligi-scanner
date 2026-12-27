import {
  FULL_TIME_STAT_KEYS,
  type BBox,
  type FullTimeStatKey,
  type OcrBlock,
  type OcrResult,
  type RawTextItem,
  type TeamStats,
} from './types.js';

export interface ParsedFullTime {
  homeStats: TeamStats;
  awayStats: TeamStats;
  confidence: {
    statsTable: number | null;
    overall: number | null;
  };
  missingStats: FullTimeStatKey[];
  ambiguousLines: string[];
  readStats: Set<FullTimeStatKey>;
}

const STAT_LABELS: Readonly<Record<FullTimeStatKey, readonly string[]>> = {
  possession: ['possession', 'pos'],
  totalShots: ['total shots', 'shots', 'total shot'],
  shotsOnTarget: ['shots on target', 'shot on target', 'sot', 'shots on tgt'],
  fouls: ['fouls', 'foul'],
  offsides: ['offsides', 'off side', 'offside'],
  cornerKicks: ['corner kicks', 'corners', 'corner kick'],
  freeKicks: ['free kicks', 'free kick', 'fk'],
  passes: ['passes', 'pass'],
  successfulPasses: [
    'successful passes',
    'successful pass',
    'completed passes',
    'pass completion',
    'passes completed',
  ],
  crosses: ['crosses', 'cross'],
  interceptions: ['interceptions', 'interception'],
  tackles: ['tackles', 'tackle'],
  saves: ['saves', 'save'],
};

const LABEL_ALIASES: ReadonlyArray<{ key: FullTimeStatKey; alias: string }> = FULL_TIME_STAT_KEYS.flatMap(
  (key) =>
    STAT_LABELS[key].map((alias) => ({ key, alias: normalizeLabel(alias) })),
).sort((left, right) => right.alias.length - left.alias.length);

export interface FlatLine {
  text: string;
  confidence: number | null;
  bbox: BBox | null;
}

export function flattenRawText(blocks: readonly OcrBlock[]): RawTextItem[] {
  const items: RawTextItem[] = [];
  for (const block of blocks) {
    if (block.lines.length > 0) {
      for (const line of block.lines) {
        if (line.text.trim() === '') continue;
        items.push({ text: line.text, confidence: line.confidence, bbox: line.bbox });
      }
    } else if (block.text.trim() !== '') {
      items.push({ text: block.text, confidence: block.confidence ?? null, bbox: block.bbox });
    }
  }
  return items;
}

function lineY(item: RawTextItem): number {
  return item.bbox ? item.bbox.y : -1;
}

function lineX(item: RawTextItem): number {
  return item.bbox ? item.bbox.x : -1;
}

/** Deduplicate lines with the same normalized text within `tol` px vertically. */
function dedupLines(lines: RawTextItem[], tol = 15): RawTextItem[] {
  const result: RawTextItem[] = [];
  const seen: Array<{ text: string; y: number }> = [];

  for (const line of [...lines].sort((a, b) => {
    const ca = a.confidence ?? 0;
    const cb = b.confidence ?? 0;
    return cb - ca;
  })) {
    const norm = normalizeLabel(line.text);
    const y = lineY(line);
    const dup = seen.find(
      (s) => s.text === norm && Math.abs(s.y - y) <= tol,
    );
    if (dup) continue;
    seen.push({ text: norm, y });
    result.push(line);
  }

  return result.sort((a, b) => {
    const ay = lineY(a), by = lineY(b);
    if (ay !== by) return ay - by;
    const ax = lineX(a), bx = lineX(b);
    return ax - bx;
  });
}

interface BufferedNumber {
  value: number;
  x: number;
  confidence: number | null;
  y: number;
}

export function parseFullTime(ocr: OcrResult): ParsedFullTime {
  const allLines = dedupLines(flattenRawText(ocr.blocks));

  const homeStats: TeamStats = {} as TeamStats;
  const awayStats: TeamStats = {} as TeamStats;
  for (const key of FULL_TIME_STAT_KEYS) {
    homeStats[key] = 0;
    awayStats[key] = 0;
  }

  const ambiguousLines: string[] = [];
  const statLineConfidences: (number | null)[] = [];
  const readStats = new Set<FullTimeStatKey>();

  // Buffer for number-only lines seen before a stat label (same y, left of label).
  const buffer: BufferedNumber[] = [];

  // Pending stat label awaiting its value(s).
  // pendingHome === null: need home value next.
  // pendingHome === number: have home, need away value next.
  // pendingY tracks the y-coordinate of the pending label for proximity checks.
  let pendingStat: FullTimeStatKey | null = null;
  let pendingHome: number | null = null;
  let pendingY = -1;

  const Y_TOL = 2;

  function flushBuffer(currentY: number): void {
    for (let i = buffer.length - 1; i >= 0; i -= 1) {
      if (Math.abs(buffer[i]!.y - currentY) > Y_TOL) {
        buffer.splice(i, 1);
      }
    }
  }

  function addConfidence(conf: number | null): void {
    if (conf !== null) statLineConfidences.push(conf);
  }

  function clearPending(): void {
    pendingStat = null;
    pendingHome = null;
    pendingY = -1;
  }

  for (let index = 0; index < allLines.length; index += 1) {
    const line = allLines[index]!;
    const y = lineY(line);
    flushBuffer(y);

    const statKey = findStatKey(line.text);
    const nums = extractNumbers(line.text);
    const numbers: BufferedNumber[] = nums.map((v) => ({
      value: v,
      x: lineX(line),
      confidence: line.confidence,
      y,
    }));

    if (statKey !== undefined) {
      // Clear pending for a different stat without marking as read;
      // the stat can be re-detected by a later duplicate OCR line.
      if (pendingStat !== null && pendingStat !== statKey) {
        clearPending();
      }

      if (readStats.has(statKey)) continue;

      // Check buffer for a home number on the same line, to the left of this label.
      let homeFromBuffer: BufferedNumber | undefined;
      if (nums.length === 0) {
        const candidates = buffer.filter((b) => b.x < lineX(line));
        if (candidates.length > 0) {
          candidates.sort((a, b) => b.x - a.x);
          homeFromBuffer = candidates[0]!;
          buffer.splice(buffer.indexOf(homeFromBuffer), 1);
        }
      }

      const allNums: BufferedNumber[] = [
        ...(homeFromBuffer ? [homeFromBuffer] : []),
        ...numbers,
      ];

      if (allNums.length >= 2) {
        const homeNum = allNums[0]!;
        const awayNum = allNums[allNums.length - 1]!;
        homeStats[statKey] = homeNum.value;
        awayStats[statKey] = awayNum.value;
        addConfidence(homeNum.confidence);
        addConfidence(awayNum.confidence);
        readStats.add(statKey);
        clearPending();
      } else if (allNums.length === 1) {
        const num = allNums[0]!;
        homeStats[statKey] = num.value;
        addConfidence(num.confidence);
        readStats.add(statKey);
        pendingStat = statKey;
        pendingHome = num.value;
        pendingY = y;
      } else {
        pendingStat = statKey;
        pendingHome = null;
        pendingY = y;
      }
      continue;
    }

    // Number-only line with no stat label.
    if (numbers.length > 0) {
      if (pendingStat !== null && Math.abs(y - pendingY) <= Y_TOL) {
        if (pendingHome === null) {
          // No home value yet: this number is home.
          const homeNum = numbers[0]!;
          homeStats[pendingStat] = homeNum.value;
          addConfidence(homeNum.confidence);
          pendingHome = homeNum.value;
          readStats.add(pendingStat);
          if (numbers.length >= 2) {
            const awayNum = numbers[numbers.length - 1]!;
            awayStats[pendingStat] = awayNum.value;
            addConfidence(awayNum.confidence);
            readStats.add(pendingStat);
            clearPending();
          }
        } else {
          // Have home, need away: use rightmost number.
          const awayNum = numbers.sort((a, b) => b.x - a.x)[0]!;
          awayStats[pendingStat] = awayNum.value;
          addConfidence(awayNum.confidence);
          readStats.add(pendingStat);
          clearPending();
        }
      } else {
        // No matching pending stat: buffer for a future label.
        for (const n of numbers) buffer.push(n);
      }
      continue;
    }

    // No label, no numbers: skip.
  }

  const statsTableConfidence = averageConfidence(statLineConfidences);
  const overallConfidence = averageConfidence([statsTableConfidence]);

  const missingStats: FullTimeStatKey[] = [];
  for (const key of FULL_TIME_STAT_KEYS) {
    if (!readStats.has(key)) {
      missingStats.push(key);
    }
  }

  return {
    homeStats,
    awayStats,
    confidence: {
      statsTable: statsTableConfidence,
      overall: overallConfidence,
    },
    missingStats,
    ambiguousLines,
    readStats,
  };
}

function findStatKey(line: string): FullTimeStatKey | undefined {
  const normalized = normalizeLabel(line);
  for (const entry of LABEL_ALIASES) {
    const pattern = new RegExp(`\\b${escapeRegExp(entry.alias)}\\b`);
    if (pattern.test(normalized)) return entry.key;
  }
  return undefined;
}

function normalizeLabel(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function extractNumbers(value: string): number[] {
  const matches = value.match(/\d+(?:\.\d+)?/g);
  if (matches === null) return [];
  return matches.map((match) => Number(match)).filter((number) => Number.isFinite(number));
}

function averageConfidence(values: ReadonlyArray<number | null>): number | null {
  const valid = values.filter((value): value is number => value !== null);
  if (valid.length === 0) return null;
  let sum = 0;
  for (const value of valid) sum += value;
  return sum / valid.length;
}
