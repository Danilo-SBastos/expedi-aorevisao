import { CheckCircle2, Download, Loader2, Printer } from 'lucide-react';
import type { AuditSummary } from '../features/audit';

interface StickyExportBarProps {
  summary: AuditSummary;
  isExportingBoletos: boolean;
  isExportingFinal: boolean;
  isExportCooldown: boolean;
  onExportBoletos: () => void;
  onExportFinal: () => void;
}

export function StickyExportBar({
  summary,
  isExportingBoletos,
  isExportingFinal,
  isExportCooldown,
  onExportBoletos,
  onExportFinal,
}: StickyExportBarProps) {
  const hasRecords = summary.totalNfs > 0;
  const hasBoletos = summary.totalBoletosCount > 0;
  const isBusyOrCoolingDown = isExportingBoletos || isExportingFinal || isExportCooldown;

  return (
    <footer className="sticky bottom-0 z-30 bg-surface-card border-t border-outline shadow-[0_-4px_20px_rgba(15,23,42,0.06)]">
      <div className="max-w-[1280px] mx-auto px-4 sm:px-6 py-3.5 sm:py-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <CheckCircle2
            className={`w-5 h-5 shrink-0 ${hasRecords ? 'text-success' : 'text-on-surface-muted'}`}
            aria-hidden="true"
          />
          <p className="font-body text-[13px] sm:text-[14px] leading-5 text-on-surface tabular-nums truncate">
            {hasRecords ? (
              <>
                <strong className="font-semibold">Pronto para impressão:</strong> Folha de Rosto +{' '}
                {summary.totalNfs} {summary.totalNfs === 1 ? 'Nota' : 'Notas'} +{' '}
                {summary.totalBoletosCount}{' '}
                {summary.totalBoletosCount === 1 ? 'Boleto intercalado' : 'Boletos intercalados'}
              </>
            ) : (
              <span className="text-on-surface-muted">
                Adicione os PDFs da rota para liberar a geração do pacote de impressão.
              </span>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={!hasBoletos || isBusyOrCoolingDown}
            onClick={onExportBoletos}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-surface-card text-on-surface border border-outline-strong font-label text-[13px] sm:text-[14px] leading-5 font-semibold transition-colors duration-150 ease-out hover:bg-surface-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-45 disabled:cursor-not-allowed min-h-[42px] cursor-pointer whitespace-nowrap"
          >
            {isExportingBoletos ? (
              <Loader2 className="w-[18px] h-[18px] animate-spin" aria-hidden="true" />
            ) : (
              <Download className="w-[18px] h-[18px]" aria-hidden="true" />
            )}
            <span>Baixar Só Boletos Reordenados</span>
          </button>

          <button
            type="button"
            disabled={!hasRecords || isBusyOrCoolingDown}
            onClick={onExportFinal}
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg bg-primary text-on-primary font-label text-[13px] sm:text-[14px] leading-5 font-semibold transition-colors duration-150 ease-out hover:bg-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 disabled:opacity-45 disabled:cursor-not-allowed min-h-[42px] cursor-pointer whitespace-nowrap"
          >
            {isExportingFinal ? (
              <Loader2 className="w-[18px] h-[18px] animate-spin" aria-hidden="true" />
            ) : (
              <Printer className="w-[18px] h-[18px]" aria-hidden="true" />
            )}
            <span>Baixar PDF Final para Impressão</span>
          </button>
        </div>
      </div>
    </footer>
  );
}
