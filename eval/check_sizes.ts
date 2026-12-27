import sharp from 'sharp';

const paths = [
  'C:/Users/ianas/OneDrive/Desktop/scanner/template/example/WhatsApp Image 2026-12-18 at 13.28.54.jpeg',
  'C:/Users/ianas/OneDrive/Desktop/scanner/template/example/WhatsApp Image 2026-12-18 at 14.53.10.jpeg',
  'C:/Users/ianas/OneDrive/Desktop/scanner/template/example/WhatsApp Image 2026-12-19 at 18.28.38 (1).jpeg',
  'C:/Users/ianas/OneDrive/Desktop/scanner/template/example/WhatsApp Image 2026-12-19 at 18.28.40 (1).jpeg',
];

for (const p of paths) {
  const m = await sharp(p).metadata();
  console.log(`${p.split('/').pop()}: ${m.width}x${m.height} format=${m.format} space=${m.space} channels=${m.channels}`);
}
