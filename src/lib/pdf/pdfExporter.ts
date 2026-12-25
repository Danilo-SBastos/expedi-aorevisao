import { PDFDocument, StandardFonts, rgb, type PDFFont } from 'pdf-lib';
import {
  COMPANY_CONFIG,
  type AuditSummary,
  type CompanyCode,
  type InvoiceRecord,
  type UploadedPdfFile,
} from '../../features/audit/types';
import {
  getBoletoRequiredDuplicates,
  getExemptEmptyCfopLabel,
  isMissingBoletoRecord,
} from '../../features/audit/auditEngine';
import {
  formatCurrencyBRL,
  formatOrderNumber,
  formatQuantity,
  formatWeightKg,
} from '../formatters';
import { yieldToMainThread } from './pdfParser';

function sanitizePdfText(text: string): string {
  return text
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2022/g, '-')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, '');
}

function truncateText(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  return `${text.slice(0, maxLen - 3)}...`;
}

function drawCoverPages(
  pdfDoc: PDFDocument,
  fontRegular: PDFFont,
  fontBold: PDFFont,
  fontMono: PDFFont,
  records: InvoiceRecord[],
  summary: AuditSummary,
): void {
  let page = pdfDoc.addPage([595.28, 841.89]); // A4 portrait
  const { width, height } = page.getSize();
  const margin = 36;

  // Top Navy Header Bar
  page.drawRectangle({
    x: 0,
    y: height - 74,
    width,
    height: 74,
    color: rgb(0.059, 0.09, 0.165), // #0F172A
  });

  page.drawText(sanitizePdfText('FOLHA DE ROSTO - AUDITORIA DE CARGA (NF + BOLETO)'), {
    x: margin,
    y: height - 32,
    size: 14.5,
    font: fontBold,
    color: rgb(1, 1, 1),
  });

  page.drawText(
    sanitizePdfText(
      `Gerado em: ${new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' }).format(new Date())}  |  Processamento 100% Local`,
    ),
    {
      x: margin,
      y: height - 52,
      size: 9,
      font: fontRegular,
      color: rgb(0.58, 0.64, 0.72),
    },
  );

  // Official Fiscal Mirror Block
  const activeCompanies = (['0202', '0301'] as CompanyCode[]).filter((code) =>
    records.some((r) => r.company === code),
  );
  const companiesToShow: CompanyCode[] = activeCompanies.length > 0 ? activeCompanies : ['0202'];

  const emitterBlockTop = height - 84;
  const emitterRowH = 26;
  const emitterBoxH = 10 + companiesToShow.length * emitterRowH;

  page.drawRectangle({
    x: margin,
    y: emitterBlockTop - emitterBoxH,
    width: width - margin * 2,
    height: emitterBoxH,
    color: rgb(0.973, 0.98, 0.988),
    borderColor: rgb(0.886, 0.91, 0.941),
    borderWidth: 1,
  });

  companiesToShow.forEach((code, idx) => {
    const cfg = COMPANY_CONFIG[code];
    const ry = emitterBlockTop - 14 - idx * emitterRowH;
    page.drawText(
      sanitizePdfText(
        `EMP. ${code}: ${cfg.name}  |  CNPJ: ${cfg.cnpjFormatted}  |  IE: ${cfg.inscricaoEstadual}  |  CRT: ${cfg.crt}`,
      ),
      {
        x: margin + 8,
        y: ry,
        size: 6.7,
        font: fontBold,
        color: rgb(0.059, 0.09, 0.165),
      },
    );
    page.drawText(sanitizePdfText(`${cfg.address}  |  TEL: ${cfg.phone}`), {
      x: margin + 8,
      y: ry - 10,
      size: 6.2,
      font: fontRegular,
      color: rgb(0.39, 0.45, 0.55),
    });
  });

  // KPI strip (dynamic font scaling prevents monetary truncation)
  const kpiY = emitterBlockTop - emitterBoxH - 60;
  const kpiGap = 10;
  const kpiW = (width - margin * 2 - kpiGap * 3) / 4;
  const kpis = [
    {
      label: 'TOTAL DE NOTAS',
      value: `${summary.totalNfs} NFs`,
      sub: `${summary.count0202} Emp. 0202 | ${summary.count0301} Emp. 0301`,
    },
    {
      label: 'BOLETOS CASADOS',
      value: `${summary.totalBoletosCount} Titulos`,
      sub: `${summary.pairedNfsCount}/${summary.totalBillableNfs} vendas (${summary.pairedPercentage}%)`,
    },
    {
      label: 'PESO BRUTO / VOL.',
      value: formatWeightKg(summary.totalWeightKg),
      sub: `${summary.totalVolumes} volumes • ${formatCurrencyBRL(summary.totalValue)}`,
    },
    {
      label: 'DIVERGENCIAS',
      value: `${summary.totalDivergenceIssues} ${summary.totalDivergenceIssues === 1 ? 'item' : 'itens'}`,
      sub: `${summary.coverageRecords.length} cobertura(s) 0301`,
    },
  ];

  kpis.forEach((kpi, i) => {
    const x = margin + i * (kpiW + kpiGap);
    page.drawRectangle({
      x,
      y: kpiY,
      width: kpiW,
      height: 50,
      color: rgb(0.973, 0.98, 0.988),
      borderColor: rgb(0.886, 0.91, 0.941),
      borderWidth: 1,
    });
    const rawLabel = sanitizePdfText(kpi.label);
    const rawValue = sanitizePdfText(kpi.value);
    const rawSub = sanitizePdfText(kpi.sub);

    const maxTextW = kpiW - 14;
    let valueSize = 11.5;
    while (valueSize > 8 && fontBold.widthOfTextAtSize(rawValue, valueSize) > maxTextW) {
      valueSize -= 0.4;
    }

    let subSize = 6.8;
    while (subSize > 4.9 && fontRegular.widthOfTextAtSize(rawSub, subSize) > maxTextW) {
      subSize -= 0.25;
    }

    page.drawText(rawLabel, {
      x: x + 7,
      y: kpiY + 36,
      size: 6.5,
      font: fontBold,
      color: rgb(0.28, 0.33, 0.41),
    });
    page.drawText(rawValue, {
      x: x + 7,
      y: kpiY + 20,
      size: valueSize,
      font: fontBold,
      color: rgb(0.059, 0.09, 0.165),
    });
    page.drawText(rawSub, {
      x: x + 7,
      y: kpiY + 8,
      size: subSize,
      font: fontRegular,
      color: rgb(0.39, 0.45, 0.55),
    });
  });

  const safeBottomY = 76;
  const ensureSpace = (neededHeight: number) => {
    if (cursorY - neededHeight < safeBottomY) {
      page = pdfDoc.addPage([595.28, 841.89]);
      cursorY = height - 48;
    }
  };

  let cursorY = kpiY - 14;

  // Card de Resumo da Empresa 0301 (visual limpo azul suave fiel ao app)
  if (summary.coverageRecords.length > 0) {
    const cov = summary.coverageSummary;
    const hasOthers = cov.otherItems.length > 0;
    const covBoxH = hasOthers ? 88 : 74;
    ensureSpace(covBoxH);

    page.drawRectangle({
      x: margin,
      y: cursorY - covBoxH,
      width: width - margin * 2,
      height: covBoxH,
      color: rgb(0.937, 0.965, 1.0),
      borderColor: rgb(0.749, 0.859, 0.996),
      borderWidth: 1,
    });

    page.drawText(
      sanitizePdfText('COBERTURA EMPRESA 0301 (DISTRIBUIDORA IGARAPE LTDA)'),
      {
        x: margin + 12,
        y: cursorY - 16,
        size: 8.2,
        font: fontBold,
        color: rgb(0.118, 0.227, 0.541),
      },
    );

    const indTop = cursorY - 24;
    const indH = 26;
    const innerW = width - margin * 2 - 24;
    page.drawRectangle({
      x: margin + 12,
      y: indTop - indH,
      width: innerW,
      height: indH,
      color: rgb(1, 1, 1),
      borderColor: rgb(0.835, 0.894, 0.988),
      borderWidth: 0.8,
    });

    const aguaText = sanitizePdfText(`Agua 20L: ${formatQuantity(cov.agua20lQuantity)} UN`);
    const vasilhameText = sanitizePdfText(
      `Vasilhame PP: ${formatQuantity(cov.vasilhamePpQuantity)} UN`,
    );
    const halfW = innerW / 2;

    page.drawText(aguaText, {
      x: margin + 12 + (halfW - fontBold.widthOfTextAtSize(aguaText, 11)) / 2,
      y: indTop - 17,
      size: 11,
      font: fontBold,
      color: rgb(0.059, 0.09, 0.165),
    });

    page.drawLine({
      start: { x: margin + 12 + halfW, y: indTop - 5 },
      end: { x: margin + 12 + halfW, y: indTop - indH + 5 },
      thickness: 0.8,
      color: rgb(0.835, 0.894, 0.988),
    });

    page.drawText(vasilhameText, {
      x: margin + 12 + halfW + (halfW - fontBold.widthOfTextAtSize(vasilhameText, 11)) / 2,
      y: indTop - 17,
      size: 11,
      font: fontBold,
      color: rgb(0.059, 0.09, 0.165),
    });

    if (hasOthers) {
      const othersText = cov.otherItems
        .map((o) => `${o.description}: ${formatQuantity(o.quantity)} ${o.unit}`)
        .join('  |  ');
      page.drawText(sanitizePdfText(truncateText(`Outros: ${othersText}`, 102)), {
        x: margin + 12,
        y: cursorY - 63,
        size: 6.9,
        font: fontRegular,
        color: rgb(0.118, 0.227, 0.541),
      });
    }

    page.drawText(
      sanitizePdfText('Detalhamento completo e somatoria na Pagina 2 deste PDF.'),
      {
        x: margin + 12,
        y: cursorY - covBoxH + 10,
        size: 7.4,
        font: fontRegular,
        color: rgb(0.118, 0.227, 0.541),
      },
    );

    cursorY -= covBoxH + 12;
  }

  // Soft Amber Conference List (1 nota por linha, com quebra automática)
  if (summary.missingBoletoRecords.length > 0) {
    const missingItems = summary.missingBoletoRecords;
    const rowH = 15;
    const headerH = 34;
    let itemIdx = 0;

    while (itemIdx < missingItems.length) {
      const isContinued = itemIdx > 0;
      const minBlockH = headerH + rowH + 10;
      if (cursorY - minBlockH < safeBottomY) {
        page = pdfDoc.addPage([595.28, 841.89]);
        cursorY = height - 48;
      }

      const maxRowsHere = Math.max(
        1,
        Math.floor((cursorY - safeBottomY - headerH - 8) / rowH),
      );
      const chunk = missingItems.slice(itemIdx, itemIdx + maxRowsHere);
      const boxH = headerH + chunk.length * rowH + 8;

      page.drawRectangle({
        x: margin,
        y: cursorY - boxH,
        width: width - margin * 2,
        height: boxH,
        color: rgb(1.0, 0.98, 0.914),
        borderColor: rgb(0.984, 0.824, 0.486),
        borderWidth: 0.9,
      });

      const titleLabel = isContinued
        ? `Conferencia de Pagamento a Prazo (Sem Boleto Anexo) - continuacao (${missingItems.length})`
        : `Conferencia de Pagamento a Prazo (Sem Boleto Anexo) - ${missingItems.length} ${
            missingItems.length === 1 ? 'nota' : 'notas'
          }`;
      page.drawText(sanitizePdfText(titleLabel), {
        x: margin + 12,
        y: cursorY - 14,
        size: 8.2,
        font: fontBold,
        color: rgb(0.573, 0.251, 0.055),
      });
      page.drawText(
        sanitizePdfText('Confirmar se e Deposito/Cheque ou se faltou baixar o boleto:'),
        {
          x: margin + 12,
          y: cursorY - 26,
          size: 7.2,
          font: fontRegular,
          color: rgb(0.573, 0.251, 0.055),
        },
      );

      chunk.forEach((rec, localIdx) => {
        const dueDates = getBoletoRequiredDuplicates(rec)
          .map((d) => d.dueDate)
          .filter(Boolean);
        const dueText = dueDates.length > 0 ? dueDates.join(', ') : 'N/D';
        const rowTopY = cursorY - headerH - localIdx * rowH;
        const textY = rowTopY - 10;

        if (localIdx > 0) {
          page.drawLine({
            start: { x: margin + 12, y: rowTopY + 1 },
            end: { x: width - margin - 12, y: rowTopY + 1 },
            thickness: 0.35,
            color: rgb(0.984, 0.886, 0.651),
          });
        }

        page.drawCircle({
          x: margin + 15.5,
          y: textY + 2.3,
          size: 1.5,
          color: rgb(0.573, 0.251, 0.055),
        });

        const rightText = sanitizePdfText(`Venc. ${dueText}  -  ${formatCurrencyBRL(rec.value)}`);
        const rightW = fontMono.widthOfTextAtSize(rightText, 7.2);
        const rightX = width - margin - 12 - rightW;

        const leftPrefix = sanitizePdfText(`Pedido ${rec.pedido} (NF ${rec.nfNumber}) - `);
        const leftPrefixW = fontBold.widthOfTextAtSize(leftPrefix, 7.3);
        const availNameW = Math.max(40, rightX - (margin + 22 + leftPrefixW) - 10);

        let nameDisplay = sanitizePdfText(rec.customerName);
        if (fontRegular.widthOfTextAtSize(nameDisplay, 7.2) > availNameW) {
          while (
            nameDisplay.length > 3 &&
            fontRegular.widthOfTextAtSize(`${nameDisplay}...`, 7.2) > availNameW
          ) {
            nameDisplay = nameDisplay.slice(0, -1);
          }
          nameDisplay = `${nameDisplay.trimEnd()}...`;
        }

        page.drawText(leftPrefix, {
          x: margin + 22,
          y: textY,
          size: 7.3,
          font: fontBold,
          color: rgb(0.573, 0.251, 0.055),
        });
        page.drawText(nameDisplay, {
          x: margin + 22 + leftPrefixW,
          y: textY,
          size: 7.2,
          font: fontRegular,
          color: rgb(0.15, 0.18, 0.24),
        });
        page.drawText(rightText, {
          x: rightX,
          y: textY,
          size: 7.2,
          font: fontMono,
          color: rgb(0.573, 0.251, 0.055),
        });
      });

      cursorY -= boxH + 12;
      itemIdx += chunk.length;
    }
  }

  // Divergence Table OR Green All-Clear Badge (with guaranteed bottom margin)
  if (summary.totalDivergenceIssues === 0) {
    ensureSpace(32);
    page.drawRectangle({
      x: margin,
      y: cursorY - 30,
      width: width - margin * 2,
      height: 30,
      color: rgb(0.925, 0.992, 0.961),
      borderColor: rgb(0.655, 0.953, 0.816),
      borderWidth: 1,
    });
    page.drawText(
      sanitizePdfText('Nenhuma divergencia encontrada - Carga 100% conferida'),
      {
        x: margin + 12,
        y: cursorY - 19,
        size: 9,
        font: fontBold,
        color: rgb(0.024, 0.373, 0.275),
      },
    );
    cursorY -= 44;
  } else {
    const issueRows: Array<{ pedido: string; nf: string; cliente: string; desc: string }> = [];
    summary.divergenceRecords.forEach((rec) => {
      issueRows.push({
        pedido: rec.pedido,
        nf: rec.nfNumber,
        cliente: rec.customerName,
        desc: rec.divergenceReasons.join(' | '),
      });
    });
    summary.unmatchedBoletos.forEach((ub) => {
      issueRows.push({
        pedido: ub.pedido || '-',
        nf: ub.nfNumber || ub.documentNumberRaw,
        cliente: ub.payerName || 'Pagador nao identificado',
        desc: `Boleto sem NF vinculada (${formatCurrencyBRL(ub.amount)} - Venc. ${ub.dueDate})`,
      });
    });

    let issueIdx = 0;
    while (issueIdx < issueRows.length) {
      const headerH = 24;
      const rowH = 14;
      if (cursorY - (headerH + rowH + 6) < safeBottomY) {
        page = pdfDoc.addPage([595.28, 841.89]);
        cursorY = height - 48;
      }

      const maxRowsHere = Math.max(1, Math.floor((cursorY - safeBottomY - headerH - 6) / rowH));
      const chunk = issueRows.slice(issueIdx, issueIdx + maxRowsHere);
      const boxH = headerH + chunk.length * rowH + 6;

      page.drawRectangle({
        x: margin,
        y: cursorY - boxH,
        width: width - margin * 2,
        height: boxH,
        color: rgb(0.996, 0.949, 0.949),
        borderColor: rgb(0.996, 0.792, 0.792),
        borderWidth: 1,
      });
      page.drawText(
        sanitizePdfText(
          issueIdx === 0
            ? `INDICE DE DIVERGENCIAS / ERROS (${issueRows.length})`
            : `INDICE DE DIVERGENCIAS / ERROS - continuacao (${issueRows.length})`,
        ),
        {
          x: margin + 10,
          y: cursorY - 14,
          size: 8.5,
          font: fontBold,
          color: rgb(0.6, 0.106, 0.106),
        },
      );

      chunk.forEach((item, idx) => {
        const iy = cursorY - 28 - idx * rowH;
        const line = `Ped ${item.pedido} | NF ${item.nf} | ${truncateText(item.cliente, 20)} | ${truncateText(item.desc, 48)}`;
        page.drawText(sanitizePdfText(line), {
          x: margin + 10,
          y: iy,
          size: 7.2,
          font: fontRegular,
          color: rgb(0.6, 0.106, 0.106),
        });
      });
      cursorY -= boxH + 14;
      issueIdx += chunk.length;
    }
  }

  // Checklist Header
  const drawChecklistHeader = (targetPage: typeof page, y: number) => {
    targetPage.drawText(sanitizePdfText('RESUMO ORDENADO DA ROTA (CHECKLIST DE CONFERENCIA)'), {
      x: margin,
      y,
      size: 9,
      font: fontBold,
      color: rgb(0.059, 0.09, 0.165),
    });

    targetPage.drawRectangle({
      x: margin,
      y: y - 22,
      width: width - margin * 2,
      height: 18,
      color: rgb(0.945, 0.961, 0.976),
    });

    const cols = [
      { label: 'ORD', x: margin + 6 },
      { label: 'EMP', x: margin + 36 },
      { label: 'PEDIDO', x: margin + 68 },
      { label: 'NF', x: margin + 114 },
      { label: 'CLIENTE / DESTINATARIO', x: margin + 174 },
      { label: 'VALOR NF', x: margin + 356 },
      { label: 'BOLETOS / STATUS', x: margin + 428 },
    ];
    cols.forEach((c) => {
      targetPage.drawText(sanitizePdfText(c.label), {
        x: c.x,
        y: y - 16,
        size: 7,
        font: fontBold,
        color: rgb(0.28, 0.33, 0.41),
      });
    });

    return y - 34;
  };

  if (cursorY < 130) {
    page = pdfDoc.addPage([595.28, 841.89]);
    cursorY = height - 48;
  }

  cursorY = drawChecklistHeader(page, cursorY - 4);

  records.forEach((rec, i) => {
    if (cursorY < 86) {
      page = pdfDoc.addPage([595.28, 841.89]);
      cursorY = drawChecklistHeader(page, height - 48);
    }

    if (i % 2 === 1) {
      page.drawRectangle({
        x: margin,
        y: cursorY - 4,
        width: width - margin * 2,
        height: 17,
        color: rgb(0.985, 0.99, 0.995),
      });
    }

    const rowTextColor = rgb(0.059, 0.09, 0.165);
    page.drawText(sanitizePdfText(formatOrderNumber(rec.orderIndex)), {
      x: margin + 6,
      y: cursorY + 1,
      size: 7.5,
      font: fontMono,
      color: rgb(0.39, 0.45, 0.55),
    });
    page.drawText(sanitizePdfText(rec.company), {
      x: margin + 36,
      y: cursorY + 1,
      size: 7.5,
      font: fontBold,
      color: rec.company === '0301' ? rgb(0.68, 0.37, 0.02) : rgb(0.11, 0.31, 0.85),
    });
    page.drawText(sanitizePdfText(rec.pedido), {
      x: margin + 68,
      y: cursorY + 1,
      size: 7.5,
      font: fontMono,
      color: rowTextColor,
    });
    page.drawText(sanitizePdfText(rec.nfNumber), {
      x: margin + 114,
      y: cursorY + 1,
      size: 7.5,
      font: fontMono,
      color: rgb(0.28, 0.33, 0.41),
    });
    page.drawText(sanitizePdfText(truncateText(rec.customerName, 31)), {
      x: margin + 174,
      y: cursorY + 1,
      size: 7.5,
      font: fontRegular,
      color: rowTextColor,
    });
    page.drawText(sanitizePdfText(formatCurrencyBRL(rec.value)), {
      x: margin + 356,
      y: cursorY + 1,
      size: 7.5,
      font: fontMono,
      color: rowTextColor,
    });

    const isConferenceNote = rec.status !== 'divergencia' && isMissingBoletoRecord(rec);
    const bolSummary =
      rec.status === 'divergencia'
        ? 'DIVERGENCIA'
        : rec.isBonificacao
          ? `OK (${getExemptEmptyCfopLabel(rec.cfop)})`
          : rec.isBoletoExemptBh
            ? 'OK - Dispensado (Rede BH)'
            : isConferenceNote
              ? 'Conferir (Dep./Cheq. ou Bol.)'
              : rec.boletos.length === 0 && rec.paymentCondition === 'avista_d1'
                ? 'Sem Boleto (A Vista/D+1)'
                : rec.boletos.length === 0 && rec.declaredDuplicates.length === 0
                  ? getExemptEmptyCfopLabel(rec.cfop)
                  : rec.boletos.length === 1
                    ? `1x ${rec.boletos[0].dueDate}`
                    : `${rec.boletos.length} parcelas`;

    page.drawText(sanitizePdfText(bolSummary), {
      x: margin + 428,
      y: cursorY + 1,
      size: 7,
      font: fontBold,
      color:
        rec.status === 'divergencia'
          ? rgb(0.86, 0.15, 0.15)
          : isConferenceNote
            ? rgb(0.68, 0.37, 0.02)
            : rec.isBonificacao ||
                (rec.boletos.length === 0 &&
                  (rec.paymentCondition === 'avista_d1' || rec.declaredDuplicates.length === 0))
              ? rgb(0.39, 0.45, 0.55)
              : rgb(0.02, 0.52, 0.36),
    });

    page.drawLine({
      start: { x: margin, y: cursorY - 4 },
      end: { x: width - margin, y: cursorY - 4 },
      thickness: 0.4,
      color: rgb(0.89, 0.91, 0.94),
    });

    cursorY -= 17;
  });

  // Footer signature lines on last cover page (ensure clean gap above lines)
  if (cursorY < 86) {
    page = pdfDoc.addPage([595.28, 841.89]);
  }
  page.drawLine({
    start: { x: margin, y: 56 },
    end: { x: margin + 210, y: 56 },
    thickness: 0.7,
    color: rgb(0.58, 0.64, 0.72),
  });
  page.drawText(sanitizePdfText('Conferente / Expedicao'), {
    x: margin,
    y: 44,
    size: 8,
    font: fontRegular,
    color: rgb(0.39, 0.45, 0.55),
  });

  page.drawLine({
    start: { x: width - margin - 210, y: 56 },
    end: { x: width - margin, y: 56 },
    thickness: 0.7,
    color: rgb(0.58, 0.64, 0.72),
  });
  page.drawText(sanitizePdfText('Motorista / Transportadora'), {
    x: width - margin - 210,
    y: 44,
    size: 8,
    font: fontRegular,
    color: rgb(0.39, 0.45, 0.55),
  });
}

function drawCoverageSummaryPages(
  pdfDoc: PDFDocument,
  fontRegular: PDFFont,
  fontBold: PDFFont,
  fontMono: PDFFont,
  summary: AuditSummary,
): void {
  const cov = summary.coverageSummary;
  if (cov.invoiceCount === 0) return;

  let page = pdfDoc.addPage([595.28, 841.89]);
  const { width, height } = page.getSize();
  const margin = 36;
  const nowStr = new Date().toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  const drawHeader = (targetPage: typeof page) => {
    targetPage.drawRectangle({
      x: 0,
      y: height - 74,
      width,
      height: 74,
      color: rgb(0.059, 0.09, 0.165),
    });
    targetPage.drawText(
      sanitizePdfText('RESUMO PARA COBERTURA FISCAL - EMPRESA 0301 (DISTRIBUIDORA IGARAPE LTDA)'),
      {
        x: margin,
        y: height - 34,
        size: 11.2,
        font: fontBold,
        color: rgb(1, 1, 1),
      },
    );
    targetPage.drawText(
      sanitizePdfText(
        `CNPJ: ${COMPANY_CONFIG['0301'].cnpjFormatted}  |  IE: ${COMPANY_CONFIG['0301'].inscricaoEstadual}  |  ${cov.invoiceCount} ${cov.invoiceCount === 1 ? 'Nota' : 'Notas'}  |  Emitido em ${nowStr}`,
      ),
      {
        x: margin,
        y: height - 53,
        size: 8,
        font: fontRegular,
        color: rgb(0.8, 0.85, 0.92),
      },
    );
  };

  drawHeader(page);
  let cursorY = height - 92;

  // Bloco 1 — Cards em Destaque com a Somatória Total
  page.drawText(sanitizePdfText('SOMATORIA TOTAL PARA EMISSAO DA COBERTURA'), {
    x: margin,
    y: cursorY,
    size: 8.5,
    font: fontBold,
    color: rgb(0.118, 0.227, 0.541),
  });
  cursorY -= 12;

  const cardGap = 12;
  const cardW = (width - margin * 2 - cardGap) / 2;
  const cardH = 68;

  const summaryCards = [
    {
      label: 'TOTAL AGUA 20 LITROS (020700003)',
      qty: `${formatQuantity(cov.agua20lQuantity)} UN`,
      value: `Valor total: ${formatCurrencyBRL(cov.agua20lValue)}`,
    },
    {
      label: 'TOTAL GARRAFAO VASILHAME PP (020100010)',
      qty: `${formatQuantity(cov.vasilhamePpQuantity)} UN`,
      value: `Valor total: ${formatCurrencyBRL(cov.vasilhamePpValue)}`,
    },
  ];

  summaryCards.forEach((card, idx) => {
    const x = margin + idx * (cardW + cardGap);
    page.drawRectangle({
      x,
      y: cursorY - cardH,
      width: cardW,
      height: cardH,
      color: rgb(0.937, 0.965, 1.0),
      borderColor: rgb(0.576, 0.773, 0.992),
      borderWidth: 1.2,
    });
    page.drawText(sanitizePdfText(card.label), {
      x: x + 12,
      y: cursorY - 17,
      size: 7.4,
      font: fontBold,
      color: rgb(0.118, 0.227, 0.541),
    });
    page.drawText(sanitizePdfText(card.qty), {
      x: x + 12,
      y: cursorY - 42,
      size: 21,
      font: fontBold,
      color: rgb(0.059, 0.09, 0.165),
    });
    page.drawText(sanitizePdfText(card.value), {
      x: x + 12,
      y: cursorY - 58,
      size: 8.5,
      font: fontBold,
      color: rgb(0.28, 0.33, 0.41),
    });
  });

  cursorY -= cardH + 12;

  if (cov.otherItems.length > 0) {
    const otherBoxH = 24 + cov.otherItems.length * 13;
    page.drawRectangle({
      x: margin,
      y: cursorY - otherBoxH,
      width: width - margin * 2,
      height: otherBoxH,
      color: rgb(0.973, 0.98, 0.988),
      borderColor: rgb(0.8, 0.84, 0.88),
      borderWidth: 1,
    });
    page.drawText(sanitizePdfText('OUTROS ITENS IDENTIFICADOS NA EMPRESA 0301'), {
      x: margin + 10,
      y: cursorY - 14,
      size: 7.4,
      font: fontBold,
      color: rgb(0.28, 0.33, 0.41),
    });
    cov.otherItems.forEach((item, idx) => {
      const label = item.code ? `${item.code} - ${item.description}` : item.description;
      const lineText = `${truncateText(label, 58)}   |   ${formatQuantity(item.quantity)} ${item.unit}   |   ${formatCurrencyBRL(item.value)}`;
      page.drawText(sanitizePdfText(lineText), {
        x: margin + 10,
        y: cursorY - 27 - idx * 13,
        size: 7.8,
        font: fontRegular,
        color: rgb(0.059, 0.09, 0.165),
      });
    });
    cursorY -= otherBoxH + 12;
  }

  // Bloco 2 — Tabela Detalhada das Notas da 0301 na Carga
  const drawDetailHeader = (targetPage: typeof page, y: number) => {
    targetPage.drawText(sanitizePdfText('DETALHAMENTO DAS NOTAS FISCAIS DA 0301 NA CARGA'), {
      x: margin,
      y,
      size: 9,
      font: fontBold,
      color: rgb(0.059, 0.09, 0.165),
    });

    targetPage.drawRectangle({
      x: margin,
      y: y - 22,
      width: width - margin * 2,
      height: 18,
      color: rgb(0.945, 0.961, 0.976),
    });

    const cols = [
      { label: 'NF-e', x: margin + 6 },
      { label: 'PEDIDO', x: margin + 60 },
      { label: 'CLIENTE / LOJA', x: margin + 108 },
      { label: 'PRODUTO', x: margin + 252 },
      { label: 'QTD', x: margin + 412 },
      { label: 'VALOR (R$)', x: margin + 462 },
    ];
    cols.forEach((c) => {
      targetPage.drawText(sanitizePdfText(c.label), {
        x: c.x,
        y: y - 16,
        size: 7,
        font: fontBold,
        color: rgb(0.28, 0.33, 0.41),
      });
    });
    return y - 34;
  };

  cursorY = drawDetailHeader(page, cursorY - 6);

  cov.detailRows.forEach((row, i) => {
    if (cursorY < 96) {
      page = pdfDoc.addPage([595.28, 841.89]);
      drawHeader(page);
      cursorY = drawDetailHeader(page, height - 92);
    }

    if (i % 2 === 1) {
      page.drawRectangle({
        x: margin,
        y: cursorY - 4,
        width: width - margin * 2,
        height: 17,
        color: rgb(0.985, 0.99, 0.995),
      });
    }

    const productDisplay = row.productCode
      ? `${row.productCode} - ${row.productDescription}`
      : row.productDescription;

    page.drawText(sanitizePdfText(row.nfNumber), {
      x: margin + 6,
      y: cursorY + 1,
      size: 7.2,
      font: fontMono,
      color: rgb(0.28, 0.33, 0.41),
    });
    page.drawText(sanitizePdfText(row.pedido), {
      x: margin + 60,
      y: cursorY + 1,
      size: 7.2,
      font: fontMono,
      color: rgb(0.059, 0.09, 0.165),
    });
    page.drawText(sanitizePdfText(truncateText(row.customerName, 26)), {
      x: margin + 108,
      y: cursorY + 1,
      size: 7.2,
      font: fontRegular,
      color: rgb(0.059, 0.09, 0.165),
    });
    page.drawText(sanitizePdfText(truncateText(productDisplay, 31)), {
      x: margin + 252,
      y: cursorY + 1,
      size: 7,
      font: fontRegular,
      color: rgb(0.059, 0.09, 0.165),
    });
    page.drawText(sanitizePdfText(`${formatQuantity(row.quantity)} ${row.unit}`), {
      x: margin + 412,
      y: cursorY + 1,
      size: 7.2,
      font: fontMono,
      color: rgb(0.059, 0.09, 0.165),
    });
    page.drawText(sanitizePdfText(formatCurrencyBRL(row.value)), {
      x: margin + 462,
      y: cursorY + 1,
      size: 7.2,
      font: fontMono,
      color: rgb(0.059, 0.09, 0.165),
    });

    page.drawLine({
      start: { x: margin, y: cursorY - 4 },
      end: { x: width - margin, y: cursorY - 4 },
      thickness: 0.4,
      color: rgb(0.89, 0.91, 0.94),
    });

    cursorY -= 17;
  });

  // Respiro vertical de 18pt abaixo da última linha + quebra automática
  const totalBoxH = 26;
  const lastRowLineY = cursorY + 13;
  let totalBoxTopY = lastRowLineY - 18;

  if (totalBoxTopY - totalBoxH < 64) {
    page = pdfDoc.addPage([595.28, 841.89]);
    drawHeader(page);
    totalBoxTopY = height - 96;
  }

  page.drawRectangle({
    x: margin,
    y: totalBoxTopY - totalBoxH,
    width: width - margin * 2,
    height: totalBoxH,
    color: rgb(0.937, 0.965, 1.0),
    borderColor: rgb(0.576, 0.773, 0.992),
    borderWidth: 1.1,
  });
  page.drawText(sanitizePdfText('TOTAL GERAL EMPRESA 0301 (COBERTURA)'), {
    x: margin + 10,
    y: totalBoxTopY - 16.5,
    size: 8.2,
    font: fontBold,
    color: rgb(0.118, 0.227, 0.541),
  });
  page.drawText(sanitizePdfText(`${formatQuantity(cov.totalQuantity)} UN`), {
    x: margin + 412,
    y: totalBoxTopY - 16.5,
    size: 8.2,
    font: fontBold,
    color: rgb(0.059, 0.09, 0.165),
  });
  page.drawText(sanitizePdfText(formatCurrencyBRL(cov.totalValue)), {
    x: margin + 462,
    y: totalBoxTopY - 16.5,
    size: 8.2,
    font: fontBold,
    color: rgb(0.059, 0.09, 0.165),
  });

  page.drawText(
    sanitizePdfText(
      'Folha dedicada para conferencia e emissao de cobertura fiscal - Empresa 0301 (DISTRIBUIDORA IGARAPE LTDA)',
    ),
    {
      x: margin,
      y: 36,
      size: 7.2,
      font: fontRegular,
      color: rgb(0.45, 0.5, 0.58),
    },
  );
}

const activeObjectUrls = new Set<string>();
const activeRevokeTimers = new Set<number>();

export function revokeAllDownloadUrls(): void {
  for (const timerId of activeRevokeTimers) {
    window.clearTimeout(timerId);
  }
  activeRevokeTimers.clear();

  for (const url of activeObjectUrls) {
    URL.revokeObjectURL(url);
  }
  activeObjectUrls.clear();
}

function triggerPdfDownload(bytes: Uint8Array, fileName: string): void {
  const blob = new Blob([bytes as BlobPart], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  activeObjectUrls.add(url);

  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);

  const timerId = window.setTimeout(() => {
    activeRevokeTimers.delete(timerId);
    if (activeObjectUrls.delete(url)) {
      URL.revokeObjectURL(url);
    }
  }, 4000);
  activeRevokeTimers.add(timerId);
}

function groupConsecutivePageSpans<T extends { fileId: string; pageIndex: number }>(
  items: T[],
): Array<{ fileId: string; pageIndices: number[] }> {
  const spans: Array<{ fileId: string; pageIndices: number[] }> = [];
  for (const item of items) {
    const last = spans[spans.length - 1];
    if (last && last.fileId === item.fileId) {
      last.pageIndices.push(item.pageIndex);
    } else {
      spans.push({ fileId: item.fileId, pageIndices: [item.pageIndex] });
    }
  }
  return spans;
}

export async function exportReorderedBoletosPdf(
  records: InvoiceRecord[],
  boletoFiles: UploadedPdfFile[],
): Promise<void> {
  const outDoc = await PDFDocument.create();
  const fileMap = new Map(boletoFiles.map((f) => [f.id, f]));
  const loadedBoletoDocs = new Map<string, PDFDocument>();

  const getCachedBoletoDoc = async (fileId: string): Promise<PDFDocument | undefined> => {
    const cached = loadedBoletoDocs.get(fileId);
    if (cached) return cached;
    const file = fileMap.get(fileId);
    if (!file) return undefined;
    const doc = await PDFDocument.load(new Uint8Array(file.rawBytes), { ignoreEncryption: true });
    loadedBoletoDocs.set(fileId, doc);
    return doc;
  };

  try {
    const orderedBoletoRefs = records.flatMap((rec) =>
      rec.boletos.map((bol) => ({ fileId: bol.sourceFileId, pageIndex: bol.sourcePageIndex })),
    );
    const spans = groupConsecutivePageSpans(orderedBoletoRefs);

    let copiedCount = 0;
    for (const span of spans) {
      const srcDoc = await getCachedBoletoDoc(span.fileId);
      if (!srcDoc) continue;
      const copiedPages = await outDoc.copyPages(srcDoc, span.pageIndices);
      for (const copied of copiedPages) {
        outDoc.addPage(copied);
      }
      copiedCount += copiedPages.length;
      if (copiedCount % 15 === 0) {
        await yieldToMainThread();
      }
    }

    if (outDoc.getPageCount() === 0) {
      throw new Error('Nenhum boleto vinculado encontrado para exportação.');
    }

    const bytes = await outDoc.save();
    triggerPdfDownload(bytes, 'boletos_reordenados_rota.pdf');
  } finally {
    loadedBoletoDocs.clear();
  }
}

export async function exportFinalInterleavedPdf(
  records: InvoiceRecord[],
  summary: AuditSummary,
  allUploadedFiles: UploadedPdfFile[],
): Promise<void> {
  const outDoc = await PDFDocument.create();
  const fontRegular = await outDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await outDoc.embedFont(StandardFonts.HelveticaBold);
  const fontMono = await outDoc.embedFont(StandardFonts.CourierBold);

  // Page 1: Executive Audit Cover Sheet
  drawCoverPages(outDoc, fontRegular, fontBold, fontMono, records, summary);

  // Page 2 (dedicated): Resumo para Cobertura Fiscal — Empresa 0301
  if (summary.coverageSummary.invoiceCount > 0) {
    drawCoverageSummaryPages(outDoc, fontRegular, fontBold, fontMono, summary);
  }

  // Cache each decoded source PDFDocument once (Map<fileId, PDFDocument>) for binary copyPages
  const fileMap = new Map(allUploadedFiles.map((f) => [f.id, f]));
  const loadedSourceDocs = new Map<string, PDFDocument>();

  const getCachedSourceDoc = async (fileId: string): Promise<PDFDocument | undefined> => {
    const cached = loadedSourceDocs.get(fileId);
    if (cached) return cached;
    const file = fileMap.get(fileId);
    if (!file) return undefined;
    const doc = await PDFDocument.load(new Uint8Array(file.rawBytes), { ignoreEncryption: true });
    loadedSourceDocs.set(fileId, doc);
    return doc;
  };

  try {
    let processedPages = 0;
    for (const rec of records) {
      const nfSpans = groupConsecutivePageSpans(rec.sourcePages);
      for (const span of nfSpans) {
        const nfDoc = await getCachedSourceDoc(span.fileId);
        if (!nfDoc) continue;
        const copiedNfPages = await outDoc.copyPages(nfDoc, span.pageIndices);
        for (const copiedNfPage of copiedNfPages) {
          outDoc.addPage(copiedNfPage);
        }
        processedPages += copiedNfPages.length;
      }

      const boletoSpans = groupConsecutivePageSpans(
        rec.boletos.map((b) => ({ fileId: b.sourceFileId, pageIndex: b.sourcePageIndex })),
      );
      for (const span of boletoSpans) {
        const bolDoc = await getCachedSourceDoc(span.fileId);
        if (!bolDoc) continue;
        const copiedBolPages = await outDoc.copyPages(bolDoc, span.pageIndices);
        for (const copiedBol of copiedBolPages) {
          outDoc.addPage(copiedBol);
        }
        processedPages += copiedBolPages.length;
      }

      if (processedPages >= 15) {
        processedPages = 0;
        await yieldToMainThread();
      }
    }

    const bytes = await outDoc.save();
    triggerPdfDownload(bytes, 'carga_intercalada_impressao.pdf');
  } finally {
    loadedSourceDocs.clear();
  }
}
