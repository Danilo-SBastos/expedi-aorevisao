import { PDFDocument, StandardFonts, rgb, type PDFFont } from 'pdf-lib';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  COMPANY_CONFIG,
  type AuditSummary,
  type BoletoItem,
  type CompanyCode,
  type DeclaredDuplicate,
  type FileSlotKey,
  type InvoiceRecord,
  type UploadedBoletoFile,
} from '../types/audit';
import { validateCfopAndNatureza } from './auditEngine';
import {
  formatCnpjOrCpf,
  formatCurrencyBRL,
  formatOrderNumber,
  formatWeightKg,
  normalizeDigits,
  onlyDigits,
  padNf,
  parseBrDateToSortKey,
  parseBrazilianNumber,
} from './formatters';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

interface ExtractedPdfPage {
  pageIndex: number; // 0-indexed
  pageNumber: number; // 1-indexed
  lines: string[];
  text: string;
}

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

export async function getPdfPageCount(buffer: ArrayBuffer): Promise<number> {
  const copy = buffer.slice(0);
  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(copy) });
  const pdf = await loadingTask.promise;
  return pdf.numPages;
}

async function extractPagesStructuredText(buffer: ArrayBuffer): Promise<ExtractedPdfPage[]> {
  const copy = buffer.slice(0);
  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(copy) });
  const pdf = await loadingTask.promise;
  const pages: ExtractedPdfPage[] = [];

  for (let i = 1; i <= pdf.numPages; i += 1) {
    const page = await pdf.getPage(i);
    const content = await page.getTextContent();

    interface PositionedChunk {
      str: string;
      x: number;
      y: number;
    }

    const chunks: PositionedChunk[] = [];
    for (const item of content.items) {
      if ('str' in item && item.str.trim().length > 0) {
        const transform = item.transform as number[];
        chunks.push({
          str: item.str,
          x: transform[4] ?? 0,
          y: transform[5] ?? 0,
        });
      }
    }

    // Group chunks into horizontal lines (Y within 3pt)
    chunks.sort((a, b) => {
      if (Math.abs(b.y - a.y) > 3) return b.y - a.y;
      return a.x - b.x;
    });

    const lineGroups: PositionedChunk[][] = [];
    for (const chunk of chunks) {
      const lastGroup = lineGroups[lineGroups.length - 1];
      if (!lastGroup || Math.abs(lastGroup[0].y - chunk.y) > 3) {
        lineGroups.push([chunk]);
      } else {
        lastGroup.push(chunk);
      }
    }

    const lines = lineGroups.map((group) => {
      group.sort((a, b) => a.x - b.x);
      return group
        .map((c) => c.str.trim())
        .filter(Boolean)
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
    });

    pages.push({
      pageIndex: i - 1,
      pageNumber: i,
      lines,
      text: lines.join('\n'),
    });
  }

  return pages;
}

function extractAllCnpjs(text: string): string[] {
  const matches = text.match(/\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}/g) ?? [];
  return Array.from(new Set(matches.map((m) => onlyDigits(m))));
}

function detectCompanyAndIssuerCnpj(
  text: string,
  fallbackCompany: CompanyCode,
): { company: CompanyCode; issuerCnpj: string } {
  const cnpjs = extractAllCnpjs(text);
  const digitsOnly = onlyDigits(text);

  if (
    cnpjs.includes(COMPANY_CONFIG['0301'].cnpjDigits) ||
    digitsOnly.includes(COMPANY_CONFIG['0301'].cnpjDigits)
  ) {
    return {
      company: '0301',
      issuerCnpj: COMPANY_CONFIG['0301'].cnpjDigits,
    };
  }

  if (
    cnpjs.includes(COMPANY_CONFIG['0202'].cnpjDigits) ||
    digitsOnly.includes(COMPANY_CONFIG['0202'].cnpjDigits)
  ) {
    return {
      company: '0202',
      issuerCnpj: COMPANY_CONFIG['0202'].cnpjDigits,
    };
  }

  return {
    company: fallbackCompany,
    issuerCnpj: COMPANY_CONFIG[fallbackCompany].cnpjDigits,
  };
}

function extractAccessKey(text: string): string | undefined {
  // 44 digits possibly separated by spaces every 4 digits
  const spacedMatch = text.match(/(?:\d{4}[\s.-]?){10}\d{4}/);
  if (spacedMatch) {
    const clean = onlyDigits(spacedMatch[0]);
    if (clean.length === 44) return clean;
  }
  const plainMatch = text.match(/\b(\d{44})\b/);
  return plainMatch ? plainMatch[1] : undefined;
}

function extractDanfeNfNumber(lines: string[], fullText: string): string | undefined {
  // TOTVS DANFE typically has "Nº. 000375360" or "N. 000375360" or "Nº 000.375.360"
  const flat = lines.join(' ');
  const patterns = [
    /(?:N[º°.]?\s*|NF-?e?\s*N[º°.]?\s*)[:.]?\s*(0\d{2}[.\s]?\d{3}[.\s]?\d{3}|\d{3}[.\s]?\d{3}[.\s]?\d{3})/i,
    /\bN[º°.]\s*(\d{5,9})\b/i,
    /\bDANFE\b[\s\S]{0,120}?\b(\d{3}\.?\d{3}\.?\d{3})\b/i,
    /\b(000\d{6})\b/,
  ];

  for (const regex of patterns) {
    const match = flat.match(regex) || fullText.match(regex);
    if (match?.[1]) {
      const digits = onlyDigits(match[1]);
      if (digits.length >= 4 && digits.length <= 9) {
        return padNf(digits);
      }
    }
  }

  // Fallback from 44-digit Chave de Acesso (digits 25..34 are the 9-digit NF number)
  const accessKey = extractAccessKey(fullText);
  if (accessKey && accessKey.length === 44) {
    return accessKey.slice(25, 34);
  }

  return undefined;
}

function extractFolhaInfo(text: string): { current: number; total: number } | undefined {
  const match = text.match(/(?:FOLHA|FL\.?)\s*(\d{1,2})\s*\/\s*(\d{1,2})/i);
  if (!match) return undefined;
  return {
    current: Number(match[1]),
    total: Number(match[2]),
  };
}

function findLineValueAfterLabel(lines: string[], labelRegex: RegExp): string | undefined {
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (labelRegex.test(line)) {
      const after = line.replace(labelRegex, '').replace(/^[:.\s-]+/, '').trim();
      if (after.length > 0 && !/^(CNPJ|CPF|DATA|INSCRI|CEP|FONE)/i.test(after)) {
        return after;
      }
      if (i + 1 < lines.length) {
        return lines[i + 1].trim();
      }
    }
  }
  return undefined;
}

function extractNaturezaOperacao(lines: string[]): string {
  for (let i = 0; i < lines.length; i += 1) {
    if (/NATUREZA\s+DA\s+OPERA[ÇC][ÃA]O/i.test(lines[i])) {
      // Often same line contains "NATUREZA DA OPERAÇÃO PROTOCOLO DE AUTORIZAÇÃO..."
      // and next line has "VENDA PRODUCAO ESTAB 13126..."
      const next = lines[i + 1] ?? '';
      const cleaned = next
        .replace(/\b\d{15}\b.*$/, '') // strip protocolo authorization number
        .replace(/\b\d{2}\/\d{2}\/\d{4}.*$/, '')
        .trim();
      if (cleaned && !/INSCRI[ÇC][ÃA]O/i.test(cleaned)) {
        return cleaned;
      }
      const inline = lines[i]
        .replace(/.*NATUREZA\s+DA\s+OPERA[ÇC][ÃA]O\s*/i, '')
        .replace(/PROTOCOLO.*$/i, '')
        .trim();
      if (inline) return inline;
    }
  }
  return '';
}

function extractCfop(lines: string[], text: string): string {
  // Check explicit known CFOPs in product item lines or CFOP field
  const knownMatch = text.match(/\b(5401|5405|5910)\b/);
  if (knownMatch) return knownMatch[1];

  for (let i = 0; i < lines.length; i += 1) {
    if (/\bCFOP\b/i.test(lines[i])) {
      const m = (lines[i] + ' ' + (lines[i + 1] ?? '')).match(/\b([123567]\d{3})\b/);
      if (m) return m[1];
    }
  }

  const genericMatch = text.match(/\b([56]\d{3})\b/);
  return genericMatch ? genericMatch[1] : '';
}

function extractCustomerInfo(
  lines: string[],
  issuerCnpj: string,
): { name: string; cnpjDigits: string; city: string } {
  let destStartIdx = lines.findIndex((l) => /DESTINAT[ÁA]RIO\s*\/?\s*REMETENTE/i.test(l));
  if (destStartIdx === -1) destStartIdx = 0;

  const sliceEnd = Math.min(lines.length, destStartIdx + 18);
  const destSlice = lines.slice(destStartIdx, sliceEnd);
  const destText = destSlice.join('\n');

  // Customer CNPJ/CPF: first document inside Destinatário section not equal to issuer CNPJ
  const cnpjs = extractAllCnpjs(destText).filter(
    (c) => c !== issuerCnpj && c !== COMPANY_CONFIG['0202'].cnpjDigits && c !== COMPANY_CONFIG['0301'].cnpjDigits,
  );
  let cnpjDigits = cnpjs[0] ?? '';

  if (!cnpjDigits) {
    const cpfMatch = destText.match(/\b(\d{3}\.\d{3}\.\d{3}-\d{2})\b/);
    if (cpfMatch) cnpjDigits = onlyDigits(cpfMatch[1]);
  }

  // Customer Name: look after NOME / RAZÃO SOCIAL
  let name = '';
  for (let i = 0; i < destSlice.length; i += 1) {
    if (/NOME\s*\/?\s*RAZ[ÃA]O\s*SOCIAL/i.test(destSlice[i])) {
      const candidate = (destSlice[i + 1] ?? '')
        .replace(/\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}.*$/, '')
        .replace(/\d{3}\.\d{3}\.\d{3}-\d{2}.*$/, '')
        .replace(/\d{2}\/\d{2}\/\d{4}.*$/, '')
        .trim();
      if (candidate && !/CNPJ|ENDERE[ÇC]O|BAIRRO/i.test(candidate)) {
        name = candidate;
        break;
      }
    }
  }

  if (!name) {
    const inlineMatch = destText.match(
      /(?:NOME\s*\/?\s*RAZ[ÃA]O\s*SOCIAL|DESTINAT[ÁA]RIO)\s*[:.]?\s*([A-ZÀ-Ú0-9\s.&/-]{4,60})/i,
    );
    if (inlineMatch) name = inlineMatch[1].trim();
  }

  // City
  let city = '';
  for (let i = 0; i < destSlice.length; i += 1) {
    if (/MUNIC[ÍI]PIO/i.test(destSlice[i])) {
      const candidate = (destSlice[i + 1] ?? '')
        .replace(/\b(?:MG|SP|RJ|BA|GO|PR|SC|RS|ES|DF|PE|CE)\b.*$/i, '')
        .replace(/\d{2,}.*$/, '')
        .trim();
      if (candidate && !/FONE|FAX|UF|INSCRI/i.test(candidate)) {
        city = candidate;
        break;
      }
    }
  }

  return {
    name: name || 'Destinatário não identificado',
    cnpjDigits,
    city: city || 'Não informada',
  };
}

function extractDeclaredDuplicates(text: string): DeclaredDuplicate[] {
  const results: DeclaredDuplicate[] = [];
  const regex = /\b(\d{3})\s*[|\s-]+\s*(\d{2}\/\d{2}\/\d{4})\s*[|\s-]+\s*(?:R\$\s*)?([\d.]+,\d{2})/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    results.push({
      parcel: match[1],
      dueDate: match[2],
      amount: parseBrazilianNumber(match[3]),
    });
  }
  return results;
}

function extractPedido(text: string): string {
  // Generic extraction from Dados Adicionais: /Num.Pedido: xxxxxx (any numeric sequence)
  const numPedidoMatch = text.match(/Num\.?\s*Pedido\s*:\s*(\d+)/i);
  if (numPedidoMatch?.[1]) return numPedidoMatch[1];

  const genericMatch = text.match(/PEDIDO\s*(?:N[º°.]?)?\s*[:#-]?\s*(\d+)/i);
  if (genericMatch?.[1]) return genericMatch[1];

  return 'N/D';
}

function extractTotalsAndLogistics(lines: string[], text: string): {
  value: number;
  grossWeightKg: number;
  volumes: number;
} {
  let value = 0;
  for (let i = 0; i < lines.length; i += 1) {
    if (/VALOR\s+TOTAL\s+DA\s+NOTA/i.test(lines[i])) {
      const windowText = `${lines[i]} ${lines[i + 1] ?? ''}`;
      const nums = windowText.match(/([\d.]+,\d{2})/g);
      if (nums && nums.length > 0) {
        value = parseBrazilianNumber(nums[nums.length - 1]);
        break;
      }
    }
  }
  if (!value) {
    const valMatch = text.match(
      /(?:VALOR\s+TOTAL\s+(?:DA\s+)?NOTA|TOTAL\s+DA\s+NF-?E?)\s*[:R$]*\s*([\d.]+,\d{2})/i,
    );
    if (valMatch) value = parseBrazilianNumber(valMatch[1]);
  }

  let grossWeightKg = 0;
  for (let i = 0; i < lines.length; i += 1) {
    if (/PESO\s+BRUTO/i.test(lines[i])) {
      const windowText = `${lines[i]} ${lines[i + 1] ?? ''}`;
      const m = windowText.match(/(\d+(?:\.\d{3})*,\d{1,3}|\d+(?:\.\d{3})*)/);
      if (m) {
        grossWeightKg = parseBrazilianNumber(m[1]);
        break;
      }
    }
  }

  let volumes = 0;
  for (let i = 0; i < lines.length; i += 1) {
    if (/TRANSPORTADOR\s*\/?\s*VOLUMES/i.test(lines[i])) {
      const slice = lines.slice(i, i + 8).join(' ');
      const qMatch = slice.match(/QUANTIDADE[\s\S]{0,60}?\b(\d{1,5})\b/i);
      if (qMatch) {
        volumes = Number(qMatch[1]) || 0;
        break;
      }
    }
  }

  return { value, grossWeightKg, volumes };
}

export async function parseInvoicePdf(
  buffer: ArrayBuffer,
  slotCompany: CompanyCode,
  sourceSlot: FileSlotKey,
): Promise<InvoiceRecord[]> {
  const pages = await extractPagesStructuredText(buffer);

  interface PageGroup {
    nfNumber?: string;
    accessKey?: string;
    pages: ExtractedPdfPage[];
  }

  const groups: PageGroup[] = [];

  for (const page of pages) {
    const nfNumber = extractDanfeNfNumber(page.lines, page.text);
    const accessKey = extractAccessKey(page.text);
    const folha = extractFolhaInfo(page.text);
    const lastGroup = groups[groups.length - 1];

    const sameAccessKey =
      Boolean(lastGroup?.accessKey && accessKey && lastGroup.accessKey === accessKey);
    const sameNf =
      Boolean(
        lastGroup?.nfNumber &&
          nfNumber &&
          normalizeDigits(lastGroup.nfNumber) === normalizeDigits(nfNumber),
      );
    const isContinuationFolha = Boolean(lastGroup && folha && folha.current > 1);

    if (lastGroup && (sameAccessKey || sameNf || isContinuationFolha)) {
      lastGroup.pages.push(page);
      if (!lastGroup.accessKey && accessKey) lastGroup.accessKey = accessKey;
      if (!lastGroup.nfNumber && nfNumber) lastGroup.nfNumber = nfNumber;
    } else {
      groups.push({
        nfNumber,
        accessKey,
        pages: [page],
      });
    }
  }

  return groups.map((group, idx) => {
    const firstPage = group.pages[0];
    const combinedText = group.pages.map((p) => p.text).join('\n');
    const combinedLines = group.pages.flatMap((p) => p.lines);

    const { company, issuerCnpj } = detectCompanyAndIssuerCnpj(combinedText, slotCompany);
    const nfNumber = group.nfNumber || padNf(String(idx + 1));
    const nfNormalized = normalizeDigits(nfNumber);
    const serieMatch = combinedText.match(/S[ÉE]RIE\s*[:.]?\s*(\d{1,3})/i);
    const dateMatch = firstPage.text.match(/\b(\d{2}\/\d{2}\/\d{4})\b/);

    const customer = extractCustomerInfo(firstPage.lines, issuerCnpj);
    const naturezaOperacao = extractNaturezaOperacao(firstPage.lines);
    const cfop = extractCfop(combinedLines, combinedText);
    const cfopAudit = validateCfopAndNatureza(cfop, naturezaOperacao);
    const pedido = extractPedido(combinedText);
    const { value, grossWeightKg, volumes } = extractTotalsAndLogistics(
      firstPage.lines,
      combinedText,
    );
    const declaredDuplicates = extractDeclaredDuplicates(combinedText);

    return {
      id: `${sourceSlot}-${nfNormalized}-${idx + 1}`,
      orderIndex: idx + 1,
      company,
      issuerCnpj,
      pedido,
      nfNumber,
      nfNormalized,
      accessKey: group.accessKey,
      serie: serieMatch ? serieMatch[1].padStart(3, '0') : '001',
      issueDate: dateMatch ? dateMatch[1] : 'Não identificada',
      customerName: customer.name,
      customerCnpj: formatCnpjOrCpf(customer.cnpjDigits),
      customerCnpjDigits: customer.cnpjDigits,
      city: customer.city,
      cfop: cfop || 'N/D',
      naturezaOperacao: naturezaOperacao || 'Não identificada',
      operationLabel: cfopAudit.operationLabel,
      cfopValid: cfopAudit.valid,
      isBonificacao: cfopAudit.isBonificacao,
      requiresCoverageCopy: company === '0301',
      coverageCopyDone: false,
      value,
      grossWeightKg,
      volumes,
      declaredDuplicates,
      boletos: [],
      sourcePageIndices: group.pages.map((p) => p.pageIndex),
      sourcePdfId: sourceSlot,
      rawTextPages: group.pages.map((p) => ({
        pageNumber: p.pageNumber,
        text: p.text,
      })),
      divergenceReasons: [],
      status: 'ok',
    };
  });
}

function splitFirstBoletoCopy(pageText: string): { primaryHalf: string; fullPage: string } {
  // TOTVS / BB boleto has "Recibo do Pagador" (top) and "Ficha de Compensação" (bottom)
  // Always prioritize the first copy on the page to avoid duplicate extraction
  const markerIdx = pageText.search(/Ficha\s+de\s+Compensa[çc][ãa]o/i);
  if (markerIdx > 80) {
    return {
      primaryHalf: pageText.slice(0, markerIdx),
      fullPage: pageText,
    };
  }
  return {
    primaryHalf: pageText,
    fullPage: pageText,
  };
}

function parseDocumentNumberToBaseNf(docRaw: string): {
  nfBaseNumber?: string;
  nfNumber?: string;
  installmentNumber?: number;
  installmentHint?: string;
} {
  const cleaned = docRaw.trim();
  if (!cleaned) return {};

  // Examples: "000375361/1", "375361-2", "000375361/01", "000375361"
  const splitMatch = cleaned.match(/^(\d{3,9})(?:\s*[/-]\s*(\d{1,2}))?/);
  if (!splitMatch) return {};

  const nfDigits = splitMatch[1];
  const parcelNum = splitMatch[2] ? Number(splitMatch[2]) : undefined;

  return {
    nfBaseNumber: normalizeDigits(nfDigits),
    nfNumber: padNf(nfDigits),
    installmentNumber: parcelNum,
    installmentHint: parcelNum ? `${parcelNum}` : undefined,
  };
}

export async function parseBoletosPdf(
  buffer: ArrayBuffer,
  sourceFileId: string,
  sourceFileName: string,
): Promise<BoletoItem[]> {
  const pages = await extractPagesStructuredText(buffer);

  return pages.map((page) => {
    const { primaryHalf, fullPage } = splitFirstBoletoCopy(page.text);
    const primaryLines = primaryHalf.split('\n');

    // 1) Beneficiário CNPJ (distinguish 0202 vs 0301)
    const primaryCnpjs = extractAllCnpjs(primaryHalf);
    const allCnpjs = extractAllCnpjs(fullPage);
    const combinedCnpjs = primaryCnpjs.length > 0 ? primaryCnpjs : allCnpjs;

    let beneficiaryCnpj: string | undefined;
    if (combinedCnpjs.includes(COMPANY_CONFIG['0202'].cnpjDigits)) {
      beneficiaryCnpj = COMPANY_CONFIG['0202'].cnpjDigits;
    } else if (combinedCnpjs.includes(COMPANY_CONFIG['0301'].cnpjDigits)) {
      beneficiaryCnpj = COMPANY_CONFIG['0301'].cnpjDigits;
    } else {
      beneficiaryCnpj = combinedCnpjs[0];
    }

    // 2) Pagador CPF/CNPJ (excluding Beneficiário CNPJ)
    const payerCandidates = allCnpjs.filter(
      (c) =>
        c !== beneficiaryCnpj &&
        c !== COMPANY_CONFIG['0202'].cnpjDigits &&
        c !== COMPANY_CONFIG['0301'].cnpjDigits,
    );
    let payerCnpj: string | undefined = payerCandidates[0];
    if (!payerCnpj) {
      const pagadorBlock = fullPage.match(/(?:Pagador|Sacado)[\s\S]{0,160}?(\d{3}\.\d{3}\.\d{3}-\d{2}|\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2})/i);
      if (pagadorBlock) {
        payerCnpj = onlyDigits(pagadorBlock[1]);
      }
    }

    // 3) Pagador Name
    let payerName: string | undefined;
    const pagadorLine = findLineValueAfterLabel(primaryLines, /Pagador|Sacado/i) ||
      findLineValueAfterLabel(page.lines, /Pagador|Sacado/i);
    if (pagadorLine) {
      payerName = pagadorLine
        .replace(/[-–]\s*CNPJ.*$/i, '')
        .replace(/CPF\/CNPJ.*$/i, '')
        .replace(/\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}.*$/, '')
        .trim();
    }

    // 4) Núm. do documento (first occurrence on page)
    let documentNumberRaw = '';
    const docInline =
      primaryHalf.match(/N[úu]m\.?\s*(?:do\s*)?Documento\s*[:.]?\s*([0-9]+(?:\s*[/-]\s*\d{1,2})?)/i) ||
      fullPage.match(/N[úu]m\.?\s*(?:do\s*)?Documento\s*[:.]?\s*([0-9]+(?:\s*[/-]\s*\d{1,2})?)/i);

    if (docInline?.[1]) {
      documentNumberRaw = docInline[1].replace(/\s+/g, '');
    } else {
      const docLine = findLineValueAfterLabel(primaryLines, /N[úu]m\.?\s*(?:do\s*)?Documento/i) ||
        findLineValueAfterLabel(page.lines, /N[úu]m\.?\s*(?:do\s*)?Documento/i);
      const tokenMatch = docLine?.match(/\b(\d{4,9}(?:[/-]\d{1,2})?)\b/);
      if (tokenMatch) documentNumberRaw = tokenMatch[1];
    }

    const parsedDoc = parseDocumentNumberToBaseNf(documentNumberRaw);

    // 5) Data de Vencimento (first occurrence)
    const dueMatch =
      primaryHalf.match(/Vencimento\s*[:.]?\s*(\d{2}\/\d{2}\/\d{4})/i) ||
      fullPage.match(/Vencimento\s*[:.]?\s*(\d{2}\/\d{2}\/\d{4})/i) ||
      primaryHalf.match(/\b(\d{2}\/\d{2}\/\d{4})\b/);
    let dueDate = dueMatch ? dueMatch[1] : '';
    if (!dueDate) {
      const dueLine = findLineValueAfterLabel(primaryLines, /Vencimento/i);
      const m = dueLine?.match(/(\d{2}\/\d{2}\/\d{4})/);
      if (m) dueDate = m[1];
    }
    if (!dueDate) dueDate = '31/12/2099';

    // 6) (=) Valor do Documento (first occurrence)
    const amountMatch =
      primaryHalf.match(/(?:\(=\)\s*)?Valor\s+(?:do\s+)?Documento\s*[:R$]*\s*([\d.]+,\d{2})/i) ||
      fullPage.match(/(?:\(=\)\s*)?Valor\s+(?:do\s+)?Documento\s*[:R$]*\s*([\d.]+,\d{2})/i);
    let amount = amountMatch ? parseBrazilianNumber(amountMatch[1]) : 0;
    if (!amount) {
      const valLine = findLineValueAfterLabel(primaryLines, /(?:\(=\)\s*)?Valor\s+(?:do\s+)?Documento/i);
      const m = valLine?.match(/([\d.]+,\d{2})/);
      if (m) amount = parseBrazilianNumber(m[1]);
    }
    if (!amount) {
      const fallbackCurrency = primaryHalf.match(/R\$\s*([\d.]+,\d{2})/);
      if (fallbackCurrency) amount = parseBrazilianNumber(fallbackCurrency[1]);
    }

    // 7) Optional Pedido, Nosso Número, Linha Digitável
    const pedidoMatch = fullPage.match(/(?:Num\.?\s*)?Pedido\s*[:#-]?\s*(\d+)/i);
    const nossoNumMatch =
      primaryHalf.match(/Nosso\s+N[úu]mero\s*[:.]?\s*([\d./-]{5,24})/i) ||
      fullPage.match(/Nosso\s+N[úu]mero\s*[:.]?\s*([\d./-]{5,24})/i);
    const linhaMatch = fullPage.match(
      /(\d{5}\.\d{5}\s+\d{5}\.\d{6}\s+\d{5}\.\d{6}\s+\d\s+\d{14})/,
    );

    const parcelExplicit = fullPage.match(/Parc(?:ela)?\s*[:.]?\s*(\d{1,2}\s*\/\s*\d{1,2})/i);

    return {
      id: `bol-${sourceFileId}-p${page.pageNumber}`,
      installmentLabel: parcelExplicit
        ? parcelExplicit[1].replace(/\s+/g, '')
        : parsedDoc.installmentHint
          ? `${parsedDoc.installmentHint}/?`
          : '1/1',
      installmentNumber: parsedDoc.installmentNumber,
      documentNumberRaw: documentNumberRaw || `Pag.${page.pageNumber}`,
      nfBaseNumber: parsedDoc.nfBaseNumber,
      nfNumber: parsedDoc.nfNumber,
      pedido: pedidoMatch?.[1],
      beneficiaryCnpj,
      payerCnpj,
      payerName,
      dueDate,
      dueDateSortKey: parseBrDateToSortKey(dueDate),
      amount,
      nossoNumero: nossoNumMatch?.[1],
      linhaDigitavel: linhaMatch?.[1],
      sourceFileId,
      sourceFileName,
      sourcePageIndex: page.pageIndex,
      sourcePdfId: 'boletos',
      rawText: page.text,
    };
  });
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

  // Official Fiscal Mirror Block (Empresas Emitentes presentes na carga)
  const activeCompanies = (['0202', '0301'] as CompanyCode[]).filter((code) =>
    records.some((r) => r.company === code),
  );
  const companiesToShow: CompanyCode[] =
    activeCompanies.length > 0 ? activeCompanies : ['0202'];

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

  // KPI strip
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
    page.drawText(sanitizePdfText(kpi.label), {
      x: x + 8,
      y: kpiY + 36,
      size: 6.5,
      font: fontBold,
      color: rgb(0.28, 0.33, 0.41),
    });
    page.drawText(sanitizePdfText(kpi.value), {
      x: x + 8,
      y: kpiY + 20,
      size: 11.5,
      font: fontBold,
      color: rgb(0.059, 0.09, 0.165),
    });
    page.drawText(sanitizePdfText(truncateText(kpi.sub, 28)), {
      x: x + 8,
      y: kpiY + 8,
      size: 6.8,
      font: fontRegular,
      color: rgb(0.39, 0.45, 0.55),
    });
  });

  let cursorY = kpiY - 12;

  // Coverage Banner (Empresa 0301)
  if (summary.coverageRecords.length > 0) {
    const pedidoList = summary.coverageRecords
      .map((r) => `${r.pedido} (NF ${r.nfNumber} - ${r.customerName})`)
      .join('; ');
    const covBoxH = 40;
    page.drawRectangle({
      x: margin,
      y: cursorY - covBoxH,
      width: width - margin * 2,
      height: covBoxH,
      color: rgb(1, 0.984, 0.922),
      borderColor: rgb(0.992, 0.902, 0.541),
      borderWidth: 1,
    });
    page.drawText(
      sanitizePdfText(
        `ACAO OBRIGATORIA - COPIA PARA COBERTURA (0301 - ${COMPANY_CONFIG['0301'].name} - CNPJ ${COMPANY_CONFIG['0301'].cnpjFormatted})`,
      ),
      {
        x: margin + 10,
        y: cursorY - 14,
        size: 7.4,
        font: fontBold,
        color: rgb(0.573, 0.251, 0.055),
      },
    );
    page.drawText(
      sanitizePdfText(
        truncateText(
          `Tirar copia fisica dos pedidos ${pedidoList} e arquivar na pasta de cobertura.`,
          96,
        ),
      ),
      {
        x: margin + 10,
        y: cursorY - 29,
        size: 7.8,
        font: fontRegular,
        color: rgb(0.573, 0.251, 0.055),
      },
    );
    cursorY -= covBoxH + 10;
  }

  // Divergence Table OR Green All-Clear Badge
  if (summary.totalDivergenceIssues === 0) {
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
    cursorY -= 42;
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

    const displayedIssues = issueRows.slice(0, 6);
    const boxH = 26 + displayedIssues.length * 14;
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
      sanitizePdfText(`INDICE DE DIVERGENCIAS / ERROS (${issueRows.length})`),
      {
        x: margin + 10,
        y: cursorY - 14,
        size: 8.5,
        font: fontBold,
        color: rgb(0.6, 0.106, 0.106),
      },
    );

    displayedIssues.forEach((item, idx) => {
      const iy = cursorY - 28 - idx * 14;
      const line = `Ped ${item.pedido} | NF ${item.nf} | ${truncateText(item.cliente, 20)} | ${truncateText(item.desc, 48)}`;
      page.drawText(sanitizePdfText(line), {
        x: margin + 10,
        y: iy,
        size: 7.2,
        font: fontRegular,
        color: rgb(0.6, 0.106, 0.106),
      });
    });
    cursorY -= boxH + 12;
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

    const bolSummary =
      rec.status === 'divergencia'
        ? 'DIVERGENCIA'
        : rec.isBonificacao
          ? 'OK (Bonif. 5910)'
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
          : rec.isBonificacao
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

  // Footer signature lines on last cover page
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

function triggerPdfDownload(bytes: Uint8Array, fileName: string): void {
  const blob = new Blob([bytes.buffer as ArrayBuffer], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export async function exportReorderedBoletosPdf(
  records: InvoiceRecord[],
  boletoFiles: UploadedBoletoFile[],
): Promise<void> {
  const outDoc = await PDFDocument.create();
  const loadedBoletoDocs = new Map<string, PDFDocument>();

  for (const bf of boletoFiles) {
    loadedBoletoDocs.set(
      bf.id,
      await PDFDocument.load(bf.rawBytes.slice(0), { ignoreEncryption: true }),
    );
  }

  for (const rec of records) {
    for (const bol of rec.boletos) {
      const srcDoc = loadedBoletoDocs.get(bol.sourceFileId);
      if (srcDoc) {
        const [copied] = await outDoc.copyPages(srcDoc, [bol.sourcePageIndex]);
        outDoc.addPage(copied);
      }
    }
  }

  if (outDoc.getPageCount() === 0) {
    throw new Error('Nenhum boleto vinculado encontrado para exportação.');
  }

  const bytes = await outDoc.save();
  triggerPdfDownload(bytes, 'boletos_reordenados_rota.pdf');
}

export async function exportFinalInterleavedPdf(
  records: InvoiceRecord[],
  summary: AuditSummary,
  nfSources: Partial<Record<'nf0202' | 'nf0301', ArrayBuffer>>,
  boletoFiles: UploadedBoletoFile[],
): Promise<void> {
  const outDoc = await PDFDocument.create();
  const fontRegular = await outDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await outDoc.embedFont(StandardFonts.HelveticaBold);
  const fontMono = await outDoc.embedFont(StandardFonts.CourierBold);

  // Page 1: Executive Audit Cover Sheet
  drawCoverPages(outDoc, fontRegular, fontBold, fontMono, records, summary);

  // Load original NF source PDFs strictly for binary page cloning via copyPages
  const loadedNfDocs: Partial<Record<FileSlotKey, PDFDocument>> = {};
  for (const key of ['nf0202', 'nf0301'] as const) {
    const bytes = nfSources[key];
    if (bytes) {
      loadedNfDocs[key] = await PDFDocument.load(bytes.slice(0), {
        ignoreEncryption: true,
      });
    }
  }

  // Load every uploaded Boleto PDF into a lookup Map by sourceFileId
  const loadedBoletoDocs = new Map<string, PDFDocument>();
  for (const bf of boletoFiles) {
    loadedBoletoDocs.set(
      bf.id,
      await PDFDocument.load(bf.rawBytes.slice(0), { ignoreEncryption: true }),
    );
  }

  // Interleave in exact route order: binary-clone each NF page -> binary-clone each paired Boleto page
  for (const rec of records) {
    const nfDoc = loadedNfDocs[rec.sourcePdfId];
    if (nfDoc && rec.sourcePageIndices.length > 0) {
      for (const pageIndex of rec.sourcePageIndices) {
        const [copiedNfPage] = await outDoc.copyPages(nfDoc, [pageIndex]);
        outDoc.addPage(copiedNfPage);
      }
    }

    for (const bol of rec.boletos) {
      const bolDoc = loadedBoletoDocs.get(bol.sourceFileId);
      if (bolDoc) {
        const [copiedBol] = await outDoc.copyPages(bolDoc, [bol.sourcePageIndex]);
        outDoc.addPage(copiedBol);
      }
    }
  }

  const bytes = await outDoc.save();
  triggerPdfDownload(bytes, 'carga_intercalada_impressao.pdf');
}
