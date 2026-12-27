import { scanImage } from '../src/extract/scan.js';

const files = [
  'C:/Users/ianas/OneDrive/Desktop/LIGI/LIGI/design-ref/Screenshot 2026-12-10 011922.png',
  'C:/Users/ianas/OneDrive/Desktop/LIGI/LIGI/design-ref/Screenshot 2026-12-10 011940.png',
  'C:/Users/ianas/OneDrive/Desktop/LIGI/LIGI/design-ref/Screenshot 2026-12-10 011959.png',
  'C:/Users/ianas/OneDrive/Desktop/LIGI/LIGI/design-ref/Screenshot 2026-12-10 012010.png',
];

for (const f of files) {
  console.log(`\n=== ${f.split('/').pop()} ===`);
  try {
    const r = await scanImage(f);
    console.log('STATUS:', r.status);
    console.log('RAW LINES:');
    for (const l of r.rawText) {
      console.log('  ' + JSON.stringify(l.text) + ' | conf=' + l.confidence);
    }
    console.log('ADVISORIES:', r.advisories.map(a => a.code).join(', '));
  } catch (e) {
    console.log('ERROR:', e);
  }
}
