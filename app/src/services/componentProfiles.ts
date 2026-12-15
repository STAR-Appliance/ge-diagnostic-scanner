import type { ApplianceCategory } from './geDiagnostics';
import type { LiveErdRecord } from '../types/erd';

export type ComponentControlType = 'toggle' | 'segmented' | 'action';

export interface ComponentStepOption {
  label: string;
  erd: string;
  hex: string;
  /** Optional raw hex or lowercase substring match against primary feedback ERD to highlight active state */
  matchFeedback?: string[];
  variant?: 'default' | 'primary' | 'danger';
  dangerous?: boolean;
}

export interface ComponentCardSpec {
  id: string;
  title: string;
  subtitle: string;
  categories: ApplianceCategory[];
  controlType: ComponentControlType;
  /** Primary feedback ERDs read immediately after write & displayed inside the card */
  feedbackErds: string[];
  /** Extra live metric ERDs (e.g. Target RPM, Actual RPM, Thermistor) */
  metricErds?: Array<{ erd: string; label: string }>;
  /** True when no verified direct write ERD exists in references (runs in Service Mode / Probe) */
  isProbe?: boolean;
  /** Optional alternate write ERD for compatibility (e.g. 0x217C fallback for Drum Light) */
  fallbackOptions?: ComponentStepOption[];
  options: ComponentStepOption[];
}

export const COMPONENT_PROFILES: ComponentCardSpec[] = [
  // ======================== REFRIGERATOR ========================
  {
    id: 'fridge_evap_fan',
    title: 'Evaporator Fan Motor',
    subtitle: 'Вентилятор испарителя (BLDC, 3 ступени)',
    categories: ['refrigerator'],
    controlType: 'segmented',
    isProbe: true,
    feedbackErds: ['0x1103', '0x1105', '0x105C'],
    metricErds: [
      { erd: '0x105C', label: 'FF Temp' },
      { erd: '0x105D', label: 'FZ Temp' },
    ],
    options: [
      { label: 'Off', erd: '0x120C', hex: '00', matchFeedback: ['off', '00'] },
      { label: 'Low', erd: '0x1076', hex: '01', matchFeedback: ['low', 'eco'] },
      { label: 'Med', erd: '0x1076', hex: '00', matchFeedback: ['med', 'normal'] },
      { label: 'High', erd: '0x120C', hex: '01', matchFeedback: ['high', 'on', 'active'] },
    ],
  },
  {
    id: 'fridge_cond_fan',
    title: 'Condenser Fan Motor',
    subtitle: 'Вентилятор конденсатора (BLDC)',
    categories: ['refrigerator'],
    controlType: 'segmented',
    isProbe: true,
    feedbackErds: ['0x1103', '0x1105', '0x1078'],
    metricErds: [{ erd: '0x1078', label: 'Ambient' }],
    options: [
      { label: 'Off', erd: '0x121A', hex: '00', matchFeedback: ['off', '00'] },
      { label: 'Low', erd: '0x1076', hex: '01', matchFeedback: ['low'] },
      { label: 'High', erd: '0x121A', hex: '01', matchFeedback: ['high', 'on'] },
    ],
  },
  {
    id: 'fridge_compressor',
    title: 'Compressor',
    subtitle: 'Компрессор / Turbo Freeze & Cool',
    categories: ['refrigerator'],
    controlType: 'segmented',
    isProbe: true,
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
    controlType: 'toggle',
    isProbe: true,
    feedbackErds: ['0x1103', '0x1105', '0x105D'],
    options: [
      { label: 'OFF', erd: '0x0036', hex: '00', matchFeedback: ['off', '00'] },
      { label: 'ON', erd: '0x0036', hex: '01', matchFeedback: ['on', '01'] },
    ],
  },
  {
    id: 'fridge_damper',
    title: 'Damper',
    subtitle: 'Заслонка воздушного канала FF/FZ',
    categories: ['refrigerator'],
    controlType: 'toggle',
    isProbe: true,
    feedbackErds: ['0x1105', '0x105C'],
    options: [
      { label: 'OFF', erd: '0x100C', hex: '00', matchFeedback: ['off', 'closed'] },
      { label: 'ON', erd: '0x100C', hex: '01', matchFeedback: ['on', 'open'] },
    ],
  },
  {
    id: 'fridge_icemaker_valve',
    title: 'Ice Maker / Water Valve',
    subtitle: 'Льдогенератор, цикл сброса льда и клапан воды',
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
    fallbackOptions: [
      { label: 'Start Ice Harvest', erd: '0x102F', hex: '01', variant: 'primary' },
      { label: 'Stop Ice Harvest', erd: '0x102F', hex: '00' },
      { label: 'Quick Ice ON', erd: '0x100D', hex: '01' },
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

  // ======================== DRYER ========================
  {
    id: 'dryer_drum_light',
    title: 'Drum Light',
    subtitle: 'Подсветка барабана',
    categories: ['dryer', 'other'],
    controlType: 'toggle',
    feedbackErds: ['0x217C', '0x217D'],
    options: [
      { label: 'OFF', erd: '0x217D', hex: '00', matchFeedback: ['off', '00'] },
      { label: 'ON', erd: '0x217D', hex: '01', matchFeedback: ['on', '01'] },
    ],
    fallbackOptions: [
      { label: 'Alt Light ON', erd: '0x217C', hex: '01' },
      { label: 'Alt Light OFF', erd: '0x217C', hex: '00' },
    ],
  },
  {
    id: 'dryer_drum_motor',
    title: 'Drum Motor / Extended Tumble',
    subtitle: 'Вращение барабана и продлённое проветривание',
    categories: ['dryer', 'other'],
    controlType: 'toggle',
    feedbackErds: ['0x2053', '0x201B', '0x2000', '0x2001'],
    metricErds: [
      { erd: '0x2000', label: 'Machine State' },
      { erd: '0x2001', label: 'Sub-Cycle' },
    ],
    options: [
      { label: 'OFF', erd: '0x2051', hex: '00', matchFeedback: ['disabled', 'off', '00'] },
      { label: 'ON', erd: '0x2051', hex: '01', matchFeedback: ['enabled', 'on', '01'] },
    ],
    fallbackOptions: [
      { label: 'Start Extended Tumble', erd: '0x2041', hex: '00', variant: 'primary' },
      { label: 'Legacy Tumble ON', erd: '0x201B', hex: '01' },
    ],
  },
  {
    id: 'dryer_heater',
    title: 'Heater / Burner',
    subtitle: 'Ступени нагрева ТЭНа / газовой горелки',
    categories: ['dryer', 'other'],
    controlType: 'segmented',
    feedbackErds: ['0x2050', '0x204E', '0x2163'],
    metricErds: [{ erd: '0x2163', label: 'Heater Type' }],
    options: [
      { label: 'Off', erd: '0x204E', hex: '01', matchFeedback: ['no heat', 'disabled', '01'] },
      { label: 'Low', erd: '0x204E', hex: '03', matchFeedback: ['low', '03'] },
      { label: 'Med', erd: '0x204E', hex: '04', matchFeedback: ['medium', '04'] },
      { label: 'High', erd: '0x204E', hex: '05', matchFeedback: ['high', '05'] },
    ],
  },
  {
    id: 'dryer_blower',
    title: 'Blower Fan',
    subtitle: 'Обдув / Air Fluff (проверка потока и датчика вентиляции)',
    categories: ['dryer', 'other'],
    controlType: 'toggle',
    feedbackErds: ['0x2089', '0x208A', '0x206F'],
    metricErds: [{ erd: '0x206F', label: 'Blocked Vent' }],
    options: [
      { label: 'OFF', erd: '0x208A', hex: '00', matchFeedback: ['disabled', 'off', '00'] },
      { label: 'ON', erd: '0x208A', hex: '01', matchFeedback: ['enabled', 'on', '01'] },
    ],
  },
  {
    id: 'dryer_steam_valve',
    title: 'Steam / Water Valve',
    subtitle: 'Клапан подачи воды на пар (Steam Refresh / Dewrinkle)',
    categories: ['dryer', 'other'],
    controlType: 'toggle',
    feedbackErds: ['0x2086', '0x2087', '0x208C'],
    options: [
      { label: 'OFF', erd: '0x2087', hex: '00', matchFeedback: ['disabled', 'off', '00'] },
      { label: 'ON', erd: '0x2087', hex: '01', matchFeedback: ['enabled', 'on', '01'] },
    ],
  },
  {
    id: 'dryer_cycle_options',
    title: 'Cycle Stop / Options',
    subtitle: 'Остановка текущего цикла, EcoDry и сухость',
    categories: ['dryer', 'other'],
    controlType: 'action',
    feedbackErds: ['0x2000', '0x2046', '0x204D'],
    options: [
      { label: 'Stop Cycle', erd: '0x2040', hex: '00', variant: 'danger' },
      { label: 'EcoDry ON', erd: '0x2044', hex: '01', variant: 'primary' },
      { label: 'EcoDry OFF', erd: '0x2044', hex: '00' },
      { label: 'Reduce Static ON', erd: '0x205D', hex: '01' },
    ],
  },

  // ======================== WASHER ========================
  {
    id: 'washer_drive_motor',
    title: 'Drive Motor (Spin / Agitate)',
    subtitle: 'Привод барабана (выбор скорости отжима + RPM)',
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
    subtitle: 'Сливной насос (состояние + тестовый запрос)',
    categories: ['washer'],
    controlType: 'toggle',
    isProbe: true,
    feedbackErds: ['0x2026', '0x2042'],
    metricErds: [
      { erd: '0x2026', label: 'Pump State' },
      { erd: '0x2042', label: 'Water Pressure' },
    ],
    options: [
      { label: 'OFF', erd: '0x2040', hex: '00', matchFeedback: ['off', '00'] },
      { label: 'ON', erd: '0x2020', hex: '02', matchFeedback: ['on', 'active', 'drain'] },
    ],
  },
  {
    id: 'washer_valves',
    title: 'Cold / Hot / Prewash Water Valves',
    subtitle: 'Клапаны залива воды и предварительная стирка',
    categories: ['washer'],
    controlType: 'toggle',
    isProbe: true,
    feedbackErds: ['0x202D', '0x205B', '0x2042'],
    metricErds: [
      { erd: '0x202D', label: 'Valves State' },
      { erd: '0x2042', label: 'Pressure' },
    ],
    options: [
      { label: 'OFF', erd: '0x205A', hex: '00', matchFeedback: ['disabled', 'off', '00'] },
      { label: 'ON', erd: '0x205A', hex: '01', matchFeedback: ['enabled', 'on', '01'] },
    ],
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
    subtitle: 'Рециркуляционный насос / Steam',
    categories: ['washer'],
    controlType: 'toggle',
    isProbe: true,
    feedbackErds: ['0x2058', '0x2057'],
    options: [
      { label: 'OFF', erd: '0x2057', hex: '00', matchFeedback: ['disabled', 'off', '00'] },
      { label: 'ON', erd: '0x2057', hex: '01', matchFeedback: ['enabled', 'on', '01'] },
    ],
  },
  {
    id: 'washer_water_heater',
    title: 'Water Heater',
    subtitle: 'Нагрев воды (температурный режим + термистор)',
    categories: ['washer'],
    controlType: 'segmented',
    feedbackErds: ['0x2016', '0x2043', '0x207A'],
    metricErds: [{ erd: '0x2043', label: 'Water Temp' }],
    options: [
      { label: 'Off', erd: '0x2016', hex: '10', matchFeedback: ['tap cold', '10'] },
      { label: 'Low', erd: '0x2016', hex: '12', matchFeedback: ['cool', '12'] },
      { label: 'Med', erd: '0x2016', hex: '14', matchFeedback: ['warm', '14'] },
      { label: 'High', erd: '0x2016', hex: '15', matchFeedback: ['hot', '15'] },
    ],
  },
];

export function getComponentsForCategory(cat: ApplianceCategory): ComponentCardSpec[] {
  const matched = COMPONENT_PROFILES.filter((p) => p.categories.includes(cat));
  if (matched.length > 0) return matched;
  return COMPONENT_PROFILES.filter((p) => p.categories.includes('dryer'));
}

export function isServiceModeActive(liveErds: Record<string, LiveErdRecord>): boolean {
  const opMode = liveErds['0x200E']?.decodedSummary.toLowerCase() ?? '';
  const srvReq = liveErds['0x0036']?.hex ?? '';
  return opMode.includes('service') || opMode.includes('native') || srvReq === '01';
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
): boolean {
  const primary = liveErds[card.feedbackErds[0]];
  if (!primary || !opt.matchFeedback) return false;
  const valLow = primary.decodedSummary.toLowerCase();
  const hexLow = primary.hex.toLowerCase();
  return opt.matchFeedback.some((needle) => valLow === needle || valLow.includes(needle) || hexLow === needle);
}
