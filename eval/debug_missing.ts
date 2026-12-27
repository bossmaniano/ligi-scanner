import { scanImage } from '../src/extract/scan.js';

const r = await scanImage('C:/Users/ianas/OneDrive/Desktop/scanner/template/example/WhatsApp Image 2026-12-18 at 13.28.54.jpeg');
console.log('STATUS:', r.status);
console.log('ADVISORIES:', r.advisories.map(a => `${a.code}: ${a.message}`).join('\n  '));
console.log('\nRAW LINES:');
for (const l of r.rawText) {
  console.log(JSON.stringify(l.text) + ' | conf=' + l.confidence);
}
console.log('\nMISSING STATS:', r.advisories.filter((a) => a.code === 'missing_stat').map((a) => a.stat).join(', ') || 'none');

// We need to access readStats somehow - it's not in ScanResult. Let me check.
