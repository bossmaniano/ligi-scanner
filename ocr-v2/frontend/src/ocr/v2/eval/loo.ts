/** Leave-one-image-out digit accuracy: train on every OTHER raw-capture fixture, read the held-out one. Honest generalisation estimate. */
import fs from "node:fs"; import path from "node:path"; import { PNG } from "pngjs";
import { segmentSummary } from "../index"; import { STAT_ORDER } from "../layout"; import { glyphVector, readNumber, type Sample } from "../classify";
import type { Truth } from "./schema"; import type { Plane, Polarity, Glyph } from "../types";

const dir = path.resolve("src/ocr/v2/eval/fixtures");
const load = fs.readdirSync(dir).filter((f) => f.endsWith(".json")).sort().map((f) => ({ truth: JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")) as Truth, png: PNG.sync.read(fs.readFileSync(path.join(dir, f.replace(".json", ".png")))) }))
  .filter((x) => x.truth.quality === "raw-capture");
type Field = { name: string; value: number; pct: boolean; glyphs: Glyph[]; plane: Plane; pol: Polarity };
const scans = load.map(({ truth, png }) => {
  const scan = segmentSummary({ data: png.data, width: png.width, height: png.height }); const fs_: Field[] = [];
  const add = (name: string, value: number, pct: boolean, pol: Polarity) => fs_.push({ name, value, pct, glyphs: scan.fields[name]!.glyphs, plane: scan.plane, pol });
  add("score.home", truth.score[0], false, "dark-on-light"); add("score.away", truth.score[1], false, "dark-on-light");
  for (const k of STAT_ORDER) { add(`${k}.home`, truth.stats[k][0], k === "possession", "light-on-dark"); add(`${k}.away`, truth.stats[k][1], k === "possession", "light-on-dark"); }
  return { id: truth.id, fields: fs_ };
});
function samplesFrom(ex: number): Sample[] {
  const out: Sample[] = [];
  scans.forEach((s, i) => { if (i === ex) return; for (const f of s.fields) { const digits = f.glyphs.filter((g) => g.kind === "digit"); const str = String(f.value); if (digits.length !== str.length) continue; digits.forEach((g, j) => out.push({ digit: Number(str[j]), vec: glyphVector(f.plane, g, f.pol) })); } });
  return out;
}
let ok = 0, n = 0; const miss: string[] = [];
scans.forEach((s, i) => { const tr = samplesFrom(i); for (const f of s.fields) { n++; const r = readNumber(f.plane, f.glyphs, f.pol, tr); if (r?.candidates[0]?.value === f.value) ok++; else miss.push(`${s.id} ${f.name} want ${f.value} got ${r?.candidates.slice(0, 2).map((c) => `${c.value}(${c.p.toFixed(2)})`).join(",") ?? "-"}`); } });
console.log(`leave-one-image-out: ${ok}/${n} fields = ${(100 * ok / n).toFixed(1)}%  (train size ~${samplesFrom(0).length} glyphs)`); miss.forEach((m) => console.log("  ✗", m));
