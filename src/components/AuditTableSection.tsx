import { memo, useMemo } from 'react';
import {
  createColumnHelper,
  flexRender,
  tableFeatures,
  useTable,
  type ColumnDef,
} from '@tanstack/react-table';
import {
  AlertTriangle,
  CheckCircle2,
  Code2,
  Copy,
  Receipt,
  Search,
  X,
} from 'lucide-react';
import {
  getBoletoRequiredDuplicates,
  getExemptEmptyCfopLabel,
  isMissingBoletoRecord,
  type AuditFilter,
  type AuditSummary,
  type InvoiceRecord,
} from '../features/audit';
import { formatCurrencyBRL, formatOrderNumber } from '../lib/formatters';
import { cn } from '../lib/utils';
import {
  Badge,
  Button,
  Card,
  Input,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from './ui';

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

const auditTableFeatures = tableFeatures({});
const columnHelper = createColumnHelper<typeof auditTableFeatures, InvoiceRecord>();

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
      { id: 'no-boleto', label: 'Sem Boleto / Isento', count: summary.filterCounts.noBoleto },
      {
        id: 'missing-boleto',
        label: 'Conferir Sem Boleto',
        count: summary.filterCounts.missingBoleto,
      },
      { id: 'cobertura', label: 'Empresa 0301', count: summary.filterCounts.cobertura },
      { id: 'divergencia', label: 'Divergências', count: summary.filterCounts.divergencia },
    ],
    [summary.filterCounts],
  );

  const columns = useMemo(
    () => [
      columnHelper.accessor('orderIndex', {
        header: 'Ordem',
        meta: { className: 'whitespace-nowrap' },
        cell: (info) => (
          <span className="font-mono text-[13px] font-semibold text-on-surface-muted tabular-nums">
            {formatOrderNumber(info.getValue())}
          </span>
        ),
      }),
      columnHelper.accessor('company', {
        header: 'Empresa',
        meta: { className: 'whitespace-nowrap' },
        cell: ({ row }) => {
          const rec = row.original;
          return rec.company === '0301' || rec.requiresCoverageCopy ? (
            <Badge variant="warning" className="tabular-nums">
              0301 • Cobertura
            </Badge>
          ) : (
            <Badge variant="primary" className="tabular-nums">
              0202
            </Badge>
          );
        },
      }),
      columnHelper.accessor('pedido', {
        header: 'Pedido',
        meta: { className: 'whitespace-nowrap' },
        cell: (info) => (
          <span className="font-mono text-[13px] font-semibold text-on-surface tabular-nums">
            {info.getValue()}
          </span>
        ),
      }),
      columnHelper.accessor('nfNumber', {
        header: 'Nota Fiscal',
        meta: { className: 'whitespace-nowrap' },
        cell: ({ row }) => {
          const rec = row.original;
          return (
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
          );
        },
      }),
      columnHelper.accessor('customerName', {
        header: 'Cliente / Destinatário',
        meta: { className: 'min-w-[200px]' },
        cell: (info) => (
          <span className="font-label text-[14px] leading-5 font-semibold text-on-surface">
            {info.getValue()}
          </span>
        ),
      }),
      columnHelper.accessor('cfop', {
        header: 'CFOP / Operação',
        meta: { className: 'whitespace-nowrap' },
        cell: ({ row }) => {
          const rec = row.original;
          return (
            <span
              className={cn(
                'font-label text-[13px] leading-[18px] tabular-nums',
                !rec.cfopValid
                  ? 'font-semibold text-on-error-container'
                  : rec.isBonificacao
                    ? 'font-semibold text-on-surface'
                    : 'font-normal text-on-surface-muted',
              )}
            >
              {rec.cfop} • {rec.operationLabel}
            </span>
          );
        },
      }),
      columnHelper.accessor('value', {
        header: 'Valor NF',
        meta: { className: 'text-right whitespace-nowrap' },
        cell: (info) => (
          <span className="font-label text-[14px] leading-5 font-semibold text-on-surface tabular-nums">
            {formatCurrencyBRL(info.getValue())}
          </span>
        ),
      }),
      columnHelper.display({
        id: 'boletos',
        header: 'Boleto(s) Pareado(s)',
        cell: ({ row }) => {
          const rec = row.original;
          if (rec.boletos.length === 0) {
            const isNeutralEmpty = rec.isBonificacao || rec.declaredDuplicates.length === 0;
            const isBh = rec.isBoletoExemptBh || rec.paymentCondition === 'dispensado_bh';
            const isMissing = isMissingBoletoRecord(rec);
            return (
              <span
                className={cn(
                  'inline-flex items-center gap-1.5 px-2.5 py-1 rounded font-label text-[12px] leading-4 font-semibold',
                  isNeutralEmpty
                    ? 'bg-surface-subtle text-on-surface-muted whitespace-nowrap'
                    : isBh
                      ? 'bg-success-container/75 text-on-success-container whitespace-nowrap'
                      : isMissing
                        ? 'bg-warning-container/80 text-on-warning-container border border-warning-border max-w-[260px]'
                        : 'bg-primary-container/65 text-on-primary-container border border-primary/20 whitespace-nowrap',
                )}
              >
                {rec.isBonificacao
                  ? getExemptEmptyCfopLabel(rec.cfop)
                  : isBh
                    ? 'OK • Boleto Dispensado (Rede BH)'
                    : rec.paymentCondition === 'avista_d1'
                      ? 'Sem Boleto (À Vista / Entrega D+1)'
                      : isMissing
                        ? 'Sem Boleto Anexo (Conferir: Depósito/Cheque ou Boleto Faltante)'
                        : getExemptEmptyCfopLabel(rec.cfop)}
              </span>
            );
          }

          if (rec.boletos.length === 1) {
            return (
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
                    Sem Boleto Anexo ({rec.boletos.length}/
                    {getBoletoRequiredDuplicates(rec).length} parc. — conferir Depósito/Cheque)
                  </span>
                )}
              </div>
            );
          }

          return (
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
                  Sem Boleto Anexo ({rec.boletos.length}/
                  {getBoletoRequiredDuplicates(rec).length} parc. — conferir Depósito/Cheque)
                </span>
              )}
            </div>
          );
        },
      }),
      columnHelper.accessor('status', {
        header: 'Status',
        meta: { className: 'whitespace-nowrap' },
        cell: ({ row }) => {
          const rec = row.original;
          if (rec.status === 'cobertura') {
            return (
              <div className="flex flex-col items-start gap-1">
                <Badge variant="warning" role="status">
                  <Copy className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>{rec.coverageCopyDone ? 'Cópia OK' : 'Cópia Cobertura'}</span>
                </Badge>
                {(rec.isBoletoExemptBh || rec.paymentCondition === 'dispensado_bh') && (
                  <Badge variant="success" className="py-0.5 text-[11px]">
                    <CheckCircle2 className="w-3 h-3 shrink-0" aria-hidden="true" />
                    <span>OK • Boleto Dispensado (Rede BH)</span>
                  </Badge>
                )}
                {isMissingBoletoRecord(rec) && (
                  <Badge variant="warning" className="py-0.5 text-[11px]">
                    <span>Conferir (Sem Boleto Anexo)</span>
                  </Badge>
                )}
              </div>
            );
          }

          if (rec.status === 'divergencia') {
            return (
              <div className="flex flex-col items-start gap-1">
                <Badge variant="destructive" role="status">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>Divergência</span>
                </Badge>
                {(rec.company === '0301' || rec.requiresCoverageCopy) && (
                  <Badge variant="warning" className="py-0.5 text-[11px]">
                    <Copy className="w-3 h-3 shrink-0" aria-hidden="true" />
                    <span>{rec.coverageCopyDone ? 'Cópia OK' : 'Cópia Cobertura'}</span>
                  </Badge>
                )}
              </div>
            );
          }

          if (isMissingBoletoRecord(rec)) {
            return (
              <Badge variant="warning" role="status">
                <span>Conferir (Sem Boleto Anexo)</span>
              </Badge>
            );
          }

          return (
            <Badge variant="success" role="status">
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
            </Badge>
          );
        },
      }),
      columnHelper.display({
        id: 'inspect',
        header: 'Inspeção',
        meta: { className: 'text-right whitespace-nowrap' },
        cell: ({ row }) => {
          const rec = row.original;
          return (
            <Button
              variant="outline"
              size="sm"
              onClick={(e) => {
                e.stopPropagation();
                onViewRawText(rec);
              }}
            >
              <Code2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Ver Texto Bruto</span>
            </Button>
          );
        },
      }),
    ],
    [onViewRawText],
  );

  const table = useTable({
    features: auditTableFeatures,
    data: filteredRecords,
    columns: columns as ColumnDef<typeof auditTableFeatures, InvoiceRecord>[],
    getRowId: (row) => row.id,
  });

  const rows = table.getRowModel().rows;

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
          Exibindo {rows.length} de {totalRecordsCount} registros da rota
        </span>
      </div>

      <Card className="overflow-hidden">
        {/* Toolbar: Filter Buttons + Search */}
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
                <Button
                  key={tab.id}
                  size="pill"
                  variant={
                    isActive
                      ? isConferencePill
                        ? 'warning'
                        : 'default'
                      : isConferencePill
                        ? 'warning'
                        : 'secondary'
                  }
                  onClick={() => onFilterChange(tab.id)}
                  className={cn(
                    'tabular-nums shrink-0',
                    isActive && isConferencePill && 'bg-warning text-white hover:bg-warning/90 border-warning',
                  )}
                >
                  {tab.label} ({tab.count})
                </Button>
              );
            })}
          </div>

          <div className="relative w-full sm:w-80">
            <Search
              className="w-[18px] h-[18px] text-on-surface-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <Input
              type="search"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Buscar por Pedido, NF, CNPJ ou Cliente..."
              aria-label="Buscar por Pedido, NF, CNPJ ou Cliente"
              className="pl-9 pr-8"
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

        {/* Data Table rendered via @tanstack/react-table */}
        {rows.length === 0 ? (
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
          <Table>
            <TableHeader>
              {table.getHeaderGroups().map((headerGroup) => (
                <tr key={headerGroup.id}>
                  {headerGroup.headers.map((header) => {
                    const metaClass =
                      (header.column.columnDef.meta as { className?: string } | undefined)
                        ?.className ?? '';
                    return (
                      <TableHead key={header.id} className={metaClass}>
                        {header.isPlaceholder
                          ? null
                          : flexRender(header.column.columnDef.header, header.getContext())}
                      </TableHead>
                    );
                  })}
                </tr>
              ))}
            </TableHeader>
            <TableBody>
              {rows.map((row) => {
                const rec = row.original;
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
                  <TableRow
                    key={row.id}
                    id={`audit-row-${rec.id}`}
                    tabIndex={0}
                    onClick={() => onSelectRecord(rec)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onSelectRecord(rec);
                      }
                    }}
                    className={cn(
                      'cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary',
                      rowBg,
                      isHighlighted && 'animate-row-flash ring-2 ring-inset ring-primary/60',
                    )}
                  >
                    {row.getAllCells().map((cell) => {
                      const metaClass =
                        (cell.column.columnDef.meta as { className?: string } | undefined)
                          ?.className ?? '';
                      return (
                        <TableCell key={cell.id} className={metaClass}>
                          {flexRender(cell.column.columnDef.cell, cell.getContext())}
                        </TableCell>
                      );
                    })}
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </Card>
    </section>
  );
});
