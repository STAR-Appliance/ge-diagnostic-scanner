import React, { useMemo, useState } from 'react';
import {
  getComponentsForCategory,
  getConsumerControlsForCategory,
  isOptionActiveForCard,
  isServiceModeActive,
  isUiLocked,
  SERVICE_MODE_ENTER_STEPS,
  SERVICE_MODE_EXIT_STEPS,
  type ComponentCardSpec,
  type DryerFuelType,
  type ServiceRelayKey,
  type WriteStep,
} from '../services/componentProfiles';
import { getErdEntry } from '../services/erdDecoder';
import {
  getApplianceLabelEn,
  getCatalogWritableErds,
  SERVICE_MODE_TELEMETRY_ERDS,
  type ApplianceCategory,
} from '../services/geDiagnostics';
import type { LiveErdRecord } from '../types/erd';
import { IosSwitch } from './IosSwitch';

export interface WriteRequestPayload {
  label: string;
  steps: WriteStep[];
  readAfter: string[];
  forceConfirm?: boolean;
  relayUpdate?: { relay: ServiceRelayKey | 'all_off'; on: boolean };
}

interface ComponentControlViewProps {
  applianceCategory: ApplianceCategory;
  dryerFuel: DryerFuelType;
  dryerFuelAutoDetected: boolean;
  onSelectDryerFuel: (fuel: DryerFuelType) => void;
  linkConnected: boolean;
  passiveSniffer: boolean;
  diagRunning: boolean;
  liveErds: Record<string, LiveErdRecord>;
  activeRelays: Record<ServiceRelayKey, boolean>;
  showTechHex: boolean;
  pendingWrite: WriteRequestPayload | null;
  onRequestWrite: (req: WriteRequestPayload) => void;
  onConfirmWrite: (req: WriteRequestPayload) => void;
  onCancelWrite: () => void;
  onReadErds: (erds: string[], label: string) => void;
  onOpenSniffer: () => void;
}

export function ComponentControlView({
  applianceCategory,
  dryerFuel,
  dryerFuelAutoDetected,
  onSelectDryerFuel,
  linkConnected,
  passiveSniffer,
  diagRunning,
  liveErds,
  activeRelays,
  showTechHex,
  pendingWrite,
  onRequestWrite,
  onConfirmWrite,
  onCancelWrite,
  onReadErds,
  onOpenSniffer,
}: ComponentControlViewProps): React.ReactElement {
  const [showConsumerSection, setShowConsumerSection] = useState(true);
  const [showAdvancedRw, setShowAdvancedRw] = useState(false);
  const [rwSearch, setRwSearch] = useState('');
  const [customHexMap, setCustomHexMap] = useState<Record<string, string>>({});

  const serviceModeOn = isServiceModeActive(liveErds);
  const uiLocked = isUiLocked(liveErds);
  const txBlocked = !linkConnected || passiveSniffer;
  const isDryer = applianceCategory === 'dryer' || applianceCategory === 'other';

  const serviceCards = useMemo(
    () => getComponentsForCategory(applianceCategory, dryerFuel),
    [applianceCategory, dryerFuel],
  );
  const consumerCards = useMemo(
    () => getConsumerControlsForCategory(applianceCategory),
    [applianceCategory],
  );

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
    if (card.relayKey) {
      return activeRelays[card.relayKey] ? 'ON' : 'OFF';
    }
    for (const id of card.feedbackErds) {
      const rec = liveErds[id];
      if (!rec) continue;
      const low = rec.decodedSummary.toLowerCase();
      if (low.includes('request processed') || low.includes('not applicable')) continue;
      return rec.decodedSummary;
    }
    return 'Standby';
  };

  const renderControlCard = (card: ComponentCardSpec): React.ReactElement => {
    if (card.controlType === 'pending_probe') {
      return (
        <article key={card.id} className="oled-card">
          <div className="row-between">
            <div>
              <h3 className="card-title-primary">{card.title}</h3>
              <p className="card-subtitle">{card.subtitle}</p>
            </div>
            <span className="pill-tag pill-amber">Sniffer ERD</span>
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
                    <div className="metric-chip-val">{rec ? rec.decodedSummary : '—'}</div>
                  </div>
                );
              })}
            </div>
          )}

          <div className="row-between">
            <span className="card-subtitle">Ожидает сервисный ERD (захват через Sniffer)</span>
            <div className="row-wrap">
              <button
                type="button"
                className="btn btn-sm btn-amber"
                disabled={txBlocked || diagRunning}
                onClick={() => onReadErds(card.probeErds ?? card.feedbackErds, `Probe ${card.title}`)}
              >
                Probe
              </button>
              <button type="button" className="btn btn-sm btn-ghost" onClick={onOpenSniffer}>
                Sniffer
              </button>
            </div>
          </div>
        </article>
      );
    }

    const statusText = getFeedbackBadge(card);
    const isActiveOn =
      (card.relayKey ? activeRelays[card.relayKey] : false) ||
      statusText.toLowerCase() === 'on' ||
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
            <p className="card-subtitle">
              {card.dynamicDrumLight
                ? serviceModeOn
                  ? 'Сервисный режим: прямая запись состояния подсветки'
                  : 'Обычный режим: запрос подсветки с проверкой состояния'
                : card.subtitle}
            </p>
          </div>
          <span className={`pill-tag ${isActiveOn ? 'pill-green' : ''}`}>{statusText}</span>
        </div>

        {card.hintBanner && (
          <div className="hint-callout" role="note">
            {card.hintBanner}
          </div>
        )}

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
                    {showTechHex && rec ? ` [${rec.rawHex || rec.hex}]` : ''}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {card.controlType === 'toggle' || card.controlType === 'segmented' ? (
          <div className="segmented-control" role="group" aria-label={card.title}>
            {card.options.map((opt) => {
              const active = isOptionActiveForCard(opt, card, liveErds, activeRelays);
              const isOffLabel = opt.label.toLowerCase() === 'off';
              const activeCls = active
                ? isOffLabel
                  ? 'seg-btn-active-off'
                  : 'seg-btn-active'
                : '';
              const resolvedSteps: WriteStep[] = opt.steps
                ? opt.steps
                : [
                    {
                      erd: card.dynamicDrumLight ? (serviceModeOn ? '0x217C' : '0x217D') : opt.erd,
                      hex: opt.hex,
                    },
                  ];
              return (
                <button
                  key={`${card.id}-${opt.label}-${opt.hex}`}
                  type="button"
                  disabled={txBlocked}
                  className={`seg-btn ${activeCls}`}
                  onClick={() =>
                    onRequestWrite({
                      label: `${card.title}: ${opt.label}`,
                      steps: resolvedSteps,
                      readAfter: card.dynamicDrumLight ? ['0x217C', '0x217D'] : card.feedbackErds,
                      forceConfirm: opt.dangerous,
                      relayUpdate: opt.relayUpdate,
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
                disabled={txBlocked}
                className={`btn btn-sm ${
                  opt.variant === 'danger'
                    ? 'btn-danger'
                    : opt.variant === 'primary'
                      ? 'btn-primary'
                      : ''
                }`}
                onClick={() =>
                  onRequestWrite({
                    label: `${card.title}: ${opt.label}`,
                    steps: opt.steps ?? [{ erd: opt.erd, hex: opt.hex }],
                    readAfter: card.feedbackErds,
                    forceConfirm: opt.dangerous,
                    relayUpdate: opt.relayUpdate,
                  })
                }
              >
                {opt.label}
              </button>
            ))}
          </div>
        )}

        {showTechHex && (
          <div className="row-between">
            <span className="tech-meta">
              {card.dynamicDrumLight
                ? `Target: ${serviceModeOn ? '0x217C' : '0x217D'} · Verify: 0x217C`
                : card.relayKey
                  ? 'Seq: 0xF163 (0101/0100) → 0xF011 (5B mask)'
                  : `Feedback: ${card.feedbackErds.slice(0, 4).join(', ')}`}
            </span>
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              disabled={txBlocked || diagRunning}
              onClick={() => onReadErds(card.feedbackErds, card.title)}
            >
              Read
            </button>
          </div>
        )}
      </article>
    );
  };

  return (
    <div className="stack-list">
      {passiveSniffer && (
        <section className="confirm-banner" role="status">
          <div className="confirm-title">Passive Sniffer активен (Listen-Only)</div>
          <div className="card-subtitle">
            Передача команд на шину заблокирована. Отключите Passive Sniffer в Raw &amp; Sniffer для запуска тестов.
          </div>
        </section>
      )}

      {/* Simplified Service Mode Card with real SmartHQ multi-step sequence */}
      <section className={`oled-card ${serviceModeOn ? 'oled-card-service' : ''}`} aria-label="Service Mode">
        <div className="row-between">
          <div>
            <h2 className="card-title-primary">Режим диагностики (Service Mode)</h2>
            <p className="card-subtitle">
              {serviceModeOn ? 'Сервисный режим активен' : 'Обычный режим (Consumer)'}
              {showTechHex ? ' · 0x0036 → 0x0032 → 0xF163 → 0xF011' : ''}
            </p>
          </div>
          <IosSwitch
            checked={serviceModeOn}
            disabled={txBlocked}
            tone="amber"
            label="Режим диагностики (Service Mode)"
            onToggle={() =>
              onRequestWrite({
                label: serviceModeOn ? 'Выключить Service Mode' : 'Включить Service Mode',
                steps: serviceModeOn ? SERVICE_MODE_EXIT_STEPS : SERVICE_MODE_ENTER_STEPS,
                readAfter: serviceModeOn
                  ? ['0x0036', '0x200E']
                  : ['0x0036', '0x200E', ...SERVICE_MODE_TELEMETRY_ERDS],
                relayUpdate: { relay: 'all_off', on: false },
              })
            }
          />
        </div>

        <div className="row-wrap">
          <button
            type="button"
            className={`btn btn-sm ${uiLocked ? 'btn-amber' : ''}`}
            disabled={txBlocked}
            onClick={() =>
              onRequestWrite({
                label: uiLocked ? 'UI Unlock' : 'UI Lock',
                steps: [{ erd: '0x0004', hex: uiLocked ? '01' : '02' }],
                readAfter: ['0x0004', '0x2083'],
              })
            }
          >
            {uiLocked ? 'UI Locked · Unlock' : 'UI Lock'}
          </button>

          <button
            type="button"
            className="btn btn-sm btn-danger"
            disabled={txBlocked}
            onClick={() =>
              onRequestWrite({
                label: 'Reset Board (перезагрузка платы)',
                steps: [{ erd: '0x0032', hex: '01' }],
                readAfter: ['0x0001'],
                forceConfirm: true,
                relayUpdate: { relay: 'all_off', on: false },
              })
            }
          >
            Reset Board
          </button>
        </div>
      </section>

      {pendingWrite && (
        <section className="confirm-banner" role="alertdialog" aria-label="Подтверждение отправки команды">
          <div className="confirm-title">Подтвердить команду: {pendingWrite.label}?</div>
          {showTechHex && (
            <div className="tech-meta">
              {pendingWrite.steps.map((s) => `${s.erd}=${s.hex}`).join(' → ')}
            </div>
          )}
          <div className="row-wrap">
            <button
              type="button"
              className="btn btn-sm btn-danger"
              disabled={txBlocked}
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

      {/* Dryer Fuel Profile Selector (Gas vs Electric) */}
      {isDryer && (
        <section className="oled-card" aria-label="Профиль сушилки Gas или Electric">
          <div className="row-between">
            <div>
              <h3 className="card-title-primary">
                Профиль: {dryerFuel === 'gas' ? 'Gas Dryer' : 'Electric Dryer'}
              </h3>
              <p className="card-subtitle">
                {dryerFuelAutoDetected ? 'Определено автоматически по модели' : 'Выбрано вручную'}
              </p>
            </div>
            <span className={`pill-tag ${dryerFuel === 'gas' ? 'pill-amber' : 'pill-blue'}`}>
              {dryerFuel === 'gas' ? 'GAS' : 'ELECTRIC'}
            </span>
          </div>
          <div className="segmented-control" role="group" aria-label="Выбор типа сушилки">
            <button
              type="button"
              className={`seg-btn ${dryerFuel === 'gas' ? 'seg-btn-blue' : ''}`}
              onClick={() => onSelectDryerFuel('gas')}
            >
              Gas Dryer
            </button>
            <button
              type="button"
              className={`seg-btn ${dryerFuel === 'electric' ? 'seg-btn-blue' : ''}`}
              onClick={() => onSelectDryerFuel('electric')}
            >
              Electric Dryer
            </button>
          </div>
        </section>
      )}

      {/* Service Component Tests */}
      <p className="section-label">
        Component Tests ({isDryer ? (dryerFuel === 'gas' ? 'Gas Dryer' : 'Electric Dryer') : getApplianceLabelEn(applianceCategory)})
      </p>
      {serviceCards.map(renderControlCard)}

      {/* Separate Consumer Cycle Controls */}
      {consumerCards.length > 0 && (
        <>
          <div className="row-between">
            <p className="section-label">Управление циклом (Consumer)</p>
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={() => setShowConsumerSection((v) => !v)}
            >
              {showConsumerSection ? 'Свернуть' : 'Развернуть'}
            </button>
          </div>
          {showConsumerSection && consumerCards.map(renderControlCard)}
        </>
      )}

      {/* Collapsible Catalog RW Registers */}
      <section className="oled-card">
        <div className="row-between">
          <div>
            <h3 className="card-title-primary">Extended Writable Registers</h3>
            <p className="card-subtitle">Дополнительные RW-регистры словаря</p>
          </div>
          <button type="button" className="btn btn-sm" onClick={() => setShowAdvancedRw((v) => !v)}>
            {showAdvancedRw ? 'Скрыть' : 'Показать'}
          </button>
        </div>

        {showAdvancedRw && (
          <div className="stack-list">
            <input
              id="rw-search-input"
              name="rwSearch"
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
                              disabled={txBlocked}
                              onClick={() =>
                                onRequestWrite({
                                  label: `${meta?.name ?? entry.id}: ${valLabel}`,
                                  steps: [{ erd: entry.id, hex: byteHex }],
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
                        id={`hex-input-${entry.id}`}
                        name={`hex-${entry.id}`}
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
                        disabled={txBlocked}
                        onClick={() =>
                          onRequestWrite({
                            label: entry.name,
                            steps: [{ erd: entry.id, hex: hexDraft }],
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
