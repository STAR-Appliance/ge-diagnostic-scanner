import type { ApplianceCategory, SerialDomInfo } from './geDiagnostics';
import { getApplianceLabelEn } from './geDiagnostics';
import { getErdEntry } from './erdDecoder';
import type { LiveErdRecord } from '../types/erd';

const STORAGE_KEY = 'ge_smarthq_sessions_v1';
const MAX_SESSIONS = 30;

export interface DiagnosticSessionSnapshot {
  id: string;
  savedAt: string;
  model: string;
  serial: string;
  category: ApplianceCategory;
  domLabel: string;
  daysInService: string;
  totalCycles: string;
  bus: string;
  activeFaultCount: number;
  respondedCount: number;
  faultSummaries: string[];
  erds: Array<{
    erd: string;
    name: string;
    hex: string;
    value: string;
  }>;
}

export function loadSavedSessions(): DiagnosticSessionSnapshot[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed as DiagnosticSessionSnapshot[];
  } catch {
    return [];
  }
}

export function saveSessionSnapshot(snapshot: DiagnosticSessionSnapshot): DiagnosticSessionSnapshot[] {
  const current = loadSavedSessions().filter((s) => s.id !== snapshot.id);
  const next = [snapshot, ...current].slice(0, MAX_SESSIONS);
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors cleanly
  }
  return next;
}

export function deleteSessionSnapshot(id: string): DiagnosticSessionSnapshot[] {
  const next = loadSavedSessions().filter((s) => s.id !== id);
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore
  }
  return next;
}

export function clearAllSessions(): void {
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore
  }
}

export function buildCleanTextReport(params: {
  model: string;
  serial: string;
  category: ApplianceCategory;
  dom: SerialDomInfo | null;
  daysInService: string;
  totalCycles: string;
  bus: string;
  firmwareVer: string;
  liveErds: Record<string, LiveErdRecord>;
  activeFaults: Array<{ id: string; name: string; value: string }>;
  includeTechHex: boolean;
}): string {
  const lines: string[] = [
    'SMARTHQ SERVICE DIAGNOSTIC REPORT',
    `Date: ${new Date().toLocaleString()}`,
    `Appliance: ${getApplianceLabelEn(params.category)}`,
    `Model #: ${params.model || 'Unknown'}`,
    `Serial #: ${params.serial || 'Unknown'}`,
    `Manufacture Date: ${params.dom ? `${params.dom.monthName} ${params.dom.year} (${params.dom.ageLabel})` : 'N/A'}`,
    `Days in Service: ${params.daysInService}`,
    `Total Cycles: ${params.totalCycles}`,
    `Bus: ${params.bus} | Scanner FW: ${params.firmwareVer}`,
    '',
    `ACTIVE FAULT CODES (${params.activeFaults.length}):`,
  ];

  if (params.activeFaults.length === 0) {
    lines.push('  None detected');
  } else {
    for (const f of params.activeFaults) {
      lines.push(params.includeTechHex ? `  - [${f.id}] ${f.name}: ${f.value}` : `  - ${f.name}: ${f.value}`);
    }
  }

  const records = Object.values(params.liveErds).sort(
    (a, b) => Number.parseInt(a.erd, 16) - Number.parseInt(b.erd, 16),
  );
  lines.push('', `RESPONDED PARAMETERS (${records.length}):`);
  for (const r of records) {
    const meta = getErdEntry(r.erd);
    const name = meta?.name ?? 'Unknown ERD';
    lines.push(
      params.includeTechHex
        ? `  ${r.erd} | ${name}: ${r.decodedSummary} [HEX=${r.hex}]`
        : `  ${name}: ${r.decodedSummary}`,
    );
  }
  return lines.join('\n');
}
