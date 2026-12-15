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

const STATIC_PASSPORT_SET = new Set<string>([
  '0x0001', '0x0002', '0x0008', '0x0031', '0x0035', '0x0039', '0x003A', '0x003B', '0x003C',
  '0x007F', '0x008F', '0x0090', '0x0099', '0x0100', '0x0101', '0x0103', '0x0104', '0x0106',
  '0x0107', '0x101D', '0x1151', '0x1152', '0x1153', '0x1154', '0x1155', '0x1156', '0x1157',
  '0x1158', '0x1159', '0x115A', '0x115B', '0x115C', '0x115D',
]);

export function isRealtimeSensorErd(erdId: string, entry?: ErdEntry): boolean {
  const norm = erdId.toUpperCase().replace(/^0X/, '0x');
  if (STATIC_PASSPORT_SET.has(norm)) return false;

  const meta = entry ?? getErdEntry(norm);
  if (!meta) return false;

  const name = meta.name.toLowerCase();
  const hay = `${name} ${(meta.symbol ?? '').toLowerCase()} ${meta.desc.toLowerCase()}`;

  // Filter out service stubs, allowables tables, write-only requests, pricing, and BLE stream internals
  if (
    hay.includes('allowable') ||
    hay.includes('request') ||
    hay.includes('pricing') ||
    hay.includes('configuration') ||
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
    hay.includes('deprecated')
  ) {
    return false;
  }

  // Always keep real operational counters, drum light selection, temperatures, cycles, door/lock, actuators
  if (
    norm === '0x2003' ||
    norm === '0x200E' ||
    norm === '0x217C' ||
    meta.role === 'sensor'
  ) {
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
