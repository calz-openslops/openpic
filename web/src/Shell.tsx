import { type ReactNode, useEffect, useState } from 'react';
import { MoonIcon, SunIcon } from './components/Icons';
import openpicLogo from './components/icons/openpic-logo.png';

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
    const themeMeta = document.querySelector('meta[name="theme-color"]');
    if (themeMeta) {
      themeMeta.setAttribute('content', theme === 'dark' ? '#0B132B' : '#ededed');
    }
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
          <span className="inline-flex h-10 items-center justify-center rounded-xl bg-surface px-2.5 ring-1 ring-line transition group-hover:ring-primary/60">
            <img
              src={openpicLogo}
              alt=""
              width={48}
              height={28}
              className="h-7 w-auto object-contain"
            />
          </span>
          <span className="text-lg font-semibold tracking-tight text-ink">
            openpic<span className="text-accent-ink">.</span>
          </span>
        </a>

        <nav className="flex items-center gap-1">
          <a
            href="/batch"
            className="rounded-lg px-3 py-2 text-sm font-medium text-muted transition hover:bg-surface-2 hover:text-ink"
          >
            Batch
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
          <p className="text-muted">openpic</p>
        </div>
      </footer>
    </div>
  );
}
