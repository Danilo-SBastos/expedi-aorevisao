import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Check,
  CheckCircle2,
  Code2,
  Copy,
  Link2,
  Receipt,
  Unlink,
  X,
} from 'lucide-react';
import { COMPANY_CONFIG, type BoletoItem, type InvoiceRecord } from '../types/audit';
import {
  getBoletoRequiredDuplicates,
  getExemptEmptyCfopLabel,
  isMissingBoletoRecord,
} from '../utils/auditEngine';
import { formatCurrencyBRL, formatOrderNumber, formatWeightKg } from '../utils/formatters';

interface InvoiceDetailDrawerProps {
  record: InvoiceRecord | null;
  totalCount: number;
  unmatchedBoletos: BoletoItem[];
  onClose: () => void;
  onMoveOrder: (recordId: string, direction: 'up' | 'down') => void;
  onToggleCoverageDone: (recordId: string) => void;
  onLinkBoleto: (recordId: string, boletoId: string) => void;
  onUnlinkBoleto: (recordId: string, boletoId: string) => void;
  onUpdateNotes: (recordId: string, notes: string) => void;
  onViewRawText: (record: InvoiceRecord) => void;
}

export function InvoiceDetailDrawer({
  record,
  totalCount,
  unmatchedBoletos,
  onClose,
  onMoveOrder,
  onToggleCoverageDone,
  onLinkBoleto,
  onUnlinkBoleto,
  onUpdateNotes,
  onViewRawText,
}: InvoiceDetailDrawerProps) {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState('');

  useEffect(() => {
    setNoteDraft(record?.notes ?? '');
  }, [record?.id, record?.notes]);

  useEffect(() => {
    if (!record) return;
    function handleEsc(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    document.addEventListener('keydown', handleEsc);
    return () => document.removeEventListener('keydown', handleEsc);
  }, [record, onClose]);

  if (!record) return null;

  function copyLinhaDigitavel(boleto: BoletoItem) {
    if (!boleto.linhaDigitavel) return;
    navigator.clipboard?.writeText(boleto.linhaDigitavel).catch(() => {});
    setCopiedId(boleto.id);
    window.setTimeout(() => setCopiedId(null), 1800);
  }

  const boletosTotal = record.boletos.reduce((sum, b) => sum + b.amount, 0);

  const uniqueNfSourceFiles = Array.from(new Set(record.sourcePages.map((p) => p.fileName)));

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-labelledby="drawer-title"
    >
      {/* Backdrop */}
      <div
        className="absolute inset-0 bg-header-navy/50 transition-opacity"
        onClick={onClose}
        aria-hidden="true"
      />

      {/* Slide-over Panel */}
      <aside className="relative w-full max-w-lg bg-surface-card h-full shadow-2xl border-l border-outline flex flex-col overflow-hidden">
        {/* Header */}
        <header className="px-6 py-4 bg-header-navy text-on-header-navy flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <p className="font-mono text-[12px] text-header-navy-muted tabular-nums truncate">
              Ordem {formatOrderNumber(record.orderIndex)} • Empresa {record.company} •{' '}
              {record.sourcePages.length}{' '}
              {record.sourcePages.length === 1 ? 'folha' : 'folhas'}
              {uniqueNfSourceFiles.length > 0 ? ` (${uniqueNfSourceFiles.join(', ')})` : ''}
            </p>
            <h2
              id="drawer-title"
              className="font-headline text-[18px] leading-6 font-bold truncate"
            >
              Pedido {record.pedido} — NF {record.nfNumber}
            </h2>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => onViewRawText(record)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/10 text-white hover:bg-white/20 font-label text-[12px] font-semibold transition-colors cursor-pointer"
            >
              <Code2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Ver Texto Bruto</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar painel de conferência"
              className="p-2 rounded-lg text-header-navy-muted hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" aria-hidden="true" />
            </button>
          </div>
        </header>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5 flex flex-col gap-5">
          {/* Route Order Reordering Controls */}
          <div className="flex items-center justify-between gap-3 p-3.5 rounded-lg bg-surface-subtle border border-outline">
            <div>
              <p className="font-label text-[12px] font-semibold text-on-surface-muted">
                Posição na sequência de impressão
              </p>
              <p className="font-mono text-[15px] font-semibold text-on-surface tabular-nums">
                {formatOrderNumber(record.orderIndex)} de {formatOrderNumber(totalCount)}
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={record.orderIndex <= 1}
                onClick={() => onMoveOrder(record.id, 'up')}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-outline-strong bg-surface-card text-on-surface font-label text-[12px] font-semibold hover:bg-surface disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
              >
                <ArrowUp className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Subir</span>
              </button>
              <button
                type="button"
                disabled={record.orderIndex >= totalCount}
                onClick={() => onMoveOrder(record.id, 'down')}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-outline-strong bg-surface-card text-on-surface font-label text-[12px] font-semibold hover:bg-surface disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
              >
                <ArrowDown className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Descer</span>
              </button>
            </div>
          </div>

          {/* Coverage Action Card (0301) */}
          {record.requiresCoverageCopy && (
            <div className="p-4 rounded-xl bg-warning-container border border-warning-border flex items-start justify-between gap-3">
              <div className="flex flex-col gap-1">
                <p className="font-title text-[14px] font-semibold text-on-warning-container">
                  Cópia Física de Cobertura (0301)
                </p>
                <p className="font-body text-[13px] text-on-warning-container">
                  Tirar cópia física do pedido {record.pedido} e arquivar na pasta de cobertura.
                </p>
              </div>
              <button
                type="button"
                onClick={() => onToggleCoverageDone(record.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-label text-[12px] font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  record.coverageCopyDone
                    ? 'bg-success text-white'
                    : 'bg-surface-card text-on-warning-container border border-warning-border hover:bg-warning-container'
                }`}
              >
                <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                <span>{record.coverageCopyDone ? 'Arquivada' : 'Marcar como feita'}</span>
              </button>
            </div>
          )}

          {/* Divergence Notices */}
          {record.divergenceReasons.length > 0 && (
            <div className="p-3.5 rounded-xl border bg-error-container border-error-border text-on-error-container flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <ul className="font-body text-[13px] leading-[18px] list-disc list-inside flex flex-col gap-1">
                {record.divergenceReasons.map((reason, i) => (
                  <li key={i}>{reason}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Emitter Official Fiscal Mirror */}
          <div className="flex flex-col gap-2">
            <h3 className="font-label text-[12px] font-semibold text-on-surface-muted">
              Emitente (Espelho Fiscal Oficial — Empresa {record.company})
            </h3>
            <div className="p-3.5 rounded-xl border border-outline bg-surface flex flex-col gap-1">
              <p className="font-title text-[13px] font-semibold text-on-surface">
                {COMPANY_CONFIG[record.company].name}
              </p>
              <p className="font-mono text-[11px] text-on-surface-muted tabular-nums">
                CNPJ: {COMPANY_CONFIG[record.company].cnpjFormatted} • IE:{' '}
                {COMPANY_CONFIG[record.company].inscricaoEstadual}
              </p>
              <p className="font-body text-[11px] text-on-surface-muted leading-4">
                {COMPANY_CONFIG[record.company].address}
              </p>
              <p className="font-mono text-[11px] text-on-surface-muted tabular-nums">
                Tel: {COMPANY_CONFIG[record.company].phone} • CRT:{' '}
                {COMPANY_CONFIG[record.company].crt}
              </p>
            </div>
          </div>

          {/* NF Details Grid */}
          <div className="flex flex-col gap-3">
            <h3 className="font-label text-[12px] font-semibold text-on-surface-muted">
              Dados Extraídos da DANFE
            </h3>
            <div className="grid grid-cols-2 gap-3 p-4 rounded-xl border border-outline bg-surface">
              <div className="col-span-2">
                <p className="text-[12px] text-on-surface-muted">Cliente / Destinatário</p>
                <p className="font-title text-[14px] font-semibold text-on-surface">
                  {record.customerName}
                </p>
                <p className="font-mono text-[12px] text-on-surface-muted tabular-nums">
                  CNPJ {record.customerCnpj} • {record.city}
                </p>
              </div>
              <div>
                <p className="text-[12px] text-on-surface-muted">CFOP / Operação</p>
                <p className="font-label text-[13px] font-semibold text-on-surface tabular-nums">
                  {record.cfop} • {record.operationLabel}
                </p>
                <p className="font-body text-[11px] text-on-surface-muted truncate">
                  {record.naturezaOperacao}
                </p>
              </div>
              <div>
                <p className="text-[12px] text-on-surface-muted">Emissão / Série</p>
                <p className="font-mono text-[13px] font-medium text-on-surface tabular-nums">
                  {record.issueDate} • Série {record.serie}
                </p>
              </div>
              <div>
                <p className="text-[12px] text-on-surface-muted">Valor Total da Nota</p>
                <p className="font-kpi text-[18px] font-bold text-on-surface tabular-nums">
                  {formatCurrencyBRL(record.value)}
                </p>
              </div>
              <div>
                <p className="text-[12px] text-on-surface-muted">Peso Bruto / Volumes</p>
                <p className="font-label text-[14px] font-semibold text-on-surface tabular-nums">
                  {formatWeightKg(record.grossWeightKg)} • {record.volumes} vol.
                </p>
              </div>
              {record.accessKey && (
                <div className="col-span-2 pt-2 border-t border-outline">
                  <p className="text-[11px] text-on-surface-muted">Chave de Acesso</p>
                  <p className="font-mono text-[11px] text-on-surface break-all tabular-nums">
                    {record.accessKey}
                  </p>
                </div>
              )}
            </div>
          </div>

          {/* Declared Duplicates from DANFE */}
          {record.declaredDuplicates.length > 0 && (
            <div className="flex flex-col gap-2">
              <h3 className="font-label text-[12px] font-semibold text-on-surface-muted">
                Duplicatas Declaradas na Fatura ({record.declaredDuplicates.length})
              </h3>
              <div className="flex flex-wrap gap-2">
                {record.declaredDuplicates.map((dup, idx) => (
                  <span
                    key={idx}
                    className="px-2.5 py-1 rounded-lg bg-surface-subtle border border-outline font-mono text-[12px] text-on-surface tabular-nums"
                  >
                    {dup.parcel} • {dup.dueDate} • {formatCurrencyBRL(dup.amount)}
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Paired Boletos List */}
          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-label text-[12px] font-semibold text-on-surface-muted">
                Boletos Pareados ({record.boletos.length})
              </h3>
              {record.boletos.length > 0 && (
                <span className="font-mono text-[12px] font-semibold text-on-success-container tabular-nums">
                  Soma: {formatCurrencyBRL(boletosTotal)}
                </span>
              )}
            </div>

            {record.boletos.length === 0 ? (
              <div
                className={`p-4 rounded-xl border text-center ${
                  isMissingBoletoRecord(record)
                    ? 'border-warning-border bg-warning-container/45'
                    : 'border-dashed border-outline-strong bg-surface'
                }`}
              >
                <p
                  className={`font-body text-[13px] ${
                    isMissingBoletoRecord(record)
                      ? 'text-on-warning-container font-medium'
                      : 'text-on-surface-muted'
                  }`}
                >
                  {record.isBonificacao
                    ? `Nota de ${record.operationLabel} (CFOP ${record.cfop || '5910'}) isenta de cobrança bancária — ${getExemptEmptyCfopLabel(record.cfop)}.`
                    : record.isBoletoExemptBh || record.paymentCondition === 'dispensado_bh'
                      ? 'OK • Boleto Dispensado (Rede BH) — cliente identificado pela rede Supermercados BH; não exige boleto na carga nem gera aviso.'
                      : record.paymentCondition === 'avista_d1'
                        ? `Sem Boleto (À Vista / Entrega D+1) — parcela declarada com vencimento até 1 dia após a emissão (${record.issueDate}). Não exige boleto bancário e não gera divergência.`
                        : getBoletoRequiredDuplicates(record).length > 0
                          ? 'Sem Boleto Anexo (Conferir: Depósito/Cheque ou Boleto Faltante) — parcela(s) com prazo ≥ 2 dias em FATURA/DUPLICATAS sem título localizado nos PDFs enviados. Verifique se o pagamento é via Depósito/Cheque ou se faltou baixar o boleto.'
                          : `${getExemptEmptyCfopLabel(record.cfop)} — CFOP ${record.cfop} (${record.operationLabel}) sem duplicata em FATURA/DUPLICATAS${record.paymentTermMatched ? ` (termo identificado: "${record.paymentTermMatched}")` : ''}. Operação padrão válida, sem divergência.`}
                </p>
              </div>
            ) : (
              <div className="flex flex-col gap-2.5">
                {record.boletos.map((boleto) => (
                  <div
                    key={boleto.id}
                    className="p-3.5 rounded-xl border border-success-border bg-success-container/60 flex flex-col gap-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 font-label text-[13px] font-semibold text-on-success-container tabular-nums">
                        <Receipt className="w-4 h-4" aria-hidden="true" />
                        Parcela {boleto.installmentLabel} • Venc. {boleto.dueDate}
                      </span>
                      <span className="font-mono text-[14px] font-semibold text-on-surface tabular-nums">
                        {formatCurrencyBRL(boleto.amount)}
                      </span>
                    </div>

                    <p className="font-mono text-[11px] text-on-surface-muted tabular-nums">
                      Doc: {boleto.documentNumberRaw} • {boleto.sourceFileName} (Pág.{' '}
                      {boleto.sourcePageIndex + 1})
                      {boleto.nossoNumero ? ` • Nosso Nº: ${boleto.nossoNumero}` : ''}
                    </p>

                    {boleto.linhaDigitavel && (
                      <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-success-border/70">
                        <span className="font-mono text-[11px] text-on-surface-muted truncate tabular-nums">
                          {boleto.linhaDigitavel}
                        </span>
                        <button
                          type="button"
                          onClick={() => copyLinhaDigitavel(boleto)}
                          className="inline-flex items-center gap-1 text-[12px] font-semibold text-primary hover:underline shrink-0 cursor-pointer"
                        >
                          {copiedId === boleto.id ? (
                            <>
                              <Check className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Copiado</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Copiar</span>
                            </>
                          )}
                        </button>
                      </div>
                    )}

                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={() => onUnlinkBoleto(record.id, boleto.id)}
                        className="inline-flex items-center gap-1 text-[12px] font-semibold text-on-surface-muted hover:text-error cursor-pointer"
                      >
                        <Unlink className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Desvincular</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Link an unmatched boleto manually */}
            {unmatchedBoletos.length > 0 && (
              <div className="flex flex-col gap-2 pt-2 border-t border-outline">
                <p className="font-label text-[12px] font-semibold text-on-surface-muted">
                  Vincular boleto disponível ({unmatchedBoletos.length})
                </p>
                {unmatchedBoletos.map((ub) => (
                  <div
                    key={ub.id}
                    className="flex items-center justify-between gap-2 p-2.5 rounded-lg border border-outline bg-surface"
                  >
                    <div className="min-w-0">
                      <p className="font-mono text-[12px] font-semibold text-on-surface truncate tabular-nums">
                        {formatCurrencyBRL(ub.amount)} • Venc. {ub.dueDate} • Doc.{' '}
                        {ub.documentNumberRaw}
                      </p>
                      <p className="font-body text-[12px] text-on-surface-muted truncate">
                        {ub.payerName ? `${ub.payerName} • ` : ''}
                        {ub.sourceFileName} (Pág. {ub.sourcePageIndex + 1})
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onLinkBoleto(record.id, ub.id)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-primary text-on-primary font-label text-[12px] font-semibold hover:bg-primary-hover shrink-0 cursor-pointer"
                    >
                      <Link2 className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Vincular</span>
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Notes */}
          <div className="flex flex-col gap-2">
            <label
              htmlFor="invoice-notes"
              className="font-label text-[12px] font-semibold text-on-surface-muted"
            >
              Observação da expedição
            </label>
            <textarea
              id="invoice-notes"
              rows={3}
              value={noteDraft}
              onChange={(e) => setNoteDraft(e.target.value)}
              onBlur={() => onUpdateNotes(record.id, noteDraft)}
              placeholder="Ex.: Entregar junto com canhoto assinado na doca..."
              className="w-full p-3 rounded-lg border border-outline-strong bg-surface font-body text-[13px] text-on-surface placeholder:text-on-surface-muted focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 resize-none"
            />
          </div>
        </div>
      </aside>
    </div>
  );
}
