import { useEffect, useRef, useState, type DragEvent } from 'react';
import {
  CheckCircle2,
  ClipboardCheck,
  Copy,
  FileText,
  HelpCircle,
  Loader2,
  ReceiptText,
  Upload,
  X,
} from 'lucide-react';
import { COMPANY_CONFIG, type FileSlotKey, type UploadedSlotFile } from '../types/audit';
import { formatCountLabel, formatFileSize } from '../utils/formatters';

interface FileUploadSectionProps {
  files: Partial<Record<FileSlotKey, UploadedSlotFile>>;
  isProcessing: boolean;
  canProcess: boolean;
  onFileSelected: (slot: FileSlotKey, file: File) => void;
  onRemoveSlot: (slot: FileSlotKey) => void;
  onProcessLoad: () => void;
}

interface SlotConfig {
  key: FileSlotKey;
  title: string;
  description: string;
  badgeText: string;
  required: boolean;
  iconBg: string;
  iconText: string;
  badgeBg: string;
  badgeTextClass: string;
  icon: 'nf0202' | 'nf0301' | 'boletos';
}

const SLOTS: SlotConfig[] = [
  {
    key: 'nf0202',
    title: 'Notas Fiscais — Empresa 0202',
    description: `${COMPANY_CONFIG['0202'].name} • CNPJ ${COMPANY_CONFIG['0202'].cnpjFormatted} • Pedidos xxxxxx`,
    badgeText: 'Obrigatório',
    required: true,
    iconBg: 'bg-primary-container',
    iconText: 'text-on-primary-container',
    badgeBg: 'bg-primary-container',
    badgeTextClass: 'text-on-primary-container',
    icon: 'nf0202',
  },
  {
    key: 'nf0301',
    title: 'Notas Fiscais — Empresa 0301',
    description: `${COMPANY_CONFIG['0301'].name} • CNPJ ${COMPANY_CONFIG['0301'].cnpjFormatted} • Pedidos xxxxxx • Opcional`,
    badgeText: 'Opcional',
    required: false,
    iconBg: 'bg-warning-container',
    iconText: 'text-on-warning-container',
    badgeBg: 'bg-surface-subtle',
    badgeTextClass: 'text-on-surface-muted',
    icon: 'nf0301',
  },
  {
    key: 'boletos',
    title: 'Boletos Consolidados',
    description: 'PDF único dos boletos emitidos • Ordenação automática por vencimento',
    badgeText: 'Obrigatório',
    required: true,
    iconBg: 'bg-primary-container',
    iconText: 'text-on-primary-container',
    badgeBg: 'bg-primary-container',
    badgeTextClass: 'text-on-primary-container',
    icon: 'boletos',
  },
];

export function FileUploadSection({
  files,
  isProcessing,
  canProcess,
  onFileSelected,
  onRemoveSlot,
  onProcessLoad,
}: FileUploadSectionProps) {
  const [draggingSlot, setDraggingSlot] = useState<FileSlotKey | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const helpContainerRef = useRef<HTMLDivElement>(null);
  const inputRefs = useRef<Record<FileSlotKey, HTMLInputElement | null>>({
    nf0202: null,
    nf0301: null,
    boletos: null,
  });

  useEffect(() => {
    if (!helpOpen) return;
    function handleOutside(event: MouseEvent) {
      if (helpContainerRef.current && !helpContainerRef.current.contains(event.target as Node)) {
        setHelpOpen(false);
      }
    }
    function handleEsc(event: KeyboardEvent) {
      if (event.key === 'Escape') setHelpOpen(false);
    }
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [helpOpen]);

  function handleDrop(event: DragEvent<HTMLElement>, slot: FileSlotKey) {
    event.preventDefault();
    setDraggingSlot(null);
    const file = event.dataTransfer.files?.[0];
    if (file && (file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf'))) {
      onFileSelected(slot, file);
    }
  }

  function renderIcon(iconType: SlotConfig['icon']) {
    if (iconType === 'nf0202') return <FileText className="w-5 h-5" aria-hidden="true" />;
    if (iconType === 'nf0301') return <Copy className="w-5 h-5" aria-hidden="true" />;
    return <ReceiptText className="w-5 h-5" aria-hidden="true" />;
  }

  return (
    <section aria-labelledby="step-1-heading" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2
          id="step-1-heading"
          className="font-headline text-[22px] leading-7 tracking-[-0.3px] font-bold text-on-surface"
        >
          1. Selecione os Arquivos da Rota
        </h2>
      </div>

      {/* 3-Column Dropzone Grid */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-stretch">
        {SLOTS.map((slot) => {
          const uploaded = files[slot.key];
          const isDragging = draggingSlot === slot.key;

          return (
            <article
              key={slot.key}
              onDragOver={(e) => {
                e.preventDefault();
                setDraggingSlot(slot.key);
              }}
              onDragLeave={() => setDraggingSlot(null)}
              onDrop={(e) => handleDrop(e, slot.key)}
              className={`bg-surface-card border rounded-xl p-5 flex flex-col justify-between gap-4 h-full transition-colors duration-150 ${
                isDragging
                  ? 'border-primary bg-primary-container/40 ring-2 ring-primary/20'
                  : uploaded
                    ? 'border-outline hover:border-primary/70'
                    : 'border-dashed border-outline-strong hover:border-primary'
              }`}
            >
              <input
                ref={(el) => {
                  inputRefs.current[slot.key] = el;
                }}
                type="file"
                accept="application/pdf,.pdf"
                className="sr-only"
                aria-label={`Selecionar PDF para ${slot.title}`}
                onChange={(e) => {
                  const selected = e.target.files?.[0];
                  if (selected) onFileSelected(slot.key, selected);
                  e.target.value = '';
                }}
              />

              <header className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3 min-w-0">
                  <div
                    className={`w-10 h-10 rounded-lg ${slot.iconBg} ${slot.iconText} flex items-center justify-center shrink-0`}
                  >
                    {renderIcon(slot.icon)}
                  </div>
                  <div className="flex flex-col gap-1 min-w-0">
                    <h3 className="font-title text-[15px] leading-5 font-semibold text-on-surface text-balance">
                      {slot.title}
                    </h3>
                    <p className="font-body text-[13px] leading-[18px] text-on-surface-muted">
                      {slot.description}
                    </p>
                  </div>
                </div>
                <span
                  className={`font-label text-[12px] leading-[14px] font-semibold px-2 py-0.5 rounded-full shrink-0 whitespace-nowrap ${slot.badgeBg} ${slot.badgeTextClass}`}
                >
                  {slot.badgeText}
                </span>
              </header>

              <footer className="flex items-center justify-between gap-2 pt-3 border-t border-outline">
                {uploaded ? (
                  <>
                    <span
                      title={`${uploaded.fileName} (${formatFileSize(uploaded.fileSizeBytes)})`}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-success-container text-on-success-container font-label text-[12px] leading-4 font-semibold min-w-0"
                    >
                      <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                      <span className="tabular-nums truncate">
                        {uploaded.fileName} (
                        {formatCountLabel(uploaded.pageCount, 'pág.', 'págs.')})
                      </span>
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => onRemoveSlot(slot.key)}
                        aria-label={`Remover ${uploaded.fileName}`}
                        className="p-1 rounded text-on-surface-muted hover:text-error hover:bg-error-container transition-colors cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() => inputRefs.current[slot.key]?.click()}
                        className="font-label text-[12px] leading-4 font-semibold text-primary hover:underline cursor-pointer whitespace-nowrap"
                      >
                        Trocar
                      </button>
                    </div>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => inputRefs.current[slot.key]?.click()}
                    className="w-full inline-flex items-center justify-center gap-2 py-2 px-3 rounded-lg bg-surface-subtle text-on-surface-muted hover:text-primary hover:bg-primary-container font-label text-[12px] font-semibold transition-colors cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Selecionar PDF ou arrastar aqui</span>
                  </button>
                )}
              </footer>
            </article>
          );
        })}
      </div>

      {/* Centered Primary CTA + Helper Tooltip */}
      <div className="flex flex-col items-center gap-2 pt-1.5">
        <div className="flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            disabled={!canProcess || isProcessing}
            onClick={onProcessLoad}
            className="inline-flex items-center justify-center gap-2 px-6 py-3 rounded-lg bg-primary text-on-primary font-label text-[14px] leading-5 font-semibold transition-all duration-150 ease-out hover:bg-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 disabled:opacity-45 disabled:cursor-not-allowed min-h-[44px] cursor-pointer"
          >
            {isProcessing ? (
              <>
                <Loader2 className="w-5 h-5 animate-spin" aria-hidden="true" />
                <span>Lendo PDFs e Auditando Carga...</span>
              </>
            ) : (
              <>
                <ClipboardCheck className="w-5 h-5" aria-hidden="true" />
                <span>Processar e Auditar Carga</span>
              </>
            )}
          </button>

          <div ref={helpContainerRef} className="relative">
            <button
              type="button"
              aria-expanded={helpOpen}
              aria-controls="help-tooltip-panel"
              onClick={() => setHelpOpen((prev) => !prev)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-on-surface-muted font-label text-[12px] leading-4 font-semibold hover:bg-surface-subtle hover:text-on-surface transition-colors min-h-[40px] cursor-pointer whitespace-nowrap"
            >
              <HelpCircle className="w-[18px] h-[18px]" aria-hidden="true" />
              <span>Como usar em 3 passos</span>
            </button>

            {helpOpen && (
              <div
                id="help-tooltip-panel"
                role="dialog"
                aria-label="Instruções rápidas da expedição"
                className="absolute left-1/2 -translate-x-1/2 mt-2 w-80 max-w-[calc(100vw-2rem)] bg-header-navy text-on-header-navy rounded-xl p-4 shadow-xl z-30 border border-white/15"
              >
                <p className="font-label text-[12px] font-semibold mb-2 text-white">
                  Fluxo rápido da expedição:
                </p>
                <ol className="list-decimal list-inside flex flex-col gap-1.5 font-body text-[13px] leading-[18px] text-header-navy-muted">
                  <li>Anexe os PDFs das NFs (0202 e opcional 0301) e o PDF único de Boletos.</li>
                  <li>Clique em Processar para parear automaticamente na ordem da rota.</li>
                  <li>Confira os alertas de cobertura/divergência e baixe o PDF final intercalado.</li>
                </ol>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
