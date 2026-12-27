import { scanImageV2 } from '../src/extract/v2/scanFromFile.js';

const path = 'C:/Users/ianas/OneDrive/Desktop/scanner/template/example/WhatsApp Image 2026-12-18 at 13.28.54.jpeg';
try {
  const r = await scanImageV2(path);
  console.log('STATUS:', r.status);
  console.log('OCR PROVIDER:', r.ocrProvider);
  console.log('CONFIDENCE:', JSON.stringify(r.confidence));
  console.log('HOME STATS:', JSON.stringify(r.homeStats));
  console.log('AWAY STATS:', JSON.stringify(r.awayStats));
  console.log('ADVISORIES:', r.advisories.map(a => a.code + ': ' + a.message).join(', '));
  console.log('ERRORS:', r.errors);
} catch (e) {
  console.log('ERROR:', e instanceof Error ? e.message : String(e));
}
