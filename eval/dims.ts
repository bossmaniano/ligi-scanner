import sharp from 'sharp';

for (const name of ['kit 3', 'image two', 'score banner']) {
  const m = await sharp(`template/template-2/${name}.png`).metadata();
  console.log(`${name}: ${m.width} x ${m.height}`);
}
