import React, { useMemo, useState } from 'react';
import { getErdEntry } from '../services/erdDecoder';
import { BUS_ADDRESS_PRESETS } from '../services/geDiagnostics';
import type { LiveErdRecord, LogMessage, ScannerStatus } from '../types/erd';
import { IosSwitch } from './IosSwitch';

export interface SnifferEntry {
  id: number;
  line: string;
  cmdByte: string;
  dedupKey: string;
  isWrite: boolean;
}

interface RawSnifferViewProps {
  linkConnected: boolean;
  passiveSniffer: boolean;
  snifferRecording: boolean;
  snifferEntries: SnifferEntry[];
  diagRunning: boolean;
  diagDone: number;
  diagTotal: number;
  status: ScannerStatus;
  liveErds: Record<string, LiveErdRecord>;
  logs: LogMessage[];
  onTogglePassiveSniffer: () => void;
  onStartSnifferRec: () => void;
  onStopSnifferRec: () => void;
  onClearSnifferRec: () => void;
  onCopySnifferLog: (lines: string[]) => void;
  onDownloadSnifferTxt: (lines: string[]) => void;
  onSendCmd: (cmd: Record<string, unknown>) => void;
  onDeepDiscovery: () => void;
  onStopDiag: () => void;
  onDownloadDump: (fmt: 'json' | 'txt') => void;
}

export function RawSnifferView({
  linkConnected,
  passiveSniffer,
  snifferRecording,
  snifferEntries,
  diagRunning,
  diagDone,
  diagTotal,
  status,
  liveErds,
  logs,
  onTogglePassiveSniffer,
  onStartSnifferRec,
  onStopSnifferRec,
  onClearSnifferRec,
  onCopySnifferLog,
  onDownloadSnifferTxt,
  onSendCmd,
  onDeepDiscovery,
  onStopDiag,
  onDownloadDump,
}: RawSnifferViewProps): React.ReactElement {
  const [dstInput, setDstInput] = useState(status.dst || '0xFF');
  const [manualErd, setManualErd] = useState('0x0001');
  const [manualHex, setManualHex] = useState('01');
  const [scanStart, setScanStart] = useState('0x0000');
  const [scanEnd, setScanEnd] = useState('0x0040');
  const [erdFilter, setErdFilter] = useState('');

  const [onlyWriteFilter, setOnlyWriteFilter] = useState(false);
  const [collapseRepeats, setCollapseRepeats] = useState(true);

  const txBlocked = !linkConnected || passiveSniffer;

  // Apply non-destructive filters on the 5000-line chronological ring buffer
  const filteredSnifferLines = useMemo(() => {
    const base = onlyWriteFilter
      ? snifferEntries.filter((e) => e.isWrite)
      : snifferEntries;

    if (!collapseRepeats) {
      return base.map((e) => e.line);
    }

    const collapsed: string[] = [];
    let prevKey = '';
    let repeatCount = 0;

    for (const item of base) {
      if (item.dedupKey === prevKey && collapsed.length > 0) {
        repeatCount++;
        const lastIdx = collapsed.length - 1;
        collapsed[lastIdx] = `${collapsed[lastIdx].replace(/ \(×\d+\)$/, '')} (×${repeatCount})`;
      } else {
        prevKey = item.dedupKey;
        repeatCount = 1;
        collapsed.push(item.line);
      }
    }
    return collapsed;
  }, [collapseRepeats, onlyWriteFilter, snifferEntries]);

  // Display newest entries at top of the log box while exporting chronological order
  const displaySnifferLines = useMemo(
    () => [...filteredSnifferLines].reverse().slice(0, 200),
    [filteredSnifferLines],
  );

  const respondedList = useMemo(() => {
    const q = erdFilter.trim().toLowerCase();
    return Object.values(liveErds)
      .filter((rec) => {
        if (!q) return true;
        const meta = getErdEntry(rec.erd);
        return `${rec.erd} ${meta?.name ?? 'Unknown'} ${rec.decodedSummary} ${rec.hex}`
          .toLowerCase()
          .includes(q);
      })
      .sort((a, b) => Number.parseInt(a.erd, 16) - Number.parseInt(b.erd, 16));
  }, [erdFilter, liveErds]);

  const unknownCount = useMemo(
    () => Object.keys(liveErds).filter((id) => !getErdEntry(id)).length,
    [liveErds],
  );

  return (
    <div className="stack-list">
      {/* Passive Sniffer (Listen-Only for Y-splitter, 5000-line ring buffer) */}
      <section
        className={`oled-card ${passiveSniffer ? 'oled-card-service' : ''}`}
        aria-label="Passive Sniffer Listen-Only"
      >
        <div className="row-between">
          <div>
            <h2 className="card-title-primary">Passive Sniffer (тихий режим для Y-сплиттера)</h2>
            <p className="card-subtitle">
              {passiveSniffer
                ? `Listen-Only активен · кольцевой буфер ${snifferEntries.length} / 5000`
                : 'Останавливает все запросы и пишет входящие RX-кадры (буфер 5000 строк)'}
            </p>
          </div>
          <IosSwitch
            checked={passiveSniffer}
            tone="amber"
            label="Passive Sniffer Listen-Only"
            onToggle={onTogglePassiveSniffer}
          />
        </div>

        {/* Sniffer Filter Toggles */}
        <div className="row-wrap">
          <button
            type="button"
            className={`btn btn-sm ${onlyWriteFilter ? 'btn-amber' : 'btn-ghost'}`}
            onClick={() => setOnlyWriteFilter((v) => !v)}
          >
            Только Write (0xA2){onlyWriteFilter ? ' ✓' : ''}
          </button>
          <button
            type="button"
            className={`btn btn-sm ${collapseRepeats ? 'btn-primary' : 'btn-ghost'}`}
            onClick={() => setCollapseRepeats((v) => !v)}
          >
            Скрывать повторы (x3){collapseRepeats ? ' ✓' : ''}
          </button>
        </div>

        <div className="row-wrap">
          {!snifferRecording ? (
            <button type="button" className="btn btn-sm btn-green" onClick={onStartSnifferRec}>
              Старт записи
            </button>
          ) : (
            <button type="button" className="btn btn-sm btn-danger" onClick={onStopSnifferRec}>
              Стоп ({snifferEntries.length})
            </button>
          )}

          <button
            type="button"
            className="btn btn-sm btn-primary"
            disabled={filteredSnifferLines.length === 0}
            onClick={() => onCopySnifferLog(filteredSnifferLines)}
          >
            Скопировать лог ({filteredSnifferLines.length})
          </button>

          <button
            type="button"
            className="btn btn-sm"
            disabled={filteredSnifferLines.length === 0}
            onClick={() => onDownloadSnifferTxt(filteredSnifferLines)}
          >
            Скачать .txt
          </button>

          {snifferEntries.length > 0 && (
            <button type="button" className="btn btn-sm btn-ghost" onClick={onClearSnifferRec}>
              Очистить
            </button>
          )}
        </div>

        <div className="log-box" aria-live="polite">
          {displaySnifferLines.length === 0 ? (
            <div className="log-line">
              {snifferRecording
                ? onlyWriteFilter
                  ? 'Запись активна — ожидание Write-команд (0xA2 / 0xF1)...'
                  : 'Запись активна — ожидание входящих RX-кадров с шины...'
                : 'Нажмите «Старт записи» и включите Passive Sniffer для захвата кадров с Y-сплиттера.'}
            </div>
          ) : (
            displaySnifferLines.map((line, idx) => (
              <div key={`${idx}-${line.slice(0, 20)}`} className="log-line log-raw">
                {line}
              </div>
            ))
          )}
        </div>
      </section>

      <section className="oled-card">
        <div className="row-between">
          <div>
            <h2 className="card-title-primary">Discovery &amp; Export</h2>
            <p className="card-subtitle">
              0x0000–0x01FF, 0x2000–0x24FF, 0xF000–0xF200 (вкл. Unknown ERD)
            </p>
          </div>
          <span className="pill-tag">
            {Object.keys(liveErds).length} ({unknownCount} unk)
          </span>
        </div>

        <div className="row-wrap">
          {!diagRunning ? (
            <button
              type="button"
              className="btn btn-sm btn-primary"
              disabled={txBlocked}
              onClick={onDeepDiscovery}
            >
              Глубокий поиск ERD (2305)
            </button>
          ) : (
            <button type="button" className="btn btn-sm btn-danger" onClick={onStopDiag}>
              Стоп ({diagDone} / {diagTotal})
            </button>
          )}
          <button
            type="button"
            className="btn btn-sm"
            disabled={Object.keys(liveErds).length === 0}
            onClick={() => onDownloadDump('json')}
          >
            Dump JSON
          </button>
          <button
            type="button"
            className="btn btn-sm"
            disabled={Object.keys(liveErds).length === 0}
            onClick={() => onDownloadDump('txt')}
          >
            Dump TXT
          </button>
        </div>
      </section>

      <section className="oled-card">
        <h3 className="card-title-primary">Manual Bus Read / Write</h3>

        <div className="row-wrap">
          <input
            id="raw-dst-input"
            name="dstInput"
            className="input mono input-grow"
            aria-label="Адрес dst"
            value={dstInput}
            onChange={(e) => setDstInput(e.target.value)}
            placeholder="0xFF"
          />
          <button
            type="button"
            className="btn btn-sm"
            disabled={txBlocked}
            onClick={() => onSendCmd({ cmd: 'addr', dst: dstInput })}
          >
            Set dst
          </button>
          <button
            type="button"
            className={`btn btn-sm ${status.sniff ? 'btn-amber' : ''}`}
            disabled={!linkConnected}
            onClick={() => onSendCmd({ cmd: 'sniff', on: !status.sniff })}
          >
            {status.sniff ? 'HW Sniff ON' : 'HW Sniff OFF'}
          </button>
        </div>

        <div className="row-wrap" aria-label="Быстрый выбор адреса шины">
          {BUS_ADDRESS_PRESETS.map((preset) => (
            <button
              key={preset.addr}
              type="button"
              title={preset.hint}
              disabled={txBlocked}
              className={`btn btn-sm ${status.dst.toUpperCase() === preset.addr.toUpperCase() ? 'btn-primary' : 'btn-ghost'}`}
              onClick={() => {
                setDstInput(preset.addr);
                onSendCmd({ cmd: 'addr', dst: preset.addr });
              }}
            >
              {preset.label}
            </button>
          ))}
        </div>

        <div className="row-wrap">
          <input
            id="raw-erd-input"
            name="manualErd"
            className="input mono input-grow"
            aria-label="ERD"
            value={manualErd}
            onChange={(e) => setManualErd(e.target.value)}
            placeholder="0xF011"
          />
          <button
            type="button"
            className="btn btn-sm btn-primary"
            disabled={txBlocked}
            onClick={() => onSendCmd({ cmd: 'read', erd: manualErd })}
          >
            Read
          </button>
          <input
            id="raw-hex-input"
            name="manualHex"
            className="input mono input-grow"
            aria-label="HEX payload"
            value={manualHex}
            onChange={(e) => setManualHex(e.target.value)}
            placeholder="04 02 00 00 00"
          />
          <button
            type="button"
            className="btn btn-sm btn-danger"
            disabled={txBlocked}
            onClick={() => onSendCmd({ cmd: 'write', erd: manualErd, hex: manualHex })}
          >
            Write
          </button>
        </div>

        <div className="row-wrap">
          <input
            id="raw-scan-start"
            name="scanStart"
            className="input mono input-grow"
            aria-label="Начало скана"
            value={scanStart}
            onChange={(e) => setScanStart(e.target.value)}
            placeholder="0x0000"
          />
          <input
            id="raw-scan-end"
            name="scanEnd"
            className="input mono input-grow"
            aria-label="Конец скана"
            value={scanEnd}
            onChange={(e) => setScanEnd(e.target.value)}
            placeholder="0x0040"
          />
          <button
            type="button"
            className="btn btn-sm"
            disabled={txBlocked}
            onClick={() => onSendCmd({ cmd: 'scan', start: scanStart, end: scanEnd })}
          >
            HW Scan
          </button>
        </div>
      </section>

      <section className="oled-card">
        <div className="row-between">
          <h3 className="card-title-primary">All Responded ERDs ({respondedList.length})</h3>
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            disabled={txBlocked}
            onClick={() => onSendCmd({ cmd: 'sub' })}
          >
            GEA3 Sub
          </button>
        </div>
        <input
          id="raw-erd-filter"
          name="erdFilter"
          className="input"
          type="search"
          placeholder="Поиск по ERD, имени или HEX..."
          value={erdFilter}
          onChange={(e) => setErdFilter(e.target.value)}
        />
        {respondedList.length === 0 ? (
          <p className="card-subtitle">Ответивших регистров пока нет.</p>
        ) : (
          <div className="stack-list">
            {respondedList.map((rec) => {
              const meta = getErdEntry(rec.erd);
              return (
                <article key={rec.erd} className="oled-card oled-card-elevated">
                  <div className="row-between">
                    <span className="card-title-primary">{meta?.name ?? 'Unknown ERD'}</span>
                    <span className="pill-tag mono">{rec.erd}</span>
                  </div>
                  <div className="sensor-val">{rec.decodedSummary}</div>
                  <div className="row-between">
                    <span className="tech-meta">HEX: {rec.rawHex || rec.hex} · src {rec.src || '—'}</span>
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      disabled={txBlocked}
                      onClick={() => onSendCmd({ cmd: 'read', erd: rec.erd })}
                    >
                      Read
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      <section className="oled-card">
        <h3 className="card-title-primary">Bus Event Log ({logs.length})</h3>
        <div className="log-box" aria-live="polite">
          {logs.length === 0 ? (
            <div className="log-line">Журнал событий пуст.</div>
          ) : (
            logs.map((entry) => (
              <div
                key={entry.id}
                className={`log-line ${
                  entry.kind === 'err'
                    ? 'log-err'
                    : entry.kind === 'raw'
                      ? 'log-raw'
                      : entry.kind === 'write_ok'
                        ? 'log-ok'
                        : ''
                }`}
              >
                [{entry.ts}] {entry.text}
              </div>
            ))
          )}
        </div>
      </section>
    </div>
  );
}
