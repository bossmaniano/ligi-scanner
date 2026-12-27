import { scanImageV2 } from '../src/extract/v2/scanFromFile.js';

const paths = [
  'C:/Users/ianas/OneDrive/Desktop/scanner/ocr-v2/frontend/src/ocr/v2/eval/fixtures/wa-1.png',
  'C:/Users/ianas/OneDrive/Desktop/scanner/ocr-v2/frontend/src/ocr/v2/eval/fixtures/wa-2.png',
  'C:/Users/ianas/OneDrive/Desktop/scanner/ocr-v2/frontend/src/ocr/v2/eval/fixtures/wa-3.png',
  'C:/Users/ianas/OneDrive/Desktop/scanner/ocr-v2/frontend/src/ocr/v2/eval/fixtures/wa-4.png',
];

for (const path of paths) {
  console.log('========================================');
  console.log(`IMAGE: ${path.split('/').pop()}`);
  console.log('========================================');
  try {
    const r = await scanImageV2(path);
    console.log('STATUS:', r.status);
    console.log('CONFIDENCE:', JSON.stringify(r.confidence));
    console.log('HOME STATS:', JSON.stringify(r.homeStats));
    console.log('AWAY STATS:', JSON.stringify(r.awayStats));
    console.log('ADVISORIES:', r.advisories.map(a => a.code + ': ' + a.message).join(', '));
    console.log('ERRORS:', r.errors);
  } catch (e) {
    console.log('ERROR:', e instanceof Error ? e.message : String(e));
  }
  console.log('');
}
