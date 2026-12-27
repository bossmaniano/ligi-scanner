import sharp from 'sharp';
import type { CropBounds, PixelRoi, CropResult } from './types.js';

const ADAPTIVE_THRESHOLDS = [140, 170, 200];

export async function cropImage(
  input: Buffer | string,
  roi: PixelRoi,
): Promise<CropResult> {
  const pipeline = sharp(input as Buffer | string);
  const metadata = await pipeline.metadata();
  const imageWidth = metadata.width ?? null;
  const imageHeight = metadata.height ?? null;

  const clampedRoi = clampRoiToImage(roi, imageWidth, imageHeight);

  const cropped = await pipeline
    .extract({
      left: clampedRoi.x,
      top: clampedRoi.y,
      width: clampedRoi.width,
      height: clampedRoi.height,
    })
    .resize({
      width: clampedRoi.width * 3,
      height: clampedRoi.height * 3,
      withoutEnlargement: false,
    })
    .grayscale()
    .normalize()
    .png()
    .toBuffer();

  return {
    buffer: cropped,
    bounds: clampedRoi,
    confidence: roi.confidence,
  };
}

/**
 * Crop a region and produce multiple thresholded variants for adaptive OCR.
 * Each threshold captures different digit intensities — critical for
 * WhatsApp-compressed images where some numbers are too light/dark at a
 * single threshold.
 */
export async function cropImageMultiThreshold(
  input: Buffer | string,
  roi: PixelRoi,
  thresholds: number[] = ADAPTIVE_THRESHOLDS,
): Promise<CropResult[]> {
  const pipeline = sharp(input as Buffer | string);
  const metadata = await pipeline.metadata();
  const imageWidth = metadata.width ?? null;
  const imageHeight = metadata.height ?? null;

  const clampedRoi = clampRoiToImage(roi, imageWidth, imageHeight);

  const base = pipeline
    .extract({
      left: clampedRoi.x,
      top: clampedRoi.y,
      width: clampedRoi.width,
      height: clampedRoi.height,
    })
    .resize({
      width: clampedRoi.width * 3,
      height: clampedRoi.height * 3,
      withoutEnlargement: false,
    })
    .grayscale()
    .normalize();

  const results: CropResult[] = [];
  for (const threshold of thresholds) {
    const buffer = await base.clone().threshold(threshold).png().toBuffer();
    results.push({
      buffer,
      bounds: clampedRoi,
      confidence: roi.confidence,
    });
  }

  return results;
}

function clampRoiToImage(
  roi: PixelRoi,
  imageWidth: number | null,
  imageHeight: number | null,
): PixelRoi {
  let x = Math.max(0, roi.x);
  let y = Math.max(0, roi.y);
  let width = roi.width;
  let height = roi.height;

  if (imageWidth !== null) {
    const maxWidth = imageWidth - x;
    if (width > maxWidth) width = maxWidth;
  }
  if (imageHeight !== null) {
    const maxHeight = imageHeight - y;
    if (height > maxHeight) height = maxHeight;
  }

  if (width < 1) width = 1;
  if (height < 1) height = 1;

  return { x, y, width, height, confidence: roi.confidence };
}

export interface CroppedRegions {
  scoreBanner: CropResult | null;
  statsTable: CropResult | null;
  homeValues: CropResult | null;
  awayValues: CropResult | null;
}

/**
 * Crop a region with contrast + grain enhancement (Engine 3).
 * Higher upscale (4x), sharpen, and normalize to bring out faint
 * digits that are visible to the human eye but lost at lower contrast.
 */
export async function cropImageContrastGrain(
  input: Buffer | string,
  roi: PixelRoi,
): Promise<CropResult> {
  const pipeline = sharp(input as Buffer | string);
  const metadata = await pipeline.metadata();
  const imageWidth = metadata.width ?? null;
  const imageHeight = metadata.height ?? null;

  const clampedRoi = clampRoiToImage(roi, imageWidth, imageHeight);

  const cropped = await pipeline
    .extract({
      left: clampedRoi.x,
      top: clampedRoi.y,
      width: clampedRoi.width,
      height: clampedRoi.height,
    })
    .resize({
      width: clampedRoi.width * 4,
      height: clampedRoi.height * 4,
      withoutEnlargement: false,
    })
    .grayscale()
    .normalize()
    .sharpen({ sigma: 1.5 })
    .png()
    .toBuffer();

  return {
    buffer: cropped,
    bounds: clampedRoi,
    confidence: roi.confidence,
  };
}

export async function cropRegionsContrastGrain(
  input: Buffer | string,
  bounds: CropBounds,
): Promise<CroppedRegions> {
  const regions: CroppedRegions = {
    scoreBanner: null,
    statsTable: null,
    homeValues: null,
    awayValues: null,
  };

  if (bounds.scoreBanner !== null) {
    regions.scoreBanner = await cropImageContrastGrain(input, bounds.scoreBanner);
  }
  if (bounds.statsTable !== null) {
    regions.statsTable = await cropImageContrastGrain(input, bounds.statsTable);
  }
  if (bounds.homeValues !== null) {
    regions.homeValues = await cropImageContrastGrain(input, bounds.homeValues);
  }
  if (bounds.awayValues !== null) {
    regions.awayValues = await cropImageContrastGrain(input, bounds.awayValues);
  }

  return regions;
}

export async function cropRegions(
  input: Buffer | string,
  bounds: CropBounds,
): Promise<CroppedRegions> {
  const regions: CroppedRegions = {
    scoreBanner: null,
    statsTable: null,
    homeValues: null,
    awayValues: null,
  };

  if (bounds.scoreBanner !== null) {
    regions.scoreBanner = await cropImage(input, bounds.scoreBanner);
  }
  if (bounds.statsTable !== null) {
    regions.statsTable = await cropImage(input, bounds.statsTable);
  }
  if (bounds.homeValues !== null) {
    regions.homeValues = await cropImage(input, bounds.homeValues);
  }
  if (bounds.awayValues !== null) {
    regions.awayValues = await cropImage(input, bounds.awayValues);
  }

  return regions;
}

export async function cropRegionsMultiThreshold(
  input: Buffer | string,
  bounds: CropBounds,
  thresholds?: number[],
): Promise<{
  statsTable: CropResult[] | null;
  homeValues: CropResult[] | null;
  awayValues: CropResult[] | null;
}> {
  const regions = {
    scoreBanner: null as CropResult[] | null,
    statsTable: null as CropResult[] | null,
    homeValues: null as CropResult[] | null,
    awayValues: null as CropResult[] | null,
  };

  if (bounds.scoreBanner !== null) {
    regions.scoreBanner = await cropImageMultiThreshold(input, bounds.scoreBanner, thresholds);
  }
  if (bounds.statsTable !== null) {
    regions.statsTable = await cropImageMultiThreshold(input, bounds.statsTable, thresholds);
  }
  if (bounds.homeValues !== null) {
    regions.homeValues = await cropImageMultiThreshold(input, bounds.homeValues, thresholds);
  }
  if (bounds.awayValues !== null) {
    regions.awayValues = await cropImageMultiThreshold(input, bounds.awayValues, thresholds);
  }

  return regions;
}
