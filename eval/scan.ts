import { resolve } from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
import { scanImage } from '../src/extract/scan.js';
import {
  FULL_TIME_STAT_KEYS,
  type FullTimeStatKey,
  type ScanResult,
  type ScanStatus,
  type TeamStats,
} from '../src/extract/types.js';

const STAT_DISPLAY: Readonly<Record<FullTimeStatKey, string>> = {
  possession: 'Possession',
  totalShots: 'Total Shots',
  shotsOnTarget: 'Shots on Target',
  fouls: 'Fouls',
  offsides: 'Offsides',
  cornerKicks: 'Corner Kicks',
  freeKicks: 'Free Kicks',
  passes: 'Passes',
  successfulPasses: 'Successful Passes',
  crosses: 'Crosses',
  interceptions: 'Interceptions',
  tackles: 'Tackles',
  saves: 'Saves',
};

async function main(): Promise<number> {
  const args = process.argv.slice(2);
  if (args.includes('--help') || args.includes('-h')) {
    process.stdout.write('Usage: tsx eval/scan.ts <path-to-image> [--min-stats N] [--prefer-v2]\n');
process.stdout.write('  --min-stats N   Minimum stats required for "ok" status (default: 13, all)\n');
      process.stdout.write('  --prefer-v2     Use v2 registration pipeline (experimental, needs calibration)\n');
      process.stdout.write('  --debug         Include debug crop inspection payload (PNG data URLs)\n');
    return 0;
  }

  const imagePathArg = args[0];
  if (imagePathArg === undefined || imagePathArg.startsWith('--')) {
    process.stderr.write('Error: missing image path argument.\n');
    return 1;
  }

  let minStatsForOk: number = FULL_TIME_STAT_KEYS.length;
  const minStatsIdx = args.indexOf('--min-stats');
  if (minStatsIdx !== -1 && args[minStatsIdx + 1] !== undefined) {
    const parsed = Number(args[minStatsIdx + 1]);
    if (Number.isFinite(parsed) && parsed >= 0 && parsed <= FULL_TIME_STAT_KEYS.length) {
      minStatsForOk = parsed;
    }
  }

  const preferV2 = args.includes('--prefer-v2');
  const debug = args.includes('--debug');

  const imagePath = resolve(imagePathArg);
  let result: ScanResult;
  try {
    result = await scanImage(imagePath, { minStatsForOk, preferV2, debug });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`Error scanning "${imagePath}": ${message}\n`);
    return 1;
  }

  printSummary(result);
  process.stdout.write('\nFull JSON:\n');
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);

  let exitCode = result.status === 'failed' ? 1 : 0;

  const expectedPath = imagePath.replace(/\.[^./\\]+$/, '') + '.expected.json';
  if (existsSync(expectedPath)) {
    let expected: ExpectedResult | null = null;
    try {
      const parsed = JSON.parse(readFileSync(expectedPath, 'utf8'));
      expected = parseExpected(parsed);
    } catch {
      process.stdout.write(`\nExpected file present but unreadable: ${expectedPath}\n`);
    }
    if (expected !== null) {
      const diffs = diffResults(result, expected);
      process.stdout.write(`\nExpected comparison (${expectedPath}):\n`);
      if (diffs.length === 0) {
        process.stdout.write('No structural differences.\n');
      } else {
        process.stdout.write(`${diffs.length} mismatch(es):\n`);
        for (const diff of diffs) {
          process.stdout.write(`  ${diff.field}: expected ${formatValue(diff.expected)}, actual ${formatValue(diff.actual)}\n`);
        }
        exitCode = 1;
      }
    }
  }

  return exitCode;
}

function printSummary(result: ScanResult): void {
  process.stdout.write(`Full Time Scan — ${result.imagePath}\n`);
  process.stdout.write(`Status: ${result.status}\n`);
  for (const key of Object.keys(STAT_DISPLAY) as FullTimeStatKey[]) {
    const home = result.homeStats[key];
    const away = result.awayStats[key];
    const homeText = home === undefined ? '-' : String(home);
    const awayText = away === undefined ? '-' : String(away);
    process.stdout.write(`${STAT_DISPLAY[key]}: ${homeText} / ${awayText}\n`);
  }
  const conf = result.confidence;
  const tableText = conf.statsTable === null ? 'n/a' : conf.statsTable.toFixed(2);
  const overallText = conf.overall === null ? 'n/a' : conf.overall.toFixed(2);
  process.stdout.write(`Confidence: statsTable=${tableText} overall=${overallText}\n`);
  if (result.advisories.length === 0) {
    process.stdout.write('Advisories: none\n');
  } else {
    process.stdout.write(`Advisories (${result.advisories.length}):\n`);
    for (const flag of result.advisories) {
      process.stdout.write(`  - ${flag.code}: ${flag.message}\n`);
    }
  }
  process.stdout.write(`Raw text: ${result.rawBlocks.length} block(s) / ${result.rawText.length} line(s)\n`);
  process.stdout.write(`Errors: ${result.errors.length}\n`);
}

function formatValue(value: unknown): string {
  if (value === undefined) return 'undefined';
  if (value === null) return 'null';
  return String(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function optionalNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function isScanStatus(value: unknown): value is ScanStatus {
  return (
    typeof value === 'string' &&
    (['ok', 'needs_crop', 'low_confidence', 'failed'] as readonly string[]).includes(value)
  );
}

function isFullTimeStatKey(value: unknown): value is FullTimeStatKey {
  return (
    typeof value === 'string' &&
    (FULL_TIME_STAT_KEYS as readonly string[]).includes(value)
  );
}

function parseStats(value: unknown): TeamStats | undefined {
  if (!isRecord(value)) return undefined;
  const stats: TeamStats = {} as TeamStats;
  for (const key of FULL_TIME_STAT_KEYS) {
    stats[key] = 0;
  }
  for (const [key, raw] of Object.entries(value)) {
    if (!isFullTimeStatKey(key)) continue;
    const numeric = optionalNumber(raw);
    if (numeric !== undefined) stats[key] = numeric;
  }
  return stats;
}

export interface ExpectedResult {
  homeStats?: TeamStats;
  awayStats?: TeamStats;
  status?: ScanStatus;
}

function parseExpected(value: unknown): ExpectedResult | null {
  if (!isRecord(value)) return null;
  return {
    homeStats: parseStats(value['homeStats']),
    awayStats: parseStats(value['awayStats']),
    status: isScanStatus(value['status']) ? value['status'] : undefined,
  };
}

interface Diff {
  field: string;
  expected: unknown;
  actual: unknown;
}

function diffResults(actual: ScanResult, expected: ExpectedResult): Diff[] {
  const diffs: Diff[] = [];
  if (expected.status !== undefined && expected.status !== actual.status) {
    diffs.push({ field: 'status', expected: expected.status, actual: actual.status });
  }
  for (const key of Object.keys(STAT_DISPLAY) as FullTimeStatKey[]) {
    const expectedHome = expected.homeStats?.[key];
    const actualHome = actual.homeStats[key];
    if (expectedHome !== undefined && expectedHome !== actualHome) {
      diffs.push({ field: `homeStats.${key}`, expected: expectedHome, actual: actualHome });
    }
    const expectedAway = expected.awayStats?.[key];
    const actualAway = actual.awayStats[key];
    if (expectedAway !== undefined && expectedAway !== actualAway) {
      diffs.push({ field: `awayStats.${key}`, expected: expectedAway, actual: actualAway });
    }
  }
  return diffs;
}

void main().then((exitCode) => {
  process.exitCode = exitCode;
});
