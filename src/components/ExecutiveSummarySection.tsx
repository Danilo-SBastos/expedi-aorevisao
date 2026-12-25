import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  FileSpreadsheet,
  FileText,
  OctagonAlert,
  Truck,
} from 'lucide-react';
import type { AuditSummary, InvoiceRecord } from '../types/audit';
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

  return (
    <section aria-labelledby="step-2-heading" className="flex flex-col gap-6 pt-2">
      <h2
        id="step-2-heading"
        className="font-headline text-[22px] leading-7 tracking-[-0.3px] font-bold text-on-surface"
      >
        2. Resumo Executivo e Alertas da Carga
      </h2>

      {/* 4 KPI Summary Cards with generous breathing room */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5 items-stretch">
        {/* KPI 1: Total de Notas */}
        <article className="bg-surface-card border border-outline rounded-xl p-5 flex flex-col justify-between gap-2.5 h-full">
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
        <article className="bg-surface-card border border-outline rounded-xl p-5 flex flex-col justify-between gap-2.5 h-full">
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
        <article className="bg-surface-card border border-outline rounded-xl p-5 flex flex-col justify-between gap-2.5 h-full">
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
        <article className="bg-surface-card border border-outline rounded-xl p-5 flex flex-col justify-between gap-2.5 h-full">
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

      {/* Stacked Cards with Clear Soft Color Hierarchy */}
      <div className="flex flex-col gap-5">
        {/* Card 0301: Soft Blue/Clean Coverage Summary */}
        {summary.coverageRecords.length > 0 && (
          <div
            role="status"
            className="bg-primary-container border border-primary/25 rounded-xl p-5 sm:p-6 flex flex-col gap-4"
          >
            <div className="flex items-center gap-2.5">
              <FileSpreadsheet className="w-5 h-5 text-primary shrink-0" aria-hidden="true" />
              <h3 className="font-title text-[16px] leading-5 font-bold text-on-primary-container">
                Cobertura Empresa 0301 (Distribuidora Igarapé)
              </h3>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="bg-surface-card border border-primary/15 rounded-xl px-5 py-4 flex items-center justify-center sm:justify-start">
                <span className="font-kpi text-[22px] sm:text-[24px] leading-7 font-bold text-on-primary-container tabular-nums">
                  Água 20L: {formatQuantity(summary.coverageSummary.agua20lQuantity)} UN
                </span>
              </div>

              <div className="bg-surface-card border border-primary/15 rounded-xl px-5 py-4 flex items-center justify-center sm:justify-start">
                <span className="font-kpi text-[22px] sm:text-[24px] leading-7 font-bold text-on-primary-container tabular-nums">
                  Vasilhame PP: {formatQuantity(summary.coverageSummary.vasilhamePpQuantity)} UN
                </span>
              </div>
            </div>

            {summary.coverageSummary.otherItems.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {summary.coverageSummary.otherItems.map((other) => (
                  <span
                    key={`${other.code}-${other.description}`}
                    className="inline-flex items-center px-3 py-1 rounded-lg bg-surface-card border border-primary/15 font-label text-[12px] font-semibold text-on-primary-container tabular-nums"
                  >
                    {other.description}: {formatQuantity(other.quantity)} {other.unit}
                  </span>
                ))}
              </div>
            )}

            <p className="font-body text-[13px] leading-5 text-on-primary-container/90">
              Folha de somatória pronta na Página 2 do PDF consolidado.
            </p>
          </div>
        )}

        {/* Soft Amber Panel: Conferir Pagamento a Prazo (Sem Boleto Anexo) — 1 clean row per item */}
        {summary.missingBoletoRecords.length > 0 && (
          <div
            role="status"
            className="bg-warning-container/80 border border-warning-border rounded-xl p-5 sm:p-6 flex flex-col gap-3"
          >
            <div className="flex items-start gap-2.5">
              <AlertCircle
                className="w-5 h-5 text-warning shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <div className="flex flex-col gap-0.5">
                <h3 className="font-title text-[16px] leading-5 font-bold text-on-warning-container">
                  Conferir Pagamento a Prazo (Sem Boleto Anexo)
                </h3>
                <p className="font-body text-[13px] leading-[18px] text-on-warning-container/90">
                  Confirmar se é Depósito/Cheque ou se faltou baixar o boleto:
                </p>
              </div>
            </div>

            <ul className="bg-surface-card/90 border border-warning-border/80 rounded-lg divide-y divide-warning-border/60 overflow-hidden">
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
                      className="w-full px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-1 sm:gap-4 text-left hover:bg-warning-container/40 transition-colors cursor-pointer"
                    >
                      <span className="font-body text-[14px] leading-5 text-on-surface flex flex-wrap items-center gap-x-2 gap-y-0.5 min-w-0">
                        <strong className="font-semibold text-on-warning-container tabular-nums whitespace-nowrap">
                          Pedido {rec.pedido} (NF {rec.nfNumber})
                        </strong>
                        <span className="text-on-surface-muted hidden sm:inline" aria-hidden="true">
                          —
                        </span>
                        <span className="font-medium truncate">{rec.customerName}</span>
                      </span>
                      <span className="font-mono text-[13px] leading-5 font-semibold text-on-warning-container tabular-nums whitespace-nowrap shrink-0">
                        Venc. {dueDateText} • {formatCurrencyBRL(rec.value)}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        {/* Red Alert Banner (ONLY real serious errors) OR Soft Green All-Clear Banner */}
        {issueCount > 0 ? (
          <div
            role="alert"
            className="bg-error-container border border-error-border rounded-xl p-5 sm:p-6 flex items-start gap-3"
          >
            <OctagonAlert
              className="w-5 h-5 text-error shrink-0 mt-0.5"
              aria-hidden="true"
            />
            <div className="flex flex-col gap-2 min-w-0 flex-1">
              <h3 className="font-title text-[16px] leading-5 font-bold text-on-error-container">
                Índice de Divergências Encontradas ({issueCount}{' '}
                {issueCount === 1 ? 'item' : 'itens'})
              </h3>
              <ul className="flex flex-col gap-1.5 font-body text-[14px] leading-5 text-on-error-container tabular-nums">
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
            className="bg-success-container border border-success-border rounded-xl px-5 py-4 flex items-center gap-3"
          >
            <CheckCircle2
              className="w-5 h-5 text-success shrink-0"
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
