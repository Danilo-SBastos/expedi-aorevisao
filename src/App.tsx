import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, FileUp, Info, ShieldCheck, X } from 'lucide-react';
import { AuditTableSection } from './components/AuditTableSection';
import { ExecutiveSummarySection } from './components/ExecutiveSummarySection';
import { FileUploadSection } from './components/FileUploadSection';
import { HeaderBar } from './components/HeaderBar';
import { InvoiceDetailDrawer } from './components/InvoiceDetailDrawer';
import { LgpdPrivacyModal } from './components/LgpdPrivacyModal';
import { RawTextModal } from './components/RawTextModal';
import { StickyExportBar } from './components/StickyExportBar';
import type {
  AuditFilter,
  BoletoItem,
  FileSlotKey,
  InvoiceRecord,
  UploadedPdfFile,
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
  inspectUploadedPdfFile,
  parseBoletoPdfFiles,
  parseInvoicePdfFiles,
  revokeAllDownloadUrls,
  yieldToMainThread,
} from './utils/pdfProcessor';

type ToastKind = 'success' | 'error' | 'info';

interface ToastState {
  id: number;
  kind: ToastKind;
  message: string;
}

const EMPTY_FILES_BY_SLOT: Record<FileSlotKey, UploadedPdfFile[]> = {
  nf0202: [],
  nf0301: [],
  boletos: [],
};

const SLOT_LABEL: Record<FileSlotKey, string> = {
  nf0202: 'Notas Fiscais 0202',
  nf0301: 'Notas Fiscais 0301',
  boletos: 'Boletos',
};

const ACTION_COOLDOWN_MS = 2000;

/** Validates %PDF- binary magic header (0x25 0x50 0x44 0x46 0x2D) before parsing */
function hasValidPdfMagicBytes(buffer: ArrayBuffer): boolean {
  if (buffer.byteLength < 5) return false;
  const header = new Uint8Array(buffer, 0, 5);
  return (
    header[0] === 0x25 &&
    header[1] === 0x50 &&
    header[2] === 0x44 &&
    header[3] === 0x46 &&
    header[4] === 0x2d
  );
}

export default function App() {
  // Zeroed initial state: no preloaded files or mock route data
  const [filesBySlot, setFilesBySlot] =
    useState<Record<FileSlotKey, UploadedPdfFile[]>>(EMPTY_FILES_BY_SLOT);
  const [records, setRecords] = useState<InvoiceRecord[]>([]);
  const [unmatchedBoletos, setUnmatchedBoletos] = useState<BoletoItem[]>([]);
  const [hasProcessed, setHasProcessed] = useState(false);

  const [activeFilter, setActiveFilter] = useState<AuditFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedRecordId, setSelectedRecordId] = useState<string | null>(null);
  const [rawTextRecordId, setRawTextRecordId] = useState<string | null>(null);
  const [highlightedRowId, setHighlightedRowId] = useState<string | null>(null);

  const [isProcessing, setIsProcessing] = useState(false);
  const [isAddingFiles, setIsAddingFiles] = useState(false);
  const [processingStatus, setProcessingStatus] = useState<string | null>(null);
  const [isProcessCooldown, setIsProcessCooldown] = useState(false);
  const [isExportingBoletos, setIsExportingBoletos] = useState(false);
  const [isExportingFinal, setIsExportingFinal] = useState(false);
  const [isExportCooldown, setIsExportCooldown] = useState(false);
  const [honeypotValue, setHoneypotValue] = useState('');
  const [isPrivacyModalOpen, setIsPrivacyModalOpen] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);

  const toastTimerRef = useRef<number | null>(null);
  const processCooldownRef = useRef(false);
  const processCooldownTimerRef = useRef<number | null>(null);
  const exportCooldownRef = useRef(false);
  const exportCooldownTimerRef = useRef<number | null>(null);

  const showToast = useCallback((kind: ToastKind, message: string) => {
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
    }
    setToast({ id: Date.now(), kind, message });
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
    }, 4200);
  }, []);

  const triggerProcessCooldown = useCallback(() => {
    processCooldownRef.current = true;
    setIsProcessCooldown(true);
    if (processCooldownTimerRef.current) {
      window.clearTimeout(processCooldownTimerRef.current);
    }
    processCooldownTimerRef.current = window.setTimeout(() => {
      processCooldownRef.current = false;
      setIsProcessCooldown(false);
    }, ACTION_COOLDOWN_MS);
  }, []);

  const triggerExportCooldown = useCallback(() => {
    exportCooldownRef.current = true;
    setIsExportCooldown(true);
    if (exportCooldownTimerRef.current) {
      window.clearTimeout(exportCooldownTimerRef.current);
    }
    exportCooldownTimerRef.current = window.setTimeout(() => {
      exportCooldownRef.current = false;
      setIsExportCooldown(false);
    }, ACTION_COOLDOWN_MS);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      if (processCooldownTimerRef.current) window.clearTimeout(processCooldownTimerRef.current);
      if (exportCooldownTimerRef.current) window.clearTimeout(exportCooldownTimerRef.current);
      revokeAllDownloadUrls();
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

  const canProcess =
    (filesBySlot.nf0202.length > 0 || filesBySlot.nf0301.length > 0) &&
    filesBySlot.boletos.length > 0;

  const resetAuditResults = useCallback(() => {
    revokeAllDownloadUrls();
    setHasProcessed(false);
    setRecords([]);
    setUnmatchedBoletos([]);
    setSelectedRecordId(null);
    setRawTextRecordId(null);
  }, []);

  async function handleSlotFilesAdded(slot: FileSlotKey, selectedFiles: File[]) {
    if (honeypotValue.trim().length > 0) return;

    const existingFiles = filesBySlot[slot];
    const existingKeys = new Set(existingFiles.map((f) => `${f.fileName}::${f.fileSizeBytes}`));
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
        showToast('info', `Arquivo(s) já carregado(s) em ${SLOT_LABEL[slot]}.`);
      }
      return;
    }

    const uploadedAt = new Intl.DateTimeFormat('pt-BR', {
      dateStyle: 'short',
      timeStyle: 'short',
    }).format(new Date());

    const addedEntries: UploadedPdfFile[] = [];
    let failedCount = 0;
    let invalidSignatureCount = 0;

    setIsAddingFiles(true);
    try {
      for (let i = 0; i < uniqueIncoming.length; i += 1) {
        const file = uniqueIncoming[i];
        if (uniqueIncoming.length > 3) {
          setProcessingStatus(
            `Validando ${SLOT_LABEL[slot]} (${i + 1}/${uniqueIncoming.length})...`,
          );
        }

        if (file.size <= 0) {
          invalidSignatureCount += 1;
          continue;
        }

        try {
          const rawBytes = await file.arrayBuffer();
          if (!hasValidPdfMagicBytes(rawBytes)) {
            invalidSignatureCount += 1;
            continue;
          }

          const { pageCount, detectedItemCount } = await inspectUploadedPdfFile(rawBytes, slot);
          addedEntries.push({
            id: `${slot}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
            slot,
            fileName: file.name,
            fileSizeBytes: file.size,
            pageCount,
            detectedItemCount,
            rawBytes,
            uploadedAt,
          });
        } catch {
          failedCount += 1;
        }

        if ((i + 1) % 3 === 0 || i === uniqueIncoming.length - 1) {
          await yieldToMainThread();
        }
      }
    } finally {
      setIsAddingFiles(false);
      setProcessingStatus(null);
    }

    if (addedEntries.length > 0) {
      setFilesBySlot((prev) => ({
        ...prev,
        [slot]: [...prev[slot], ...addedEntries],
      }));
      resetAuditResults();

      const totalItemsAdded = addedEntries.reduce((sum, f) => sum + f.detectedItemCount, 0);
      const itemLabel =
        slot === 'boletos'
          ? totalItemsAdded === 1
            ? 'página'
            : 'páginas'
          : totalItemsAdded === 1
            ? 'nota identificada'
            : 'notas identificadas';

      showToast(
        'success',
        `${SLOT_LABEL[slot]}: ${addedEntries.length} ${
          addedEntries.length === 1 ? 'arquivo adicionado' : 'arquivos adicionados'
        } (${totalItemsAdded} ${itemLabel})${
          duplicateCount > 0 ? ` • ${duplicateCount} duplicado(s) ignorado(s)` : ''
        }${
          invalidSignatureCount > 0
            ? ` • ${invalidSignatureCount} arquivo(s) rejeitado(s) (assinatura %PDF- inválida)`
            : ''
        }.`,
      );
    } else if (invalidSignatureCount > 0) {
      showToast(
        'error',
        `Arquivo rejeitado em ${SLOT_LABEL[slot]}: verifique se é um PDF autêntico (assinatura %PDF-).`,
      );
    } else if (failedCount > 0) {
      showToast(
        'error',
        `Não foi possível ler os PDFs selecionados em ${SLOT_LABEL[slot]}. Verifique se não possuem senha.`,
      );
    }
  }

  function handleRemoveSlotFile(slot: FileSlotKey, fileId: string) {
    setFilesBySlot((prev) => ({
      ...prev,
      [slot]: prev[slot].filter((f) => f.id !== fileId),
    }));
    resetAuditResults();
    showToast('info', `Arquivo removido de ${SLOT_LABEL[slot]}.`);
  }

  function handleClearSlot(slot: FileSlotKey) {
    setFilesBySlot((prev) => ({
      ...prev,
      [slot]: [],
    }));
    resetAuditResults();
    showToast('info', `Lista de ${SLOT_LABEL[slot]} limpa.`);
  }

  const handleClearLoad = useCallback(() => {
    revokeAllDownloadUrls();
    setFilesBySlot(EMPTY_FILES_BY_SLOT);
    setRecords([]);
    setUnmatchedBoletos([]);
    setHasProcessed(false);
    setSelectedRecordId(null);
    setRawTextRecordId(null);
    setHighlightedRowId(null);
    setActiveFilter('all');
    setSearchQuery('');
    showToast('info', 'Carga limpa. Memória liberada e aguardando novos PDFs da rota.');
  }, [showToast]);

  async function handleProcessLoad() {
    if (honeypotValue.trim().length > 0) return;
    if (!canProcess || isProcessing || isAddingFiles || processCooldownRef.current) return;

    revokeAllDownloadUrls();
    setRecords([]);
    setUnmatchedBoletos([]);
    setSelectedRecordId(null);
    setRawTextRecordId(null);
    setIsProcessing(true);
    setProcessingStatus('Lendo arquivos e cruzando notas/boletos...');

    try {
      const parsed0202 = await parseInvoicePdfFiles(
        filesBySlot.nf0202,
        'nf0202',
        (cur, tot) => setProcessingStatus(`Lendo NFs 0202 (${cur}/${tot})...`),
      );

      const parsed0301 = await parseInvoicePdfFiles(
        filesBySlot.nf0301,
        'nf0301',
        (cur, tot) => setProcessingStatus(`Lendo NFs 0301 (${cur}/${tot})...`),
      );

      const allBoletosPool = await parseBoletoPdfFiles(filesBySlot.boletos, (cur, tot) =>
        setProcessingStatus(`Lendo boletos (${cur}/${tot})...`),
      );

      setProcessingStatus('Cruzando notas fiscais e boletos...');
      await yieldToMainThread();

      const combinedInvoices = [...parsed0202, ...parsed0301];
      const { pairedInvoices, unmatchedBoletos: leftover } = pairInvoicesWithBoletos(
        combinedInvoices,
        allBoletosPool,
      );

      setRecords(pairedInvoices);
      setUnmatchedBoletos(leftover);
      setHasProcessed(true);
      setActiveFilter('all');
      setSearchQuery('');

      const totalNfFiles = filesBySlot.nf0202.length + filesBySlot.nf0301.length;
      showToast(
        'success',
        `Auditoria concluída: ${pairedInvoices.length} ${
          pairedInvoices.length === 1 ? 'NF' : 'NFs'
        } (${totalNfFiles} ${totalNfFiles === 1 ? 'arquivo' : 'arquivos'}) e ${
          allBoletosPool.length
        } ${allBoletosPool.length === 1 ? 'boleto' : 'boletos'} (${filesBySlot.boletos.length} ${
          filesBySlot.boletos.length === 1 ? 'arquivo' : 'arquivos'
        }).`,
      );
    } catch {
      showToast(
        'error',
        'Erro ao extrair dados dos PDFs. Verifique se os arquivos correspondem a DANFEs e boletos válidos.',
      );
    } finally {
      setIsProcessing(false);
      setProcessingStatus(null);
      triggerProcessCooldown();
    }
  }

  const handleSelectRecord = useCallback((rec: InvoiceRecord) => {
    setSelectedRecordId(rec.id);
  }, []);

  const handleViewRawText = useCallback((rec: InvoiceRecord) => {
    setRawTextRecordId(rec.id);
  }, []);

  const handleLocateRecord = useCallback((record: InvoiceRecord) => {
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
  }, []);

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
    if (honeypotValue.trim().length > 0) return;
    if (
      filesBySlot.boletos.length === 0 ||
      isExportingBoletos ||
      isExportingFinal ||
      exportCooldownRef.current
    ) {
      return;
    }

    setIsExportingBoletos(true);
    try {
      await exportReorderedBoletosPdf(records, filesBySlot.boletos);
      showToast('success', 'PDF de boletos reordenados gerado e baixado com sucesso.');
    } catch {
      showToast('error', 'Falha ao gerar o PDF de boletos. Tente novamente.');
    } finally {
      setIsExportingBoletos(false);
      triggerExportCooldown();
    }
  }

  async function handleExportFinal() {
    if (honeypotValue.trim().length > 0) return;
    if (isExportingFinal || isExportingBoletos || exportCooldownRef.current) {
      return;
    }

    setIsExportingFinal(true);
    try {
      const allUploadedFiles = [
        ...filesBySlot.nf0202,
        ...filesBySlot.nf0301,
        ...filesBySlot.boletos,
      ];
      await exportFinalInterleavedPdf(records, summary, allUploadedFiles);
      showToast(
        'success',
        'Pacote final para impressão (Folha de Rosto + NFs + Boletos) baixado.',
      );
    } catch {
      showToast('error', 'Falha ao gerar o PDF final intercalado. Tente novamente.');
    } finally {
      setIsExportingFinal(false);
      triggerExportCooldown();
    }
  }

  const hasAnyFile =
    filesBySlot.nf0202.length > 0 ||
    filesBySlot.nf0301.length > 0 ||
    filesBySlot.boletos.length > 0;

  return (
    <div className="min-h-screen bg-surface text-on-surface font-body flex flex-col">
      <HeaderBar
        hasData={hasProcessed || hasAnyFile}
        onClearLoad={handleClearLoad}
      />

      <main className="flex-1 w-full max-w-[1280px] mx-auto px-4 sm:px-6 pt-8 sm:pt-10 pb-6 flex flex-col gap-10">
        <FileUploadSection
          filesBySlot={filesBySlot}
          isProcessing={isProcessing}
          isAddingFiles={isAddingFiles}
          processingStatus={processingStatus}
          isProcessCooldown={isProcessCooldown}
          canProcess={canProcess}
          honeypotValue={honeypotValue}
          onHoneypotChange={setHoneypotValue}
          onSlotFilesAdded={handleSlotFilesAdded}
          onRemoveSlotFile={handleRemoveSlotFile}
          onClearSlot={handleClearSlot}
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
                Anexe um ou vários PDFs reais das Notas Fiscais (Empresa 0202 e opcional 0301) e
                dos Boletos na etapa 1 e clique em <strong>Processar e Auditar Carga</strong>. Todo
                o processamento ocorre localmente no seu navegador.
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
              onSelectRecord={handleSelectRecord}
              onViewRawText={handleViewRawText}
            />
          </>
        )}
      </main>

      {/* Discreet LGPD Privacy & Local Security Footer */}
      <div
        className={`w-full max-w-[1280px] mx-auto px-4 sm:px-6 pt-2 flex flex-wrap items-center justify-between gap-2 text-[12px] text-on-surface-muted ${
          hasProcessed ? 'pb-24' : 'pb-8'
        }`}
      >
        <span className="font-body">
          Processamento 100% local em memória RAM • Zero envio externo de dados fiscais
        </span>
        <button
          type="button"
          onClick={() => setIsPrivacyModalOpen(true)}
          className="inline-flex items-center gap-1.5 font-label text-[12px] font-semibold text-on-surface-muted hover:text-primary hover:underline cursor-pointer transition-colors"
        >
          <ShieldCheck className="w-3.5 h-3.5 text-success" aria-hidden="true" />
          <span>Privacidade &amp; Segurança Local (LGPD)</span>
        </button>
      </div>

      {hasProcessed && (
        <StickyExportBar
          summary={summary}
          isExportingBoletos={isExportingBoletos}
          isExportingFinal={isExportingFinal}
          isExportCooldown={isExportCooldown}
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

      <LgpdPrivacyModal
        open={isPrivacyModalOpen}
        onClose={() => setIsPrivacyModalOpen(false)}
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
