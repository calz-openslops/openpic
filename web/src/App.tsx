export function App() {
  return (
    <main className="mx-auto flex min-h-screen max-w-3xl flex-col justify-center gap-6 px-6 py-16">
      <p className="text-xs font-medium uppercase tracking-[0.35em] text-[#FF5722]">
        Phase 0 scaffold
      </p>
      <h1 className="text-5xl font-semibold tracking-tight sm:text-6xl">
        openpic<span className="text-[#FF5722]">.</span>
      </h1>
      <p className="max-w-xl text-lg leading-relaxed text-[#F5F5F0]/70">
        The conversion engine is being built. This shell proves the Vite build, static serving, and
        the Fastify health and OpenAPI wiring.
      </p>
      <nav className="flex gap-5 text-sm">
        <a className="text-[#FF5722] underline-offset-4 hover:underline" href="/health">
          Health
        </a>
        <a className="text-[#FF5722] underline-offset-4 hover:underline" href="/api/docs">
          API docs
        </a>
      </nav>
    </main>
  );
}
