import { useEffect, useRef, useState, type DragEvent } from 'react';
import {
  CheckCircle2,
  ClipboardCheck,
  Copy,
  FileText,
  HelpCircle,
  Loader2,
  Plus,
  ReceiptText,
  Upload,
  X,
} from 'lucide-react';
import {
  COMPANY_CONFIG,
  type FileSlotKey,
  type UploadedBoletoFile,
  type UploadedSlotFile,
} from '../types/audit';
import { formatCountLabel, formatFileSize } from '../utils/formatters';

interface FileUploadSectionProps {
  nfFiles: Partial<Record<'nf0202' | 'nf0301', UploadedSlotFile>>;
  boletoFiles: UploadedBoletoFile[];
  isProcessing: boolean;
  canProcess: boolean;
  onNfFileSelected: (slot: 'nf0202' | 'nf0301', file: File) => void;
  onRemoveNfSlot: (slot: 'nf0202' | 'nf0301') => void;
  onBoletoFilesAdded: (files: File[]) => void;
  onRemoveBoletoFile: (fileId: string) => void;
  onClearBoletoFiles: () => void;
  onProcessLoad: () => void;
}

interface NfSlotConfig {
  key: 'nf0202' | 'nf0301';
  title: string;
  description: string;
  badgeText: string;
  required: boolean;
  iconBg: string;
  iconText: string;
  badgeBg: string;
  badgeTextClass: string;
}

const NF_SLOTS: NfSlotConfig[] = [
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
  },
];

export function FileUploadSection({
  nfFiles,
  boletoFiles,
  isProcessing,
  canProcess,
  onNfFileSelected,
  onRemoveNfSlot,
  onBoletoFilesAdded,
  onRemoveBoletoFile,
  onClearBoletoFiles,
  onProcessLoad,
}: FileUploadSectionProps) {
  const [draggingSlot, setDraggingSlot] = useState<FileSlotKey | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const helpContainerRef = useRef<HTMLDivElement>(null);

  const nfInputRefs = useRef<Record<'nf0202' | 'nf0301', HTMLInputElement | null>>({
    nf0202: null,
    nf0301: null,
  });
  const boletosInputRef = useRef<HTMLInputElement | null>(null);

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

  function handleNfDrop(event: DragEvent<HTMLElement>, slot: 'nf0202' | 'nf0301') {
    event.preventDefault();
    setDraggingSlot(null);
    const file = Array.from(event.dataTransfer.files).find(
      (f) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf'),
    );
    if (file) onNfFileSelected(slot, file);
  }

  function handleBoletosDrop(event: DragEvent<HTMLElement>) {
    event.preventDefault();
    setDraggingSlot(null);
    const pdfs = Array.from(event.dataTransfer.files).filter(
      (f) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf'),
    );
    if (pdfs.length > 0) {
      onBoletoFilesAdded(pdfs);
    }
  }

  const totalBoletoPages = boletoFiles.reduce((acc, f) => acc + f.pageCount, 0);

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
        {/* Cards 1 & 2: Notas Fiscais 0202 and 0301 */}
        {NF_SLOTS.map((slot) => {
          const uploaded = nfFiles[slot.key];
          const isDragging = draggingSlot === slot.key;

          return (
            <article
              key={slot.key}
              onDragOver={(e) => {
                e.preventDefault();
                setDraggingSlot(slot.key);
              }}
              onDragLeave={() => setDraggingSlot(null)}
              onDrop={(e) => handleNfDrop(e, slot.key)}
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
                  nfInputRefs.current[slot.key] = el;
                }}
                type="file"
                accept="application/pdf,.pdf"
                className="sr-only"
                aria-label={`Selecionar PDF para ${slot.title}`}
                onChange={(e) => {
                  const selected = e.target.files?.[0];
                  if (selected) onNfFileSelected(slot.key, selected);
                  e.target.value = '';
                }}
              />

              <header className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3 min-w-0">
                  <div
                    className={`w-10 h-10 rounded-lg ${slot.iconBg} ${slot.iconText} flex items-center justify-center shrink-0`}
                  >
                    {slot.key === 'nf0202' ? (
                      <FileText className="w-5 h-5" aria-hidden="true" />
                    ) : (
                      <Copy className="w-5 h-5" aria-hidden="true" />
                    )}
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
                        onClick={() => onRemoveNfSlot(slot.key)}
                        aria-label={`Remover ${uploaded.fileName}`}
                        className="p-1 rounded text-on-surface-muted hover:text-error hover:bg-error-container transition-colors cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() => nfInputRefs.current[slot.key]?.click()}
                        className="font-label text-[12px] leading-4 font-semibold text-primary hover:underline cursor-pointer whitespace-nowrap"
                      >
                        Trocar
                      </button>
                    </div>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => nfInputRefs.current[slot.key]?.click()}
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

        {/* Card 3: Boletos da Carga (Multi-PDF Drag & Drop + Cumulative Selection) */}
        <article
          onDragOver={(e) => {
            e.preventDefault();
            setDraggingSlot('boletos');
          }}
          onDragLeave={() => setDraggingSlot(null)}
          onDrop={handleBoletosDrop}
          className={`bg-surface-card border rounded-xl p-5 flex flex-col justify-between gap-3 h-full transition-colors duration-150 ${
            draggingSlot === 'boletos'
              ? 'border-primary bg-primary-container/40 ring-2 ring-primary/20'
              : boletoFiles.length > 0
                ? 'border-outline hover:border-primary/70'
                : 'border-dashed border-outline-strong hover:border-primary'
          }`}
        >
          <input
            ref={boletosInputRef}
            type="file"
            multiple
            accept="application/pdf,.pdf"
            className="sr-only"
            aria-label="Selecionar um ou mais PDFs de Boletos da Carga"
            onChange={(e) => {
              const selected = Array.from(e.target.files ?? []).filter(
                (f) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf'),
              );
              if (selected.length > 0) onBoletoFilesAdded(selected);
              e.target.value = '';
            }}
          />

          <div className="flex flex-col gap-3">
            <header className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3 min-w-0">
                <div className="w-10 h-10 rounded-lg bg-primary-container text-on-primary-container flex items-center justify-center shrink-0">
                  <ReceiptText className="w-5 h-5" aria-hidden="true" />
                </div>
                <div className="flex flex-col gap-1 min-w-0">
                  <h3 className="font-title text-[15px] leading-5 font-semibold text-on-surface">
                    Boletos da Carga
                  </h3>
                  <p className="font-body text-[13px] leading-[18px] text-on-surface-muted">
                    Aceita 1 ou vários PDFs simultâneos • Ordenação automática por vencimento
                  </p>
                </div>
              </div>
              <span className="font-label text-[12px] leading-[14px] font-semibold px-2 py-0.5 rounded-full shrink-0 whitespace-nowrap bg-primary-container text-on-primary-container">
                Obrigatório
              </span>
            </header>

            {boletoFiles.length > 0 && (
              <ul
                aria-label="Lista de arquivos PDF de boletos carregados"
                className="max-h-24 overflow-y-auto flex flex-col gap-1 pr-1"
              >
                {boletoFiles.map((bf) => (
                  <li
                    key={bf.id}
                    className="flex items-center justify-between gap-2 px-2.5 py-1 rounded-lg bg-surface-subtle text-[12px] font-body text-on-surface"
                  >
                    <span className="truncate min-w-0" title={bf.fileName}>
                      {bf.fileName}{' '}
                      <span className="text-on-surface-muted tabular-nums">
                        ({formatCountLabel(bf.pageCount, 'pág.', 'págs.')})
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={() => onRemoveBoletoFile(bf.id)}
                      aria-label={`Remover ${bf.fileName}`}
                      className="text-on-surface-muted hover:text-error shrink-0 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <footer className="flex items-center justify-between gap-2 pt-3 border-t border-outline">
            {boletoFiles.length > 0 ? (
              <>
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-success-container text-on-success-container font-label text-[12px] leading-4 font-semibold min-w-0">
                  <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span className="tabular-nums truncate">
                    {formatCountLabel(boletoFiles.length, 'arquivo PDF', 'arquivos PDF')} •{' '}
                    {formatCountLabel(totalBoletoPages, 'página de boleto', 'páginas de boletos')}
                  </span>
                </span>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={onClearBoletoFiles}
                    aria-label="Limpar todos os PDFs de boletos"
                    className="p-1 rounded text-on-surface-muted hover:text-error hover:bg-error-container transition-colors cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => boletosInputRef.current?.click()}
                    className="inline-flex items-center gap-1 font-label text-[12px] leading-4 font-semibold text-primary hover:underline cursor-pointer whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Adicionar</span>
                  </button>
                </div>
              </>
            ) : (
              <button
                type="button"
                onClick={() => boletosInputRef.current?.click()}
                className="w-full inline-flex items-center justify-center gap-2 py-2 px-3 rounded-lg bg-surface-subtle text-on-surface-muted hover:text-primary hover:bg-primary-container font-label text-[12px] font-semibold transition-colors cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Selecionar ou arrastar 1 ou vários PDFs</span>
              </button>
            )}
          </footer>
        </article>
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
                  <li>
                    Anexe os PDFs das NFs (0202 e opcional 0301) e um ou vários PDFs de Boletos.
                  </li>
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
