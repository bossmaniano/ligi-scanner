import fs from "fs";
import { PNG } from "pngjs";
import sharp from "sharp";

async function main() {
  const path = 'C:/Users/ianas/OneDrive/Desktop/scanner/ocr-v2/frontend/src/ocr/v2/eval/fixtures/wa-1.png';

  // Load with pngjs (like v2 eval does)
  const pngBuf = fs.readFileSync(path);
  const png = PNG.sync.read(pngBuf);
  console.log('PNGJS:', png.width, 'x', png.height, 'data length:', png.data.length);
  console.log('PNGJS first 20 pixels (R,G,B,A):');
  for (let i = 0; i < 20; i++) {
    const o = i * 4;
    console.log(`  ${png.data[o]},${png.data[o+1]},${png.data[o+2]},${png.data[o+3]}`);
  }

  // Load with sharp
  const sharpMeta = await sharp(path).metadata();
  console.log('\nSHARP metadata:', JSON.stringify(sharpMeta));
  const sharpBuf = await sharp(path).raw().toBuffer();
  console.log('SHARP first 20 pixels (R,G,B,A):');
  for (let i = 0; i < 20; i++) {
    const o = i * 4;
    console.log(`  ${sharpBuf[o]},${sharpBuf[o+1]},${sharpBuf[o+2]},${sharpBuf[o+3]}`);
  }
}

main();
