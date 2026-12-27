import { detectRoi } from '../src/crop/detectRoi.js';
import { cropRegions } from '../src/crop/crop.js';
import { createDefaultOcrProvider, recognizeBuffer } from '../src/extract/ocr.js';
import { TABLE_OCR_CONFIG } from '../src/crop/types.js';
import { flattenRawText } from '../src/extract/parseFullTime.js';

const imagePath = 'C:/Users/ianas/OneDrive/Desktop/scanner/template/example/WhatsApp Image 2026-12-18 at 13.28.54.jpeg';

const provider = createDefaultOcrProvider();
const fullOcr = await provider.recognize(imagePath);
const roiDetection = detectRoi({ blocks: fullOcr.blocks });
console.log('ROI bounds:', JSON.stringify(roiDetection.bounds, null, 2));
console.log('hasUsableRoi:', roiDetection.bounds.statsTable !== null);

if (roiDetection.bounds.statsTable !== null) {
  const regions = await cropRegions(imagePath, roiDetection.bounds);
  if (regions.statsTable?.buffer) {
    const tableOcr = await recognizeBuffer(provider, regions.statsTable.buffer, TABLE_OCR_CONFIG);
    console.log('\n=== TABLE CROP OCR (PSM 3) ===');
    for (const l of flattenRawText(tableOcr.blocks)) {
      console.log(JSON.stringify(l.text) + ' | conf=' + l.confidence);
    }
  }
  if (regions.homeValues?.buffer) {
    const homeOcr = await recognizeBuffer(provider, regions.homeValues.buffer, TABLE_OCR_CONFIG);
    console.log('\n=== HOME VALUES CROP OCR (PSM 3) ===');
    for (const l of flattenRawText(homeOcr.blocks)) {
      console.log(JSON.stringify(l.text) + ' | conf=' + l.confidence);
    }
  }
  if (regions.awayValues?.buffer) {
    const awayOcr = await recognizeBuffer(provider, regions.awayValues.buffer, TABLE_OCR_CONFIG);
    console.log('\n=== AWAY VALUES CROP OCR (PSM 3) ===');
    for (const l of flattenRawText(awayOcr.blocks)) {
      console.log(JSON.stringify(l.text) + ' | conf=' + l.confidence);
    }
  }
}
