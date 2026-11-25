import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import Chart from 'chart.js/auto';
import {
  ApiError,
  fetchAdminSession,
  fetchReport,
  loginAdmin,
  logoutAdmin,
  reportCsvUrl,
  type ReportDashboard,
  type ReportFilters,
  type ReportRange,
} from './api';
import { AlertIcon, DownloadIcon } from './components/Icons';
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
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-orange-ink">Admin</p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight text-ink">Reports</h1>
        <p className="mt-3 text-sm leading-relaxed text-muted">
          Sign in with the credentials from your environment file. Sessions are signed and expire
          after 12 hours.
        </p>

        {error ? (
          <div
            role="alert"
            className="mt-5 flex items-start gap-2 rounded-xl border border-orange/30 bg-orange/10 px-3 py-2.5 text-sm text-ink"
          >
            <AlertIcon className="mt-0.5 h-4 w-4 shrink-0 text-orange-ink" />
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
            borderColor: '#FF5722',
            backgroundColor: 'rgba(255, 87, 34, 0.12)',
            fill: true,
            tension: 0.35,
            pointRadius: 2,
            borderWidth: 2,
          },
          {
            label: 'Visitors',
            data: series.map((point) => point.visitors),
            borderColor: '#8FA3BF',
            backgroundColor: 'rgba(143, 163, 191, 0.08)',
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

function ReportsDashboard({
  report,
  filters,
  onLogout,
  refreshing,
  onRefresh,
}: {
  report: ReportDashboard;
  filters: ReportFilters;
  onLogout: () => void;
  refreshing: boolean;
  onRefresh: () => void;
}) {
  const topCountry = report.countries[0];
  const topDevice = report.devices[0];
  const maxCountryVisitors = Math.max(1, ...report.countries.map((country) => country.visitors));

  return (
    <main className="mx-auto max-w-6xl px-5 pb-16 sm:px-8 sm:pb-24">
      <section className="flex flex-col gap-5 pt-10 sm:flex-row sm:items-end sm:justify-between sm:pt-14">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-orange-ink">Admin</p>
          <h1 className="mt-2 text-[2.4rem] font-semibold leading-[1.05] tracking-[-0.04em] text-ink sm:text-5xl">
            Reports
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
          </div>
          <div className="mt-5 border-t border-line pt-4 text-xs leading-relaxed text-muted">
            Top country: <span className="text-ink">{topCountry?.country ?? '—'}</span>
            <br />
            Top device: <span className="text-ink">{topDevice?.device ?? '—'}</span>
          </div>
        </div>
      </section>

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
                      className="h-full rounded-full bg-orange"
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
        <p className="mt-2 text-sm leading-relaxed text-muted">
          API keys and per-key usage reporting arrive in Phase 6. Public API traffic is included in
          the totals above.
        </p>
      </section>
    </main>
  );
}

export function ReportsPage() {
  const [authenticated, setAuthenticated] = useState<boolean | null>(null);
  const [report, setReport] = useState<ReportDashboard | null>(null);
  const [filters, setFilters] = useState<ReportFilters>({ range: '7d' });
  const [pendingRange, setPendingRange] = useState<ReportRange>('7d');
  const [from, setFrom] = useState(daysAgo(6));
  const [to, setTo] = useState(today());
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);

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

    fetchReport(filters, controller.signal)
      .then(setReport)
      .catch((reason: unknown) => {
        if (reason instanceof DOMException && reason.name === 'AbortError') return;
        if (reason instanceof ApiError && reason.status === 401) {
          setAuthenticated(false);
          return;
        }
        setError(reason instanceof Error ? reason.message : 'Could not load reports.');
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
      </section>

      {error ? (
        <div
          role="alert"
          className="mx-auto mt-5 flex max-w-6xl items-start gap-2 rounded-xl border border-orange/30 bg-orange/10 px-4 py-3 text-sm text-ink"
        >
          <AlertIcon className="mt-0.5 h-4 w-4 shrink-0 text-orange-ink" />
          {error}
        </div>
      ) : null}

      {loading && !report ? (
        <main className="mx-auto max-w-6xl px-5 py-16 sm:px-8">
          <p className="text-sm text-muted">Loading reports…</p>
        </main>
      ) : report ? (
        <ReportsDashboard
          report={report}
          filters={filters}
          onLogout={() => void handleLogout()}
          refreshing={loading}
          onRefresh={() => setRefreshKey((value) => value + 1)}
        />
      ) : (
        <main className="mx-auto max-w-6xl px-5 py-16 sm:px-8">
          <p className="text-sm text-muted">No report data yet.</p>
        </main>
      )}
    </>
  );
}
