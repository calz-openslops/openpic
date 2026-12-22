import { type DragEvent, useEffect, useMemo, useRef, useState } from 'react';
import {
  ApiError,
  convertImage,
  fetchFormats,
  fetchPresets,
  type ApiFormat,
  type ConversionResult,
  type ConvertFields,
  type FormatsResponse,
  type Preset,
} from './api';
import {
  AlertIcon,
  ArrowRightIcon,
  CheckIcon,
  DownloadIcon,
  UploadIcon,
  XIcon,
} from './components/Icons';
import { formatBytes, formatDimensions, savingsPercent } from './format';

type ResizeMode = 'none' | 'longestEdge' | 'dimensions' | 'percentage';

const RESIZE_MODES: ReadonlyArray<{ id: ResizeMode; label: string }> = [
  { id: 'none', label: 'None' },
  { id: 'longestEdge', label: 'Longest edge' },
  { id: 'dimensions', label: 'Width & height' },
  { id: 'percentage', label: 'Percentage' },
];

const FIT_OPTIONS = ['inside', 'cover', 'contain', 'fill', 'outside'] as const;

const DEFAULT_ICON_SIZES = [16, 32, 48, 64, 128, 256] as const;

const BACKGROUND_MODES = [
  { id: 'transparent', label: 'Transparent' },
  { id: 'solid', label: 'Solid color' },
  { id: 'blur', label: 'Blurred original' },
] as const;

const FALLBACK_LIMITS = {
  maxFileSizeBytes: 50 * 1024 * 1024,
  maxPixels: 100_000_000,
  maxFilesPerBatch: 30,
  conversionTimeoutSeconds: 60,
  conversionConcurrency: 1,
} as const;

function inputLabelsFor(formats: readonly ApiFormat[] | undefined): string[] {
  if (!formats || formats.length === 0) {
    return ['HEIC', 'RAW', 'PNG', 'JPEG', 'WebP', 'AVIF', 'TIFF', 'SVG'];
  }

  const labels = new Set<string>();
  for (const format of formats) {
    labels.add(format.engine === 'raw' ? 'Camera RAW' : format.label);
  }
  return [...labels];
}

function formatList(formats: readonly ApiFormat[] | undefined): string {
  return inputLabelsFor(formats).join(', ');
}

function warningText(warning: string): string {
  if (warning === 'only-first-frame') {
    return 'This image has multiple frames. This output keeps only the first frame.';
  }
  if (warning === 'icon-resize-ignored') {
    return 'Icon bundles use the selected sizes; the resize controls were ignored.';
  }
  if (warning.startsWith('icon-upscaled:')) {
    return `Some icon sizes were upscaled from a smaller source (${warning.slice('icon-upscaled:'.length)}).`;
  }
  if (warning.startsWith('icon-size-unsupported:')) {
    return `Unsupported icon sizes were skipped (${warning.slice('icon-size-unsupported:'.length)}).`;
  }
  return warning;
}

function FieldLabel({ children }: { children: string }) {
  return (
    <span className="mb-1.5 block text-xs font-semibold uppercase tracking-[0.14em] text-muted">
      {children}
    </span>
  );
}

function Toggle({
  checked,
  onChange,
  label,
  description,
  disabled = false,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  description?: string;
  disabled?: boolean;
}) {
  return (
    <label
      className={`flex items-start gap-3 text-sm ${disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'}`}
    >
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
        className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--brand-ink)]"
      />
      <span>
        <span className="block font-medium text-ink">{label}</span>
        {description ? (
          <span className="mt-0.5 block text-xs leading-relaxed text-muted">{description}</span>
        ) : null}
      </span>
    </label>
  );
}

function FilePreview({
  file,
  previewUrl,
  onReset,
  onChoose,
}: {
  file: File;
  previewUrl: string | null;
  onReset: () => void;
  onChoose: () => void;
}) {
  return (
    <div className="result-enter p-3 sm:p-4">
      <div className="relative overflow-hidden rounded-2xl border border-line bg-surface-2">
        <div className="flex flex-col gap-4 p-4 sm:flex-row sm:items-center">
          <div className="flex h-32 w-full items-center justify-center overflow-hidden rounded-xl bg-[var(--preview-bg)] sm:h-28 sm:w-28 sm:shrink-0">
            {previewUrl ? (
              <img
                src={previewUrl}
                alt="Selected image preview"
                className="h-full w-full object-contain"
              />
            ) : (
              <UploadIcon className="h-8 w-8 text-muted" />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-brand-ink">
              Ready to convert
            </p>
            <p className="mt-1 truncate text-lg font-medium text-ink" title={file.name}>
              {file.name}
            </p>
            <p className="mt-1 text-sm text-muted">{formatBytes(file.size)}</p>
            <div className="mt-4 flex flex-wrap gap-2">
              <button type="button" onClick={onChoose} className="btn-secondary">
                Change file
              </button>
              <button
                type="button"
                onClick={onReset}
                className="btn-icon"
                aria-label="Remove selected file"
              >
                <XIcon className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>
      </div>
      <p className="mt-3 flex items-center gap-2 px-1 text-xs text-muted">
        <ArrowRightIcon className="h-3.5 w-3.5 text-brand-ink" />
        Choose output settings, then convert.
      </p>
    </div>
  );
}

function ResultPanel({
  result,
  resultUrl,
  onReset,
}: {
  result: ConversionResult;
  resultUrl: string | null;
  onReset: () => void;
}) {
  const savings = savingsPercent(result.inputBytes, result.outputBytes);
  const larger = savings < 0;

  return (
    <div className="result-enter p-3 sm:p-4" aria-live="polite">
      <div className="overflow-hidden rounded-2xl border border-line bg-surface-2">
        <div className="flex min-h-56 items-center justify-center bg-[var(--preview-bg)] p-4">
          {resultUrl ? (
            <img
              src={resultUrl}
              alt="Converted image preview"
              className="max-h-80 w-full rounded-xl object-contain"
            />
          ) : (
            <CheckIcon className="h-10 w-10 text-accent-ink" />
          )}
        </div>
        <div className="p-4 sm:p-5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="badge-success">
              <CheckIcon className="h-3.5 w-3.5" />
              Converted
            </span>
            <span className="text-xs text-muted">
              {result.inputFormat.toUpperCase()} <span className="mx-1 text-line">→</span>{' '}
              {result.outputFormat.toUpperCase()}
            </span>
          </div>

          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Stat label="Output size" value={formatBytes(result.outputBytes)} />
            <Stat
              label="Savings"
              value={larger ? `${Math.abs(savings)}% larger` : `${savings}%`}
              accent={!larger}
            />
            <Stat label="Dimensions" value={formatDimensions(result.width, result.height)} />
            <Stat label="Time" value={result.durationMs > 0 ? `${result.durationMs} ms` : '—'} />
          </div>

          <div className="mt-5 flex flex-col gap-2 sm:flex-row">
            <a
              href={resultUrl ?? undefined}
              download={result.filename}
              className={`btn-primary flex-1 ${resultUrl ? '' : 'pointer-events-none opacity-50'}`}
            >
              <DownloadIcon className="h-4 w-4" />
              Download {result.outputFormat.toUpperCase()}
            </a>
            <button type="button" onClick={onReset} className="btn-secondary">
              Convert another
            </button>
          </div>

          <p className="mt-3 truncate text-xs text-muted" title={result.filename}>
            {formatBytes(result.inputBytes)} → {formatBytes(result.outputBytes)} · {result.filename}
          </p>

          {result.warnings.length > 0 ? (
            <div className="mt-3 space-y-2">
              {result.warnings.map((warning) => (
                <p
                  key={warning}
                  className="rounded-lg border border-line bg-surface px-3 py-2 text-xs leading-relaxed text-muted"
                >
                  {warningText(warning)}
                </p>
              ))}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function Stat({
  label,
  value,
  accent = false,
}: {
  label: string;
  value: string;
  accent?: boolean;
}) {
  return (
    <div className="rounded-xl border border-line bg-surface px-3 py-2.5">
      <p className="text-[0.65rem] font-semibold uppercase tracking-[0.15em] text-muted">{label}</p>
      <p className={`mt-1 text-sm font-semibold ${accent ? 'text-accent-ink' : 'text-ink'}`}>
        {value}
      </p>
    </div>
  );
}

function SettingsPanel({
  formats,
  loadingFormats,
  formatId,
  onFormatChange,
  selectedFormat,
  quality,
  onQualityChange,
  lossless,
  onLosslessChange,
  resizeMode,
  onResizeModeChange,
  longestEdge,
  onLongestEdgeChange,
  width,
  onWidthChange,
  height,
  onHeightChange,
  percentage,
  onPercentageChange,
  fit,
  onFitChange,
  withoutEnlargement,
  onWithoutEnlargementChange,
  background,
  onBackgroundChange,
  autoOrient,
  onAutoOrientChange,
  keepMetadata,
  onKeepMetadataChange,
  iconSizes,
  onIconSizesChange,
  presets,
  presetId,
  onPresetChange,
  removeBackground,
  onRemoveBackgroundChange,
  backgroundMode,
  onBackgroundModeChange,
  backgroundModel,
  onBackgroundModelChange,
  alphaMatting,
  onAlphaMattingChange,
  canConvert,
  converting,
  onConvert,
}: {
  formats: FormatsResponse | null;
  loadingFormats: boolean;
  formatId: string;
  onFormatChange: (value: string) => void;
  selectedFormat: ApiFormat | null;
  quality: number;
  onQualityChange: (value: number) => void;
  lossless: boolean;
  onLosslessChange: (value: boolean) => void;
  resizeMode: ResizeMode;
  onResizeModeChange: (value: ResizeMode) => void;
  longestEdge: string;
  onLongestEdgeChange: (value: string) => void;
  width: string;
  onWidthChange: (value: string) => void;
  height: string;
  onHeightChange: (value: string) => void;
  percentage: string;
  onPercentageChange: (value: string) => void;
  fit: string;
  onFitChange: (value: string) => void;
  withoutEnlargement: boolean;
  onWithoutEnlargementChange: (value: boolean) => void;
  background: string;
  onBackgroundChange: (value: string) => void;
  autoOrient: boolean;
  onAutoOrientChange: (value: boolean) => void;
  keepMetadata: boolean;
  onKeepMetadataChange: (value: boolean) => void;
  iconSizes: number[];
  onIconSizesChange: (value: number[]) => void;
  presets: readonly Preset[];
  presetId: string;
  onPresetChange: (value: string) => void;
  removeBackground: boolean;
  onRemoveBackgroundChange: (value: boolean) => void;
  backgroundMode: string;
  onBackgroundModeChange: (value: string) => void;
  backgroundModel: string;
  onBackgroundModelChange: (value: string) => void;
  alphaMatting: boolean;
  onAlphaMattingChange: (value: boolean) => void;
  canConvert: boolean;
  converting: boolean;
  onConvert: () => void;
}) {
  const activePreset = presets.find((preset) => preset.id === presetId);
  const backgroundModels = formats?.background.models ?? [];
  const defaultBackgroundModel = formats?.background.defaultModel ?? 'birefnet-general-lite';
  const defaultBackgroundLabel =
    backgroundModels.find((model) => model.id === defaultBackgroundModel)?.label ??
    'Server default';
  const selectedBackgroundModel =
    backgroundModels.find((model) => model.id === backgroundModel) ?? null;

  return (
    <aside className="panel h-fit p-5 sm:p-6 lg:sticky lg:top-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-brand-ink">Output</p>
          <h2 className="mt-1 text-xl font-semibold tracking-tight text-ink">
            Conversion settings
          </h2>
        </div>
        <span className="badge">Single file</span>
      </div>

      <div className="mt-6 space-y-5">
        {presets.length > 0 ? (
          <label className="block" htmlFor="preset">
            <FieldLabel>Preset</FieldLabel>
            <select
              id="preset"
              className="field"
              value={presetId}
              onChange={(event) => onPresetChange(event.target.value)}
              disabled={converting}
            >
              <option value="">Custom</option>
              {presets.map((preset) => (
                <option key={preset.id} value={preset.id}>
                  {preset.label}
                </option>
              ))}
            </select>
            {activePreset ? (
              <p className="mt-1.5 text-xs leading-relaxed text-muted">
                {activePreset.description}
              </p>
            ) : null}
          </label>
        ) : null}

        <label className="block" htmlFor="format">
          <FieldLabel>Format</FieldLabel>
          <select
            id="format"
            className="field"
            value={formatId}
            onChange={(event) => onFormatChange(event.target.value)}
            disabled={loadingFormats || !formats}
          >
            {formats?.output.map((format) => (
              <option key={format.id} value={format.id}>
                {format.label}
              </option>
            ))}
            {!formats && <option value="webp">WebP</option>}
          </select>
          {selectedFormat?.notes ? (
            <p className="mt-1.5 text-xs leading-relaxed text-muted">{selectedFormat.notes}</p>
          ) : null}
        </label>

        {selectedFormat ? (
          selectedFormat.supportsQuality ? (
            <div>
              <div className="flex items-center justify-between gap-3">
                <label htmlFor="quality">
                  <FieldLabel>Quality</FieldLabel>
                </label>
                <span className="rounded-md bg-surface-2 px-2 py-1 text-xs font-semibold tabular-nums text-ink">
                  {quality}
                </span>
              </div>
              <input
                id="quality"
                type="range"
                min={1}
                max={100}
                value={quality}
                onChange={(event) => onQualityChange(Number(event.target.value))}
                disabled={lossless}
                className="range"
              />
              <div className="mt-1 flex justify-between text-[0.65rem] uppercase tracking-wider text-muted">
                <span>Smaller</span>
                <span>Sharper</span>
              </div>
            </div>
          ) : (
            <p className="rounded-lg border border-line bg-surface-2 px-3 py-2 text-xs leading-relaxed text-muted">
              {selectedFormat.supportsLossless
                ? `${selectedFormat.label} is always lossless.`
                : 'This format uses palette-based encoding.'}
            </p>
          )
        ) : null}

        {selectedFormat?.supportsLossless &&
        selectedFormat.id !== 'png' &&
        selectedFormat.id !== 'tiff' ? (
          <Toggle
            checked={lossless}
            onChange={onLosslessChange}
            label="Lossless"
            description="Ignore quality and preserve every pixel."
            disabled={converting}
          />
        ) : null}

        <div className="rounded-xl border border-line bg-surface-2 px-3 py-3">
          <Toggle
            checked={removeBackground}
            onChange={onRemoveBackgroundChange}
            label="Remove background"
            description="Uses the background-removal sidecar before resizing and encoding."
            disabled={converting}
          />

          {removeBackground ? (
            <div className="mt-3 space-y-3 pl-7">
              <label className="block" htmlFor="background-mode">
                <FieldLabel>Background</FieldLabel>
                <select
                  id="background-mode"
                  className="field"
                  value={backgroundMode}
                  onChange={(event) => onBackgroundModeChange(event.target.value)}
                  disabled={converting}
                >
                  {BACKGROUND_MODES.map((mode) => (
                    <option key={mode.id} value={mode.id}>
                      {mode.label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block" htmlFor="background-model">
                <FieldLabel>Model</FieldLabel>
                <select
                  id="background-model"
                  className="field"
                  value={backgroundModel}
                  onChange={(event) => onBackgroundModelChange(event.target.value)}
                  disabled={converting}
                >
                  <option value="">Default ({defaultBackgroundLabel})</option>
                  {backgroundModels.map((model) => (
                    <option key={model.id} value={model.id}>
                      {model.label}
                    </option>
                  ))}
                </select>
                {selectedBackgroundModel ? (
                  <p className="mt-1.5 text-xs leading-relaxed text-muted">
                    {selectedBackgroundModel.description}
                  </p>
                ) : (
                  <p className="mt-1.5 text-xs leading-relaxed text-muted">
                    The server default is used unless you pick a model.
                  </p>
                )}
              </label>

              <Toggle
                checked={alphaMatting}
                onChange={onAlphaMattingChange}
                label="Refine fine edges"
                description="Use closed-form alpha matting for hair, fur and intricate edges. Slower on large images."
                disabled={converting}
              />

              {backgroundMode === 'solid' || (selectedFormat && !selectedFormat.supportsAlpha) ? (
                <label className="block" htmlFor="background-removal-color">
                  <FieldLabel>
                    {backgroundMode === 'solid' ? 'Solid color' : 'Flatten color'}
                  </FieldLabel>
                  <div className="flex items-center gap-3">
                    <input
                      id="background-removal-color"
                      type="color"
                      value={background}
                      onChange={(event) => onBackgroundChange(event.target.value)}
                      disabled={converting}
                      className="h-10 w-12 cursor-pointer rounded-lg border border-line bg-surface p-1"
                    />
                    <span className="font-mono text-xs text-muted">{background}</span>
                  </div>
                </label>
              ) : null}
            </div>
          ) : null}
        </div>

        {selectedFormat?.supportsMultiSize ? (
          <div>
            <FieldLabel>Icon sizes</FieldLabel>
            <div className="grid grid-cols-3 gap-2">
              {(selectedFormat.iconSizes ?? DEFAULT_ICON_SIZES).map((size) => (
                <label
                  key={size}
                  className="flex cursor-pointer items-center gap-2 rounded-lg border border-line bg-surface-2 px-2.5 py-2 text-xs font-medium text-ink"
                >
                  <input
                    type="checkbox"
                    checked={iconSizes.includes(size)}
                    onChange={(event) =>
                      onIconSizesChange(
                        event.target.checked
                          ? [...iconSizes, size].sort((a, b) => a - b)
                          : iconSizes.filter((value) => value !== size),
                      )
                    }
                    className="h-3.5 w-3.5 accent-[var(--brand-ink)]"
                  />
                  {size} px
                </label>
              ))}
            </div>
            <p className="mt-2 text-xs leading-relaxed text-muted">
              The bundle contains every checked size. Resize controls are ignored for icon output.
            </p>
          </div>
        ) : null}

        {selectedFormat?.supportsMultiSize ? null : (
          <>
            <div>
              <FieldLabel>Resize</FieldLabel>
              <div className="grid grid-cols-2 gap-1 rounded-xl bg-surface-2 p-1">
                {RESIZE_MODES.map((mode) => (
                  <button
                    key={mode.id}
                    type="button"
                    aria-pressed={resizeMode === mode.id}
                    onClick={() => onResizeModeChange(mode.id)}
                    className={`rounded-lg px-2.5 py-2 text-xs font-medium transition ${
                      resizeMode === mode.id
                        ? 'bg-surface text-ink shadow-sm'
                        : 'text-muted hover:text-ink'
                    }`}
                  >
                    {mode.label}
                  </button>
                ))}
              </div>
            </div>

            {resizeMode === 'longestEdge' ? (
              <label className="block" htmlFor="longest-edge">
                <FieldLabel>Longest edge (px)</FieldLabel>
                <input
                  id="longest-edge"
                  className="field"
                  type="number"
                  min={1}
                  max={50000}
                  inputMode="numeric"
                  value={longestEdge}
                  onChange={(event) => onLongestEdgeChange(event.target.value)}
                />
              </label>
            ) : null}

            {resizeMode === 'dimensions' ? (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  <label className="block" htmlFor="width">
                    <FieldLabel>Width</FieldLabel>
                    <input
                      id="width"
                      className="field"
                      type="number"
                      min={1}
                      max={50000}
                      inputMode="numeric"
                      placeholder="auto"
                      value={width}
                      onChange={(event) => onWidthChange(event.target.value)}
                    />
                  </label>
                  <label className="block" htmlFor="height">
                    <FieldLabel>Height</FieldLabel>
                    <input
                      id="height"
                      className="field"
                      type="number"
                      min={1}
                      max={50000}
                      inputMode="numeric"
                      placeholder="auto"
                      value={height}
                      onChange={(event) => onHeightChange(event.target.value)}
                    />
                  </label>
                </div>
                <label className="block" htmlFor="fit">
                  <FieldLabel>Fit</FieldLabel>
                  <select
                    id="fit"
                    className="field"
                    value={fit}
                    onChange={(event) => onFitChange(event.target.value)}
                  >
                    {FIT_OPTIONS.map((option) => (
                      <option key={option} value={option}>
                        {option[0]?.toUpperCase()}
                        {option.slice(1)}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            ) : null}

            {resizeMode === 'percentage' ? (
              <label className="block" htmlFor="percentage">
                <FieldLabel>Scale (%)</FieldLabel>
                <input
                  id="percentage"
                  className="field"
                  type="number"
                  min={1}
                  max={1000}
                  inputMode="decimal"
                  value={percentage}
                  onChange={(event) => onPercentageChange(event.target.value)}
                />
              </label>
            ) : null}

            {resizeMode !== 'none' ? (
              <Toggle
                checked={withoutEnlargement}
                onChange={onWithoutEnlargementChange}
                label="Never enlarge"
                description="Keep images at or below their original dimensions."
              />
            ) : null}
          </>
        )}

        <details className="group rounded-xl border border-line bg-surface-2 px-3 py-2.5">
          <summary className="cursor-pointer list-none text-xs font-semibold uppercase tracking-[0.14em] text-muted transition hover:text-ink">
            Advanced
          </summary>
          <div className="mt-4 space-y-4">
            <Toggle
              checked={autoOrient}
              onChange={onAutoOrientChange}
              label="Auto-orient"
              description="Apply the EXIF rotation before converting."
            />
            <Toggle
              checked={keepMetadata}
              onChange={onKeepMetadataChange}
              label="Keep metadata"
              description="Preserve EXIF and color profiles. Off strips GPS and camera data."
            />
            {selectedFormat && !selectedFormat.supportsAlpha ? (
              <label className="block" htmlFor="background">
                <FieldLabel>Transparency background</FieldLabel>
                <div className="flex items-center gap-3">
                  <input
                    id="background"
                    type="color"
                    value={background}
                    onChange={(event) => onBackgroundChange(event.target.value)}
                    className="h-10 w-12 cursor-pointer rounded-lg border border-line bg-surface p-1"
                  />
                  <span className="font-mono text-xs text-muted">{background}</span>
                </div>
              </label>
            ) : null}
          </div>
        </details>
      </div>

      <button
        type="button"
        onClick={onConvert}
        disabled={!canConvert || converting}
        className="btn-primary mt-6 w-full disabled:cursor-not-allowed disabled:opacity-50"
        aria-busy={converting}
      >
        {converting ? (
          <>
            <span className="spinner" aria-hidden="true" />
            Converting…
          </>
        ) : (
          <>
            Convert image
            <ArrowRightIcon className="h-4 w-4" />
          </>
        )}
      </button>

      {converting ? (
        <div className="progress-track mt-3" aria-hidden="true">
          <div className="progress-bar" />
        </div>
      ) : null}

      <p className="mt-3 text-center text-[0.7rem] leading-relaxed text-muted">
        Files are converted on demand and discarded after the response.
      </p>
    </aside>
  );
}

export function Converter() {
  const [formats, setFormats] = useState<FormatsResponse | null>(null);
  const [presets, setPresets] = useState<readonly Preset[]>([]);
  const [loadingFormats, setLoadingFormats] = useState(true);
  const [formatsError, setFormatsError] = useState<string | null>(null);
  const [formatsRefresh, setFormatsRefresh] = useState(0);

  const [file, setFile] = useState<File | null>(null);
  const [filePreviewUrl, setFilePreviewUrl] = useState<string | null>(null);
  const [result, setResult] = useState<ConversionResult | null>(null);
  const [resultUrl, setResultUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [converting, setConverting] = useState(false);
  const [dragActive, setDragActive] = useState(false);

  const [formatId, setFormatId] = useState('webp');
  const [quality, setQuality] = useState(82);
  const [lossless, setLossless] = useState(false);
  const [resizeMode, setResizeMode] = useState<ResizeMode>('none');
  const [longestEdge, setLongestEdge] = useState('1920');
  const [width, setWidth] = useState('1200');
  const [height, setHeight] = useState('1200');
  const [percentage, setPercentage] = useState('75');
  const [fit, setFit] = useState('inside');
  const [withoutEnlargement, setWithoutEnlargement] = useState(true);
  const [background, setBackground] = useState('#ffffff');
  const [autoOrient, setAutoOrient] = useState(true);
  const [keepMetadata, setKeepMetadata] = useState(false);
  const [iconSizes, setIconSizes] = useState<number[]>([...DEFAULT_ICON_SIZES]);
  const [presetId, setPresetId] = useState('');
  const [removeBackground, setRemoveBackground] = useState(false);
  const [backgroundMode, setBackgroundMode] = useState('transparent');
  const [backgroundModel, setBackgroundModel] = useState('');
  const [alphaMatting, setAlphaMatting] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const conversionId = useRef(0);

  const limits = formats?.limits ?? FALLBACK_LIMITS;
  const selectedFormat = useMemo(
    () => formats?.output.find((format) => format.id === formatId) ?? null,
    [formats, formatId],
  );
  const inputBadges = useMemo(() => inputLabelsFor(formats?.input), [formats]);
  const canConvert = Boolean(file && formats && selectedFormat && !converting);

  useEffect(() => {
    const controller = new AbortController();
    setLoadingFormats(true);
    setFormatsError(null);

    fetchFormats(controller.signal)
      .then((next) => {
        setFormats(next);
        setFormatId((current) =>
          next.output.some((format) => format.id === current)
            ? current
            : (next.output[0]?.id ?? 'webp'),
        );
      })
      .catch((reason: unknown) => {
        if (reason instanceof DOMException && reason.name === 'AbortError') return;
        setFormatsError(reason instanceof Error ? reason.message : 'Could not load formats.');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingFormats(false);
      });

    fetchPresets(controller.signal)
      .then((next) => setPresets(next.presets))
      .catch(() => setPresets([]));

    return () => controller.abort();
  }, [formatsRefresh]);

  useEffect(() => {
    if (!formats) return;
    if (!formats.output.some((format) => format.id === formatId)) {
      const first = formats.output[0];
      if (first) setFormatId(first.id);
    }
  }, [formats, formatId]);

  useEffect(() => {
    if (!file) {
      setFilePreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setFilePreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  useEffect(() => {
    if (!result) {
      setResultUrl(null);
      return;
    }
    const url = URL.createObjectURL(result.blob);
    setResultUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [result]);

  function handleFormatChange(nextId: string) {
    setFormatId(nextId);
    const next = formats?.output.find((format) => format.id === nextId);
    if (next && !next.supportsLossless) setLossless(false);
    if (next?.supportsMultiSize) {
      setIconSizes([...(next.defaultSizes ?? next.iconSizes ?? DEFAULT_ICON_SIZES)]);
    }
  }

  function applyPreset(nextId: string) {
    setPresetId(nextId);
    const preset = presets.find((entry) => entry.id === nextId);
    if (!preset) return;

    const fields = preset.fields;
    if (typeof fields.format === 'string') handleFormatChange(fields.format);
    if (typeof fields.quality === 'number') setQuality(fields.quality);
    if (typeof fields.lossless === 'boolean') setLossless(fields.lossless);
    if (typeof fields.background === 'string') setBackground(fields.background);
    if (typeof fields.autoOrient === 'boolean') setAutoOrient(fields.autoOrient);
    if (typeof fields.keepMetadata === 'boolean') setKeepMetadata(fields.keepMetadata);
    if (typeof fields.withoutEnlargement === 'boolean') {
      setWithoutEnlargement(fields.withoutEnlargement);
    }
    if (typeof fields.removeBackground === 'boolean') {
      setRemoveBackground(fields.removeBackground);
    }
    if (typeof fields.backgroundMode === 'string') setBackgroundMode(fields.backgroundMode);
    if (typeof fields.backgroundModel === 'string') setBackgroundModel(fields.backgroundModel);
    if (typeof fields.alphaMatting === 'boolean') setAlphaMatting(fields.alphaMatting);
    if (Array.isArray(fields.sizes) && fields.sizes.every((size) => typeof size === 'number')) {
      setIconSizes([...fields.sizes]);
    }

    if (typeof fields.width === 'number' || typeof fields.height === 'number') {
      setResizeMode('dimensions');
      if (typeof fields.width === 'number') setWidth(String(fields.width));
      if (typeof fields.height === 'number') setHeight(String(fields.height));
      setFit(typeof fields.fit === 'string' ? fields.fit : 'inside');
    } else if (typeof fields.longestEdge === 'number') {
      setResizeMode('longestEdge');
      setLongestEdge(String(fields.longestEdge));
    } else if (typeof fields.percentage === 'number') {
      setResizeMode('percentage');
      setPercentage(String(fields.percentage));
    } else {
      setResizeMode('none');
    }
  }

  function acceptFile(next: File, clearError = true) {
    if (next.size > limits.maxFileSizeBytes) {
      setError(
        `That file is ${formatBytes(next.size)}. The current limit is ${formatBytes(limits.maxFileSizeBytes)}.`,
      );
      return;
    }
    conversionId.current += 1;
    setConverting(false);
    setFile(next);
    setResult(null);
    if (clearError) setError(null);
  }

  function handleFiles(files: FileList | null) {
    if (!files || files.length === 0) return;
    const first = files[0];
    if (!first) return;
    if (files.length > 1) {
      setError(
        'That selection has multiple files. Use the batch workspace to convert them together.',
      );
      acceptFile(first, false);
      return;
    }
    acceptFile(first);
  }

  function handleDrop(event: DragEvent<HTMLButtonElement>) {
    event.preventDefault();
    setDragActive(false);
    handleFiles(event.dataTransfer.files);
  }

  function reset() {
    conversionId.current += 1;
    setConverting(false);
    setFile(null);
    setResult(null);
    setError(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  }

  function readPositiveInt(value: string, label: string): number | null {
    const parsed = Number(value);
    if (!Number.isInteger(parsed) || parsed < 1) {
      setError(`${label} must be a positive whole number.`);
      return null;
    }
    return parsed;
  }

  function buildFields(): ConvertFields | null {
    const fields: {
      format: string;
      quality?: number;
      lossless?: boolean;
      width?: number;
      height?: number;
      percentage?: number;
      longestEdge?: number;
      fit?: string;
      withoutEnlargement: boolean;
      background?: string;
      autoOrient: boolean;
      keepMetadata: boolean;
      sizes?: string;
      removeBackground?: boolean;
      backgroundMode?: string;
      backgroundModel?: string;
      alphaMatting?: boolean;
    } = {
      format: formatId,
      withoutEnlargement,
      autoOrient,
      keepMetadata,
      ...(selectedFormat?.supportsQuality ? { quality } : {}),
      ...(selectedFormat?.supportsLossless ? { lossless } : {}),
      ...(selectedFormat && !selectedFormat.supportsAlpha ? { background } : {}),
      ...(removeBackground
        ? {
            removeBackground: true,
            backgroundMode,
            ...(backgroundModel ? { backgroundModel } : {}),
            ...(alphaMatting ? { alphaMatting: true } : {}),
            ...(backgroundMode === 'solid' ? { background } : {}),
          }
        : {}),
    };

    if (selectedFormat?.supportsMultiSize) {
      if (iconSizes.length === 0) {
        setError('Choose at least one icon size.');
        return null;
      }
      fields.sizes = iconSizes.join(',');
    } else {
      if (resizeMode === 'longestEdge') {
        const value = readPositiveInt(longestEdge, 'Longest edge');
        if (value === null) return null;
        fields.longestEdge = value;
      }

      if (resizeMode === 'percentage') {
        const value = Number(percentage);
        if (!Number.isFinite(value) || value < 1) {
          setError('Percentage must be at least 1.');
          return null;
        }
        fields.percentage = value;
      }

      if (resizeMode === 'dimensions') {
        const widthValue = width.trim() ? readPositiveInt(width, 'Width') : undefined;
        if (widthValue === null) return null;
        const heightValue = height.trim() ? readPositiveInt(height, 'Height') : undefined;
        if (heightValue === null) return null;
        if (widthValue === undefined && heightValue === undefined) {
          setError('Enter a width, a height, or both.');
          return null;
        }
        fields.width = widthValue;
        fields.height = heightValue;
        fields.fit = fit;
      }
    }

    return fields;
  }

  async function handleConvert() {
    if (!file || !canConvert) return;

    const fields = buildFields();
    if (!fields) return;

    const id = conversionId.current + 1;
    conversionId.current = id;
    setConverting(true);
    setError(null);
    setResult(null);

    try {
      const next = await convertImage(file, fields);
      if (conversionId.current === id) setResult(next);
    } catch (reason) {
      if (conversionId.current !== id) return;
      if (reason instanceof ApiError) {
        setError(reason.message);
      } else if (reason instanceof Error) {
        setError(reason.message);
      } else {
        setError('Conversion failed. Please try again.');
      }
    } finally {
      if (conversionId.current === id) setConverting(false);
    }
  }

  const inputLabels = formatList(formats?.input);
  const accept = `${
    formats?.input
      .flatMap((format) => format.extensions.map((extension) => `.${extension}`))
      .join(',') || 'image/*'
  },image/*`;

  return (
    <main className="mx-auto max-w-6xl px-5 pb-16 sm:px-8 sm:pb-24">
      <section className="max-w-3xl pt-10 sm:pt-16">
        <p className="inline-flex items-center gap-2 rounded-full border border-line bg-surface px-3 py-1 text-[0.65rem] font-semibold uppercase tracking-[0.2em] text-muted">
          <span className="h-1.5 w-1.5 rounded-full bg-accent" />
          Self-hosted image conversion
        </p>
        <h1 className="mt-5 text-[2.6rem] font-semibold leading-[1.04] tracking-[-0.04em] text-ink sm:text-6xl">
          Make images smaller.
          <span className="block text-muted">Keep them sharp.</span>
        </h1>
        <p className="mt-5 max-w-2xl text-base leading-relaxed text-muted sm:text-lg">
          Convert HEIC, camera RAW, PNG, JPEG, WebP, AVIF, GIF, TIFF, SVG, BMP, ICO and more in one
          quiet, private workspace. Remove backgrounds, use presets, and keep your files on-demand.
        </p>
        <a
          href="/batch"
          className="mt-5 inline-flex items-center gap-2 text-sm font-medium text-brand-ink transition hover:gap-2.5"
        >
          Need more than one file? Convert a batch
          <ArrowRightIcon className="h-4 w-4" />
        </a>
      </section>

      {formatsError ? (
        <div
          role="alert"
          className="mt-8 flex flex-col gap-3 rounded-xl border border-secondary/35 bg-secondary/10 px-4 py-3 text-sm text-ink sm:flex-row sm:items-center sm:justify-between"
        >
          <span className="flex items-start gap-2">
            <AlertIcon className="mt-0.5 h-4 w-4 shrink-0 text-secondary-ink" />
            {formatsError}
          </span>
          <button
            type="button"
            onClick={() => setFormatsRefresh((value) => value + 1)}
            className="btn-secondary self-start sm:self-auto"
          >
            Retry
          </button>
        </div>
      ) : null}

      {error ? (
        <div
          role="alert"
          className="mt-5 flex items-start gap-2 rounded-xl border border-secondary/35 bg-secondary/10 px-4 py-3 text-sm leading-relaxed text-ink"
        >
          <AlertIcon className="mt-0.5 h-4 w-4 shrink-0 text-secondary-ink" />
          {error}
        </div>
      ) : null}

      <div className="mt-8 grid items-start gap-5 sm:mt-10 lg:grid-cols-[minmax(0,1.35fr)_minmax(340px,0.65fr)]">
        <section className="panel overflow-hidden" aria-label="Image upload and result">
          <input
            ref={fileInputRef}
            type="file"
            accept={accept}
            tabIndex={-1}
            className="sr-only"
            onChange={(event) => {
              handleFiles(event.target.files);
              event.target.value = '';
            }}
          />

          {result ? (
            <ResultPanel result={result} resultUrl={resultUrl} onReset={reset} />
          ) : file ? (
            <FilePreview
              file={file}
              previewUrl={filePreviewUrl}
              onReset={reset}
              onChoose={() => fileInputRef.current?.click()}
            />
          ) : (
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              onDragOver={(event) => {
                event.preventDefault();
                setDragActive(true);
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={handleDrop}
              data-active={dragActive}
              className="dropzone flex min-h-[26rem] w-full flex-col items-center justify-center gap-5 px-6 py-14 text-center sm:min-h-[31rem]"
            >
              <span className="dropzone-icon grid h-16 w-16 place-items-center rounded-2xl border border-line bg-surface-2 text-brand-ink transition">
                <UploadIcon className="h-7 w-7" />
              </span>
              <span>
                <span className="block text-xl font-semibold tracking-tight text-ink">
                  Drop an image here
                </span>
                <span className="mt-1.5 block text-sm text-muted">
                  or <span className="font-medium text-brand-ink">browse files</span>
                </span>
              </span>
              <span className="flex max-w-md flex-wrap justify-center gap-1.5">
                {inputBadges.map((label) => (
                  <span key={label} className="badge">
                    {label}
                  </span>
                ))}
                {!formats ? (
                  <span className="badge">HEIC · RAW · PNG · JPEG · WebP · AVIF · TIFF · SVG</span>
                ) : null}
              </span>
              <span className="text-xs leading-relaxed text-muted">
                Up to {formatBytes(limits.maxFileSizeBytes)} ·{' '}
                {Math.round(limits.maxPixels / 1_000_000)} megapixels · one file at a time
              </span>
            </button>
          )}
        </section>

        <SettingsPanel
          formats={formats}
          loadingFormats={loadingFormats}
          formatId={formatId}
          onFormatChange={handleFormatChange}
          selectedFormat={selectedFormat}
          quality={quality}
          onQualityChange={setQuality}
          lossless={lossless}
          onLosslessChange={setLossless}
          resizeMode={resizeMode}
          onResizeModeChange={setResizeMode}
          longestEdge={longestEdge}
          onLongestEdgeChange={setLongestEdge}
          width={width}
          onWidthChange={setWidth}
          height={height}
          onHeightChange={setHeight}
          percentage={percentage}
          onPercentageChange={setPercentage}
          fit={fit}
          onFitChange={setFit}
          withoutEnlargement={withoutEnlargement}
          onWithoutEnlargementChange={setWithoutEnlargement}
          background={background}
          onBackgroundChange={setBackground}
          autoOrient={autoOrient}
          onAutoOrientChange={setAutoOrient}
          keepMetadata={keepMetadata}
          onKeepMetadataChange={setKeepMetadata}
          iconSizes={iconSizes}
          onIconSizesChange={setIconSizes}
          presets={presets}
          presetId={presetId}
          onPresetChange={applyPreset}
          removeBackground={removeBackground}
          onRemoveBackgroundChange={setRemoveBackground}
          backgroundMode={backgroundMode}
          onBackgroundModeChange={setBackgroundMode}
          backgroundModel={backgroundModel}
          onBackgroundModelChange={setBackgroundModel}
          alphaMatting={alphaMatting}
          onAlphaMattingChange={setAlphaMatting}
          canConvert={canConvert}
          converting={converting}
          onConvert={() => void handleConvert()}
        />
      </div>

      <section className="mt-8 flex flex-col gap-3 border-t border-line pt-5 text-xs text-muted sm:flex-row sm:items-center sm:justify-between">
        <p>
          Inputs: <span className="text-ink">{inputLabels}</span>. SVG is sanitized and rasterized.
        </p>
        <p className="flex items-center gap-2">
          <CheckIcon className="h-3.5 w-3.5 text-accent-ink" />
          No image data is persisted
        </p>
      </section>
    </main>
  );
}
