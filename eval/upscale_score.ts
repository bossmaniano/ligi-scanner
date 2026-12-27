import sharp from 'sharp';

const image = sharp('template/template-2/score banner.png');
const metadata = await image.metadata();
console.log('score banner size:', metadata.width, 'x', metadata.height);

// Upscale 4x and normalize for better OCR
await image
  .resize({ width: metadata.width! * 4, height: metadata.height! * 4, withoutEnlargement: false })
  .normalize()
  .toFile('template/template-2/score banner_4x.png');
console.log('Saved 4x upscaled score banner');
