function safeFinite(value: number): number {
  return Number.isFinite(value) ? value : 0;
}

export function formatCurrencyBRL(value: number): string {
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  }).format(safeFinite(value));
}

export function formatWeightKg(value: number): string {
  return `${new Intl.NumberFormat('pt-BR', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(safeFinite(value))} kg`;
}

export function formatQuantity(value: number): string {
  return new Intl.NumberFormat('pt-BR', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(safeFinite(value));
}

export function formatOrderNumber(index: number): string {
  return `#${String(Math.max(1, Math.trunc(safeFinite(index)))).padStart(2, '0')}`;
}

export function formatFileSize(bytes: number): string {
  const safeBytes = Math.max(0, safeFinite(bytes));
  if (safeBytes < 1024) return `${safeBytes} B`;
  const kb = safeBytes / 1024;
  if (kb < 1024) return `${kb.toFixed(0)} KB`;
  return `${(kb / 1024).toFixed(1)} MB`;
}

export function parseBrazilianNumber(raw: string): number {
  const cleaned = raw.replace(/[^\d.,-]/g, '').trim();
  if (!cleaned) return 0;
  let parsed = 0;
  if (cleaned.includes(',') && cleaned.includes('.')) {
    const lastComma = cleaned.lastIndexOf(',');
    const lastDot = cleaned.lastIndexOf('.');
    if (lastComma > lastDot) {
      parsed = Number(cleaned.replace(/\./g, '').replace(',', '.'));
    } else {
      parsed = Number(cleaned.replace(/,/g, ''));
    }
  } else if (cleaned.includes(',')) {
    parsed = Number(cleaned.replace(',', '.'));
  } else {
    parsed = Number(cleaned);
  }
  return Number.isFinite(parsed) ? parsed : 0;
}

export function parseBrDateToSortKey(dateStr: string): string {
  const match = dateStr.match(/(\d{2})\/(\d{2})\/(\d{4})/);
  if (!match) return '9999-99-99';
  const [, d, m, y] = match;
  return `${y}-${m}-${d}`;
}

export function diffDaysBetweenBrDates(issueDate: string, dueDate: string): number | null {
  const issueMatch = issueDate.match(/(\d{2})\/(\d{2})\/(\d{4})/);
  const dueMatch = dueDate.match(/(\d{2})\/(\d{2})\/(\d{4})/);
  if (!issueMatch || !dueMatch) return null;

  const [, id, im, iy] = issueMatch;
  const [, dd, dm, dy] = dueMatch;
  const issueMs = Date.UTC(Number(iy), Number(im) - 1, Number(id));
  const dueMs = Date.UTC(Number(dy), Number(dm) - 1, Number(dd));
  if (Number.isNaN(issueMs) || Number.isNaN(dueMs)) return null;

  return Math.round((dueMs - issueMs) / 86_400_000);
}

export function normalizeDigits(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (!digits) return '';
  return digits.replace(/^0+/, '') || '0';
}

export function onlyDigits(raw: string): string {
  return raw.replace(/\D/g, '');
}

export function padNf(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (!digits) return '000000000';
  return digits.padStart(9, '0').slice(-9);
}

export function normalizeTextUpper(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function isSupermercadosBhName(raw?: string): boolean {
  if (!raw) return false;
  const normalized = normalizeTextUpper(raw);
  return (
    normalized.includes('SUPERMERCADOS BH') ||
    normalized.includes('SUPERMERCADO BH') ||
    normalized.includes('BH SUPERMERCADO')
  );
}

export function formatCnpjOrCpf(digits: string): string {
  const clean = onlyDigits(digits);
  if (clean.length === 14) {
    return clean.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');
  }
  if (clean.length === 11) {
    return clean.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4');
  }
  return digits || 'Não identificado';
}

export function formatCountLabel(count: number, singular: string, plural: string): string {
  const safeCount = Math.max(0, Math.trunc(safeFinite(count)));
  return `${safeCount} ${safeCount === 1 ? singular : plural}`;
}
