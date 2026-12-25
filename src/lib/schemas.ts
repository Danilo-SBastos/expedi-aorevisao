import { z } from 'zod';
import type {
  BoletoItem,
  DanfeProductItem,
  DeclaredDuplicate,
  InvoiceRecord,
} from '../features/audit/types';

/** Coerces unknown values to a finite non-negative number (never NaN or Infinity). */
const safeNonNegativeNumber = z
  .number()
  .refine((v) => Number.isFinite(v) && v >= 0)
  .catch(0);

const safeNonNegativeInt = z
  .number()
  .refine((v) => Number.isFinite(v) && v >= 0)
  .transform((v) => Math.trunc(v))
  .catch(0);

export const companyCodeSchema = z.enum(['0202', '0301']).catch('0202');

export const fileSlotKeySchema = z.enum(['nf0202', 'nf0301', 'boletos']).catch('nf0202');

export const invoiceStatusSchema = z.enum(['ok', 'cobertura', 'divergencia']).catch('ok');

export const paymentConditionSchema = z
  .enum(['boleto', 'dispensado_bh', 'bonificacao', 'avista_pix', 'avista_d1', 'indefinido'])
  .catch('indefinido');

export const coverageProductCategorySchema = z
  .enum(['agua_20l', 'vasilhame_pp', 'outros'])
  .catch('outros');

export const declaredDuplicateSchema = z.object({
  parcel: z.string().catch('001'),
  dueDate: z.string().catch(''),
  amount: safeNonNegativeNumber,
});

export const danfeProductItemSchema = z.object({
  code: z.string().catch(''),
  description: z.string().catch('Produto sem descrição'),
  unit: z.string().catch('UN'),
  quantity: safeNonNegativeNumber,
  unitPrice: safeNonNegativeNumber,
  totalValue: safeNonNegativeNumber,
  category: coverageProductCategorySchema,
});

export const boletoItemSchema = z.object({
  id: z.string(),
  installmentLabel: z.string().catch('1/1'),
  installmentNumber: z
    .number()
    .int()
    .positive()
    .refine((v) => Number.isFinite(v))
    .optional()
    .catch(undefined),
  documentNumberRaw: z.string().catch('S/N'),
  nfBaseNumber: z.string().optional().catch(undefined),
  nfNumber: z.string().optional().catch(undefined),
  pedido: z.string().optional().catch(undefined),
  beneficiaryCnpj: z.string().optional().catch(undefined),
  payerCnpj: z.string().optional().catch(undefined),
  payerName: z.string().optional().catch(undefined),
  dueDate: z.string().catch('31/12/2099'),
  dueDateSortKey: z.string().catch('9999-99-99'),
  amount: safeNonNegativeNumber,
  nossoNumero: z.string().optional().catch(undefined),
  linhaDigitavel: z.string().optional().catch(undefined),
  sourceFileId: z.string(),
  sourceFileName: z.string().catch('boleto.pdf'),
  sourcePageIndex: safeNonNegativeInt,
  sourcePdfId: fileSlotKeySchema,
  rawText: z.string().catch(''),
});

export const invoiceSourcePageSchema = z.object({
  fileId: z.string(),
  fileName: z.string().catch('danfe.pdf'),
  pageIndex: safeNonNegativeInt,
});

export const rawTextPageSchema = z.object({
  pageNumber: z.number().int().positive().catch(1),
  fileName: z.string().catch('danfe.pdf'),
  text: z.string().catch(''),
});

export const invoiceRecordSchema = z.object({
  id: z.string(),
  orderIndex: z.number().int().positive().catch(1),
  company: companyCodeSchema,
  issuerCnpj: z.string().catch(''),
  pedido: z.string().catch('N/D'),
  nfNumber: z.string().catch('000000000'),
  nfNormalized: z.string().catch('0'),
  accessKey: z.string().optional().catch(undefined),
  serie: z.string().catch('001'),
  issueDate: z.string().catch('Não identificada'),
  customerName: z.string().catch('Destinatário não identificado'),
  customerCnpj: z.string().catch('Não identificado'),
  customerCnpjDigits: z.string().catch(''),
  city: z.string().catch('Não informada'),
  cfop: z.string().catch('N/D'),
  naturezaOperacao: z.string().catch('Não identificada'),
  operationLabel: z.string().catch('Outra Operação'),
  cfopValid: z.boolean().catch(true),
  isBonificacao: z.boolean().catch(false),
  isBoletoExemptBh: z.boolean().catch(false),
  paymentCondition: paymentConditionSchema,
  paymentConditionLabel: z.string().catch('Sem Boleto'),
  paymentTermMatched: z.string().optional().catch(undefined),
  requiresCoverageCopy: z.boolean().catch(false),
  coverageCopyDone: z.boolean().optional().catch(false),
  value: safeNonNegativeNumber,
  grossWeightKg: safeNonNegativeNumber,
  volumes: safeNonNegativeInt,
  declaredDuplicates: z.array(declaredDuplicateSchema).catch([]),
  items: z.array(danfeProductItemSchema).optional().catch(undefined),
  boletos: z.array(boletoItemSchema).catch([]),
  sourcePages: z.array(invoiceSourcePageSchema).catch([]),
  sourcePageIndices: z.array(safeNonNegativeInt).catch([]),
  sourcePdfId: fileSlotKeySchema,
  rawTextPages: z.array(rawTextPageSchema).catch([]),
  notes: z.string().optional().catch(undefined),
  divergenceReasons: z.array(z.string()).catch([]),
  status: invoiceStatusSchema,
});

export function validateDeclaredDuplicate(raw: DeclaredDuplicate): DeclaredDuplicate {
  return declaredDuplicateSchema.parse(raw);
}

export function validateDanfeProductItem(raw: DanfeProductItem): DanfeProductItem {
  return danfeProductItemSchema.parse(raw);
}

export function validateBoletoItem(raw: BoletoItem): BoletoItem {
  return boletoItemSchema.parse(raw) as BoletoItem;
}

export function validateInvoiceRecord(raw: InvoiceRecord): InvoiceRecord {
  return invoiceRecordSchema.parse(raw) as InvoiceRecord;
}
