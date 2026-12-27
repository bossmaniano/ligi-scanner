/**
 * Usage:  npx tsx src/ocr/v2/eval/run-eval.ts [--reader ./path/to/reader.ts] [--min 0.95]
 * Reports, per fixture and per field:  registration ok?  glyph-pattern (segmentation) ok?  value ok? (if --reader)
 * Exit code 1 when raw-capture fixtures fall under --min, so it can gate CI.
 */
import fs from "node:fs"; import path from "node:path";
import { PNG } from "pngjs";
import { segmentSummary } from "../index";
import { STAT_ORDER } from "../layout";
import { expectedPattern, patternOf, type FieldReader, type Truth } from "./schema";

const args = process.argv.slice(2), arg = (n: string) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const min = Number(arg("--min") ?? 0.95);
const dir = path.resolve(arg("--dir") ?? path.join("src", "ocr", "v2", "eval", "fixtures"));

async function main(): Promise<void> {
const reader: FieldReader | null = arg("--reader") ? (await import(path.resolve(arg("--reader")!))).default : null;
type Row = { id: string; field: string; seg: boolean; val: boolean | null; raw: boolean };
const rows: Row[] = []; let regFail = 0, n = 0;

for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".json")).sort()) {
  const truth: Truth = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));
  const png = PNG.sync.read(fs.readFileSync(path.join(dir, f.replace(/\.json$/, ".png"))));
  const scan = segmentSummary({ data: png.data, width: png.width, height: png.height });
  const raw = truth.quality === "raw-capture"; n++;
  console.log(`\n${truth.id} [${truth.quality}/${truth.source}] registration=${scan.registration.ok ? "ok" : "FAIL"} ncc=${scan.registration.score.toFixed(2)} pitch=${scan.registration.pitch.toFixed(1)}`);
  if (!scan.registration.ok) { regFail++; for (const k of ["score", ...STAT_ORDER]) for (const s of ["home", "away"]) rows.push({ id: truth.id, field: `${k}.${s}`, seg: false, val: reader ? false : null, raw }); continue; }
  const want: Array<[string, number, boolean]> = [["score.home", truth.score[0], false], ["score.away", truth.score[1], false]];
  for (const k of STAT_ORDER) { want.push([`${k}.home`, truth.stats[k][0], k === "possession"], [`${k}.away`, truth.stats[k][1], k === "possession"]); }
  for (const [field, value, pct] of want) {
    const seg = scan.fields[field]!, got = patternOf(seg.glyphs), exp = expectedPattern(value, pct);
    const val = reader ? reader(seg.glyphs, scan.plane) === value : null;
    rows.push({ id: truth.id, field, seg: got === exp, val, raw });
    if (got !== exp || val === false) console.log(`  ✗ ${field.padEnd(22)} want ${String(value).padEnd(4)} pattern ${exp.padEnd(4)} got ${got || "-"} ${seg.issues.join(";")}`);
  }
}
const pct = (xs: boolean[]) => (xs.length ? (100 * xs.filter(Boolean).length / xs.length).toFixed(1) + "%" : "n/a");
const gate = rows.filter((r) => r.raw);
console.log(`\nfixtures=${n} registrationFailures=${regFail}`);
console.log(`segmentation accuracy  all=${pct(rows.map((r) => r.seg))}  raw-only=${pct(gate.map((r) => r.seg))}`);
if (reader) console.log(`value accuracy         all=${pct(rows.map((r) => r.val === true))}  raw-only=${pct(gate.map((r) => r.val === true))}`);
const score = gate.length ? gate.filter((r) => (reader ? r.val : r.seg)).length / gate.length : 1;
if (gate.length === 0) console.log("NOTE: no raw-capture fixtures yet, so the gate is not enforced. Add some.");
process.exit(score < min ? 1 : 0);
}
void main();
