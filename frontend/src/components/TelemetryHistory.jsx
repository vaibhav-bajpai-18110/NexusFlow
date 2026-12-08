import { useEffect, useMemo, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { fetchTelemetryHistory } from '../services/telemetryApi.js';

function isNumericValue(value) {
  return (typeof value === 'number' && Number.isFinite(value))
    || (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value)));
}

function metricValues(record) {
  if (record?.metrics && typeof record.metrics === 'object' && !Array.isArray(record.metrics)) {
    return Object.entries(record.metrics).filter(([metric, value]) => metric.trim() && isNumericValue(value));
  }
  if (typeof record?.metric === 'string' && record.metric.trim() && isNumericValue(record.value)) {
    return [[record.metric, record.value]];
  }
  const reserved = new Set(['deviceid', 'sensorid', 'timestamp', 'receivedat', 'ingestedat', 'lastseen', 'status', 'metric', 'value', 'unit', 'metadata']);
  return Object.entries(record || {}).filter(([key, value]) => !reserved.has(key.toLowerCase()) && isNumericValue(value));
}

function metricTitle(value) {
  return String(value || 'Reading').replace(/[_-]+/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function timeLabel(value) {
  if (!value) return 'Unknown time';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? (typeof value === 'string' ? value : 'Unknown time') : date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function displayValue(value, unit = '') {
  const formatted = Number(value).toLocaleString(undefined, { maximumFractionDigits: 2 });
  return unit ? `${formatted} ${unit}` : formatted;
}

function recordKey(record) {
  const timestamp = record?.timestamp || record?.receivedAt || record?.ingestedAt;
  return timestamp ? `${String(record?.deviceId || '').toUpperCase()}:${timestamp}` : '';
}

function recordTime(record) {
  const timestamp = record?.timestamp || record?.receivedAt || record?.ingestedAt;
  const time = timestamp ? new Date(timestamp).getTime() : 0;
  return Number.isFinite(time) ? time : 0;
}

export default function TelemetryHistory({ deviceId, deviceName, unit = '', liveRecord }) {
  const [history, setHistory] = useState([]);
  const [liveHistory, setLiveHistory] = useState([]);
  const [loading, setLoading] = useState(Boolean(deviceId));
  const [error, setError] = useState('');
  const [retryKey, setRetryKey] = useState(0);
  const [selectedMetric, setSelectedMetric] = useState('');

  useEffect(() => {
    if (!deviceId) {
      setHistory([]);
      setLoading(false);
      setError('');
      return undefined;
    }

    const controller = new AbortController();
    setLoading(true);
    setError('');
    fetchTelemetryHistory({ deviceId, limit: 40, signal: controller.signal })
      .then(setHistory)
      .catch((requestError) => {
        if (requestError.name === 'AbortError') return;
        setHistory([]);
        setError(requestError.message || 'Reading history could not be loaded.');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [deviceId, retryKey]);

  useEffect(() => {
    setLiveHistory([]);
  }, [deviceId]);

  useEffect(() => {
    if (!deviceId || !liveRecord || String(liveRecord.deviceId || '').toUpperCase() !== String(deviceId).toUpperCase()) return;
    const key = recordKey(liveRecord);
    setLiveHistory((current) => [
      liveRecord,
      ...current.filter((record) => !key || recordKey(record) !== key),
    ].slice(0, 40));
  }, [deviceId, liveRecord]);

  const chartHistory = useMemo(() => {
    const seen = new Set();
    const combined = [];
    for (const record of [...liveHistory, ...history]) {
      const key = recordKey(record);
      if (key && seen.has(key)) continue;
      if (key) seen.add(key);
      combined.push(record);
    }
    return combined.sort((left, right) => recordTime(right) - recordTime(left)).slice(0, 40);
  }, [history, liveHistory]);

  const metrics = useMemo(() => [...new Set(chartHistory.flatMap((record) => metricValues(record).map(([metric]) => metric)))], [chartHistory]);
  const activeMetric = metrics.includes(selectedMetric) ? selectedMetric : metrics[0] || '';
  const activeUnit = metrics.length === 1 ? unit : '';
  const chartData = useMemo(() => chartHistory.slice().reverse().flatMap((record, index) => {
    const value = metricValues(record).find(([metric]) => metric === activeMetric)?.[1];
    const numericValue = Number(value);
    if (!Number.isFinite(numericValue)) return [];
    return [{ time: timeLabel(record.timestamp || record.receivedAt), id: record.timestamp || record.receivedAt || index, value: numericValue }];
  }), [chartHistory, activeMetric]);
  const chartPoints = useMemo(() => {
    if (!chartData.length) return [];
    const values = chartData.map((point) => point.value);
    const min = Math.min(...values);
    const max = Math.max(...values);
    const padding = min === max ? Math.max(Math.abs(max) * 0.06, 1) : (max - min) * 0.12;
    const lower = min - padding;
    const upper = max + padding;
    return chartData.map((point, index) => ({
      ...point,
      x: chartData.length === 1 ? 320 : 18 + index * (604 / (chartData.length - 1)),
      y: 18 + ((upper - point.value) / (upper - lower)) * 118,
    }));
  }, [chartData]);
  const chartSummary = useMemo(() => {
    if (!chartData.length) return null;
    const values = chartData.map((point) => point.value);
    return {
      minimum: Math.min(...values),
      maximum: Math.max(...values),
      latest: chartData[chartData.length - 1].value,
    };
  }, [chartData]);
  const linePath = chartPoints.map((point, index) => `${index ? 'L' : 'M'} ${point.x} ${point.y}`).join(' ');
  const areaPath = chartPoints.length
    ? `${linePath} L ${chartPoints[chartPoints.length - 1].x} 146 L ${chartPoints[0].x} 146 Z`
    : '';
  const xLabels = chartPoints.length > 2
    ? [chartPoints[0], chartPoints[Math.floor((chartPoints.length - 1) / 2)], chartPoints[chartPoints.length - 1]]
    : chartPoints;

  return (
    <section className="telemetry-history" aria-labelledby="telemetry-history-heading" aria-busy={loading}>
      <div className="telemetry-history-heading">
        <div>
          <h3 id="telemetry-history-heading">Reading history</h3>
          <p>{deviceId ? `${deviceName || deviceId} · recent sensor values` : 'Select a device to view its readings.'}</p>
        </div>
        {metrics.length > 1 && (
          <label className="telemetry-metric-select">
            <span className="sr-only">History metric</span>
            <select value={activeMetric} onChange={(event) => setSelectedMetric(event.target.value)} aria-label="Choose metric to chart">
              {metrics.map((metric) => <option value={metric} key={metric}>{metricTitle(metric)}</option>)}
            </select>
          </label>
        )}
        {deviceId && <button className="telemetry-history-refresh" type="button" onClick={() => setRetryKey((current) => current + 1)} disabled={loading} aria-label="Refresh reading history"><RefreshCw size={13} /></button>}
      </div>

      {loading ? (
        <div className="telemetry-history-state" role="status"><span className="large-spinner" /><strong>Loading recent readings</strong></div>
      ) : error ? (
        <div className="telemetry-history-state telemetry-history-error" role="alert">
          <strong>Reading history is unavailable</strong><p>{error}</p>
          <button className="button button-secondary" type="button" onClick={() => setRetryKey((current) => current + 1)}>Try again</button>
        </div>
      ) : !chartHistory.length ? (
        <div className="telemetry-history-state telemetry-history-empty">
          <strong>{deviceId ? 'No readings recorded yet' : 'Select a device'}</strong>
          <p>{deviceId ? 'New telemetry will appear here after the device sends a reading.' : 'Choose a device card above to load its recent readings.'}</p>
        </div>
      ) : !chartData.length ? (
        <div className="telemetry-history-state telemetry-history-empty">
          <strong>No numeric sensor metrics</strong>
          <p>The API returned history records without a numeric metric to chart.</p>
        </div>
      ) : (
        <>
          <div className="telemetry-history-chart">
            <svg viewBox="0 0 640 180" preserveAspectRatio="none" role="img" aria-label={`Recent ${metricTitle(activeMetric)} readings for ${deviceName || deviceId}`}>
              {[18, 60, 102, 146].map((y) => <line className="telemetry-chart-gridline" x1="18" x2="622" y1={y} y2={y} key={y} />)}
              {areaPath && <path className="telemetry-chart-area" d={areaPath} />}
              {linePath && <path className="telemetry-chart-line" d={linePath} />}
              {chartPoints.map((point) => (
                <circle className="telemetry-chart-point" cx={point.x} cy={point.y} r="3" key={point.id}>
                  <title>{`${point.time}: ${point.value}${activeUnit ? ` ${activeUnit}` : ''}`}</title>
                </circle>
              ))}
              {xLabels.map((point, index) => (
                <text className="telemetry-chart-label" x={point.x} y="169" textAnchor={index === 0 ? 'start' : index === xLabels.length - 1 ? 'end' : 'middle'} key={`${point.id}-label`}>{point.time}</text>
              ))}
            </svg>
          </div>
          <div className="telemetry-chart-caption" aria-label="Chart summary">
            <span><small>Samples</small><strong>{chartData.length}</strong></span>
            <span><small>Low</small><strong>{displayValue(chartSummary.minimum, activeUnit)}</strong></span>
            <span><small>High</small><strong>{displayValue(chartSummary.maximum, activeUnit)}</strong></span>
            <span><small>Latest</small><strong>{displayValue(chartSummary.latest, activeUnit)}</strong></span>
          </div>
        </>
      )}
    </section>
  );
}
