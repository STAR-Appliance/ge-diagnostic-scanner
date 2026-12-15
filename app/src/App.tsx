import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  GeBleTransport,
  isServedFromBoard,
  resolveTransportKind,
  type BleConnectOptions,
  type TransportMode,
} from './services/bleTransport';
import { decodeErdPayload, erdCatalog, getErdEntry, normalizeErdId } from './services/erdDecoder';
import {
  buildDiagnosticsErdList,
  classifyApplianceCategory,
  decodeGeSerialDate,
  getApplianceLabelRu,
  getFaultErdsForCategory,
  getLiveSection,
  getPassportErdsForCategory,
  isUserSettingNotFault,
  LIVE_SECTION_LABELS,
  trimTrailingZerosHex,
  type LiveSectionKey,
} from './services/geDiagnostics';
import type { LiveErdRecord, LogMessage, ScannerStatus } from './types/erd';

type TabKey = 'passport' | 'faults' | 'live' | 'scanner';

const SECTION_ORDER: LiveSectionKey[] = ['cycle', 'temp', 'actuators', 'options', 'counters'];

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

export function App(): React.ReactElement {
  const [tab, setTab] = useState<TabKey>('passport');
  const [transportMode, setTransportMode] = useState<TransportMode>('auto');
  const [settingsOpen, setSettingsOpen] = useState(false);

  const [linkConnected, setLinkConnected] = useState(false);
  const [deviceName, setDeviceName] = useState('');
  const [connecting, setConnecting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [status, setStatus] = useState<ScannerStatus>(DEFAULT_STATUS);
  const [liveErds, setLiveErds] = useState<Record<string, LiveErdRecord>>({});
  const [logs, setLogs] = useState<LogMessage[]>([]);

  const [diagRunning, setDiagRunning] = useState(false);
  const [diagDone, setDiagDone] = useState(0);
  const [diagTotal, setDiagTotal] = useState(0);
  const diagCancelRef = useRef(false);

  const [liveSearch, setLiveSearch] = useState('');
  const [onlyNonZeroFaults, setOnlyNonZeroFaults] = useState(false);

  const [manualErd, setManualErd] = useState('0x0001');
  const [manualHex, setManualHex] = useState('01');
  const [scanStart, setScanStart] = useState('0x0000');
  const [scanEnd, setScanEnd] = useState('0x0040');
  const [dstInput, setDstInput] = useState('0xFF');

  const logIdRef = useRef(1);

  const appendLog = (kind: LogMessage['kind'], text: string): void => {
    const id = logIdRef.current++;
    const ts = new Date().toLocaleTimeString();
    setLogs((prev) => [{ id, ts, kind, text }, ...prev].slice(0, 200));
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
            setLiveErds((prev) => ({
              ...prev,
              [erd]: {
                erd,
                src,
                hex,
                decodedSummary: decoded.summary,
                decodedFields: decoded.fields,
                updatedAt: Date.now(),
              },
            }));
            const entry = getErdEntry(erd);
            appendLog(
              t === 'erd' ? 'erd' : 'write_ok',
              `${erd} (${entry?.name ?? 'Unknown'}) = ${decoded.summary} [${hex}]`,
            );
          } else if (t === 'err') {
            appendLog('err', `${String(msg.op ?? 'op')} ${String(msg.erd ?? '')}: ${String(msg.msg ?? 'error')}`);
          } else if (t === 'raw') {
            appendLog(
              'raw',
              `[${String(msg.bus ?? '')}] ${String(msg.src ?? '')} -> ${String(msg.dst ?? '')}: ${String(msg.hex ?? '')}`,
            );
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
          setDstInput(parsed.dst);
        } catch {
          // ignore malformed status
        }
      },
      onDisconnect: () => {
        diagCancelRef.current = true;
        setDiagRunning(false);
        setLinkConnected(false);
        setDeviceName('');
        appendLog('err', 'Соединение со сканером потеряно');
      },
    });
  }

  const sendCmd = async (cmd: Record<string, unknown>): Promise<void> => {
    setErrorMsg('');
    try {
      await transportRef.current!.sendCommand(cmd);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const pollErdListPaced = async (erds: string[], delayMs = 50): Promise<void> => {
    diagCancelRef.current = false;
    setDiagRunning(true);
    setDiagDone(0);
    setDiagTotal(erds.length);
    try {
      for (let i = 0; i < erds.length; i++) {
        if (diagCancelRef.current) break;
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

  const handleConnect = async (overrideMode?: TransportMode, bleOptions?: BleConnectOptions): Promise<void> => {
    const modeToUse = overrideMode ?? transportMode;
    setErrorMsg('');
    setConnecting(true);
    try {
      const name = await transportRef.current!.connect(modeToUse, bleOptions);
      setDeviceName(name);
      setLinkConnected(true);
      appendLog('log', `Подключено к ${name}`);
      // Request status + primary passport identity (Model, Serial, Appliance Type)
      await transportRef.current!.sendCommand({ cmd: 'status' });
      await sleepMs(60);
      await transportRef.current!.sendCommand({ cmd: 'read', erd: '0x0008' });
      await sleepMs(60);
      await transportRef.current!.sendCommand({ cmd: 'read', erd: '0x0001' });
      await sleepMs(60);
      await transportRef.current!.sendCommand({ cmd: 'read', erd: '0x0002' });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setConnecting(false);
    }
  };

  useEffect(() => {
    if (isServedFromBoard() && !linkConnected) {
      void handleConnect('ws');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleDisconnect = async (): Promise<void> => {
    diagCancelRef.current = true;
    setDiagRunning(false);
    await transportRef.current?.disconnect();
    setLinkConnected(false);
    setDeviceName('');
  };

  const modelRec = liveErds['0x0001'];
  const serialRec = liveErds['0x0002'];
  const typeRec = liveErds['0x0008'];

  const applianceCategory = useMemo(
    () => classifyApplianceCategory(typeRec?.hex, typeRec?.decodedSummary),
    [typeRec],
  );
  const serialDom = useMemo(
    () => (serialRec?.decodedSummary ? decodeGeSerialDate(serialRec.decodedSummary) : null),
    [serialRec],
  );

  const handleFullDiagnostics = async (): Promise<void> => {
    const erds = buildDiagnosticsErdList(applianceCategory);
    appendLog(
      'log',
      `Запуск полной диагностики (${getApplianceLabelRu(applianceCategory)}): ${erds.length} ERD`,
    );
    await pollErdListPaced(erds, 50);
  };

  const passportRows = useMemo(() => {
    const ids = getPassportErdsForCategory(applianceCategory);
    return ids.map((id) => ({
      id,
      meta: getErdEntry(id),
      live: liveErds[id],
    }));
  }, [applianceCategory, liveErds]);

  const { realFaults, alertSettings } = useMemo(() => {
    const ids = getFaultErdsForCategory(applianceCategory);
    const faults: Array<{ id: string; meta: ReturnType<typeof getErdEntry>; live: LiveErdRecord | undefined }> = [];
    const alerts: Array<{ id: string; meta: ReturnType<typeof getErdEntry>; live: LiveErdRecord | undefined }> = [];

    for (const id of ids) {
      const meta = getErdEntry(id);
      const live = liveErds[id];
      if (onlyNonZeroFaults && (!live || /^0+$/.test(live.hex))) continue;
      if (isUserSettingNotFault(meta)) {
        alerts.push({ id, meta, live });
      } else {
        faults.push({ id, meta, live });
      }
    }
    return { realFaults: faults, alertSettings: alerts };
  }, [applianceCategory, liveErds, onlyNonZeroFaults]);

  const groupedLive = useMemo(() => {
    const q = liveSearch.trim().toLowerCase();
    const buckets: Record<LiveSectionKey, Array<{ rec: LiveErdRecord; meta: ReturnType<typeof getErdEntry> }>> = {
      cycle: [],
      temp: [],
      actuators: [],
      options: [],
      counters: [],
    };
    for (const rec of Object.values(liveErds)) {
      const meta = getErdEntry(rec.erd);
      if (q) {
        const hay = `${rec.erd} ${meta?.name ?? ''} ${meta?.symbol ?? ''} ${rec.decodedSummary}`.toLowerCase();
        if (!hay.includes(q)) continue;
      }
      buckets[getLiveSection(rec.erd)].push({ rec, meta });
    }
    for (const k of SECTION_ORDER) {
      buckets[k].sort((a, b) => a.rec.erd.localeCompare(b.rec.erd));
    }
    return buckets;
  }, [liveErds, liveSearch]);

  const activeKind = resolveTransportKind(transportMode);
  const diagPercent = diagTotal > 0 ? Math.round((diagDone / diagTotal) * 100) : 0;

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-row">
          <div className="brand">
            <h1>GE SmartHQ Diag</h1>
            <p>
              {transportRef.current.getPlatformLabel(transportMode)} · {erdCatalog.meta.total_erds} ERD
            </p>
          </div>
          <button
            type="button"
            className={`btn btn-compact ${settingsOpen ? 'btn-active' : ''}`}
            onClick={() => setSettingsOpen((v) => !v)}
          >
            Настройки
          </button>
        </div>

        <div className="status-pills">
          <span className={`pill ${linkConnected ? 'pill-ok' : 'pill-err'}`}>
            {linkConnected ? `Связь: ${deviceName}` : 'Не подключено'}
          </span>
          <span className={`pill ${status.connected ? 'pill-ok' : 'pill-warn'}`}>
            Шина: {status.bus !== 'NONE' ? status.bus : status.mode} {status.connected ? 'ONLINE' : 'WAIT'}
          </span>
          <span className="pill">
            Ответов: {Object.keys(liveErds).length}
          </span>
        </div>
      </header>

      {settingsOpen && (
        <section className="settings-drawer" aria-label="Инженерные настройки шины">
          <div className="form-row">
            <select
              className="select input-grow"
              aria-label="Транспорт"
              value={transportMode}
              disabled={linkConnected}
              onChange={(e) => setTransportMode(e.target.value as TransportMode)}
            >
              <option value="auto">
                Транспорт: Авто ({activeKind === 'ws' ? 'Wi-Fi WS' : 'BLE'})
              </option>
              <option value="ble">BLE (Bluefy / Chrome / App)</option>
              <option value="ws">Wi-Fi WebSocket (192.168.4.1)</option>
            </select>
          </div>
          <div className="settings-grid">
            <button
              type="button"
              className={`btn btn-compact ${status.mode === 'AUTO' ? 'btn-active' : ''}`}
              disabled={!linkConnected}
              onClick={() => void sendCmd({ cmd: 'mode', mode: 'auto' })}
            >
              AUTO
            </button>
            <button
              type="button"
              className={`btn btn-compact ${status.mode === 'GEA3' ? 'btn-active' : ''}`}
              disabled={!linkConnected}
              onClick={() => void sendCmd({ cmd: 'mode', mode: 'gea3' })}
            >
              GEA3 (230400)
            </button>
            <button
              type="button"
              className={`btn btn-compact ${status.mode === 'GEA2' ? 'btn-active' : ''}`}
              disabled={!linkConnected}
              onClick={() => void sendCmd({ cmd: 'mode', mode: 'gea2' })}
            >
              GEA2 (19200)
            </button>
            <span className="pill mono">
              {status.src} → {status.dst}
            </span>
            <span className="pill">
              RX {status.rx} / TX {status.tx}
            </span>
          </div>
          {isServedFromBoard() && (
            <a className="btn btn-compact" href="/ota">
              Wi-Fi OTA Обновление (.bin)
            </a>
          )}
        </section>
      )}

      {errorMsg && (
        <section className="error-banner" role="alert">
          {errorMsg}
        </section>
      )}

      <section className="connect-hero">
        {!linkConnected ? (
          <div className="connect-actions">
            <button
              type="button"
              className="btn btn-primary"
              disabled={connecting}
              onClick={() => void handleConnect()}
            >
              {connecting
                ? 'Подключение...'
                : activeKind === 'ws'
                  ? 'Подключиться по Wi-Fi (192.168.4.1)'
                  : 'Подключить BLE (GE-Scanner)'}
            </button>
            {activeKind === 'ble' && (
              <button
                type="button"
                className="btn btn-secondary"
                disabled={connecting}
                onClick={() => void handleConnect('ble', { acceptAllDevices: true })}
              >
                Показать все BLE-устройства (если имя скрыто в iOS)
              </button>
            )}
          </div>
        ) : (
          <div className="connect-actions">
            {!diagRunning ? (
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => void handleFullDiagnostics()}
              >
                Полная диагностика ({getApplianceLabelRu(applianceCategory)})
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-danger"
                onClick={() => {
                  diagCancelRef.current = true;
                }}
              >
                Остановить диагностику ({diagDone} / {diagTotal})
              </button>
            )}

            {diagRunning && (
              <div className="diag-progress">
                <progress className="progress-native" max={Math.max(1, diagTotal)} value={diagDone} />
                <div className="progress-text">
                  <span>Опрос ERD с паузой 50 мс...</span>
                  <span>
                    {diagDone} / {diagTotal} ({diagPercent}%)
                  </span>
                </div>
              </div>
            )}

            <button type="button" className="btn btn-secondary" onClick={() => void handleDisconnect()}>
              Отключить {deviceName}
            </button>
          </div>
        )}
      </section>

      <section className="hero-summary" aria-label="Карточка прибора">
        <div className="hero-summary-header">
          <div>
            <h2 className="hero-model">{modelRec?.decodedSummary || 'Модель не считана'}</h2>
            <p className="hero-subtitle">
              {typeRec ? `${getApplianceLabelRu(applianceCategory)} (${typeRec.decodedSummary})` : 'Тип прибора (0x0008): ожидание'}
            </p>
          </div>
          {linkConnected && (
            <button
              type="button"
              className="btn btn-compact"
              disabled={diagRunning}
              onClick={() => void pollErdListPaced(['0x0008', '0x0001', '0x0002'], 50)}
            >
              Обновить
            </button>
          )}
        </div>

        <div className="hero-meta-grid">
          <div className="mini-stat">
            <div className="mini-stat-label">Серийный номер (0x0002)</div>
            <div className="mini-stat-value mono">{serialRec?.decodedSummary || '—'}</div>
          </div>
          <div className="mini-stat">
            <div className="mini-stat-label">Дата выпуска (DOM) и возраст</div>
            <div className="mini-stat-value">
              {serialDom
                ? `${serialDom.monthName} ${serialDom.year} (${serialDom.ageLabel})`
                : serialRec
                  ? `Код: ${serialRec.decodedSummary.slice(0, 2)}`
                  : '—'}
            </div>
          </div>
        </div>
      </section>

      <nav className="nav-tabs" aria-label="Разделы диагностики">
        <button
          type="button"
          className={`tab-btn ${tab === 'passport' ? 'tab-btn-active' : ''}`}
          onClick={() => setTab('passport')}
        >
          Паспорт
        </button>
        <button
          type="button"
          className={`tab-btn ${tab === 'faults' ? 'tab-btn-active' : ''}`}
          onClick={() => setTab('faults')}
        >
          Ошибки
        </button>
        <button
          type="button"
          className={`tab-btn ${tab === 'live' ? 'tab-btn-active' : ''}`}
          onClick={() => setTab('live')}
        >
          Live ({Object.keys(liveErds).length})
        </button>
        <button
          type="button"
          className={`tab-btn ${tab === 'scanner' ? 'tab-btn-active' : ''}`}
          onClick={() => setTab('scanner')}
        >
          Raw / Лог
        </button>
      </nav>

      <main>
        {tab === 'passport' && (
          <section className="card">
            <div className="topbar-row">
              <h2>Паспорт и версии ПО</h2>
              <button
                type="button"
                className="btn btn-compact btn-primary"
                disabled={!linkConnected || diagRunning}
                onClick={() => void pollErdListPaced(getPassportErdsForCategory(applianceCategory), 50)}
              >
                Опросить
              </button>
            </div>
            <div className="cards-stack">
              {passportRows.map(({ id, meta, live }) => (
                <article key={id} className="param-card">
                  <div className="param-head">
                    <span className="param-name">{meta?.name ?? id}</span>
                    <span className="param-id mono">{id}</span>
                  </div>
                  <div className="param-value">{live ? live.decodedSummary : '—'}</div>
                  <div className="param-meta">
                    <span className="param-hex mono">{live ? `HEX: ${live.hex}` : meta?.desc || 'Не опрошен'}</span>
                  </div>
                </article>
              ))}
            </div>
          </section>
        )}

        {tab === 'faults' && (
          <section className="card">
            <div className="topbar-row">
              <h2>Аварии и коды ошибок</h2>
              <button
                type="button"
                className="btn btn-compact btn-primary"
                disabled={!linkConnected || diagRunning}
                onClick={() =>
                  void pollErdListPaced(
                    getFaultErdsForCategory(applianceCategory),
                    50,
                  )
                }
              >
                Проверить
              </button>
            </div>
            <label className="muted-note">
              <input
                type="checkbox"
                checked={onlyNonZeroFaults}
                onChange={(e) => setOnlyNonZeroFaults(e.target.checked)}
              />{' '}
              Показывать только ненулевые коды
            </label>

            <h3 className="section-heading">Аварии и критические ошибки ({realFaults.length})</h3>
            {realFaults.length === 0 ? (
              <p className="muted-note">Ненулевых ошибок не обнаружено.</p>
            ) : (
              <div className="cards-stack">
                {realFaults.map(({ id, meta, live }) => {
                  const isActive = Boolean(live && !/^0+$/.test(live.hex));
                  return (
                    <article key={id} className={`param-card ${isActive ? 'param-card-fault' : ''}`}>
                      <div className="param-head">
                        <span className="param-name">{meta?.name ?? id}</span>
                        <span className="param-id mono">{id}</span>
                      </div>
                      <div className="param-value">{live ? live.decodedSummary : 'Не опрошен'}</div>
                      <div className="param-meta">
                        <span className="param-hex mono">{live ? `HEX: ${live.hex}` : '—'}</span>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}

            {alertSettings.length > 0 && (
              <>
                <h3 className="section-heading">Пользовательские оповещения / настройки ({alertSettings.length})</h3>
                <div className="cards-stack">
                  {alertSettings.map(({ id, meta, live }) => (
                    <article key={id} className="param-card">
                      <div className="param-head">
                        <span className="param-name">{meta?.name ?? id}</span>
                        <span className="param-id mono">{id}</span>
                      </div>
                      <div className="param-value">{live ? live.decodedSummary : 'Не опрошен'}</div>
                      <div className="param-meta">
                        <span className="param-hex mono">{live ? `HEX: ${live.hex}` : '—'}</span>
                      </div>
                    </article>
                  ))}
                </div>
              </>
            )}
          </section>
        )}

        {tab === 'live' && (
          <section className="card">
            <div className="topbar-row">
              <h2>Live Data (ответившие параметры)</h2>
              <button
                type="button"
                className="btn btn-compact"
                disabled={!linkConnected}
                onClick={() => void sendCmd({ cmd: 'sub' })}
              >
                GEA3 Sub
              </button>
            </div>
            <input
              className="input"
              type="search"
              placeholder="Поиск по ERD или названию..."
              value={liveSearch}
              onChange={(e) => setLiveSearch(e.target.value)}
            />

            {Object.keys(liveErds).length === 0 ? (
              <p className="muted-note">
                Ответов пока нет. Нажмите «Полная диагностика» сверху, чтобы считать все параметры прибора.
              </p>
            ) : (
              SECTION_ORDER.map((sectionKey) => {
                const items = groupedLive[sectionKey];
                if (items.length === 0) return null;
                return (
                  <React.Fragment key={sectionKey}>
                    <h3 className="section-heading">
                      {LIVE_SECTION_LABELS[sectionKey]} ({items.length})
                    </h3>
                    <div className="cards-stack">
                      {items.map(({ rec, meta }) => (
                        <article key={rec.erd} className="param-card">
                          <div className="param-head">
                            <span className="param-name">{meta?.name ?? 'Unknown ERD'}</span>
                            <span className="param-id mono">{rec.erd}</span>
                          </div>
                          <div className="param-value">{rec.decodedSummary}</div>
                          <div className="param-meta">
                            <span className="param-hex mono">HEX: {rec.hex}</span>
                            <button
                              type="button"
                              className="btn btn-compact"
                              disabled={!linkConnected}
                              onClick={() => void sendCmd({ cmd: 'read', erd: rec.erd })}
                            >
                              Обновить
                            </button>
                          </div>
                        </article>
                      ))}
                    </div>
                  </React.Fragment>
                );
              })
            )}
          </section>
        )}

        {tab === 'scanner' && (
          <section className="card">
            <h2>Bus Scanner &amp; Raw ERD</h2>

            <div className="form-row">
              <input
                className="input mono input-grow"
                value={dstInput}
                onChange={(e) => setDstInput(e.target.value)}
                placeholder="Адрес dst (0xFF)"
              />
              <button
                type="button"
                className="btn btn-compact"
                disabled={!linkConnected}
                onClick={() => void sendCmd({ cmd: 'addr', dst: dstInput })}
              >
                Задать dst
              </button>
              <button
                type="button"
                className={`btn btn-compact ${status.sniff ? 'btn-active' : ''}`}
                disabled={!linkConnected}
                onClick={() => void sendCmd({ cmd: 'sniff', on: !status.sniff })}
              >
                {status.sniff ? 'Sniff: ВКЛ' : 'Sniff: ВЫКЛ'}
              </button>
            </div>

            <div className="form-row">
              <input
                className="input mono input-grow"
                aria-label="ERD"
                value={manualErd}
                onChange={(e) => setManualErd(e.target.value)}
                placeholder="0x0001"
              />
              <button
                type="button"
                className="btn btn-primary btn-compact"
                disabled={!linkConnected}
                onClick={() => void sendCmd({ cmd: 'read', erd: manualErd })}
              >
                Read
              </button>
              <input
                className="input mono input-grow"
                aria-label="Hex"
                value={manualHex}
                onChange={(e) => setManualHex(e.target.value)}
                placeholder="01"
              />
              <button
                type="button"
                className="btn btn-danger btn-compact"
                disabled={!linkConnected}
                onClick={() => void sendCmd({ cmd: 'write', erd: manualErd, hex: manualHex })}
              >
                Write
              </button>
            </div>

            <div className="form-row">
              <input
                className="input mono input-grow"
                aria-label="Начало диапазона"
                value={scanStart}
                onChange={(e) => setScanStart(e.target.value)}
                placeholder="0x0000"
              />
              <input
                className="input mono input-grow"
                aria-label="Конец диапазона"
                value={scanEnd}
                onChange={(e) => setScanEnd(e.target.value)}
                placeholder="0x0040"
              />
              <button
                type="button"
                className="btn btn-compact"
                disabled={!linkConnected}
                onClick={() => void sendCmd({ cmd: 'scan', start: scanStart, end: scanEnd })}
              >
                Скан
              </button>
            </div>

            <div className="log-box" aria-live="polite">
              {logs.length === 0 ? (
                <div className="log-line">Журнал событий пуст.</div>
              ) : (
                logs.map((entry) => (
                  <div
                    key={entry.id}
                    className={`log-line ${
                      entry.kind === 'err' ? 'log-err' : entry.kind === 'raw' ? 'log-raw' : ''
                    }`}
                  >
                    [{entry.ts}] {entry.text}
                  </div>
                ))
              )}
            </div>
          </section>
        )}
      </main>

      <footer className="app-footer">
        mulcmu Rev 2.2 · FW {status.ver} · Bluefy BLE / Wi-Fi Offline
      </footer>
    </div>
  );
}

export default App;
