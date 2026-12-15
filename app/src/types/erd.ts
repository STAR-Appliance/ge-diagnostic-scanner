export interface ErdFieldSchema {
  name: string;
  type: string;
  offset: number;
  size: number;
  values?: Record<string, string | undefined>;
  unit?: string;
}

export type ApplianceGroup =
  | 'common'
  | 'refrigerator'
  | 'washer'
  | 'dryer'
  | 'laundry'
  | 'dishwasher'
  | 'cooking'
  | 'other';

export type ErdRole = 'passport' | 'fault' | 'sensor' | 'control' | 'info';

export interface ErdEntry {
  id: string;
  name: string;
  symbol: string | null;
  group: ApplianceGroup;
  role: ErdRole;
  ops: string[];
  desc: string;
  fields: ErdFieldSchema[];
}

export interface ErdCatalog {
  meta: {
    total_erds: number;
    sources: string[];
  };
  erds: Record<string, ErdEntry>;
  enums: Record<string, Record<string, string>>;
}

export interface DecodedField {
  label: string;
  value: string;
  unit?: string;
}

export interface LiveErdRecord {
  erd: string;
  src: string;
  hex: string;
  rawHex: string;
  decodedSummary: string;
  decodedFields: DecodedField[];
  updatedAt: number;
}

export interface ScannerStatus {
  ver: string;
  mode: 'AUTO' | 'GEA2' | 'GEA3';
  bus: 'NONE' | 'GEA2' | 'GEA3';
  locked: boolean;
  connected: boolean;
  src: string;
  dst: string;
  rx: number;
  tx: number;
  sniff: boolean;
  ota: boolean;
  ip: string;
}

export interface LogMessage {
  id: number;
  ts: string;
  kind: 'log' | 'raw' | 'err' | 'erd' | 'write_ok';
  text: string;
}
