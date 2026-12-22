import { type DragEvent, type KeyboardEvent, useEffect, useMemo, useRef, useState } from 'react';
import {
  ApiError,
  createBatch,
  fetchFormats,
  fetchPresets,
  type ConvertFields,
  type FormatsResponse,
  type Preset,
} from './api';
import { AlertIcon, ArrowRightIcon, CheckIcon, UploadIcon, XIcon } from './components/Icons';
import { formatBytes } from './format';

type ResizeMode = 'none' | 'longestEdge' | 'dimensions' | 'percentage';

const FALLBACK_LIMITS = {
  maxFileSizeBytes: 50 * 1024 * 1024,
  maxPixels: 100_000_000,
  maxFilesPerBatch: 30,
  conversionTimeoutSeconds: 60,
  conversionConcurrency: 1,
} as const;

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

interface SelectedFile {
  readonly id: string;
  readonly file: File;
  readonly previewUrl: string;
  readonly formatOverride: string;
}

function newClientId(): string {
  return typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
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
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  description?: string;
}) {
  return (
    <label className="flex cursor-pointer items-start gap-3 text-sm">
      <input
        type="checkbox"
        checked={checked}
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

export function BatchCreatePage() {
  const [formats, setFormats] = useState<FormatsResponse | null>(null);
  const [presets, setPresets] = useState<readonly Preset[]>([]);
  const [loadingFormats, setLoadingFormats] = useState(true);
  const [formatsError, setFormatsError] = useState<string | null>(null);
  const [formatsRefresh, setFormatsRefresh] = useState(0);

  const [files, setFiles] = useState<SelectedFile[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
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
  const filesRef = useRef(files);
  filesRef.current = files;

  const limits = formats?.limits ?? FALLBACK_LIMITS;
  const selectedFormat = useMemo(
    () => formats?.output.find((format) => format.id === formatId) ?? null,
    [formats, formatId],
  );
  const canCreate = files.length > 0 && Boolean(formats) && Boolean(selectedFormat) && !creating;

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

  useEffect(
    () => () => {
      for (const selected of filesRef.current) URL.revokeObjectURL(selected.previewUrl);
    },
    [],
  );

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

  function addFiles(list: FileList | null) {
    if (!list || list.length === 0) return;

    const remaining = Math.max(0, limits.maxFilesPerBatch - files.length);
    const accepted: SelectedFile[] = [];
    const rejected: string[] = [];

    for (const file of Array.from(list)) {
      if (accepted.length >= remaining) {
        rejected.push('batch limit reached');
        break;
      }
      if (file.size > limits.maxFileSizeBytes) {
        rejected.push(`${file.name} is too large`);
        continue;
      }
      accepted.push({
        id: newClientId(),
        file,
        previewUrl: URL.createObjectURL(file),
        formatOverride: '',
      });
    }

    if (accepted.length > 0) {
      setFiles((current) => [...current, ...accepted]);
      setError(null);
    }
    if (rejected.length > 0) {
      setError(
        `${rejected.slice(0, 3).join('; ')}${
          rejected.length > 3 ? `; and ${rejected.length - 3} more` : ''
        }. Files can be up to ${formatBytes(limits.maxFileSizeBytes)}.`,
      );
    }
  }

  function removeFile(id: string) {
    setFiles((current) => {
      const target = current.find((selected) => selected.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return current.filter((selected) => selected.id !== id);
    });
  }

  function setOverride(id: string, formatOverride: string) {
    setFiles((current) =>
      current.map((selected) => (selected.id === id ? { ...selected, formatOverride } : selected)),
    );
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragActive(false);
    addFiles(event.dataTransfer.files);
  }

  function handleDropzoneKey(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      fileInputRef.current?.click();
    }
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

  async function handleCreate() {
    if (!canCreate) return;
    const fields = buildFields();
    if (!fields) return;

    setCreating(true);
    setError(null);

    try {
      const batch = await createBatch(
        files.map((selected) => selected.file),
        fields,
        files.map((selected) =>
          selected.formatOverride ? { format: selected.formatOverride } : {},
        ),
      );
      window.location.assign(`/b/${batch.id}`);
    } catch (reason) {
      if (reason instanceof ApiError) {
        setError(reason.message);
      } else if (reason instanceof Error) {
        setError(reason.message);
      } else {
        setError('Could not create the batch. Please try again.');
      }
      setCreating(false);
    }
  }

  const accept = `${
    formats?.input
      .flatMap((format) => format.extensions.map((extension) => `.${extension}`))
      .join(',') || 'image/*'
  },image/*`;

  const activePreset = presets.find((preset) => preset.id === presetId);
  const backgroundModels = formats?.background.models ?? [];
  const defaultBackgroundModel = formats?.background.defaultModel ?? 'birefnet-general-lite';
  const defaultBackgroundLabel =
    backgroundModels.find((model) => model.id === defaultBackgroundModel)?.label ??
    'Server default';
  const selectedBackgroundModel =
    backgroundModels.find((model) => model.id === backgroundModel) ?? null;

  return (
    <main className="mx-auto max-w-6xl px-5 pb-16 sm:px-8 sm:pb-24">
      <section className="max-w-3xl pt-10 sm:pt-16">
        <a
          href="/"
          className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.16em] text-muted transition hover:text-ink"
        >
          <ArrowRightIcon className="h-3.5 w-3.5 rotate-180" />
          Single image
        </a>
        <h1 className="mt-5 text-[2.4rem] font-semibold leading-[1.05] tracking-[-0.04em] text-ink sm:text-5xl">
          Convert a whole batch.
          <span className="block text-muted">Leave the tab if you want.</span>
        </h1>
        <p className="mt-5 max-w-2xl text-base leading-relaxed text-muted">
          Upload up to {limits.maxFilesPerBatch} images. Conversion runs asynchronously, and every
          result is available from a private, shareable page.
        </p>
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
        <section className="panel overflow-hidden" aria-label="Batch files">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept={accept}
            tabIndex={-1}
            className="sr-only"
            onChange={(event) => {
              addFiles(event.target.files);
              event.target.value = '';
            }}
          />

          <div className="p-3 sm:p-4">
            <div
              role="button"
              tabIndex={0}
              onClick={() => fileInputRef.current?.click()}
              onKeyDown={handleDropzoneKey}
              onDragOver={(event) => {
                event.preventDefault();
                setDragActive(true);
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={handleDrop}
              data-active={dragActive}
              className={`dropzone flex w-full flex-col items-center justify-center rounded-2xl px-6 text-center transition ${
                files.length === 0 ? 'min-h-[24rem] gap-5 py-14' : 'gap-2 py-6'
              }`}
            >
              <span className="dropzone-icon grid h-12 w-12 place-items-center rounded-2xl border border-line bg-surface-2 text-brand-ink">
                <UploadIcon className="h-6 w-6" />
              </span>
              <span className={files.length === 0 ? 'mt-2' : ''}>
                <span className="block text-lg font-semibold tracking-tight text-ink">
                  {files.length === 0 ? 'Drop images here' : 'Add more images'}
                </span>
                <span className="mt-1 block text-sm text-muted">
                  or <span className="font-medium text-brand-ink">browse files</span>
                </span>
              </span>
              <span className="text-xs text-muted">
                {files.length} / {limits.maxFilesPerBatch} files · up to{' '}
                {formatBytes(limits.maxFileSizeBytes)} each
              </span>
            </div>

            {files.length > 0 ? (
              <ul className="mt-3 space-y-2" aria-label="Selected files">
                {files.map((selected) => (
                  <li
                    key={selected.id}
                    className="flex flex-col gap-3 rounded-xl border border-line bg-surface-2 p-3 sm:flex-row sm:items-center"
                  >
                    <div className="h-14 w-14 shrink-0 overflow-hidden rounded-lg bg-[var(--preview-bg)]">
                      <img
                        src={selected.previewUrl}
                        alt=""
                        className="h-full w-full object-contain"
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p
                        className="truncate text-sm font-medium text-ink"
                        title={selected.file.name}
                      >
                        {selected.file.name}
                      </p>
                      <p className="mt-0.5 text-xs text-muted">{formatBytes(selected.file.size)}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <label className="sr-only" htmlFor={`format-${selected.id}`}>
                        Output format for {selected.file.name}
                      </label>
                      <select
                        id={`format-${selected.id}`}
                        value={selected.formatOverride}
                        onChange={(event) => setOverride(selected.id, event.target.value)}
                        className="field w-auto min-w-28 py-1.5 text-xs"
                      >
                        <option value="">Batch format</option>
                        {formats?.output.map((format) => (
                          <option key={format.id} value={format.id}>
                            {format.label}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => removeFile(selected.id)}
                        className="btn-icon"
                        aria-label={`Remove ${selected.file.name}`}
                      >
                        <XIcon className="h-4 w-4" />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        </section>

        <aside className="panel p-5 sm:p-6 lg:sticky lg:top-6">
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-brand-ink">
                Batch
              </p>
              <h2 className="mt-1 text-xl font-semibold tracking-tight text-ink">
                Settings for every file
              </h2>
            </div>
            <span className="badge">Async</span>
          </div>

          <div className="mt-6 space-y-5">
            {presets.length > 0 ? (
              <label className="block" htmlFor="batch-preset">
                <FieldLabel>Preset</FieldLabel>
                <select
                  id="batch-preset"
                  className="field"
                  value={presetId}
                  onChange={(event) => applyPreset(event.target.value)}
                  disabled={creating}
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

            <label className="block" htmlFor="batch-format">
              <FieldLabel>Default format</FieldLabel>
              <select
                id="batch-format"
                className="field"
                value={formatId}
                onChange={(event) => handleFormatChange(event.target.value)}
                disabled={loadingFormats || !formats}
              >
                {formats?.output.map((format) => (
                  <option key={format.id} value={format.id}>
                    {format.label}
                  </option>
                ))}
                {!formats ? <option value="webp">WebP</option> : null}
              </select>
              {selectedFormat?.notes ? (
                <p className="mt-1.5 text-xs leading-relaxed text-muted">{selectedFormat.notes}</p>
              ) : null}
            </label>

            {selectedFormat?.supportsQuality ? (
              <div>
                <div className="flex items-center justify-between gap-3">
                  <label htmlFor="batch-quality">
                    <FieldLabel>Quality</FieldLabel>
                  </label>
                  <span className="rounded-md bg-surface-2 px-2 py-1 text-xs font-semibold tabular-nums text-ink">
                    {quality}
                  </span>
                </div>
                <input
                  id="batch-quality"
                  type="range"
                  min={1}
                  max={100}
                  value={quality}
                  onChange={(event) => setQuality(Number(event.target.value))}
                  disabled={lossless}
                  className="range"
                />
              </div>
            ) : null}

            {selectedFormat?.supportsLossless &&
            selectedFormat.id !== 'png' &&
            selectedFormat.id !== 'tiff' ? (
              <Toggle
                checked={lossless}
                onChange={setLossless}
                label="Lossless"
                description="Ignore quality and preserve every pixel."
              />
            ) : null}

            <div className="rounded-xl border border-line bg-surface-2 px-3 py-3">
              <Toggle
                checked={removeBackground}
                onChange={setRemoveBackground}
                label="Remove background"
                description="Uses the background-removal sidecar before resizing and encoding."
              />

              {removeBackground ? (
                <div className="mt-3 space-y-3 pl-7">
                  <label className="block" htmlFor="batch-background-mode">
                    <FieldLabel>Background</FieldLabel>
                    <select
                      id="batch-background-mode"
                      className="field"
                      value={backgroundMode}
                      onChange={(event) => setBackgroundMode(event.target.value)}
                      disabled={creating}
                    >
                      {BACKGROUND_MODES.map((mode) => (
                        <option key={mode.id} value={mode.id}>
                          {mode.label}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="block" htmlFor="batch-background-model">
                    <FieldLabel>Model</FieldLabel>
                    <select
                      id="batch-background-model"
                      className="field"
                      value={backgroundModel}
                      onChange={(event) => setBackgroundModel(event.target.value)}
                      disabled={creating}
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
                    onChange={setAlphaMatting}
                    label="Refine fine edges"
                    description="Use closed-form alpha matting for hair, fur and intricate edges. Slower on large images."
                  />

                  {backgroundMode === 'solid' ||
                  (selectedFormat && !selectedFormat.supportsAlpha) ? (
                    <label className="block" htmlFor="batch-background-removal-color">
                      <FieldLabel>
                        {backgroundMode === 'solid' ? 'Solid color' : 'Flatten color'}
                      </FieldLabel>
                      <div className="flex items-center gap-3">
                        <input
                          id="batch-background-removal-color"
                          type="color"
                          value={background}
                          onChange={(event) => setBackground(event.target.value)}
                          disabled={creating}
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
                          setIconSizes(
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
                  Every checked size is included in each icon bundle. Resize controls are ignored
                  for icon output.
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
                        onClick={() => setResizeMode(mode.id)}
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
                  <label className="block" htmlFor="batch-longest-edge">
                    <FieldLabel>Longest edge (px)</FieldLabel>
                    <input
                      id="batch-longest-edge"
                      className="field"
                      type="number"
                      min={1}
                      max={50000}
                      value={longestEdge}
                      onChange={(event) => setLongestEdge(event.target.value)}
                    />
                  </label>
                ) : null}

                {resizeMode === 'dimensions' ? (
                  <div className="space-y-3">
                    <div className="grid grid-cols-2 gap-3">
                      <label className="block" htmlFor="batch-width">
                        <FieldLabel>Width</FieldLabel>
                        <input
                          id="batch-width"
                          className="field"
                          type="number"
                          min={1}
                          max={50000}
                          placeholder="auto"
                          value={width}
                          onChange={(event) => setWidth(event.target.value)}
                        />
                      </label>
                      <label className="block" htmlFor="batch-height">
                        <FieldLabel>Height</FieldLabel>
                        <input
                          id="batch-height"
                          className="field"
                          type="number"
                          min={1}
                          max={50000}
                          placeholder="auto"
                          value={height}
                          onChange={(event) => setHeight(event.target.value)}
                        />
                      </label>
                    </div>
                    <label className="block" htmlFor="batch-fit">
                      <FieldLabel>Fit</FieldLabel>
                      <select
                        id="batch-fit"
                        className="field"
                        value={fit}
                        onChange={(event) => setFit(event.target.value)}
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
                  <label className="block" htmlFor="batch-percentage">
                    <FieldLabel>Scale (%)</FieldLabel>
                    <input
                      id="batch-percentage"
                      className="field"
                      type="number"
                      min={1}
                      max={1000}
                      value={percentage}
                      onChange={(event) => setPercentage(event.target.value)}
                    />
                  </label>
                ) : null}

                {resizeMode !== 'none' ? (
                  <Toggle
                    checked={withoutEnlargement}
                    onChange={setWithoutEnlargement}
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
                  onChange={setAutoOrient}
                  label="Auto-orient"
                  description="Apply EXIF rotation before converting."
                />
                <Toggle
                  checked={keepMetadata}
                  onChange={setKeepMetadata}
                  label="Keep metadata"
                  description="Preserve EXIF and color profiles. Off strips GPS and camera data."
                />
                {selectedFormat && !selectedFormat.supportsAlpha ? (
                  <label className="block" htmlFor="batch-background">
                    <FieldLabel>Transparency background</FieldLabel>
                    <div className="flex items-center gap-3">
                      <input
                        id="batch-background"
                        type="color"
                        value={background}
                        onChange={(event) => setBackground(event.target.value)}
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
            onClick={() => void handleCreate()}
            disabled={!canCreate}
            className="btn-primary mt-6 w-full disabled:cursor-not-allowed disabled:opacity-50"
            aria-busy={creating}
          >
            {creating ? (
              <>
                <span className="spinner" aria-hidden="true" />
                Creating batch…
              </>
            ) : (
              <>
                Create batch ({files.length})
                <ArrowRightIcon className="h-4 w-4" />
              </>
            )}
          </button>

          <p className="mt-3 text-center text-[0.7rem] leading-relaxed text-muted">
            Results expire automatically after the retention window.
          </p>
        </aside>
      </div>

      <section className="mt-8 flex flex-col gap-3 border-t border-line pt-5 text-xs text-muted sm:flex-row sm:items-center sm:justify-between">
        <p>
          Each file can use the batch format or its own output format. SVG inputs are sanitized and
          rasterized.
        </p>
        <p className="flex items-center gap-2">
          <CheckIcon className="h-3.5 w-3.5 text-accent-ink" />
          Private batch link
        </p>
      </section>
    </main>
  );
}
