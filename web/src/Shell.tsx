import { type ReactNode, useEffect, useState } from 'react';
import { ApertureIcon, MoonIcon, SunIcon } from './components/Icons';

type Theme = 'dark' | 'light';

function initialTheme(): Theme {
  try {
    return localStorage.getItem('openpic-theme') === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

export function Shell({ children }: { readonly children: ReactNode }) {
  const [theme, setTheme] = useState<Theme>(initialTheme);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem('openpic-theme', theme);
    } catch {
      // Local storage can be disabled; the theme still applies for this session.
    }
  }, [theme]);

  return (
    <div className="min-h-screen">
      <header className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-5 py-5 sm:px-8">
        <a href="/" className="group inline-flex items-center gap-3" aria-label="openpic home">
          <span className="grid h-9 w-9 place-items-center rounded-xl bg-navy text-cream ring-1 ring-white/10 transition group-hover:ring-orange/50">
            <ApertureIcon className="h-6 w-6" />
          </span>
          <span className="text-lg font-semibold tracking-tight text-ink">
            openpic<span className="text-orange-ink">.</span>
          </span>
        </a>

        <nav className="flex items-center gap-1">
          <a
            href="/batch"
            className="rounded-lg px-3 py-2 text-sm font-medium text-muted transition hover:bg-surface-2 hover:text-ink"
          >
            Batch
          </a>
          <a
            href="/api/docs"
            className="rounded-lg px-3 py-2 text-sm font-medium text-muted transition hover:bg-surface-2 hover:text-ink"
          >
            API docs
          </a>
          <a
            href="/reports"
            className="rounded-lg px-3 py-2 text-sm font-medium text-muted transition hover:bg-surface-2 hover:text-ink"
          >
            Reports
          </a>
          <button
            type="button"
            onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
            className="btn-icon"
            aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
            title={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
          >
            {theme === 'dark' ? <SunIcon className="h-4 w-4" /> : <MoonIcon className="h-4 w-4" />}
          </button>
        </nav>
      </header>

      {children}

      <footer className="border-t border-line">
        <div className="mx-auto flex max-w-6xl flex-col gap-3 px-5 py-6 text-xs leading-relaxed text-muted sm:flex-row sm:items-center sm:justify-between sm:px-8">
          <p>
            Built for self-hosting. Batch results expire automatically; image contents and filenames
            are never logged.
          </p>
          <p className="flex items-center gap-4">
            <a href="/api/docs" className="transition hover:text-ink">
              OpenAPI 3.1
            </a>
            <span className="text-line">/</span>
            <span>Phase 5</span>
          </p>
        </div>
      </footer>
    </div>
  );
}
