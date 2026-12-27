import sharp from 'sharp';

const image = sharp('template/template-2/score banner.png');
const metadata = await image.metadata();
const width = metadata.width ?? 0;
const height = metadata.height ?? 0;

// Try multiple preprocessing approaches
await image
  .extract({ left: 0, top: 0, width, height })
  .resize({ width: width * 6, height: height * 6, withoutEnlargement: false })
  .grayscale()
  .normalize()
  .toFile('template/template-2/score banner_6x_gray.png');

await image
  .extract({ left: 0, top: 0, width, height })
  .resize({ width: width * 6, height: height * 6, withoutEnlargement: false })
  .modulate({ brightness: 1.5, saturation: 0 })
  .toFile('template/template-2/score banner_6x_bright.png');

// Left half (home side) and right half (away side) separately
const halfWidth = Math.floor(width / 2);
await image
  .extract({ left: 0, top: 0, width: halfWidth, height })
  .resize({ width: halfWidth * 6, height: height * 6, withoutEnlargement: false })
  .normalize()
  .toFile('template/template-2/score banner_left.png');

await image
  .extract({ left: halfWidth, top: 0, width: width - halfWidth, height })
  .resize({ width: (width - halfWidth) * 6, height: height * 6, withoutEnlargement: false })
  .normalize()
  .toFile('template/template-2/score banner_right.png');

console.log('Done preprocessing score banner');
