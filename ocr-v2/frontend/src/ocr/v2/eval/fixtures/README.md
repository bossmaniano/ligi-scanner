# Fixtures

Each fixture is `NAME.png` + `NAME.json` (see `../schema.ts`).

**Use raw captures**: the original uploaded file, byte-for-byte, not a screenshot of the app. Set `"quality": "raw-capture"` so it counts toward the gate.
Aim for 10+ covering: phone, console capture, PC, JPEG-recompressed, 2-digit stats (e.g. passes 123), 2-digit scores (10-3), tie scores, and every known failure (`8-5`, `4-null`, `7-45`).

`wa-1..wa-4` are WhatsApp phone captures (truth hand-read from the images). `001.png` is a debug-UI crop (quality `debug-ui-crop`) and is excluded from the gate.

Run: `npx tsx src/ocr/v2/eval/run-eval.ts [--reader ./myReader.ts] [--min 0.95]`
A reader is a default-exported `(glyphs, plane) => number | null`.
