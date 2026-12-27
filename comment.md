# Code Comments — Phase 2 Service-Boundary Checks

## Summary of Changes

### 1. Modified: `lab/dev.ts`

#### a) Request timeout increased (30s → 2min)
- `REQUEST_TIMEOUT_MS` changed from `30_000` to `120_000` (2 minutes).
- Reason: Tesseract OCR with multiple passes (PSM 3, 6, 11) on a 1600×738 image takes ~40–50 seconds. A 30-second socket timeout was destroying connections mid-OCR, causing "socket hang up" on the client.
- `server.setTimeout(REQUEST_TIMEOUT_MS)` with `server.on('timeout', ...)` destroys idle sockets only after 2 minutes of inactivity.

#### b) Real buffer MIME validation added (`validateImageBuffer`)
- New function validates uploaded image buffers **before** any file is written to disk.
- Three-layer validation:
  1. **Extension check** — only `.jpg`, `.jpeg`, `.png`, `.webp` allowed.
  2. **Magic-byte check** — inspects the first 2–4 bytes of the buffer for JPEG (`0xff 0xd8 0xff`), PNG (`0x89 0x50 0x4e 0x47`), or WebP (`0x52 0x49 0x46 0x46` RIFF) signatures.
  3. **Sharp decode check** — `sharp(buffer).metadata()` confirms the buffer is a real, decodable image with valid width/height > 0.
- Returns detected MIME type on success, `null` on failure.
- **No temp files written to disk** if validation fails — `writeFile` is only called after `validateImageBuffer` passes.

#### c) Oversized upload returns 413 (was 400)
- `body.length > MAX_UPLOAD_BYTES` (10 MB) now returns HTTP `413 Payload Too Large` instead of `400 Bad Request`.
- Other validation failures (bad content-type, invalid multipart, unsupported type, invalid image) still return `400`.

#### d) `debug` strictly `null` unless explicitly requested
- `debugEnabled(req)` checks `?debug=1` query parameter.
- Upload form field `debug === 'true'` is also checked.
- Fixture JSON body `parsed.debug === true` is checked.
- All three paths are OR'd together: `debug = debugEnabled(req) || upload.fields['debug'] === 'true'` (upload) or `debug = debugEnabled(req) || debugFromBody === true` (fixture).
- If none of these are present, `debug` is `null`.
- All error responses (503 OCR unavailable, 400 validation, 500 scan failure) explicitly set `debug: null`.

#### e) CORS allowlist (Ligi's local dev origin)
- `ALLOWED_ORIGINS = new Set(['http://localhost:5173', 'http://localhost:5179'])`.
- `corsOrigin(req)` echoes back only allowed origins with `Vary: Origin` header.
- Applied to all JSON responses, CORS preflight (OPTIONS), and fixture image streaming.
- Origins not in the allowlist receive no `Access-Control-Allow-Origin` header.

#### f) All `json()` calls updated
- Signature: `json(res: ServerResponse, req: IncomingMessage, status: number, body: unknown)`.
- Every call site passes `req` for origin-aware CORS headers.

### 2. Verification — Type checks

| Command | Result |
|---------|--------|
| `npm run typecheck` | Zero errors |
| `npm run typecheck:ui` | Zero errors |

### 3. Verification — Live smoke test (lab server on `:4000`)

| Request | Status | Latency | debug |
|---------|--------|---------|-------|
| `GET /api/health` | `200` | 134ms | N/A |
| `POST /api/scan` (bad content-type, no file) | `400` | 51ms | N/A |
| `POST /api/scan` (image, no `debug=1`) | `200` | 40,812ms | `null` ✅ |
| `POST /api/scan` (image, `?debug=1`) | `200` | 49,954ms | present (all 4 regions: scoreBanner, tableCrop, homeValues, awayValues) ✅ |
| `GET /api/health` (server alive after scans) | `200` | 62ms | N/A |

### 4. `contractVersion: "1.0"` preserved

`src/contract/scanner-contract.v1.ts` defines `CONTRACT_VERSION = '1.0' as const` and `ORIENTATION = 'left_home_right_away' as const`. No changes were made to this file during Phase 2 — it remains intact.

### 5. `VITE_SCANNER_API_URL` / proxy setup for Ligi dev

The Vite dev server (`ui/vite.config.ts`) already proxies `/api` to `http://localhost:4000`:

```ts
server: {
  proxy: {
    '/api': {
      target: 'http://localhost:4000',
      changeOrigin: true,
    },
  },
},
```

For production or other environments, set `VITE_SCANNER_API_URL` to the scanner API base URL (e.g., `http://localhost:4000`). The UI code uses `const API_BASE = '/api'` which relies on the Vite proxy in dev. In production, `API_BASE` should be updated to point to the deployed scanner API, or `VITE_SCANNER_API_URL` should be used to override it.

### AGENT.md Compliance

- Strict TS: no `any`, `strict: true`, `noUncheckedIndexedAccess`, `noUnusedLocals`, `verbatimModuleSyntax`.
- `src/` free of React/DOM imports (changes only in `lab/dev.ts`).
- No silent zero-clobbering: scores remain `number | null`; missing stats default to `0`.
- No `backend/` or generated monorepo files copied.
- Non-destructive edits: existing code preserved; only fixes and additions.
