import { scanImage } from '../src/extract/scan.js';

const imagePath = 'C:/Users/ianas/OneDrive/Desktop/scanner/template/example/WhatsApp Image 2026-12-19 at 12.32.34.jpeg';
const r = await scanImage(imagePath);
console.log('STATUS:', r.status);
console.log('ADVISORIES:', r.advisories.map(a => `${a.code}: ${a.message}`).join('\n  '));
console.log('\nALL RAW LINES:');
for (const l of r.rawText) {
  console.log(JSON.stringify(l.text) + ' | conf=' + l.confidence);
}
