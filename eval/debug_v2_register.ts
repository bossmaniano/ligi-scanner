import { normalizeFrame } from '../src/extract/v2/image.js';
import { registerSummary } from '../src/extract/v2/register.js';
import { REFERENCE_STRIP } from '../src/extract/v2/referenceStrip.js';
import { PNG } from 'pngjs';
import fs from 'fs';

async function main() {
  const path = 'C:/Users/ianas/OneDrive/Desktop/scanner/ocr-v2/frontend/src/ocr/v2/eval/fixtures/wa-1.png';
  
  // Load with PNGJS (same as eval scripts)
  const pngBuf = fs.readFileSync(path);
  const png = PNG.sync.read(pngBuf);
  console.log('Loaded:', png.width, 'x', png.height, 'data length:', png.data.length);
  
  const rgba = { data: png.data, width: png.width, height: png.height };
  
  // Normalize
  const { plane, bounds, scale } = normalizeFrame(rgba);
  console.log('Normalized plane:', plane.width, 'x', plane.height, 'scale:', scale);
  console.log('Bounds:', JSON.stringify(bounds));
  
  // Check plane stats
  let min = 255, max = 0, sum = 0;
  for (let i = 0; i < plane.data.length; i++) {
    const v = plane.data[i]!;
    if (v < min) min = v;
    if (v > max) max = v;
    sum += v;
  }
  console.log('Plane stats: min=' + min + ' max=' + max + ' mean=' + (sum / plane.data.length).toFixed(1));
  
  // Register
  const registration = registerSummary(plane, REFERENCE_STRIP);
  console.log('Registration:', JSON.stringify({
    ok: registration.ok,
    score: registration.score?.toFixed(3),
    scale: registration.scale?.toFixed(3),
    originX: registration.originX?.toFixed(1),
    originY: registration.originY?.toFixed(1),
    pitch: registration.pitch?.toFixed(1),
    reason: registration.reason
  }));
  
  // Check reference strip stats
  let rmin = 255, rmax = 0;
  for (let i = 0; i < REFERENCE_STRIP.data.length; i++) {
    const v = REFERENCE_STRIP.data[i]!;
    if (v < rmin) rmin = v;
    if (v > rmax) rmax = v;
  }
  console.log('Reference strip:', REFERENCE_STRIP.width, 'x', REFERENCE_STRIP.height, 'pitch=' + REFERENCE_STRIP.pitch, 'origin=(' + REFERENCE_STRIP.originX + ',' + REFERENCE_STRIP.originY + '), min=' + rmin + ' max=' + rmax);
}

main();
