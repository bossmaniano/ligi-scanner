import { detectRoi } from '../src/crop/detectRoi.js';
import { cropRegions } from '../src/crop/crop.js';
import { createDefaultOcrProvider, recognizeBuffer, type OcrConfig } from '../src/extract/ocr.js';
import { TABLE_OCR_CONFIG } from '../src/crop/types.js';
import { flattenRawText } from '../src/extract/parseFullTime.js';

const imagePath = 'C:/Users/ianas/OneDrive/Desktop/scanner/template/example/WhatsApp Image 2026-12-18 at 13.28.54.jpeg';

const provider = createDefaultOcrProvider();
const fullOcr = await provider.recognize(imagePath);
const roiDetection = detectRoi({ blocks: fullOcr.blocks });

if (roiDetection.bounds.statsTable !== null) {
  const regions = await cropRegions(imagePath, roiDetection.bounds);
  if (regions.statsTable?.buffer) {
    console.log('=== TABLE CROP PSM 3 ===');
    const psm3 = await recognizeBuffer(provider, regions.statsTable.buffer, TABLE_OCR_CONFIG);
    for (const l of flattenRawText(psm3.blocks)) {
      console.log(JSON.stringify(l.text) + ' | conf=' + l.confidence);
    }
    
    console.log('\n=== TABLE CROP PSM 6 ===');
    const psm6Config: OcrConfig = { psm: 6, oem: 3, upscale: 2, contrast: 1.2 };
    const psm6 = await recognizeBuffer(provider, regions.statsTable.buffer, psm6Config);
    for (const l of flattenRawText(psm6.blocks)) {
      console.log(JSON.stringify(l.text) + ' | conf=' + l.confidence);
    }
  }
}
