import React, { useMemo, useState } from 'react';
import { SERVICE_SENSOR_PROBE_ERDS } from '../services/geDiagnostics';
import type { LiveErdRecord } from '../types/erd';

export interface ErdSamplePoint {
  ts: number;
  val: number;
}

interface LiveGraphsViewProps {
  erdHistory: Record<string, ErdSamplePoint[]>;
  liveErds: Record<string, LiveErdRecord>;
  autoPollLive: boolean;
  linkConnected: boolean;
  passiveSniffer: boolean;
  onPollServiceErds: () => void;
}

interface ChartSeries {
  id: string;
  label: string;
  color: string;
  points: ErdSamplePoint[];
}

const CHART_COLORS = ['#FF9F0A', '#0A84FF', '#30D158', '#BF5AF2', '#64D2FF'];

function SvgLineChart({
  title,
  subtitle,
  series,
  unitLabel,
}: {
  title: string;
  subtitle: string;
  series: ChartSeries[];
  unitLabel: string;
}): React.ReactElement {
  const width = 360;
  const height = 156;
  const padL = 38;
  const padR = 10;
  const padT = 12;
  const padB = 22;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const allVals = series.flatMap((s) => s.points.map((p) => p.val));
  const hasData = allVals.length >= 1;
  const rawMin = hasData ? Math.min(...allVals) : 0;
  const rawMax = hasData ? Math.max(...allVals) : 100;
  const span = rawMax - rawMin;
  const minY = span < 1 ? rawMin - 5 : rawMin - span * 0.1;
  const maxY = span < 1 ? rawMax + 5 : rawMax + span * 0.1;
  const rangeY = Math.max(0.001, maxY - minY);

  const maxLen = Math.max(2, ...series.map((s) => s.points.length));

  const mapX = (idx: number, total: number): number => {
    if (total <= 1) return padL + plotW / 2;
    return padL + (idx / (maxLen - 1)) * plotW;
  };
  const mapY = (v: number): number => padT + plotH - ((v - minY) / rangeY) * plotH;

  const midY = (minY + maxY) / 2;

  return (
    <section className="oled-card">
      <div className="row-between">
        <div>
          <h3 className="card-title-primary">{title}</h3>
          <p className="card-subtitle">{subtitle}</p>
        </div>
        <span className="pill-tag">{hasData ? `${Math.max(...series.map((s) => s.points.length))} pts` : 'Waiting'}</span>
      </div>

      <div className="graph-wrap">
        <svg
          className="graph-svg"
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label={title}
        >
          {/* Horizontal grid lines */}
          {[0, 0.5, 1].map((frac) => {
            const y = padT + frac * plotH;
            return (
              <line
                key={frac}
                x1={padL}
                y1={y}
                x2={width - padR}
                y2={y}
                stroke="#2A2A2E"
                strokeWidth="1"
                strokeDasharray="3 3"
              />
            );
          })}

          {/* Y axis labels */}
          <text x={padL - 5} y={padT + 4} textAnchor="end" fill="#8E8E93" fontSize="9">
            {maxY.toFixed(0)}
          </text>
          <text x={padL - 5} y={padT + plotH / 2 + 3} textAnchor="end" fill="#8E8E93" fontSize="9">
            {midY.toFixed(0)}
          </text>
          <text x={padL - 5} y={padT + plotH + 3} textAnchor="end" fill="#8E8E93" fontSize="9">
            {minY.toFixed(0)}
          </text>

          {/* Series lines */}
          {series.map((s) => {
            if (s.points.length === 0) return null;
            if (s.points.length === 1) {
              return (
                <circle
                  key={s.id}
                  cx={mapX(0, 1)}
                  cy={mapY(s.points[0].val)}
                  r="3.5"
                  fill={s.color}
                />
              );
            }
            const pts = s.points
              .map((p, idx) => `${mapX(idx, s.points.length).toFixed(1)},${mapY(p.val).toFixed(1)}`)
              .join(' ');
            const last = s.points[s.points.length - 1];
            return (
              <g key={s.id}>
                <polyline
                  fill="none"
                  stroke={s.color}
                  strokeWidth="2.2"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  points={pts}
                />
                <circle
                  cx={mapX(s.points.length - 1, s.points.length)}
                  cy={mapY(last.val)}
                  r="3.2"
                  fill={s.color}
                />
              </g>
            );
          })}
        </svg>
      </div>

      <div className="graph-legend">
        {series.map((s) => {
          const latest = s.points[s.points.length - 1];
          return (
            <div key={s.id} className="metric-chip">
              <div className="metric-chip-label">{s.label}</div>
              <div className="metric-chip-val mono">
                {latest ? `${latest.val.toFixed(1)}${unitLabel ? ` ${unitLabel}` : ''}` : '—'}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

export function LiveGraphsView({
  erdHistory,
  liveErds,
  autoPollLive,
  linkConnected,
  passiveSniffer,
  onPollServiceErds,
}: LiveGraphsViewProps): React.ReactElement {
  const [moistureErd, setMoistureErd] = useState<string>('0xF015');

  const tempSeries = useMemo<ChartSeries[]>(() => {
    const candidates = ['0xF311', '0xF30E', '0xF30C', '0x2043', '0x105C', '0x105D'];
    const active = candidates.filter((id) => (erdHistory[id]?.length ?? 0) > 0 || Boolean(liveErds[id]));
    const idsToShow = active.length > 0 ? active.slice(0, 4) : ['0xF311', '0xF30E', '0xF30C'];
    return idsToShow.map((id, idx) => ({
      id,
      label:
        id === '0xF311'
          ? 'Inlet / 0xF311'
          : id === '0xF30E'
            ? 'Outlet / 0xF30E'
            : id === '0xF30C'
              ? 'Probe 0xF30C'
              : id,
      color: CHART_COLORS[idx % CHART_COLORS.length],
      points: (erdHistory[id] ?? []).slice(-60),
    }));
  }, [erdHistory, liveErds]);

  const moistureSeries = useMemo<ChartSeries[]>(() => {
    return [
      {
        id: moistureErd,
        label: `Moisture (${moistureErd})`,
        color: '#30D158',
        points: (erdHistory[moistureErd] ?? []).slice(-60),
      },
    ];
  }, [erdHistory, moistureErd]);

  return (
    <div className="stack-list">
      {!autoPollLive && (
        <section className="oled-card">
          <div className="row-between">
            <span className="card-subtitle">
              Включите «Live Auto-Poll (1.5s)» выше для записи живых графиков (до 60 замеров)
            </span>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              disabled={!linkConnected || passiveSniffer}
              onClick={onPollServiceErds}
            >
              Poll 0xFxxx
            </button>
          </div>
        </section>
      )}

      <SvgLineChart
        title="Temperatures (Inlet / Outlet)"
        subtitle="Последние 60 замеров термисторов и сервисных каналов 0xF311 / 0xF30E / 0xF30C"
        series={tempSeries}
        unitLabel=""
      />

      <section className="oled-card">
        <div className="row-between">
          <span className="card-subtitle">Канал Moisture Sensor (VDC)</span>
          <div className="row-wrap">
            {SERVICE_SENSOR_PROBE_ERDS.map((id) => (
              <button
                key={id}
                type="button"
                className={`btn btn-sm ${moistureErd === id ? 'btn-primary' : 'btn-ghost'}`}
                onClick={() => setMoistureErd(id)}
              >
                {id}
              </button>
            ))}
          </div>
        </div>
      </section>

      <SvgLineChart
        title="Moisture Sensor (VDC / Raw)"
        subtitle={`Выбранный канал: ${moistureErd} (переключайте для калибровки датчика влажности)`}
        series={moistureSeries}
        unitLabel=""
      />
    </div>
  );
}
