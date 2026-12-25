import { useEffect, useState } from 'react';
import { Code2, Copy, Check, X } from 'lucide-react';
import type { InvoiceRecord } from '../features/audit';

interface RawTextModalProps {
  record: InvoiceRecord | null;
  onClose: () => void;
}

export function RawTextModal({ record, onClose }: RawTextModalProps) {
  const [activeTab, setActiveTab] = useState<'nf' | 'boletos'>('nf');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setActiveTab('nf');
    setCopied(false);
  }, [record?.id]);

  useEffect(() => {
    if (!record) return;
    function handleEsc(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    document.addEventListener('keydown', handleEsc);
    return () => document.removeEventListener('keydown', handleEsc);
  }, [record, onClose]);

  if (!record) return null;

  const nfCombinedText = record.rawTextPages
    .map((p) => `===== FOLHA PDF PÁGINA ${p.pageNumber} (${p.fileName}) =====\n${p.text}`)
    .join('\n\n');

  const boletosCombinedText =
    record.boletos.length > 0
      ? record.boletos
          .map(
            (b) =>
              `===== BOLETO ${b.installmentLabel} (${b.sourceFileName} — Pág. ${b.sourcePageIndex + 1}) =====\n${b.rawText}`,
          )
          .join('\n\n')
      : 'Nenhum boleto vinculado a esta Nota Fiscal.';

  const displayedText = activeTab === 'nf' ? nfCombinedText : boletosCombinedText;

  function handleCopy() {
    navigator.clipboard?.writeText(displayedText).catch(() => {});
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="raw-text-modal-title"
    >
      <div
        className="absolute inset-0 bg-header-navy/60"
        onClick={onClose}
        aria-hidden="true"
      />

      <div className="relative w-full max-w-3xl max-h-[85vh] bg-surface-card border border-outline rounded-xl shadow-2xl flex flex-col overflow-hidden">
        <header className="px-5 py-4 bg-header-navy text-on-header-navy flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <Code2 className="w-5 h-5 text-sky-400 shrink-0" aria-hidden="true" />
            <div className="min-w-0">
              <h2
                id="raw-text-modal-title"
                className="font-headline text-[16px] font-bold truncate"
              >
                Texto Bruto Extraído — NF {record.nfNumber} (Pedido {record.pedido})
              </h2>
              <p className="font-body text-[12px] text-header-navy-muted truncate">
                Leitura local via pdfjs-dist • {record.rawTextPages.length}{' '}
                {record.rawTextPages.length === 1 ? 'folha' : 'folhas'} na DANFE •{' '}
                {record.boletos.length}{' '}
                {record.boletos.length === 1 ? 'boleto pareado' : 'boletos pareados'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar modal de texto bruto"
            className="p-2 rounded-lg text-header-navy-muted hover:text-white hover:bg-white/10 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </header>

        {/* Tabs & Copy */}
        <div className="px-5 py-3 border-b border-outline bg-surface-subtle flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setActiveTab('nf')}
              className={`px-3 py-1.5 rounded-lg font-label text-[12px] font-semibold transition-colors cursor-pointer ${
                activeTab === 'nf'
                  ? 'bg-primary text-on-primary'
                  : 'bg-surface-card text-on-surface-muted border border-outline hover:text-on-surface'
              }`}
            >
              DANFE ({record.rawTextPages.length}{' '}
              {record.rawTextPages.length === 1 ? 'pág.' : 'págs.'})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('boletos')}
              className={`px-3 py-1.5 rounded-lg font-label text-[12px] font-semibold transition-colors cursor-pointer ${
                activeTab === 'boletos'
                  ? 'bg-primary text-on-primary'
                  : 'bg-surface-card text-on-surface-muted border border-outline hover:text-on-surface'
              }`}
            >
              Boletos Pareados ({record.boletos.length})
            </button>
          </div>

          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-outline-strong bg-surface-card text-on-surface font-label text-[12px] font-semibold hover:bg-surface transition-colors cursor-pointer"
          >
            {copied ? (
              <>
                <Check className="w-3.5 h-3.5 text-success" aria-hidden="true" />
                <span>Copiado</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Copiar Texto</span>
              </>
            )}
          </button>
        </div>

        {/* Monospace Raw Text Viewport */}
        <div className="flex-1 overflow-y-auto p-5 bg-surface">
          <pre className="font-mono text-[12px] leading-5 text-on-surface whitespace-pre-wrap break-words bg-surface-card border border-outline rounded-lg p-4">
            {displayedText}
          </pre>
        </div>
      </div>
    </div>
  );
}
