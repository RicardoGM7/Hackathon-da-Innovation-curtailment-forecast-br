import { Zap } from 'lucide-react';
import { useHealth } from './api/hooks';
import { API_BASE_URL } from './api/client';

export function App() {
  const { data: health, isLoading, isError, error } = useHealth();

  return (
    <div className="min-h-dvh flex items-center justify-center p-6 text-slate-50">
      <main className="glass-card rounded-2xl p-6 max-w-md w-full space-y-4">
        <header className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-cyan-400/15 border border-cyan-400/30 text-cyan-400">
              <Zap className="h-5 w-5" aria-hidden="true" />
            </span>
            <div>
              <h1 className="text-lg font-semibold tracking-tight">Fullia</h1>
              <p className="text-xs text-slate-400">
                FullIA Energy · Previsão de Curtailment
              </p>
            </div>
          </div>

          {health?.fonte_dados === 'demo' && (
            <span className="rounded-full border border-amber-400/40 bg-amber-400/15 px-2.5 py-1 text-[11px] font-semibold tracking-wide text-amber-300">
              DADOS DEMO
            </span>
          )}
        </header>

        <section
          aria-live="polite"
          className="rounded-xl border border-slate-400/15 bg-slate-950/40 p-4 text-sm space-y-1.5"
        >
          <p className="text-xs uppercase tracking-wider text-slate-400">
            Status da API ({API_BASE_URL})
          </p>
          {isLoading && (
            <p className="text-slate-300">Conectando ao serviço de previsão...</p>
          )}
          {isError && (
            <p className="text-red-400">
              API indisponível no momento:{' '}
              {error instanceof Error ? error.message : 'erro desconhecido'}
            </p>
          )}
          {health && (
            <div className="space-y-1">
              <p className="text-cyan-300 font-medium">
                Conectado · {health.n_ativos} ativos ({health.fonte_dados})
              </p>
              {health.aviso && (
                <p className="text-xs text-slate-400">{health.aviso}</p>
              )}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}

export default App;
