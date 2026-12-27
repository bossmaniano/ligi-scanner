/** Full pipeline on every raw-capture fixture:  npx tsx src/ocr/v2/eval/e2e.ts
 *  NOTE: shipped templates are trained on these same fixtures, so this is IN-SAMPLE. Use loo.ts for the honest number. */
import fs from "node:fs"; import path from "node:path"; import { PNG } from "pngjs";
import { scanSummary } from "../scan"; import { STAT_ORDER } from "../layout"; import type { Truth } from "./schema";
const dir = path.resolve("src/ocr/v2/eval/fixtures"); let ok = 0, n = 0;
for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".json")).sort()) {
  const t: Truth = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")); if (t.quality !== "raw-capture") continue;
  const png = PNG.sync.read(fs.readFileSync(path.join(dir, f.replace(".json", ".png"))));
  const r = scanSummary({ data: png.data, width: png.width, height: png.height });
  const want: Array<[string, number]> = [["score.home", t.score[0]], ["score.away", t.score[1]]];
  for (const k of STAT_ORDER) want.push([`${k}.home`, t.stats[k][0]], [`${k}.away`, t.stats[k][1]]);
  const bad = want.filter(([k, v]) => r.values[k] !== v); n += want.length; ok += want.length - bad.length;
  console.log(`${t.id} ${r.status} (${bad.length ? bad.map(([k, v]) => `${k} want ${v} got ${r.values[k]}`).join("; ") : "all 14 fields correct"})${r.issues.length ? "  issues: " + r.issues.join(" | ") : ""}`);
}
console.log(`\n${ok}/${n} fields correct (in-sample)`);
