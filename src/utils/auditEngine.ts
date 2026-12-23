import type {
  AuditFilter,
  AuditSummary,
  BoletoItem,
  CoverageDetailRow,
  CoverageOtherProductTotal,
  CoverageSummary,
  InvoiceRecord,
} from '../types/audit';
import {
  diffDaysBetweenBrDates,
  formatCnpjOrCpf,
  formatCurrencyBRL,
  isSupermercadosBhName,
  normalizeDigits,
  normalizeTextUpper,
  padNf,
} from './formatters';

interface CfopAuditResult {
  valid: boolean;
  isBonificacao: boolean;
  operationLabel: string;
  reason?: string;
}

export function validateCfopAndNatureza(cfop: string, naturezaRaw: string): CfopAuditResult {
  const cleanCfop = cfop.replace(/\D/g, '');
  const natNorm = normalizeTextUpper(naturezaRaw);

  if (cleanCfop === '5401') {
    const matchesNatureza =
      !natNorm ||
      natNorm.includes('VENDA PRODUCAO') ||
      natNorm.includes('VENDA PROD') ||
      natNorm.includes('5401');
    return {
      valid: matchesNatureza,
      isBonificacao: false,
      operationLabel: 'Venda c/ ST',
      reason: matchesNatureza
        ? undefined
        : `CFOP 5401 divergente da Natureza da Operação ("${naturezaRaw || 'não informada'}"). Esperado: VENDA PRODUCAO ESTAB.`,
    };
  }

  if (cleanCfop === '5405') {
    const matchesNatureza =
      !natNorm ||
      natNorm.includes('VENDA MERC') ||
      natNorm.includes('RECEB') ||
      natNorm.includes('TERC') ||
      natNorm.includes('SUBST') ||
      natNorm.includes('5405');
    return {
      valid: matchesNatureza,
      isBonificacao: false,
      operationLabel: 'Revenda Substituído',
      reason: matchesNatureza
        ? undefined
        : `CFOP 5405 divergente da Natureza da Operação ("${naturezaRaw || 'não informada'}"). Esperado: VENDA MERC. RECEB.TERC.`,
    };
  }

  if (cleanCfop === '5910' || cleanCfop === '6910') {
    const matchesNatureza =
      !natNorm ||
      natNorm.includes('BONIFIC') ||
      natNorm.includes('DOACAO') ||
      natNorm.includes('BRINDE') ||
      natNorm.includes(cleanCfop);
    return {
      valid: matchesNatureza,
      isBonificacao: true,
      operationLabel: 'Remessa em Bonificação',
      reason: matchesNatureza
        ? undefined
        : `CFOP ${cleanCfop} divergente da Natureza da Operação ("${naturezaRaw || 'não informada'}"). Esperado: REMESSA EM BONIFICACAO.`,
    };
  }

  return {
    valid: false,
    isBonificacao: natNorm.includes('BONIFIC'),
    operationLabel: naturezaRaw ? naturezaRaw.slice(0, 26) : 'Operação não mapeada',
    reason: cleanCfop
      ? `CFOP ${cleanCfop} fora da tabela padrão (5401, 5405, 5910) — Natureza: "${naturezaRaw || 'não informada'}".`
      : `CFOP não identificado na DANFE — Natureza: "${naturezaRaw || 'não informada'}".`,
  };
}

export function getBoletoRequiredDuplicates(record: InvoiceRecord) {
  return record.declaredDuplicates.filter((dup) => {
    const diffDays = diffDaysBetweenBrDates(record.issueDate, dup.dueDate);
    return diffDays === null || diffDays >= 2;
  });
}

export function isMissingBoletoRecord(record: InvoiceRecord): boolean {
  if (
    record.isBonificacao ||
    record.isBoletoExemptBh ||
    record.paymentCondition === 'dispensado_bh' ||
    record.paymentCondition === 'avista_d1'
  ) {
    return false;
  }
  const requiredDuplicates = getBoletoRequiredDuplicates(record);
  if (requiredDuplicates.length === 0) {
    return false;
  }
  return record.boletos.length < requiredDuplicates.length;
}

export function computeRecordStatus(record: InvoiceRecord): InvoiceRecord['status'] {
  if (record.divergenceReasons.length > 0) {
    return 'divergencia';
  }
  if (record.requiresCoverageCopy) {
    return 'cobertura';
  }
  return 'ok';
}

export function rebuildInvoiceDivergences(record: InvoiceRecord): InvoiceRecord {
  const reasons: string[] = [];

  const cfopAudit = validateCfopAndNatureza(record.cfop, record.naturezaOperacao);
  if (!cfopAudit.valid && cfopAudit.reason) {
    reasons.push(cfopAudit.reason);
  }

  if (!record.isBonificacao) {
    const requiredDuplicates = getBoletoRequiredDuplicates(record);

    if (record.boletos.length > 0) {
      const sumBoletos = record.boletos.reduce((acc, b) => acc + b.amount, 0);
      const diff = sumBoletos - record.value;
      // Quando há menos boletos que parcelas >= 2 dias, pode ser pagamento misto/Depósito/Cheque (conferência âmbar, não erro bloqueante)
      const allRequiredAttached =
        requiredDuplicates.length <= 1 || record.boletos.length >= requiredDuplicates.length;
      if (record.value > 0 && Math.abs(diff) > 0.02 && allRequiredAttached) {
        reasons.push(
          `Soma dos boletos (${formatCurrencyBRL(sumBoletos)}) difere do valor da NF (${formatCurrencyBRL(record.value)}): ${diff > 0 ? '+' : ''}${formatCurrencyBRL(diff)}.`,
        );
      }

      // Validate Beneficiário CNPJ mirror (DANFE Emitente x Boleto Beneficiário)
      const mismatchedBeneficiary = record.boletos.find(
        (b) => b.beneficiaryCnpj && record.issuerCnpj && b.beneficiaryCnpj !== record.issuerCnpj,
      );
      if (mismatchedBeneficiary) {
        reasons.push(
          `Divergência cadastral: CNPJ do Beneficiário no boleto (${formatCnpjOrCpf(mismatchedBeneficiary.beneficiaryCnpj ?? '')}) difere do Emitente da DANFE (${formatCnpjOrCpf(record.issuerCnpj)}).`,
        );
      }

      // Validate Pagador CPF/CNPJ mirror (DANFE Destinatário x Boleto Pagador)
      if (record.customerCnpjDigits) {
        const mismatchedPayer = record.boletos.find(
          (b) => b.payerCnpj && b.payerCnpj !== record.customerCnpjDigits,
        );
        if (mismatchedPayer) {
          reasons.push(
            `Divergência cadastral: CPF/CNPJ do Pagador no boleto (${formatCnpjOrCpf(mismatchedPayer.payerCnpj ?? '')}) difere do Destinatário da DANFE (${formatCnpjOrCpf(record.customerCnpjDigits)}).`,
          );
        }
      }
    }
  } else if (record.boletos.length > 0) {
    reasons.push(
      `CFOP ${record.cfop || '5910'} (Bonificação) isento de cobrança, mas possui ${record.boletos.length} boleto(s) vinculado(s).`,
    );
  }

  const updated: InvoiceRecord = {
    ...record,
    cfopValid: cfopAudit.valid,
    divergenceReasons: reasons,
  };
  updated.status = computeRecordStatus(updated);
  return updated;
}

export function sortAndLabelBoletos(boletos: BoletoItem[]): BoletoItem[] {
  const sorted = [...boletos].sort((a, b) => {
    if (a.dueDateSortKey !== b.dueDateSortKey) {
      return a.dueDateSortKey.localeCompare(b.dueDateSortKey);
    }
    const instA = a.installmentNumber ?? 99;
    const instB = b.installmentNumber ?? 99;
    if (instA !== instB) return instA - instB;
    return a.sourcePageIndex - b.sourcePageIndex;
  });

  const total = sorted.length;
  return sorted.map((b, idx) => ({
    ...b,
    installmentLabel: `${idx + 1}/${total}`,
  }));
}

export function isCoverageRecord(record: InvoiceRecord): boolean {
  return record.company === '0301' || record.requiresCoverageCopy;
}

export function matchesAuditFilter(record: InvoiceRecord, filter: AuditFilter): boolean {
  switch (filter) {
    case 'all':
      return true;
    case 'cobertura':
      return isCoverageRecord(record);
    case 'missing-boleto':
      return isMissingBoletoRecord(record);
    case 'divergencia':
      return record.status === 'divergencia';
    case 'with-boleto':
      return record.boletos.length > 0;
    case 'no-boleto':
      return (
        record.boletos.length === 0 &&
        (record.isBonificacao ||
          record.isBoletoExemptBh ||
          record.paymentCondition === 'dispensado_bh' ||
          record.paymentCondition === 'avista_pix' ||
          record.paymentCondition === 'avista_d1' ||
          getBoletoRequiredDuplicates(record).length === 0)
      );
    default:
      return true;
  }
}

function extractNfTokensFromBoletoRawText(
  rawText: string,
): Array<{ raw: string; nfBase: string; installmentNumber?: number }> {
  // Remove dates (DD/MM/YYYY, DD/MM/YY), 4-digit years (2025, 2026, 2027), and dotted barcode blocks
  const cleaned = rawText
    .replace(/\b\d{2}\/\d{2}\/\d{4}\b/g, ' ')
    .replace(/\b\d{2}\/\d{2}\/\d{2}\b/g, ' ')
    .replace(/\b(?:19|20)\d{2}\b/g, ' ')
    .replace(/\b\d{5}\.\d{5,6}\b/g, ' ');

  const tokens: Array<{ raw: string; nfBase: string; installmentNumber?: number }> = [];
  const regex = /(?<!\d)(\d{5,9})(?:\s*[/-]\s*(\d{1,2}))?(?![\d.])/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(cleaned)) !== null) {
    const nfDigits = match[1];
    const parcelNum = match[2] ? Number(match[2]) : undefined;
    tokens.push({
      raw: match[2] ? `${nfDigits}/${match[2]}` : nfDigits,
      nfBase: normalizeDigits(nfDigits),
      installmentNumber: parcelNum,
    });
  }
  return tokens;
}

export function isSupermercadosBhBoleto(
  boleto: Pick<BoletoItem, 'payerName' | 'rawText'>,
): boolean {
  if (isSupermercadosBhName(boleto.payerName)) return true;
  const payerBlockMatch = boleto.rawText.match(
    /(?:Nome\s+do\s+Pagador|Pagador|Sacado)[\s\S]{0,180}/i,
  );
  return isSupermercadosBhName(payerBlockMatch?.[0]);
}

export function pairInvoicesWithBoletos(
  rawInvoices: InvoiceRecord[],
  rawBoletos: BoletoItem[],
): { pairedInvoices: InvoiceRecord[]; unmatchedBoletos: BoletoItem[] } {
  // Ignore all boletos whose payer name matches Supermercados BH (across all branches/CNPJs)
  const eligibleBoletos = rawBoletos.filter((b) => !isSupermercadosBhBoleto(b));

  // Normalize 0301 / requiresCoverageCopy & Rede BH flag, and sort route: 0202 followed by 0301
  const normalizedInvoices = rawInvoices.map((inv) => {
    const coverage = isCoverageRecord(inv);
    const isBh = inv.isBoletoExemptBh || isSupermercadosBhName(inv.customerName);
    return {
      ...inv,
      company: coverage ? ('0301' as const) : inv.company,
      requiresCoverageCopy: coverage,
      isBoletoExemptBh: isBh,
    };
  });

  const orderedInvoices = [
    ...normalizedInvoices.filter((inv) => !isCoverageRecord(inv)),
    ...normalizedInvoices.filter((inv) => isCoverageRecord(inv)),
  ];

  const usedBoletoIds = new Set<string>();
  const matchedByInvoiceId = new Map<string, BoletoItem[]>();

  // Pass 1: Primary exact match by Núm. do documento (or Pedido) + Beneficiário/Pagador verification
  for (const inv of orderedInvoices) {
    if (inv.isBoletoExemptBh) {
      matchedByInvoiceId.set(inv.id, []);
      continue;
    }

    const invNfNorm = inv.nfNormalized || normalizeDigits(inv.nfNumber);
    const invPedNorm = normalizeDigits(inv.pedido);

    const matched = eligibleBoletos.filter((b) => {
      if (usedBoletoIds.has(b.id)) return false;

      // 1) If both beneficiary CNPJ and issuer CNPJ are known, they must agree
      if (b.beneficiaryCnpj && inv.issuerCnpj && b.beneficiaryCnpj !== inv.issuerCnpj) {
        return false;
      }

      // 2) NF number match (normalized without leading zeros)
      const bNfNorm = b.nfBaseNumber || (b.nfNumber ? normalizeDigits(b.nfNumber) : '');
      const nfMatches = Boolean(invNfNorm && bNfNorm && invNfNorm === bNfNorm);

      // 3) Fallback pedido match
      const bPedNorm = b.pedido ? normalizeDigits(b.pedido) : '';
      const pedMatches = Boolean(invPedNorm && bPedNorm && invPedNorm === bPedNorm);

      if (!nfMatches && !pedMatches) return false;

      // 4) Strict payer CNPJ validation
      if (b.payerCnpj && inv.customerCnpjDigits && b.payerCnpj !== inv.customerCnpjDigits) {
        return Boolean(b.beneficiaryCnpj && inv.issuerCnpj && b.beneficiaryCnpj === inv.issuerCnpj);
      }

      return true;
    });

    matched.forEach((b) => usedBoletoIds.add(b.id));
    matchedByInvoiceId.set(inv.id, matched);
  }

  // Pass 2: Safe fallback for scrambled tabular PDFs
  // Locate 5-9 digit NF number anywhere in the boleto page when Beneficiário CNPJ AND Pagador CPF/CNPJ match identically
  for (const boleto of eligibleBoletos) {
    if (usedBoletoIds.has(boleto.id)) continue;
    if (!boleto.beneficiaryCnpj || !boleto.payerCnpj) continue;

    const pageTokens = extractNfTokensFromBoletoRawText(boleto.rawText);
    if (pageTokens.length === 0) continue;

    const candidateInv = orderedInvoices.find((inv) => {
      if (inv.isBonificacao || inv.isBoletoExemptBh) return false;
      if (inv.issuerCnpj !== boleto.beneficiaryCnpj) return false;
      if (inv.customerCnpjDigits !== boleto.payerCnpj) return false;
      const invNfNorm = inv.nfNormalized || normalizeDigits(inv.nfNumber);
      return Boolean(invNfNorm && pageTokens.some((t) => t.nfBase === invNfNorm));
    });

    if (candidateInv) {
      const invNfNorm = candidateInv.nfNormalized || normalizeDigits(candidateInv.nfNumber);
      const matchedToken = pageTokens.find((t) => t.nfBase === invNfNorm);
      const enrichedBoleto: BoletoItem = {
        ...boleto,
        nfBaseNumber: invNfNorm,
        nfNumber: padNf(candidateInv.nfNumber),
        documentNumberRaw:
          boleto.nfBaseNumber || !matchedToken ? boleto.documentNumberRaw : matchedToken.raw,
        installmentNumber: boleto.installmentNumber ?? matchedToken?.installmentNumber,
      };
      const existingList = matchedByInvoiceId.get(candidateInv.id) ?? [];
      existingList.push(enrichedBoleto);
      matchedByInvoiceId.set(candidateInv.id, existingList);
      usedBoletoIds.add(boleto.id);
    }
  }

  const pairedInvoices = orderedInvoices.map((inv, idx) => {
    const matched = matchedByInvoiceId.get(inv.id) ?? [];
    const sortedMatched = sortAndLabelBoletos(matched);

    return rebuildInvoiceDivergences({
      ...inv,
      orderIndex: idx + 1,
      boletos: sortedMatched,
    });
  });

  const unmatchedBoletos = eligibleBoletos.filter((b) => !usedBoletoIds.has(b.id));
  return { pairedInvoices, unmatchedBoletos };
}

function computeCoverageSummary(coverageRecords: InvoiceRecord[]): CoverageSummary {
  let agua20lQuantity = 0;
  let agua20lValue = 0;
  let vasilhamePpQuantity = 0;
  let vasilhamePpValue = 0;
  const otherMap = new Map<string, CoverageOtherProductTotal>();
  const detailRows: CoverageDetailRow[] = [];

  for (const rec of coverageRecords) {
    const items = rec.items ?? [];
    if (items.length === 0) {
      detailRows.push({
        nfNumber: rec.nfNumber,
        pedido: rec.pedido,
        customerName: rec.customerName,
        productCode: '',
        productDescription: '(Itens não identificados na leitura)',
        unit: 'UN',
        quantity: rec.volumes || 0,
        value: rec.value,
        category: 'outros',
      });
      continue;
    }

    for (const item of items) {
      detailRows.push({
        nfNumber: rec.nfNumber,
        pedido: rec.pedido,
        customerName: rec.customerName,
        productCode: item.code,
        productDescription: item.description,
        unit: item.unit || 'UN',
        quantity: item.quantity,
        value: item.totalValue,
        category: item.category,
      });

      if (item.category === 'agua_20l') {
        agua20lQuantity += item.quantity;
        agua20lValue += item.totalValue;
      } else if (item.category === 'vasilhame_pp') {
        vasilhamePpQuantity += item.quantity;
        vasilhamePpValue += item.totalValue;
      } else {
        const key = `${normalizeTextUpper(item.code)}|${normalizeTextUpper(item.description)}|${normalizeTextUpper(item.unit || 'UN')}`;
        const existing = otherMap.get(key);
        if (existing) {
          existing.quantity += item.quantity;
          existing.value += item.totalValue;
        } else {
          otherMap.set(key, {
            code: item.code,
            description: item.description,
            unit: item.unit || 'UN',
            quantity: item.quantity,
            value: item.totalValue,
          });
        }
      }
    }
  }

  const otherItems = Array.from(otherMap.values());
  const totalQuantity = detailRows.reduce((acc, row) => acc + row.quantity, 0);
  const totalValue = detailRows.reduce((acc, row) => acc + row.value, 0);

  return {
    invoiceCount: coverageRecords.length,
    agua20lQuantity,
    agua20lValue,
    vasilhamePpQuantity,
    vasilhamePpValue,
    otherItems,
    detailRows,
    totalQuantity,
    totalValue,
  };
}

export function computeAuditSummary(
  records: InvoiceRecord[],
  unmatchedBoletos: BoletoItem[] = [],
): AuditSummary {
  const count0202 = records.filter((r) => r.company === '0202').length;
  const count0301 = records.filter((r) => r.company === '0301').length;

  const totalBillableNfs = records.filter(
    (r) =>
      !r.isBonificacao &&
      !r.isBoletoExemptBh &&
      r.paymentCondition !== 'dispensado_bh' &&
      r.paymentCondition !== 'avista_d1' &&
      (getBoletoRequiredDuplicates(r).length > 0 || r.boletos.length > 0),
  ).length;
  const pairedNfsCount = records.filter(
    (r) => !r.isBonificacao && !r.isBoletoExemptBh && r.boletos.length > 0,
  ).length;
  const totalBoletosCount = records.reduce((acc, r) => acc + r.boletos.length, 0);

  const pairedPercentage =
    totalBillableNfs > 0 ? Math.round((pairedNfsCount / totalBillableNfs) * 100) : 100;

  const totalWeightKg = records.reduce((acc, r) => acc + r.grossWeightKg, 0);
  const totalVolumes = records.reduce((acc, r) => acc + r.volumes, 0);
  const totalValue = records.reduce((acc, r) => acc + r.value, 0);
  const totalBoletosValue = records.reduce(
    (acc, r) => acc + r.boletos.reduce((sum, b) => sum + b.amount, 0),
    0,
  );

  const withBoletoCount = records.filter((r) => matchesAuditFilter(r, 'with-boleto')).length;
  const noBoletoCount = records.filter((r) => matchesAuditFilter(r, 'no-boleto')).length;
  const coberturaCount = records.filter((r) => matchesAuditFilter(r, 'cobertura')).length;
  const missingBoletoCount = records.filter((r) => matchesAuditFilter(r, 'missing-boleto')).length;
  const divergenciaCount = records.filter((r) => matchesAuditFilter(r, 'divergencia')).length;

  const coverageRecords = records.filter(isCoverageRecord);
  const coverageSummary = computeCoverageSummary(coverageRecords);
  const missingBoletoRecords = records.filter(isMissingBoletoRecord);
  const divergenceRecords = records.filter((r) => r.status === 'divergencia');

  return {
    totalNfs: records.length,
    count0202,
    count0301,
    pairedNfsCount,
    totalBoletosCount,
    totalBillableNfs,
    pairedPercentage,
    totalWeightKg,
    totalVolumes,
    totalValue,
    totalBoletosValue,
    filterCounts: {
      all: records.length,
      withBoleto: withBoletoCount,
      noBoleto: noBoletoCount,
      cobertura: coberturaCount,
      missingBoleto: missingBoletoCount,
      divergencia: divergenciaCount,
    },
    coverageRecords,
    coverageSummary,
    missingBoletoRecords,
    divergenceRecords,
    unmatchedBoletos,
    totalDivergenceIssues: divergenceRecords.length + unmatchedBoletos.length,
  };
}

export function filterRecords(
  records: InvoiceRecord[],
  filter: AuditFilter,
  query: string,
): InvoiceRecord[] {
  const normalizedQuery = query.trim().toLowerCase();

  return records.filter((record) => {
    if (!matchesAuditFilter(record, filter)) return false;

    if (!normalizedQuery) return true;

    const haystack = [
      record.pedido,
      record.nfNumber,
      record.nfNormalized,
      record.customerName,
      record.customerCnpj,
      record.customerCnpjDigits,
      record.city,
      record.cfop,
      record.naturezaOperacao,
      record.operationLabel,
      record.company,
      ...record.boletos.map((b) => `${b.dueDate} ${b.nossoNumero ?? ''} ${b.documentNumberRaw}`),
    ]
      .join(' ')
      .toLowerCase();

    return haystack.includes(normalizedQuery);
  });
}
