import { useEffect, useMemo, useState } from 'react';
import {
  ApiError,
  fetchBatch,
  fileDownloadUrl,
  type Batch,
  type BatchFile,
  type BatchStatus,
} from './api';
import { AlertIcon, ArrowRightIcon, CheckIcon, DownloadIcon, XIcon } from './components/Icons';
import {
  BATCH_STATUS_LABELS,
  formatBytes,
  formatCountdown,
  formatDimensions,
  savingsPercent,
} from './format';

const FILE_LABELS = {
  queued: 'Queued',
  processing: 'Converting',
  completed: 'Ready',
  failed: 'Failed',
  expired: 'Expired',
} as const;

const TERMINAL: readonly BatchStatus[] = ['completed', 'partial', 'failed', 'expired'];

function statusTone(status: BatchStatus): string {
  switch (status) {
    case 'completed':
      return 'badge-success';
    case 'partial':
    case 'failed':
      return 'badge-warning';
    case 'expired':
      return 'badge';
    default:
      return 'badge';
  }
}

function FileCard({ file, expired }: { file: BatchFile; expired: boolean }) {
  const dimensions = formatDimensions(file.width ?? 0, file.height ?? 0);
  const savings =
    file.outputBytes === null ? null : savingsPercent(file.inputBytes, file.outputBytes);
  const unavailable = expired || file.status === 'expired';

  return (
    <li className="overflow-hidden rounded-2xl border border-line bg-surface">
      <div className="flex h-40 items-center justify-center bg-[var(--preview-bg)] p-3">
        {!unavailable && file.status === 'completed' && file.downloadUrl ? (
          <img
            src={fileDownloadUrl(file.id)}
            alt={`Converted preview for ${file.name}`}
            className="max-h-full max-w-full rounded-lg object-contain"
            loading="lazy"
          />
        ) : unavailable ? (
          <span className="flex flex-col items-center gap-2 text-xs text-muted">
            <XIcon className="h-6 w-6" />
            Expired
          </span>
        ) : file.status === 'processing' || file.status === 'queued' ? (
          <span className="flex flex-col items-center gap-2 text-xs text-muted">
            <span className="spinner" aria-hidden="true" />
            {FILE_LABELS[file.status]}
          </span>
        ) : file.status === 'failed' ? (
          <span className="flex flex-col items-center gap-2 px-4 text-center text-xs text-muted">
            <AlertIcon className="h-6 w-6 text-secondary-ink" />
            Could not convert
          </span>
        ) : (
          <span className="flex flex-col items-center gap-2 text-xs text-muted">
            <XIcon className="h-6 w-6" />
            Expired
          </span>
        )}
      </div>

      <div className="p-3.5">
        <div className="flex items-start justify-between gap-2">
          <p className="min-w-0 truncate text-sm font-semibold text-ink" title={file.name}>
            {file.name}
          </p>
          <span
            className={
              unavailable ? 'badge' : file.status === 'completed' ? 'badge-success' : 'badge'
            }
          >
            {unavailable ? FILE_LABELS.expired : FILE_LABELS[file.status]}
          </span>
        </div>

        {file.status === 'failed' && file.error ? (
          <p className="mt-2 text-xs leading-relaxed text-muted">{file.error.message}</p>
        ) : null}

        {!unavailable && file.status === 'completed' ? (
          <>
            <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
              <span className="font-medium text-ink">{file.outputFormat?.toUpperCase()}</span>
              <span>{dimensions}</span>
              {savings !== null ? (
                <span className={savings >= 0 ? 'text-accent-ink' : 'text-muted'}>
                  {savings >= 0 ? `${savings}% saved` : `${Math.abs(savings)}% larger`}
                </span>
              ) : null}
            </div>
            <p className="mt-1 text-[0.68rem] text-muted">
              {formatBytes(file.inputBytes)} → {formatBytes(file.outputBytes ?? 0)}
            </p>
            <a href={fileDownloadUrl(file.id, true)} className="btn-secondary mt-3 w-full" download>
              <DownloadIcon className="h-3.5 w-3.5" />
              Download
            </a>
          </>
        ) : null}
      </div>
    </li>
  );
}

export function BatchResultPage({ batchId }: { readonly batchId: string }) {
  const [batch, setBatch] = useState<Batch | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let active = true;
    let stopped = false;
    let timer: number | undefined;

    const stop = () => {
      stopped = true;
      if (timer !== undefined) {
        window.clearInterval(timer);
        timer = undefined;
      }
    };

    const tick = async () => {
      if (stopped) return;
      try {
        const next = await fetchBatch(batchId);
        if (!active) return;
        setBatch(next);
        setError(null);
        setNotFound(false);
        if (TERMINAL.includes(next.status)) stop();
      } catch (reason) {
        if (!active) return;
        if (reason instanceof ApiError && reason.status === 404) {
          setNotFound(true);
          setError(null);
          stop();
        } else {
          setError(reason instanceof Error ? reason.message : 'Could not load the batch.');
        }
      }
    };

    void tick();
    if (!stopped) timer = window.setInterval(() => void tick(), 1000);

    return () => {
      active = false;
      stop();
    };
  }, [batchId]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const expiresInSeconds = useMemo(() => {
    if (!batch?.expiresAt) return batch?.expiresInSeconds ?? null;
    return Math.max(0, Math.floor((Date.parse(batch.expiresAt) - now) / 1000));
  }, [batch, now]);

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  }

  if (notFound) {
    return (
      <main className="mx-auto max-w-3xl px-5 py-20 sm:px-8">
        <h1 className="text-3xl font-semibold tracking-tight text-ink">Batch not found</h1>
        <p className="mt-3 text-sm leading-relaxed text-muted">
          This batch ID is unknown or the link is incomplete. Batch links are private; ask the
          person who created it to share the full URL.
        </p>
        <a href="/" className="btn-primary mt-6">
          Convert an image
          <ArrowRightIcon className="h-4 w-4" />
        </a>
      </main>
    );
  }

  if (!batch) {
    return (
      <main className="mx-auto max-w-6xl px-5 py-20 sm:px-8">
        <div className="panel flex items-center gap-3 p-6 text-sm text-muted">
          <span className="spinner" aria-hidden="true" />
          Loading batch…
        </div>
      </main>
    );
  }

  const finished = batch.completedFiles + batch.failedFiles;
  const progress = batch.totalFiles === 0 ? 0 : Math.round((finished / batch.totalFiles) * 100);
  const isExpired = batch.status === 'expired' || expiresInSeconds === 0;

  return (
    <main className="mx-auto max-w-6xl px-5 pb-16 sm:px-8 sm:pb-24">
      <section className="flex flex-col gap-4 pt-10 sm:flex-row sm:items-end sm:justify-between sm:pt-16">
        <div>
          <a
            href="/batch"
            className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.16em] text-muted transition hover:text-ink"
          >
            <ArrowRightIcon className="h-3.5 w-3.5 rotate-180" />
            New batch
          </a>
          <h1 className="mt-4 text-[2.3rem] font-semibold leading-[1.05] tracking-[-0.04em] text-ink sm:text-5xl">
            Batch results
          </h1>
          <p className="mt-3 text-sm text-muted">
            {batch.totalFiles} file{batch.totalFiles === 1 ? '' : 's'} ·{' '}
            {batch.status === 'processing' || batch.status === 'queued'
              ? 'conversion in progress'
              : 'conversion finished'}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => void copyLink()} className="btn-secondary">
            {copied ? <CheckIcon className="h-4 w-4 text-accent-ink" /> : null}
            {copied ? 'Link copied' : 'Share link'}
          </button>
          {batch.zipUrl && !isExpired ? (
            <a href={batch.zipUrl} className="btn-primary" download>
              <DownloadIcon className="h-4 w-4" />
              Download ZIP
            </a>
          ) : null}
        </div>
      </section>

      {error ? (
        <div
          role="alert"
          className="mt-6 flex items-start gap-2 rounded-xl border border-secondary/35 bg-secondary/10 px-4 py-3 text-sm leading-relaxed text-ink"
        >
          <AlertIcon className="mt-0.5 h-4 w-4 shrink-0 text-secondary-ink" />
          {error}
        </div>
      ) : null}

      <section className="panel mt-8 p-5 sm:p-6" aria-label="Batch progress">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className={statusTone(batch.status)}>{BATCH_STATUS_LABELS[batch.status]}</span>
            <span className="text-xs text-muted">
              {finished} of {batch.totalFiles} finished
            </span>
            {batch.failedFiles > 0 ? (
              <span className="text-xs text-secondary-ink">{batch.failedFiles} failed</span>
            ) : null}
          </div>
          <span className="text-xs text-muted">
            {isExpired
              ? 'Expired'
              : batch.expiresInSeconds === null
                ? 'Expiry starts when the last file finishes'
                : `Expires in ${formatCountdown(expiresInSeconds)}`}
          </span>
        </div>

        <div className="mt-4 h-2 overflow-hidden rounded-full bg-surface-2">
          <div
            className="h-full rounded-full bg-gradient-to-r from-secondary via-primary to-accent transition-all duration-500"
            style={{ width: `${progress}%` }}
          />
        </div>

        <div className="mt-4 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
          <div>
            <p className="text-[0.65rem] font-semibold uppercase tracking-[0.15em] text-muted">
              Completed
            </p>
            <p className="mt-1 font-semibold text-ink">{batch.completedFiles}</p>
          </div>
          <div>
            <p className="text-[0.65rem] font-semibold uppercase tracking-[0.15em] text-muted">
              Failed
            </p>
            <p className="mt-1 font-semibold text-ink">{batch.failedFiles}</p>
          </div>
          <div>
            <p className="text-[0.65rem] font-semibold uppercase tracking-[0.15em] text-muted">
              Pending
            </p>
            <p className="mt-1 font-semibold text-ink">{batch.pendingFiles}</p>
          </div>
          <div>
            <p className="text-[0.65rem] font-semibold uppercase tracking-[0.15em] text-muted">
              Batch ID
            </p>
            <p className="mt-1 truncate font-mono text-xs text-ink" title={batch.id}>
              {batch.id.slice(0, 12)}…
            </p>
          </div>
        </div>

        {isExpired ? (
          <p className="mt-4 rounded-lg border border-line bg-surface-2 px-3 py-2 text-xs leading-relaxed text-muted">
            This batch has expired. The files were deleted after the retention window; this page
            keeps the record only.
          </p>
        ) : null}
      </section>

      <ul className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {batch.files.map((file) => (
          <FileCard key={file.id} file={file} expired={isExpired} />
        ))}
      </ul>

      <section className="mt-8 flex flex-col gap-3 border-t border-line pt-5 text-xs text-muted sm:flex-row sm:items-center sm:justify-between">
        <p>
          {batch.pendingFiles > 0
            ? 'This page updates automatically while files are converting.'
            : 'All files have finished. Download individual results or the ZIP above.'}
        </p>
        <p className="flex items-center gap-2">
          <CheckIcon className="h-3.5 w-3.5 text-accent-ink" />
          Kept until {batch.expiresAt ? new Date(batch.expiresAt).toLocaleString() : 'completion'}
        </p>
      </section>
    </main>
  );
}
