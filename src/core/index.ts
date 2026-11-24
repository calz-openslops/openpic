export { AppError, isAppError } from './errors.js';
export {
  BACKGROUND_MODEL_INFO,
  BACKGROUND_MODELS,
  BACKGROUND_MODES,
  type BackgroundMode,
  type BackgroundModel,
  type BackgroundModelInfo,
  type BackgroundRemovalRequest,
  type BackgroundRemovalService,
} from './background.js';
export {
  DEFAULT_ICON_SIZES,
  detectFormat,
  ICNS_DEFAULT_SIZES,
  ICNS_SIZES,
  ICO_MAX_SIZE,
  listInputFormats,
  listOutputFormats,
  resolveFormat,
  type Engine,
  type FormatSpec,
} from './formats.js';
export { buildIcns, buildIco, icnsSupportsSize, type IconImage } from './icon.js';
export { PRESETS, resolvePreset, type PresetFields, type PresetSpec } from './presets.js';
export {
  decodeWide,
  encodeWide,
  magickBinary,
  runMagick,
  type MagickLimits,
} from './engines/magick.js';
export {
  FITS,
  planResize,
  type Fit,
  type ResizeInput,
  type ResizeOptions,
  type ResizePlan,
} from './resize.js';
export {
  convertImage,
  type ConversionLimits,
  type ConversionResult,
  type ConvertOptions,
} from './convert.js';
export { sanitizeSvg } from './svg.js';
