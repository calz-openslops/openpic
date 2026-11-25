import { lazy, Suspense } from 'react';
import { BatchCreatePage } from './BatchCreatePage';
import { BatchResultPage } from './BatchResultPage';
import { Converter } from './Converter';
import { Shell } from './Shell';

const ReportsPage = lazy(() =>
  import('./ReportsPage').then((module) => ({ default: module.ReportsPage })),
);

function batchIdFromPath(): string | null {
  const match = /^\/b\/([a-f0-9]{32})\/?$/.exec(window.location.pathname);
  return match?.[1] ?? null;
}

export function App() {
  const batchId = batchIdFromPath();
  const isBatchCreate = /^\/batch\/?$/.test(window.location.pathname);
  const isReports = /^\/reports\/?$/.test(window.location.pathname);

  return (
    <Shell>
      {batchId ? (
        <BatchResultPage batchId={batchId} />
      ) : isBatchCreate ? (
        <BatchCreatePage />
      ) : isReports ? (
        <Suspense
          fallback={
            <main className="mx-auto max-w-6xl px-5 py-16 sm:px-8">
              <p className="text-sm text-muted">Loading reports…</p>
            </main>
          }
        >
          <ReportsPage />
        </Suspense>
      ) : (
        <Converter />
      )}
    </Shell>
  );
}
