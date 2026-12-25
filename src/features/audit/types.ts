export type CompanyCode = '0202' | '0301';

export type FileSlotKey = 'nf0202' | 'nf0301' | 'boletos';

export type AuditFilter =
  | 'all'
  | 'with-boleto'
  | 'no-boleto'
  | 'cobertura'
  | 'missing-boleto'
  | 'divergencia';

export type InvoiceStatus = 'ok' | 'cobertura' | 'divergencia';

export type PaymentCondition =
  | 'boleto'
  | 'dispensado_bh'
  | 'bonificacao'
  | 'avista_pix'
  | 'avista_d1'
  | 'indefinido';

export const COMPANY_CONFIG: Record<
  CompanyCode,
  {
    name: string;
    cnpjFormatted: string;
    cnpjDigits: string;
    inscricaoEstadual: string;
    address: string;
    phone: string;
    crt: string;
  }
> = {
  '0202': {
    name: 'UNIAO BOSCATTI PARTICIPACAO E ADMINISTRACAO S/A',
    cnpjFormatted: '08.683.964/0002-74',
    cnpjDigits: '08683964000274',
    inscricaoEstadual: '0019583930008',
    address:
      'RODOVIA BR 381 - KM 520 N9301, SN - GROTA DE MESSIAS - IGARAPE/MG - CEP: 32517-899',
    phone: '(31) 3363-4611',
    crt: '3 - REGIME NORMAL',
  },
  '0301': {
    name: 'DISTRIBUIDORA IGARAPE LTDA',
    cnpjFormatted: '33.240.107/0001-66',
    cnpjDigits: '33240107000166',
    inscricaoEstadual: '0034155770032',
    address:
      'RODOVIA BR 381 KM520 N9301, SN - Complemento: KM462 GALPA001 - GROTA DAS MESSIAS - IGARAPE/MG - CEP: 32517-899',
    phone: '(31) 3363-4611',
    crt: '3 - REGIME NORMAL',
  },
};

export interface DeclaredDuplicate {
  parcel: string;
  dueDate: string;
  amount: number;
}

export type CoverageProductCategory = 'agua_20l' | 'vasilhame_pp' | 'outros';

export interface DanfeProductItem {
  code: string;
  description: string;
  unit: string;
  quantity: number;
  unitPrice: number;
  totalValue: number;
  category: CoverageProductCategory;
}

export interface CoverageOtherProductTotal {
  code: string;
  description: string;
  unit: string;
  quantity: number;
  value: number;
}

export interface CoverageDetailRow {
  nfNumber: string;
  pedido: string;
  customerName: string;
  productCode: string;
  productDescription: string;
  unit: string;
  quantity: number;
  value: number;
  category: CoverageProductCategory;
}

export interface CoverageSummary {
  invoiceCount: number;
  agua20lQuantity: number;
  agua20lValue: number;
  vasilhamePpQuantity: number;
  vasilhamePpValue: number;
  otherItems: CoverageOtherProductTotal[];
  detailRows: CoverageDetailRow[];
  totalQuantity: number;
  totalValue: number;
}

export interface BoletoItem {
  id: string;
  installmentLabel: string; // e.g., "1/1", "1/2", "2/2"
  installmentNumber?: number;
  documentNumberRaw: string; // e.g., "000375361/1"
  nfBaseNumber?: string; // Normalized NF digits without leading zeros
  nfNumber?: string; // 9-digit padded NF for display
  pedido?: string;
  beneficiaryCnpj?: string; // 14 digits
  payerCnpj?: string; // 11 or 14 digits
  payerName?: string;
  dueDate: string; // DD/MM/YYYY
  dueDateSortKey: string; // YYYY-MM-DD
  amount: number;
  nossoNumero?: string;
  linhaDigitavel?: string;
  sourceFileId: string; // ID of the uploaded boleto PDF file
  sourceFileName: string; // File name for trace & display
  sourcePageIndex: number; // 0-indexed page in that boleto PDF
  sourcePdfId: FileSlotKey;
  rawText: string;
}

export interface InvoiceSourcePage {
  fileId: string;
  fileName: string;
  pageIndex: number; // 0-indexed page in that specific PDF
}

export interface InvoiceRecord {
  id: string;
  orderIndex: number; // 1-based route order
  company: CompanyCode;
  issuerCnpj: string; // 14 digits
  pedido: string;
  nfNumber: string; // 9 digits padded, e.g. "000375360"
  nfNormalized: string; // without leading zeros, e.g. "375360"
  accessKey?: string; // 44 digits
  serie: string;
  issueDate: string;
  customerName: string;
  customerCnpj: string; // formatted for display
  customerCnpjDigits: string; // digits only for matching
  city: string;
  cfop: string;
  naturezaOperacao: string;
  operationLabel: string;
  cfopValid: boolean;
  isBonificacao: boolean;
  isBoletoExemptBh: boolean;
  paymentCondition: PaymentCondition;
  paymentConditionLabel: string;
  paymentTermMatched?: string;
  requiresCoverageCopy: boolean;
  coverageCopyDone?: boolean;
  value: number;
  grossWeightKg: number;
  volumes: number;
  declaredDuplicates: DeclaredDuplicate[];
  items?: DanfeProductItem[];
  boletos: BoletoItem[];
  sourcePages: InvoiceSourcePage[]; // Ordered source PDF + page index per sheet
  sourcePageIndices: number[]; // Convenience array of page indices
  sourcePdfId: FileSlotKey;
  rawTextPages: Array<{ pageNumber: number; fileName: string; text: string }>;
  notes?: string;
  divergenceReasons: string[];
  status: InvoiceStatus;
}

export interface UploadedPdfFile {
  id: string;
  slot: FileSlotKey;
  fileName: string;
  fileSizeBytes: number;
  pageCount: number;
  detectedItemCount: number; // Logical NFs identified (for NF slots) or pages/titles (for boletos)
  rawBytes: ArrayBuffer;
  uploadedAt: string;
}

export interface AuditSummary {
  totalNfs: number;
  count0202: number;
  count0301: number;
  pairedNfsCount: number;
  totalBoletosCount: number;
  totalBillableNfs: number;
  pairedPercentage: number;
  totalWeightKg: number;
  totalVolumes: number;
  totalValue: number;
  totalBoletosValue: number;
  filterCounts: {
    all: number;
    withBoleto: number;
    noBoleto: number;
    cobertura: number;
    missingBoleto: number;
    divergencia: number;
  };
  coverageRecords: InvoiceRecord[];
  coverageSummary: CoverageSummary;
  missingBoletoRecords: InvoiceRecord[];
  divergenceRecords: InvoiceRecord[];
  unmatchedBoletos: BoletoItem[];
  totalDivergenceIssues: number;
}
