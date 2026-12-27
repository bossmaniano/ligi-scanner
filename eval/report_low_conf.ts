import { scanImage } from '../src/extract/scan.js';
import type { FullTimeStatKey } from '../src/extract/types.js';

const images = [
  'WhatsApp Image 2026-12-18 at 13.28.54.jpeg',
  'WhatsApp Image 2026-12-18 at 14.53.10.jpeg',
  'WhatsApp Image 2026-12-19 at 18.28.38 (1).jpeg',
  'WhatsApp Image 2026-12-19 at 18.28.40 (1).jpeg',
];

const base = 'C:/Users/ianas/OneDrive/Desktop/scanner/template/example/';

for (const img of images) {
  const path = base + img;
  console.log('========================================');
  console.log(`IMAGE: ${img}`);
  console.log('========================================');

  const r = await scanImage(path, { minStatsForOk: 13 });
  console.log(`STATUS: ${r.status}`);
  console.log(`CONFIDENCE: statsTable=${r.confidence.statsTable} overall=${r.confidence.overall}`);
  console.log(`ADVISORIES (${r.advisories.length}):`);
  for (const a of r.advisories) {
    console.log(`  - ${a.code}: ${a.message}`);
  }

  console.log('\nPARSED STATS (Home / Away):');
  for (const key of Object.keys(r.homeStats).sort() as FullTimeStatKey[]) {
    const h = r.homeStats[key];
    const a = r.awayStats[key];
    const hText = h === undefined ? '-' : String(h);
    const aText = a === undefined ? '-' : String(a);
    console.log(`  ${key.padEnd(20)} ${hText.padStart(5)} / ${aText.padStart(5)}`);
  }

  // Missing stats from advisories
  const missingStats = r.advisories
    .filter((a) => a.code === 'missing_stat')
    .map((a) => a.stat!)
    .sort();
  console.log(`\nMISSING STATS (${missingStats.length}): ${missingStats.join(', ') || 'none'}`);
  console.log('\n');
}
