import { PDFDocument, StandardFonts, rgb, type PDFFont } from 'pdf-lib';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  COMPANY_CONFIG,
  type AuditSummary,
  type BoletoItem,
  type CompanyCode,
  type CoverageProductCategory,
  type DanfeProductItem,
  type DeclaredDuplicate,
  type FileSlotKey,
  type InvoiceRecord,
  type PaymentCondition,
  type UploadedPdfFile,
} from '../types/audit';
import {
  getBoletoRequiredDuplicates,
  getExemptEmptyCfopLabel,
  isMissingBoletoRecord,
  validateCfopAndNatureza,
} from './auditEngine';
import {
  diffDaysBetweenBrDates,
  formatCnpjOrCpf,
  formatCurrencyBRL,
  formatOrderNumber,
  formatQuantity,
  formatWeightKg,
  isSupermercadosBhName,
  normalizeDigits,
  normalizeTextUpper,
  onlyDigits,
  padNf,
  parseBrDateToSortKey,
  parseBrazilianNumber,
} from './formatters';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

interface PositionedChunk {
  str: string;
  x: number;
  y: number;
}

interface ExtractedPdfPage {
  pageIndex: number; // 0-indexed
  pageNumber: number; // 1-indexed
  lines: string[];
  text: string;
  chunks: PositionedChunk[];
}

interface ExtractedSlotPdfPage extends ExtractedPdfPage {
  fileId: string;
  fileName: string;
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

export function yieldToMainThread(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

async function extractPagesStructuredText(buffer: ArrayBuffer): Promise<ExtractedPdfPage[]> {
  // Slice so pdfjs-dist worker transfer never detaches the retained source ArrayBuffer used for export
  const copy = buffer.slice(0);
  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(copy) });
  const pdf = await loadingTask.promise;

  try {
    const pages: ExtractedPdfPage[] = [];

    for (let i = 1; i <= pdf.numPages; i += 1) {
      const page = await pdf.getPage(i);
      try {
        const content = await page.getTextContent();

        const chunks: PositionedChunk[] = [];
        for (const item of content.items) {
          if ('str' in item && item.str.trim().length > 0) {
            const transform = item.transform as number[];
            chunks.push({
              str: item.str.trim(),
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
            .map((c) => c.str)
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
          chunks,
        });
      } finally {
        page.cleanup();
      }

      if (i % 10 === 0) {
        await yieldToMainThread();
      }
    }

    return pages;
  } finally {
    await pdf.cleanup(false);
    await loadingTask.destroy();
  }
}

function extractAllCnpjs(text: string): string[] {
  const matches = text.match(/\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}/g) ?? [];
  return Array.from(new Set(matches.map((m) => onlyDigits(m))));
}

function extractAccessKey(text: string): string | undefined {
  // 44 digits possibly separated by spaces every 4 digits (e.g. "3126 1233 2401 ...")
  const spacedMatch = text.match(/(?:\d{4}[\s.-]*){10}\d{4}/);
  if (spacedMatch) {
    const clean = onlyDigits(spacedMatch[0]);
    if (clean.length === 44) return clean;
  }
  const plainMatch = text.match(/\b(\d{44})\b/);
  if (plainMatch) return plainMatch[1];

  // Fallback for irregular chunk spacing across 44 consecutive digits
  const looseMatch = text.match(/(?<!\d)(?:\d[\s.-]?){43}\d(?!\d)/);
  if (looseMatch) {
    const clean = onlyDigits(looseMatch[0]);
    if (clean.length === 44) return clean;
  }

  return undefined;
}

function detectCompanyAndIssuerCnpj(
  firstPageText: string,
  combinedText: string,
  sourceSlot: FileSlotKey,
  accessKey?: string,
): { company: CompanyCode; issuerCnpj: string; requiresCoverageCopy: boolean } {
  const cnpj0301 = COMPANY_CONFIG['0301'].cnpjDigits;
  const cnpj0202 = COMPANY_CONFIG['0202'].cnpjDigits;

  // Camada 1 (Prioridade Máxima): Origem do Card de Upload (Card 2 -> Empresa 0301)
  if (sourceSlot === 'nf0301') {
    return {
      company: '0301',
      issuerCnpj: cnpj0301,
      requiresCoverageCopy: true,
    };
  }

  // Camada 2: CNPJ Normalizado (apenas dígitos) ou Razão Social "DISTRIBUIDORA IGARAPE" no cabeçalho/emitente
  const cnpjs = extractAllCnpjs(combinedText);
  const digitsOnly = onlyDigits(combinedText);
  const destHeaderIdx = firstPageText.search(/DESTINAT[ÁA]RIO\s*\/?\s*REMETENTE/i);
  const emitterHeaderSlice =
    destHeaderIdx > 0
      ? firstPageText.slice(0, destHeaderIdx)
      : firstPageText.split('\n').slice(0, 24).join('\n');
  const emitterHeaderUpper = normalizeTextUpper(emitterHeaderSlice);

  if (
    cnpjs.includes(cnpj0301) ||
    digitsOnly.includes(cnpj0301) ||
    emitterHeaderUpper.includes('DISTRIBUIDORA IGARAPE')
  ) {
    return {
      company: '0301',
      issuerCnpj: cnpj0301,
      requiresCoverageCopy: true,
    };
  }

  // Camada 3: CNPJ embutido na Chave de Acesso de 44 dígitos (posições 6..20)
  const resolvedKey = accessKey || extractAccessKey(combinedText);
  if (resolvedKey && resolvedKey.length === 44) {
    const keyCnpj = resolvedKey.slice(6, 20);
    if (keyCnpj === cnpj0301) {
      return {
        company: '0301',
        issuerCnpj: cnpj0301,
        requiresCoverageCopy: true,
      };
    }
    if (keyCnpj === cnpj0202) {
      return {
        company: '0202',
        issuerCnpj: cnpj0202,
        requiresCoverageCopy: false,
      };
    }
  }

  if (cnpjs.includes(cnpj0202) || digitsOnly.includes(cnpj0202)) {
    return {
      company: '0202',
      issuerCnpj: cnpj0202,
      requiresCoverageCopy: false,
    };
  }

  return {
    company: '0202',
    issuerCnpj: cnpj0202,
    requiresCoverageCopy: false,
  };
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
  // Priorize campo/coluna explícita CFOP (ex.: "CFOP...5401" ou "CFOP 5102") para evitar falsos positivos em endereços/códigos
  for (let i = 0; i < lines.length; i += 1) {
    if (/\bCFOP\b/i.test(lines[i])) {
      const dotted = lines[i].match(/CFOP\.{0,8}([123567]\d{3})\b/i);
      if (dotted?.[1]) return dotted[1];
      const next = (lines[i] + ' ' + (lines[i + 1] ?? '')).match(/\b([123567]\d{3})\b/);
      if (next?.[1]) return next[1];
    }
  }

  const knownMatch = text.match(
    /\b(5401|5405|5101|5102|5910|6910|5911|6911|5949|6949|1105|5908|5909)\b/,
  );
  if (knownMatch) return knownMatch[1];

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
  const blockMatch = text.match(
    /FATURA\s*\/?\s*DUPLICATAS([\s\S]{0,600}?)(?:TOTAL\s+DOS\s+PRODUTOS|C[ÁA]LCULO\s+DO\s+IMPOSTO|DADOS\s+ADICIONAIS)/i,
  );
  const scopeText = blockMatch ? blockMatch[1] : text;

  const regex = /\b(\d{3})\s*[|\s-]+\s*(\d{2}\/\d{2}\/\d{4})\s*[|\s-]+\s*(?:R\$\s*)?([\d.]+,\d{2})/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(scopeText)) !== null) {
    results.push({
      parcel: match[1],
      dueDate: match[2],
      amount: parseBrazilianNumber(match[3]),
    });
  }

  // Fallback for multi-column TOTVS FATURA/DUPLICATAS where parcels, dates, and values align across rows
  if (results.length === 0 && blockMatch) {
    const parcels = scopeText.match(/\b(\d{3})\b/g) ?? [];
    const dates = scopeText.match(/\b(\d{2}\/\d{2}\/\d{4})\b/g) ?? [];
    const amounts = scopeText.match(/\b([\d.]+,\d{2})\b/g) ?? [];
    const count = Math.min(parcels.length, dates.length, amounts.length);
    for (let i = 0; i < count; i += 1) {
      results.push({
        parcel: parcels[i],
        dueDate: dates[i],
        amount: parseBrazilianNumber(amounts[i]),
      });
    }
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

interface InvoicePageGroup<T extends ExtractedPdfPage> {
  nfNumber?: string;
  accessKey?: string;
  pages: T[];
}

function groupDanfePages<T extends ExtractedPdfPage>(pages: T[]): InvoicePageGroup<T>[] {
  const groups: InvoicePageGroup<T>[] = [];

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

  return groups;
}

export async function inspectUploadedPdfFile(
  buffer: ArrayBuffer,
  slot: FileSlotKey,
): Promise<{ pageCount: number; detectedItemCount: number }> {
  if (slot === 'boletos') {
    const copy = buffer.slice(0);
    const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(copy) });
    const pdf = await loadingTask.promise;
    try {
      return {
        pageCount: pdf.numPages,
        detectedItemCount: pdf.numPages,
      };
    } finally {
      await pdf.cleanup(false);
      await loadingTask.destroy();
    }
  }

  const pages = await extractPagesStructuredText(buffer);
  const groups = groupDanfePages(pages);
  return {
    pageCount: pages.length,
    detectedItemCount: groups.length,
  };
}

function extractIssueDate(lines: string[], text: string): string {
  for (let i = 0; i < lines.length; i += 1) {
    if (/DATA\s+D[AE]\s+EMISS[ÃA]O/i.test(lines[i])) {
      const sameLine = lines[i].match(/DATA\s+D[AE]\s+EMISS[ÃA]O\D{0,25}(\d{2}\/\d{2}\/\d{4})/i);
      if (sameLine?.[1]) return sameLine[1];
      const nextLine = lines[i + 1] ?? '';
      if (!/FATURA\s*\/?\s*DUPLICATAS/i.test(nextLine)) {
        const nextMatch = nextLine.match(/\b(\d{2}\/\d{2}\/\d{4})\b/);
        if (nextMatch?.[1]) return nextMatch[1];
        const nextTwo = lines[i + 2] ?? '';
        if (!/FATURA\s*\/?\s*DUPLICATAS/i.test(nextTwo)) {
          const nextTwoMatch = nextTwo.match(/\b(\d{2}\/\d{2}\/\d{4})\b/);
          if (nextTwoMatch?.[1]) return nextTwoMatch[1];
        }
      }
    }
  }
  const protoMatch = text.match(/PROTOCOLO[\s\S]{0,80}?(\d{2}\/\d{2}\/\d{4})/i);
  if (protoMatch?.[1]) return protoMatch[1];

  const fallback = text.match(/\b(\d{2}\/\d{2}\/\d{4})\b/);
  return fallback?.[1] ?? 'Não identificada';
}

function classifyDanfePaymentCondition(
  combinedText: string,
  issueDate: string,
  declaredDuplicates: DeclaredDuplicate[],
  isBonificacao: boolean,
  isBoletoExemptBh: boolean,
  cfop: string,
): {
  paymentCondition: PaymentCondition;
  paymentConditionLabel: string;
  paymentTermMatched?: string;
} {
  // Caso 1 — Bonificação / Amostra Grátis (CFOP 5910, 6910, 5911, 6911)
  if (isBonificacao) {
    return {
      paymentCondition: 'bonificacao',
      paymentConditionLabel: getExemptEmptyCfopLabel(cfop) === 'Amostra Grátis (Isento)'
        ? 'Amostra Grátis (Isento)'
        : 'Bonificação (Isento)',
    };
  }

  // Caso 2 — Quadro FATURA/DUPLICATAS vazio (nunca bloqueia como erro vermelho)
  if (declaredDuplicates.length === 0) {
    const faturaSliceMatch = combinedText.match(
      /FATURA\s*\/?\s*DUPLICATAS([\s\S]{0,600}?)(?:TOTAL\s+DOS\s+PRODUTOS|C[ÁA]LCULO\s+DO\s+IMPOSTO)/i,
    );
    const infoCompMatch = combinedText.match(
      /(?:DADOS\s+ADICIONAIS|INFORMA[ÇC][ÕO]ES\s+COMPLEMENTARES)([\s\S]*)/i,
    );
    const prioritizedSections = [faturaSliceMatch?.[1] ?? '', infoCompMatch?.[1] ?? '']
      .filter(Boolean)
      .join('\n');
    const textToSearch = normalizeTextUpper(prioritizedSections || combinedText);
    const cashMatch = textToSearch.match(
      /\b(A\s+VISTA|COND\.?\s*BON|BONIFICACAO|DEPOSITO|PIX|DINHEIRO|TRANSFERENCIA|TED|ANTECIPADO)\b/,
    );

    return {
      paymentCondition: 'avista_pix',
      paymentConditionLabel: getExemptEmptyCfopLabel(cfop),
      paymentTermMatched: cashMatch?.[1],
    };
  }

  // Caso 3 — Venda À Vista / Pagamento na Entrega (prazo <= 1 dia em FATURA/DUPLICATAS)
  const hasBoletoTermDuplicate = declaredDuplicates.some((dup) => {
    const diffDays = diffDaysBetweenBrDates(issueDate, dup.dueDate);
    if (diffDays === null) return true; // Se data de emissão não puder ser lida, mantém verificação por segurança
    return diffDays >= 2;
  });

  if (!hasBoletoTermDuplicate) {
    return {
      paymentCondition: 'avista_d1',
      paymentConditionLabel: 'Sem Boleto (À Vista / Entrega D+1)',
    };
  }

  // Caso 4 — Boleto Bancário Real (prazo >= 2 dias em FATURA/DUPLICATAS)
  if (isBoletoExemptBh) {
    return {
      paymentCondition: 'dispensado_bh',
      paymentConditionLabel: 'OK • Boleto Dispensado (Rede BH)',
    };
  }

  return {
    paymentCondition: 'boleto',
    paymentConditionLabel: 'Exige Boleto',
  };
}

function classifyCoverageProductCategory(
  code: string,
  description: string,
): CoverageProductCategory {
  const cleanCode = code.replace(/\D/g, '');
  const norm = normalizeTextUpper(description);

  // Checar vasilhame/garrafão antes de 20L para evitar classificar "GARRAFAO VASILHAME PP 20L" como água
  if (
    cleanCode === '020100010' ||
    norm.includes('VASILHAME') ||
    norm.includes('GARRAFAO')
  ) {
    return 'vasilhame_pp';
  }
  if (
    cleanCode === '020700003' ||
    norm.includes('20LTS') ||
    norm.includes('20 LITROS') ||
    /\b20\s*L(?:T|TS|ITROS)?\b/.test(norm)
  ) {
    return 'agua_20l';
  }
  return 'outros';
}

function extractDanfeProducts(pages: ExtractedSlotPdfPage[]): DanfeProductItem[] {
  const items: DanfeProductItem[] = [];
  const unitRegex = /\b(UN|FD|CX|PC|KG|LT|GL|PCT|SC|MT|BR|CJ)\b/i;

  for (const page of pages) {
    const lines = page.lines;
    let inProducts = false;

    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];

      if (!inProducts) {
        if (/DADOS\s+DOS\s+PRODUTOS/i.test(line)) {
          inProducts = true;
        }
        continue;
      }

      if (
        /^(?:DADOS\s+ADICIONAIS|INFORMA[ÇC][ÕO]ES\s+COMPLEMENTARES|C[ÁA]LCULO\s+DO\s+ISSQN|RESERVADO\s+AO\s+FISCO)/i.test(
          line,
        )
      ) {
        break;
      }

      if (/DESCRI[ÇC][ÃA]O\s+DO\s+PRODUTO/i.test(line) || /VLR\.?\s*UNIT/i.test(line)) {
        continue;
      }

      if (/^(?:NCM|CST|CFOP|ICMS|IBS|CBS|IPI|IS\b|PIS|COFINS|C\/|cClassTrib)/i.test(line)) {
        continue;
      }

      // Pattern A: TOTVS "020700003 - AGUA 20LTS IGARAPE ..."
      const dashMatch = line.match(/^(\d{5,12})\s*-\s*(.+)$/);
      if (dashMatch) {
        const code = dashMatch[1];
        const rest = dashMatch[2];

        const descRaw = rest
          .split(/\s+(?:CST\.|CFOP\.|ICMS\.|IBS\b|CBS\b|IPI\.|\d{1,3}(?:\.\d{3})*,\d{3,4}\b)/i)[0]
          .trim();
        const description = descRaw || rest.slice(0, 60).trim();

        const preTaxSegment = rest.split(/\b(?:ICMS|IBS|CBS|IPI)\b/i)[0] ?? rest;
        const afterCst = preTaxSegment.split(/CST\.{0,8}\d{2,4}/i)[1] ?? preTaxSegment;
        const nums = afterCst.match(/\b\d{1,3}(?:\.\d{3})*,\d{2,4}\b/g) ?? [];

        let quantity = 0;
        let unitPrice = 0;
        let totalValue = 0;

        if (nums.length >= 3) {
          quantity = parseBrazilianNumber(nums[0] ?? '0');
          unitPrice = parseBrazilianNumber(nums[1] ?? '0');
          totalValue = parseBrazilianNumber(nums[2] ?? '0');
        } else if (nums.length === 2) {
          quantity = parseBrazilianNumber(nums[0] ?? '0');
          totalValue = parseBrazilianNumber(nums[1] ?? '0');
          unitPrice = quantity > 0 ? totalValue / quantity : 0;
        } else if (nums.length === 1) {
          totalValue = parseBrazilianNumber(nums[0] ?? '0');
        }

        let unit = 'UN';
        const sameLineUnit = preTaxSegment.match(unitRegex);
        if (sameLineUnit?.[1]) {
          unit = sameLineUnit[1].toUpperCase();
        } else {
          for (let j = i + 1; j <= Math.min(i + 2, lines.length - 1); j += 1) {
            const nextLine = lines[j];
            if (/^\d{5,12}\s*-/.test(nextLine)) break;
            const cfopUnitMatch = nextLine.match(
              /CFOP\.{0,8}\d{4}\s+(UN|FD|CX|PC|KG|LT|GL|PCT|SC|MT|BR|CJ)\b/i,
            );
            if (cfopUnitMatch?.[1]) {
              unit = cfopUnitMatch[1].toUpperCase();
              break;
            }
            const nextUnitMatch = nextLine.match(/\b(UN|FD|CX|PC|KG|LT|GL|PCT|SC|MT|BR|CJ)\b/i);
            if (nextUnitMatch?.[1]) {
              unit = nextUnitMatch[1].toUpperCase();
              break;
            }
          }
        }

        if (quantity === 0 && totalValue === 0 && i + 1 < lines.length) {
          const nextPreTax = lines[i + 1].split(/\b(?:ICMS|IBS|CBS|IPI)\b/i)[0] ?? lines[i + 1];
          const nextNums = nextPreTax.match(/\b\d{1,3}(?:\.\d{3})*,\d{2,4}\b/g) ?? [];
          if (nextNums.length >= 3) {
            quantity = parseBrazilianNumber(nextNums[0] ?? '0');
            unitPrice = parseBrazilianNumber(nextNums[1] ?? '0');
            totalValue = parseBrazilianNumber(nextNums[2] ?? '0');
          }
        }

        if (quantity > 0 || totalValue > 0) {
          items.push({
            code,
            description,
            unit,
            quantity,
            unitPrice,
            totalValue,
            category: classifyCoverageProductCategory(code, description),
          });
        }
        continue;
      }

      // Pattern B: Classic SEFAZ row without dash "020700003 AGUA 20LTS ... 22011000 010 5401 UN 10,0000 15,00 150,00"
      const tabMatch = line.match(
        /^(\d{5,12})\s+(.+?)\s+(?:\d{8}\s+)?(?:\d{2,4}\s+)?(?:5\d{3}|6\d{3})\s+(UN|FD|CX|PC|KG|LT|GL|PCT|SC|MT|BR|CJ)\s+(\d{1,3}(?:\.\d{3})*,\d{2,4})\s+(\d{1,3}(?:\.\d{3})*,\d{2,4})\s+(\d{1,3}(?:\.\d{3})*,\d{2})/i,
      );
      if (tabMatch) {
        const code = tabMatch[1];
        const description = tabMatch[2].trim();
        const unit = tabMatch[3].toUpperCase();
        const quantity = parseBrazilianNumber(tabMatch[4]);
        const unitPrice = parseBrazilianNumber(tabMatch[5]);
        const totalValue = parseBrazilianNumber(tabMatch[6]);
        if (quantity > 0 || totalValue > 0) {
          items.push({
            code,
            description,
            unit,
            quantity,
            unitPrice,
            totalValue,
            category: classifyCoverageProductCategory(code, description),
          });
        }
      }
    }
  }

  return items;
}

export async function parseInvoicePdfFiles(
  files: UploadedPdfFile[],
  sourceSlot: FileSlotKey,
  onProgress?: (currentFile: number, totalFiles: number, fileName: string) => void,
): Promise<InvoiceRecord[]> {
  if (files.length === 0) return [];

  const allPages: ExtractedSlotPdfPage[] = [];
  for (let i = 0; i < files.length; i += 1) {
    const file = files[i];
    onProgress?.(i + 1, files.length, file.fileName);
    const extracted = await extractPagesStructuredText(file.rawBytes);
    for (const page of extracted) {
      allPages.push({
        ...page,
        fileId: file.id,
        fileName: file.fileName,
      });
    }
    await yieldToMainThread();
  }

  const groups = groupDanfePages(allPages);

  return groups.map((group, idx) => {
    const firstPage = group.pages[0];
    const combinedText = group.pages.map((p) => p.text).join('\n');
    const combinedLines = group.pages.flatMap((p) => p.lines);

    const accessKey = group.accessKey || extractAccessKey(combinedText);
    const { company, issuerCnpj, requiresCoverageCopy } = detectCompanyAndIssuerCnpj(
      firstPage.text,
      combinedText,
      sourceSlot,
      accessKey,
    );
    const nfNumber = group.nfNumber || padNf(String(idx + 1));
    const nfNormalized = normalizeDigits(nfNumber);
    const serieMatch = combinedText.match(/S[ÉE]RIE\s*[:.]?\s*(\d{1,3})/i);
    const issueDate = extractIssueDate(firstPage.lines, firstPage.text);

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
    const isBoletoExemptBh = isSupermercadosBhName(customer.name);
    const paymentInfo = classifyDanfePaymentCondition(
      combinedText,
      issueDate,
      declaredDuplicates,
      cfopAudit.isBonificacao,
      isBoletoExemptBh,
      cfop,
    );

    return {
      id: `${sourceSlot}-${nfNormalized}-${idx + 1}`,
      orderIndex: idx + 1,
      company,
      issuerCnpj,
      pedido,
      nfNumber,
      nfNormalized,
      accessKey,
      serie: serieMatch ? serieMatch[1].padStart(3, '0') : '001',
      issueDate,
      customerName: customer.name,
      customerCnpj: formatCnpjOrCpf(customer.cnpjDigits),
      customerCnpjDigits: customer.cnpjDigits,
      city: customer.city,
      cfop: cfop || 'N/D',
      naturezaOperacao: naturezaOperacao || 'Não identificada',
      operationLabel: cfopAudit.operationLabel,
      cfopValid: cfopAudit.valid,
      isBonificacao: cfopAudit.isBonificacao,
      isBoletoExemptBh,
      paymentCondition: paymentInfo.paymentCondition,
      paymentConditionLabel: paymentInfo.paymentConditionLabel,
      paymentTermMatched: paymentInfo.paymentTermMatched,
      requiresCoverageCopy,
      coverageCopyDone: false,
      value,
      grossWeightKg,
      volumes,
      declaredDuplicates,
      items:
        company === '0301' || requiresCoverageCopy ? extractDanfeProducts(group.pages) : undefined,
      boletos: [],
      sourcePages: group.pages.map((p) => ({
        fileId: p.fileId,
        fileName: p.fileName,
        pageIndex: p.pageIndex,
      })),
      sourcePageIndices: group.pages.map((p) => p.pageIndex),
      sourcePdfId: sourceSlot,
      rawTextPages: group.pages.map((p) => ({
        pageNumber: p.pageNumber,
        fileName: p.fileName,
        text: p.text,
      })),
      divergenceReasons: [],
      status: 'ok',
    };
  });
}

function splitFirstBoletoCopy(page: ExtractedPdfPage): {
  primaryHalf: string;
  fullPage: string;
  primaryChunks: PositionedChunk[];
} {
  // TOTVS / BB boleto has "Recibo do Pagador" (top) and "Ficha de Compensação" (bottom)
  // Always prioritize the first copy on the page to avoid duplicate extraction
  const markerIdx = page.text.search(/Ficha\s+de\s+Compensa[çc][ãa]o/i);
  const fichaChunk = page.chunks.find((c) => /Ficha\s+de\s+Compensa[çc][ãa]o/i.test(c.str));

  const primaryChunks = fichaChunk
    ? page.chunks.filter((c) => c.y > fichaChunk.y + 4)
    : page.chunks;

  if (markerIdx > 80) {
    return {
      primaryHalf: page.text.slice(0, markerIdx),
      fullPage: page.text,
      primaryChunks: primaryChunks.length > 0 ? primaryChunks : page.chunks,
    };
  }
  return {
    primaryHalf: page.text,
    fullPage: page.text,
    primaryChunks: page.chunks,
  };
}

function extractSpatialFieldBelowLabel(
  chunks: PositionedChunk[],
  labelRegex: RegExp,
  options?: { minXOffset?: number; maxXOffset?: number; maxYDrop?: number },
): string | undefined {
  const labelChunk = chunks.find((c) => labelRegex.test(c.str));
  if (!labelChunk) return undefined;

  const minX = labelChunk.x - (options?.minXOffset ?? 20);
  const maxX = labelChunk.x + (options?.maxXOffset ?? 120);
  const maxYDrop = options?.maxYDrop ?? 24;

  const candidates = chunks
    .filter(
      (c) =>
        c.y < labelChunk.y - 3 &&
        c.y >= labelChunk.y - maxYDrop &&
        c.x >= minX &&
        c.x <= maxX,
    )
    .sort((a, b) => {
      const yDiff = Math.abs(b.y - a.y);
      if (yDiff > 4) return b.y - a.y; // closest row below label
      return Math.abs(a.x - labelChunk.x) - Math.abs(b.x - labelChunk.x);
    });

  if (candidates.length === 0) return undefined;
  const targetY = candidates[0].y;
  return candidates
    .filter((c) => Math.abs(c.y - targetY) <= 3)
    .sort((a, b) => a.x - b.x)
    .map((c) => c.str)
    .join(' ')
    .trim();
}

function stripDatesYearsAndBarcodeNoise(raw: string): string {
  return raw
    .replace(/\b\d{2}\/\d{2}\/\d{4}\b/g, ' ') // DD/MM/YYYY
    .replace(/\b\d{2}\/\d{2}\/\d{2}\b/g, ' ') // DD/MM/YY
    .replace(/\b(?:19|20)\d{2}\b/g, ' ') // Standalone years (2025, 2026, 2027...)
    .replace(/\b\d{5}\.\d{5,6}\b/g, ' '); // Linha digitável dotted blocks
}

function extractBoletoDocTokenFromString(raw: string): string | undefined {
  const sanitized = stripDatesYearsAndBarcodeNoise(raw);
  // Strictly 5 to 9 digits with optional installment suffix (/1, /01, -1, -01)
  const match = sanitized.match(/(?<!\d)(\d{5,9}(?:\s*[/-]\s*\d{1,2})?)(?![\d.])/);
  return match ? match[1].replace(/\s+/g, '') : undefined;
}

function parseDocumentNumberToBaseNf(docRaw: string): {
  nfBaseNumber?: string;
  nfNumber?: string;
  installmentNumber?: number;
  installmentHint?: string;
} {
  const cleaned = docRaw.trim();
  if (!cleaned) return {};

  // Strictly 5 to 9 digits for NF base number (prevents 4-digit years like 2026)
  // Examples: "000375361", "000375361/1", "000375361/01", "375361-2"
  const splitMatch = cleaned.match(/^(\d{5,9})(?:\s*[/-]\s*(\d{1,2}))?$/);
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
    const { primaryHalf, fullPage, primaryChunks } = splitFirstBoletoCopy(page);
    const primaryLines = primaryHalf.split('\n');

    // 1) Beneficiário CNPJ (formatted or unmasked 14 digits, distinguishing 0202 vs 0301)
    const primaryCnpjs = extractAllCnpjs(primaryHalf);
    const allCnpjs = extractAllCnpjs(fullPage);
    const combinedCnpjs = primaryCnpjs.length > 0 ? primaryCnpjs : allCnpjs;
    const fullDigits = onlyDigits(fullPage);

    let beneficiaryCnpj: string | undefined;
    if (
      combinedCnpjs.includes(COMPANY_CONFIG['0202'].cnpjDigits) ||
      fullDigits.includes(COMPANY_CONFIG['0202'].cnpjDigits)
    ) {
      beneficiaryCnpj = COMPANY_CONFIG['0202'].cnpjDigits;
    } else if (
      combinedCnpjs.includes(COMPANY_CONFIG['0301'].cnpjDigits) ||
      fullDigits.includes(COMPANY_CONFIG['0301'].cnpjDigits)
    ) {
      beneficiaryCnpj = COMPANY_CONFIG['0301'].cnpjDigits;
    } else {
      beneficiaryCnpj = combinedCnpjs[0];
    }

    // 2) Pagador CPF/CNPJ (supports BOTH formatted and unmasked like "CPF/CNPJ: 04641376016059")
    const payerBlockRegex =
      /(?:Nome\s+do\s+Pagador|Pagador\s*:|Sacado\s*:)([\s\S]{0,240}?)(?:Sacador\/Avalista|Autentica[çc][ãa]o|Ficha\s+de\s+Compensa|$)/i;
    const payerBlockMatch = primaryHalf.match(payerBlockRegex) || fullPage.match(payerBlockRegex);
    let payerCnpj: string | undefined;

    if (payerBlockMatch?.[1]) {
      const block = payerBlockMatch[1];
      const formattedDoc = block.match(/(\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}|\d{3}\.\d{3}\.\d{3}-\d{2})/);
      if (formattedDoc) {
        payerCnpj = onlyDigits(formattedDoc[1]);
      } else {
        const labeledRawDoc = block.match(/CPF\s*\/?\s*CNPJ\s*[:.]?\s*(\d{11}|\d{14})\b/i);
        if (labeledRawDoc) {
          payerCnpj = labeledRawDoc[1];
        } else {
          const raw14or11 = block.match(/\b(\d{14}|\d{11})\b/g) ?? [];
          const validRaw = raw14or11.find(
            (d) =>
              d !== beneficiaryCnpj &&
              d !== COMPANY_CONFIG['0202'].cnpjDigits &&
              d !== COMPANY_CONFIG['0301'].cnpjDigits,
          );
          if (validRaw) payerCnpj = validRaw;
        }
      }
    }

    if (!payerCnpj) {
      const payerCandidates = allCnpjs.filter(
        (c) =>
          c !== beneficiaryCnpj &&
          c !== COMPANY_CONFIG['0202'].cnpjDigits &&
          c !== COMPANY_CONFIG['0301'].cnpjDigits,
      );
      payerCnpj = payerCandidates[0];
    }

    // 3) Pagador Name (never match "Recibo do Pagador")
    let payerName: string | undefined;
    const lineGroups = [primaryLines, page.lines];
    for (const lineArr of lineGroups) {
      const idx = lineArr.findIndex((l) =>
        /Nome\s+do\s+Pagador|^(?:Pagador|Sacado)\s*[:.]/i.test(l),
      );
      if (idx !== -1) {
        const cleanedInline = lineArr[idx]
          .replace(/.*?(?:Nome\s+do\s+Pagador|Pagador|Sacado)\s*[:.]?\s*/i, '')
          .replace(/CPF\s*\/?\s*CNPJ.*$/i, '')
          .replace(/[-–]\s*CNPJ.*$/i, '')
          .replace(/\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}.*$/, '')
          .replace(/\b\d{11,14}\b.*$/, '')
          .trim();
        if (cleanedInline) {
          payerName = cleanedInline;
          break;
        }
        const nextLine = (lineArr[idx + 1] ?? '')
          .replace(/CPF\s*\/?\s*CNPJ.*$/i, '')
          .replace(/[-–]\s*CNPJ.*$/i, '')
          .replace(/\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}.*$/, '')
          .replace(/\b\d{11,14}\b.*$/, '')
          .trim();
        if (nextLine && !/^(?:Endere[çc]o|Sacador|Autentica)/i.test(nextLine)) {
          payerName = nextLine;
          break;
        }
      }
    }

    // 4) Núm. do documento (strictly 5-9 digits + optional /parcel, never confusing with dates/2026)
    let documentNumberRaw = '';

    // 4a. Spatial column-below lookup in Recibo do Pagador (handles tabular BB/TOTVS forms cleanly)
    const spatialDocCell =
      extractSpatialFieldBelowLabel(primaryChunks, /N[úu]m\.?\s*(?:do\s*)?Documento/i, {
        minXOffset: 16,
        maxXOffset: 85,
      }) ||
      extractSpatialFieldBelowLabel(page.chunks, /N[úu]m\.?\s*(?:do\s*)?Documento/i, {
        minXOffset: 16,
        maxXOffset: 85,
      });

    if (spatialDocCell) {
      const token = extractBoletoDocTokenFromString(spatialDocCell);
      if (token) documentNumberRaw = token;
    }

    // 4b. Same-line inline match on primaryLines (without crossing newlines)
    if (!documentNumberRaw) {
      for (const line of primaryLines) {
        const inlineMatch = line.match(
          /N[úu]m\.?\s*(?:do\s*)?Documento\s*[:.]?\s*(\d{5,9}(?:\s*[/-]\s*\d{1,2})?)\b/i,
        );
        if (inlineMatch?.[1]) {
          const token = extractBoletoDocTokenFromString(inlineMatch[1]);
          if (token) {
            documentNumberRaw = token;
            break;
          }
        }
      }
    }

    // 4c. Next-line lookup after "Núm. do documento" header row (stripping dates & years like 2026)
    if (!documentNumberRaw) {
      const searchLineArrays = [primaryLines, page.lines];
      for (const lineArr of searchLineArrays) {
        const labelIdx = lineArr.findIndex((l) => /N[úu]m\.?\s*(?:do\s*)?Documento/i.test(l));
        if (labelIdx !== -1 && labelIdx + 1 < lineArr.length) {
          const token = extractBoletoDocTokenFromString(lineArr[labelIdx + 1]);
          if (token) {
            documentNumberRaw = token;
            break;
          }
        }
      }
    }

    const parsedDoc = parseDocumentNumberToBaseNf(documentNumberRaw);

    // 5) Data de Vencimento (spatial below label first -> line regex -> primaryHalf fallback)
    let dueDate = '';
    const spatialDueCell =
      extractSpatialFieldBelowLabel(primaryChunks, /(?:Data\s+de\s+)?Vencimento/i, {
        minXOffset: 20,
        maxXOffset: 110,
      }) ||
      extractSpatialFieldBelowLabel(page.chunks, /(?:Data\s+de\s+)?Vencimento/i, {
        minXOffset: 20,
        maxXOffset: 110,
      });
    const spatialDueMatch = spatialDueCell?.match(/\b(\d{2}\/\d{2}\/\d{4})\b/);
    if (spatialDueMatch) {
      dueDate = spatialDueMatch[1];
    }

    if (!dueDate) {
      const dueInline =
        primaryHalf.match(/Vencimento\s*[:.]?\s*(\d{2}\/\d{2}\/\d{4})/i) ||
        fullPage.match(/Vencimento\s*[:.]?\s*(\d{2}\/\d{2}\/\d{4})/i);
      if (dueInline) {
        dueDate = dueInline[1];
      } else {
        const vIdx = primaryLines.findIndex((l) => /Vencimento/i.test(l));
        if (vIdx !== -1 && vIdx + 1 < primaryLines.length) {
          const dates = primaryLines[vIdx + 1].match(/\b(\d{2}\/\d{2}\/\d{4})\b/g);
          if (dates && dates.length > 0) dueDate = dates[dates.length - 1];
        }
      }
    }
    if (!dueDate) {
      const firstDate = primaryHalf.match(/\b(\d{2}\/\d{2}\/\d{4})\b/);
      dueDate = firstDate ? firstDate[1] : '31/12/2099';
    }

    // 6) (=) Valor do Documento (spatial below label first -> line fallback -> R$ fallback)
    let amount = 0;
    const spatialAmountCell =
      extractSpatialFieldBelowLabel(primaryChunks, /(?:\(=\)\s*)?Valor\s+(?:do\s+)?Documento/i, {
        minXOffset: 20,
        maxXOffset: 120,
      }) ||
      extractSpatialFieldBelowLabel(page.chunks, /(?:\(=\)\s*)?Valor\s+(?:do\s+)?Documento/i, {
        minXOffset: 20,
        maxXOffset: 120,
      });
    const spatialAmountMatch = spatialAmountCell?.match(/([\d.]+,\d{2})/);
    if (spatialAmountMatch) {
      amount = parseBrazilianNumber(spatialAmountMatch[1]);
    }

    if (!amount) {
      const amountInline =
        primaryHalf.match(/(?:\(=\)\s*)?Valor\s+(?:do\s+)?Documento\s*[:R$]*\s*([\d.]+,\d{2})/i) ||
        fullPage.match(/(?:\(=\)\s*)?Valor\s+(?:do\s+)?Documento\s*[:R$]*\s*([\d.]+,\d{2})/i);
      if (amountInline) {
        amount = parseBrazilianNumber(amountInline[1]);
      } else {
        const aIdx = primaryLines.findIndex((l) => /Valor\s+(?:do\s+)?Documento/i.test(l));
        if (aIdx !== -1 && aIdx + 1 < primaryLines.length) {
          const vals = primaryLines[aIdx + 1].match(/([\d.]+,\d{2})/g);
          if (vals && vals.length > 0) amount = parseBrazilianNumber(vals[vals.length - 1]);
        }
      }
    }
    if (!amount) {
      const fallbackCurrency = primaryHalf.match(/R\$\s*([\d.]+,\d{2})/);
      if (fallbackCurrency) amount = parseBrazilianNumber(fallbackCurrency[1]);
    }

    // 7) Optional Pedido, Nosso Número (never capture date), Linha Digitável
    const pedidoMatch = fullPage.match(/(?:Num\.?\s*)?Pedido\s*[:#-]?\s*(\d+)/i);
    const spatialNosso =
      extractSpatialFieldBelowLabel(primaryChunks, /Nosso\s+N[úu]mero/i, {
        minXOffset: 20,
        maxXOffset: 130,
      }) ||
      extractSpatialFieldBelowLabel(page.chunks, /Nosso\s+N[úu]mero/i, {
        minXOffset: 20,
        maxXOffset: 130,
      });
    let nossoNumero = spatialNosso?.match(/([\d.-]{8,24})/)?.[1];
    if (!nossoNumero) {
      const cleanNossoText = stripDatesYearsAndBarcodeNoise(primaryHalf);
      const nossoMatch = cleanNossoText.match(/Nosso\s+N[úu]mero\s*[:.]?\s*([\d.-]{8,24})/i);
      nossoNumero = nossoMatch?.[1];
    }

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
      nossoNumero,
      linhaDigitavel: linhaMatch?.[1],
      sourceFileId,
      sourceFileName,
      sourcePageIndex: page.pageIndex,
      sourcePdfId: 'boletos',
      rawText: page.text,
    };
  });
}

export async function parseBoletoPdfFiles(
  files: UploadedPdfFile[],
  onProgress?: (currentFile: number, totalFiles: number, fileName: string) => void,
): Promise<BoletoItem[]> {
  if (files.length === 0) return [];

  const pool: BoletoItem[] = [];
  for (let i = 0; i < files.length; i += 1) {
    const file = files[i];
    onProgress?.(i + 1, files.length, file.fileName);
    const items = await parseBoletosPdf(file.rawBytes, file.id, file.fileName);
    for (const item of items) {
      pool.push(item);
    }
    await yieldToMainThread();
  }

  return pool;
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

    // Outer soft-blue card
    page.drawRectangle({
      x: margin,
      y: cursorY - covBoxH,
      width: width - margin * 2,
      height: covBoxH,
      color: rgb(0.937, 0.965, 1.0), // #EFF6FF
      borderColor: rgb(0.749, 0.859, 0.996), // #BFDBFE
      borderWidth: 1,
    });

    page.drawText(
      sanitizePdfText('COBERTURA EMPRESA 0301 (DISTRIBUIDORA IGARAPE LTDA)'),
      {
        x: margin + 12,
        y: cursorY - 16,
        size: 8.2,
        font: fontBold,
        color: rgb(0.118, 0.227, 0.541), // #1E3A8A
      },
    );

    // Inner clean white indicator box: Água 20L | Vasilhame PP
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

    // Subtle vertical divider between the two indicators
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

  // Soft Amber Conference List (1 nota por linha, com quebra automática de página quando necessário)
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
        color: rgb(1.0, 0.98, 0.914), // #FFFBEB
        borderColor: rgb(0.984, 0.824, 0.486), // #FCD34D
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

        // Crisp drawn circle bullet (never breaks encoding across PDF viewers)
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

    const displayedIssues = issueRows;
    let issueIdx = 0;
    while (issueIdx < displayedIssues.length) {
      const headerH = 24;
      const rowH = 14;
      if (cursorY - (headerH + rowH + 6) < safeBottomY) {
        page = pdfDoc.addPage([595.28, 841.89]);
        cursorY = height - 48;
      }

      const maxRowsHere = Math.max(1, Math.floor((cursorY - safeBottomY - headerH - 6) / rowH));
      const chunk = displayedIssues.slice(issueIdx, issueIdx + maxRowsHere);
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

  let page = pdfDoc.addPage([595.28, 841.89]); // A4 Portrait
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

  // Bloco 1 — Cards em Destaque com a Somatória Total (Fácil Leitura para Emissão da Cobertura)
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
      color: rgb(0.937, 0.965, 1.0), // #EFF6FF
      borderColor: rgb(0.576, 0.773, 0.992), // #93C5FD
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

  // Extra box ONLY when other products exist in 0301 invoices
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

  // Final Row: Total Geral de Unidades e Valor da 0301 (respiro branco de 18pt abaixo da última linha + quebra automática)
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
    color: rgb(0.937, 0.965, 1.0), // #EFF6FF
    borderColor: rgb(0.576, 0.773, 0.992), // #93C5FD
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

  // Page 2 (dedicated): Resumo para Cobertura Fiscal — Empresa 0301 (only when 0301 invoices are present)
  if (summary.coverageSummary.invoiceCount > 0) {
    drawCoverageSummaryPages(outDoc, fontRegular, fontBold, fontMono, summary);
  }

  // Cache each decoded source PDFDocument once (Map<fileId, PDFDocument>) for binary page cloning via copyPages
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
    // Interleave in exact route order: binary-clone each NF page -> binary-clone each paired Boleto page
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
