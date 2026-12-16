import rawCatalog from '../data/erd_catalog.json';
import type { DecodedField, ErdCatalog, ErdEntry } from '../types/erd';

export const erdCatalog: ErdCatalog = rawCatalog as unknown as ErdCatalog;

export function normalizeErdId(input: string): string {
  const cleaned = input.trim().toLowerCase().replace(/^0x/, '');
  const parsed = Number.parseInt(cleaned, 16);
  if (Number.isNaN(parsed)) return input.trim().toUpperCase();
  return `0x${parsed.toString(16).toUpperCase().padStart(4, '0')}`;
}

export function getErdEntry(erdId: string): ErdEntry | undefined {
  return erdCatalog.erds[normalizeErdId(erdId)];
}

export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.replace(/^0x/i, '').replace(/\s+/g, '');
  if (clean.length === 0 || clean.length % 2 !== 0) return new Uint8Array(0);
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function readBigEndianInt(bytes: Uint8Array, offset: number, size: number, signed: boolean): number {
  let val = 0;
  const end = Math.min(bytes.length, offset + size);
  for (let i = offset; i < end; i++) {
    val = val * 256 + bytes[i];
  }
  if (signed && size > 0 && end > offset) {
    const bitWidth = (end - offset) * 8;
    const signBit = 2 ** (bitWidth - 1);
    if (val >= signBit) {
      val -= 2 ** bitWidth;
    }
  }
  return val;
}

function decodeAscii(bytes: Uint8Array, offset: number, size: number): string {
  const slice = bytes.slice(offset, offset + size);
  let out = '';
  for (let i = 0; i < slice.length; i++) {
    const b = slice[i];
    if (b === 0) break;
    if (b >= 32 && b <= 126) {
      out += String.fromCharCode(b);
    }
  }
  return out.trim();
}

function formatScaledNumericField(fieldName: string, numVal: number, unit?: string): { value: string; unit?: string } {
  const low = fieldName.toLowerCase();
  if (low.includes('fahrenheit x 100') || low.includes('degreesfx100')) {
    const f = numVal / 100;
    const c = ((f - 32) * 5) / 9;
    return { value: `${f.toFixed(1)} °F (${c.toFixed(1)} °C)` };
  }
  if (low.includes('fahrenheit x 10') || low.includes('degreesfx10')) {
    const f = numVal / 10;
    const c = ((f - 32) * 5) / 9;
    return { value: `${f.toFixed(1)} °F (${c.toFixed(1)} °C)` };
  }
  if (low.includes('kelvin x 32')) {
    const k = numVal / 32;
    const c = k - 273.15;
    const f = (c * 9) / 5 + 32;
    return { value: `${f.toFixed(1)} °F (${c.toFixed(1)} °C)` };
  }
  if (low.includes('(kelvin)')) {
    const c = numVal - 273.15;
    const f = (c * 9) / 5 + 32;
    return { value: `${f.toFixed(1)} °F (${c.toFixed(1)} °C)` };
  }
  if (low.includes('(fahrenheit)') && !unit) {
    return { value: `${numVal}`, unit: '°F' };
  }
  if (low.includes('inches of water x 1000')) {
    return { value: `${(numVal / 1000).toFixed(2)}`, unit: 'inH₂O' };
  }
  if ((low.includes('(rpm)') || low.includes('actual rpm')) && !unit) {
    return { value: `${numVal}`, unit: 'RPM' };
  }
  if (low.includes('(minutes)') && !unit) {
    if (numVal >= 1440) {
      const days = Math.floor(numVal / 1440);
      const hrs = Math.floor((numVal % 1440) / 60);
      return { value: `${days} дн. ${hrs} ч (${numVal} мин)` };
    }
    return { value: `${numVal}`, unit: 'мин' };
  }
  if (low.includes('(seconds)') && numVal >= 60) {
    const hrs = Math.floor(numVal / 3600);
    const mins = Math.floor((numVal % 3600) / 60);
    const secs = numVal % 60;
    const formatted =
      hrs > 0
        ? `${hrs}ч ${mins.toString().padStart(2, '0')}м`
        : `${mins}:${secs.toString().padStart(2, '0')}`;
    return { value: formatted };
  }
  return { value: `${numVal}`, unit };
}

export function decodeErdPayload(erdId: string, hex: string): { summary: string; fields: DecodedField[] } {
  const entry = getErdEntry(erdId);
  const bytes = hexToBytes(hex);
  const trimmedHex = hex.replace(/^0x/i, '').toUpperCase().replace(/(00)+$/g, '') || '00';
  if (bytes.length === 0) {
    return { summary: '(empty)', fields: [] };
  }

  const normId = normalizeErdId(erdId);

  // SmartHQ Service Mode Load Control Mask (0xF011) & Relay Gate (0xF163)
  if (normId === '0xF011') {
    const clean = hex.replace(/^0x/i, '').replace(/\s+/g, '').toUpperCase();
    let label = `Mask 0x${clean}`;
    if (clean === '0402000000') label = 'Drive / Drum Motor ON';
    else if (clean === '0401000001') label = 'Water / Steam Valve ON';
    else if (clean === '0401010000') label = 'Igniter ON';
    else if (clean === '0400000000' || /^0400+$/.test(clean) || /^0+$/.test(clean)) label = 'All Relays OFF';
    return {
      summary: label,
      fields: [{ label: 'Load Mask', value: label }],
    };
  }
  if (normId === '0xF163') {
    const clean = hex.replace(/^0x/i, '').replace(/\s+/g, '').toUpperCase();
    const label = clean === '0101' ? 'Relay Gate ENABLED' : clean === '0100' ? 'Relay Gate OFF' : `0x${clean}`;
    return {
      summary: label,
      fields: [{ label: 'Relay Gate', value: label }],
    };
  }

  // Dedicated GEA2 Service Error Codes bitmask (0x2004 from hawk/viper dryer specs)
  if (normId === '0x2004' && bytes.length >= 4) {
    const faults: string[] = [];
    const b2 = bytes[2];
    const b3 = bytes[3];
    const b2Map: Array<[number, string]> = [
      [0, 'Door/Drum Motor'],
      [1, 'UI Flash CRC'],
      [2, 'UI Watchdog Reset'],
      [3, 'UI Assert'],
    ];
    const b3Map: Array<[number, string]> = [
      [0, 'Inlet Thermistor Short'],
      [1, 'Outlet Thermistor Short'],
      [2, 'Inlet Thermistor Open'],
      [3, 'Outlet Thermistor Open'],
      [4, 'EEPROM Error'],
      [5, 'Stuck Button'],
      [6, 'Door Switch Open'],
      [7, 'Door Brown Out'],
    ];
    for (const [bit, label] of b2Map) {
      if ((b2 & (1 << bit)) !== 0) faults.push(label);
    }
    for (const [bit, label] of b3Map) {
      if ((b3 & (1 << bit)) !== 0) faults.push(label);
    }
    const text = faults.length > 0 ? faults.join(', ') : 'Ошибок нет (0)';
    return {
      summary: text,
      fields: [{ label: 'Service Error Codes', value: text }],
    };
  }

  if (!entry || entry.fields.length === 0) {
    // Heuristic: printable ASCII check
    const ascii = decodeAscii(bytes, 0, bytes.length);
    if (ascii.length >= 3 && ascii.length === bytes.filter((b) => b !== 0).length) {
      return {
        summary: ascii,
        fields: [{ label: entry?.name ?? 'ASCII', value: ascii }],
      };
    }
    if (bytes.length === 1) {
      return {
        summary: `${bytes[0]} (0x${trimmedHex})`,
        fields: [{ label: entry?.name ?? 'u8', value: `${bytes[0]}` }],
      };
    }
    if (bytes.length === 2) {
      const u16 = (bytes[0] << 8) | bytes[1];
      return {
        summary: `${u16} (0x${trimmedHex})`,
        fields: [{ label: entry?.name ?? 'u16', value: `${u16}` }],
      };
    }
    if (bytes.length === 4) {
      const u32 = ((bytes[0] << 24) >>> 0) + (bytes[1] << 16) + (bytes[2] << 8) + bytes[3];
      return {
        summary: `${u32} (0x${trimmedHex})`,
        fields: [{ label: entry?.name ?? 'u32', value: `${u32}` }],
      };
    }
    return { summary: `0x${trimmedHex}`, fields: [{ label: 'Raw Hex', value: `0x${trimmedHex}` }] };
  }

  const decoded: DecodedField[] = [];

  for (const field of entry.fields) {
    if (field.offset >= bytes.length) continue;
    const fType = field.type.toLowerCase();
    const size = Math.max(1, field.size || 1);

    if (fType === 'string') {
      const str = decodeAscii(bytes, field.offset, size);
      decoded.push({ label: field.name, value: str || `0x${trimmedHex}` });
      continue;
    }

    if (fType === 'bool' || fType === 'boolean') {
      const v = bytes[field.offset] !== 0;
      decoded.push({ label: field.name, value: v ? 'ON / Active' : 'OFF' });
      continue;
    }

    const isSigned = fType.startsWith('i');
    const numVal = readBigEndianInt(bytes, field.offset, size, isSigned);

    if (fType === 'enum' && field.values) {
      const mapped = field.values[String(numVal)];
      decoded.push({
        label: field.name,
        value: mapped ?? `${numVal}`,
        unit: field.unit,
      });
      continue;
    }

    if (fType === 'bitfield' && field.values) {
      const activeBits: string[] = [];
      for (const [bitKey, bitLabel] of Object.entries(field.values)) {
        const bitIdx = Number.parseInt(bitKey, 10);
        if (bitLabel && !Number.isNaN(bitIdx) && (numVal & (1 << bitIdx)) !== 0) {
          activeBits.push(bitLabel);
        }
      }
      decoded.push({
        label: field.name,
        value: activeBits.length > 0 ? activeBits.join(', ') : 'None',
      });
      continue;
    }

    const scaled = formatScaledNumericField(field.name, numVal, field.unit);
    decoded.push({
      label: field.name,
      value: scaled.value,
      unit: scaled.unit,
    });
  }

  const summary =
    decoded.length === 1
      ? `${decoded[0].value}${decoded[0].unit ? ` ${decoded[0].unit}` : ''}`
      : decoded.length > 1
        ? decoded.map((d) => `${d.label}: ${d.value}${d.unit ? ` ${d.unit}` : ''}`).join(' | ')
        : `0x${trimmedHex}`;

  return { summary, fields: decoded };
}

/** Extract a clean numeric reading from an ERD payload for real-time graphing. */
export function extractNumericSample(erdId: string, rawHex: string): number | null {
  const bytes = hexToBytes(rawHex);
  if (bytes.length === 0) return null;
  const entry = getErdEntry(erdId);
  if (entry && entry.fields.length > 0) {
    const f = entry.fields[0];
    const t = f.type.toLowerCase();
    if (t === 'string' || t === 'raw') return null;
    const val = readBigEndianInt(bytes, f.offset, Math.max(1, f.size || 1), t.startsWith('i'));
    const low = f.name.toLowerCase();
    if (low.includes('fahrenheit x 100') || low.includes('degreesfx100')) return val / 100;
    if (low.includes('fahrenheit x 10') || low.includes('degreesfx10')) return val / 10;
    if (low.includes('kelvin x 32')) return ((val / 32 - 273.15) * 9) / 5 + 32;
    return val;
  }
  if (bytes.length === 1) return bytes[0];
  if (bytes.length === 2) return (bytes[0] << 8) | bytes[1];
  if (bytes.length >= 4) {
    // Prefer first 2 bytes as unsigned 16-bit sensor reading if bytes 2..3 are zero/meta
    const hi16 = (bytes[0] << 8) | bytes[1];
    const lo16 = (bytes[2] << 8) | bytes[3];
    return hi16 === 0 && lo16 > 0 ? lo16 : hi16;
  }
  return bytes[0];
}
