import sharp from 'sharp';

const image = sharp('template/template.jpeg');
const metadata = await image.metadata();
const width = metadata.width ?? 0;

// Try top banner crops at various heights with heavy upscaling
const crops = [
  { top: 0, height: 60, name: 'top_60' },
  { top: 0, height: 100, name: 'top_100' },
  { top: 0, height: 140, name: 'top_140' },
];

for (const c of crops) {
  await image
    .extract({ left: 0, top: c.top, width, height: c.height })
    .resize({ width: width * 8, height: c.height * 8, withoutEnlargement: false })
    .normalize()
    .toFile(`template/top_banner_${c.name}.png`);
  console.log(`Saved top_banner_${c.name}.png`);
}
