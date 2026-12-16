import { SERVICE_MODE_TELEMETRY_ERDS, type ApplianceCategory } from './geDiagnostics';
import type { LiveErdRecord } from '../types/erd';

export type ComponentControlType = 'toggle' | 'segmented' | 'action' | 'pending_probe';
export type DryerFuelType = 'gas' | 'electric';
export type ServiceRelayKey = 'motor' | 'igniter' | 'steam';

export interface WriteStep {
  erd: string;
  hex: string;
  delayAfterMs?: number;
}

export interface ComponentStepOption {
  label: string;
  erd: string;
  hex: string;
  /** Optional multi-step SmartHQ write sequence (overrides single erd/hex when present) */
  steps?: WriteStep[];
  matchFeedback?: string[];
  variant?: 'default' | 'primary' | 'danger';
  dangerous?: boolean;
  relayUpdate?: { relay: ServiceRelayKey | 'all_off'; on: boolean };
}

export interface ComponentCardSpec {
  id: string;
  title: string;
  subtitle: string;
  categories: ApplianceCategory[];
  dryerFuel?: DryerFuelType;
  controlType: ComponentControlType;
  feedbackErds: string[];
  metricErds?: Array<{ erd: string; label: string }>;
  dynamicDrumLight?: boolean;
  relayKey?: ServiceRelayKey;
  /** Prominent safety / usage notice displayed directly on the card */
  hintBanner?: string;
  isProbe?: boolean;
  probeErds?: string[];
  options: ComponentStepOption[];
}

export const SERVICE_MODE_ENTER_STEPS: WriteStep[] = [
  { erd: '0x0036', hex: '0100', delayAfterMs: 250 },
  { erd: '0x0032', hex: '0101', delayAfterMs: 200 },
  { erd: '0xF163', hex: '0100', delayAfterMs: 200 },
  { erd: '0xF011', hex: '0400000000', delayAfterMs: 200 },
];

export const SERVICE_MODE_EXIT_STEPS: WriteStep[] = [
  { erd: '0xF163', hex: '0100', delayAfterMs: 200 },
  { erd: '0xF011', hex: '0400000000', delayAfterMs: 200 },
  { erd: '0x0036', hex: '0000', delayAfterMs: 200 },
];

export function buildSmartHqRelayOnSteps(maskHex: string): WriteStep[] {
  return [
    { erd: '0xF163', hex: '0101', delayAfterMs: 600 },
    { erd: '0xF011', hex: maskHex, delayAfterMs: 200 },
  ];
}

export function buildSmartHqRelayOffSteps(): WriteStep[] {
  return [
    { erd: '0xF163', hex: '0100', delayAfterMs: 200 },
    { erd: '0xF011', hex: '0400000000', delayAfterMs: 200 },
  ];
}

export function detectDryerFuelType(
  model: string,
  liveErds: Record<string, LiveErdRecord>,
): DryerFuelType {
  const clean = model.trim().toUpperCase();
  if (clean.length >= 6) {
    const ch = clean[5];
    if (ch === 'G') return 'gas';
    if (ch === 'E') return 'electric';
  }
  const heater = liveErds['0x2163']?.decodedSummary.toLowerCase() ?? '';
  if (heater.includes('gas')) return 'gas';
  if (heater.includes('electric') || heater.includes('heat pump') || heater.includes('condenser')) {
    return 'electric';
  }
  return 'gas';
}

const DRYER_RELAY_FEEDBACK = ['0xF011', '0xF163', '0x2012', '0x200A', ...SERVICE_MODE_TELEMETRY_ERDS];

export const COMPONENT_PROFILES: ComponentCardSpec[] = [
  // ======================== GAS DRYER (REAL SMARTHQ COMMANDS) ========================
  {
    id: 'dryer_drum_light_gas',
    title: 'Drum Light',
    subtitle: 'Подсветка барабана (авто-режим Service / Consumer)',
    categories: ['dryer', 'other'],
    dryerFuel: 'gas',
    controlType: 'toggle',
    dynamicDrumLight: true,
    feedbackErds: ['0x217C', '0x217D'],
    options: [
      { label: 'OFF', erd: '0x217D', hex: '00', matchFeedback: ['off', '00'] },
      { label: 'ON', erd: '0x217D', hex: '01', matchFeedback: ['on', '01'] },
    ],
  },
  {
    id: 'dryer_motor_gas',
    title: 'Drive / Drum Motor',
    subtitle: 'Прямой тест двигателя барабана (SmartHQ 0xF163 → 0xF011)',
    categories: ['dryer', 'other'],
    dryerFuel: 'gas',
    controlType: 'toggle',
    relayKey: 'motor',
    hintBanner:
      'Дверь должна быть закрыта. Если барабан не стартует — нажмите кнопку Start на панели сушилки.',
    feedbackErds: DRYER_RELAY_FEEDBACK,
    metricErds: [
      { erd: '0x2012', label: 'Door Switch' },
      { erd: '0xF013', label: 'Start / Status' },
    ],
    options: [
      {
        label: 'OFF',
        erd: '0xF011',
        hex: '0400000000',
        steps: buildSmartHqRelayOffSteps(),
        matchFeedback: ['all relays off', '0400000000'],
        relayUpdate: { relay: 'all_off', on: false },
      },
      {
        label: 'ON',
        erd: '0xF011',
        hex: '0402000000',
        steps: buildSmartHqRelayOnSteps('0402000000'),
        matchFeedback: ['drum motor on', '0402000000'],
        relayUpdate: { relay: 'motor', on: true },
      },
    ],
  },
  {
    id: 'dryer_igniter_gas',
    title: 'Igniter (свеча розжига)',
    subtitle: 'Прямой тест воспламенителя газовой горелки (SmartHQ)',
    categories: ['dryer', 'other'],
    dryerFuel: 'gas',
    controlType: 'toggle',
    relayKey: 'igniter',
    feedbackErds: DRYER_RELAY_FEEDBACK,
    metricErds: [
      { erd: '0xF014', label: 'Relay Feedback' },
      { erd: '0xF311', label: 'Sensor 0xF311' },
    ],
    options: [
      {
        label: 'OFF',
        erd: '0xF011',
        hex: '0400000000',
        steps: buildSmartHqRelayOffSteps(),
        matchFeedback: ['all relays off', '0400000000'],
        relayUpdate: { relay: 'all_off', on: false },
      },
      {
        label: 'ON',
        erd: '0xF011',
        hex: '0401010000',
        steps: buildSmartHqRelayOnSteps('0401010000'),
        matchFeedback: ['igniter on', '0401010000'],
        relayUpdate: { relay: 'igniter', on: true },
      },
    ],
  },
  {
    id: 'dryer_steam_valve_gas',
    title: 'Water / Steam Valve',
    subtitle: 'Прямой тест клапана подачи воды на пар (SmartHQ)',
    categories: ['dryer', 'other'],
    dryerFuel: 'gas',
    controlType: 'toggle',
    relayKey: 'steam',
    feedbackErds: DRYER_RELAY_FEEDBACK,
    metricErds: [{ erd: '0xF014', label: 'Relay Feedback' }],
    options: [
      {
        label: 'OFF',
        erd: '0xF011',
        hex: '0400000000',
        steps: buildSmartHqRelayOffSteps(),
        matchFeedback: ['all relays off', '0400000000'],
        relayUpdate: { relay: 'all_off', on: false },
      },
      {
        label: 'ON',
        erd: '0xF011',
        hex: '0401000001',
        steps: buildSmartHqRelayOnSteps('0401000001'),
        matchFeedback: ['steam valve on', '0401000001'],
        relayUpdate: { relay: 'steam', on: true },
      },
    ],
  },
  {
    id: 'dryer_gas_solenoids',
    title: 'Gas Valve Solenoids',
    subtitle: 'Катушки газового клапана (Primary / Secondary)',
    categories: ['dryer', 'other'],
    dryerFuel: 'gas',
    controlType: 'pending_probe',
    isProbe: true,
    feedbackErds: ['0x2163', '0x200E', '0xF014'],
    probeErds: ['0x200E', '0x2163', ...SERVICE_MODE_TELEMETRY_ERDS],
    options: [],
  },

  // ======================== ELECTRIC DRYER ========================
  {
    id: 'dryer_drum_light_elec',
    title: 'Drum Light',
    subtitle: 'Подсветка барабана (авто-режим Service / Consumer)',
    categories: ['dryer'],
    dryerFuel: 'electric',
    controlType: 'toggle',
    dynamicDrumLight: true,
    feedbackErds: ['0x217C', '0x217D'],
    options: [
      { label: 'OFF', erd: '0x217D', hex: '00', matchFeedback: ['off', '00'] },
      { label: 'ON', erd: '0x217D', hex: '01', matchFeedback: ['on', '01'] },
    ],
  },
  {
    id: 'dryer_motor_elec',
    title: 'Drive / Drum Motor',
    subtitle: 'Прямой тест двигателя барабана (SmartHQ 0xF163 → 0xF011)',
    categories: ['dryer'],
    dryerFuel: 'electric',
    controlType: 'toggle',
    relayKey: 'motor',
    hintBanner:
      'Дверь должна быть закрыта. Если барабан не стартует — нажмите кнопку Start на панели сушилки.',
    feedbackErds: DRYER_RELAY_FEEDBACK,
    metricErds: [
      { erd: '0x2012', label: 'Door Switch' },
      { erd: '0xF013', label: 'Start / Status' },
    ],
    options: [
      {
        label: 'OFF',
        erd: '0xF011',
        hex: '0400000000',
        steps: buildSmartHqRelayOffSteps(),
        matchFeedback: ['all relays off', '0400000000'],
        relayUpdate: { relay: 'all_off', on: false },
      },
      {
        label: 'ON',
        erd: '0xF011',
        hex: '0402000000',
        steps: buildSmartHqRelayOnSteps('0402000000'),
        matchFeedback: ['drum motor on', '0402000000'],
        relayUpdate: { relay: 'motor', on: true },
      },
    ],
  },
  {
    id: 'dryer_steam_valve_elec',
    title: 'Water / Steam Valve',
    subtitle: 'Прямой тест клапана подачи воды на пар (SmartHQ)',
    categories: ['dryer'],
    dryerFuel: 'electric',
    controlType: 'toggle',
    relayKey: 'steam',
    feedbackErds: DRYER_RELAY_FEEDBACK,
    options: [
      {
        label: 'OFF',
        erd: '0xF011',
        hex: '0400000000',
        steps: buildSmartHqRelayOffSteps(),
        matchFeedback: ['all relays off', '0400000000'],
        relayUpdate: { relay: 'all_off', on: false },
      },
      {
        label: 'ON',
        erd: '0xF011',
        hex: '0401000001',
        steps: buildSmartHqRelayOnSteps('0401000001'),
        matchFeedback: ['steam valve on', '0401000001'],
        relayUpdate: { relay: 'steam', on: true },
      },
    ],
  },
  {
    id: 'dryer_heater_elec',
    title: 'Heating Element (ТЭН)',
    subtitle: 'Реле нагревательных спиралей ТЭНа (Low / High)',
    categories: ['dryer'],
    dryerFuel: 'electric',
    controlType: 'pending_probe',
    isProbe: true,
    feedbackErds: ['0x2163', '0x200E'],
    probeErds: ['0x200E', '0x2163', ...SERVICE_MODE_TELEMETRY_ERDS],
    options: [],
  },
  {
    id: 'dryer_blower_elec',
    title: 'Blower Fan',
    subtitle: 'Вентилятор обдува / контроль засорённости',
    categories: ['dryer'],
    dryerFuel: 'electric',
    controlType: 'pending_probe',
    isProbe: true,
    feedbackErds: ['0x206F', '0x200E'],
    metricErds: [{ erd: '0x206F', label: 'Blocked Vent' }],
    probeErds: ['0x206F', '0x200E'],
    options: [],
  },

  // ======================== REFRIGERATOR ========================
  {
    id: 'fridge_evap_fan',
    title: 'Evaporator Fan Motor',
    subtitle: 'Вентилятор испарителя FF (BLDC: состояние, Target/PWM, Actual RPM)',
    categories: ['refrigerator'],
    controlType: 'pending_probe',
    isProbe: true,
    feedbackErds: ['0x142E', '0x1430', '0x142F', '0x1103', '0x105C'],
    metricErds: [
      { erd: '0x142E', label: 'Fan State' },
      { erd: '0x1430', label: 'Actual RPM' },
      { erd: '0x142F', label: 'Target / PWM' },
      { erd: '0x105C', label: 'FF Temp' },
    ],
    probeErds: ['0x142E', '0x142F', '0x1430', '0x1103', '0x1105', '0x105C', '0x105D'],
    options: [],
  },
  {
    id: 'fridge_cond_fan',
    title: 'Condenser Fan Motor',
    subtitle: 'Вентилятор конденсатора (BLDC)',
    categories: ['refrigerator'],
    controlType: 'pending_probe',
    isProbe: true,
    feedbackErds: ['0x1103', '0x1105', '0x1078'],
    metricErds: [{ erd: '0x1078', label: 'Ambient' }],
    probeErds: ['0x1103', '0x1105', '0x1078'],
    options: [],
  },
  {
    id: 'fridge_compressor',
    title: 'Compressor',
    subtitle: 'Компрессор / Turbo Freeze & Cool',
    categories: ['refrigerator'],
    controlType: 'segmented',
    feedbackErds: ['0x100E', '0x100F', '0x121B', '0x120D'],
    metricErds: [
      { erd: '0x1004', label: 'Display Temp' },
      { erd: '0x105D', label: 'FZ Actual' },
    ],
    options: [
      { label: 'Off', erd: '0x100E', hex: '00', matchFeedback: ['off'] },
      { label: 'Turbo Cool', erd: '0x100F', hex: '01', matchFeedback: ['on'] },
      { label: 'Turbo Freeze', erd: '0x100E', hex: '01', matchFeedback: ['on'] },
    ],
  },
  {
    id: 'fridge_defrost_heater',
    title: 'Defrost Heater',
    subtitle: 'ТЭН оттайки испарителя',
    categories: ['refrigerator'],
    controlType: 'pending_probe',
    isProbe: true,
    feedbackErds: ['0x1103', '0x1105', '0x105D'],
    probeErds: ['0x1103', '0x1105', '0x105D'],
    options: [],
  },
  {
    id: 'fridge_damper',
    title: 'Damper',
    subtitle: 'Заслонка воздушного канала FF/FZ',
    categories: ['refrigerator'],
    controlType: 'pending_probe',
    isProbe: true,
    feedbackErds: ['0x1105', '0x105C'],
    probeErds: ['0x1105', '0x105C'],
    options: [],
  },
  {
    id: 'fridge_icemaker_valve',
    title: 'Ice Maker / Water Valve',
    subtitle: 'Льдогенератор и тест сброса льда',
    categories: ['refrigerator'],
    controlType: 'toggle',
    feedbackErds: ['0x100A', '0x1030', '0x115E'],
    metricErds: [
      { erd: '0x1007', label: 'Ice Bucket' },
      { erd: '0x1030', label: 'Harvest' },
    ],
    options: [
      { label: 'OFF', erd: '0x100A', hex: '0000', matchFeedback: ['off', '00'] },
      { label: 'ON', erd: '0x100A', hex: '0101', matchFeedback: ['on', '01'] },
    ],
  },
  {
    id: 'fridge_mullion_heater',
    title: 'Mullion / Door Heater',
    subtitle: 'Подогрев перегородки / Humidity Control',
    categories: ['refrigerator'],
    controlType: 'toggle',
    feedbackErds: ['0x100C'],
    options: [
      { label: 'OFF', erd: '0x100C', hex: '00', matchFeedback: ['off', '00'] },
      { label: 'ON', erd: '0x100C', hex: '01', matchFeedback: ['on', '01'] },
    ],
  },

  // ======================== WASHER ========================
  {
    id: 'washer_drive_motor',
    title: 'Drive Motor (Spin / Agitate)',
    subtitle: 'Привод барабана (режим отжима + живые RPM)',
    categories: ['washer'],
    controlType: 'segmented',
    feedbackErds: ['0x2139', '0x2017', '0x202B', '0x202C'],
    metricErds: [
      { erd: '0x202B', label: 'Target RPM' },
      { erd: '0x202C', label: 'Actual RPM' },
    ],
    options: [
      { label: 'Off', erd: '0x212A', hex: '00', matchFeedback: ['no spin', '00'] },
      { label: 'Low', erd: '0x212A', hex: '01', matchFeedback: ['low', '01'] },
      { label: 'Med', erd: '0x212A', hex: '02', matchFeedback: ['medium', '02'] },
      { label: 'High', erd: '0x212A', hex: '03', matchFeedback: ['high', '03'] },
    ],
  },
  {
    id: 'washer_drain_pump',
    title: 'Drain Pump',
    subtitle: 'Сливной насос (контроль состояния и уровня воды)',
    categories: ['washer'],
    controlType: 'pending_probe',
    isProbe: true,
    feedbackErds: ['0x2026', '0x2042'],
    metricErds: [
      { erd: '0x2026', label: 'Pump State' },
      { erd: '0x2042', label: 'Water Pressure' },
    ],
    probeErds: ['0x2026', '0x2042', '0x200E'],
    options: [],
  },
  {
    id: 'washer_valves',
    title: 'Cold / Hot / Prewash Water Valves',
    subtitle: 'Клапаны залива воды',
    categories: ['washer'],
    controlType: 'pending_probe',
    isProbe: true,
    feedbackErds: ['0x202D', '0x2042'],
    metricErds: [
      { erd: '0x202D', label: 'Valves State' },
      { erd: '0x2042', label: 'Pressure' },
    ],
    probeErds: ['0x202D', '0x2042', '0x200E'],
    options: [],
  },
  {
    id: 'washer_door_lock',
    title: 'Door Lock',
    subtitle: 'Замок люка и блокировка управления',
    categories: ['washer'],
    controlType: 'toggle',
    feedbackErds: ['0x2013', '0x2012', '0x2083'],
    metricErds: [
      { erd: '0x2012', label: 'Door Switch' },
      { erd: '0x2013', label: 'Lid Lock' },
    ],
    options: [
      { label: 'OFF', erd: '0x2084', hex: '01', matchFeedback: ['unlocked', '00', '01'] },
      { label: 'ON', erd: '0x2084', hex: '02', matchFeedback: ['locked', '02'] },
    ],
  },
  {
    id: 'washer_recirc_pump',
    title: 'Recirculation Pump',
    subtitle: 'Рециркуляционный насос',
    categories: ['washer'],
    controlType: 'pending_probe',
    isProbe: true,
    feedbackErds: ['0x2026', '0x200E'],
    probeErds: ['0x2026', '0x200E'],
    options: [],
  },
  {
    id: 'washer_water_heater',
    title: 'Water Heater',
    subtitle: 'ТЭН подогрева воды (термистор)',
    categories: ['washer'],
    controlType: 'pending_probe',
    isProbe: true,
    feedbackErds: ['0x2043', '0x200E'],
    metricErds: [{ erd: '0x2043', label: 'Water Temp' }],
    probeErds: ['0x2043', '0x200E'],
    options: [],
  },
];

export const CONSUMER_CYCLE_CONTROLS: ComponentCardSpec[] = [
  {
    id: 'consumer_temp',
    title: 'Температура цикла',
    subtitle: 'Настройка температуры сушки (Consumer)',
    categories: ['dryer', 'other'],
    controlType: 'segmented',
    feedbackErds: ['0x2050', '0x204E'],
    options: [
      { label: 'No Heat', erd: '0x204E', hex: '01', matchFeedback: ['no heat', '01'] },
      { label: 'Low', erd: '0x204E', hex: '03', matchFeedback: ['low', '03'] },
      { label: 'Med', erd: '0x204E', hex: '04', matchFeedback: ['medium', '04'] },
      { label: 'High', erd: '0x204E', hex: '05', matchFeedback: ['high', '05'] },
    ],
  },
  {
    id: 'consumer_dryness',
    title: 'Уровень сухости',
    subtitle: 'Целевая влажность цикла (Consumer)',
    categories: ['dryer', 'other'],
    controlType: 'segmented',
    feedbackErds: ['0x204D', '0x204B'],
    options: [
      { label: 'Damp', erd: '0x204B', hex: '01', matchFeedback: ['damp', '01'] },
      { label: 'Less', erd: '0x204B', hex: '02', matchFeedback: ['less', '02'] },
      { label: 'Dry', erd: '0x204B', hex: '03', matchFeedback: ['dry', '03'] },
      { label: 'More', erd: '0x204B', hex: '04', matchFeedback: ['more', '04'] },
    ],
  },
  {
    id: 'consumer_ecodry',
    title: 'EcoDry',
    subtitle: 'Энергосберегающий режим цикла',
    categories: ['dryer', 'other'],
    controlType: 'toggle',
    feedbackErds: ['0x2046', '0x2044'],
    options: [
      { label: 'OFF', erd: '0x2044', hex: '00', matchFeedback: ['disabled', 'off', '00'] },
      { label: 'ON', erd: '0x2044', hex: '01', matchFeedback: ['enabled', 'on', '01'] },
    ],
  },
  {
    id: 'consumer_ext_tumble',
    title: 'Extended Tumble',
    subtitle: 'Проветривание после завершения цикла',
    categories: ['dryer', 'other'],
    controlType: 'toggle',
    feedbackErds: ['0x2053', '0x2051', '0x201B'],
    options: [
      { label: 'OFF', erd: '0x2051', hex: '00', matchFeedback: ['disabled', 'off', '00'] },
      { label: 'ON', erd: '0x2051', hex: '01', matchFeedback: ['enabled', 'on', '01'] },
    ],
  },
  {
    id: 'consumer_cycle_actions',
    title: 'Команды цикла',
    subtitle: 'Запуск Extended Tumble или остановка цикла',
    categories: ['dryer', 'washer', 'other'],
    controlType: 'action',
    feedbackErds: ['0x2000', '0x2001'],
    options: [
      { label: 'Start Extended Tumble', erd: '0x2041', hex: '00', variant: 'primary' },
      { label: 'Stop Cycle', erd: '0x2040', hex: '00', variant: 'danger' },
    ],
  },
];

export function getComponentsForCategory(
  cat: ApplianceCategory,
  dryerFuel: DryerFuelType = 'gas',
): ComponentCardSpec[] {
  if (cat === 'dryer' || cat === 'other') {
    return COMPONENT_PROFILES.filter(
      (p) => p.categories.includes('dryer') && p.dryerFuel === dryerFuel,
    );
  }
  const matched = COMPONENT_PROFILES.filter((p) => p.categories.includes(cat));
  if (matched.length > 0) return matched;
  return COMPONENT_PROFILES.filter((p) => p.categories.includes('dryer') && p.dryerFuel === dryerFuel);
}

export function getConsumerControlsForCategory(cat: ApplianceCategory): ComponentCardSpec[] {
  return CONSUMER_CYCLE_CONTROLS.filter((c) => c.categories.includes(cat));
}

export function isServiceModeActive(liveErds: Record<string, LiveErdRecord>): boolean {
  const opMode = liveErds['0x200E']?.decodedSummary.toLowerCase() ?? '';
  const srvHex = (liveErds['0x0036']?.rawHex || liveErds['0x0036']?.hex || '').toUpperCase();
  return (
    opMode.includes('service') ||
    opMode.includes('native') ||
    srvHex === '01' ||
    srvHex === '0100'
  );
}

export function isUiLocked(liveErds: Record<string, LiveErdRecord>): boolean {
  const lock04 = liveErds['0x0004']?.decodedSummary.toLowerCase() ?? '';
  const lock83 = liveErds['0x2083']?.decodedSummary.toLowerCase() ?? '';
  return (
    (lock04.includes('locked') && !lock04.includes('unlock')) ||
    (lock83.includes('locked') && !lock83.includes('unlock'))
  );
}

export function isOptionActiveForCard(
  opt: ComponentStepOption,
  card: ComponentCardSpec,
  liveErds: Record<string, LiveErdRecord>,
  activeRelays?: Record<ServiceRelayKey, boolean>,
): boolean {
  if (card.relayKey && activeRelays) {
    const isOn = activeRelays[card.relayKey];
    if (opt.label.toLowerCase() === 'on') return isOn;
    if (opt.label.toLowerCase() === 'off') return !isOn;
  }
  const primary = liveErds[card.feedbackErds[0]];
  if (!primary || !opt.matchFeedback) return false;
  const valLow = primary.decodedSummary.toLowerCase();
  const hexLow = primary.hex.toLowerCase();
  const rawLow = primary.rawHex.toLowerCase();
  return opt.matchFeedback.some(
    (needle) =>
      valLow === needle || valLow.includes(needle) || hexLow === needle || rawLow === needle,
  );
}
