import { memo, useMemo } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Code2,
  Copy,
  Receipt,
  Search,
  X,
} from 'lucide-react';
import type { AuditFilter, AuditSummary, InvoiceRecord } from '../types/audit';
import {
  getBoletoRequiredDuplicates,
  getExemptEmptyCfopLabel,
  isMissingBoletoRecord,
} from '../utils/auditEngine';
import { formatCurrencyBRL, formatOrderNumber } from '../utils/formatters';

interface AuditTableSectionProps {
  totalRecordsCount: number;
  filteredRecords: InvoiceRecord[];
  summary: AuditSummary;
  activeFilter: AuditFilter;
  searchQuery: string;
  highlightedRowId: string | null;
  onFilterChange: (filter: AuditFilter) => void;
  onSearchChange: (query: string) => void;
  onSelectRecord: (record: InvoiceRecord) => void;
  onViewRawText: (record: InvoiceRecord) => void;
}

export const AuditTableSection = memo(function AuditTableSection({
  totalRecordsCount,
  filteredRecords,
  summary,
  activeFilter,
  searchQuery,
  highlightedRowId,
  onFilterChange,
  onSearchChange,
  onSelectRecord,
  onViewRawText,
}: AuditTableSectionProps) {
  const filterTabs = useMemo<Array<{ id: AuditFilter; label: string; count: number }>>(
    () => [
      { id: 'all', label: 'Todas', count: summary.filterCounts.all },
      { id: 'with-boleto', label: 'Com Boleto', count: summary.filterCounts.withBoleto },
      { id: 'no-boleto', label: 'Sem Boleto (À Vista / BON / BH)', count: summary.filterCounts.noBoleto },
      { id: 'missing-boleto', label: 'Sem Boleto Anexo', count: summary.filterCounts.missingBoleto },
      { id: 'cobertura', label: 'Cobertura 0301', count: summary.filterCounts.cobertura },
      { id: 'divergencia', label: 'Divergências', count: summary.filterCounts.divergencia },
    ],
    [summary.filterCounts],
  );

  return (
    <section aria-labelledby="step-3-heading" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2
          id="step-3-heading"
          className="font-headline text-[22px] leading-7 tracking-[-0.3px] font-bold text-on-surface"
        >
          3. Conferência Detalhada na Ordem da Rota
        </h2>
        <span className="font-body text-[13px] leading-[18px] text-on-surface-muted tabular-nums">
          Exibindo {filteredRecords.length} de {totalRecordsCount} registros da rota
        </span>
      </div>

      {/* Data Table Container */}
      <div className="bg-surface-card border border-outline rounded-xl overflow-hidden">
        {/* Table Toolbar: Filter Buttons + Search */}
        <div className="p-4 border-b border-outline flex flex-wrap items-center justify-between gap-3 bg-surface-card">
          <div
            className="flex flex-wrap items-center gap-2"
            role="group"
            aria-label="Filtros rápidos da carga"
          >
            {filterTabs.map((tab) => {
              const isActive = activeFilter === tab.id;
              const isConferencePill = tab.id === 'missing-boleto' && tab.count > 0;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => onFilterChange(tab.id)}
                  className={`px-3.5 py-1.5 rounded-full font-label text-[12px] leading-4 font-semibold transition-colors duration-150 whitespace-nowrap shrink-0 tabular-nums cursor-pointer min-h-[34px] ${
                    isActive
                      ? isConferencePill
                        ? 'bg-warning text-white'
                        : 'bg-primary text-on-primary'
                      : isConferencePill
                        ? 'bg-warning-container/80 text-on-warning-container border border-warning-border hover:bg-warning-container'
                        : 'bg-surface-subtle text-on-surface-muted hover:text-on-surface hover:bg-outline/70'
                  }`}
                >
                  {tab.label} ({tab.count})
                </button>
              );
            })}
          </div>

          <div className="relative w-full sm:w-80">
            <Search
              className="w-[18px] h-[18px] text-on-surface-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Buscar por Pedido, NF, CNPJ ou Cliente..."
              aria-label="Buscar por Pedido, NF, CNPJ ou Cliente"
              className="w-full pl-9 pr-8 py-2 rounded-lg border border-outline-strong bg-surface font-body text-[13px] leading-[18px] text-on-surface placeholder:text-on-surface-muted focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => onSearchChange('')}
                aria-label="Limpar busca"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-on-surface-muted hover:text-on-surface cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>

        {/* Table Content */}
        {filteredRecords.length === 0 ? (
          <div className="px-6 py-12 text-center flex flex-col items-center gap-2">
            <p className="font-body text-[14px] text-on-surface-muted">
              Nenhum pedido ou nota fiscal encontrado para o filtro atual.
            </p>
            <button
              type="button"
              onClick={() => {
                onFilterChange('all');
                onSearchChange('');
              }}
              className="font-label text-[13px] font-semibold text-primary hover:underline cursor-pointer"
            >
              Limpar filtros e busca
            </button>
          </div>
        ) : (
          <div className="w-full overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead className="bg-surface-subtle border-b border-outline">
                <tr>
                  <th scope="col" className="px-3 py-3 text-left whitespace-nowrap">
                    <span className="font-label text-[12px] leading-4 font-semibold text-on-surface-muted">
                      Ordem
                    </span>
                  </th>
                  <th scope="col" className="px-3 py-3 text-left whitespace-nowrap">
                    <span className="font-label text-[12px] leading-4 font-semibold text-on-surface-muted">
                      Empresa
                    </span>
                  </th>
                  <th scope="col" className="px-3 py-3 text-left whitespace-nowrap">
                    <span className="font-label text-[12px] leading-4 font-semibold text-on-surface-muted">
                      Pedido
                    </span>
                  </th>
                  <th scope="col" className="px-3 py-3 text-left whitespace-nowrap">
                    <span className="font-label text-[12px] leading-4 font-semibold text-on-surface-muted">
                      Nota Fiscal
                    </span>
                  </th>
                  <th scope="col" className="px-3 py-3 text-left min-w-[200px]">
                    <span className="font-label text-[12px] leading-4 font-semibold text-on-surface-muted">
                      Cliente / Destinatário
                    </span>
                  </th>
                  <th scope="col" className="px-3 py-3 text-left whitespace-nowrap">
                    <span className="font-label text-[12px] leading-4 font-semibold text-on-surface-muted">
                      CFOP / Operação
                    </span>
                  </th>
                  <th scope="col" className="px-3 py-3 text-right whitespace-nowrap">
                    <span className="font-label text-[12px] leading-4 font-semibold text-on-surface-muted">
                      Valor NF
                    </span>
                  </th>
                  <th scope="col" className="px-3 py-3 text-left">
                    <span className="font-label text-[12px] leading-4 font-semibold text-on-surface-muted">
                      Boleto(s) Pareado(s)
                    </span>
                  </th>
                  <th scope="col" className="px-3 py-3 text-left whitespace-nowrap">
                    <span className="font-label text-[12px] leading-4 font-semibold text-on-surface-muted">
                      Status
                    </span>
                  </th>
                  <th scope="col" className="px-3 py-3 text-right whitespace-nowrap">
                    <span className="font-label text-[12px] leading-4 font-semibold text-on-surface-muted">
                      Inspeção
                    </span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-outline">
                {filteredRecords.map((rec) => {
                  const isHighlighted = highlightedRowId === rec.id;
                  const rowBg =
                    rec.status === 'divergencia'
                      ? 'bg-error-container/25 hover:bg-error-container/40'
                      : rec.requiresCoverageCopy
                        ? 'bg-warning-container/30 hover:bg-warning-container/50'
                        : isMissingBoletoRecord(rec)
                          ? 'bg-warning-container/15 hover:bg-warning-container/30'
                          : 'hover:bg-surface';

                  return (
                    <tr
                      key={rec.id}
                      id={`audit-row-${rec.id}`}
                      tabIndex={0}
                      onClick={() => onSelectRecord(rec)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          onSelectRecord(rec);
                        }
                      }}
                      className={`transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary ${rowBg} ${
                        isHighlighted ? 'animate-row-flash ring-2 ring-inset ring-primary/60' : ''
                      }`}
                    >
                      <td className="px-3 py-3 whitespace-nowrap">
                        <span className="font-mono text-[13px] font-semibold text-on-surface-muted tabular-nums">
                          {formatOrderNumber(rec.orderIndex)}
                        </span>
                      </td>

                      <td className="px-3 py-3 whitespace-nowrap">
                        {rec.company === '0301' || rec.requiresCoverageCopy ? (
                          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-warning-container text-on-warning-container font-label text-[12px] font-semibold tabular-nums whitespace-nowrap">
                            0301 • Cópia Cobertura
                          </span>
                        ) : (
                          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-primary-container text-on-primary-container font-label text-[12px] font-semibold tabular-nums whitespace-nowrap">
                            0202
                          </span>
                        )}
                      </td>

                      <td className="px-3 py-3 whitespace-nowrap">
                        <span className="font-mono text-[13px] font-semibold text-on-surface tabular-nums">
                          {rec.pedido}
                        </span>
                      </td>

                      <td className="px-3 py-3 whitespace-nowrap">
                        <div className="flex flex-col">
                          <span className="font-mono text-[13px] font-medium text-on-surface-muted tabular-nums">
                            {rec.nfNumber}
                          </span>
                          {rec.sourcePageIndices.length > 1 && (
                            <span className="font-body text-[11px] text-on-surface-muted tabular-nums">
                              {rec.sourcePageIndices.length} folhas
                            </span>
                          )}
                        </div>
                      </td>

                      <td className="px-3 py-3">
                        <span className="font-label text-[14px] leading-5 font-semibold text-on-surface">
                          {rec.customerName}
                        </span>
                      </td>

                      <td className="px-3 py-3 whitespace-nowrap">
                        <span
                          className={`font-label text-[13px] leading-[18px] tabular-nums ${
                            !rec.cfopValid
                              ? 'font-semibold text-on-error-container'
                              : rec.isBonificacao
                                ? 'font-semibold text-on-surface'
                                : 'font-normal text-on-surface-muted'
                          }`}
                        >
                          {rec.cfop} • {rec.operationLabel}
                        </span>
                      </td>

                      <td className="px-3 py-3 text-right whitespace-nowrap">
                        <span className="font-label text-[14px] leading-5 font-semibold text-on-surface tabular-nums">
                          {formatCurrencyBRL(rec.value)}
                        </span>
                      </td>

                      <td className="px-3 py-3">
                        {rec.boletos.length === 0 ? (
                          <span
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded font-label text-[12px] leading-4 font-semibold ${
                              rec.isBonificacao || rec.declaredDuplicates.length === 0
                                ? 'bg-surface-subtle text-on-surface-muted whitespace-nowrap'
                                : rec.isBoletoExemptBh || rec.paymentCondition === 'dispensado_bh'
                                  ? 'bg-success-container/75 text-on-success-container whitespace-nowrap'
                                  : isMissingBoletoRecord(rec)
                                    ? 'bg-warning-container/80 text-on-warning-container border border-warning-border max-w-[260px]'
                                    : 'bg-primary-container/65 text-on-primary-container border border-primary/20 whitespace-nowrap'
                            }`}
                          >
                            {rec.isBonificacao
                              ? getExemptEmptyCfopLabel(rec.cfop)
                              : rec.isBoletoExemptBh || rec.paymentCondition === 'dispensado_bh'
                                ? 'OK • Boleto Dispensado (Rede BH)'
                                : rec.paymentCondition === 'avista_d1'
                                  ? 'Sem Boleto (À Vista / Entrega D+1)'
                                  : isMissingBoletoRecord(rec)
                                    ? 'Sem Boleto Anexo (Conferir: Depósito/Cheque ou Boleto Faltante)'
                                    : getExemptEmptyCfopLabel(rec.cfop)}
                          </span>
                        ) : rec.boletos.length === 1 ? (
                          <div className="flex flex-col items-start gap-1">
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-success-container text-on-success-container font-label text-[12px] font-semibold tabular-nums whitespace-nowrap">
                              <Receipt className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                              <span>
                                {rec.boletos[0].installmentLabel} • Venc. {rec.boletos[0].dueDate} •{' '}
                                {formatCurrencyBRL(rec.boletos[0].amount)}
                              </span>
                            </span>
                            {isMissingBoletoRecord(rec) && (
                              <span className="inline-flex items-center px-2 py-0.5 rounded bg-warning-container/80 text-on-warning-container border border-warning-border font-label text-[11px] font-semibold tabular-nums">
                                Sem Boleto Anexo ({rec.boletos.length}/{getBoletoRequiredDuplicates(rec).length} parc. — conferir Depósito/Cheque)
                              </span>
                            )}
                          </div>
                        ) : (
                          <div className="flex flex-col items-start gap-1">
                            {rec.boletos.map((b) => (
                              <span
                                key={b.id}
                                className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded bg-success-container text-on-success-container font-label text-[12px] font-semibold tabular-nums whitespace-nowrap"
                              >
                                {b.installmentLabel} Venc. {b.dueDate.slice(0, 5)} •{' '}
                                {formatCurrencyBRL(b.amount)}
                              </span>
                            ))}
                            {isMissingBoletoRecord(rec) && (
                              <span className="inline-flex items-center px-2 py-0.5 rounded bg-warning-container/80 text-on-warning-container border border-warning-border font-label text-[11px] font-semibold tabular-nums">
                                Sem Boleto Anexo ({rec.boletos.length}/{getBoletoRequiredDuplicates(rec).length} parc. — conferir Depósito/Cheque)
                              </span>
                            )}
                          </div>
                        )}
                      </td>

                      <td className="px-3 py-3 whitespace-nowrap">
                        {rec.status === 'cobertura' ? (
                          <div className="flex flex-col items-start gap-1">
                            <span
                              role="status"
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-warning-container text-on-warning-container font-label text-[12px] font-semibold whitespace-nowrap"
                            >
                              <Copy className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                              <span>{rec.coverageCopyDone ? 'Cópia OK' : 'Cópia Cobertura'}</span>
                            </span>
                            {(rec.isBoletoExemptBh || rec.paymentCondition === 'dispensado_bh') && (
                              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-success-container text-on-success-container font-label text-[11px] font-semibold whitespace-nowrap">
                                <CheckCircle2 className="w-3 h-3 shrink-0" aria-hidden="true" />
                                <span>OK • Boleto Dispensado (Rede BH)</span>
                              </span>
                            )}
                            {isMissingBoletoRecord(rec) && (
                              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-warning-container/70 text-on-warning-container border border-warning-border font-label text-[11px] font-semibold whitespace-nowrap">
                                <span>Conferir (Sem Boleto Anexo)</span>
                              </span>
                            )}
                          </div>
                        ) : rec.status === 'divergencia' ? (
                          <div className="flex flex-col items-start gap-1">
                            <span
                              role="status"
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-error-container text-on-error-container font-label text-[12px] font-semibold whitespace-nowrap"
                            >
                              <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                              <span>Divergência</span>
                            </span>
                            {(rec.company === '0301' || rec.requiresCoverageCopy) && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-warning-container text-on-warning-container font-label text-[11px] font-semibold whitespace-nowrap">
                                <Copy className="w-3 h-3 shrink-0" aria-hidden="true" />
                                <span>{rec.coverageCopyDone ? 'Cópia OK' : 'Cópia Cobertura'}</span>
                              </span>
                            )}
                          </div>
                        ) : isMissingBoletoRecord(rec) ? (
                          <span
                            role="status"
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-warning-container/80 text-on-warning-container border border-warning-border font-label text-[12px] font-semibold whitespace-nowrap"
                          >
                            <span>Conferir (Sem Boleto Anexo)</span>
                          </span>
                        ) : (
                          <span
                            role="status"
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-success-container text-on-success-container font-label text-[12px] font-semibold whitespace-nowrap"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            <span>
                              {rec.isBonificacao
                                ? getExemptEmptyCfopLabel(rec.cfop)
                                : rec.isBoletoExemptBh || rec.paymentCondition === 'dispensado_bh'
                                  ? 'OK • Boleto Dispensado (Rede BH)'
                                  : rec.boletos.length === 0 && rec.paymentCondition === 'avista_d1'
                                    ? 'OK (À Vista / D+1)'
                                    : rec.boletos.length === 0 && rec.declaredDuplicates.length === 0
                                      ? getExemptEmptyCfopLabel(rec.cfop)
                                      : rec.boletos.length > 0
                                        ? 'Pareado (Boleto Anexo)'
                                        : 'OK'}
                            </span>
                          </span>
                        )}
                      </td>

                      <td className="px-3 py-3 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onViewRawText(rec);
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-outline-strong bg-surface-card text-on-surface-muted hover:text-primary hover:border-primary font-label text-[12px] font-semibold transition-colors cursor-pointer whitespace-nowrap"
                        >
                          <Code2 className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Ver Texto Bruto</span>
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
});
