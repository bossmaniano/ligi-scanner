import { segmentSummary } from '../src/extract/v2/index.js';
import { readNumber } from '../src/extract/v2/classify.js';
import { GLYPH_TEMPLATES } from '../src/extract/v2/glyphTemplates.js';
import { validate } from '../src/extract/v2/validate.js';
import sharp from 'sharp';

async function main() {
  const path = 'C:/Users/ianas/OneDrive/Desktop/scanner/ocr-v2/frontend/src/ocr/v2/eval/fixtures/wa-1.png';
  
  const { data, width, height } = await sharp(path)
    .ensureAlpha()
    .raw()
    .toBuffer()
    .then(async (buf) => {
      const meta = await sharp(path).metadata();
      return { data: buf, width: meta.width!, height: meta.height! };
    });
  
  const rgba = { data, width, height };
  console.log('Loaded:', width, 'x', height, 'data length:', data.length);
  
  const seg = segmentSummary(rgba);
  console.log('Registration:', seg.registration.ok ? 'ok (score=' + seg.registration.score.toFixed(3) + ')' : 'FAILED');
  console.log('Fields:', Object.keys(seg.fields));
  
  for (const [name, f] of Object.entries(seg.fields)) {
    const pol = name.startsWith('score.') ? 'dark-on-light' : 'light-on-dark';
    console.log(`\n  ${name} (${pol}): glyphs=${f.glyphs.length}, contrast=${f.contrast.toFixed(1)}, issues=${f.issues.join(',')}`);
    if (f.glyphs.length > 0) {
      const read = readNumber(seg.plane, f.glyphs, pol, GLYPH_TEMPLATES);
      if (read) {
        console.log(`    candidates: ${read.candidates.map(c => c.value + '(' + c.p.toFixed(2) + ')').join(', ')}`);
        console.log(`    digitP: ${read.digitP.map(p => p.toFixed(2)).join(', ')}`);
      } else {
        console.log(`    readNumber returned null`);
      }
    }
  }
  
  // Try validation
  const reads: Record<string, import('../src/extract/v2/classify.js').NumberRead | null> = {};
  for (const [name, f] of Object.entries(seg.fields)) {
    const pol = name.startsWith('score.') ? 'dark-on-light' : 'light-on-dark';
    reads[name] = readNumber(seg.plane, f.glyphs, pol, GLYPH_TEMPLATES);
  }
  
  const candidateReads: Record<string, import('../src/extract/v2/classify.js').Candidate[] | null> = {};
  for (const [k, r] of Object.entries(reads)) {
    candidateReads[k] = r?.candidates ?? null;
  }
  
  const v = validate(candidateReads);
  console.log('\nValidation results:');
  console.log('  values:', JSON.stringify(v.values));
  console.log('  confidence:', JSON.stringify(v.confidence));
  console.log('  issues:', v.issues);
}

main();
