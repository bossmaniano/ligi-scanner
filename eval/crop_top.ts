import sharp from 'sharp';

const image = sharp('template/template.jpeg');
const metadata = await image.metadata();
console.log('Image size:', metadata.width, 'x', metadata.height);

const topHeight = Math.floor((metadata.height ?? 0) * 0.25);
await image
  .extract({ left: 0, top: 0, width: metadata.width ?? 0, height: topHeight })
  .toFile('template/top_banner.png');
console.log('Cropped top banner to template/top_banner.png (height:', topHeight, ')');
