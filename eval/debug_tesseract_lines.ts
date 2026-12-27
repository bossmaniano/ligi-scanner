import { detectRoi } from '../src/crop/detectRoi.js';
import { createDefaultOcrProvider, recognizeWithConfig } from '../src/extract/ocr.js';

async function main() {
  const path = 'C:/Users/ianas/OneDrive/Desktop/scanner/template/example/WhatsApp Image 2026-12-18 at 13.28.54.jpeg';
  
  const provider = createDefaultOcrProvider();
  const fullOcr = await provider.recognize(path);
  const roiDetection = detectRoi({ blocks: fullOcr.blocks });
  console.log('ROI bounds:', JSON.stringify(roiDetection.bounds, null, 2));
  
  console.log('\n=== ALL PSM 3 LINES ===');
  for (const block of fullOcr.blocks) {
    for (const line of block.lines) {
      if (line.text.trim() !== '') {
        const cx = line.bbox ? line.bbox.x + line.bbox.width / 2 : 0;
        const cy = line.bbox ? line.bbox.y + line.bbox.height / 2 : 0;
        console.log(`  y=${cy.toFixed(0)} x=${cx.toFixed(0)} ${JSON.stringify(line.text)} conf=${line.confidence}`);
      }
    }
  }
  
  console.log('\n=== PSM 6 LINES ===');
  try {
    const psm6 = await recognizeWithConfig(provider, path, { psm: 6, oem: 3, upscale: 2, contrast: 1.2 });
    for (const block of psm6.blocks) {
      for (const line of block.lines) {
        if (line.text.trim() !== '') {
          const cx = line.bbox ? line.bbox.x + line.bbox.width / 2 : 0;
          const cy = line.bbox ? line.bbox.y + line.bbox.height / 2 : 0;
          console.log(`  y=${cy.toFixed(0)} x=${cx.toFixed(0)} ${JSON.stringify(line.text)} conf=${line.confidence}`);
        }
      }
    }
  } catch (e) { console.log('PSM 6 failed:', e); }
  
  console.log('\n=== PSM 11 LINES ===');
  try {
    const psm11 = await recognizeWithConfig(provider, path, { psm: 11, oem: 3, upscale: 3, contrast: 1.5 });
    for (const block of psm11.blocks) {
      for (const line of block.lines) {
        if (line.text.trim() !== '') {
          const cx = line.bbox ? line.bbox.x + line.bbox.width / 2 : 0;
          const cy = line.bbox ? line.bbox.y + line.bbox.height / 2 : 0;
          console.log(`  y=${cy.toFixed(0)} x=${cx.toFixed(0)} ${JSON.stringify(line.text)} conf=${line.confidence}`);
        }
      }
    }
  } catch (e) { console.log('PSM 11 failed:', e); }
}

main();
