import { useEffect, useMemo, useRef, useState } from 'react';
import { api, euro } from './api';
import ScrollableTable from './ScrollableTable';

type Group = 'day' | 'week' | 'month' | 'quarter' | 'year';
type ChartStyle = 'bar' | 'line';
interface Point { period: string; income: number; expense: number; recurring_expenses?: number }
interface AnnualForecast { year: number; income: number; expense: number; profit: number }
interface AnalyticsResponse { points: Point[] }
interface ForecastResponse { forecast: Point[]; annual_forecast: AnnualForecast[]; ai_summary: string | null; history_months: number; history_from: string | null }

const today = new Date();
const dateInput = (date: Date) => date.toISOString().slice(0, 10);
const offsetDate = (days: number) => {
  const date = new Date();
  date.setDate(date.getDate() - days);
  return dateInput(date);
};
const historyLabel = (period: string | null) => period
  ? new Intl.DateTimeFormat('de-DE', { month: 'long', year: 'numeric' }).format(new Date(`${period}-01T12:00:00`))
  : '';

function weekParts(period: string): [string, string] | null {
  const date = new Date(`${period}T12:00:00`);
  if (Number.isNaN(date.getTime())) return null;
  const thursday = new Date(date);
  thursday.setDate(date.getDate() + 4 - (date.getDay() || 7));
  const yearStart = new Date(thursday.getFullYear(), 0, 1);
  const week = Math.ceil(((thursday.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return [`KW ${week}`, new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit' }).format(date)];
}

function labelFor(period: string, group: Group): string {
  if (group === 'quarter' || group === 'year') return period;
  const date = new Date(`${period.length === 7 ? `${period}-01` : period}T12:00:00`);
  if (Number.isNaN(date.getTime())) return period;
  if (group === 'week') {
    const parts = weekParts(period);
    return parts ? `${parts[0]} · ${parts[1]}` : period;
  }
  return new Intl.DateTimeFormat('de-DE', group === 'day' ? { day: '2-digit', month: '2-digit' } : { month: 'short', year: '2-digit' }).format(date);
}

export default function AnalyticsChart({ propertyId, dataRevision }: { propertyId: string; dataRevision: number }) {
  const [range, setRange] = useState('year');
  const [from, setFrom] = useState(offsetDate(364));
  const [to, setTo] = useState(dateInput(today));
  const [group, setGroup] = useState<Group>('month');
  const [style, setStyle] = useState<ChartStyle>('bar');
  const [forecastMethod, setForecastMethod] = useState<'none' | 'average' | 'seasonal' | 'ai'>('none');
  const [forecastYears, setForecastYears] = useState('3');
  const [points, setPoints] = useState<Point[]>([]);
  const [forecast, setForecast] = useState<Point[]>([]);
  const [annualForecast, setAnnualForecast] = useState<AnnualForecast[]>([]);
  const [aiSummary, setAiSummary] = useState('');
  const [historyMonths, setHistoryMonths] = useState(0);
  const [historyFrom, setHistoryFrom] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [forecastLoading, setForecastLoading] = useState(false);
  const chartWrapRef = useRef<HTMLDivElement>(null);
  const [chartWidth, setChartWidth] = useState(760);

  useEffect(() => {
    const element = chartWrapRef.current;
    if (!element) return;
    const update = () => setChartWidth(Math.max(320, Math.floor(element.clientWidth)));
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, [error, loading, points.length, forecast.length]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    const query = new URLSearchParams({ from, to, group });
    if (propertyId !== 'all') query.set('property_id', propertyId);
    api<AnalyticsResponse>(`/analytics?${query}`)
      .then((result) => { if (active) { setPoints(result.points); setError(''); setLoading(false); } })
      .catch((issue: unknown) => { if (active) { setError(issue instanceof Error ? issue.message : 'Diagrammdaten konnten nicht geladen werden.'); setLoading(false); } });
    return () => { active = false; };
  }, [dataRevision, from, group, propertyId, to]);

  useEffect(() => {
    if (forecastMethod === 'none') { setForecast([]); setAnnualForecast([]); setAiSummary(''); setHistoryMonths(0); setHistoryFrom(null); setForecastLoading(false); return; }
    setForecastLoading(true);
    let active = true;
    const query = new URLSearchParams({ method: forecastMethod, years: forecastYears });
    if (propertyId !== 'all') query.set('property_id', propertyId);
    api<ForecastResponse>(`/forecast?${query}`)
      .then((result) => { if (active) { setForecastLoading(false); setForecast(result.forecast); setAnnualForecast(result.annual_forecast); setAiSummary(result.ai_summary ?? ''); setHistoryMonths(result.history_months); setHistoryFrom(result.history_from); setError(''); } })
      .catch((issue: unknown) => { if (active) { setForecastLoading(false); setError(issue instanceof Error ? issue.message : 'Prognose konnte nicht geladen werden.'); } });
    return () => { active = false; };
  }, [dataRevision, forecastMethod, forecastYears, propertyId]);

  const visiblePoints = useMemo(() => [...points, ...forecast], [forecast, points]);
  const chart = useMemo(() => {
    const width = chartWidth;
    const height = width < 520 ? 252 : 242;
    const pad = { top: 14, right: 14, bottom: 50, left: width < 520 ? 58 : 68 };
    const plotWidth = width - pad.left - pad.right;
    const plotHeight = height - pad.top - pad.bottom;
    const rawMax = Math.max(1, ...visiblePoints.flatMap((point) => [point.income, point.expense]));
    const magnitude = 10 ** Math.floor(Math.log10(rawMax / 4));
    const tickStep = [1, 2, 2.5, 5, 10].map((factor) => factor * magnitude).find((stepValue) => stepValue * 4 >= rawMax) ?? 10 * magnitude;
    const max = tickStep * 4;
    const step = visiblePoints.length > 1 ? plotWidth / visiblePoints.length : plotWidth;
    const x = (index: number) => pad.left + (visiblePoints.length > 1 ? step * index + step / 2 : plotWidth / 2);
    const y = (value: number) => pad.top + plotHeight - (value / max) * plotHeight;
    return { width, height, pad, plotWidth, plotHeight, max, tickStep, step, x, y };
  }, [chartWidth, visiblePoints]);

  const selectRange = (value: string) => {
    setRange(value);
    const lengths: Record<string, number> = { month: 30, quarter: 90, year: 364, threeYears: 1094 };
    if (lengths[value]) { setFrom(offsetDate(lengths[value])); setTo(dateInput(today)); }
  };
  const ticks = Array.from({ length: 5 }, (_, index) => chart.tickStep * (4 - index));
  const axisLabelWidth = group === 'week' ? 52 : group === 'quarter' ? 52 : 46;
  const labelStride = Math.max(1, Math.ceil((axisLabelWidth + 10) / Math.max(1, chart.step)));
  const formatTick = (tick: number) => `${new Intl.NumberFormat('de-DE', tick >= 10000 ? { notation: 'compact', maximumFractionDigits: 1 } : { maximumFractionDigits: 0 }).format(tick)} €`;
  const incomeLine = visiblePoints.map((point, index) => `${index === 0 ? 'M' : 'L'} ${chart.x(index)} ${chart.y(point.income)}`).join(' ');
  const expenseLine = visiblePoints.map((point, index) => `${index === 0 ? 'M' : 'L'} ${chart.x(index)} ${chart.y(point.expense)}`).join(' ');

  return (
    <article className="panel chart-panel analytics-panel">
      <div className="panel-heading"><div><span className="eyebrow">DEINE ENTWICKLUNG</span><h2>Einnahmen &amp; Ausgaben</h2></div>
        <div className="chart-head-actions">
          <label>Prognose<select aria-label="Prognoseverfahren" value={forecastMethod} onChange={(event) => setForecastMethod(event.target.value as typeof forecastMethod)}><option value="none">Keine</option><option value="average">Historischer Durchschnitt</option><option value="ai">KI-Prognose (Gemini)</option><option value="seasonal">Saisonbereinigt</option></select></label>
          {forecastMethod !== 'none' && <label>Jahresvorschau<select aria-label="Jahresvorschau" value={forecastYears} onChange={(event) => setForecastYears(event.target.value)}><option value="1">Nur laufendes Jahr</option><option value="3">Laufendes Jahr + 2</option><option value="5">Laufendes Jahr + 4</option></select></label>}
          <div className="chart-style-switch" role="group" aria-label="Diagrammart">
            <button type="button" className={style === 'bar' ? 'selected' : ''} aria-pressed={style === 'bar'} onClick={() => setStyle('bar')}>Balken</button>
            <button type="button" className={style === 'line' ? 'selected' : ''} aria-pressed={style === 'line'} onClick={() => setStyle('line')}>Linie</button>
          </div>
        </div>
      </div>
      <div className="chart-controls">
        <label>Zeitraum<select value={range} onChange={(event) => selectRange(event.target.value)}><option value="month">Letzte 30 Tage</option><option value="quarter">Letzte 90 Tage</option><option value="year">Letzte 12 Monate</option><option value="threeYears">Letzte 3 Jahre</option><option value="custom">Benutzerdefiniert</option></select></label>
        <label>Gruppierung<select value={group} onChange={(event) => setGroup(event.target.value as Group)}><option value="day">Tag</option><option value="week">Woche</option><option value="month">Monat</option><option value="quarter">Quartal</option><option value="year">Jahr</option></select></label>
        {range === 'custom' && <><label>Von<input type="date" value={from} max={to} onChange={(event) => setFrom(event.target.value)} /></label><label>Bis<input type="date" value={to} min={from} max={dateInput(today)} onChange={(event) => setTo(event.target.value)} /></label></>}
      </div>
      {error ? <div className="chart-empty">{error}</div> : loading && visiblePoints.length === 0 ? <div className="chart-empty" role="status" aria-busy="true">Diagrammdaten werden geladen …</div> : visiblePoints.length === 0 ? <div className="chart-empty">Keine Treffer für diesen Zeitraum.</div> : (<>{loading && <p className="feature-note" role="status" aria-busy="true">Diagrammdaten werden aktualisiert …</p>}
        <div className="analytics-chart-wrap" ref={chartWrapRef}>
          <svg className="analytics-chart" viewBox={`0 0 ${chart.width} ${chart.height}`} role="img" aria-label={`${style === 'bar' ? 'Balken' : 'Linien'}diagramm für Einnahmen und Ausgaben`}>
            {ticks.map((tick, index) => {
              const y = chart.pad.top + chart.plotHeight * index / 4;
              return <g key={index}><line x1={chart.pad.left} y1={y} x2={chart.width - chart.pad.right} y2={y} className="chart-axis-line" /><text x={chart.pad.left - 8} y={y + 5} textAnchor="end" className="chart-axis-text">{formatTick(tick)}</text></g>;
            })}
            {style === 'bar' ? visiblePoints.map((point, index) => {
              const barWidth = Math.max(2, Math.min(20, chart.step * 0.3));
              const x = chart.x(index);
              const isForecast = index >= points.length;
              return <g key={point.period}><rect x={x - barWidth - 1} y={chart.y(point.income)} width={barWidth} height={chart.pad.top + chart.plotHeight - chart.y(point.income)} rx="2" className={`chart-income-bar${isForecast ? ' forecast-bar' : ''}`}><title>{`${isForecast ? 'Prognose · ' : ''}${labelFor(point.period, group)} · Einnahmen ${euro(point.income)}`}</title></rect><rect x={x + 1} y={chart.y(point.expense)} width={barWidth} height={chart.pad.top + chart.plotHeight - chart.y(point.expense)} rx="2" className={`chart-expense-bar${isForecast ? ' forecast-bar' : ''}`}><title>{`${isForecast ? 'Prognose · ' : ''}${labelFor(point.period, group)} · Ausgaben ${euro(point.expense)}`}</title></rect></g>;
            }) : <>
              <path d={incomeLine} className={`chart-income-line${forecast.length ? ' forecast-line' : ''}`} />
              <path d={expenseLine} className={`chart-expense-line${forecast.length ? ' forecast-line' : ''}`} />
              {visiblePoints.map((point, index) => <g key={point.period}><circle cx={chart.x(index)} cy={chart.y(point.income)} r="3" className="chart-income-point"><title>{`${index >= points.length ? 'Prognose · ' : ''}${labelFor(point.period, group)} · Einnahmen ${euro(point.income)}`}</title></circle><circle cx={chart.x(index)} cy={chart.y(point.expense)} r="3" className="chart-expense-point"><title>{`${index >= points.length ? 'Prognose · ' : ''}${labelFor(point.period, group)} · Ausgaben ${euro(point.expense)}`}</title></circle></g>)}
            </>}
            {visiblePoints.map((point, index) => {
              if (index % labelStride !== 0) return null;
              const parts = group === 'week' && chart.step * labelStride < 104 ? weekParts(point.period) : null;
              return parts
                ? <text key={point.period} x={chart.x(index)} y={chart.height - 26} textAnchor="middle" className="chart-axis-text"><tspan x={chart.x(index)}>{parts[0]}</tspan><tspan x={chart.x(index)} dy="14">{parts[1]}</tspan></text>
                : <text key={point.period} x={chart.x(index)} y={chart.height - 18} textAnchor="middle" className="chart-axis-text">{labelFor(point.period, group)}</text>;
            })}
          </svg>
        </div></>
      )}
      <div className="chart-legend"><span><i className="legend-dot income-dot" /> Einnahmen</span><span><i className="legend-dot expense-dot" /> Ausgaben</span>{forecast.length > 0 && <span><i className="legend-dot forecast-dot" /> Prognose</span>}</div>
      {forecastLoading && <p className="feature-note" role="status" aria-busy="true">{forecastMethod === 'ai' ? 'KI-Prognose wird geladen …' : 'Prognose wird geladen …'}</p>}
      <p className="feature-note">Ausgaben enthalten gebuchte Ausgaben sowie geplante Kreditraten und regelmäßige Ausgaben im gewählten Zeitraum. Im laufenden Monat sind die Fixkosten wie in der KPI vollständig enthalten, Buchungen bis heute.</p>
      {aiSummary && <p className="muted">KI-Einschätzung: {aiSummary}</p>}
      {annualForecast.length > 0 && <><ScrollableTable className="forecast-table"><table><thead><tr><th>Jahr</th><th>Prognose Einnahmen</th><th>Prognose Ausgaben</th><th>Voraussichtlicher Überschuss</th></tr></thead><tbody>{annualForecast.map((year) => <tr key={year.year}><td>{year.year}</td><td>{euro(year.income)}</td><td>{euro(year.expense)}</td><td>{euro(year.profit)}</td></tr>)}</tbody></table></ScrollableTable><p className="feature-note">{historyMonths > 0 ? `Basis: ${historyMonths} ${historyMonths === 1 ? 'Monat' : 'Monate'} seit der ersten Buchung (${historyLabel(historyFrom)}), ohne Nullmonate davor. ` : 'Keine Buchungshistorie vorhanden. '}Einnahmen und variable Ausgaben werden prognostiziert; Kreditraten und regelmäßige Ausgaben werden je Prognosemonat addiert. Laufendes Jahr: gebuchte Beträge bis zum Ende des aktuellen Monats plus Fixkosten von Januar bis zum aktuellen Monat plus Prognose der verbleibenden Monate.</p></>}
    </article>
  );
}
