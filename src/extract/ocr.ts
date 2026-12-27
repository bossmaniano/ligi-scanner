import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeFile, unlink } from 'node:fs/promises';
import type { BBox, OcrBlock, OcrProvider, OcrResult, RawTextItem } from './types.js';

export interface OcrConfig {
  psm: number;
  oem?: number;
  whitelist?: string;
  upscale?: number;
  contrast?: number;
}

export const DEFAULT_OCR_CONFIG: OcrConfig = {
  psm: 3,
  oem: 3,
  upscale: 2,
  contrast: 1.2,
};

export const NUMERIC_OCR_CONFIG: OcrConfig = {
  psm: 7,
  oem: 3,
  whitelist: '0123456789.%',
  upscale: 3,
  contrast: 1.5,
};

const TESSERACT_CANDIDATES = [
  'tesseract',
  'C:\\Program Files\\Tesseract-OCR\\tesseract.exe',
  'C:\\Program Files (x86)\\Tesseract-OCR\\tesseract.exe',
];

let resolvedTesseract: string | null = null;

export function resolveTesseractBinary(): string {
  if (resolvedTesseract !== null) return resolvedTesseract;
  for (const candidate of TESSERACT_CANDIDATES) {
    try {
      if (existsSync(candidate)) {
        resolvedTesseract = candidate;
        return candidate;
      }
    } catch {
      /* ignore and try next candidate */
    }
  }
  resolvedTesseract = 'tesseract';
  return 'tesseract';
}

export class OcrError extends Error {
  constructor(message: string, readonly cause?: unknown) {
    super(message);
    this.name = 'OcrError';
  }
}

interface TesseractWord {
  left: number;
  top: number;
  width: number;
  height: number;
  confidence: number;
  text: string;
  blockNum: number;
  parNum: number;
  lineNum: number;
}

export class TesseractCliOcrProvider implements OcrProvider {
  readonly name = 'tesseract-cli';

  recognize(imagePath: string, config?: OcrConfig): Promise<OcrResult> {
    return recognizeWithConfig(this, imagePath, config ?? DEFAULT_OCR_CONFIG);
  }
}

export function createDefaultOcrProvider(): OcrProvider {
  return new TesseractCliOcrProvider();
}

export function recognizeWithConfig(
  provider: OcrProvider,
  imagePath: string,
  config: OcrConfig,
): Promise<OcrResult> {
  return new Promise((resolve, reject) => {
    const args: string[] = [imagePath, 'stdout', '--psm', String(config.psm), 'tsv'];
    if (config.oem !== undefined) {
      args.push('--oem', String(config.oem));
    }
    if (config.whitelist) {
      args.push('-c', `tessedit_char_whitelist=${config.whitelist}`);
    }

    execFile(
      resolveTesseractBinary(),
      args,
      { windowsHide: true, maxBuffer: 16 * 1024 * 1024, encoding: 'utf8' },
      (error, stdout) => {
        if (error !== null) {
          reject(toOcrError(error, imagePath));
          return;
        }
        try {
          const blocks = parseTesseractTsv(stdout);
          if (blocks.length === 0) {
            reject(
              new OcrError(
                `Tesseract produced no OCR blocks for "${imagePath}". Check the image crop and legibility.`,
              ),
            );
            return;
          }
          resolve({ provider: provider.name, blocks });
        } catch (parseError) {
          reject(new OcrError(`Tesseract output could not be parsed for "${imagePath}".`, parseError));
        }
      },
    );
  });
}

export function recognizeBuffer(
  provider: OcrProvider,
  buffer: Buffer,
  config: OcrConfig,
): Promise<OcrResult> {
  return new Promise((resolve, reject) => {
    const tempName = `${Buffer.from(cryptoRandomBytes(16)).toString('hex')}.png`;
    const tempPath = join(tmpdir(), tempName);

    writeFile(tempPath, buffer)
      .then(() =>
        recognizeWithConfig(provider, tempPath, config).finally(() => {
          unlink(tempPath).catch(() => {
            /* best-effort cleanup */
          });
        }),
      )
      .then(resolve)
      .catch(reject);
  });
}

function cryptoRandomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  for (let i = 0; i < length; i += 1) {
    bytes[i] = Math.floor(Math.random() * 256);
  }
  return bytes;
}

function toOcrError(error: unknown, imagePath: string): OcrError {
  if (error instanceof OcrError) return error;
  if (error instanceof Error) {
    const errnoError = error as NodeJS.ErrnoException;
    if (errnoError.code === 'ENOENT') {
      return new OcrError(
        'Tesseract OCR binary was not found. Install it (Windows: `winget install --id UB-Mannheim.TesseractOCR --exact` or `choco install tesseract`) and restart the lab server, or provide an OcrProvider implementation.',
        error,
      );
    }
    return new OcrError(`Tesseract OCR failed for "${imagePath}": ${error.message}`, error);
  }
  return new OcrError(`Tesseract OCR failed for "${imagePath}" with an unknown error.`, error);
}

function parseTesseractTsv(output: string): OcrBlock[] {
  const words = collectTesseractWords(output);
  const linesByBlock = new Map<number, RawTextItem[]>();
  const blockOrder: number[] = [];

  const lineGroups = new Map<string, { blockNum: number; parNum: number; lineNum: number; words: TesseractWord[] }>();
  for (const word of words) {
    const key = `${word.blockNum}:${word.parNum}:${word.lineNum}`;
    const existing = lineGroups.get(key);
    if (existing === undefined) {
      lineGroups.set(key, { blockNum: word.blockNum, parNum: word.parNum, lineNum: word.lineNum, words: [word] });
    } else {
      existing.words.push(word);
    }
  }

  for (const group of lineGroups.values()) {
    const lineItem = createLineItem(group.words);
    const existingLines = linesByBlock.get(group.blockNum);
    if (existingLines === undefined) {
      linesByBlock.set(group.blockNum, [lineItem]);
      blockOrder.push(group.blockNum);
    } else {
      existingLines.push(lineItem);
    }
  }

  const blocks: OcrBlock[] = [];
  for (const blockNum of blockOrder) {
    const blockLines = linesByBlock.get(blockNum);
    if (blockLines === undefined) continue;
    const text = blockLines.map((line) => line.text).join(' ');
    const bbox = unionBoxes(blockLines.map((line) => line.bbox));
    const confidence = weightedConfidence(blockLines.map((line) => ({ text: line.text, confidence: line.confidence })));
    blocks.push({
      id: `block-${blockNum}`,
      text,
      confidence,
      bbox,
      lines: blockLines,
    });
  }
  return blocks;
}

function collectTesseractWords(output: string): TesseractWord[] {
  const words: TesseractWord[] = [];
  for (const rawLine of output.split(/\r?\n/)) {
    if (rawLine.trim() === '') continue;
    const parts = rawLine.split('\t');
    if (parts.length < 12) continue;
    if (parts[0] === 'level') continue;
    const text = (parts[11] ?? '').trim();
    if (text === '') continue;

    const left = Number(parts[6]);
    const top = Number(parts[7]);
    const width = Number(parts[8]);
    const height = Number(parts[9]);
    const confidence = Number(parts[10]);
    const blockNum = Number(parts[2] ?? '0');
    const parNum = Number(parts[3] ?? '0');
    const lineNum = Number(parts[4] ?? '0');

    if (![left, top, width, height, confidence].every(Number.isFinite)) continue;
    if (confidence < 0) continue;

    words.push({
      left,
      top,
      width,
      height,
      confidence: Math.max(0, Math.min(1, confidence / 100)),
      text,
      blockNum,
      parNum,
      lineNum,
    });
  }
  return words;
}

function createLineItem(words: readonly TesseractWord[]): RawTextItem {
  const text = words.map((word) => word.text).join(' ').trim();
  const confidence = weightedConfidence(
    words.map((word) => ({ text: word.text, confidence: word.confidence })),
  );
  return {
    text,
    confidence,
    bbox: unionBoxes(words.map((word) => bboxOf(word.left, word.top, word.width, word.height))),
  };
}

function weightedConfidence(items: readonly { text: string; confidence: number | null }[]): number | null {
  let totalWeight = 0;
  let weightedSum = 0;
  for (const item of items) {
    if (item.confidence === null) continue;
    const weight = Math.max(item.text.length, 1);
    weightedSum += item.confidence * weight;
    totalWeight += weight;
  }
  if (totalWeight === 0) return null;
  return weightedSum / totalWeight;
}

function bboxOf(left: number, top: number, width: number, height: number): BBox {
  return { x: left, y: top, width, height };
}

function unionBoxes(boxes: readonly (BBox | null)[]): BBox | null {
  const valid = boxes.filter((box): box is BBox => box !== null);
  if (valid.length === 0) return null;
  let left = valid[0]!.x;
  let top = valid[0]!.y;
  let right = valid[0]!.x + valid[0]!.width;
  let bottom = valid[0]!.y + valid[0]!.height;
  for (let index = 1; index < valid.length; index += 1) {
    const box = valid[index]!;
    left = Math.min(left, box.x);
    top = Math.min(top, box.y);
    right = Math.max(right, box.x + box.width);
    bottom = Math.max(bottom, box.y + box.height);
  }
  return { x: left, y: top, width: right - left, height: bottom - top };
}
