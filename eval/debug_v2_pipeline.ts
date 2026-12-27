import { normalizeFrame } from '../src/extract/v2/image.js';
import { registerSummary } from '../src/extract/v2/register.js';
import { REFERENCE_STRIP } from '../src/extract/v2/referenceStrip.js';
import { segmentSummary } from '../src/extract/v2/index.js';
import sharp from 'sharp';

async function main() {
  const path = 'C:/Users/ianas/OneDrive/Desktop/scanner/ocr-v2/frontend/src/ocr/v2/eval/fixtures/wa-1.png';
  
  // Load image
  const { data, info } = await sharp(path).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  console.log('Loaded:', info.width, 'x', info.height, 'data length:', data.length);
  
  // Normalize
  const rgba = { data, width: info.width, height: info.height };
  const { plane, bounds, scale } = normalizeFrame(rgba);
  console.log('Normalized plane:', plane.width, 'x', plane.height, 'scale:', scale);
  console.log('Bounds:', JSON.stringify(bounds));
  
  // Register
  const registration = registerSummary(plane, REFERENCE_STRIP);
  console.log('Registration:', JSON.stringify({ ok: registration.ok, score: registration.score, scale: registration.scale, originX: registration.originX, originY: registration.originY, pitch: registration.pitch, reason: registration.reason }));
  
  // Segment
  const seg = segmentSummary(rgba);
  console.log('Segmentation ok:', seg.registration.ok);
  console.log('Fields:', Object.keys(seg.fields));
  for (const [name, f] of Object.entries(seg.fields)) {
    console.log(`  ${name}: glyphs=${f.glyphs.length}, contrast=${f.contrast.toFixed(1)}, issues=${f.issues.join(',')}`);
    if (f.glyphs.length > 0) {
      const g = f.glyphs[0]!;
      console.log(`    first glyph: kind=${g.kind}, rect=(${g.rect.x},${g.rect.y},${g.rect.w}x${g.rect.h})`);
    }
  }
}

main();
