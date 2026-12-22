import { useMemo, useState, type FormEvent } from 'react';
import {
  ApiError,
  createAdminApiKey,
  revokeAdminApiKey,
  updateAdminSettings,
  type AdminApiKey,
  type AdminSettings,
} from './api';
import { AlertIcon, ArrowRightIcon, CheckIcon } from './components/Icons';
import { formatBytes } from './format';

type RecipeId = 'web-optimize' | 'store-product' | 'thumbnail' | 'custom';
type SnippetLang = 'docker' | 'curl' | 'node' | 'php' | 'python';
type EndpointTarget = 'docker' | 'host';

interface TestOutcome {
  readonly status: number;
  readonly outputFormat: string;
  readonly inputBytes: number;
  readonly outputBytes: number;
  readonly width: number;
  readonly height: number;
  readonly durationMs: number;
}

const RECIPES: ReadonlyArray<{ id: RecipeId; label: string; summary: string }> = [
  {
    id: 'web-optimize',
    label: 'Auto-compress to WebP',
    summary: 'Auto-orient, strip GPS/EXIF, max 2000px, WebP q80. Best default for app uploads.',
  },
  {
    id: 'store-product',
    label: 'Store product (remove BG + white)',
    summary: 'Remove background, place on #ffffff, fit 1200×1200, WebP q88.',
  },
  {
    id: 'thumbnail',
    label: 'Thumbnail (400px WebP)',
    summary: 'Resize longest edge to 400px, compact WebP q75.',
  },
  {
    id: 'custom',
    label: 'Custom options',
    summary: 'Pick your own output format, quality, max edge and background removal.',
  },
];

const SNIPPET_TABS: ReadonlyArray<{ id: SnippetLang; label: string }> = [
  { id: 'docker', label: 'Docker Compose' },
  { id: 'node', label: 'Node / TS' },
  { id: 'php', label: 'PHP / Laravel' },
  { id: 'python', label: 'Python' },
  { id: 'curl', label: 'cURL' },
];

function formatDate(iso: string | null): string {
  if (!iso) return 'Never';
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString();
}

function buildSnippet(
  lang: SnippetLang,
  baseUrl: string,
  fields: ReadonlyArray<readonly [string, string]>,
  apiKey: string,
  includeKeyHeader: boolean,
): string {
  const endpoint = `${baseUrl}/api/v1/convert`;
  const keyValue = apiKey || 'YOUR_OPENPIC_API_KEY';

  switch (lang) {
    case 'docker':
      return `# Put openpic and your app on the same Docker network so your app
# can call http://openpic:3000/api/v1/convert internally (no public port needed).
services:
  your-store-app:
    image: your-store-app:latest
    environment:
      OPENPIC_URL: http://openpic:3000${includeKeyHeader ? `\n      OPENPIC_API_KEY: ${keyValue}` : ''}
    networks:
      - app-net

  openpic:
    image: openpic:local
    networks:
      - app-net

networks:
  app-net:
    driver: bridge`;

    case 'curl': {
      const header = includeKeyHeader ? `  -H 'X-API-Key: ${keyValue}' \\\n` : '';
      const fieldFlags = fields.map(([k, v]) => `  -F '${k}=${v}' \\`).join('\n');
      const ext = fields.find(([k]) => k === 'format')?.[1] ?? 'webp';
      return `curl -f -o converted.${ext} \\\n${header}  -F 'file=@photo.jpg' \\\n${fieldFlags}\n  ${endpoint}`;
    }

    case 'node': {
      const appendLines = fields.map(([k, v]) => `form.append('${k}', '${v}');`).join('\n');
      const headersBlock = includeKeyHeader
        ? `\n  headers: { 'X-API-Key': process.env.OPENPIC_API_KEY ?? '${keyValue}' },`
        : '';
      return `// Works in Node.js 20+ with built-in fetch & FormData (no extra packages)
export async function compressImage(fileBuffer: Buffer, filename = 'upload.jpg') {
  const form = new FormData();
  form.append('file', new Blob([fileBuffer]), filename);
${appendLines
  .split('\n')
  .map((line) => `  ${line}`)
  .join('\n')}

  const res = await fetch('${endpoint}', {
    method: 'POST',${headersBlock}
    body: form,
  });

  if (!res.ok) throw new Error(\`openpic failed (\${res.status}): \${await res.text()}\`);
  return Buffer.from(await res.arrayBuffer());
}`;
    }

    case 'php': {
      const attachFields = fields.map(([k, v]) => `    '${k}' => '${v}',`).join('\n');
      const headerLine = includeKeyHeader
        ? `    ->withHeader('X-API-Key', env('OPENPIC_API_KEY', '${keyValue}'))\n`
        : '';
      return `// Laravel HTTP client example (or use standard PHP cURL)
use Illuminate\\Support\\Facades\\Http;

$response = Http::timeout(60)
${headerLine}    ->attach('file', file_get_contents($uploadedFile->getRealPath()), $uploadedFile->getClientOriginalName())
    ->post('${endpoint}', [
${attachFields}
    ]);

$response->throw();
$convertedBytes = $response->body(); // Save directly to storage / S3`;
    }

    case 'python': {
      const dataPairs = fields.map(([k, v]) => `        "${k}": "${v}",`).join('\n');
      const headersArg = includeKeyHeader ? `    headers={"X-API-Key": "${keyValue}"},\n` : '';
      const ext = fields.find(([k]) => k === 'format')?.[1] ?? 'webp';
      return `import requests

with open("photo.jpg", "rb") as f:
    res = requests.post(
        "${endpoint}",
${headersArg}        files={"file": ("photo.jpg", f)},
        data={
${dataPairs}
        },
        timeout=60,
    )

res.raise_for_status()
with open("converted.${ext}", "wb") as out:
    out.write(res.content)`;
    }
  }
}

async function createTestPngBlob(): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = 160;
  canvas.height = 120;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const gradient = ctx.createLinearGradient(0, 0, 160, 120);
    gradient.addColorStop(0, '#0B132B');
    gradient.addColorStop(0.5, '#9a2aea');
    gradient.addColorStop(1, '#00e0bb');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 160, 120);
    ctx.fillStyle = '#8ae4ff';
    ctx.beginPath();
    ctx.arc(80, 60, 32, 0, Math.PI * 2);
    ctx.fill();
  }
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Could not generate test PNG'));
    }, 'image/png');
  });
}

export function AdminApiPanel({
  settings,
  apiKeys,
  onSettingsUpdated,
  onKeysChanged,
  onUnauthorized,
}: {
  settings: AdminSettings | null;
  apiKeys: readonly AdminApiKey[];
  onSettingsUpdated: (next: AdminSettings) => void;
  onKeysChanged: () => void;
  onUnauthorized: () => void;
}) {
  const [newLabel, setNewLabel] = useState('');
  const [creatingKey, setCreatingKey] = useState(false);
  const [freshSecret, setFreshSecret] = useState<{ label: string; secret: string } | null>(null);
  const [copiedSecret, setCopiedSecret] = useState(false);
  const [keyError, setKeyError] = useState<string | null>(null);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [togglingRequire, setTogglingRequire] = useState(false);

  const [recipe, setRecipe] = useState<RecipeId>('web-optimize');
  const [customFormat, setCustomFormat] = useState('webp');
  const [customQuality, setCustomQuality] = useState(82);
  const [customLongestEdge, setCustomLongestEdge] = useState('1600');
  const [customRemoveBg, setCustomRemoveBg] = useState(false);
  const [target, setTarget] = useState<EndpointTarget>('docker');
  const [lang, setLang] = useState<SnippetLang>('docker');
  const [copiedSnippet, setCopiedSnippet] = useState(false);

  const [testing, setTesting] = useState(false);
  const [testOutcome, setTestOutcome] = useState<TestOutcome | null>(null);
  const [testError, setTestError] = useState<string | null>(null);

  const hostOrigin =
    typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000';
  const baseUrl = target === 'docker' ? 'http://openpic:3000' : hostOrigin;

  const activeFields = useMemo<Array<readonly [string, string]>>(() => {
    if (recipe !== 'custom') {
      return [['preset', recipe]];
    }
    const list: Array<readonly [string, string]> = [
      ['format', customFormat],
      ['quality', String(customQuality)],
    ];
    if (customLongestEdge.trim()) {
      list.push(['longestEdge', customLongestEdge.trim()]);
    }
    if (customRemoveBg) {
      list.push(['removeBackground', 'true']);
      list.push(['backgroundMode', 'transparent']);
    }
    return list;
  }, [recipe, customFormat, customQuality, customLongestEdge, customRemoveBg]);

  const includeKeyHeader = Boolean(
    settings?.requireApiKey || freshSecret || apiKeys.some((k) => !k.revokedAt),
  );

  const snippet = useMemo(
    () => buildSnippet(lang, baseUrl, activeFields, freshSecret?.secret ?? '', includeKeyHeader),
    [lang, baseUrl, activeFields, freshSecret, includeKeyHeader],
  );

  async function handleToggleRequireApiKey(nextValue: boolean) {
    setTogglingRequire(true);
    setKeyError(null);
    try {
      const updated = await updateAdminSettings({ requireApiKey: nextValue });
      onSettingsUpdated({
        retentionHours: updated.retentionHours,
        defaultRetentionHours: updated.defaultRetentionHours,
        minRetentionHours: updated.minRetentionHours,
        maxRetentionHours: updated.maxRetentionHours,
        requireApiKey: updated.requireApiKey,
      });
    } catch (reason) {
      if (reason instanceof ApiError && reason.status === 401) {
        onUnauthorized();
        return;
      }
      setKeyError(reason instanceof Error ? reason.message : 'Could not update API access mode.');
    } finally {
      setTogglingRequire(false);
    }
  }

  async function handleCreateKey(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const label = newLabel.trim();
    if (!label) return;

    setCreatingKey(true);
    setKeyError(null);
    try {
      const created = await createAdminApiKey(label);
      setFreshSecret({ label: created.key.label, secret: created.secret });
      setCopiedSecret(false);
      setNewLabel('');
      onKeysChanged();
    } catch (reason) {
      if (reason instanceof ApiError && reason.status === 401) {
        onUnauthorized();
        return;
      }
      setKeyError(reason instanceof Error ? reason.message : 'Could not create API key.');
    } finally {
      setCreatingKey(false);
    }
  }

  async function handleRevoke(id: string) {
    setRevokingId(id);
    setKeyError(null);
    try {
      await revokeAdminApiKey(id);
      onKeysChanged();
    } catch (reason) {
      if (reason instanceof ApiError && reason.status === 401) {
        onUnauthorized();
        return;
      }
      setKeyError(reason instanceof Error ? reason.message : 'Could not revoke API key.');
    } finally {
      setRevokingId(null);
    }
  }

  async function copyText(text: string, onDone: (v: boolean) => void) {
    try {
      await navigator.clipboard.writeText(text);
      onDone(true);
      window.setTimeout(() => onDone(false), 1800);
    } catch {
      onDone(false);
    }
  }

  async function handleLiveTest() {
    setTesting(true);
    setTestError(null);
    setTestOutcome(null);
    try {
      const pngBlob = await createTestPngBlob();
      const form = new FormData();
      form.append('file', pngBlob, 'api-test.png');
      for (const [k, v] of activeFields) {
        // Skip heavy background removal during instant test unless explicitly chosen
        form.append(k, v);
      }

      const headers: Record<string, string> = {};
      if (freshSecret?.secret) {
        headers['X-API-Key'] = freshSecret.secret;
      }

      const response = await fetch('/api/v1/convert', {
        method: 'POST',
        headers,
        body: form,
      });

      if (!response.ok) {
        let message = `Request failed (${response.status})`;
        try {
          const body = (await response.json()) as { error?: { message?: string } };
          if (body.error?.message) message = body.error.message;
        } catch {
          // Ignore non-JSON body.
        }
        throw new Error(message);
      }

      const blob = await response.blob();
      setTestOutcome({
        status: response.status,
        outputFormat: response.headers.get('x-openpic-output-format') ?? 'webp',
        inputBytes: Number(response.headers.get('x-openpic-input-bytes') ?? pngBlob.size),
        outputBytes: Number(response.headers.get('x-openpic-output-bytes') ?? blob.size),
        width: Number(response.headers.get('x-openpic-output-width') ?? 0),
        height: Number(response.headers.get('x-openpic-output-height') ?? 0),
        durationMs: Number(response.headers.get('x-openpic-duration-ms') ?? 0),
      });
      onKeysChanged();
    } catch (reason) {
      setTestError(reason instanceof Error ? reason.message : 'API test failed.');
    } finally {
      setTesting(false);
    }
  }

  const activeRecipe = RECIPES.find((entry) => entry.id === recipe) ?? RECIPES[0]!;

  return (
    <div className="mt-8 space-y-6">
      <section className="panel p-5 sm:p-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-brand-ink">
              How it works
            </p>
            <h2 className="mt-1 text-xl font-semibold tracking-tight text-ink">
              Link openpic to another app in 3 steps
            </h2>
            <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted">
              Run openpic alongside your store or backend in Docker. Whenever a user uploads an
              image to your app, send it to <code className="text-ink">POST /api/v1/convert</code>{' '}
              and save the compressed image that comes back—nothing is stored on openpic.
            </p>
          </div>
          <a href="/api/docs" target="_blank" rel="noreferrer" className="btn-secondary shrink-0">
            Full OpenAPI docs
            <ArrowRightIcon className="h-3.5 w-3.5" />
          </a>
        </div>

        <div className="mt-5 grid gap-3 sm:grid-cols-3">
          <div className="rounded-xl border border-line bg-surface-2 p-4">
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-brand-ink">
              1. Create a key
            </p>
            <p className="mt-1.5 text-xs leading-relaxed text-muted">
              Generate an API key below for each app (e.g. &ldquo;Store Backend&rdquo;) to track
              usage and optionally lock down API access.
            </p>
          </div>
          <div className="rounded-xl border border-line bg-surface-2 p-4">
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-brand-ink">
              2. Pick a recipe
            </p>
            <p className="mt-1.5 text-xs leading-relaxed text-muted">
              Choose auto-WebP compression, product background removal, thumbnails, or custom
              settings and copy the ready-made snippet.
            </p>
          </div>
          <div className="rounded-xl border border-line bg-surface-2 p-4">
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-brand-ink">
              3. Receive binary image
            </p>
            <p className="mt-1.5 text-xs leading-relaxed text-muted">
              The HTTP response body is the converted image file itself, with output format, width,
              height and byte size in <code className="text-ink">X-Openpic-*</code> headers.
            </p>
          </div>
        </div>
      </section>

      <section className="panel p-5 sm:p-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-base font-semibold text-ink">API keys & access control</h2>
            <p className="mt-1 text-sm text-muted">
              Keys are stored SHA-256 hashed. Send them in{' '}
              <code className="text-ink">X-API-Key</code> or{' '}
              <code className="text-ink">Authorization: Bearer</code>.
            </p>
          </div>
          <label className="flex cursor-pointer items-center gap-3 rounded-xl border border-line bg-surface-2 px-3.5 py-2.5 text-sm">
            <input
              type="checkbox"
              checked={settings?.requireApiKey ?? false}
              disabled={togglingRequire || !settings}
              onChange={(event) => void handleToggleRequireApiKey(event.target.checked)}
              className="h-4 w-4 shrink-0 accent-[var(--brand-ink)]"
            />
            <span>
              <span className="block font-medium text-ink">Require API key</span>
              <span className="block text-xs text-muted">
                Block unauthenticated API calls (admin session still allowed)
              </span>
            </span>
          </label>
        </div>

        <form
          onSubmit={(event) => void handleCreateKey(event)}
          className="mt-5 flex flex-wrap gap-2"
        >
          <label className="sr-only" htmlFor="new-api-key-label">
            API key label
          </label>
          <input
            id="new-api-key-label"
            className="field max-w-sm"
            placeholder="App name (e.g. Store Backend)"
            maxLength={80}
            value={newLabel}
            onChange={(event) => setNewLabel(event.target.value)}
            disabled={creatingKey}
            required
          />
          <button type="submit" className="btn-primary" disabled={creatingKey || !newLabel.trim()}>
            {creatingKey ? 'Creating…' : 'Create API key'}
          </button>
        </form>

        {keyError ? (
          <p role="alert" className="mt-3 flex items-center gap-1.5 text-xs text-secondary-ink">
            <AlertIcon className="h-3.5 w-3.5 shrink-0" />
            {keyError}
          </p>
        ) : null}

        {freshSecret ? (
          <div className="mt-4 rounded-xl border border-accent/45 bg-accent/10 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-semibold uppercase tracking-[0.14em] text-accent-ink">
                New key created for {freshSecret.label} — copy now (shown once)
              </p>
              <button
                type="button"
                onClick={() => void copyText(freshSecret.secret, setCopiedSecret)}
                className="btn-secondary"
              >
                {copiedSecret ? <CheckIcon className="h-3.5 w-3.5 text-accent-ink" /> : null}
                {copiedSecret ? 'Copied' : 'Copy key'}
              </button>
            </div>
            <pre className="mt-2 overflow-x-auto rounded-lg bg-surface p-2.5 font-mono text-xs text-ink">
              {freshSecret.secret}
            </pre>
            <p className="mt-2 text-xs text-muted">
              This key is already filled into the integration snippets below while this tab stays
              open.
            </p>
          </div>
        ) : null}

        <div className="mt-5 divide-y divide-line">
          {apiKeys.length === 0 ? (
            <p className="py-4 text-sm text-muted">
              No API keys yet. Create one above to track and authorize an external application.
            </p>
          ) : (
            apiKeys.map((key) => (
              <div
                key={key.id}
                className="flex flex-col gap-3 py-3 text-sm sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-ink">{key.label}</span>
                    <code className="rounded bg-surface-2 px-1.5 py-0.5 font-mono text-xs text-muted">
                      {key.keyPrefix}…
                    </code>
                    <span className={key.revokedAt ? 'badge-warning' : 'badge-success'}>
                      {key.revokedAt ? 'Revoked' : 'Active'}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-muted">
                    {key.requestCount} request{key.requestCount === 1 ? '' : 's'} · Last used:{' '}
                    {formatDate(key.lastUsedAt)} · Created: {formatDate(key.createdAt)}
                  </p>
                </div>
                {!key.revokedAt ? (
                  <button
                    type="button"
                    onClick={() => void handleRevoke(key.id)}
                    disabled={revokingId === key.id}
                    className="btn-secondary self-start border-secondary/40 text-secondary-ink hover:border-secondary hover:bg-secondary/15 sm:self-auto"
                  >
                    {revokingId === key.id ? 'Revoking…' : 'Revoke'}
                  </button>
                ) : null}
              </div>
            ))
          )}
        </div>
      </section>

      <section className="panel p-5 sm:p-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-brand-ink">
              Quick Connect
            </p>
            <h2 className="mt-1 text-xl font-semibold tracking-tight text-ink">
              Copy-paste integration builder
            </h2>
            <p className="mt-1 text-sm text-muted">{activeRecipe.summary}</p>
          </div>
          <div className="flex items-center gap-1 rounded-xl bg-surface-2 p-1">
            <button
              type="button"
              onClick={() => setTarget('docker')}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                target === 'docker' ? 'bg-surface text-ink shadow-sm' : 'text-muted hover:text-ink'
              }`}
            >
              Docker network
            </button>
            <button
              type="button"
              onClick={() => setTarget('host')}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                target === 'host' ? 'bg-surface text-ink shadow-sm' : 'text-muted hover:text-ink'
              }`}
            >
              This host URL
            </button>
          </div>
        </div>

        <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {RECIPES.map((entry) => (
            <button
              key={entry.id}
              type="button"
              onClick={() => setRecipe(entry.id)}
              className={`rounded-xl border p-3 text-left transition ${
                recipe === entry.id
                  ? 'border-accent/60 bg-accent/10 text-ink'
                  : 'border-line bg-surface-2 text-muted hover:border-primary/50 hover:text-ink'
              }`}
            >
              <span className="block text-sm font-semibold text-ink">{entry.label}</span>
              <span className="mt-1 block text-xs leading-relaxed text-muted">{entry.summary}</span>
            </button>
          ))}
        </div>

        {recipe === 'custom' ? (
          <div className="mt-4 grid gap-3 rounded-xl border border-line bg-surface-2 p-4 sm:grid-cols-4">
            <label className="block" htmlFor="api-custom-format">
              <span className="mb-1 block text-xs font-semibold uppercase tracking-[0.14em] text-muted">
                Format
              </span>
              <select
                id="api-custom-format"
                className="field"
                value={customFormat}
                onChange={(event) => setCustomFormat(event.target.value)}
              >
                <option value="webp">WebP</option>
                <option value="avif">AVIF</option>
                <option value="jpeg">JPEG</option>
                <option value="png">PNG</option>
              </select>
            </label>
            <label className="block" htmlFor="api-custom-quality">
              <span className="mb-1 block text-xs font-semibold uppercase tracking-[0.14em] text-muted">
                Quality ({customQuality})
              </span>
              <input
                id="api-custom-quality"
                type="range"
                min={1}
                max={100}
                value={customQuality}
                onChange={(event) => setCustomQuality(Number(event.target.value))}
                className="range mt-1.5"
              />
            </label>
            <label className="block" htmlFor="api-custom-edge">
              <span className="mb-1 block text-xs font-semibold uppercase tracking-[0.14em] text-muted">
                Max edge (px)
              </span>
              <input
                id="api-custom-edge"
                type="number"
                min={1}
                max={50000}
                placeholder="keep original"
                className="field"
                value={customLongestEdge}
                onChange={(event) => setCustomLongestEdge(event.target.value)}
              />
            </label>
            <label className="flex cursor-pointer items-center gap-2.5 self-end pb-2 text-sm text-ink">
              <input
                type="checkbox"
                checked={customRemoveBg}
                onChange={(event) => setCustomRemoveBg(event.target.checked)}
                className="h-4 w-4 accent-[var(--brand-ink)]"
              />
              Remove background
            </label>
          </div>
        ) : null}

        <div className="mt-5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-1 rounded-xl bg-surface-2 p-1">
            {SNIPPET_TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setLang(tab.id)}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                  lang === tab.id ? 'bg-surface text-ink shadow-sm' : 'text-muted hover:text-ink'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void copyText(snippet, setCopiedSnippet)}
              className="btn-secondary"
            >
              {copiedSnippet ? <CheckIcon className="h-3.5 w-3.5 text-accent-ink" /> : null}
              {copiedSnippet ? 'Copied snippet' : 'Copy snippet'}
            </button>
            <button
              type="button"
              onClick={() => void handleLiveTest()}
              disabled={testing}
              className="btn-primary"
            >
              {testing ? (
                <>
                  <span className="spinner" aria-hidden="true" />
                  Testing…
                </>
              ) : (
                'Run live API test'
              )}
            </button>
          </div>
        </div>

        <pre className="mt-3 overflow-x-auto rounded-2xl border border-line bg-[var(--preview-bg)] p-4 font-mono text-xs leading-relaxed text-ink">
          <code>{snippet}</code>
        </pre>

        {testError ? (
          <p role="alert" className="mt-3 flex items-center gap-1.5 text-xs text-secondary-ink">
            <AlertIcon className="h-3.5 w-3.5 shrink-0" />
            {testError}
          </p>
        ) : null}

        {testOutcome ? (
          <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-accent/40 bg-accent/10 px-4 py-3 text-xs text-ink">
            <span className="inline-flex items-center gap-1.5 font-semibold text-accent-ink">
              <CheckIcon className="h-4 w-4" />
              HTTP {testOutcome.status} OK
            </span>
            <span>
              Output: <strong>{testOutcome.outputFormat.toUpperCase()}</strong> ({testOutcome.width}
              ×{testOutcome.height})
            </span>
            <span>
              Size: {formatBytes(testOutcome.inputBytes)} →{' '}
              <strong>{formatBytes(testOutcome.outputBytes)}</strong>
            </span>
            <span>Time: {testOutcome.durationMs} ms</span>
          </div>
        ) : null}
      </section>
    </div>
  );
}
