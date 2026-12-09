import { listSupportedFormats } from '@schemahub/schema-engine';

export default function HomePage() {
  const formats = listSupportedFormats();

  return (
    <main className="min-h-screen flex items-center justify-center p-8">
      <div className="max-w-lg w-full rounded-xl bg-card border border-border p-8 space-y-5">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-lg bg-brand flex items-center justify-center text-white font-bold text-sm">
            SH
          </div>
          <h1 className="text-xl font-bold tracking-tight">SchemaHub</h1>
          <span className="ml-auto px-2.5 py-0.5 rounded-full text-xs font-mono bg-safe-bg text-safe border border-safe/40">
            scaffold ready
          </span>
        </div>

        <p className="text-sm text-secondary leading-relaxed">
          GraphQL Schema Registry, AST Breaking-Change Gate &amp; Auto-Generated
          API Documentation workspace.
        </p>

        <div className="rounded-lg bg-subtle border border-border p-4 text-xs font-mono space-y-1.5">
          <div className="text-muted uppercase tracking-wider">
            Registered Schema Adapters
          </div>
          <div className="text-foreground">{formats.join(', ')}</div>
        </div>
      </div>
    </main>
  );
}
