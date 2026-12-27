import { scanImage } from '../src/extract/scan.js';

const r = await scanImage('template/template.jpeg');
console.log('STATUS:', r.status);
console.log('--- ALL RAW TEXT LINES ---');
for (const l of r.rawText) {
  console.log(JSON.stringify(l.text) + ' | conf=' + l.confidence);
}
console.log('--- META ---');
console.log(JSON.stringify(r.meta, null, 2));
