import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  COMPANY_CONFIG,
  type BoletoItem,
  type CompanyCode,
  type CoverageProductCategory,
  type DanfeProductItem,
  type DeclaredDuplicate,
  type FileSlotKey,
  type InvoiceRecord,
  type PaymentCondition,
  type UploadedPdfFile,
} from '../../features/audit/types';
import {
  getExemptEmptyCfopLabel,
  validateCfopAndNatureza,
} from '../../features/audit/auditEngine';
import {
  diffDaysBetweenBrDates,
  formatCnpjOrCpf,
  isSupermercadosBhName,
  normalizeDigits,
  normalizeTextUpper,
  onlyDigits,
  padNf,
  parseBrDateToSortKey,
  parseBrazilianNumber,
} from '../formatters';
import {
  validateBoletoItem,
  validateDanfeProductItem,
  validateDeclaredDuplicate,
  validateInvoiceRecord,
} from '../schemas';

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
  const spacedMatch = text.match(/(?:\d{4}[\s.-]*){10}\d{4}/);
  if (spacedMatch) {
    const clean = onlyDigits(spacedMatch[0]);
    if (clean.length === 44) return clean;
  }
  const plainMatch = text.match(/\b(\d{44})\b/);
  if (plainMatch) return plainMatch[1];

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

  // Camada 2: CNPJ Normalizado ou Razão Social "DISTRIBUIDORA IGARAPE" no cabeçalho/emitente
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

  return {
    company: '0202',
    issuerCnpj: cnpj0202,
    requiresCoverageCopy: false,
  };
}

function extractDanfeNfNumber(lines: string[], fullText: string): string | undefined {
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
      const next = lines[i + 1] ?? '';
      const cleaned = next
        .replace(/\b\d{15}\b.*$/, '')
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
  // Priorize campo/coluna explícita CFOP para evitar falsos positivos em endereços/códigos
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

  const cnpjs = extractAllCnpjs(destText).filter(
    (c) =>
      c !== issuerCnpj &&
      c !== COMPANY_CONFIG['0202'].cnpjDigits &&
      c !== COMPANY_CONFIG['0301'].cnpjDigits,
  );
  let cnpjDigits = cnpjs[0] ?? '';

  if (!cnpjDigits) {
    const cpfMatch = destText.match(/\b(\d{3}\.\d{3}\.\d{3}-\d{2})\b/);
    if (cpfMatch) cnpjDigits = onlyDigits(cpfMatch[1]);
  }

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
    results.push(
      validateDeclaredDuplicate({
        parcel: match[1],
        dueDate: match[2],
        amount: parseBrazilianNumber(match[3]),
      }),
    );
  }

  if (results.length === 0 && blockMatch) {
    const parcels = scopeText.match(/\b(\d{3})\b/g) ?? [];
    const dates = scopeText.match(/\b(\d{2}\/\d{2}\/\d{4})\b/g) ?? [];
    const amounts = scopeText.match(/\b([\d.]+,\d{2})\b/g) ?? [];
    const count = Math.min(parcels.length, dates.length, amounts.length);
    for (let i = 0; i < count; i += 1) {
      results.push(
        validateDeclaredDuplicate({
          parcel: parcels[i],
          dueDate: dates[i],
          amount: parseBrazilianNumber(amounts[i]),
        }),
      );
    }
  }

  return results;
}

function extractPedido(text: string): string {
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
      paymentConditionLabel:
        getExemptEmptyCfopLabel(cfop) === 'Amostra Grátis (Isento)'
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
    if (diffDays === null) return true;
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
  if (cleanCode === '020100010' || norm.includes('VASILHAME') || norm.includes('GARRAFAO')) {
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
          items.push(
            validateDanfeProductItem({
              code,
              description,
              unit,
              quantity,
              unitPrice,
              totalValue,
              category: classifyCoverageProductCategory(code, description),
            }),
          );
        }
        continue;
      }

      // Pattern B: Classic SEFAZ row without dash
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
          items.push(
            validateDanfeProductItem({
              code,
              description,
              unit,
              quantity,
              unitPrice,
              totalValue,
              category: classifyCoverageProductCategory(code, description),
            }),
          );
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

    return validateInvoiceRecord({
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
    });
  });
}

function splitFirstBoletoCopy(page: ExtractedPdfPage): {
  primaryHalf: string;
  fullPage: string;
  primaryChunks: PositionedChunk[];
} {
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
      if (yDiff > 4) return b.y - a.y;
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
    .replace(/\b\d{2}\/\d{2}\/\d{4}\b/g, ' ')
    .replace(/\b\d{2}\/\d{2}\/\d{2}\b/g, ' ')
    .replace(/\b(?:19|20)\d{2}\b/g, ' ')
    .replace(/\b\d{5}\.\d{5,6}\b/g, ' ');
}

function extractBoletoDocTokenFromString(raw: string): string | undefined {
  const sanitized = stripDatesYearsAndBarcodeNoise(raw);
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

    let documentNumberRaw = '';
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

    return validateBoletoItem({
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
    });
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
