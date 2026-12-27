import sharp from 'sharp';

const image = sharp('template/template.jpeg');
const metadata = await image.metadata();
const width = metadata.width ?? 0;

// Try multiple top-region crops with upscaling for score detection
const crops = [
  { left: 0, top: 0, width, height: 80, name: 'top_80' },
  { left: 0, top: 80, width, height: 100, name: 'top_80_180' },
  { left: width * 0.25, top: 0, width: width * 0.5, height: 120, name: 'center_top' },
];

for (const c of crops) {
  await image
    .extract(c)
    .resize({ width: c.width * 3, height: c.height * 3, withoutEnlargement: false })
    .normalize()
    .sharpen()
    .toFile(`template/score_${c.name}.png`);
  console.log(`Saved template/score_${c.name}.png`);
}
