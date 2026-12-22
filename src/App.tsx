import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, FileUp, Info, X } from 'lucide-react';
import { AuditTableSection } from './components/AuditTableSection';
import { ExecutiveSummarySection } from './components/ExecutiveSummarySection';
import { FileUploadSection } from './components/FileUploadSection';
import { HeaderBar } from './components/HeaderBar';
import { InvoiceDetailDrawer } from './components/InvoiceDetailDrawer';
import { RawTextModal } from './components/RawTextModal';
import { StickyExportBar } from './components/StickyExportBar';
import type {
  AuditFilter,
  BoletoItem,
  InvoiceRecord,
  UploadedBoletoFile,
  UploadedSlotFile,
} from './types/audit';
import {
  computeAuditSummary,
  filterRecords,
  pairInvoicesWithBoletos,
  rebuildInvoiceDivergences,
  sortAndLabelBoletos,
} from './utils/auditEngine';
import {
  exportFinalInterleavedPdf,
  exportReorderedBoletosPdf,
  getPdfPageCount,
  parseBoletosPdf,
  parseInvoicePdf,
} from './utils/pdfProcessor';

type ToastKind = 'success' | 'error' | 'info';

interface ToastState {
  id: number;
  kind: ToastKind;
  message: string;
}

export default function App() {
  // Zeroed initial state: no preloaded files or mock route data
  const [nfFiles, setNfFiles] = useState<Partial<Record<'nf0202' | 'nf0301', UploadedSlotFile>>>(
    {},
  );
  const [boletoFiles, setBoletoFiles] = useState<UploadedBoletoFile[]>([]);
  const [records, setRecords] = useState<InvoiceRecord[]>([]);
  const [unmatchedBoletos, setUnmatchedBoletos] = useState<BoletoItem[]>([]);
  const [hasProcessed, setHasProcessed] = useState(false);

  const [activeFilter, setActiveFilter] = useState<AuditFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedRecordId, setSelectedRecordId] = useState<string | null>(null);
  const [rawTextRecordId, setRawTextRecordId] = useState<string | null>(null);
  const [highlightedRowId, setHighlightedRowId] = useState<string | null>(null);

  const [isProcessing, setIsProcessing] = useState(false);
  const [isExportingBoletos, setIsExportingBoletos] = useState(false);
  const [isExportingFinal, setIsExportingFinal] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);

  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((kind: ToastKind, message: string) => {
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
    }
    setToast({ id: Date.now(), kind, message });
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
    }, 4200);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  const summary = useMemo(
    () => computeAuditSummary(records, unmatchedBoletos),
    [records, unmatchedBoletos],
  );

  const filteredRecords = useMemo(
    () => filterRecords(records, activeFilter, searchQuery),
    [records, activeFilter, searchQuery],
  );

  const selectedRecord = useMemo(
    () => records.find((r) => r.id === selectedRecordId) ?? null,
    [records, selectedRecordId],
  );

  const rawTextRecord = useMemo(
    () => records.find((r) => r.id === rawTextRecordId) ?? null,
    [records, rawTextRecordId],
  );

  const canProcess = Boolean((nfFiles.nf0202 || nfFiles.nf0301) && boletoFiles.length > 0);

  function resetAuditResults() {
    if (hasProcessed) {
      setHasProcessed(false);
      setRecords([]);
      setUnmatchedBoletos([]);
      setSelectedRecordId(null);
      setRawTextRecordId(null);
    }
  }

  async function handleNfFileSelected(slot: 'nf0202' | 'nf0301', file: File) {
    try {
      const rawBytes = await file.arrayBuffer();
      const pageCount = await getPdfPageCount(rawBytes);
      const uploadedAt = new Intl.DateTimeFormat('pt-BR', {
        dateStyle: 'short',
        timeStyle: 'short',
      }).format(new Date());

      setNfFiles((prev) => ({
        ...prev,
        [slot]: {
          slot,
          fileName: file.name,
          fileSizeBytes: file.size,
          pageCount,
          rawBytes,
          uploadedAt,
        },
      }));

      resetAuditResults();

      showToast(
        'success',
        `"${file.name}" carregado localmente (${pageCount} ${pageCount === 1 ? 'página' : 'páginas'}).`,
      );
    } catch {
      showToast(
        'error',
        `Não foi possível abrir "${file.name}". Verifique se é um PDF válido e sem senha.`,
      );
    }
  }

  function handleRemoveNfSlot(slot: 'nf0202' | 'nf0301') {
    setNfFiles((prev) => {
      const next = { ...prev };
      delete next[slot];
      return next;
    });
    resetAuditResults();
    showToast('info', 'Arquivo de Nota Fiscal removido da carga.');
  }

  async function handleBoletoFilesAdded(selectedFiles: File[]) {
    const existingKeys = new Set(boletoFiles.map((f) => `${f.fileName}::${f.fileSizeBytes}`));
    const uniqueIncoming: File[] = [];
    let duplicateCount = 0;

    for (const file of selectedFiles) {
      const key = `${file.name}::${file.size}`;
      if (existingKeys.has(key)) {
        duplicateCount += 1;
      } else {
        existingKeys.add(key);
        uniqueIncoming.push(file);
      }
    }

    if (uniqueIncoming.length === 0) {
      if (duplicateCount > 0) {
        showToast('info', 'Arquivo(s) de boleto já estavam carregados na fila.');
      }
      return;
    }

    const uploadedAt = new Intl.DateTimeFormat('pt-BR', {
      dateStyle: 'short',
      timeStyle: 'short',
    }).format(new Date());

    const addedEntries: UploadedBoletoFile[] = [];
    let failedCount = 0;

    for (const file of uniqueIncoming) {
      try {
        const rawBytes = await file.arrayBuffer();
        const pageCount = await getPdfPageCount(rawBytes);
        addedEntries.push({
          id: `bf-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          fileName: file.name,
          fileSizeBytes: file.size,
          pageCount,
          rawBytes,
          uploadedAt,
        });
      } catch {
        failedCount += 1;
      }
    }

    if (addedEntries.length > 0) {
      setBoletoFiles((prev) => [...prev, ...addedEntries]);
      resetAuditResults();

      const totalPagesAdded = addedEntries.reduce((sum, f) => sum + f.pageCount, 0);
      showToast(
        'success',
        `${addedEntries.length} ${addedEntries.length === 1 ? 'arquivo de boleto adicionado' : 'arquivos de boletos adicionados'} (${totalPagesAdded} ${totalPagesAdded === 1 ? 'página' : 'páginas'})${duplicateCount > 0 ? ` • ${duplicateCount} duplicado(s) ignorado(s)` : ''}.`,
      );
    } else if (failedCount > 0) {
      showToast('error', 'Não foi possível ler os PDFs de boletos selecionados.');
    }
  }

  function handleRemoveBoletoFile(fileId: string) {
    setBoletoFiles((prev) => prev.filter((f) => f.id !== fileId));
    resetAuditResults();
    showToast('info', 'Arquivo de boleto removido da fila.');
  }

  function handleClearBoletoFiles() {
    setBoletoFiles([]);
    resetAuditResults();
    showToast('info', 'Lista de boletos limpa.');
  }

  function handleClearLoad() {
    setNfFiles({});
    setBoletoFiles([]);
    setRecords([]);
    setUnmatchedBoletos([]);
    setHasProcessed(false);
    setSelectedRecordId(null);
    setRawTextRecordId(null);
    setActiveFilter('all');
    setSearchQuery('');
    showToast('info', 'Carga limpa. Aguardando novos PDFs da rota.');
  }

  async function handleProcessLoad() {
    if (!canProcess) return;
    setIsProcessing(true);

    try {
      const [parsed0202, parsed0301, parsedBoletosPerFile] = await Promise.all([
        nfFiles.nf0202
          ? parseInvoicePdf(nfFiles.nf0202.rawBytes, '0202', 'nf0202')
          : Promise.resolve([]),
        nfFiles.nf0301
          ? parseInvoicePdf(nfFiles.nf0301.rawBytes, '0301', 'nf0301')
          : Promise.resolve([]),
        Promise.all(
          boletoFiles.map((bf) => parseBoletosPdf(bf.rawBytes, bf.id, bf.fileName)),
        ),
      ]);

      const combinedInvoices = [...parsed0202, ...parsed0301];
      const allBoletosPool = parsedBoletosPerFile.flat();
      const { pairedInvoices, unmatchedBoletos: leftover } = pairInvoicesWithBoletos(
        combinedInvoices,
        allBoletosPool,
      );

      setRecords(pairedInvoices);
      setUnmatchedBoletos(leftover);
      setHasProcessed(true);
      setActiveFilter('all');
      setSearchQuery('');

      showToast(
        'success',
        `Auditoria concluída: ${pairedInvoices.length} ${pairedInvoices.length === 1 ? 'NF processada' : 'NFs processadas'} e ${allBoletosPool.length} ${allBoletosPool.length === 1 ? 'boleto lido' : 'boletos lidos'} em ${boletoFiles.length} ${boletoFiles.length === 1 ? 'arquivo' : 'arquivos'}.`,
      );
    } catch {
      showToast(
        'error',
        'Erro ao extrair dados dos PDFs. Verifique se os arquivos correspondem a DANFEs e boletos válidos.',
      );
    } finally {
      setIsProcessing(false);
    }
  }

  function handleLocateRecord(record: InvoiceRecord) {
    setActiveFilter('all');
    setSearchQuery('');
    setHighlightedRowId(record.id);

    window.setTimeout(() => {
      const rowEl = document.getElementById(`audit-row-${record.id}`);
      rowEl?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 50);

    window.setTimeout(() => {
      setHighlightedRowId((prev) => (prev === record.id ? null : prev));
    }, 1800);
  }

  function handleMoveOrder(recordId: string, direction: 'up' | 'down') {
    setRecords((prev) => {
      const idx = prev.findIndex((r) => r.id === recordId);
      if (idx === -1) return prev;
      const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
      if (targetIdx < 0 || targetIdx >= prev.length) return prev;
      const next = [...prev];
      const [moved] = next.splice(idx, 1);
      next.splice(targetIdx, 0, moved);
      return next.map((r, i) => ({ ...r, orderIndex: i + 1 }));
    });
  }

  function handleToggleCoverageDone(recordId: string) {
    setRecords((prev) =>
      prev.map((r) =>
        r.id === recordId ? { ...r, coverageCopyDone: !r.coverageCopyDone } : r,
      ),
    );
  }

  function handleLinkBoleto(recordId: string, boletoId: string) {
    const boleto = unmatchedBoletos.find((b) => b.id === boletoId);
    if (!boleto) return;

    setUnmatchedBoletos((prev) => prev.filter((b) => b.id !== boletoId));
    setRecords((prev) =>
      prev.map((r) => {
        if (r.id !== recordId) return r;
        const sorted = sortAndLabelBoletos([...r.boletos, boleto]);
        return rebuildInvoiceDivergences({
          ...r,
          boletos: sorted,
        });
      }),
    );
    showToast('success', 'Boleto vinculado manualmente à Nota Fiscal.');
  }

  function handleUnlinkBoleto(recordId: string, boletoId: string) {
    let removedBoleto: BoletoItem | null = null;
    setRecords((prev) =>
      prev.map((r) => {
        if (r.id !== recordId) return r;
        removedBoleto = r.boletos.find((b) => b.id === boletoId) ?? null;
        const remaining = sortAndLabelBoletos(r.boletos.filter((b) => b.id !== boletoId));
        return rebuildInvoiceDivergences({
          ...r,
          boletos: remaining,
        });
      }),
    );
    if (removedBoleto) {
      setUnmatchedBoletos((prev) => [...prev, removedBoleto!]);
      showToast('info', 'Boleto desvinculado e disponível para novo pareamento.');
    }
  }

  function handleUpdateNotes(recordId: string, notes: string) {
    setRecords((prev) => prev.map((r) => (r.id === recordId ? { ...r, notes } : r)));
  }

  async function handleExportBoletos() {
    if (boletoFiles.length === 0) return;
    setIsExportingBoletos(true);
    try {
      await exportReorderedBoletosPdf(records, boletoFiles);
      showToast('success', 'PDF de boletos reordenados gerado e baixado com sucesso.');
    } catch {
      showToast('error', 'Falha ao gerar o PDF de boletos. Tente novamente.');
    } finally {
      setIsExportingBoletos(false);
    }
  }

  async function handleExportFinal() {
    setIsExportingFinal(true);
    try {
      await exportFinalInterleavedPdf(
        records,
        summary,
        {
          nf0202: nfFiles.nf0202?.rawBytes,
          nf0301: nfFiles.nf0301?.rawBytes,
        },
        boletoFiles,
      );
      showToast(
        'success',
        'Pacote final para impressão (Folha de Rosto + NFs + Boletos) baixado.',
      );
    } catch {
      showToast('error', 'Falha ao gerar o PDF final intercalado. Tente novamente.');
    } finally {
      setIsExportingFinal(false);
    }
  }

  const hasAnyFile = Object.keys(nfFiles).length > 0 || boletoFiles.length > 0;

  return (
    <div className="min-h-screen bg-surface text-on-surface font-body flex flex-col">
      <HeaderBar
        hasData={hasProcessed || hasAnyFile}
        onClearLoad={handleClearLoad}
      />

      <main
        className={`flex-1 w-full max-w-[1280px] mx-auto px-4 sm:px-6 py-6 sm:py-8 flex flex-col gap-8 ${
          hasProcessed ? 'pb-28' : 'pb-12'
        }`}
      >
        <FileUploadSection
          nfFiles={nfFiles}
          boletoFiles={boletoFiles}
          isProcessing={isProcessing}
          canProcess={canProcess}
          onNfFileSelected={handleNfFileSelected}
          onRemoveNfSlot={handleRemoveNfSlot}
          onBoletoFilesAdded={handleBoletoFilesAdded}
          onRemoveBoletoFile={handleRemoveBoletoFile}
          onClearBoletoFiles={handleClearBoletoFiles}
          onProcessLoad={handleProcessLoad}
        />

        {!hasProcessed ? (
          <section
            aria-label="Estado inicial aguardando arquivos"
            className="bg-surface-card border border-dashed border-outline-strong rounded-xl px-6 py-14 text-center flex flex-col items-center gap-3"
          >
            <div className="w-12 h-12 rounded-xl bg-primary-container text-on-primary-container flex items-center justify-center">
              <FileUp className="w-6 h-6" aria-hidden="true" />
            </div>
            <div className="flex flex-col gap-1 max-w-lg">
              <h2 className="font-headline text-[18px] leading-6 font-bold text-on-surface">
                Aguardando envio dos PDFs da rota para iniciar a auditoria
              </h2>
              <p className="font-body text-[14px] leading-5 text-on-surface-muted">
                Anexe os PDFs reais das Notas Fiscais (Empresa 0202 e opcional 0301) e um ou vários
                PDFs de Boletos na etapa 1 e clique em <strong>Processar e Auditar Carga</strong>.
                Todo o processamento ocorre localmente no seu navegador.
              </p>
            </div>
          </section>
        ) : (
          <>
            <ExecutiveSummarySection
              summary={summary}
              onLocateRecord={handleLocateRecord}
            />

            <AuditTableSection
              totalRecordsCount={records.length}
              filteredRecords={filteredRecords}
              summary={summary}
              activeFilter={activeFilter}
              searchQuery={searchQuery}
              highlightedRowId={highlightedRowId}
              onFilterChange={setActiveFilter}
              onSearchChange={setSearchQuery}
              onSelectRecord={(rec) => setSelectedRecordId(rec.id)}
              onViewRawText={(rec) => setRawTextRecordId(rec.id)}
            />
          </>
        )}
      </main>

      {hasProcessed && (
        <StickyExportBar
          summary={summary}
          isExportingBoletos={isExportingBoletos}
          isExportingFinal={isExportingFinal}
          onExportBoletos={handleExportBoletos}
          onExportFinal={handleExportFinal}
        />
      )}

      <InvoiceDetailDrawer
        record={selectedRecord}
        totalCount={records.length}
        unmatchedBoletos={unmatchedBoletos}
        onClose={() => setSelectedRecordId(null)}
        onMoveOrder={handleMoveOrder}
        onToggleCoverageDone={handleToggleCoverageDone}
        onLinkBoleto={handleLinkBoleto}
        onUnlinkBoleto={handleUnlinkBoleto}
        onUpdateNotes={handleUpdateNotes}
        onViewRawText={(rec) => setRawTextRecordId(rec.id)}
      />

      <RawTextModal
        record={rawTextRecord}
        onClose={() => setRawTextRecordId(null)}
      />

      {/* Non-blocking Toast Feedback */}
      {toast && (
        <div
          key={toast.id}
          role="status"
          aria-live="polite"
          className={`fixed right-4 sm:right-6 z-50 max-w-sm rounded-xl px-4 py-3 shadow-lg border flex items-start gap-2.5 ${
            hasProcessed ? 'bottom-24' : 'bottom-6'
          } ${
            toast.kind === 'success'
              ? 'bg-header-navy text-white border-success/40'
              : toast.kind === 'error'
                ? 'bg-error-container text-on-error-container border-error-border'
                : 'bg-header-navy text-white border-white/15'
          }`}
        >
          {toast.kind === 'success' ? (
            <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
          ) : toast.kind === 'error' ? (
            <AlertCircle className="w-5 h-5 text-error shrink-0 mt-0.5" aria-hidden="true" />
          ) : (
            <Info className="w-5 h-5 text-sky-400 shrink-0 mt-0.5" aria-hidden="true" />
          )}
          <p className="font-body text-[13px] leading-[18px] flex-1">{toast.message}</p>
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label="Fechar notificação"
            className="opacity-70 hover:opacity-100 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  );
}
