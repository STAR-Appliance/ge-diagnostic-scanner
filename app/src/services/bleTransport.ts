import { Capacitor } from '@capacitor/core';
import { BleClient } from '@capacitor-community/bluetooth-le';

export const BLE_DEVICE_NAME = 'GE-Scanner';
export const SERVICE_UUID = '6e400001-b5a3-f393-e0a9-e50e24dcca9e';
export const CHAR_RX_UUID = '6e400002-b5a3-f393-e0a9-e50e24dcca9e';
export const CHAR_TX_UUID = '6e400003-b5a3-f393-e0a9-e50e24dcca9e';
export const CHAR_STATUS_UUID = '6e400004-b5a3-f393-e0a9-e50e24dcca9e';

export type TransportMode = 'auto' | 'ws' | 'ble';
export type ActiveTransportKind = 'ws' | 'ble';

export interface BleConnectOptions {
  acceptAllDevices?: boolean;
}

export type TransportCallbacks = {
  onJsonLine: (jsonText: string) => void;
  onStatusJson: (jsonText: string) => void;
  onDisconnect: () => void;
};

interface WebBluetoothDeviceLike {
  id: string;
  name?: string;
  gatt?: {
    connected: boolean;
    connect(): Promise<WebBluetoothServerLike>;
    disconnect(): void;
  };
  addEventListener(type: string, listener: () => void): void;
}

interface WebBluetoothServerLike {
  getPrimaryService(uuid: string): Promise<WebBluetoothServiceLike>;
}

interface WebBluetoothServiceLike {
  getCharacteristic(uuid: string): Promise<WebBluetoothCharLike>;
}

interface WebBluetoothCharLike {
  value?: DataView;
  startNotifications(): Promise<void>;
  readValue(): Promise<DataView>;
  writeValue(value: BufferSource): Promise<void>;
  writeValueWithResponse?: (value: BufferSource) => Promise<void>;
  writeValueWithoutResponse?: (value: BufferSource) => Promise<void>;
  addEventListener(type: string, listener: (ev: { target: WebBluetoothCharLike }) => void): void;
}

export function isServedFromBoard(): boolean {
  if (typeof window === 'undefined') return false;
  if (Capacitor.isNativePlatform()) return false;
  const { protocol, hostname } = window.location;
  return protocol === 'http:' && hostname !== 'localhost' && hostname !== '127.0.0.1';
}

export function resolveTransportKind(preferred: TransportMode): ActiveTransportKind {
  if (preferred === 'ws') return 'ws';
  if (preferred === 'ble') return 'ble';
  if (typeof window !== 'undefined' && window.location.protocol === 'https:') {
    return 'ble';
  }
  return isServedFromBoard() ? 'ws' : 'ble';
}

export class GeBleTransport {
  private isNative = Capacitor.isNativePlatform();
  private activeKind: ActiveTransportKind | null = null;
  private deviceId: string | null = null;
  private webDevice: WebBluetoothDeviceLike | null = null;
  private webRxChar: WebBluetoothCharLike | null = null;
  private webStatusChar: WebBluetoothCharLike | null = null;
  private rxBuffer = '';
  private ws: WebSocket | null = null;
  private decoder = new TextDecoder();
  private encoder = new TextEncoder();
  private callbacks: TransportCallbacks;
  private writeChain: Promise<void> = Promise.resolve();

  constructor(callbacks: TransportCallbacks) {
    this.callbacks = callbacks;
  }

  public getPlatformLabel(preferred: TransportMode = 'auto'): string {
    const kind = resolveTransportKind(preferred);
    if (kind === 'ws') {
      return `Wi-Fi WebSocket (${this.getWsUrl()})`;
    }
    return this.isNative ? `Capacitor BLE (${Capacitor.getPlatform()})` : 'BLE (Bluefy / Chrome)';
  }

  public getWsUrl(): string {
    if (typeof window !== 'undefined' && isServedFromBoard()) {
      return `ws://${window.location.host}/ws`;
    }
    return 'ws://192.168.4.1/ws';
  }

  public async connect(preferred: TransportMode = 'auto', options?: BleConnectOptions): Promise<string> {
    this.rxBuffer = '';
    const kind = resolveTransportKind(preferred);
    if (kind === 'ws') {
      return this.connectWebSocket();
    }
    return this.connectBle(options);
  }

  private connectWebSocket(): Promise<string> {
    const url = this.getWsUrl();
    return new Promise<string>((resolve, reject) => {
      const socket = new WebSocket(url);
      let settled = false;

      const timer = window.setTimeout(() => {
        if (!settled) {
          settled = true;
          socket.close();
          reject(new Error(`Таймаут подключения к ${url}. Проверьте Wi-Fi "GE-Scanner".`));
        }
      }, 6000);

      socket.onopen = () => {
        window.clearTimeout(timer);
        this.ws = socket;
        this.activeKind = 'ws';
        settled = true;
        socket.send(JSON.stringify({ cmd: 'status' }));
        resolve('GE-Scanner (Wi-Fi)');
      };

      socket.onerror = () => {
        window.clearTimeout(timer);
        if (!settled) {
          settled = true;
          reject(new Error(`Ошибка WebSocket (${url}).`));
        }
      };

      socket.onclose = () => {
        if (this.ws === socket) {
          this.ws = null;
          this.activeKind = null;
          this.callbacks.onDisconnect();
        }
      };

      socket.onmessage = (ev) => {
        const text = typeof ev.data === 'string' ? ev.data : '';
        if (!text) return;
        try {
          const parsed = JSON.parse(text) as Record<string, unknown>;
          if (parsed.t === 'status' && parsed.status && typeof parsed.status === 'object') {
            this.callbacks.onStatusJson(JSON.stringify(parsed.status));
            return;
          }
        } catch {
          // forward to onJsonLine
        }
        this.callbacks.onJsonLine(text);
      };
    });
  }

  private async connectBle(options?: BleConnectOptions): Promise<string> {
    if (this.isNative) {
      await BleClient.initialize();
      const device = await BleClient.requestDevice({
        services: options?.acceptAllDevices ? undefined : [SERVICE_UUID],
        optionalServices: [SERVICE_UUID],
      });
      this.deviceId = device.deviceId;
      await BleClient.connect(device.deviceId, () => {
        this.deviceId = null;
        this.activeKind = null;
        this.callbacks.onDisconnect();
      });

      await BleClient.startNotifications(device.deviceId, SERVICE_UUID, CHAR_TX_UUID, (value) => {
        this.handleIncomingChunk(value);
      });

      await BleClient.startNotifications(device.deviceId, SERVICE_UUID, CHAR_STATUS_UUID, (value) => {
        this.callbacks.onStatusJson(this.decoder.decode(value));
      });

      const initialStatus = await BleClient.read(device.deviceId, SERVICE_UUID, CHAR_STATUS_UUID);
      this.callbacks.onStatusJson(this.decoder.decode(initialStatus));

      this.activeKind = 'ble';
      return device.name ?? device.deviceId;
    }

    if (!navigator.bluetooth) {
      throw new Error(
        'Web Bluetooth недоступен. На iPhone откройте эту страницу по HTTPS в браузере Bluefy (или на ПК в Chrome/Edge).',
      );
    }

    const requestOptions: RequestDeviceOptions = options?.acceptAllDevices
      ? {
          acceptAllDevices: true,
          optionalServices: [SERVICE_UUID],
        }
      : {
          filters: [{ services: [SERVICE_UUID] }, { namePrefix: BLE_DEVICE_NAME }],
          optionalServices: [SERVICE_UUID],
        };

    const device = (await navigator.bluetooth.requestDevice(requestOptions)) as unknown as WebBluetoothDeviceLike;

    this.webDevice = device;
    device.addEventListener('gattserverdisconnected', () => {
      this.webRxChar = null;
      this.webStatusChar = null;
      this.activeKind = null;
      this.callbacks.onDisconnect();
    });

    if (!device.gatt) throw new Error('GATT server недоступен');
    const server = await device.gatt.connect();
    const service = await server.getPrimaryService(SERVICE_UUID);
    const txChar = await service.getCharacteristic(CHAR_TX_UUID);
    this.webRxChar = await service.getCharacteristic(CHAR_RX_UUID);
    this.webStatusChar = await service.getCharacteristic(CHAR_STATUS_UUID);

    await txChar.startNotifications();
    txChar.addEventListener('characteristicvaluechanged', (ev) => {
      if (ev.target.value) this.handleIncomingChunk(ev.target.value);
    });

    await this.webStatusChar.startNotifications();
    this.webStatusChar.addEventListener('characteristicvaluechanged', (ev) => {
      if (ev.target.value) this.callbacks.onStatusJson(this.decoder.decode(ev.target.value));
    });

    try {
      const initialStatus = await this.webStatusChar.readValue();
      this.callbacks.onStatusJson(this.decoder.decode(initialStatus));
    } catch {
      // Some iOS Bluefy builds trigger notification on status without readValue; request status below
    }

    this.activeKind = 'ble';
    return device.name ?? BLE_DEVICE_NAME;
  }

  public async disconnect(): Promise<void> {
    if (this.activeKind === 'ws' && this.ws) {
      const s = this.ws;
      this.ws = null;
      this.activeKind = null;
      s.close();
      return;
    }
    if (this.isNative && this.deviceId) {
      try {
        await BleClient.stopNotifications(this.deviceId, SERVICE_UUID, CHAR_TX_UUID);
        await BleClient.stopNotifications(this.deviceId, SERVICE_UUID, CHAR_STATUS_UUID);
        await BleClient.disconnect(this.deviceId);
      } finally {
        this.deviceId = null;
        this.activeKind = null;
      }
      return;
    }
    if (this.webDevice?.gatt?.connected) {
      this.webDevice.gatt.disconnect();
    }
    this.webRxChar = null;
    this.webStatusChar = null;
    this.activeKind = null;
  }

  public sendCommand(payload: Record<string, unknown>): Promise<void> {
    const task = this.writeChain.then(() => this.writePayload(payload));
    this.writeChain = task.catch(() => undefined);
    return task;
  }

  private async writePayload(payload: Record<string, unknown>): Promise<void> {
    const normalized: Record<string, unknown> = { ...payload };
    if (normalized.cmd === 'write' && typeof normalized.hex === 'string') {
      normalized.hex = normalized.hex.replace(/^0x/i, '').replace(/\s+/g, '').toUpperCase();
    }
    const json = JSON.stringify(normalized);
    if (this.activeKind === 'ws') {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
        throw new Error('WebSocket не подключён');
      }
      this.ws.send(json);
      return;
    }

    const bytes = this.encoder.encode(json);
    if (this.isNative) {
      if (!this.deviceId) throw new Error('BLE не подключён');
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      await BleClient.write(this.deviceId, SERVICE_UUID, CHAR_RX_UUID, view);
      return;
    }

    if (!this.webRxChar) throw new Error('BLE не подключён');
    await this.writeWebCharacteristic(this.webRxChar, bytes);
  }

  private async writeWebCharacteristic(char: WebBluetoothCharLike, bytes: Uint8Array): Promise<void> {
    const writeSingle = async (chunk: Uint8Array): Promise<void> => {
      const buf = chunk.slice().buffer;
      if (char.writeValueWithResponse) {
        await char.writeValueWithResponse(buf);
      } else {
        await char.writeValue(buf);
      }
    };

    try {
      await writeSingle(bytes);
    } catch (err) {
      // Fallback for strict 20-byte MTU environments if a packet exceeds 20 bytes
      if (bytes.length <= 20) {
        throw err;
      }
      for (let off = 0; off < bytes.length; off += 20) {
        await writeSingle(bytes.subarray(off, Math.min(bytes.length, off + 20)));
      }
    }
  }

  private handleIncomingChunk(data: DataView): void {
    this.rxBuffer += this.decoder.decode(data);
    let idx = this.rxBuffer.indexOf('\n');
    while (idx !== -1) {
      const line = this.rxBuffer.slice(0, idx).trim();
      this.rxBuffer = this.rxBuffer.slice(idx + 1);
      if (line.length > 0) {
        this.callbacks.onJsonLine(line);
      }
      idx = this.rxBuffer.indexOf('\n');
    }
  }
}
