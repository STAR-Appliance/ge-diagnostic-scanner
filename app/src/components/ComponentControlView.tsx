import React, { useMemo, useState } from 'react';
import {
  getComponentsForCategory,
  isOptionActiveForCard,
  isServiceModeActive,
  isUiLocked,
  type ComponentCardSpec,
} from '../services/componentProfiles';
import { getErdEntry } from '../services/erdDecoder';
import {
  getApplianceLabelEn,
  getCatalogWritableErds,
  type ApplianceCategory,
} from '../services/geDiagnostics';
import type { LiveErdRecord } from '../types/erd';
import { IosSwitch } from './IosSwitch';

export interface WriteRequestPayload {
  erd: string;
  hex: string;
  label: string;
  readAfter: string[];
  forceConfirm?: boolean;
}

interface ComponentControlViewProps {
  applianceCategory: ApplianceCategory;
  linkConnected: boolean;
  diagRunning: boolean;
  liveErds: Record<string, LiveErdRecord>;
  showTechHex: boolean;
  confirmWrites: boolean;
  pendingWrite: WriteRequestPayload | null;
  onToggleConfirmWrites: () => void;
  onRequestWrite: (req: WriteRequestPayload) => void;
  onConfirmWrite: (req: WriteRequestPayload) => void;
  onCancelWrite: () => void;
  onReadErds: (erds: string[], label: string) => void;
}

export function ComponentControlView({
  applianceCategory,
  linkConnected,
  diagRunning,
  liveErds,
  showTechHex,
  confirmWrites,
  pendingWrite,
  onToggleConfirmWrites,
  onRequestWrite,
  onConfirmWrite,
  onCancelWrite,
  onReadErds,
}: ComponentControlViewProps): React.ReactElement {
  const [showAdvancedRw, setShowAdvancedRw] = useState(false);
  const [rwSearch, setRwSearch] = useState('');
  const [customHexMap, setCustomHexMap] = useState<Record<string, string>>({});

  const serviceModeOn = isServiceModeActive(liveErds);
  const uiLocked = isUiLocked(liveErds);
  const cards = useMemo(() => getComponentsForCategory(applianceCategory), [applianceCategory]);

  const advancedRwList = useMemo(() => {
    if (!showAdvancedRw) return [];
    const q = rwSearch.trim().toLowerCase();
    return getCatalogWritableErds(applianceCategory)
      .filter((entry) => !q || `${entry.id} ${entry.name}`.toLowerCase().includes(q))
      .sort((a, b) => {
        const aLive = liveErds[a.id] ? 0 : 1;
        const bLive = liveErds[b.id] ? 0 : 1;
        if (aLive !== bLive) return aLive - bLive;
        return Number.parseInt(a.id, 16) - Number.parseInt(b.id, 16);
      })
      .slice(0, 35);
  }, [applianceCategory, liveErds, rwSearch, showAdvancedRw]);

  const getFeedbackBadge = (card: ComponentCardSpec): string => {
    for (const id of card.feedbackErds) {
      const rec = liveErds[id];
      if (!rec) continue;
      const low = rec.decodedSummary.toLowerCase();
      if (low.includes('request processed') || low.includes('not applicable')) continue;
      return rec.decodedSummary;
    }
    return 'Standby';
  };

  return (
    <div className="stack-list">
      {/* Sticky Service Mode Control Banner */}
      <section className={`oled-card ${serviceModeOn ? 'oled-card-service' : ''}`} aria-label="Service Mode Control">
        <div className="row-between">
          <div>
            <h2 className="card-title-primary">
              {serviceModeOn ? 'Service Mode ON' : 'Consumer Mode'}
            </h2>
            <p className="card-subtitle">
              {serviceModeOn
                ? 'Плата в сервисном режиме — доступны прямые тесты узлов'
                : 'Переключите для активации сервисного режима платы'}
              {showTechHex ? ' · 0x0036 / 0x200E' : ''}
            </p>
          </div>
          <IosSwitch
            checked={serviceModeOn}
            disabled={!linkConnected}
            tone="amber"
            label="Service Mode"
            onToggle={() =>
              onRequestWrite({
                erd: '0x0036',
                hex: serviceModeOn ? '00' : '01',
                label: serviceModeOn ? 'Exit Service Mode' : 'Enter Service Mode',
                readAfter: ['0x0036', '0x200E'],
              })
            }
          />
        </div>

        <div className="row-wrap">
          <button
            type="button"
            className={`btn btn-sm ${uiLocked ? 'btn-amber' : ''}`}
            disabled={!linkConnected}
            onClick={() =>
              onRequestWrite({
                erd: '0x0004',
                hex: uiLocked ? '01' : '02',
                label: uiLocked ? 'UI Unlock' : 'UI Lock',
                readAfter: ['0x0004', '0x2083'],
              })
            }
          >
            {uiLocked ? 'UI Locked · Unlock' : 'UI Lock'}
          </button>

          <button
            type="button"
            className="btn btn-sm btn-ghost"
            disabled={!linkConnected}
            onClick={() =>
              onRequestWrite({
                erd: '0x0036',
                hex: '00',
                label: 'Exit Service Mode',
                readAfter: ['0x0036', '0x200E'],
              })
            }
          >
            Exit Service Mode
          </button>

          <button
            type="button"
            className="btn btn-sm btn-danger"
            disabled={!linkConnected}
            onClick={() =>
              onRequestWrite({
                erd: '0x0032',
                hex: '01',
                label: 'Reset Control Board (1s)',
                readAfter: ['0x0001'],
                forceConfirm: true,
              })
            }
          >
            Reset Board
          </button>
        </div>

        <div className="row-between">
          <span className="card-subtitle">
            Профиль: {getApplianceLabelEn(applianceCategory)} · Подтверждение Write
          </span>
          <IosSwitch
            checked={confirmWrites}
            tone="blue"
            label="Подтверждать Write"
            onToggle={onToggleConfirmWrites}
          />
        </div>
      </section>

      {pendingWrite && (
        <section className="confirm-banner" role="alertdialog" aria-label="Подтверждение отправки команды">
          <div className="confirm-title">Подтвердить команду: {pendingWrite.label}?</div>
          {showTechHex && (
            <div className="tech-meta">
              WRITE {pendingWrite.erd} = 0x{pendingWrite.hex}
            </div>
          )}
          <div className="row-wrap">
            <button
              type="button"
              className="btn btn-sm btn-danger"
              disabled={!linkConnected}
              onClick={() => onConfirmWrite(pendingWrite)}
            >
              Отправить
            </button>
            <button type="button" className="btn btn-sm" onClick={onCancelWrite}>
              Отмена
            </button>
          </div>
        </section>
      )}

      <p className="section-label">
        Component Tests ({getApplianceLabelEn(applianceCategory)})
      </p>

      {cards.map((card) => {
        const statusText = getFeedbackBadge(card);
        const isActiveOn =
          statusText.toLowerCase().includes('on') ||
          statusText.toLowerCase().includes('enabled') ||
          statusText.toLowerCase().includes('active') ||
          statusText.toLowerCase().includes('locked') ||
          statusText.toLowerCase().includes('high') ||
          statusText.toLowerCase().includes('medium') ||
          statusText.toLowerCase().includes('low');

        return (
          <article key={card.id} className="oled-card">
            <div className="row-between">
              <div>
                <h3 className="card-title-primary">{card.title}</h3>
                <p className="card-subtitle">{card.subtitle}</p>
              </div>
              <div className="row-wrap">
                {card.isProbe && <span className="pill-tag pill-amber">Service Mode / Probe</span>}
                <span className={`pill-tag ${isActiveOn ? 'pill-green' : ''}`}>{statusText}</span>
              </div>
            </div>

            {card.metricErds && card.metricErds.length > 0 && (
              <div className="metric-strip">
                {card.metricErds.map((m) => {
                  const rec = liveErds[m.erd];
                  return (
                    <div key={m.erd} className="metric-chip">
                      <div className="metric-chip-label">
                        {m.label}
                        {showTechHex ? ` (${m.erd})` : ''}
                      </div>
                      <div className="metric-chip-val">
                        {rec ? rec.decodedSummary : '—'}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {card.controlType === 'toggle' || card.controlType === 'segmented' ? (
              <div className="segmented-control" role="group" aria-label={card.title}>
                {card.options.map((opt) => {
                  const active = isOptionActiveForCard(opt, card, liveErds);
                  const isOffLabel = opt.label.toLowerCase() === 'off';
                  const activeCls = active
                    ? isOffLabel
                      ? 'seg-btn-active-off'
                      : 'seg-btn-active'
                    : '';
                  return (
                    <button
                      key={`${card.id}-${opt.label}-${opt.hex}`}
                      type="button"
                      disabled={!linkConnected}
                      className={`seg-btn ${activeCls}`}
                      onClick={() =>
                        onRequestWrite({
                          erd: opt.erd,
                          hex: opt.hex,
                          label: `${card.title}: ${opt.label}`,
                          readAfter: card.feedbackErds,
                          forceConfirm: opt.dangerous,
                        })
                      }
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="row-wrap">
                {card.options.map((opt) => (
                  <button
                    key={`${card.id}-${opt.label}-${opt.hex}`}
                    type="button"
                    disabled={!linkConnected}
                    className={`btn btn-sm ${
                      opt.variant === 'danger'
                        ? 'btn-danger'
                        : opt.variant === 'primary'
                          ? 'btn-primary'
                          : ''
                    }`}
                    onClick={() =>
                      onRequestWrite({
                        erd: opt.erd,
                        hex: opt.hex,
                        label: `${card.title}: ${opt.label}`,
                        readAfter: card.feedbackErds,
                        forceConfirm: opt.dangerous,
                      })
                    }
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            )}

            {card.fallbackOptions && card.fallbackOptions.length > 0 && (
              <div className="row-wrap">
                {card.fallbackOptions.map((fb) => (
                  <button
                    key={`${card.id}-fb-${fb.erd}-${fb.hex}`}
                    type="button"
                    disabled={!linkConnected}
                    className="btn btn-sm btn-ghost"
                    onClick={() =>
                      onRequestWrite({
                        erd: fb.erd,
                        hex: fb.hex,
                        label: `${card.title}: ${fb.label}`,
                        readAfter: card.feedbackErds,
                      })
                    }
                  >
                    {fb.label}
                  </button>
                ))}
              </div>
            )}

            <div className="row-between">
              <span className="tech-meta">
                {showTechHex
                  ? `Feedback: ${card.feedbackErds.join(', ')}`
                  : 'Автопроверка состояния после команды'}
              </span>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                disabled={!linkConnected || diagRunning}
                onClick={() => onReadErds(card.feedbackErds, card.title)}
              >
                Read
              </button>
            </div>
          </article>
        );
      })}

      {/* Collapsible Catalog RW Registers */}
      <section className="oled-card">
        <div className="row-between">
          <div>
            <h3 className="card-title-primary">Extended Writable Registers</h3>
            <p className="card-subtitle">Дополнительные RW-регистры словаря для данного прибора</p>
          </div>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setShowAdvancedRw((v) => !v)}
          >
            {showAdvancedRw ? 'Скрыть' : 'Показать'}
          </button>
        </div>

        {showAdvancedRw && (
          <div className="stack-list">
            <input
              className="input"
              type="search"
              placeholder="Поиск по названию или ERD..."
              value={rwSearch}
              onChange={(e) => setRwSearch(e.target.value)}
            />
            {advancedRwList.map((entry) => {
              const live = liveErds[entry.id];
              const enumField = entry.fields.find((f) => f.type === 'enum' && f.values);
              const hexDraft = customHexMap[entry.id] ?? (live?.hex || '01');
              const meta = getErdEntry(entry.id);
              return (
                <article key={entry.id} className="oled-card oled-card-elevated">
                  <div className="row-between">
                    <span className="card-title-primary">{entry.name}</span>
                    {showTechHex && <span className="pill-tag mono">{entry.id}</span>}
                  </div>
                  <div className="card-subtitle">
                    Текущее: {live ? live.decodedSummary : 'Не считано'}
                    {showTechHex && live ? ` · HEX ${live.hex}` : ''}
                  </div>
                  {enumField?.values ? (
                    <div className="row-wrap">
                      {Object.entries(enumField.values)
                        .filter(([k, lbl]) => {
                          const num = Number.parseInt(k, 10);
                          return !Number.isNaN(num) && Boolean(lbl) && num !== 255;
                        })
                        .slice(0, 5)
                        .map(([valKey, valLabel]) => {
                          const byteHex = Number.parseInt(valKey, 10).toString(16).toUpperCase().padStart(2, '0');
                          return (
                            <button
                              key={valKey}
                              type="button"
                              className="btn btn-sm"
                              disabled={!linkConnected}
                              onClick={() =>
                                onRequestWrite({
                                  erd: entry.id,
                                  hex: byteHex,
                                  label: `${meta?.name ?? entry.id}: ${valLabel}`,
                                  readAfter: [entry.id],
                                })
                              }
                            >
                              {valLabel}
                            </button>
                          );
                        })}
                    </div>
                  ) : (
                    <div className="row-wrap">
                      <input
                        className="input mono input-grow"
                        aria-label={`Hex ${entry.id}`}
                        value={hexDraft}
                        onChange={(e) =>
                          setCustomHexMap((prev) => ({ ...prev, [entry.id]: e.target.value }))
                        }
                      />
                      <button
                        type="button"
                        className="btn btn-sm btn-amber"
                        disabled={!linkConnected}
                        onClick={() =>
                          onRequestWrite({
                            erd: entry.id,
                            hex: hexDraft,
                            label: entry.name,
                            readAfter: [entry.id],
                          })
                        }
                      >
                        Write
                      </button>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
