import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Copy,
  FileText,
  OctagonAlert,
  Truck,
} from 'lucide-react';
import { COMPANY_CONFIG, type AuditSummary, type InvoiceRecord } from '../types/audit';
import { getBoletoRequiredDuplicates } from '../utils/auditEngine';
import { formatCurrencyBRL, formatQuantity, formatWeightKg } from '../utils/formatters';

interface ExecutiveSummarySectionProps {
  summary: AuditSummary;
  onLocateRecord: (record: InvoiceRecord) => void;
}

export function ExecutiveSummarySection({
  summary,
  onLocateRecord,
}: ExecutiveSummarySectionProps) {
  const issueCount = summary.totalDivergenceIssues;
  const coveragePedidoList = summary.coverageRecords
    .map((r) => `${r.pedido} (NF ${r.nfNumber} - ${r.customerName})`)
    .join(', ');

  return (
    <section aria-labelledby="step-2-heading" className="flex flex-col gap-4">
      <h2
        id="step-2-heading"
        className="font-headline text-[22px] leading-7 tracking-[-0.3px] font-bold text-on-surface"
      >
        2. Resumo Executivo e Alertas da Carga
      </h2>

      {/* 4 KPI Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 items-stretch">
        {/* KPI 1: Total de Notas */}
        <article className="bg-surface-card border border-outline rounded-xl p-5 flex flex-col justify-between gap-2 h-full">
          <header className="flex items-center justify-between gap-2">
            <h3 className="font-label text-[12px] leading-4 font-semibold text-on-surface-muted">
              Total de Notas
            </h3>
            <FileText className="w-5 h-5 text-primary shrink-0" aria-hidden="true" />
          </header>
          <div className="flex flex-col gap-1">
            <p className="font-kpi text-[28px] leading-[34px] tracking-[-0.5px] font-bold text-on-surface tabular-nums">
              {summary.totalNfs} {summary.totalNfs === 1 ? 'NF' : 'NFs'}
            </p>
            <p className="font-body text-[13px] leading-[18px] text-on-surface-muted tabular-nums">
              {summary.count0202} Emp. 0202 • {summary.count0301} Emp. 0301
            </p>
          </div>
        </article>

        {/* KPI 2: Boletos Casados */}
        <article className="bg-surface-card border border-outline rounded-xl p-5 flex flex-col justify-between gap-2 h-full">
          <header className="flex items-center justify-between gap-2">
            <h3 className="font-label text-[12px] leading-4 font-semibold text-on-surface-muted">
              Boletos Casados
            </h3>
            <CheckCircle2 className="w-5 h-5 text-success shrink-0" aria-hidden="true" />
          </header>
          <div className="flex flex-col gap-1">
            <p className="font-kpi text-[28px] leading-[34px] tracking-[-0.5px] font-bold text-on-surface tabular-nums">
              {summary.pairedNfsCount} {summary.pairedNfsCount === 1 ? 'Par' : 'Pares'}
            </p>
            <p
              className={`font-body text-[13px] leading-[18px] tabular-nums ${
                summary.pairedPercentage === 100
                  ? 'text-on-success-container'
                  : 'text-on-warning-container'
              }`}
            >
              {summary.totalBillableNfs === 0
                ? 'Sem vendas com cobrança'
                : `${summary.pairedPercentage}% das vendas (${summary.totalBoletosCount} ${summary.totalBoletosCount === 1 ? 'título' : 'títulos'})`}
            </p>
          </div>
        </article>

        {/* KPI 3: Peso Bruto Total */}
        <article className="bg-surface-card border border-outline rounded-xl p-5 flex flex-col justify-between gap-2 h-full">
          <header className="flex items-center justify-between gap-2">
            <h3 className="font-label text-[12px] leading-4 font-semibold text-on-surface-muted">
              Peso Bruto Total
            </h3>
            <Truck className="w-5 h-5 text-primary shrink-0" aria-hidden="true" />
          </header>
          <div className="flex flex-col gap-1">
            <p className="font-kpi text-[28px] leading-[34px] tracking-[-0.5px] font-bold text-on-surface tabular-nums">
              {formatWeightKg(summary.totalWeightKg)}
            </p>
            <p className="font-body text-[13px] leading-[18px] text-on-surface-muted tabular-nums">
              {summary.totalVolumes} volumes • {formatCurrencyBRL(summary.totalValue)}
            </p>
          </div>
        </article>

        {/* KPI 4: Divergências */}
        <article className="bg-surface-card border border-outline rounded-xl p-5 flex flex-col justify-between gap-2 h-full">
          <header className="flex items-center justify-between gap-2">
            <h3 className="font-label text-[12px] leading-4 font-semibold text-on-surface-muted">
              Divergências
            </h3>
            {issueCount > 0 ? (
              <AlertCircle className="w-5 h-5 shrink-0 text-error" aria-hidden="true" />
            ) : (
              <CheckCircle2 className="w-5 h-5 text-success shrink-0" aria-hidden="true" />
            )}
          </header>
          <div className="flex flex-col gap-2">
            <div className="flex items-center gap-2">
              {issueCount > 0 ? (
                <span
                  role="status"
                  className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-error-container text-on-error-container font-label text-[14px] leading-5 font-semibold whitespace-nowrap tabular-nums"
                >
                  <AlertTriangle className="w-[17px] h-[17px] shrink-0" aria-hidden="true" />
                  <span>
                    {issueCount} {issueCount === 1 ? 'Divergência' : 'Divergências'}
                  </span>
                </span>
              ) : (
                <span
                  role="status"
                  className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-success-container text-on-success-container font-label text-[14px] leading-5 font-semibold whitespace-nowrap tabular-nums"
                >
                  <CheckCircle2 className="w-[17px] h-[17px] shrink-0" aria-hidden="true" />
                  <span>Carga Conferida</span>
                </span>
              )}
            </div>
            <p className="font-body text-[13px] leading-[18px] text-on-surface-muted tabular-nums">
              {issueCount === 0
                ? '100% dos CFOPs e títulos validados'
                : `${summary.divergenceRecords.length} NF(s) • ${summary.unmatchedBoletos.length} boleto(s) sem vínculo`}
            </p>
          </div>
        </article>
      </div>

      {/* Stacked Callout Banners */}
      <div className="flex flex-col gap-2.5">
        {/* Soft Amber Informational Panel: Conferência de Pagamento a Prazo — Notas Sem Boleto Anexo */}
        {summary.missingBoletoRecords.length > 0 && (
          <div
            role="status"
            className="bg-warning-container/70 border border-warning-border rounded-xl p-4 flex items-start gap-3"
          >
            <AlertCircle
              className="w-[22px] h-[22px] text-warning shrink-0 mt-0.5"
              aria-hidden="true"
            />
            <div className="flex flex-col gap-1.5 min-w-0 flex-1">
              <h3 className="font-title text-[15px] leading-5 font-semibold text-on-warning-container">
                Conferência de Pagamento a Prazo — Notas Sem Boleto Anexo (
                {summary.missingBoletoRecords.length}{' '}
                {summary.missingBoletoRecords.length === 1 ? 'nota' : 'notas'})
              </h3>
              <p className="font-body text-[13px] leading-[18px] text-on-warning-container">
                Verifique se o pagamento é via Depósito/Cheque ou se faltou baixar o boleto:
              </p>
              <ul className="flex flex-wrap gap-2 pt-0.5">
                {summary.missingBoletoRecords.map((rec) => {
                  const dueDates = getBoletoRequiredDuplicates(rec)
                    .map((d) => d.dueDate)
                    .filter(Boolean);
                  const dueDateText = dueDates.length > 0 ? dueDates.join(', ') : 'N/D';
                  return (
                    <li key={rec.id}>
                      <button
                        type="button"
                        onClick={() => onLocateRecord(rec)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-surface-card/90 border border-warning-border text-on-warning-container font-body text-[13px] leading-5 font-semibold hover:bg-surface-card hover:underline cursor-pointer text-left tabular-nums"
                      >
                        <span>
                          Pedido {rec.pedido} (NF {rec.nfNumber} — {rec.customerName} • Venc.{' '}
                          {dueDateText} • {formatCurrencyBRL(rec.value)})
                          {rec.boletos.length > 0 && dueDates.length > 1
                            ? ` • ${rec.boletos.length}/${dueDates.length} parc.`
                            : ''}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          </div>
        )}

        {/* Amber Warning Banner: Cobertura 0301 */}
        {summary.coverageRecords.length > 0 && (
          <div
            role="alert"
            className="bg-warning-container border border-warning-border rounded-xl p-4 flex items-start gap-3"
          >
            <Copy
              className="w-[22px] h-[22px] text-warning shrink-0 mt-0.5"
              aria-hidden="true"
            />
            <div className="flex flex-col gap-1.5 min-w-0 flex-1">
              <h3 className="font-title text-[15px] leading-5 font-semibold text-on-warning-container">
                Ação Obrigatória — Cópia para Cobertura (Empresa 0301 — {COMPANY_CONFIG['0301'].name} • CNPJ{' '}
                {COMPANY_CONFIG['0301'].cnpjFormatted})
              </h3>
              <div className="flex flex-wrap items-center gap-2 py-0.5">
                <span className="inline-flex items-center px-2.5 py-1 rounded-lg bg-surface-card/90 border border-warning-border font-label text-[13px] font-bold text-on-warning-container tabular-nums">
                  Água 20L: {formatQuantity(summary.coverageSummary.agua20lQuantity)} UN | Vasilhame PP:{' '}
                  {formatQuantity(summary.coverageSummary.vasilhamePpQuantity)} UN
                </span>
                {summary.coverageSummary.otherItems.map((other) => (
                  <span
                    key={`${other.code}-${other.description}`}
                    className="inline-flex items-center px-2.5 py-1 rounded-lg bg-surface-card/80 border border-warning-border font-label text-[12px] font-semibold text-on-warning-container tabular-nums"
                  >
                    {other.description}: {formatQuantity(other.quantity)} {other.unit}
                  </span>
                ))}
              </div>
              <p className="font-body text-[14px] leading-5 text-on-warning-container tabular-nums">
                Tirar cópia física dos pedidos{' '}
                <span className="sr-only">{coveragePedidoList}</span>
                {summary.coverageRecords.map((rec, index) => (
                  <span key={rec.id}>
                    {index > 0 && ', '}
                    <button
                      type="button"
                      onClick={() => onLocateRecord(rec)}
                      className="font-semibold underline decoration-warning/50 underline-offset-2 hover:decoration-warning cursor-pointer text-left"
                    >
                      {rec.pedido} (NF {rec.nfNumber} - {rec.customerName})
                    </button>
                    {rec.coverageCopyDone && (
                      <span className="ml-1.5 text-[12px] font-semibold text-on-success-container">
                        ✓ arquivada
                      </span>
                    )}
                  </span>
                ))}{' '}
                e arquivar na pasta de cobertura. A folha dedicada com a somatória para emissão da
                cobertura foi incluída no PDF consolidado (Página 2).
              </p>
            </div>
          </div>
        )}

        {/* Red Alert Banner OR Green All-Clear Banner */}
        {issueCount > 0 ? (
          <div
            role="alert"
            className="bg-error-container border border-error-border rounded-xl p-4 flex items-start gap-3"
          >
            <OctagonAlert
              className="w-[22px] h-[22px] text-error shrink-0 mt-0.5"
              aria-hidden="true"
            />
            <div className="flex flex-col gap-1.5 min-w-0">
              <h3 className="font-title text-[15px] leading-5 font-semibold text-on-error-container">
                Índice de Divergências Encontradas ({issueCount}{' '}
                {issueCount === 1 ? 'item' : 'itens'})
              </h3>
              <ul className="list-disc list-inside font-body text-[14px] leading-5 text-on-error-container tabular-nums flex flex-col gap-1">
                {summary.divergenceRecords.map((rec) => (
                  <li key={rec.id}>
                    <button
                      type="button"
                      onClick={() => onLocateRecord(rec)}
                      className="font-semibold underline decoration-error/40 underline-offset-2 hover:decoration-error cursor-pointer text-left"
                    >
                      Pedido {rec.pedido} (NF {rec.nfNumber})
                    </button>
                    : {rec.divergenceReasons.join(' • ')}
                  </li>
                ))}
                {summary.unmatchedBoletos.map((ub) => (
                  <li key={ub.id}>
                    <strong className="font-semibold">
                      Boleto sem NF vinculada (Doc. {ub.documentNumberRaw}
                      {ub.payerName ? ` — ${ub.payerName}` : ''})
                    </strong>
                    : Venc. {ub.dueDate} • {formatCurrencyBRL(ub.amount)} ({ub.sourceFileName} •
                    Pág. {ub.sourcePageIndex + 1})
                  </li>
                ))}
              </ul>
            </div>
          </div>
        ) : (
          <div
            role="status"
            className="bg-success-container border border-success-border rounded-xl p-4 flex items-center gap-3"
          >
            <CheckCircle2
              className="w-[22px] h-[22px] text-success shrink-0"
              aria-hidden="true"
            />
            <p className="font-title text-[14px] leading-5 font-semibold text-on-success-container">
              Nenhuma divergência encontrada — Carga 100% conferida
            </p>
          </div>
        )}
      </div>
    </section>
  );
}
