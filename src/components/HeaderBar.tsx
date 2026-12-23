import { MonitorDown, Package, ShieldCheck, Trash2 } from 'lucide-react';
import { usePwaInstall } from '../hooks/usePwaInstall';

interface HeaderBarProps {
  hasData: boolean;
  onClearLoad: () => void;
}

export function HeaderBar({ hasData, onClearLoad }: HeaderBarProps) {
  const { isInstallable, isInstalled, install } = usePwaInstall();

  return (
    <header className="bg-header-navy text-on-header-navy border-b border-white/10 sticky top-0 z-40">
      <div className="max-w-[1280px] mx-auto px-4 sm:px-6 py-3.5 sm:py-4 flex flex-wrap items-center justify-between gap-3">
        {/* Left: Brand Icon + Title + Subtitle */}
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-lg bg-primary flex items-center justify-center shrink-0">
            <Package className="w-[22px] h-[22px] text-on-primary" aria-hidden="true" />
          </div>
          <div className="flex flex-col min-w-0">
            <h1 className="font-headline text-[17px] sm:text-[18px] leading-6 tracking-[-0.2px] font-bold text-on-header-navy truncate">
              Auditoria &amp; Pareador de Carga
            </h1>
            <p className="font-body text-[12px] sm:text-[13px] leading-[18px] text-header-navy-muted truncate">
              Conferência automática de Notas Fiscais, Boletos e Cobertura
            </p>
          </div>
        </div>

        {/* Right: Security Pill + Optional PWA Install + Limpar Carga */}
        <div className="flex items-center gap-2 shrink-0">
          <span
            role="status"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-success-container text-on-success-container font-label text-[12px] leading-4 font-semibold whitespace-nowrap shrink-0"
          >
            <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span className="hidden sm:inline">Processamento 100% Local (Seguro)</span>
            <span className="sm:hidden">100% Local</span>
          </span>

          {isInstallable && !isInstalled && (
            <button
              type="button"
              onClick={() => {
                void install();
              }}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-primary text-on-primary font-label text-[12px] leading-4 font-semibold transition-colors duration-150 ease-out hover:bg-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary whitespace-nowrap shrink-0 min-h-[36px] cursor-pointer"
            >
              <MonitorDown className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Instalar no PC</span>
            </button>
          )}

          <button
            type="button"
            onClick={onClearLoad}
            disabled={!hasData}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-lg border border-header-navy-muted/40 text-on-header-navy font-label text-[12px] leading-4 font-semibold transition-colors duration-150 ease-out hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap shrink-0 min-h-[36px] cursor-pointer"
          >
            <Trash2 className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Limpar Carga</span>
          </button>
        </div>
      </div>
    </header>
  );
}
