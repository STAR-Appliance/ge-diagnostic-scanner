import { erdCatalog, getErdEntry } from './erdDecoder';
import type { ErdEntry } from '../types/erd';

export type ApplianceCategory = 'dryer' | 'washer' | 'refrigerator' | 'other';
export type LiveSectionKey = 'cycle' | 'temp' | 'actuators' | 'options' | 'counters';

export interface SerialDomInfo {
  monthName: string;
  year: number;
  altYear: number;
  ageLabel: string;
  code: string;
}

const GE_MONTHS: Record<string, { index: number; name: string }> = {
  A: { index: 1, name: 'Январь' },
  D: { index: 2, name: 'Февраль' },
  F: { index: 3, name: 'Март' },
  G: { index: 4, name: 'Апрель' },
  H: { index: 5, name: 'Май' },
  L: { index: 6, name: 'Июнь' },
  M: { index: 7, name: 'Июль' },
  R: { index: 8, name: 'Август' },
  S: { index: 9, name: 'Сентябрь' },
  T: { index: 10, name: 'Октябрь' },
  V: { index: 11, name: 'Ноябрь' },
  Z: { index: 12, name: 'Декабрь' },
};

// Modern 12-year cycle anchor (2015..2026)
const GE_YEARS_LATEST: Record<string, number> = {
  A: 2025,
  D: 2026,
  F: 2015,
  G: 2016,
  H: 2017,
  L: 2018,
  M: 2019,
  R: 2020,
  S: 2021,
  T: 2022,
  V: 2023,
  Z: 2024,
};

export function trimTrailingZerosHex(hex: string): string {
  const clean = hex.replace(/^0x/i, '').toUpperCase();
  if (clean.length <= 2) return clean || '00';
  const trimmed = clean.replace(/(00)+$/g, '');
  return trimmed.length > 0 ? trimmed : '00';
}

export function decodeGeSerialDate(serial: string): SerialDomInfo | null {
  const clean = serial.trim().toUpperCase();
  if (clean.length < 2) return null;
  const mChar = clean[0];
  const yChar = clean[1];
  const monthInfo = GE_MONTHS[mChar];
  const year = GE_YEARS_LATEST[yChar];
  if (!monthInfo || !year) return null;

  const now = new Date();
  let bestYear = year;
  if (bestYear > now.getFullYear()) {
    bestYear -= 12;
  }
  const altYear = bestYear - 12;

  const totalMonths = (now.getFullYear() - bestYear) * 12 + (now.getMonth() + 1 - monthInfo.index);
  let ageLabel = 'менее 1 мес.';
  if (totalMonths >= 12) {
    const yrs = Math.floor(totalMonths / 12);
    const mos = totalMonths % 12;
    ageLabel = mos > 0 ? `~${yrs} г. ${mos} мес.` : `~${yrs} г.`;
  } else if (totalMonths > 0) {
    ageLabel = `~${totalMonths} мес.`;
  }

  return {
    monthName: monthInfo.name,
    year: bestYear,
    altYear,
    ageLabel,
    code: `${mChar}${yChar}`,
  };
}

export function classifyApplianceCategory(hexType?: string, decodedSummary?: string): ApplianceCategory {
  if (hexType) {
    const clean = hexType.replace(/^0x/i, '').trim();
    const num = Number.parseInt(clean.slice(0, 2), 16);
    if (num === 1) return 'dryer';
    if (num === 2 || num === 23 || num === 46) return 'washer';
    if (num === 3 || num === 24 || num === 25 || num === 48) return 'refrigerator';
  }
  const low = (decodedSummary ?? '').toLowerCase();
  if (low.includes('dryer')) return 'dryer';
  if (low.includes('washer') || low.includes('laundry')) return 'washer';
  if (low.includes('refrigerator') || low.includes('freezer')) return 'refrigerator';
  return 'other';
}

export function getApplianceLabelRu(cat: ApplianceCategory): string {
  switch (cat) {
    case 'dryer':
      return 'Сушильная машина';
    case 'washer':
      return 'Стиральная машина';
    case 'refrigerator':
      return 'Холодильник';
    default:
      return 'Не определён';
  }
}

export function getPassportErdsForCategory(cat: ApplianceCategory): string[] {
  const base = [
    '0x0001',
    '0x0002',
    '0x0008',
    '0x0035',
    '0x0039',
    '0x003A',
    '0x003B',
    '0x003C',
    '0x0099',
    '0x0100',
    '0x0103',
    '0x0106',
  ];
  if (cat === 'refrigerator') {
    return [
      ...base,
      '0x101D',
      '0x1101',
      '0x1103',
      '0x1151',
      '0x1152',
      '0x1153',
      '0x1154',
      '0x1155',
      '0x1157',
    ];
  }
  if (cat === 'washer') {
    return [...base, '0x2008', '0x2009', '0x203E'];
  }
  if (cat === 'dryer') {
    return [...base, '0x2022', '0x2023'];
  }
  return base;
}

export function isErdRelevantForCategory(entry: ErdEntry | undefined, cat: ApplianceCategory): boolean {
  if (!entry || cat === 'other') return true;
  if (entry.group === 'common' || entry.group === 'other') {
    const code = Number.parseInt(entry.id, 16);
    if (code >= 0x3000) return false;
    return true;
  }
  if (cat === 'dryer') {
    return entry.group === 'dryer' || entry.group === 'laundry';
  }
  if (cat === 'washer') {
    return entry.group === 'washer' || entry.group === 'laundry' || entry.id === '0x3227';
  }
  if (cat === 'refrigerator') {
    return entry.group === 'refrigerator';
  }
  return true;
}

export function isUserSettingNotFault(entry: ErdEntry | undefined): boolean {
  if (!entry) return false;
  const hay = `${entry.name} ${entry.symbol ?? ''} ${entry.desc}`.toLowerCase();
  if (
    hay.includes('damp alert') ||
    hay.includes('alert volume') ||
    hay.includes('notification') ||
    hay.includes('mute') ||
    hay.includes('reminder') ||
    hay.includes('end of cycle alarm')
  ) {
    return true;
  }
  return false;
}

export function getFaultErdsForCategory(cat: ApplianceCategory): string[] {
  const result: string[] = [];
  for (const entry of Object.values(erdCatalog.erds)) {
    if (entry.role !== 'fault') continue;
    if (isErdRelevantForCategory(entry, cat)) {
      result.push(entry.id);
    }
  }
  return result.sort((a, b) => Number.parseInt(a, 16) - Number.parseInt(b, 16));
}

export function buildDiagnosticsErdList(cat: ApplianceCategory): string[] {
  const erdSet = new Set<string>(getPassportErdsForCategory(cat));

  const addRange = (startHex: number, endHex: number, coreEndHex: number): void => {
    for (const entry of Object.values(erdCatalog.erds)) {
      const code = Number.parseInt(entry.id, 16);
      if (code >= startHex && code <= endHex) {
        erdSet.add(entry.id);
      }
    }
    // Include core contiguous block so undocumented diagnostic ERDs are also probed
    for (let code = startHex; code <= coreEndHex; code++) {
      erdSet.add(`0x${code.toString(16).toUpperCase().padStart(4, '0')}`);
    }
  };

  if (cat === 'dryer' || cat === 'washer') {
    addRange(0x2000, 0x22ff, 0x207f);
    if (cat === 'washer') {
      erdSet.add('0x3227');
    }
  } else if (cat === 'refrigerator') {
    addRange(0x1000, 0x12ff, 0x107f);
  } else {
    // Unknown appliance: check common laundry + fridge core diagnostic ERDs
    addRange(0x2000, 0x207f, 0x204f);
    addRange(0x1000, 0x107f, 0x1040);
  }

  return Array.from(erdSet).sort((a, b) => Number.parseInt(a, 16) - Number.parseInt(b, 16));
}

export function getLiveSection(erdId: string): LiveSectionKey {
  const entry = getErdEntry(erdId);
  const hay = `${entry?.name ?? ''} ${entry?.symbol ?? ''}`.toLowerCase();

  if (
    hay.includes('temp') ||
    hay.includes('thermistor') ||
    hay.includes('kelvin') ||
    hay.includes('dryness') ||
    hay.includes('damp') ||
    hay.includes('humidity')
  ) {
    return 'temp';
  }
  if (
    hay.includes('door') ||
    hay.includes('lock') ||
    hay.includes('tumble') ||
    hay.includes('spin') ||
    hay.includes('heater') ||
    hay.includes('compressor') ||
    hay.includes('valve') ||
    hay.includes('fan') ||
    hay.includes('defrost') ||
    hay.includes('current') ||
    hay.includes('ice maker') ||
    hay.includes('motor')
  ) {
    return 'actuators';
  }
  if (
    hay.includes('cycle') ||
    hay.includes('time') ||
    hay.includes('state') ||
    hay.includes('status') ||
    hay.includes('delay')
  ) {
    return 'cycle';
  }
  if (
    hay.includes('count') ||
    hay.includes('total') ||
    hay.includes('hours') ||
    hay.includes('energy') ||
    hay.includes('water') ||
    hay.includes('gas') ||
    hay.includes('usage') ||
    hay.includes('consumption') ||
    hay.includes('life')
  ) {
    return 'counters';
  }
  return 'options';
}

export const LIVE_SECTION_LABELS: Record<LiveSectionKey, string> = {
  cycle: 'Цикл и время',
  temp: 'Температуры и влажность',
  actuators: 'Нагрев / Двигатель / Дверь / Клапаны',
  options: 'Опции и настройки',
  counters: 'Счётчики и ресурсы',
};
