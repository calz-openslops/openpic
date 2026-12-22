import { lazy, Suspense } from 'react';
import { BatchCreatePage } from './BatchCreatePage';
import { BatchResultPage } from './BatchResultPage';
import { Converter } from './Converter';
import { Shell } from './Shell';

const AdminConsolePage = lazy(() =>
  import('./AdminConsolePage').then((module) => ({ default: module.AdminConsolePage })),
);

function batchIdFromPath(): string | null {
  const match = /^\/b\/([a-f0-9]{32})\/?$/.exec(window.location.pathname);
  return match?.[1] ?? null;
}

export function App() {
  const batchId = batchIdFromPath();
  const isBatchCreate = /^\/batch\/?$/.test(window.location.pathname);
  const isAdmin = /^\/admin\/?$/.test(window.location.pathname);

  return (
    <Shell>
      {batchId ? (
        <BatchResultPage batchId={batchId} />
      ) : isBatchCreate ? (
        <BatchCreatePage />
      ) : isAdmin ? (
        <Suspense
          fallback={
            <main className="mx-auto max-w-6xl px-5 py-16 sm:px-8">
              <p className="text-sm text-muted">Loading admin console…</p>
            </main>
          }
        >
          <AdminConsolePage />
        </Suspense>
      ) : (
        <Converter />
      )}
    </Shell>
  );
}
