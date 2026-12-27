import { scanImage } from '../src/extract/scan.js';

const imagePath = process.argv[2];
if (imagePath === undefined) {
  process.stderr.write('Error: missing image path argument.\n');
  process.exit(1);
}

void (async () => {
  const result = await scanImage(imagePath, { minStatsForOk: 13, preferV2: false });
  console.log('=== RAW TEXT LINES ===');
  for (const item of result.rawText) {
    const y = item.bbox?.y ?? -1;
    const x = item.bbox?.x ?? -1;
    const conf = item.confidence === null ? 'null' : item.confidence.toFixed(3);
    console.log(`y=${y.toString().padStart(4)} x=${x.toString().padStart(4)} conf=${conf.padStart(7)} | ${item.text}`);
  }
})();
