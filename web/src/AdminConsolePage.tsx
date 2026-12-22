import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import Chart from 'chart.js/auto';
import {
  ApiError,
  fetchAdminApiKeys,
  fetchAdminSession,
  fetchAdminSettings,
  fetchReport,
  loginAdmin,
  logoutAdmin,
  purgeStoredImages,
  reportCsvUrl,
  updateAdminSettings,
  type AdminApiKey,
  type AdminSettings,
  type ReportDashboard,
  type ReportFilters,
  type ReportRange,
} from './api';
import { AdminApiPanel } from './AdminApiPanel';
import { AlertIcon, CheckIcon, DownloadIcon } from './components/Icons';
import { formatBytes } from './format';

const RANGE_OPTIONS: ReadonlyArray<{ id: ReportRange; label: string }> = [
  { id: 'today', label: 'Today' },
  { id: '7d', label: 'Last 7 days' },
  { id: '30d', label: 'Last 30 days' },
  { id: 'all', label: 'All time' },
  { id: 'custom', label: 'Custom range' },
];

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

function daysAgo(days: number): string {
  return new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
}

function formatNumber(value: number): string {
  return new Intl.NumberFormat().format(value);
}

function formatPercent(value: number): string {
  return `${value.toFixed(value >= 10 ? 0 : 1)}%`;
}

function formatSavedBytes(value: number): string {
  return `${value < 0 ? '−' : ''}${formatBytes(Math.abs(value))}`;
}

function formatDuration(milliseconds: number): string {
  if (milliseconds <= 0) return '—';
  if (milliseconds < 1000) return `${Math.round(milliseconds)} ms`;
  return `${(milliseconds / 1000).toFixed(1)} s`;
}

function LoginPanel({ onAuthenticated }: { onAuthenticated: () => void }) {
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await loginAdmin(username, password);
      setPassword('');
      onAuthenticated();
    } catch (reason) {
      setError(reason instanceof ApiError ? reason.message : 'Sign in failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-[70vh] max-w-md items-center px-5 py-12 sm:px-8">
      <form onSubmit={(event) => void handleSubmit(event)} className="panel w-full p-6 sm:p-8">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-brand-ink">openpic</p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight text-ink">Admin console</h1>
        <p className="mt-3 text-sm leading-relaxed text-muted">
          Sign in with your administrator credentials. Sessions are signed and expire after 12
          hours.
        </p>

        {error ? (
          <div
            role="alert"
            className="mt-5 flex items-start gap-2 rounded-xl border border-secondary/35 bg-secondary/10 px-3 py-2.5 text-sm text-ink"
          >
            <AlertIcon className="mt-0.5 h-4 w-4 shrink-0 text-secondary-ink" />
            {error}
          </div>
        ) : null}

        <div className="mt-6 space-y-4">
          <label className="block" htmlFor="admin-username">
            <span className="mb-1.5 block text-xs font-semibold uppercase tracking-[0.14em] text-muted">
              Username
            </span>
            <input
              id="admin-username"
              className="field"
              autoComplete="username"
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              required
            />
          </label>
          <label className="block" htmlFor="admin-password">
            <span className="mb-1.5 block text-xs font-semibold uppercase tracking-[0.14em] text-muted">
              Password
            </span>
            <input
              id="admin-password"
              className="field"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              required
            />
          </label>
        </div>

        <button type="submit" className="btn-primary mt-6 w-full" disabled={busy}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
    </main>
  );
}

function StatCard({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-2xl border border-line bg-surface px-4 py-4">
      <p className="text-[0.65rem] font-semibold uppercase tracking-[0.15em] text-muted">{label}</p>
      <p className="mt-2 text-2xl font-semibold tracking-tight text-ink">{value}</p>
      {hint ? <p className="mt-1 text-xs leading-relaxed text-muted">{hint}</p> : null}
    </div>
  );
}

function TrafficChart({ series }: { series: ReportDashboard['series'] }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const chart = new Chart(canvas, {
      type: 'line',
      data: {
        labels: series.map((point) => point.day.slice(5)),
        datasets: [
          {
            label: 'Conversions',
            data: series.map((point) => point.conversions),
            borderColor: '#00E0BB',
            backgroundColor: 'rgba(0, 224, 187, 0.14)',
            fill: true,
            tension: 0.35,
            pointRadius: 2,
            borderWidth: 2,
          },
          {
            label: 'Visitors',
            data: series.map((point) => point.visitors),
            borderColor: '#9A2AEA',
            backgroundColor: 'rgba(154, 42, 234, 0.1)',
            fill: false,
            tension: 0.35,
            pointRadius: 2,
            borderWidth: 2,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: {
            labels: { color: '#A6B1C4', boxWidth: 12, boxHeight: 12 },
          },
        },
        scales: {
          x: {
            ticks: { color: '#8FA3BF', maxTicksLimit: 10 },
            grid: { color: 'rgba(143, 163, 191, 0.12)' },
          },
          y: {
            beginAtZero: true,
            ticks: { color: '#8FA3BF', precision: 0 },
            grid: { color: 'rgba(143, 163, 191, 0.12)' },
          },
        },
      },
    });

    return () => chart.destroy();
  }, [series]);

  return (
    <div className="h-72">
      <canvas ref={canvasRef} aria-label="Conversions and visitors per day" role="img" />
    </div>
  );
}

function EmptyRow({ label }: { label: string }) {
  return <p className="py-3 text-sm text-muted">{label}</p>;
}

const RETENTION_PRESETS = [
  { hours: 1, label: '1h' },
  { hours: 8, label: '8h' },
  { hours: 12, label: '12h' },
  { hours: 24, label: '24h' },
  { hours: 48, label: '48h' },
  { hours: 72, label: '72h' },
  { hours: 168, label: '7d' },
] as const;

function formatRetentionLabel(hours: number): string {
  if (hours % 24 === 0 && hours >= 48) {
    return `${hours}h (${hours / 24} days)`;
  }
  return `${hours} hour${hours === 1 ? '' : 's'}`;
}

function StorageControls({
  settings,
  pendingFiles,
  pendingBytes,
  onSettingsUpdated,
  onPurged,
  onUnauthorized,
}: {
  settings: AdminSettings | null;
  pendingFiles: number;
  pendingBytes: number;
  onSettingsUpdated: (next: AdminSettings) => void;
  onPurged: () => void;
  onUnauthorized: () => void;
}) {
  const [hoursInput, setHoursInput] = useState(() => String(settings?.retentionHours ?? 24));
  const [saving, setSaving] = useState(false);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  const [confirmingPurge, setConfirmingPurge] = useState(false);
  const [purging, setPurging] = useState(false);
  const [purgeNotice, setPurgeNotice] = useState<string | null>(null);
  const [purgeError, setPurgeError] = useState<string | null>(null);

  useEffect(() => {
    if (settings) setHoursInput(String(settings.retentionHours));
  }, [settings]);

  const minHours = settings?.minRetentionHours ?? 1;
  const maxHours = settings?.maxRetentionHours ?? 720;

  async function saveRetention(hours: number) {
    if (!Number.isInteger(hours) || hours < minHours || hours > maxHours) {
      setSaveError(`Enter a whole number between ${minHours} and ${maxHours} hours.`);
      return;
    }

    setSaving(true);
    setSaveError(null);
    setSaveNotice(null);
    try {
      const updated = await updateAdminSettings({ retentionHours: hours });
      onSettingsUpdated({
        retentionHours: updated.retentionHours,
        defaultRetentionHours: updated.defaultRetentionHours,
        minRetentionHours: updated.minRetentionHours,
        maxRetentionHours: updated.maxRetentionHours,
        requireApiKey: updated.requireApiKey,
      });
      const cleaned =
        updated.expiredBatchesCleaned > 0
          ? ` · ${updated.expiredBatchesCleaned} expired batch${updated.expiredBatchesCleaned === 1 ? '' : 'es'} cleaned`
          : '';
      setSaveNotice(
        `Auto-delete updated to ${formatRetentionLabel(updated.retentionHours)}${cleaned}.`,
      );
      if (updated.expiredBatchesCleaned > 0) onPurged();
    } catch (reason) {
      if (reason instanceof ApiError && reason.status === 401) {
        onUnauthorized();
        return;
      }
      setSaveError(reason instanceof Error ? reason.message : 'Could not update retention.');
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await saveRetention(Number(hoursInput));
  }

  async function handlePurge() {
    setPurging(true);
    setPurgeError(null);
    setPurgeNotice(null);
    try {
      const result = await purgeStoredImages();
      setConfirmingPurge(false);
      if (result.purgedBatches === 0 && result.purgedFiles === 0) {
        setPurgeNotice('No stored batch images were found to purge.');
      } else {
        setPurgeNotice(
          `Purged ${result.purgedBatches} batch${result.purgedBatches === 1 ? '' : 'es'} (${result.purgedFiles} file${result.purgedFiles === 1 ? '' : 's'}, ${formatBytes(result.freedBytes)} freed).`,
        );
      }
      onPurged();
    } catch (reason) {
      if (reason instanceof ApiError && reason.status === 401) {
        onUnauthorized();
        return;
      }
      setPurgeError(reason instanceof Error ? reason.message : 'Could not purge stored images.');
    } finally {
      setPurging(false);
    }
  }

  return (
    <section className="panel mt-6 grid gap-6 p-5 sm:p-6 lg:grid-cols-2">
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-ink">Auto-delete retention</h2>
          {settings ? (
            <span className="badge">Current: {formatRetentionLabel(settings.retentionHours)}</span>
          ) : null}
        </div>
        <p className="mt-2 text-sm leading-relaxed text-muted">
          Batch uploads and converted images are automatically deleted after this many hours once
          the last file finishes. Changing it updates existing batches right away.
        </p>

        <div className="mt-4 flex flex-wrap gap-1.5">
          {RETENTION_PRESETS.map((preset) => {
            const active = settings?.retentionHours === preset.hours;
            return (
              <button
                key={preset.hours}
                type="button"
                disabled={saving}
                onClick={() => {
                  setHoursInput(String(preset.hours));
                  void saveRetention(preset.hours);
                }}
                className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
                  active
                    ? 'border-accent/50 bg-accent/15 text-accent-ink'
                    : 'border-line bg-surface-2 text-muted hover:border-primary/50 hover:text-ink'
                }`}
              >
                {preset.label}
              </button>
            );
          })}
        </div>

        <form onSubmit={(event) => void handleSaveSubmit(event)} className="mt-4 flex gap-2">
          <label className="sr-only" htmlFor="retention-hours">
            Retention hours
          </label>
          <input
            id="retention-hours"
            type="number"
            min={minHours}
            max={maxHours}
            step={1}
            inputMode="numeric"
            value={hoursInput}
            onChange={(event) => setHoursInput(event.target.value)}
            disabled={saving}
            className="field max-w-32"
          />
          <button type="submit" className="btn-primary" disabled={saving}>
            {saving ? 'Saving…' : 'Save hours'}
          </button>
        </form>

        {saveNotice ? (
          <p className="mt-3 flex items-center gap-1.5 text-xs font-medium text-accent-ink">
            <CheckIcon className="h-3.5 w-3.5 shrink-0" />
            {saveNotice}
          </p>
        ) : null}
        {saveError ? (
          <p role="alert" className="mt-3 flex items-center gap-1.5 text-xs text-secondary-ink">
            <AlertIcon className="h-3.5 w-3.5 shrink-0" />
            {saveError}
          </p>
        ) : null}
      </div>

      <div className="border-t border-line pt-6 lg:border-l lg:border-t-0 lg:pl-6 lg:pt-0">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-ink">Purge stored images</h2>
          <span className="badge">
            {formatNumber(pendingFiles)} files · {formatBytes(pendingBytes)}
          </span>
        </div>
        <p className="mt-2 text-sm leading-relaxed text-muted">
          Immediately delete all stored batch uploads and converted results from disk and mark those
          batches expired. Analytics reports and settings are kept.
        </p>

        {confirmingPurge ? (
          <div className="mt-4 rounded-xl border border-secondary/40 bg-secondary/10 p-3.5">
            <p className="text-xs font-medium leading-relaxed text-ink">
              Delete all stored batch images now? Active download links will expire immediately.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void handlePurge()}
                disabled={purging}
                className="btn-primary"
              >
                {purging ? 'Purging…' : 'Confirm purge'}
              </button>
              <button
                type="button"
                onClick={() => setConfirmingPurge(false)}
                disabled={purging}
                className="btn-secondary"
              >
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <div className="mt-4">
            <button
              type="button"
              onClick={() => {
                setPurgeNotice(null);
                setPurgeError(null);
                setConfirmingPurge(true);
              }}
              disabled={purging}
              className="btn-secondary border-secondary/45 text-secondary-ink hover:border-secondary hover:bg-secondary/15"
            >
              Purge all stored images
            </button>
          </div>
        )}

        {purgeNotice ? (
          <p className="mt-3 flex items-center gap-1.5 text-xs font-medium text-accent-ink">
            <CheckIcon className="h-3.5 w-3.5 shrink-0" />
            {purgeNotice}
          </p>
        ) : null}
        {purgeError ? (
          <p role="alert" className="mt-3 flex items-center gap-1.5 text-xs text-secondary-ink">
            <AlertIcon className="h-3.5 w-3.5 shrink-0" />
            {purgeError}
          </p>
        ) : null}
      </div>
    </section>
  );
}

function AdminConsoleDashboard({
  report,
  settings,
  filters,
  onLogout,
  refreshing,
  onRefresh,
  onSettingsUpdated,
  onUnauthorized,
}: {
  report: ReportDashboard;
  settings: AdminSettings | null;
  filters: ReportFilters;
  onLogout: () => void;
  refreshing: boolean;
  onRefresh: () => void;
  onSettingsUpdated: (next: AdminSettings) => void;
  onUnauthorized: () => void;
}) {
  const topCountry = report.countries[0];
  const topDevice = report.devices[0];
  const maxCountryVisitors = Math.max(1, ...report.countries.map((country) => country.visitors));

  return (
    <main className="mx-auto max-w-6xl px-5 pb-16 sm:px-8 sm:pb-24">
      <section className="flex flex-col gap-5 pt-10 sm:flex-row sm:items-end sm:justify-between sm:pt-14">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-brand-ink">
            openpic
          </p>
          <h1 className="mt-2 text-[2.4rem] font-semibold leading-[1.05] tracking-[-0.04em] text-ink sm:text-5xl">
            Admin console
          </h1>
          <p className="mt-3 text-sm leading-relaxed text-muted">
            {report.range.label} · privacy-respecting analytics. No image contents or filenames are
            stored.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={onRefresh} className="btn-secondary" disabled={refreshing}>
            {refreshing ? 'Refreshing…' : 'Refresh'}
          </button>
          <a
            href={reportCsvUrl(filters)}
            className="btn-secondary"
            download
            aria-label="Download report as CSV"
          >
            <DownloadIcon className="h-4 w-4" />
            CSV
          </a>
          <button type="button" onClick={onLogout} className="btn-secondary">
            Log out
          </button>
        </div>
      </section>

      <section className="mt-8 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Conversions" value={formatNumber(report.totals.conversions)} />
        <StatCard label="Batches" value={formatNumber(report.totals.batches)} />
        <StatCard label="Unique visitors" value={formatNumber(report.totals.uniqueVisitors)} />
        <StatCard label="Page views" value={formatNumber(report.totals.pageViews)} />
        <StatCard
          label="Bytes in"
          value={formatBytes(report.totals.bytesIn)}
          hint={`${formatBytes(report.totals.bytesOut)} out`}
        />
        <StatCard
          label="Bytes saved"
          value={formatSavedBytes(report.totals.bytesSaved)}
          hint="Input minus output across conversions"
        />
        <StatCard
          label="Average processing"
          value={formatDuration(report.totals.avgDurationMs)}
          hint={`${formatNumber(report.totals.backgroundRemovals)} background removals`}
        />
        <StatCard
          label="Error rate"
          value={formatPercent(report.totals.errorRate)}
          hint={`${formatNumber(report.totals.errors)} errors`}
        />
      </section>

      <section className="mt-6 grid gap-6 lg:grid-cols-[1.5fr_1fr]">
        <div className="panel p-5 sm:p-6">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-base font-semibold text-ink">Traffic</h2>
            <span className="badge">Daily</span>
          </div>
          <div className="mt-4">
            <TrafficChart series={report.series} />
          </div>
        </div>

        <div className="panel p-5 sm:p-6">
          <h2 className="text-base font-semibold text-ink">Storage</h2>
          <div className="mt-4 space-y-3 text-sm">
            <div className="flex items-center justify-between gap-4">
              <span className="text-muted">Used on disk</span>
              <span className="font-semibold text-ink">
                {formatBytes(report.storage.usedBytes)}
              </span>
            </div>
            <div className="flex items-center justify-between gap-4">
              <span className="text-muted">Pending expiry</span>
              <span className="font-semibold text-ink">
                {formatNumber(report.storage.pendingExpiryFiles)} files
              </span>
            </div>
            <div className="flex items-center justify-between gap-4">
              <span className="text-muted">Pending bytes</span>
              <span className="font-semibold text-ink">
                {formatBytes(report.storage.pendingExpiryBytes)}
              </span>
            </div>
            <div className="flex items-center justify-between gap-4">
              <span className="text-muted">Auto-delete after</span>
              <span className="font-semibold text-ink">
                {settings ? formatRetentionLabel(settings.retentionHours) : '—'}
              </span>
            </div>
          </div>
          <div className="mt-5 border-t border-line pt-4 text-xs leading-relaxed text-muted">
            Top country: <span className="text-ink">{topCountry?.country ?? '—'}</span>
            <br />
            Top device: <span className="text-ink">{topDevice?.device ?? '—'}</span>
          </div>
        </div>
      </section>

      <StorageControls
        settings={settings}
        pendingFiles={report.storage.pendingExpiryFiles}
        pendingBytes={report.storage.pendingExpiryBytes}
        onSettingsUpdated={onSettingsUpdated}
        onPurged={onRefresh}
        onUnauthorized={onUnauthorized}
      />

      <section className="mt-6 grid gap-6 lg:grid-cols-2">
        <div className="panel p-5 sm:p-6">
          <h2 className="text-base font-semibold text-ink">Top format pairs</h2>
          <div className="mt-3 divide-y divide-line">
            {report.topFormatPairs.length === 0 ? (
              <EmptyRow label="No conversions in this range." />
            ) : (
              report.topFormatPairs.map((pair) => (
                <div
                  key={`${pair.inputFormat}-${pair.outputFormat}`}
                  className="flex items-center justify-between gap-4 py-2.5 text-sm"
                >
                  <span className="text-muted">
                    {pair.inputFormat.toUpperCase()} → {pair.outputFormat.toUpperCase()}
                  </span>
                  <span className="font-semibold text-ink">{formatNumber(pair.count)}</span>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="panel p-5 sm:p-6">
          <h2 className="text-base font-semibold text-ink">Output formats</h2>
          <div className="mt-3 divide-y divide-line">
            {report.topOutputFormats.length === 0 ? (
              <EmptyRow label="No output formats yet." />
            ) : (
              report.topOutputFormats.map((format) => (
                <div
                  key={format.format}
                  className="flex items-center justify-between gap-4 py-2.5 text-sm"
                >
                  <span className="text-muted">{format.format.toUpperCase()}</span>
                  <span className="font-semibold text-ink">{formatNumber(format.count)}</span>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="panel p-5 sm:p-6">
          <h2 className="text-base font-semibold text-ink">Visitors by country</h2>
          <div className="mt-3 divide-y divide-line">
            {report.countries.length === 0 ? (
              <EmptyRow label="No visitor geography yet." />
            ) : (
              report.countries.map((country) => (
                <div key={country.country} className="py-2.5 text-sm">
                  <div className="flex items-center justify-between gap-4">
                    <span className="text-muted">{country.country}</span>
                    <span className="font-semibold text-ink">{formatNumber(country.visitors)}</span>
                  </div>
                  <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-surface-2">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-secondary via-primary to-accent"
                      style={{ width: `${(country.visitors / maxCountryVisitors) * 100}%` }}
                    />
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="panel p-5 sm:p-6">
          <h2 className="text-base font-semibold text-ink">Top referrers</h2>
          <div className="mt-3 divide-y divide-line">
            {report.referrers.length === 0 ? (
              <EmptyRow label="No referrer data yet." />
            ) : (
              report.referrers.map((referrer) => (
                <div
                  key={referrer.referrer}
                  className="flex items-center justify-between gap-4 py-2.5 text-sm"
                >
                  <span className="truncate text-muted">{referrer.referrer}</span>
                  <span className="font-semibold text-ink">{formatNumber(referrer.views)}</span>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="panel p-5 sm:p-6">
          <h2 className="text-base font-semibold text-ink">Devices & browsers</h2>
          <div className="mt-3 divide-y divide-line">
            {report.devices.length === 0 ? (
              <EmptyRow label="No device data yet." />
            ) : (
              report.devices.map((device) => (
                <div
                  key={`${device.device}-${device.browser}`}
                  className="flex items-center justify-between gap-4 py-2.5 text-sm"
                >
                  <span className="text-muted">
                    {device.device} · {device.browser}
                  </span>
                  <span className="font-semibold text-ink">{formatNumber(device.visitors)}</span>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="panel p-5 sm:p-6">
          <h2 className="text-base font-semibold text-ink">Background removal</h2>
          <div className="mt-3 divide-y divide-line">
            {report.backgroundModels.length === 0 ? (
              <EmptyRow label="No background removals in this range." />
            ) : (
              report.backgroundModels.map((model) => (
                <div
                  key={model.model}
                  className="flex items-center justify-between gap-4 py-2.5 text-sm"
                >
                  <span className="text-muted">{model.model}</span>
                  <span className="font-semibold text-ink">{formatNumber(model.count)}</span>
                </div>
              ))
            )}
          </div>

          <h3 className="mt-5 text-sm font-semibold text-ink">Top errors</h3>
          <div className="mt-2 divide-y divide-line">
            {report.errorTypes.length === 0 ? (
              <EmptyRow label="No errors in this range." />
            ) : (
              report.errorTypes.map((error) => (
                <div
                  key={error.code}
                  className="flex items-center justify-between gap-4 py-2.5 text-sm"
                >
                  <span className="text-muted">{error.code}</span>
                  <span className="font-semibold text-ink">{formatNumber(error.count)}</span>
                </div>
              ))
            )}
          </div>
        </div>
      </section>

      <section className="panel mt-6 p-5 sm:p-6">
        <h2 className="text-base font-semibold text-ink">API usage per key</h2>
        <div className="mt-3 divide-y divide-line">
          {report.apiKeys.length === 0 ? (
            <EmptyRow label="No API-keyed requests in this range. Create a key in the API & Integration tab to track per-app usage." />
          ) : (
            report.apiKeys.map((entry) => (
              <div
                key={entry.id}
                className="flex items-center justify-between gap-4 py-2.5 text-sm"
              >
                <span className="text-muted">{entry.label}</span>
                <span className="font-semibold text-ink">
                  {formatNumber(entry.requests)} request{entry.requests === 1 ? '' : 's'}
                </span>
              </div>
            ))
          )}
        </div>
      </section>
    </main>
  );
}

type AdminTab = 'overview' | 'api';

export function AdminConsolePage() {
  const [authenticated, setAuthenticated] = useState<boolean | null>(null);
  const [activeTab, setActiveTab] = useState<AdminTab>('overview');
  const [report, setReport] = useState<ReportDashboard | null>(null);
  const [settings, setSettings] = useState<AdminSettings | null>(null);
  const [apiKeys, setApiKeys] = useState<AdminApiKey[]>([]);
  const [filters, setFilters] = useState<ReportFilters>({ range: '7d' });
  const [pendingRange, setPendingRange] = useState<ReportRange>('7d');
  const [from, setFrom] = useState(daysAgo(6));
  const [to, setTo] = useState(today());
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    const previousTitle = document.title;
    document.title = 'openpic · admin console';
    return () => {
      document.title = previousTitle;
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    fetchAdminSession(controller.signal)
      .then(setAuthenticated)
      .catch(() => setAuthenticated(false));
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!authenticated) return;
    const controller = new AbortController();
    setLoading(true);
    setError(null);

    Promise.all([
      fetchReport(filters, controller.signal),
      fetchAdminSettings(controller.signal),
      fetchAdminApiKeys(controller.signal),
    ])
      .then(([nextReport, nextSettings, nextKeys]) => {
        setReport(nextReport);
        setSettings(nextSettings);
        setApiKeys(nextKeys);
      })
      .catch((reason: unknown) => {
        if (reason instanceof DOMException && reason.name === 'AbortError') return;
        if (reason instanceof ApiError && reason.status === 401) {
          setAuthenticated(false);
          return;
        }
        setError(reason instanceof Error ? reason.message : 'Could not load admin console data.');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [authenticated, filters, refreshKey]);

  const rangeLabel = useMemo(
    () => RANGE_OPTIONS.find((option) => option.id === pendingRange)?.label ?? 'Last 7 days',
    [pendingRange],
  );

  function applyRange() {
    if (pendingRange === 'custom') {
      setFilters({ range: 'custom', from, to });
    } else {
      setFilters({ range: pendingRange });
    }
  }

  async function handleLogout() {
    try {
      await logoutAdmin();
    } catch {
      // Clearing the local state is enough if the session already expired.
    }
    setAuthenticated(false);
    setReport(null);
    setSettings(null);
    setApiKeys([]);
  }

  if (authenticated === null) {
    return (
      <main className="mx-auto max-w-6xl px-5 py-16 sm:px-8">
        <p className="text-sm text-muted">Checking session…</p>
      </main>
    );
  }

  if (!authenticated) {
    return <LoginPanel onAuthenticated={() => setAuthenticated(true)} />;
  }

  return (
    <>
      <section className="mx-auto max-w-6xl px-5 pt-8 sm:px-8">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div
            role="tablist"
            aria-label="Admin console sections"
            className="inline-flex rounded-xl border border-line bg-surface p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'overview'}
              onClick={() => setActiveTab('overview')}
              className={`rounded-lg px-4 py-2 text-sm font-semibold transition ${
                activeTab === 'overview'
                  ? 'bg-surface-2 text-ink shadow-sm'
                  : 'text-muted hover:text-ink'
              }`}
            >
              Overview & Storage
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'api'}
              onClick={() => setActiveTab('api')}
              className={`rounded-lg px-4 py-2 text-sm font-semibold transition ${
                activeTab === 'api'
                  ? 'bg-surface-2 text-ink shadow-sm'
                  : 'text-muted hover:text-ink'
              }`}
            >
              API & Integration
            </button>
          </div>
          {activeTab === 'api' ? (
            <button type="button" onClick={() => void handleLogout()} className="btn-secondary">
              Log out
            </button>
          ) : null}
        </div>

        {activeTab === 'overview' ? (
          <div className="panel flex flex-col gap-3 p-4 sm:flex-row sm:items-end sm:justify-between">
            <label className="block w-full sm:max-w-xs" htmlFor="report-range">
              <span className="mb-1.5 block text-xs font-semibold uppercase tracking-[0.14em] text-muted">
                Date range
              </span>
              <select
                id="report-range"
                className="field"
                value={pendingRange}
                onChange={(event) => setPendingRange(event.target.value as ReportRange)}
              >
                {RANGE_OPTIONS.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>

            {pendingRange === 'custom' ? (
              <div className="flex flex-wrap items-end gap-2">
                <label className="block" htmlFor="report-from">
                  <span className="mb-1.5 block text-xs font-semibold uppercase tracking-[0.14em] text-muted">
                    From
                  </span>
                  <input
                    id="report-from"
                    className="field"
                    type="date"
                    value={from}
                    onChange={(event) => setFrom(event.target.value)}
                  />
                </label>
                <label className="block" htmlFor="report-to">
                  <span className="mb-1.5 block text-xs font-semibold uppercase tracking-[0.14em] text-muted">
                    To
                  </span>
                  <input
                    id="report-to"
                    className="field"
                    type="date"
                    value={to}
                    onChange={(event) => setTo(event.target.value)}
                  />
                </label>
              </div>
            ) : null}

            <button
              type="button"
              className="btn-primary"
              onClick={applyRange}
              disabled={loading || (pendingRange === 'custom' && (!from || !to))}
            >
              Apply {rangeLabel}
            </button>
          </div>
        ) : null}
      </section>

      {error ? (
        <div
          role="alert"
          className="mx-auto mt-5 flex max-w-6xl items-start gap-2 rounded-xl border border-secondary/35 bg-secondary/10 px-4 py-3 text-sm text-ink"
        >
          <AlertIcon className="mt-0.5 h-4 w-4 shrink-0 text-secondary-ink" />
          {error}
        </div>
      ) : null}

      {activeTab === 'api' ? (
        <main className="mx-auto max-w-6xl px-5 pb-16 sm:px-8 sm:pb-24">
          <AdminApiPanel
            settings={settings}
            apiKeys={apiKeys}
            onSettingsUpdated={setSettings}
            onKeysChanged={() => setRefreshKey((value) => value + 1)}
            onUnauthorized={() => setAuthenticated(false)}
          />
        </main>
      ) : loading && !report ? (
        <main className="mx-auto max-w-6xl px-5 py-16 sm:px-8">
          <p className="text-sm text-muted">Loading admin console…</p>
        </main>
      ) : report ? (
        <AdminConsoleDashboard
          report={report}
          settings={settings}
          filters={filters}
          onLogout={() => void handleLogout()}
          refreshing={loading}
          onRefresh={() => setRefreshKey((value) => value + 1)}
          onSettingsUpdated={setSettings}
          onUnauthorized={() => setAuthenticated(false)}
        />
      ) : (
        <main className="mx-auto max-w-6xl px-5 py-16 sm:px-8">
          <p className="text-sm text-muted">No analytics data yet.</p>
        </main>
      )}
    </>
  );
}
