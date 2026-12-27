export interface PixelRoi {
  x: number;
  y: number;
  width: number;
  height: number;
  confidence: number | null;
}

export interface CropBounds {
  scoreBanner: PixelRoi | null;
  statsTable: PixelRoi | null;
  homeValues: PixelRoi | null;
  awayValues: PixelRoi | null;
}

export interface CropResult {
  buffer: Buffer | null;
  bounds: PixelRoi;
  confidence: number | null;
}

export interface ScanMeta {
  cropBounds: CropBounds;
  cropApplied: boolean;
  imageWidth: number | null;
  imageHeight: number | null;
}

export interface OcrConfig {
  psm: number;
  oem?: number;
  whitelist?: string;
  upscale?: number;
  contrast?: number;
}

export const DEFAULT_OCR_CONFIG: OcrConfig = {
  psm: 3,
  oem: 3,
  upscale: 2,
  contrast: 1.2,
};

export const NUMERIC_OCR_CONFIG: OcrConfig = {
  psm: 7,
  oem: 3,
  whitelist: '0123456789.%',
  upscale: 3,
  contrast: 1.5,
};

export const TABLE_OCR_CONFIG: OcrConfig = {
  psm: 3,
  oem: 3,
  upscale: 2,
  contrast: 1.2,
};
