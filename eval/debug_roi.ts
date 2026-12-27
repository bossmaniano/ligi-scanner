import { detectRoi } from '../src/crop/detectRoi.js';
import { createDefaultOcrProvider } from '../src/extract/ocr.js';

const imagePath = 'C:/Users/ianas/OneDrive/Desktop/scanner/template/example/WhatsApp Image 2026-12-19 at 12.32.34.jpeg';

const provider = createDefaultOcrProvider();
const fullOcr = await provider.recognize(imagePath);
const roiDetection = detectRoi({ blocks: fullOcr.blocks });
console.log('ROI bounds:', JSON.stringify(roiDetection.bounds, null, 2));

console.log('\n=== ALL RAW LINES ===');
for (const block of fullOcr.blocks) {
  for (const line of block.lines) {
    if (line.text.trim() !== '') {
      const cx = line.bbox ? line.bbox.x + line.bbox.width / 2 : 0;
      console.log(JSON.stringify(line.text) + ' | cx=' + cx.toFixed(0) + ' | y=' + line.bbox?.y);
    }
  }
}
