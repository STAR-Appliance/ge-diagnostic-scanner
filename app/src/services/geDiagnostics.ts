import { erdCatalog, getErdEntry } from './erdDecoder';
import type { ErdEntry, LiveErdRecord } from '../types/erd';

export type ApplianceCategory = 'dryer' | 'washer' | 'refrigerator' | 'dishwasher' | 'cooking' | 'other';
export type LiveSectionKey = 'cycle' | 'temp' | 'actuators' | 'options' | 'counters';

export interface SerialDomInfo {
  monthIndex: number;
  monthName: string;
  year: number;
  altYear: number;
  ageLabel: string;
  daysSince: number;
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
  const withoutPrefix = serial.replace(/^serial\s*number\s*:\s*/i, '');
  const clean = withoutPrefix.trim().toUpperCase();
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

  const manufactureDate = new Date(bestYear, monthInfo.index - 1, 15);
  const diffDays = Math.max(0, Math.round((now.getTime() - manufactureDate.getTime()) / (1000 * 60 * 60 * 24)));

  return {
    monthIndex: monthInfo.index,
    monthName: monthInfo.name,
    year: bestYear,
    altYear,
    ageLabel,
    daysSince: diffDays,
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
    if (num === 6) return 'dishwasher';
    if (num === 4 || num === 5 || num === 7 || num === 8 || num === 9 || num === 11 || num === 12 || num === 13) {
      return 'cooking';
    }
  }
  const low = (decodedSummary ?? '').toLowerCase();
  if (low.includes('dryer')) return 'dryer';
  if (low.includes('washer') || low.includes('laundry')) return 'washer';
  if (low.includes('refrigerator') || low.includes('freezer')) return 'refrigerator';
  if (low.includes('dishwasher')) return 'dishwasher';
  if (low.includes('oven') || low.includes('range') || low.includes('cooktop') || low.includes('microwave')) {
    return 'cooking';
  }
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
    case 'dishwasher':
      return 'Посудомоечная машина';
    case 'cooking':
      return 'Плита / Духовка';
    default:
      return 'Прибор GE';
  }
}

export function getApplianceLabelEn(cat: ApplianceCategory): string {
  switch (cat) {
    case 'dryer':
      return 'Dryer';
    case 'washer':
      return 'Washer';
    case 'refrigerator':
      return 'Refrigerator';
    case 'dishwasher':
      return 'Dishwasher';
    case 'cooking':
      return 'Range / Oven';
    default:
      return 'Appliance';
  }
}

export function getPassportErdsForCategory(cat: ApplianceCategory): string[] {
  const base = [
    '0x0001',
    '0x0002',
    '0x0008',
    '0x0031',
    '0x0035',
    '0x0039',
    '0x003A',
    '0x003B',
    '0x003C',
    '0x007F',
    '0x008F',
    '0x0090',
    '0x0099',
    '0x0100',
    '0x0101',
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
    return [...base, '0x2003', '0x2008', '0x2009', '0x203E'];
  }
  if (cat === 'dryer') {
    return [...base, '0x2003', '0x2022', '0x2023'];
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
    erdSet.add('0x234A');
    erdSet.add('0x234B');
    if (cat === 'washer') {
      erdSet.add('0x3227');
    }
  } else if (cat === 'refrigerator') {
    addRange(0x1000, 0x12ff, 0x107f);
    addRange(0x1400, 0x14ff, 0x1430);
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

const STATIC_PASSPORT_SET = new Set<string>([
  '0x0001', '0x0002', '0x0008', '0x0031', '0x0035', '0x0039', '0x003A', '0x003B', '0x003C',
  '0x007F', '0x008F', '0x0090', '0x0099', '0x0100', '0x0101', '0x0103', '0x0104', '0x0106',
  '0x0107', '0x101D', '0x1151', '0x1152', '0x1153', '0x1154', '0x1155', '0x1156', '0x1157',
  '0x1158', '0x1159', '0x115A', '0x115B', '0x115C', '0x115D',
]);

export const SERVICE_SENSOR_PROBE_ERDS: string[] = [
  '0xF311',
  '0xF30E',
  '0xF30C',
  '0xF015',
  '0xF016',
];

export const SERVICE_MODE_TELEMETRY_ERDS: string[] = [
  '0xF013',
  '0xF014',
  '0xF015',
  '0xF016',
  '0xF0B8',
  '0xF30C',
  '0xF30E',
  '0xF311',
];

const ALWAYS_LIVE_SENSOR_IDS = new Set<string>([
  '0x1004', '0x1016', '0x1025', '0x1026', '0x105C', '0x105D', '0x1078',
  '0x120E', '0x120F', '0x125B', '0x125C', '0x125D', '0x1267',
  '0x140D', '0x140E', '0x142E', '0x142F', '0x1430', '0x14C5',
  '0x2000', '0x2001', '0x2002', '0x2003', '0x2007', '0x200A', '0x200C', '0x200E',
  '0x2010', '0x2012', '0x2013', '0x2026', '0x202B', '0x202C', '0x202D',
  '0x2042', '0x2043', '0x204D', '0x2050', '0x2053', '0x2163', '0x217C', '0x234B',
  ...SERVICE_MODE_TELEMETRY_ERDS,
]);

export function isRealtimeSensorErd(erdId: string, entry?: ErdEntry): boolean {
  const norm = erdId.toUpperCase().replace(/^0X/, '0x');
  if (STATIC_PASSPORT_SET.has(norm)) return false;
  if (ALWAYS_LIVE_SENSOR_IDS.has(norm)) return true;

  const meta = entry ?? getErdEntry(norm);
  if (!meta) return false;

  const name = meta.name.toLowerCase();
  const hay = `${name} ${(meta.symbol ?? '').toLowerCase()} ${meta.desc.toLowerCase()}`;

  // Strict exclusion of allowables, requests, sheet configs, mycycle tables, pricing, BLE internals
  if (
    hay.includes('allowable') ||
    hay.includes('request') ||
    hay.includes('pricing') ||
    hay.includes('configuration') ||
    hay.includes('dryer sheet') ||
    hay.includes('mycycle') ||
    hay.includes('my cycle') ||
    hay.includes('usage profile') ||
    hay.includes('push notification') ||
    hay.includes('supported notification') ||
    hay.includes('available ') ||
    hay.includes('ble erd stream') ||
    hay.includes('event sequence') ||
    hay.includes('heartbeat') ||
    hay.includes('writable state') ||
    hay.includes('writeable state') ||
    hay.includes('reset ') ||
    hay.includes('clear ') ||
    hay.includes('commercial') ||
    hay.includes('deprecated') ||
    hay.includes('limit') ||
    hay.includes('range data') ||
    hay.includes('link data')
  ) {
    return false;
  }

  if (meta.role === 'sensor') {
    return true;
  }

  return (
    hay.includes('temp') ||
    hay.includes('thermistor') ||
    hay.includes('door') ||
    hay.includes('lid') ||
    hay.includes('lock') ||
    hay.includes('cycle') ||
    hay.includes('remaining') ||
    hay.includes('humidity') ||
    hay.includes('moisture') ||
    hay.includes('dryness') ||
    hay.includes('heater') ||
    hay.includes('motor') ||
    hay.includes('speed') ||
    hay.includes('rpm') ||
    hay.includes('valve') ||
    hay.includes('pump') ||
    hay.includes('fan') ||
    hay.includes('compressor') ||
    hay.includes('defrost') ||
    hay.includes('count') ||
    hay.includes('runtime') ||
    hay.includes('hours') ||
    hay.includes('days')
  );
}

export function isLiveSensorRecord(rec: LiveErdRecord, entry?: ErdEntry): boolean {
  if (!isRealtimeSensorErd(rec.erd, entry)) return false;
  const valLow = rec.decodedSummary.trim().toLowerCase();
  if (
    valLow === '' ||
    valLow === '(empty)' ||
    valLow === 'request processed' ||
    valLow === 'not applicable' ||
    valLow === 'not equipped' ||
    valLow === 'feature unavailable' ||
    valLow === 'not defined' ||
    valLow.includes('request processed') ||
    valLow.includes('not applicable')
  ) {
    return false;
  }
  return true;
}

export interface UsageStatsSummary {
  daysInServiceLabel: string;
  totalCyclesLabel: string;
  cycleSourceErd: string | null;
  usageRecords: Array<{ rec: LiveErdRecord; meta: ErdEntry | undefined }>;
  firmwareRecords: Array<{ rec: LiveErdRecord; meta: ErdEntry | undefined }>;
}

export function extractUsageStats(
  liveErds: Record<string, LiveErdRecord>,
  dom: SerialDomInfo | null,
): UsageStatsSummary {
  let totalCyclesLabel = 'N/A (не передаётся платой)';
  let cycleSourceErd: string | null = null;
  let runtimeDaysFromBoard: number | null = null;

  const usageRecords: Array<{ rec: LiveErdRecord; meta: ErdEntry | undefined }> = [];
  const firmwareRecords: Array<{ rec: LiveErdRecord; meta: ErdEntry | undefined }> = [];

  // Priority cycle count ERDs
  const priorityCycleIds = ['0x2003', '0x234B', '0xE101', '0xE201', '0xE301', '0x12D0', '0x12D1'];
  for (const id of priorityCycleIds) {
    const rec = liveErds[id];
    if (rec && rec.decodedSummary && !rec.decodedSummary.toLowerCase().includes('not')) {
      totalCyclesLabel = id === '0x234B' ? `${rec.decodedSummary} (с Self Clean)` : rec.decodedSummary;
      cycleSourceErd = id;
      break;
    }
  }

  for (const rec of Object.values(liveErds)) {
    const meta = getErdEntry(rec.erd);
    const hay = `${meta?.name ?? ''} ${meta?.symbol ?? ''}`.toLowerCase();

    if (
      STATIC_PASSPORT_SET.has(rec.erd) &&
      rec.erd !== '0x0001' &&
      rec.erd !== '0x0002' &&
      rec.erd !== '0x0008'
    ) {
      firmwareRecords.push({ rec, meta });
    }

    if (
      rec.erd === '0x2003' ||
      rec.erd === '0x234B' ||
      rec.erd === '0x1101' ||
      rec.erd === '0x1102' ||
      rec.erd === '0x1103' ||
      rec.erd === '0x1104' ||
      rec.erd === '0x1105' ||
      rec.erd === '0x140D' ||
      rec.erd === '0x140E' ||
      hay.includes('count') ||
      hay.includes('runtime') ||
      hay.includes('run time') ||
      hay.includes('hours') ||
      hay.includes('days') ||
      hay.includes('total') ||
      hay.includes('cumulative')
    ) {
      if (!hay.includes('allowable') && !hay.includes('request')) {
        usageRecords.push({ rec, meta });
      }
      if (!cycleSourceErd && hay.includes('cycle') && hay.includes('count')) {
        totalCyclesLabel = rec.decodedSummary;
        cycleSourceErd = rec.erd;
      }
      if (hay.includes('runtime') || hay.includes('run time')) {
        const mins = Number.parseInt(rec.decodedSummary, 10);
        if (!Number.isNaN(mins) && mins > 0) {
          runtimeDaysFromBoard = Math.max(1, Math.round(mins / 1440));
        }
      }
    }
  }

  usageRecords.sort((a, b) => Number.parseInt(a.rec.erd, 16) - Number.parseInt(b.rec.erd, 16));
  firmwareRecords.sort((a, b) => Number.parseInt(a.rec.erd, 16) - Number.parseInt(b.rec.erd, 16));

  let daysInServiceLabel = '—';
  if (runtimeDaysFromBoard !== null) {
    daysInServiceLabel = `${runtimeDaysFromBoard} дн. (с платы)`;
  } else if (dom) {
    daysInServiceLabel = `~${dom.daysSince} дн. (с DOM)`;
  }

  return {
    daysInServiceLabel,
    totalCyclesLabel,
    cycleSourceErd,
    usageRecords,
    firmwareRecords,
  };
}

export interface ControlPresetButton {
  label: string;
  erd: string;
  hex: string;
  variant?: 'primary' | 'danger' | 'default';
  readAfter?: string[];
}

export interface ControlPresetGroup {
  id: string;
  title: string;
  subtitle: string;
  categories: ApplianceCategory[];
  feedbackErds: string[];
  buttons: ControlPresetButton[];
}

export const CURATED_CONTROL_PRESETS: ControlPresetGroup[] = [
  {
    id: 'drum_light',
    title: 'Свет в барабане (0x217C / 0x217D)',
    subtitle: 'Управление подсветкой: 0x217D — команда записи, 0x217C — текущее состояние (плюс прямая запись 0x217C для совместимости).',
    categories: ['dryer', 'washer', 'other'],
    feedbackErds: ['0x217C', '0x217D'],
    buttons: [
      { label: 'Вкл (0x217D = 01)', erd: '0x217D', hex: '01', variant: 'primary', readAfter: ['0x217C', '0x217D'] },
      { label: 'Выкл (0x217D = 00)', erd: '0x217D', hex: '00', readAfter: ['0x217C', '0x217D'] },
      { label: 'Прямо 0x217C = 01', erd: '0x217C', hex: '01', readAfter: ['0x217C'] },
      { label: 'Прямо 0x217C = 00', erd: '0x217C', hex: '00', readAfter: ['0x217C'] },
    ],
  },
  {
    id: 'extended_tumble',
    title: 'Extended Tumble / Антисминание (0x201B / 0x2041 / 0x2051)',
    subtitle: 'Продлённое прокручивание барабана после цикла и запуск в режиме ожидания.',
    categories: ['dryer', 'other'],
    feedbackErds: ['0x201B', '0x2051', '0x2041'],
    buttons: [
      { label: 'Опция Вкл (0x2051 = 01)', erd: '0x2051', hex: '01', variant: 'primary', readAfter: ['0x2051', '0x201B'] },
      { label: 'Опция Выкл (0x2051 = 00)', erd: '0x2051', hex: '00', readAfter: ['0x2051', '0x201B'] },
      { label: 'Старт Tumble (0x2041 = 00)', erd: '0x2041', hex: '00', variant: 'primary', readAfter: ['0x2000', '0x2001'] },
      { label: 'Legacy Вкл (0x201B = 01)', erd: '0x201B', hex: '01', readAfter: ['0x201B'] },
      { label: 'Legacy Выкл (0x201B = 00)', erd: '0x201B', hex: '00', readAfter: ['0x201B'] },
    ],
  },
  {
    id: 'laundry_cycle',
    title: 'Управление циклом и опциями (0x2040 / 0x2044 / 0x204B)',
    subtitle: 'Остановка цикла, выбор нагрева/сухости и эко-режима с немедленной проверкой 0x2000 / 0x2001.',
    categories: ['dryer', 'washer', 'other'],
    feedbackErds: ['0x2000', '0x2001', '0x2040', '0x2044', '0x204D', '0x2050'],
    buttons: [
      { label: 'Стоп цикла (0x2040 = 00)', erd: '0x2040', hex: '00', variant: 'danger', readAfter: ['0x2000', '0x2001', '0x2040'] },
      { label: 'EcoDry Вкл (0x2044 = 01)', erd: '0x2044', hex: '01', readAfter: ['0x2044'] },
      { label: 'EcoDry Выкл (0x2044 = 00)', erd: '0x2044', hex: '00', readAfter: ['0x2044'] },
      { label: 'Нагрев Med (0x204E = 04)', erd: '0x204E', hex: '04', readAfter: ['0x2050', '0x204E'] },
      { label: 'Без нагрева (0x204E = 01)', erd: '0x204E', hex: '01', readAfter: ['0x2050', '0x204E'] },
    ],
  },
  {
    id: 'fridge_controls',
    title: 'Режимы холодильника (0x100A / 0x100D / 0x100E / 0x100F)',
    subtitle: 'Льдогенератор, Turbo Freeze, Turbo Cool, Quick Ice.',
    categories: ['refrigerator'],
    feedbackErds: ['0x100A', '0x100D', '0x100E', '0x100F', '0x1005'],
    buttons: [
      { label: 'Ice Maker Вкл/Вкл (0x100A = 0101)', erd: '0x100A', hex: '0101', variant: 'primary', readAfter: ['0x100A'] },
      { label: 'Ice Maker Выкл (0x100A = 0000)', erd: '0x100A', hex: '0000', readAfter: ['0x100A'] },
      { label: 'Turbo Freeze Вкл (0x100E = 01)', erd: '0x100E', hex: '01', variant: 'primary', readAfter: ['0x100E'] },
      { label: 'Turbo Freeze Выкл (0x100E = 00)', erd: '0x100E', hex: '00', readAfter: ['0x100E'] },
      { label: 'Turbo Cool Вкл (0x100F = 01)', erd: '0x100F', hex: '01', variant: 'primary', readAfter: ['0x100F'] },
      { label: 'Turbo Cool Выкл (0x100F = 00)', erd: '0x100F', hex: '00', readAfter: ['0x100F'] },
      { label: 'Quick Ice Вкл (0x100D = 01)', erd: '0x100D', hex: '01', readAfter: ['0x100D'] },
    ],
  },
  {
    id: 'service_common',
    title: 'Сервисные команды и блокировка (0x0004 / 0x0036 / 0x0032)',
    subtitle: 'Блокировка UI, запрос сервисного режима и перезагрузка платы управления.',
    categories: ['dryer', 'washer', 'refrigerator', 'other'],
    feedbackErds: ['0x0004', '0x0036', '0x200E'],
    buttons: [
      { label: 'Разблокировать UI (0x0004 = 01)', erd: '0x0004', hex: '01', readAfter: ['0x0004'] },
      { label: 'Заблокировать UI (0x0004 = 02)', erd: '0x0004', hex: '02', readAfter: ['0x0004'] },
      { label: 'Service Mode Вкл (0x0036 = 01)', erd: '0x0036', hex: '01', variant: 'primary', readAfter: ['0x0036', '0x200E'] },
      { label: 'Service Mode Выкл (0x0036 = 00)', erd: '0x0036', hex: '00', readAfter: ['0x0036', '0x200E'] },
      { label: 'Reset Board 1с (0x0032 = 01)', erd: '0x0032', hex: '01', variant: 'danger', readAfter: ['0x0001'] },
    ],
  },
];

export function getCatalogWritableErds(cat: ApplianceCategory): ErdEntry[] {
  const out: ErdEntry[] = [];
  for (const entry of Object.values(erdCatalog.erds)) {
    if (!entry.ops.includes('write')) continue;
    const nm = entry.name.toLowerCase();
    if (nm.includes('commercial') || nm.includes('pricing')) continue;
    if (!isErdRelevantForCategory(entry, cat)) continue;
    out.push(entry);
  }
  return out.sort((a, b) => Number.parseInt(a.id, 16) - Number.parseInt(b.id, 16));
}

export interface BusAddressPreset {
  addr: string;
  label: string;
  hint: string;
}

/** Verified GEA bus node addresses from esphome-gea/devices & ge-appliances-re */
export const BUS_ADDRESS_PRESETS: BusAddressPreset[] = [
  { addr: '0xFF', label: '0xFF Auto', hint: 'Broadcast / автопоиск' },
  { addr: '0xC0', label: '0xC0 GEA3', hint: 'Стандартный GEA3 MC (стиралки/сушилки/духовки)' },
  { addr: '0x24', label: '0x24 Dryer', hint: 'GEA2 сушилки Hawk (GFD48 / GTD72)' },
  { addr: '0xF0', label: '0xF0 Fridge', hint: 'GEA2 холодильники French Door (GYE21)' },
  { addr: '0x6F', label: '0x6F Alt', hint: 'Нестандартный узел шины GEA2/GEA3' },
  { addr: '0x00', label: '0x00 MC', hint: 'Старые холодильники GEA2 Mainboard' },
  { addr: '0x40', label: '0x40 DW', hint: 'GEA2 посудомойки (GDT695)' },
];

export function buildDeepDiscoveryErdList(): string[] {
  const list: string[] = [];
  const pushRange = (start: number, end: number): void => {
    for (let code = start; code <= end; code++) {
      list.push(`0x${code.toString(16).toUpperCase().padStart(4, '0')}`);
    }
  };
  pushRange(0x0000, 0x01ff);
  pushRange(0x2000, 0x24ff);
  pushRange(0xf000, 0xf200);
  return list;
}
