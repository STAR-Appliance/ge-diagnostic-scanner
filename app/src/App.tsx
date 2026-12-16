import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ComponentControlView,
  type WriteRequestPayload,
} from './components/ComponentControlView';
import {
  AlertIcon,
  ApplianceIcon,
  BackIcon,
  BluetoothIcon,
  ChartIcon,
  HistoryIcon,
  PulseIcon,
  RefreshIcon,
  SettingsIcon,
  ShareIcon,
  SlidersIcon,
  TerminalIcon,
} from './components/Icons';
import { IosSwitch } from './components/IosSwitch';
import { LiveGraphsView, type ErdSamplePoint } from './components/LiveGraphsView';
import { RawSnifferView, type SnifferEntry } from './components/RawSnifferView';
import {
  GeBleTransport,
  isServedFromBoard,
  resolveTransportKind,
  type BleConnectOptions,
  type TransportMode,
} from './services/bleTransport';
import {
  detectDryerFuelType,
  isServiceModeActive,
  type DryerFuelType,
  type ServiceRelayKey,
} from './services/componentProfiles';
import {
  decodeErdPayload,
  erdCatalog,
  extractNumericSample,
  getErdEntry,
  normalizeErdId,
} from './services/erdDecoder';
import {
  buildDeepDiscoveryErdList,
  buildDiagnosticsErdList,
  BUS_ADDRESS_PRESETS,
  classifyApplianceCategory,
  decodeGeSerialDate,
  extractUsageStats,
  getApplianceLabelEn,
  getApplianceLabelRu,
  getFaultErdsForCategory,
  getLiveSection,
  getPassportErdsForCategory,
  isLiveSensorRecord,
  isUserSettingNotFault,
  LIVE_SECTION_LABELS,
  SERVICE_MODE_TELEMETRY_ERDS,
  SERVICE_SENSOR_PROBE_ERDS,
  trimTrailingZerosHex,
  type LiveSectionKey,
} from './services/geDiagnostics';
import {
  buildCleanTextReport,
  clearAllSessions,
  deleteSessionSnapshot,
  loadSavedSessions,
  saveSessionSnapshot,
  type DiagnosticSessionSnapshot,
} from './services/sessionStorage';
import type { LiveErdRecord, LogMessage, ScannerStatus } from './types/erd';

type ScreenKey =
  | 'home'
  | 'faults'
  | 'live'
  | 'controls'
  | 'usage'
  | 'history'
  | 'share'
  | 'raw'
  | 'settings';

const SCREEN_TITLES: Record<ScreenKey, string> = {
  home: 'SMARTHQ SERVICE',
  faults: 'Fault Codes',
  live: 'Live Data',
  controls: 'Component Control',
  usage: 'Cycle & Usage',
  history: 'Session History',
  share: 'Share Data',
  raw: 'Raw & Sniffer',
  settings: 'Settings',
};

const LIVE_SECTION_ORDER: LiveSectionKey[] = ['cycle', 'temp', 'actuators', 'counters', 'options'];

const DEFAULT_STATUS: ScannerStatus = {
  ver: '—',
  mode: 'AUTO',
  bus: 'NONE',
  locked: false,
  connected: false,
  src: '0xBB',
  dst: '0xFF',
  rx: 0,
  tx: 0,
  sniff: false,
  ota: false,
  ip: '',
};

const sleepMs = (ms: number): Promise<void> => new Promise((r) => window.setTimeout(r, ms));

const LOCAL_ONLY_CMDS = new Set(['sniff', 'status', 'ping', 'mode']);

function formatTimestampMs(): string {
  const d = new Date();
  const hh = d.getHours().toString().padStart(2, '0');
  const mm = d.getMinutes().toString().padStart(2, '0');
  const ss = d.getSeconds().toString().padStart(2, '0');
  const ms = d.getMilliseconds().toString().padStart(3, '0');
  return `${hh}:${mm}:${ss}.${ms}`;
}

const SNIFFER_MAX_ENTRIES = 5000;

function parseSnifferRawEntry(
  id: number,
  bus: string,
  src: string,
  dst: string,
  hexRaw: string,
): SnifferEntry {
  const hex = hexRaw.replace(/\s+/g, '').toUpperCase();
  const cmdByte = hex.slice(0, 2);
  let detail = cmdByte ? `CMD=0x${cmdByte}` : 'RAW';
  if ((cmdByte === 'F0' || cmdByte === 'F1' || cmdByte === 'F2' || cmdByte === 'F5') && hex.length >= 8) {
    const erdHex = `0x${hex.slice(4, 8)}`;
    const cmdName =
      cmdByte === 'F0'
        ? 'ERD_RD'
        : cmdByte === 'F1'
          ? 'ERD_WR'
          : cmdByte === 'F2'
            ? 'ERD_SUB'
            : 'ERD_PUB';
    detail = `${cmdName}(0x${cmdByte}) ERD=${erdHex}`;
  } else if ((cmdByte === 'A0' || cmdByte === 'A2') && hex.length >= 6) {
    const erdHex = `0x${hex.slice(2, 6)}`;
    detail = `${cmdByte === 'A2' ? 'GEA_WR' : 'GEA_RD'}(0x${cmdByte}) ERD=${erdHex}`;
  }
  const line = `[${formatTimestampMs()}] ${bus || 'GEA'} ${src}->${dst} ${detail} HEX=${hex}`;
  const isWrite = cmdByte === 'A2' || cmdByte === 'F1';
  return {
    id,
    line,
    cmdByte,
    dedupKey: `${bus}|${src}|${dst}|${hex}`,
    isWrite,
  };
}

export function App(): React.ReactElement {
  const [screen, setScreen] = useState<ScreenKey>('home');
  const [liveSubTab, setLiveSubTab] = useState<'sensors' | 'graphs'>('sensors');
  const [transportMode, setTransportMode] = useState<TransportMode>('auto');
  const [showTechHex, setShowTechHex] = useState(false);
  const [confirmWrites, setConfirmWrites] = useState(false);

  const [passiveSniffer, setPassiveSniffer] = useState(false);
  const [snifferRecording, setSnifferRecording] = useState(false);
  const [snifferEntries, setSnifferEntries] = useState<SnifferEntry[]>([]);
  const passiveSnifferRef = useRef(false);
  const snifferRecordingRef = useRef(false);
  const snifferIdRef = useRef(1);

  const [manualDryerFuel, setManualDryerFuel] = useState<DryerFuelType | null>(null);
  const [activeRelays, setActiveRelays] = useState<Record<ServiceRelayKey, boolean>>({
    motor: false,
    igniter: false,
    steam: false,
  });
  const [erdHistory, setErdHistory] = useState<Record<string, ErdSamplePoint[]>>({});

  const [linkConnected, setLinkConnected] = useState(false);
  const [deviceName, setDeviceName] = useState('');
  const [connecting, setConnecting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [toastMsg, setToastMsg] = useState('');
  const [status, setStatus] = useState<ScannerStatus>(DEFAULT_STATUS);
  const [liveErds, setLiveErds] = useState<Record<string, LiveErdRecord>>({});
  const [logs, setLogs] = useState<LogMessage[]>([]);

  const [diagRunning, setDiagRunning] = useState(false);
  const [diagLabel, setDiagLabel] = useState('Полная диагностика');
  const [diagDone, setDiagDone] = useState(0);
  const [diagTotal, setDiagTotal] = useState(0);
  const diagCancelRef = useRef(false);

  const [autoPollLive, setAutoPollLive] = useState(false);
  const [liveSearch, setLiveSearch] = useState('');
  const [onlyActiveFaults, setOnlyActiveFaults] = useState(false);
  const [pendingWrite, setPendingWrite] = useState<WriteRequestPayload | null>(null);

  const [sessions, setSessions] = useState<DiagnosticSessionSnapshot[]>(() => loadSavedSessions());
  const [expandedSessionId, setExpandedSessionId] = useState<string | null>(null);

  const logIdRef = useRef(1);

  const showToast = (msg: string): void => {
    setToastMsg(msg);
    window.setTimeout(() => {
      setToastMsg((prev) => (prev === msg ? '' : prev));
    }, 2600);
  };

  const appendLog = (kind: LogMessage['kind'], text: string): void => {
    const id = logIdRef.current++;
    const ts = formatTimestampMs();
    setLogs((prev) => [{ id, ts, kind, text }, ...prev].slice(0, 250));
  };

  const appendSnifferEntry = (entry: SnifferEntry): void => {
    if (!snifferRecordingRef.current) return;
    setSnifferEntries((prev) => {
      const next = [...prev, entry];
      return next.length > SNIFFER_MAX_ENTRIES ? next.slice(-SNIFFER_MAX_ENTRIES) : next;
    });
  };

  const transportRef = useRef<GeBleTransport | null>(null);
  if (!transportRef.current) {
    transportRef.current = new GeBleTransport({
      onJsonLine: (jsonText) => {
        try {
          const msg = JSON.parse(jsonText) as Record<string, unknown>;
          const t = String(msg.t ?? '');
          if (t === 'erd' || t === 'write_ok') {
            const erd = normalizeErdId(String(msg.erd ?? '0x0000'));
            const rawHex = String(msg.hex ?? '').toUpperCase();
            const hex = trimTrailingZerosHex(rawHex);
            const src = String(msg.src ?? '');
            const decoded = decodeErdPayload(erd, rawHex);
            const nowTs = Date.now();
            setLiveErds((prev) => ({
              ...prev,
              [erd]: {
                erd,
                src,
                hex,
                rawHex,
                decodedSummary: decoded.summary,
                decodedFields: decoded.fields,
                updatedAt: nowTs,
              },
            }));

            // Sync relay indicators if 0xF011 echoes back from board
            if (erd === '0xF011') {
              const clean = rawHex.replace(/\s+/g, '').toUpperCase();
              setActiveRelays({
                motor: clean === '0402000000',
                igniter: clean === '0401010000',
                steam: clean === '0401000001',
              });
            }

            // Record numeric history (last 60 points per ERD) for real-time Graphs
            const sample = extractNumericSample(erd, rawHex);
            if (sample !== null) {
              setErdHistory((prev) => {
                const list = prev[erd] ? [...prev[erd], { ts: nowTs, val: sample }] : [{ ts: nowTs, val: sample }];
                return { ...prev, [erd]: list.length > 60 ? list.slice(-60) : list };
              });
            }

            const entry = getErdEntry(erd);
            appendLog(
              t === 'erd' ? 'erd' : 'write_ok',
              `${erd} (${entry?.name ?? 'Unknown'}) = ${decoded.summary} [${rawHex || hex}]`,
            );
            const isWr = t === 'write_ok';
            appendSnifferEntry({
              id: snifferIdRef.current++,
              line: `[${formatTimestampMs()}] ${isWr ? 'WR_OK' : 'RX'} ${src || '0x??'}->SCANNER ERD=${erd} HEX=${rawHex || hex}`,
              cmdByte: isWr ? 'A2' : 'A0',
              dedupKey: `${t}|${src}|${erd}|${rawHex || hex}`,
              isWrite: isWr,
            });
          } else if (t === 'err') {
            appendLog('err', `${String(msg.op ?? 'op')} ${String(msg.erd ?? '')}: ${String(msg.msg ?? 'error')}`);
          } else if (t === 'raw') {
            const bus = String(msg.bus ?? '');
            const src = String(msg.src ?? '');
            const dst = String(msg.dst ?? '');
            const hex = String(msg.hex ?? '');
            appendLog('raw', `[${bus}] ${src} -> ${dst}: ${hex}`);
            appendSnifferEntry(parseSnifferRawEntry(snifferIdRef.current++, bus, src, dst, hex));
          } else if (t === 'log') {
            appendLog('log', String(msg.msg ?? ''));
          }
        } catch {
          appendLog('log', jsonText);
        }
      },
      onStatusJson: (jsonText) => {
        try {
          const parsed = JSON.parse(jsonText) as ScannerStatus;
          setStatus(parsed);
        } catch {
          // ignore malformed status
        }
      },
      onDisconnect: () => {
        diagCancelRef.current = true;
        setDiagRunning(false);
        setAutoPollLive(false);
        setLinkConnected(false);
        setDeviceName('');
        appendLog('err', 'Соединение со сканером потеряно');
      },
    });
  }

  const sendCmd = async (cmd: Record<string, unknown>): Promise<void> => {
    const cmdName = String(cmd.cmd ?? '');
    if (passiveSnifferRef.current && !LOCAL_ONLY_CMDS.has(cmdName)) {
      showToast('Passive Sniffer активен: отправка на шину заблокирована');
      return;
    }
    setErrorMsg('');
    try {
      await transportRef.current!.sendCommand(cmd);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const pollErdListPaced = async (erds: string[], delayMs = 50, label = 'Опрос ERD'): Promise<void> => {
    if (passiveSnifferRef.current) {
      showToast('Passive Sniffer активен: опрос шины остановлен');
      return;
    }
    diagCancelRef.current = false;
    setDiagLabel(label);
    setDiagRunning(true);
    setDiagDone(0);
    setDiagTotal(erds.length);
    try {
      for (let i = 0; i < erds.length; i++) {
        if (diagCancelRef.current || passiveSnifferRef.current) break;
        await transportRef.current!.sendCommand({ cmd: 'read', erd: erds[i] });
        setDiagDone(i + 1);
        await sleepMs(delayMs);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setDiagRunning(false);
    }
  };

  const handleTogglePassiveSniffer = async (): Promise<void> => {
    const next = !passiveSniffer;
    passiveSnifferRef.current = next;
    setPassiveSniffer(next);

    if (next) {
      diagCancelRef.current = true;
      setDiagRunning(false);
      setAutoPollLive(false);
      snifferRecordingRef.current = true;
      setSnifferRecording(true);
      if (linkConnected) {
        await sendCmd({ cmd: 'sniff', on: true });
      }
      showToast('Passive Sniffer ON: тихий режим (только RX)');
    } else {
      if (linkConnected) {
        await sendCmd({ cmd: 'sniff', on: false });
      }
      showToast('Passive Sniffer выключен');
    }
  };

  const handleStartSnifferRec = (): void => {
    snifferRecordingRef.current = true;
    setSnifferRecording(true);
    if (linkConnected && !status.sniff) {
      void sendCmd({ cmd: 'sniff', on: true });
    }
    showToast('Запись RX-лога запущена');
  };

  const handleStopSnifferRec = (): void => {
    snifferRecordingRef.current = false;
    setSnifferRecording(false);
    showToast(`Запись остановлена (${snifferEntries.length} кадров)`);
  };

  const handleDownloadSnifferTxt = (lines: string[]): void => {
    if (lines.length === 0) return;
    const text = lines.join('\n');
    const modelSlug = (cleanModel || 'bus').replace(/[^a-zA-Z0-9_-]+/g, '_');
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ge-sniffer-${modelSlug}-${stamp}.txt`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast(`Сохранён файл лога (${lines.length} строк)`);
  };

  const handleCopySnifferLog = async (lines: string[]): Promise<void> => {
    if (lines.length === 0) return;
    const text = lines.join('\n');
    try {
      await navigator.clipboard.writeText(text);
      showToast(`Скопировано ${lines.length} строк лога`);
    } catch {
      handleDownloadSnifferTxt(lines);
    }
  };

  const handleConnect = async (overrideMode?: TransportMode, bleOptions?: BleConnectOptions): Promise<void> => {
    const modeToUse = overrideMode ?? transportMode;
    setErrorMsg('');
    setConnecting(true);
    try {
      const name = await transportRef.current!.connect(modeToUse, bleOptions);
      setDeviceName(name);
      setLinkConnected(true);
      appendLog('log', `Подключено к ${name}`);
      await transportRef.current!.sendCommand({ cmd: 'status' });
      if (passiveSnifferRef.current) {
        await sleepMs(60);
        await transportRef.current!.sendCommand({ cmd: 'sniff', on: true });
        appendLog('log', 'Passive Sniffer активен — начальный опрос шины пропущен');
      } else {
        await sleepMs(60);
        await transportRef.current!.sendCommand({ cmd: 'read', erd: '0x0008' });
        await sleepMs(60);
        await transportRef.current!.sendCommand({ cmd: 'read', erd: '0x0001' });
        await sleepMs(60);
        await transportRef.current!.sendCommand({ cmd: 'read', erd: '0x0002' });
        await sleepMs(60);
        await transportRef.current!.sendCommand({ cmd: 'read', erd: '0x2003' });
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setConnecting(false);
    }
  };

  const handleDisconnect = async (): Promise<void> => {
    diagCancelRef.current = true;
    setDiagRunning(false);
    setAutoPollLive(false);
    await transportRef.current?.disconnect();
    setLinkConnected(false);
    setDeviceName('');
  };

  useEffect(() => {
    if (isServedFromBoard() && !linkConnected) {
      void handleConnect('ws');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const modelRec = liveErds['0x0001'];
  const serialRec = liveErds['0x0002'];
  const typeRec = liveErds['0x0008'];

  const cleanModel = modelRec?.decodedFields[0]?.value ?? modelRec?.decodedSummary ?? '';
  const cleanSerial = serialRec?.decodedFields[0]?.value ?? serialRec?.decodedSummary ?? '';

  const applianceCategory = useMemo(
    () => classifyApplianceCategory(typeRec?.hex, typeRec?.decodedSummary),
    [typeRec],
  );
  const autoDryerFuel = useMemo(
    () => detectDryerFuelType(cleanModel, liveErds),
    [cleanModel, liveErds],
  );
  const effectiveDryerFuel: DryerFuelType = manualDryerFuel ?? autoDryerFuel;
  const serialDom = useMemo(
    () => (cleanSerial ? decodeGeSerialDate(cleanSerial) : null),
    [cleanSerial],
  );
  const usageStats = useMemo(() => extractUsageStats(liveErds, serialDom), [liveErds, serialDom]);

  const { activeFaults, inactiveFaults, alertSettings } = useMemo(() => {
    const ids = getFaultErdsForCategory(applianceCategory);
    const active: Array<{ id: string; meta: ReturnType<typeof getErdEntry>; live: LiveErdRecord }> = [];
    const inactive: Array<{ id: string; meta: ReturnType<typeof getErdEntry>; live: LiveErdRecord | undefined }> = [];
    const alerts: Array<{ id: string; meta: ReturnType<typeof getErdEntry>; live: LiveErdRecord | undefined }> = [];

    for (const id of ids) {
      const meta = getErdEntry(id);
      const live = liveErds[id];
      if (isUserSettingNotFault(meta)) {
        alerts.push({ id, meta, live });
        continue;
      }
      const isNonZero =
        Boolean(live) &&
        !/^0+$/.test(live.hex) &&
        !live.decodedSummary.toLowerCase().includes('ошибок нет') &&
        !live.decodedSummary.toLowerCase().includes('not applicable') &&
        !live.decodedSummary.toLowerCase().includes('request processed');
      if (isNonZero && live) {
        active.push({ id, meta, live });
      } else {
        inactive.push({ id, meta, live });
      }
    }
    return { activeFaults: active, inactiveFaults: inactive, alertSettings: alerts };
  }, [applianceCategory, liveErds]);

  const liveSensorList = useMemo(() => {
    const q = liveSearch.trim().toLowerCase();
    return Object.values(liveErds)
      .filter((rec) => isLiveSensorRecord(rec, getErdEntry(rec.erd)))
      .filter((rec) => {
        if (!q) return true;
        const meta = getErdEntry(rec.erd);
        return `${rec.erd} ${meta?.name ?? ''} ${rec.decodedSummary}`.toLowerCase().includes(q);
      })
      .map((rec) => ({
        rec,
        meta: getErdEntry(rec.erd),
        section: getLiveSection(rec.erd),
      }))
      .sort((a, b) => Number.parseInt(a.rec.erd, 16) - Number.parseInt(b.rec.erd, 16));
  }, [liveErds, liveSearch]);

  const groupedLiveSensors = useMemo(() => {
    const buckets: Record<LiveSectionKey, typeof liveSensorList> = {
      cycle: [],
      temp: [],
      actuators: [],
      counters: [],
      options: [],
    };
    for (const item of liveSensorList) {
      buckets[item.section].push(item);
    }
    return buckets;
  }, [liveSensorList]);

  const livePollIdsKey = useMemo(() => {
    const set = new Set<string>(
      Object.values(liveErds)
        .filter((rec) => isLiveSensorRecord(rec, getErdEntry(rec.erd)))
        .map((r) => r.erd),
    );
    // Automatically include 0xFxxx Service Mode ERDs during active Service Mode or Dryer testing
    if (isServiceModeActive(liveErds) || applianceCategory === 'dryer' || applianceCategory === 'other') {
      for (const id of SERVICE_MODE_TELEMETRY_ERDS) {
        set.add(id);
      }
      set.add('0x2012');
      set.add('0x200A');
    }
    return Array.from(set).sort().join(',');
  }, [applianceCategory, liveErds]);

  useEffect(() => {
    if (!autoPollLive || !linkConnected || screen !== 'live' || diagRunning || passiveSniffer) {
      return;
    }
    const ids = livePollIdsKey ? livePollIdsKey.split(',') : [];
    if (ids.length === 0) return;

    let cancelled = false;
    const runSweep = async (): Promise<void> => {
      while (!cancelled) {
        for (const erd of ids) {
          if (cancelled || passiveSnifferRef.current) break;
          try {
            await transportRef.current?.sendCommand({ cmd: 'read', erd });
          } catch {
            // Transport handles disconnect
          }
          await sleepMs(55);
        }
        if (!cancelled) {
          await sleepMs(1500);
        }
      }
    };
    void runSweep();
    return () => {
      cancelled = true;
    };
  }, [autoPollLive, linkConnected, screen, diagRunning, passiveSniffer, livePollIdsKey]);

  const executeWriteWithFeedback = async (req: WriteRequestPayload): Promise<void> => {
    setPendingWrite(null);
    if (passiveSnifferRef.current) {
      showToast('Passive Sniffer активен: запись заблокирована');
      return;
    }
    setErrorMsg('');
    try {
      for (const step of req.steps) {
        const erd = normalizeErdId(step.erd);
        const cleanHex = step.hex.replace(/^0x/i, '').replace(/\s+/g, '').toUpperCase();
        await transportRef.current!.sendCommand({ cmd: 'write', erd, hex: cleanHex });
        appendLog('write_ok', `WRITE ${erd} <= ${cleanHex} (${req.label})`);
        if (step.delayAfterMs && step.delayAfterMs > 0) {
          await sleepMs(step.delayAfterMs);
        } else {
          await sleepMs(120);
        }
      }

      if (req.relayUpdate) {
        if (req.relayUpdate.relay === 'all_off') {
          setActiveRelays({ motor: false, igniter: false, steam: false });
        } else {
          const targetRelay = req.relayUpdate.relay;
          setActiveRelays({
            motor: targetRelay === 'motor' ? req.relayUpdate.on : false,
            igniter: targetRelay === 'igniter' ? req.relayUpdate.on : false,
            steam: targetRelay === 'steam' ? req.relayUpdate.on : false,
          });
        }
      }

      showToast(`Выполнено: ${req.label}`);
      const writtenIds = req.steps.map((s) => normalizeErdId(s.erd));
      const readTargets = Array.from(new Set([...writtenIds, ...req.readAfter.map(normalizeErdId)]));
      for (const target of readTargets) {
        if (passiveSnifferRef.current) break;
        await transportRef.current!.sendCommand({ cmd: 'read', erd: target });
        await sleepMs(55);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const handleRequestWrite = (req: WriteRequestPayload): void => {
    if (req.forceConfirm || confirmWrites) {
      setPendingWrite(req);
      return;
    }
    void executeWriteWithFeedback(req);
  };

  const handleFullDiagnostics = async (): Promise<void> => {
    const erds = buildDiagnosticsErdList(applianceCategory);
    appendLog(
      'log',
      `Полная диагностика (${getApplianceLabelEn(applianceCategory)}): ${erds.length} ERD`,
    );
    await pollErdListPaced(erds, 50, `Диагностика (${getApplianceLabelEn(applianceCategory)})`);
  };

  const handleDeepDiscovery = async (): Promise<void> => {
    const erds = buildDeepDiscoveryErdList();
    appendLog('log', `Глубокий поиск ERD: ${erds.length} регистров`);
    await pollErdListPaced(erds, 45, 'Глубокий поиск ERD');
  };

  const handleSaveSession = (): void => {
    const records = Object.values(liveErds).sort(
      (a, b) => Number.parseInt(a.erd, 16) - Number.parseInt(b.erd, 16),
    );
    if (records.length === 0) {
      showToast('Нет данных для сохранения');
      return;
    }
    const snapshot: DiagnosticSessionSnapshot = {
      id: `${Date.now()}`,
      savedAt: new Date().toISOString(),
      model: cleanModel || 'Unknown Model',
      serial: cleanSerial || '—',
      category: applianceCategory,
      domLabel: serialDom ? `${serialDom.monthName} ${serialDom.year} (${serialDom.ageLabel})` : '—',
      daysInService: usageStats.daysInServiceLabel,
      totalCycles: usageStats.totalCyclesLabel,
      bus: status.bus !== 'NONE' ? status.bus : status.mode,
      activeFaultCount: activeFaults.length,
      respondedCount: records.length,
      faultSummaries: activeFaults.map((f) => `${f.meta?.name ?? f.id}: ${f.live.decodedSummary}`),
      erds: records.map((r) => ({
        erd: r.erd,
        name: getErdEntry(r.erd)?.name ?? 'Unknown ERD',
        hex: r.hex,
        value: r.decodedSummary,
      })),
    };
    setSessions(saveSessionSnapshot(snapshot));
    showToast('Сессия сохранена в Session History');
  };

  const cleanReportText = useMemo(
    () =>
      buildCleanTextReport({
        model: cleanModel,
        serial: cleanSerial,
        category: applianceCategory,
        dom: serialDom,
        daysInService: usageStats.daysInServiceLabel,
        totalCycles: usageStats.totalCyclesLabel,
        bus: status.bus !== 'NONE' ? status.bus : status.mode,
        firmwareVer: status.ver,
        liveErds,
        activeFaults: activeFaults.map((f) => ({
          id: f.id,
          name: f.meta?.name ?? f.id,
          value: f.live.decodedSummary,
        })),
        includeTechHex: showTechHex,
      }),
    [activeFaults, applianceCategory, cleanModel, cleanSerial, liveErds, serialDom, showTechHex, status.bus, status.mode, status.ver, usageStats.daysInServiceLabel, usageStats.totalCyclesLabel],
  );

  const downloadDump = (format: 'json' | 'txt'): void => {
    const records = Object.values(liveErds).sort(
      (a, b) => Number.parseInt(a.erd, 16) - Number.parseInt(b.erd, 16),
    );
    const modelSlug = (cleanModel || 'appliance').replace(/[^a-zA-Z0-9_-]+/g, '_');
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);

    let content = cleanReportText;
    let mime = 'text/plain;charset=utf-8';
    if (format === 'json') {
      mime = 'application/json;charset=utf-8';
      content = JSON.stringify(
        {
          exportedAt: new Date().toISOString(),
          appliance: getApplianceLabelEn(applianceCategory),
          model: cleanModel || null,
          serial: cleanSerial || null,
          dom: serialDom,
          daysInService: usageStats.daysInServiceLabel,
          totalCycles: usageStats.totalCyclesLabel,
          bus: status.bus !== 'NONE' ? status.bus : status.mode,
          firmwareVersion: status.ver,
          activeFaults: activeFaults.map((f) => ({
            erd: f.id,
            name: f.meta?.name ?? f.id,
            value: f.live.decodedSummary,
          })),
          erds: records.map((r) => {
            const meta = getErdEntry(r.erd);
            return {
              erd: r.erd,
              known: Boolean(meta),
              name: meta?.name ?? 'Unknown ERD',
              src: r.src,
              hex: r.hex,
              rawHex: r.rawHex,
              decoded: r.decodedSummary,
            };
          }),
        },
        null,
        2,
      );
    }

    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `smarthq-${modelSlug}-${stamp}.${format}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast(`Скачан файл .${format}`);
  };

  const handleCopyReport = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(cleanReportText);
      showToast('Отчёт скопирован в буфер обмена');
    } catch {
      downloadDump('txt');
    }
  };

  const handleNativeShare = async (): Promise<void> => {
    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: `SmartHQ Service Report · ${cleanModel || 'GE Appliance'}`,
          text: cleanReportText,
        });
        return;
      } catch {
        // User cancelled or unsupported
      }
    }
    await handleCopyReport();
  };

  const activeKind = resolveTransportKind(transportMode);
  const serviceModeOn = isServiceModeActive(liveErds);
  const diagPercent = diagTotal > 0 ? Math.round((diagDone / diagTotal) * 100) : 0;

  return (
    <div className="app-shell">
      {/* ==================== TOP HEADER ==================== */}
      <header className="nav-header">
        <div className="nav-left">
          {screen === 'home' ? (
            <div className="brand-stack">
              <h1 className="brand-title">SMARTHQ SERVICE</h1>
              <p className={`brand-model ${linkConnected ? 'brand-model-online' : ''}`}>
                {cleanModel || (linkConnected ? `${deviceName} · Connected` : 'Offline · Ready to pair')}
              </p>
            </div>
          ) : (
            <>
              <button
                type="button"
                className="nav-back-btn"
                onClick={() => setScreen('home')}
                aria-label="Назад на главный экран"
              >
                <BackIcon />
                <span>Home</span>
              </button>
              <h1 className="screen-title">{SCREEN_TITLES[screen]}</h1>
            </>
          )}
        </div>

        <nav className="nav-actions" aria-label="Быстрые действия">
          <button
            type="button"
            className={`icon-btn ${screen === 'faults' ? 'icon-btn-active' : ''}`}
            aria-label="Alerts & Fault Codes"
            onClick={() => setScreen('faults')}
          >
            <AlertIcon />
            {activeFaults.length > 0 && <span className="icon-badge">{activeFaults.length}</span>}
          </button>
          <button
            type="button"
            className={`icon-btn ${screen === 'settings' ? 'icon-btn-active' : ''}`}
            aria-label="Settings"
            onClick={() => setScreen(screen === 'settings' ? 'home' : 'settings')}
          >
            <SettingsIcon />
          </button>
        </nav>
      </header>

      {errorMsg && (
        <section className="error-banner" role="alert">
          {errorMsg}
        </section>
      )}

      {toastMsg && (
        <section className="toast-banner" role="status">
          {toastMsg}
        </section>
      )}

      {diagRunning && (
        <section className="oled-card" aria-label="Прогресс диагностики">
          <div className="row-between">
            <span className="card-title-primary">{diagLabel}</span>
            <button
              type="button"
              className="btn btn-sm btn-danger"
              onClick={() => {
                diagCancelRef.current = true;
              }}
            >
              Стоп
            </button>
          </div>
          <div className="diag-progress">
            <progress className="progress-native" max={Math.max(1, diagTotal)} value={diagDone} />
            <div className="progress-meta">
              <span>Опрос шины GEA...</span>
              <span>
                {diagDone} / {diagTotal} ({diagPercent}%)
              </span>
            </div>
          </div>
        </section>
      )}

      <main className="stack-list">
        {/* ==================== HOME SCREEN ==================== */}
        {screen === 'home' && (
          <>
            {/* Bluetooth Connection Card */}
            <section className="oled-card" aria-label="Bluetooth Connection">
              <div className="row-between">
                <div className="row-start">
                  <div className={`bt-icon-wrap ${linkConnected ? 'bt-icon-wrap-on' : ''}`}>
                    <BluetoothIcon />
                  </div>
                  <div>
                    <h2 className="card-title-primary">Bluetooth Connection</h2>
                    <p className="card-subtitle">
                      {connecting
                        ? 'Connecting...'
                        : linkConnected
                          ? `${deviceName} · ${status.bus !== 'NONE' ? status.bus : status.mode} ${status.connected ? 'ONLINE' : 'WAIT'}`
                          : activeKind === 'ws'
                            ? 'Wi-Fi Local (192.168.4.1)'
                            : 'Tap switch to pair GE-Scanner'}
                    </p>
                  </div>
                </div>
                <IosSwitch
                  checked={linkConnected}
                  disabled={connecting}
                  tone="green"
                  label="Подключить GE-Scanner"
                  onToggle={() => {
                    if (linkConnected) {
                      void handleDisconnect();
                    } else {
                      void handleConnect();
                    }
                  }}
                />
              </div>

              {!linkConnected && activeKind === 'ble' && (
                <button
                  type="button"
                  className="btn btn-sm btn-ghost btn-full"
                  disabled={connecting}
                  onClick={() => void handleConnect('ble', { acceptAllDevices: true })}
                >
                  Показать все BLE-устройства (если имя скрыто в iOS)
                </button>
              )}

              {linkConnected && !diagRunning && (
                <div className="row-wrap">
                  <button
                    type="button"
                    className="btn btn-primary btn-full"
                    disabled={passiveSniffer}
                    onClick={() => void handleFullDiagnostics()}
                  >
                    {passiveSniffer
                      ? 'Passive Sniffer активен (TX заблокирован)'
                      : `Полная диагностика (${
                          applianceCategory === 'dryer'
                            ? effectiveDryerFuel === 'gas'
                              ? 'Gas Dryer'
                              : 'Electric Dryer'
                            : getApplianceLabelEn(applianceCategory)
                        })`}
                  </button>
                </div>
              )}
            </section>

            {/* Current Appliance Card */}
            <section className="oled-card" aria-label="Current Appliance">
              <div className="row-between">
                <div className="row-start">
                  <div className="tile-icon tile-icon-blue">
                    <ApplianceIcon category={applianceCategory} />
                  </div>
                  <div>
                    <h2 className="card-title-primary">Current Appliance</h2>
                    <p className="card-subtitle">
                      {typeRec
                        ? `${
                            applianceCategory === 'dryer'
                              ? effectiveDryerFuel === 'gas'
                                ? 'Gas Dryer'
                                : 'Electric Dryer'
                              : getApplianceLabelEn(applianceCategory)
                          } · ${getApplianceLabelRu(applianceCategory)}`
                        : 'Ожидание ответа от прибора'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label="Обновить паспорт прибора"
                  disabled={!linkConnected || diagRunning || passiveSniffer}
                  onClick={() =>
                    void pollErdListPaced(
                      getPassportErdsForCategory(applianceCategory),
                      50,
                      'Обновление паспорта',
                    )
                  }
                >
                  <RefreshIcon />
                </button>
              </div>

              <div className="appliance-id-grid">
                <div className="id-tile">
                  <div className="id-tile-label">MODEL #{showTechHex ? ' · 0x0001' : ''}</div>
                  <div className="id-tile-value mono">{cleanModel || '—'}</div>
                </div>
                <div className="id-tile">
                  <div className="id-tile-label">SERIAL #{showTechHex ? ' · 0x0002' : ''}</div>
                  <div className="id-tile-value mono">{cleanSerial || '—'}</div>
                </div>
              </div>

              <div className="kv-list">
                <div className="kv-row">
                  <span className="kv-label">Manufacture Date</span>
                  <span className="kv-value">
                    {serialDom
                      ? `${serialDom.monthName} ${serialDom.year} (${serialDom.ageLabel})`
                      : '—'}
                  </span>
                </div>
                <div className="kv-row">
                  <span className="kv-label">Days in Service</span>
                  <span className="kv-value">{usageStats.daysInServiceLabel}</span>
                </div>
                <div className="kv-row">
                  <span className="kv-label">Total Cycles</span>
                  <span className="kv-value">{usageStats.totalCyclesLabel}</span>
                </div>
              </div>
            </section>

            {/* Diagnostic Features (2x2 Grid) */}
            <p className="section-label">Diagnostic Features</p>
            <section className="diag-grid" aria-label="Diagnostic Features">
              <button
                type="button"
                className="feature-tile"
                onClick={() => setScreen('faults')}
              >
                <span className={`tile-badge ${activeFaults.length > 0 ? 'tile-badge-red' : ''}`}>
                  {activeFaults.length > 0 ? `${activeFaults.length} Active` : 'OK'}
                </span>
                <span className="tile-icon tile-icon-red">
                  <AlertIcon />
                </span>
                <div>
                  <div className="tile-title">Fault Codes</div>
                  <div className="tile-sub">Аварии и история</div>
                </div>
              </button>

              <button
                type="button"
                className="feature-tile"
                onClick={() => setScreen('live')}
              >
                <span className={`tile-badge ${liveSensorList.length > 0 ? 'tile-badge-green' : ''}`}>
                  {liveSensorList.length} Live
                </span>
                <span className="tile-icon tile-icon-green">
                  <PulseIcon />
                </span>
                <div>
                  <div className="tile-title">Live Data</div>
                  <div className="tile-sub">Датчики в реальном времени</div>
                </div>
              </button>

              <button
                type="button"
                className="feature-tile"
                onClick={() => setScreen('controls')}
              >
                {serviceModeOn && <span className="tile-badge tile-badge-amber">Service ON</span>}
                <span className="tile-icon tile-icon-amber">
                  <SlidersIcon />
                </span>
                <div>
                  <div className="tile-title">Component Control</div>
                  <div className="tile-sub">Тесты узлов и скоростей</div>
                </div>
              </button>

              <button
                type="button"
                className="feature-tile"
                onClick={() => setScreen('usage')}
              >
                <span className="tile-badge">{usageStats.firmwareRecords.length} FW</span>
                <span className="tile-icon tile-icon-blue">
                  <ChartIcon />
                </span>
                <div>
                  <div className="tile-title">Cycle &amp; Usage</div>
                  <div className="tile-sub">Циклы, ресурс, прошивки</div>
                </div>
              </button>
            </section>

            {/* Misc Features (3-col Grid) */}
            <p className="section-label">Misc Features</p>
            <section className="misc-grid" aria-label="Misc Features">
              <button
                type="button"
                className="feature-tile feature-tile-misc"
                onClick={() => setScreen('history')}
              >
                <span className="tile-icon tile-icon-muted">
                  <HistoryIcon />
                </span>
                <div className="tile-title-sm">Session History</div>
                <div className="tile-sub">{sessions.length} saved</div>
              </button>

              <button
                type="button"
                className="feature-tile feature-tile-misc"
                onClick={() => setScreen('share')}
              >
                <span className="tile-icon tile-icon-muted">
                  <ShareIcon />
                </span>
                <div className="tile-title-sm">Share Data</div>
                <div className="tile-sub">Отчёт TXT/JSON</div>
              </button>

              <button
                type="button"
                className="feature-tile feature-tile-misc"
                onClick={() => setScreen('raw')}
              >
                {passiveSniffer && <span className="tile-badge tile-badge-amber">RX</span>}
                <span className="tile-icon tile-icon-muted">
                  <TerminalIcon />
                </span>
                <div className="tile-title-sm">Raw &amp; Sniffer</div>
                <div className="tile-sub">
                  {passiveSniffer ? `${snifferEntries.length} RX` : `${Object.keys(liveErds).length} ERD`}
                </div>
              </button>
            </section>
          </>
        )}

        {/* ==================== FAULT CODES ==================== */}
        {screen === 'faults' && (
          <>
            <section className="oled-card">
              <div className="row-between">
                <div>
                  <h2 className="card-title-primary">Active &amp; Stored Faults</h2>
                  <p className="card-subtitle">
                    {activeFaults.length > 0
                      ? `Обнаружено активных ошибок: ${activeFaults.length}`
                      : 'Активных аварий не обнаружено'}
                  </p>
                </div>
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  disabled={!linkConnected || diagRunning}
                  onClick={() =>
                    void pollErdListPaced(
                      getFaultErdsForCategory(applianceCategory),
                      50,
                      'Проверка кодов ошибок',
                    )
                  }
                >
                  Scan Faults
                </button>
              </div>
              <div className="row-between">
                <span className="card-subtitle">Показывать только активные ошибки</span>
                <IosSwitch
                  checked={onlyActiveFaults}
                  tone="blue"
                  label="Только активные ошибки"
                  onToggle={() => setOnlyActiveFaults((v) => !v)}
                />
              </div>
            </section>

            {activeFaults.length > 0 && (
              <>
                <p className="section-label">Active Faults ({activeFaults.length})</p>
                {activeFaults.map(({ id, meta, live }) => (
                  <article key={id} className="oled-card oled-card-fault">
                    <div className="row-between">
                      <span className="card-title-primary">{meta?.name ?? id}</span>
                      <span className="pill-tag pill-red">ACTIVE</span>
                    </div>
                    <div className="sensor-val">{live.decodedSummary}</div>
                    {showTechHex && (
                      <div className="tech-meta">
                        {id} · HEX {live.hex}
                      </div>
                    )}
                  </article>
                ))}
              </>
            )}

            {!onlyActiveFaults && (
              <>
                <p className="section-label">Checked Fault Registers ({inactiveFaults.length})</p>
                {inactiveFaults.map(({ id, meta, live }) => (
                  <article key={id} className="oled-card">
                    <div className="row-between">
                      <span className="card-title-primary">{meta?.name ?? id}</span>
                      <span className={`pill-tag ${live ? 'pill-green' : ''}`}>
                        {live ? 'OK' : '—'}
                      </span>
                    </div>
                    <div className="card-subtitle">{live ? live.decodedSummary : 'Не опрошен'}</div>
                    {showTechHex && (
                      <div className="tech-meta">
                        {id}
                        {live ? ` · HEX ${live.hex}` : ''}
                      </div>
                    )}
                  </article>
                ))}

                {alertSettings.length > 0 && (
                  <>
                    <p className="section-label">User Alerts &amp; Notifications ({alertSettings.length})</p>
                    {alertSettings.map(({ id, meta, live }) => (
                      <article key={id} className="oled-card">
                        <div className="row-between">
                          <span className="card-title-primary">{meta?.name ?? id}</span>
                          {showTechHex && <span className="pill-tag mono">{id}</span>}
                        </div>
                        <div className="card-subtitle">
                          {live ? live.decodedSummary : 'Не опрошен'}
                        </div>
                      </article>
                    ))}
                  </>
                )}
              </>
            )}
          </>
        )}

        {/* ==================== LIVE DATA (LOAD STATUS & GRAPHS) ==================== */}
        {screen === 'live' && (
          <>
            <section className="oled-card">
              <div className="segmented-control" role="tablist" aria-label="Live Data режим">
                <button
                  type="button"
                  role="tab"
                  aria-selected={liveSubTab === 'sensors'}
                  className={`seg-btn ${liveSubTab === 'sensors' ? 'seg-btn-blue' : ''}`}
                  onClick={() => setLiveSubTab('sensors')}
                >
                  Sensors &amp; Relays
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={liveSubTab === 'graphs'}
                  className={`seg-btn ${liveSubTab === 'graphs' ? 'seg-btn-blue' : ''}`}
                  onClick={() => setLiveSubTab('graphs')}
                >
                  Graphs
                </button>
              </div>

              <div className="row-between">
                <div>
                  <h2 className="card-title-primary">Live Auto-Poll (1.5s)</h2>
                  <p className="card-subtitle">
                    {autoPollLive
                      ? `Активно · опрос датчиков и 0xFxxx`
                      : 'Циклическое обновление температур, двери, RPM и 0xFxxx'}
                  </p>
                </div>
                <IosSwitch
                  checked={autoPollLive}
                  disabled={!linkConnected || diagRunning || passiveSniffer}
                  tone="green"
                  label="Live Auto-Poll 1.5s"
                  onToggle={() => setAutoPollLive((v) => !v)}
                />
              </div>

              <div className="row-wrap">
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  disabled={!linkConnected || diagRunning || passiveSniffer}
                  onClick={() =>
                    void pollErdListPaced(
                      Array.from(
                        new Set([
                          ...SERVICE_MODE_TELEMETRY_ERDS,
                          '0x2012',
                          '0x200A',
                          '0x2000',
                          ...liveSensorList.map((item) => item.rec.erd),
                        ]),
                      ),
                      55,
                      'Опрос датчиков и 0xFxxx',
                    )
                  }
                >
                  Poll Sensors &amp; 0xFxxx
                </button>
                {liveSubTab === 'sensors' && (
                  <input
                    id="live-sensor-filter"
                    name="liveSearch"
                    className="input input-grow"
                    type="search"
                    placeholder="Фильтр датчиков..."
                    value={liveSearch}
                    onChange={(e) => setLiveSearch(e.target.value)}
                  />
                )}
              </div>
            </section>

            {liveSubTab === 'graphs' ? (
              <LiveGraphsView
                erdHistory={erdHistory}
                liveErds={liveErds}
                autoPollLive={autoPollLive}
                linkConnected={linkConnected}
                passiveSniffer={passiveSniffer}
                onPollServiceErds={() =>
                  void pollErdListPaced(
                    [...SERVICE_MODE_TELEMETRY_ERDS, '0x2012', '0x200A'],
                    55,
                    'Опрос 0xFxxx',
                  )
                }
              />
            ) : (
              <>
                {/* Load Status & Primary Sensors */}
                <section className="oled-card" aria-label="Load Status & Primary Sensors">
                  <div className="row-between">
                    <h3 className="card-title-primary">Load Status &amp; Primary Sensors</h3>
                    <span className={`pill-tag ${serviceModeOn ? 'pill-amber' : ''}`}>
                      {serviceModeOn ? 'Service Mode' : 'Consumer'}
                    </span>
                  </div>
                  <div className="metric-strip">
                    <div className="metric-chip">
                      <div className="metric-chip-label">Inlet Thermistor</div>
                      <div className="metric-chip-val">
                        {liveErds['0xF311']
                          ? `${liveErds['0xF311'].decodedSummary} [${liveErds['0xF311'].rawHex || liveErds['0xF311'].hex}]`
                          : '— (0xF311)'}
                      </div>
                    </div>
                    <div className="metric-chip">
                      <div className="metric-chip-label">Outlet Thermistor</div>
                      <div className="metric-chip-val">
                        {liveErds['0xF30E']
                          ? `${liveErds['0xF30E'].decodedSummary} [${liveErds['0xF30E'].rawHex || liveErds['0xF30E'].hex}]`
                          : '— (0xF30E)'}
                      </div>
                    </div>
                    <div className="metric-chip">
                      <div className="metric-chip-label">Moisture Sensor (VDC)</div>
                      <div className="metric-chip-val">
                        {liveErds['0xF015']
                          ? `${liveErds['0xF015'].decodedSummary} [${liveErds['0xF015'].rawHex || liveErds['0xF015'].hex}]`
                          : '— (0xF015)'}
                      </div>
                    </div>
                    <div className="metric-chip">
                      <div className="metric-chip-label">Door Status (0x2012 / 0x200A)</div>
                      <div className="metric-chip-val">
                        {liveErds['0x2012']?.decodedSummary || liveErds['0x200A']?.decodedSummary || '—'}
                      </div>
                    </div>
                  </div>
                </section>

                {/* Relay Status */}
                <section className="oled-card" aria-label="Relay Status">
                  <div className="row-between">
                    <h3 className="card-title-primary">Relay Status</h3>
                    <span className="card-subtitle">
                      {liveErds['0xF011']?.decodedSummary || 'All Relays OFF'}
                    </span>
                  </div>
                  <div className="relay-grid">
                    <div className={`relay-tile ${activeRelays.motor ? 'relay-tile-on' : ''}`}>
                      <span className="relay-name">Drum Motor</span>
                      <span className={`relay-state ${activeRelays.motor ? 'relay-state-on' : ''}`}>
                        {activeRelays.motor ? 'ON' : 'OFF'}
                      </span>
                    </div>
                    <div className={`relay-tile ${activeRelays.igniter ? 'relay-tile-on' : ''}`}>
                      <span className="relay-name">Igniter Relay</span>
                      <span className={`relay-state ${activeRelays.igniter ? 'relay-state-on' : ''}`}>
                        {activeRelays.igniter ? 'ON' : 'OFF'}
                      </span>
                    </div>
                    <div className={`relay-tile ${activeRelays.steam ? 'relay-tile-on' : ''}`}>
                      <span className="relay-name">Steam Relay</span>
                      <span className={`relay-state ${activeRelays.steam ? 'relay-state-on' : ''}`}>
                        {activeRelays.steam ? 'ON' : 'OFF'}
                      </span>
                    </div>
                  </div>
                </section>

                {/* Service Mode 0xFxxx Calibration Probes (always displays raw HEX for sensor mapping) */}
                <section className="oled-card" aria-label="Service Mode 0xFxxx Sensor Probes">
                  <div className="row-between">
                    <div>
                      <h3 className="card-title-primary">Service Telemetry (0xFxxx)</h3>
                      <p className="card-subtitle">
                        Значения + raw HEX для сопоставления Inlet / Outlet / Moisture
                      </p>
                    </div>
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={!linkConnected || diagRunning || passiveSniffer}
                      onClick={() =>
                        void pollErdListPaced(SERVICE_MODE_TELEMETRY_ERDS, 55, 'Опрос 0xFxxx')
                      }
                    >
                      Read 0xFxxx
                    </button>
                  </div>
                  <div className="kv-list">
                    {[...SERVICE_SENSOR_PROBE_ERDS, '0xF013', '0xF014', '0xF0B8'].map((id) => {
                      const rec = liveErds[id];
                      return (
                        <div key={id} className="kv-row">
                          <span className="kv-label mono">{id}</span>
                          <span className="kv-value mono">
                            {rec
                              ? `${rec.decodedSummary} · HEX ${rec.rawHex || rec.hex}`
                              : '— (не опрошен)'}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </section>

                {liveSensorList.length === 0 ? (
                  <section className="oled-card">
                    <h3 className="card-title-primary">Остальные датчики не считаны</h3>
                    <p className="card-subtitle">
                      Нажмите «Полная диагностика» на главном экране или «Poll Sensors &amp; 0xFxxx» выше.
                    </p>
                  </section>
                ) : (
                  LIVE_SECTION_ORDER.map((sectionKey) => {
                    const items = groupedLiveSensors[sectionKey];
                    if (items.length === 0) return null;
                    return (
                      <React.Fragment key={sectionKey}>
                        <p className="section-label">
                          {LIVE_SECTION_LABELS[sectionKey]} ({items.length})
                        </p>
                        {items.map(({ rec, meta }) => (
                          <article key={rec.erd} className="oled-card">
                            <div className="row-between">
                              <span className="card-subtitle">{meta?.name ?? rec.erd}</span>
                              <span className="pill-tag pill-green">
                                {new Date(rec.updatedAt).toLocaleTimeString()}
                              </span>
                            </div>
                            <div className="sensor-val">{rec.decodedSummary}</div>
                            {(showTechHex || rec.erd.startsWith('0xF')) && (
                              <div className="tech-meta">
                                {rec.erd} · HEX {rec.rawHex || rec.hex}
                              </div>
                            )}
                          </article>
                        ))}
                      </React.Fragment>
                    );
                  })
                )}
              </>
            )}
          </>
        )}

        {/* ==================== COMPONENT CONTROL ==================== */}
        {screen === 'controls' && (
          <ComponentControlView
            applianceCategory={applianceCategory}
            dryerFuel={effectiveDryerFuel}
            dryerFuelAutoDetected={manualDryerFuel === null}
            onSelectDryerFuel={(fuel) => setManualDryerFuel(fuel)}
            linkConnected={linkConnected}
            passiveSniffer={passiveSniffer}
            diagRunning={diagRunning}
            liveErds={liveErds}
            activeRelays={activeRelays}
            showTechHex={showTechHex}
            pendingWrite={pendingWrite}
            onRequestWrite={handleRequestWrite}
            onConfirmWrite={(req) => void executeWriteWithFeedback(req)}
            onCancelWrite={() => setPendingWrite(null)}
            onReadErds={(erds, label) => void pollErdListPaced(erds, 55, `Чтение ${label}`)}
            onOpenSniffer={() => setScreen('raw')}
          />
        )}

        {/* ==================== CYCLE & USAGE ==================== */}
        {screen === 'usage' && (
          <>
            <section className="oled-card">
              <div className="row-between">
                <h2 className="card-title-primary">Usage Summary</h2>
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  disabled={!linkConnected || diagRunning}
                  onClick={() =>
                    void pollErdListPaced(
                      getPassportErdsForCategory(applianceCategory),
                      50,
                      'Считывание версий и ресурса',
                    )
                  }
                >
                  Refresh
                </button>
              </div>
              <div className="kv-list">
                <div className="kv-row">
                  <span className="kv-label">Manufacture Date</span>
                  <span className="kv-value">
                    {serialDom
                      ? `${serialDom.monthName} ${serialDom.year} / ${serialDom.altYear} (${serialDom.ageLabel})`
                      : '—'}
                  </span>
                </div>
                <div className="kv-row">
                  <span className="kv-label">Days in Service</span>
                  <span className="kv-value">{usageStats.daysInServiceLabel}</span>
                </div>
                <div className="kv-row">
                  <span className="kv-label">Total Cycles</span>
                  <span className="kv-value">{usageStats.totalCyclesLabel}</span>
                </div>
              </div>
            </section>

            <p className="section-label">Counters &amp; Statistics ({usageStats.usageRecords.length})</p>
            {usageStats.usageRecords.length === 0 ? (
              <section className="oled-card">
                <p className="card-subtitle">
                  Плата пока не отдала счётчиков циклов или наработки. Выполните «Полная диагностика»
                  или «Глубокий поиск ERD».
                </p>
              </section>
            ) : (
              usageStats.usageRecords.map(({ rec, meta }) => (
                <article key={rec.erd} className="oled-card">
                  <div className="row-between">
                    <span className="card-subtitle">{meta?.name ?? rec.erd}</span>
                    {showTechHex && <span className="pill-tag mono">{rec.erd}</span>}
                  </div>
                  <div className="sensor-val">{rec.decodedSummary}</div>
                </article>
              ))
            )}

            <p className="section-label">Board Firmware &amp; Identity ({usageStats.firmwareRecords.length})</p>
            {usageStats.firmwareRecords.length === 0 ? (
              <section className="oled-card">
                <p className="card-subtitle">Версии прошивок плат ещё не считаны.</p>
              </section>
            ) : (
              usageStats.firmwareRecords.map(({ rec, meta }) => (
                <article key={rec.erd} className="oled-card">
                  <div className="row-between">
                    <span className="card-subtitle">{meta?.name ?? rec.erd}</span>
                    {showTechHex && <span className="pill-tag mono">{rec.erd}</span>}
                  </div>
                  <div className="sensor-val mono">{rec.decodedSummary}</div>
                </article>
              ))
            )}
          </>
        )}

        {/* ==================== SESSION HISTORY ==================== */}
        {screen === 'history' && (
          <>
            <section className="oled-card">
              <div className="row-between">
                <div>
                  <h2 className="card-title-primary">Saved Sessions</h2>
                  <p className="card-subtitle">Локальный архив диагностик (localStorage)</p>
                </div>
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  disabled={Object.keys(liveErds).length === 0}
                  onClick={handleSaveSession}
                >
                  Save Current
                </button>
              </div>
              {sessions.length > 0 && (
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  onClick={() => {
                    clearAllSessions();
                    setSessions([]);
                    showToast('История очищена');
                  }}
                >
                  Очистить всю историю
                </button>
              )}
            </section>

            {sessions.length === 0 ? (
              <section className="oled-card">
                <p className="card-subtitle">
                  Сохранённых сессий пока нет. Проведите диагностику прибора и нажмите «Save Current».
                </p>
              </section>
            ) : (
              sessions.map((s) => {
                const expanded = expandedSessionId === s.id;
                return (
                  <article key={s.id} className="oled-card">
                    <div className="row-between">
                      <div>
                        <h3 className="card-title-primary">{s.model}</h3>
                        <p className="card-subtitle">
                          {getApplianceLabelEn(s.category)} · {new Date(s.savedAt).toLocaleString()}
                        </p>
                      </div>
                      <span className={`pill-tag ${s.activeFaultCount > 0 ? 'pill-red' : 'pill-green'}`}>
                        {s.activeFaultCount > 0 ? `${s.activeFaultCount} Faults` : 'OK'}
                      </span>
                    </div>

                    <div className="kv-list">
                      <div className="kv-row">
                        <span className="kv-label">Serial #</span>
                        <span className="kv-value mono">{s.serial}</span>
                      </div>
                      <div className="kv-row">
                        <span className="kv-label">Manufacture Date</span>
                        <span className="kv-value">{s.domLabel}</span>
                      </div>
                      <div className="kv-row">
                        <span className="kv-label">Total Cycles</span>
                        <span className="kv-value">{s.totalCycles}</span>
                      </div>
                    </div>

                    <div className="row-wrap">
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => setExpandedSessionId(expanded ? null : s.id)}
                      >
                        {expanded ? 'Скрыть ERD' : `Показать (${s.respondedCount} ERD)`}
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-danger"
                        onClick={() => setSessions(deleteSessionSnapshot(s.id))}
                      >
                        Удалить
                      </button>
                    </div>

                    {expanded && (
                      <div className="log-box">
                        {s.erds.map((item) => (
                          <div key={item.erd} className="log-line">
                            {showTechHex ? `[${item.erd}] ` : ''}
                            {item.name}: {item.value}
                            {showTechHex ? ` (${item.hex})` : ''}
                          </div>
                        ))}
                      </div>
                    )}
                  </article>
                );
              })
            )}
          </>
        )}

        {/* ==================== SHARE DATA ==================== */}
        {screen === 'share' && (
          <section className="oled-card">
            <h2 className="card-title-primary">Share Diagnostic Report</h2>
            <p className="card-subtitle">
              Чистый отчёт для клиента или сервиса (переключатель Tech/Hex в Settings добавляет коды ERD)
            </p>
            <div className="row-wrap">
              <button type="button" className="btn btn-sm btn-primary" onClick={() => void handleNativeShare()}>
                Share
              </button>
              <button type="button" className="btn btn-sm" onClick={() => void handleCopyReport()}>
                Copy Text
              </button>
              <button type="button" className="btn btn-sm" onClick={() => downloadDump('txt')}>
                Download TXT
              </button>
              <button type="button" className="btn btn-sm" onClick={() => downloadDump('json')}>
                Download JSON
              </button>
            </div>
            <pre className="report-preview">{cleanReportText}</pre>
          </section>
        )}

        {/* ==================== RAW & SNIFFER ==================== */}
        {screen === 'raw' && (
          <RawSnifferView
            linkConnected={linkConnected}
            passiveSniffer={passiveSniffer}
            snifferRecording={snifferRecording}
            snifferEntries={snifferEntries}
            diagRunning={diagRunning}
            diagDone={diagDone}
            diagTotal={diagTotal}
            status={status}
            liveErds={liveErds}
            logs={logs}
            onTogglePassiveSniffer={() => void handleTogglePassiveSniffer()}
            onStartSnifferRec={handleStartSnifferRec}
            onStopSnifferRec={handleStopSnifferRec}
            onClearSnifferRec={() => setSnifferEntries([])}
            onCopySnifferLog={(lines) => void handleCopySnifferLog(lines)}
            onDownloadSnifferTxt={handleDownloadSnifferTxt}
            onSendCmd={(cmd) => void sendCmd(cmd)}
            onDeepDiscovery={() => void handleDeepDiscovery()}
            onStopDiag={() => {
              diagCancelRef.current = true;
            }}
            onDownloadDump={downloadDump}
          />
        )}

        {/* ==================== SETTINGS ==================== */}
        {screen === 'settings' && (
          <section className="oled-card">
            <h2 className="card-title-primary">Settings &amp; Bus Config</h2>

            <div className="row-between">
              <div>
                <div className="card-title-primary">Tech / Hex Details</div>
                <div className="card-subtitle">Показывать коды ERD и HEX на карточках</div>
              </div>
              <IosSwitch
                checked={showTechHex}
                tone="blue"
                label="Tech / Hex Details"
                onToggle={() => setShowTechHex((v) => !v)}
              />
            </div>

            <div className="row-between">
              <div>
                <div className="card-title-primary">Confirm Write Commands</div>
                <div className="card-subtitle">Запрашивать подтверждение перед отправкой команд</div>
              </div>
              <IosSwitch
                checked={confirmWrites}
                tone="amber"
                label="Confirm Write Commands"
                onToggle={() => setConfirmWrites((v) => !v)}
              />
            </div>

            <div>
              <label className="card-subtitle" htmlFor="transport-select">
                Transport Mode
              </label>
              <select
                id="transport-select"
                className="select"
                value={transportMode}
                disabled={linkConnected}
                onChange={(e) => setTransportMode(e.target.value as TransportMode)}
              >
                <option value="auto">
                  Auto ({activeKind === 'ws' ? 'Wi-Fi WebSocket' : 'BLE Bluefy / Chrome'})
                </option>
                <option value="ble">BLE (Bluefy / Chrome / Capacitor)</option>
                <option value="ws">Wi-Fi WebSocket (192.168.4.1)</option>
              </select>
            </div>

            <div>
              <div className="card-subtitle">GEA Bus Protocol</div>
              <div className="segmented-control">
                <button
                  type="button"
                  disabled={!linkConnected}
                  className={`seg-btn ${status.mode === 'AUTO' ? 'seg-btn-blue' : ''}`}
                  onClick={() => void sendCmd({ cmd: 'mode', mode: 'auto' })}
                >
                  AUTO
                </button>
                <button
                  type="button"
                  disabled={!linkConnected}
                  className={`seg-btn ${status.mode === 'GEA3' ? 'seg-btn-blue' : ''}`}
                  onClick={() => void sendCmd({ cmd: 'mode', mode: 'gea3' })}
                >
                  GEA3
                </button>
                <button
                  type="button"
                  disabled={!linkConnected}
                  className={`seg-btn ${status.mode === 'GEA2' ? 'seg-btn-blue' : ''}`}
                  onClick={() => void sendCmd({ cmd: 'mode', mode: 'gea2' })}
                >
                  GEA2
                </button>
              </div>
            </div>

            <div>
              <div className="card-subtitle">Target Bus Node (dst)</div>
              <div className="row-wrap">
                {BUS_ADDRESS_PRESETS.map((preset) => (
                  <button
                    key={preset.addr}
                    type="button"
                    title={preset.hint}
                    disabled={!linkConnected || passiveSniffer}
                    className={`btn btn-sm ${
                      status.dst.toUpperCase() === preset.addr.toUpperCase() ? 'btn-primary' : 'btn-ghost'
                    }`}
                    onClick={() => void sendCmd({ cmd: 'addr', dst: preset.addr })}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="kv-list">
              <div className="kv-row">
                <span className="kv-label">Scanner Firmware</span>
                <span className="kv-value mono">{status.ver}</span>
              </div>
              <div className="kv-row">
                <span className="kv-label">Bus Addresses</span>
                <span className="kv-value mono">
                  {status.src} → {status.dst}
                </span>
              </div>
              <div className="kv-row">
                <span className="kv-label">Packets RX / TX</span>
                <span className="kv-value mono">
                  {status.rx} / {status.tx}
                </span>
              </div>
              <div className="kv-row">
                <span className="kv-label">Offline ERD Catalog</span>
                <span className="kv-value">{erdCatalog.meta.total_erds} definitions</span>
              </div>
            </div>

            {!linkConnected && activeKind === 'ble' && (
              <button
                type="button"
                className="btn btn-sm"
                disabled={connecting}
                onClick={() => void handleConnect('ble', { acceptAllDevices: true })}
              >
                Pair BLE (Show All Devices)
              </button>
            )}

            {isServedFromBoard() && (
              <a className="btn btn-sm" href="/ota">
                Wi-Fi OTA Firmware Update (.bin)
              </a>
            )}
          </section>
        )}
      </main>

      <footer className="app-footer">
        SmartHQ Service · mulcmu Rev 2.2 · FW {status.ver}
      </footer>
    </div>
  );
}

export default App;
