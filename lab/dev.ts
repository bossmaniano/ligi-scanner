import sharp from 'sharp';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { execFile } from 'node:child_process';
import { createReadStream, existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { writeFile, unlink } from 'node:fs/promises';

import { scanImage } from '../src/extract/scan.js';
import { resolveTesseractBinary } from '../src/extract/ocr.js';

const PORT = 4000;
const FIXTURES_DIR = join(process.cwd(), 'fixtures');
const TEMP_DIR = tmpdir();

// Allowed CORS origins for Ligi's local dev origin.
// Browsers enforce the CORS policy; only listed origins are echoed back.
const ALLOWED_ORIGINS = new Set<string>(['http://localhost:5173', 'http://localhost:5179']);

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB
const REQUEST_TIMEOUT_MS = 120_000; // 2 minutes — OCR can take >30s on large images

const IMAGE_MIME_TYPES = new Set<string>([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
]);

// Magic-byte signatures for supported image types. Used for real buffer
// validation before any file is written to disk.
const IMAGE_MAGIC_BYTES: Record<string, Buffer> = {
  'image/jpeg': Buffer.from([0xff, 0xd8, 0xff]),
  'image/png': Buffer.from([0x89, 0x50, 0x4e, 0x47]),
  'image/webp': Buffer.from([0x52, 0x49, 0x46, 0x46]), // RIFF
};

function detectBufferMime(buffer: Buffer): string | null {
  if (buffer.length < 4) return null;
  for (const [mime, signature] of Object.entries(IMAGE_MAGIC_BYTES)) {
    if (buffer.subarray(0, signature.length).equals(signature)) return mime;
  }
  return null;
}

/**
 * Validate that a buffer is a decodable image of a supported type.
 * Returns the detected MIME type on success, or null on failure.
 * Does not write anything to disk.
 */
async function validateImageBuffer(buffer: Buffer, filename: string): Promise<string | null> {
  // 1) Extension check
  const ext = filename.toLowerCase().slice(filename.lastIndexOf('.'));
  if (!['.jpg', '.jpeg', '.png', '.webp'].includes(ext)) return null;

  // 2) Magic-byte check (real buffer content, not just extension)
  const bufferMime = detectBufferMime(buffer);
  if (bufferMime === null) return null;

  // 3) sharp decode check — confirms the buffer is a real, decodable image
  try {
    const metadata = await sharp(buffer).metadata();
    if (!metadata.width || !metadata.height || metadata.width <= 0 || metadata.height <= 0) {
      return null;
    }
    return bufferMime;
  } catch {
    return null;
  }
}

function corsOrigin(req: IncomingMessage): string | null {
  const origin = req.headers['origin'];
  if (typeof origin === 'string' && ALLOWED_ORIGINS.has(origin)) return origin;
  return null;
}

function debugEnabled(req: IncomingMessage): boolean {
  try {
    return new URL(req.url ?? '/', `http://localhost:${PORT}`).searchParams.get('debug') === '1';
  } catch {
    return false;
  }
}

async function readBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

function json(res: ServerResponse, req: IncomingMessage, status: number, body: unknown): void {
  const payload = typeof body === 'string' ? body : JSON.stringify(body);
  const origin = corsOrigin(req);
  const headers: Record<string, string | number> = {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(payload),
  };
  if (origin !== null) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Vary'] = 'Origin';
  }
  res.writeHead(status, headers);
  res.end(payload);
}

function checkTesseractInstalled(): Promise<boolean> {
  return new Promise((resolve) => {
    const tesseract = resolveTesseractBinary();
    execFile(tesseract, ['--version'], { encoding: 'utf8' }, (error) => {
      resolve(error === null || error.code !== 'ENOENT');
    });
  });
}

async function handleHealth(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const ocrInstalled = await checkTesseractInstalled();
  // Always return 200: the dev API itself is healthy. OCR availability is
  // reported in the body so the UI can render a setup banner without a
  // browser console resource error (no 503 "failed to load resource").
  json(res, req, 200, {
    ok: true,
    ocrInstalled,
    message: ocrInstalled
      ? 'OCR backend (tesseract) is installed.'
      : 'Tesseract OCR binary not found. Install tesseract-ocr (e.g. `winget install tesseract-ocr` or `choco install tesseract`) and restart the lab server to scan images.',
  });
}

async function handleFixturesList(req: IncomingMessage, res: ServerResponse): Promise<void> {
  let names: string[] = [];
  try {
    names = readdirSync(FIXTURES_DIR)
      .filter((name) => !name.endsWith('.expected.json') && !name.startsWith('.'))
      .sort();
  } catch {
    names = [];
  }
  json(res, req, 200, names);
}

async function handleFixtureImage(req: IncomingMessage, res: ServerResponse, name: string): Promise<void> {
  const safeName = name.replace(/[/\\]/g, '');
  const filePath = join(FIXTURES_DIR, safeName);
  if (!existsSync(filePath) || !statSync(filePath).isFile()) {
    json(res, req, 404, { error: `Fixture not found: ${safeName}` });
    return;
  }
  const stream = createReadStream(filePath);
  const origin = corsOrigin(req);
  const headHeaders: Record<string, string | number> = {
    'Content-Type': 'application/octet-stream',
  };
  if (origin !== null) {
    headHeaders['Access-Control-Allow-Origin'] = origin;
    headHeaders['Vary'] = 'Origin';
  }
  res.writeHead(200, headHeaders);
  stream.pipe(res);
}

function parseBoundary(contentType: string | undefined): string | null {
  if (!contentType) return null;
  const match = contentType.match(/boundary=("?)([^;"]+)\1/);
  return match ? match[2] : null;
}

async function parseSingleFileUpload(body: Buffer, contentType: string | undefined): Promise<{
  fieldname: string;
  filename: string;
  data: Buffer;
  fields: Record<string, string>;
}> {
  const boundary = parseBoundary(contentType);
  if (!boundary) throw new Error('Missing multipart boundary');

  const delimiter = Buffer.from(`\r\n--${boundary}`);
  const endDelimiter = Buffer.from(`\r\n--${boundary}--`);

  // Prepend \r\n so the first delimiter matches the body start
  // (multipart bodies begin with --boundary, not \r\n--boundary).
  const paddedBody = Buffer.concat([Buffer.from('\r\n'), body]);

  let start = 0;
  const firstDelim = paddedBody.indexOf(delimiter);
  if (firstDelim === -1) throw new Error('Malformed multipart body: no delimiter found');
  start = firstDelim + delimiter.length;

  let fieldname = '';
  let filename = '';
  const parts: Buffer[] = [];
  const fields: Record<string, string> = {};

  while (start < paddedBody.length) {
    const nextDelim = paddedBody.indexOf(delimiter, start);
    const endDelim = paddedBody.indexOf(endDelimiter, start);
    const partEnd =
      endDelim !== -1 && (nextDelim === -1 || endDelim < nextDelim) ? endDelim : nextDelim;
    if (partEnd === -1) break;

    const part = paddedBody.subarray(start, partEnd);
    const headerEnd = part.indexOf(Buffer.from('\r\n\r\n'));
    if (headerEnd === -1) {
      start = partEnd + delimiter.length;
      continue;
    }

    const headerBlock = part.subarray(0, headerEnd).toString('utf8');
    const dispMatch = headerBlock.match(/name="([^"]+)"/);
    const fileMatch = headerBlock.match(/filename="([^"]*)"/);
    if (dispMatch) fieldname = dispMatch[1];
    if (fileMatch) filename = fileMatch[1];

    const dataStart = headerEnd + '\r\n\r\n'.length;
    let data = part.subarray(dataStart);
    if (data.length >= 2 && data[data.length - 2] === 0x0d && data[data.length - 1] === 0x0a) {
      data = data.subarray(0, data.length - 2);
    }
    if (fileMatch && fieldname === 'file' && data.length > 0) {
      parts.push(data);
    } else if (dispMatch && !fileMatch) {
      fields[dispMatch[1]] = data.toString('utf8');
    }

    start = partEnd + delimiter.length;
    if (endDelim !== -1 && endDelim <= partEnd) break;
  }

  if (!fieldname) throw new Error('No file field in multipart body');
  if (parts.length === 0) throw new Error('No file data received');
  return { fieldname, filename, data: Buffer.concat(parts), fields };
}

async function handleScanUpload(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const ocrInstalled = await checkTesseractInstalled();
  if (!ocrInstalled) {
    // OCR unavailable: 503 for scan endpoints. Health endpoint stays 200
    // so the UI can render a setup banner without a browser console error.
    const now = new Date().toISOString();
    json(res, req, 503, {
      schemaVersion: 'fulltime-scan/1',
      contractVersion: '1.0',
      status: 'failed',
      imagePath: '',
      ocrProvider: 'tesseract-cli',
      homeStats: {},
      awayStats: {},
      confidence: { statsTable: null, overall: null },
      advisories: [],
      rawText: [],
      rawBlocks: [],
      errors: [
        'Tesseract OCR binary was not found. Install tesseract-ocr (e.g. `winget install tesseract-ocr` or `choco install tesseract`) and restart the lab server to scan images.',
      ],
      scannedAt: now,
      debug: null,
    });
    return;
  }

  // Validate MIME type and size before writing to disk.
  const contentType = req.headers['content-type'] ?? '';
  const mimeMatch = contentType.match(/^multipart\/form-data;\s*boundary=/) ? contentType : null;
  if (mimeMatch === null) {
    json(res, req, 400, { error: 'Missing or invalid multipart content-type' });
    return;
  }

  let body: Buffer;
  try {
    body = await readBody(req);
  } catch {
    json(res, req, 400, { error: 'Failed to read request body' });
    return;
  }

  if (body.length > MAX_UPLOAD_BYTES) {
    json(res, req, 413, {
      error: `Upload too large: ${body.length} bytes (max ${MAX_UPLOAD_BYTES})`,
    });
    return;
  }

  let upload: { filename: string; data: Buffer; fields: Record<string, string> };
  try {
    upload = await parseSingleFileUpload(body, req.headers['content-type']);
  } catch (err) {
    json(res, req, 400, { error: err instanceof Error ? err.message : 'Invalid upload' });
    return;
  }

  // Real buffer validation: extension + magic bytes + sharp decode check.
  // Nothing is written to disk if this fails.
  const detectedMime = await validateImageBuffer(upload.data, upload.filename);
  if (detectedMime === null) {
    json(res, req, 400, {
      error: `Invalid or unsupported image file: ${upload.filename}. Expected a decodable .jpg, .jpeg, .png or .webp image.`,
    });
    return;
  }

  const minStatsForOk = upload.fields['minStatsForOk']
    ? Number(upload.fields['minStatsForOk'])
    : undefined;
  const debug = debugEnabled(req) || upload.fields['debug'] === 'true';

  const tempName = `${randomUUID()}-${upload.filename.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
  const tempPath = join(TEMP_DIR, tempName);

  try {
    await writeFile(tempPath, upload.data);
    const result = await scanImage(tempPath, { minStatsForOk, debug });
    json(res, req, 200, result);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    json(res, req, 500, { error: 'Scan failed', message });
  } finally {
    try {
      await unlink(tempPath).catch(() => {
        /* best-effort cleanup */
      });
    } catch {
      /* ignore */
    }
  }
}

async function handleScanFixture(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const ocrInstalled = await checkTesseractInstalled();
  if (!ocrInstalled) {
    const now = new Date().toISOString();
    json(res, req, 503, {
      schemaVersion: 'fulltime-scan/1',
      contractVersion: '1.0',
      status: 'failed',
      imagePath: '',
      ocrProvider: 'tesseract-cli',
      homeStats: {},
      awayStats: {},
      confidence: { statsTable: null, overall: null },
      advisories: [],
      rawText: [],
      rawBlocks: [],
      errors: [
        'Tesseract OCR binary was not found. Install tesseract-ocr (e.g. `winget install tesseract-ocr` or `choco install tesseract`) and restart the lab server to scan images.',
      ],
      scannedAt: now,
      debug: null,
    });
    return;
  }

  let body: Buffer;
  try {
    body = await readBody(req);
  } catch {
    json(res, req, 400, { error: 'Failed to read request body' });
    return;
  }

  let filename: string;
  let minStatsForOk: number | undefined;
  let debugFromBody: unknown;
  try {
    const parsed = JSON.parse(body.toString('utf8'));
    if (typeof parsed.filename !== 'string') throw new Error('filename is required');
    filename = parsed.filename;
    if (parsed.minStatsForOk !== undefined) {
      const v = Number(parsed.minStatsForOk);
      if (Number.isFinite(v)) minStatsForOk = v;
    }
    debugFromBody = parsed.debug;
  } catch (err) {
    json(res, req, 400, { error: err instanceof Error ? err.message : 'Invalid request body' });
    return;
  }

  const debug = debugEnabled(req) || debugFromBody === true;

  const safeName = filename.replace(/[/\\]/g, '');
  const imagePath = join(FIXTURES_DIR, safeName);
  if (!existsSync(imagePath) || !statSync(imagePath).isFile()) {
    json(res, req, 404, { error: `Fixture not found: ${safeName}` });
    return;
  }

  try {
    const result = await scanImage(imagePath, { minStatsForOk, debug });
    json(res, req, 200, result);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    json(res, req, 500, { error: 'Fixture scan failed', message });
  }
}

async function onRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? '/', `http://localhost:${PORT}`);
  const pathname = url.pathname;

  // CORS preflight
  if (req.method === 'OPTIONS') {
    const origin = corsOrigin(req);
    const headers: Record<string, string> = {
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    };
    if (origin !== null) {
      headers['Access-Control-Allow-Origin'] = origin;
      headers['Vary'] = 'Origin';
    }
    res.writeHead(204, headers);
    res.end();
    return;
  }

  try {
    if (req.method === 'GET' && pathname === '/api/health') {
      await handleHealth(req, res);
      return;
    }
    if (req.method === 'GET' && pathname === '/api/fixtures') {
      await handleFixturesList(req, res);
      return;
    }
    if (req.method === 'GET' && pathname.startsWith('/api/fixtures/')) {
      const name = pathname.slice('/api/fixtures/'.length);
      await handleFixtureImage(req, res, name);
      return;
    }
    if (req.method === 'POST' && pathname === '/api/scan') {
      await handleScanUpload(req, res);
      return;
    }
    if (req.method === 'POST' && pathname === '/api/scan-fixture') {
      await handleScanFixture(req, res);
      return;
    }
    json(res, req, 404, { error: `Not found: ${req.method} ${pathname}` });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    json(res, req, 500, { error: 'Internal server error', message });
  }
}

const server = createServer(onRequest);

server.listen(PORT, () => {
  // eslint-disable-next-line no-console
  console.log(`[lab] dev API listening on http://localhost:${PORT}`);
});

server.setTimeout(REQUEST_TIMEOUT_MS);

server.on('timeout', (socket) => {
  // eslint-disable-next-line no-console
  console.warn('[lab] socket timeout, destroying');
  socket.destroy();
});

process.on('unhandledRejection', (err) => {
  // eslint-disable-next-line no-console
  console.error('[lab] unhandledRejection:', err);
});
