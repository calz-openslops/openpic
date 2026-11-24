import { BatchCreatePage } from './BatchCreatePage';
import { BatchResultPage } from './BatchResultPage';
import { Converter } from './Converter';
import { Shell } from './Shell';

function batchIdFromPath(): string | null {
  const match = /^\/b\/([a-f0-9]{32})\/?$/.exec(window.location.pathname);
  return match?.[1] ?? null;
}

export function App() {
  const batchId = batchIdFromPath();
  const isBatchCreate = /^\/batch\/?$/.test(window.location.pathname);

  return (
    <Shell>
      {batchId ? (
        <BatchResultPage batchId={batchId} />
      ) : isBatchCreate ? (
        <BatchCreatePage />
      ) : (
        <Converter />
      )}
    </Shell>
  );
}
