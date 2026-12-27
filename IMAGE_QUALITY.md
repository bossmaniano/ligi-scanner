# Image Quality Requirements — Ligi Full Time Scanner

## Overview

The scanner uses Tesseract OCR with multiple passes (PSM 3, PSM 6, PSM 11) and adaptive multi-threshold cropping to read eFootball Full Time stats from screenshots. Image quality directly determines how many of the 13 stat rows are recovered.

## Recommended Image Sources (Best to Worst)

| Source | Expected Result | Notes |
|--------|----------------|-------|
| Direct screenshot (device gallery) | `ok` on most images | Highest resolution, no recompression |
| Console capture (PS5/Xbox share) | `ok` on most images | Clean digital output |
| WhatsApp (media, not forwarded) | `ok` ~50-70% | Moderate compression, usually readable |
| WhatsApp (forwarded multiple times) | `low_confidence` likely | Heavy recompression, digits may be lost |
| Screenshot of a screen (photo) | `needs_crop` / `low_confidence` | Moiré patterns, glare, angle distortion |

## What Makes an Image Scanable

1. **Stat table fully visible** — All 13 rows (Possession through Saves) must be in frame
2. **Home and Away columns distinct** — Left column = Home, Right column = Away
3. **Legible digits** — Numbers should be sharp enough to read at 100% zoom
4. **Contrast** — Dark text on light background (or vice versa) with clear separation
5. **Straight orientation** — Image should be level, not rotated or skewed

## What Causes `low_confidence` / `missing_stat`

The scanner returns `low_confidence` when fewer than `minStatsForOk` (default: 13) of the 13 stat rows have readable digits. Common causes:

- **WhatsApp recompression** — Each forward degrades quality; digits blur into unreadable blobs
- **Partial table** — Some stat rows cut off at image edges
- **Low resolution** — Numbers too small for Tesseract to resolve
- **Glare / reflections** — Washed-out areas where digits become invisible
- **Dark mode screenshots** — Inverted colors reduce OCR accuracy

## Production Recommendation: `minStatsForOk`

For a system serving 1M+ players, not every image will be perfect. Use `minStatsForOk` to balance completeness vs. yield:

```
CLI:   tsx eval/scan.ts image.jpeg --min-stats 10
UI:    Set "Min stats for ok" to 10 (default 13 = all required)
API:   POST /api/scan with form field "minStatsForOk": 10
```

| minStatsForOk | Meaning | Yield | Use Case |
|--------------|---------|-------|----------|
| 13 (default) | All 13 stats required | Highest accuracy, lower yield | Dispute resolution, sign-off |
| 10 | At least 10/13 stats | Good balance | General match recording |
| 7 | At least 7/13 stats | Maximum yield | Casual logging, best-effort |

Missing stats default to `0` and emit `missing_stat` advisories — never silently fail.

## Testing Your Images

```bash
# Default: all 13 stats required
npx tsx eval/scan.ts image.jpeg

# Partial acceptance: 10/13 stats sufficient
npx tsx eval/scan.ts image.jpeg --min-stats 10

# Full JSON output for debugging
npx tsx eval/scan.ts image.jpeg --min-stats 10
```

Look for `missing_stat` advisories to identify which rows were unreadable.

---

# Debug Crop Inspection Mode

## Overview

A `Debug` mode lets you see the **exact cropped images the scanner feeds to OCR**, plus color-coded bounding-box overlays on the original screenshot. It is non-blocking: if ROI detection fails or falls back to full-frame, the original image is still shown and clearly labeled.

## Enable Debug

**API**
- Upload: `POST /api/scan?debug=1` with form field `debug=1`
- Fixture: `POST /api/scan-fixture` with JSON body `{ "filename": "...", "debug": true }`
- UI: toggle the **Debug** button in the Lab toolbar, then scan/upload or load a fixture.

## Debug payload (`result.debug`)

Only present when `debug` was requested; otherwise `null`.

```ts
interface DebugInfo {
  scoreBanner: DebugCrop | null; // top score banner (e.g. "2 - 1")
  tableCrop: DebugCrop | null;   // full stats table (all 13 rows)
  homeValues: DebugCrop | null;  // home column values
  awayValues: DebugCrop | null;  // away column values
  fallback: boolean;             // true when ROI fell back to full-frame
  imageWidth: number | null;
  imageHeight: number | null;
}

interface DebugCrop {
  bounds: BBox;              // pixel x, y, width, height (clamped to image)
  boundsNormalized: BBox | null; // 0–1 normalized coords
  dataUrl: string;           // data:image/png;base64,... — exact preprocessed OCR input
  size: number;              // bytes
  ocrText: string;           // raw OCR text read from this crop
  ocrConfidence: number | null; // per-crop OCR confidence
}
```

Regions map to UI labels:
| Region | UI label | Color |
|--------|----------|-------|
| `scoreBanner` | Score banner | cyan |
| `tableCrop` | Stats table | green |
| `homeValues` | Home column | amber |
| `awayValues` | Away column | rose |

## UI rendering (Lab, `ui/src/App.tsx`)

When Debug is on, a **Debug Crop Inspection** panel renders below the results:

- **Color-coded overlays** on the screenshot preview — dashed borders positioned from normalized bounds, each labeled with its pixel geometry.
- **Debug Crops strip** — each crop as a real `` (PNG data URL) beside the raw OCR text and confidence read from that crop.
- **Full-frame fallback** — if ROI detection fails, a banner reads "Full-frame fallback", the original image is shown without overlays, and the crop strip is omitted.

## Verification

```
npm run typecheck      → src/ clean (pre-existing eval/ pngjs errors unchanged)
npm run typecheck:ui   → clean, zero errors
```

Runtime e2e on `template/template.jpeg`: `status: ok`, `fallback: false`, all four regions return valid `data:image/png;base64,...` URLs with pixel + normalized bounds and per-crop OCR text/confidence. `forceFullImage: true` yields `fallback: true`.
