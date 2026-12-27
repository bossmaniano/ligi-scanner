import { scanImage } from '../src/extract/scan.js';

const r = await scanImage('C:/Users/ianas/OneDrive/Desktop/LIGI/LIGI/frontend/src/ocr/v2/eval/fixtures/001.png');
console.log('STATUS:', r.status);
console.log('RAW LINES:');
for (const l of r.rawText) {
  console.log(JSON.stringify(l.text) + ' | conf=' + l.confidence + ' | bbox=' + JSON.stringify(l.bbox));
}
