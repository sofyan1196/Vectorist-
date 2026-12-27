import { RasterRestorationMode, VectorizerConfig } from './types';

function readValues(config: VectorizerConfig) {
  return {
    palette_tolerance: config.processing.palette_tolerance,
    min_area_px: config.processing.shapes.min_area_px,
    curve_error_tolerance: config.curve_error_tolerance,
    detail_level: config.processing.detail_level,
  };
}

/** Undo what the preset changed, but keep values the user edited afterwards. */
function revertPreset(config: VectorizerConfig): VectorizerConfig {
  const backup = config.processing.restoration_backup;
  if (!backup) return config;
  const current = readValues(config);
  const pick = <K extends keyof typeof current>(key: K) =>
    current[key] === backup.applied[key] ? backup.before[key] : current[key];

  return {
    ...config,
    curve_error_tolerance: pick('curve_error_tolerance'),
    processing: {
      ...config.processing,
      palette_tolerance: pick('palette_tolerance'),
      detail_level: pick('detail_level'),
      shapes: { ...config.processing.shapes, min_area_px: pick('min_area_px') },
      restoration_backup: undefined,
    },
  };
}

/** Switch the restoration mode; 'off' and 'light' also remove the strong preset. */
export function applyRestorationMode(
  config: VectorizerConfig,
  mode: RasterRestorationMode
): VectorizerConfig {
  const base = mode === 'strong' ? config : revertPreset(config);
  return {
    ...base,
    processing: { ...base.processing, restoration_mode: mode },
  };
}

/** The "Preset Gambar Pecah": strong restoration plus looser tracing settings. */
export function applyStrongRestorationPreset(
  config: VectorizerConfig
): VectorizerConfig {
  const clean = revertPreset(config);
  const before = readValues(clean);
  const next: VectorizerConfig = {
    ...clean,
    curve_error_tolerance: Math.max(0.75, clean.curve_error_tolerance),
    processing: {
      ...clean.processing,
      restoration_mode: 'strong',
      detail_level: 'custom',
      palette_tolerance: Math.max(36, clean.processing.palette_tolerance),
      shapes: {
        ...clean.processing.shapes,
        min_area_px: Math.max(2, clean.processing.shapes.min_area_px),
      },
    },
  };
  next.processing.restoration_backup = { before, applied: readValues(next) };
  return next;
}
