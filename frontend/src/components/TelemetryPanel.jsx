import { useEffect, useMemo, useState } from 'react';
import { Activity, Droplets, Gauge, MapPin, Radio, RefreshCw, Thermometer } from 'lucide-react';
import { fetchDevices } from '../services/deviceApi.js';
import { fetchLatestTelemetry } from '../services/telemetryApi.js';
import { connectTelemetrySocket } from '../services/telemetrySocket.js';
import TelemetryHistory from './TelemetryHistory.jsx';
import './TelemetryPanel.css';

function deviceIdOf(device) {
  const id = device?.deviceId || device?.id;
  return typeof id === 'string' || typeof id === 'number' ? String(id) : '';
}

function deviceKey(device) {
  return deviceIdOf(device).trim().toUpperCase();
}

function upsertByDeviceId(records, record, merge = true) {
  const key = deviceKey(record);
  if (!key) return records;
  const existing = records.find((item) => deviceKey(item) === key);
  const updated = existing && merge ? { ...existing, ...record } : record;
  return [updated, ...records.filter((item) => deviceKey(item) !== key)];
}

function timestampValue(record) {
  const value = record?.timestamp || record?.receivedAt || record?.ingestedAt || record?.telemetryTimestamp || record?.createdAt;
  const parsed = value ? new Date(value).getTime() : 0;
  return Number.isFinite(parsed) ? parsed : 0;
}

function telemetryMetrics(record) {
  if (record?.metrics && typeof record.metrics === 'object' && !Array.isArray(record.metrics)) return record.metrics;
  if (typeof record?.metric === 'string' && record.metric.trim() && record.value !== undefined) {
    return { [record.metric]: record.value };
  }
  return {};
}

function upsertLatestTelemetry(records, incoming) {
  const key = deviceKey(incoming);
  if (!key) return records;
  const existing = records.find((record) => deviceKey(record) === key);
  if (!existing) return [incoming, ...records];

  const oldTimestamp = timestampValue(existing);
  const newTimestamp = timestampValue(incoming);
  if (oldTimestamp && newTimestamp && newTimestamp < oldTimestamp) return records;

  const metrics = { ...telemetryMetrics(existing), ...telemetryMetrics(incoming) };
  const merged = {
    ...existing,
    ...incoming,
    ...(Object.keys(metrics).length ? { metrics } : {}),
  };
  return [merged, ...records.filter((record) => deviceKey(record) !== key)];
}

function deviceTypeOf(device) {
  const type = device?.type || device?.deviceType;
  return typeof type === 'string' && type.trim() ? type : 'Sensor';
}

function numericValue(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() && Number.isFinite(Number(value))) return value.trim();
  return null;
}

function fallbackReadingOf(device) {
  const value = device?.lastValue ?? device?.latestValue ?? device?.latestTelemetry?.value ?? device?.value;
  if (value && typeof value === 'object') {
    return numericValue(value.value ?? value.reading ?? value.temperature ?? value.humidity) ?? '—';
  }
  return numericValue(value) ?? '—';
}

function unitOf(device) {
  const reading = device?.lastValue ?? device?.latestValue ?? device?.value;
  const unit = device?.unit || device?.readingUnit || device?.latestTelemetry?.unit || (reading && typeof reading === 'object' ? reading.unit : '');
  return typeof unit === 'string' ? unit : '';
}

function metricReadingsOf(device) {
  const telemetryMetrics = device?.latestTelemetry?.metrics;
  const metrics = telemetryMetrics && typeof telemetryMetrics === 'object' && !Array.isArray(telemetryMetrics) && Object.keys(telemetryMetrics).length
    ? telemetryMetrics
    : device?.lastMetrics;
  if (metrics && typeof metrics === 'object' && !Array.isArray(metrics)) {
    const readings = Object.entries(metrics)
      .map(([metric, value]) => ({ metric, value: numericValue(value) }))
      .filter((reading) => reading.value !== null);
    if (readings.length) return readings;
  }

  const telemetry = device?.latestTelemetry;
  const value = numericValue(telemetry?.value);
  if (typeof telemetry?.metric === 'string' && telemetry.metric.trim() && value !== null) {
    return [{ metric: telemetry.metric, value, unit: typeof telemetry.unit === 'string' ? telemetry.unit : unitOf(device) }];
  }

  const fallback = fallbackReadingOf(device);
  return fallback === '—' ? [] : [{ metric: 'Latest reading', value: fallback, unit: unitOf(device) }];
}

function metricLabel(value) {
  return String(value || 'Reading').replace(/[_-]+/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function locationOf(device) {
  const location = device?.location;
  if (typeof location === 'string' && location.trim()) return location;
  if (typeof location?.label === 'string' && location.label.trim()) return location.label;
  if (Number.isFinite(location?.latitude) && Number.isFinite(location?.longitude)) {
    return `${location.latitude}, ${location.longitude}`;
  }
  return 'Location not set';
}

function iconFor(type) {
  const normalized = String(type).toLowerCase();
  if (normalized.includes('temp')) return Thermometer;
  if (normalized.includes('vibr')) return Activity;
  if (normalized.includes('press')) return Gauge;
  if (normalized.includes('humid')) return Droplets;
  return Radio;
}

function statusClassFor(status) {
  return String(status || 'unknown').toLowerCase().replace(/[^a-z0-9]+/g, '-');
}

function isOnlineStatus(status) {
  return ['online', 'connected', 'active'].includes(String(status || '').trim().toLowerCase());
}

function formatTime(value) {
  if (!value) return 'No recent update';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? (typeof value === 'string' ? value : 'Invalid date') : date.toLocaleString();
}

function TelemetrySkeleton() {
  return (
    <div className="telemetry-reading-grid" role="status" aria-label="Loading telemetry">
      {[0, 1, 2, 3].map((item) => (
        <div className="telemetry-skeleton-card" key={item}>
          <span className="telemetry-skeleton-line telemetry-skeleton-short" />
          <span className="telemetry-skeleton-line telemetry-skeleton-title" />
          <span className="telemetry-skeleton-line telemetry-skeleton-reading" />
          <span className="telemetry-skeleton-line telemetry-skeleton-footer" />
        </div>
      ))}
    </div>
  );
}

function TelemetryDeviceCard({ device, selected, onSelect }) {
  const type = deviceTypeOf(device);
  const Icon = iconFor(type);
  const deviceId = deviceIdOf(device);
  const status = String(device?.status || 'unknown');
  const readings = metricReadingsOf(device);
  const primaryReading = readings[0];
  const unit = primaryReading?.unit || (readings.length === 1 ? unitOf(device) : '');

  return (
    <button className={`telemetry-device-card${selected ? ' telemetry-device-card-selected' : ''}`} type="button" onClick={onSelect} aria-pressed={selected}>
      <div className="telemetry-device-topline">
        <span className="telemetry-device-icon"><Icon size={16} aria-hidden="true" /></span>
        <span className="telemetry-device-type">{type}</span>
        <span className={`telemetry-status telemetry-status-${statusClassFor(status)}`}>
          <i aria-hidden="true" />{status}
        </span>
      </div>
      <div className="telemetry-device-identity">
        <h3>{typeof device?.name === 'string' ? device.name : deviceId || 'Unnamed device'}</h3>
        <code>{deviceId || 'No device ID'}</code>
      </div>
      <div className="telemetry-reading-value">
        <span>{primaryReading ? metricLabel(primaryReading.metric) : 'Latest reading'}</span>
        <strong>{primaryReading?.value ?? '—'}</strong>
        {unit && <small>{unit}</small>}
      </div>
      {readings.length > 1 && (
        <div className="telemetry-extra-readings">
          {readings.slice(1).map((reading) => <span key={reading.metric}>{metricLabel(reading.metric)} <strong>{reading.value}</strong></span>)}
        </div>
      )}
      <div className="telemetry-device-footer">
        <span className="telemetry-location"><MapPin size={12} aria-hidden="true" />{locationOf(device)}</span>
        <time dateTime={device?.lastSeen || undefined}>{formatTime(device?.lastSeen)}</time>
      </div>
    </button>
  );
}

export default function TelemetryPanel({ onOpenDevices }) {
  const [devices, setDevices] = useState([]);
  const [latestTelemetry, setLatestTelemetry] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [telemetryError, setTelemetryError] = useState('');
  const [socketStatus, setSocketStatus] = useState('connecting');
  const [socketError, setSocketError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [selectedDeviceId, setSelectedDeviceId] = useState('');

  const devicesWithLatest = useMemo(() => {
    const latestByDevice = new Map(latestTelemetry.map((record) => [String(record.deviceId || '').toUpperCase(), record]));
    return devices.map((device) => {
      const latest = latestByDevice.get(String(deviceIdOf(device)).toUpperCase());
      return {
        ...device,
        latestTelemetry: latest,
        lastMetrics: latest?.metrics || device.lastMetrics,
        lastValue: latest?.lastValue ?? latest?.value ?? device.lastValue,
        status: latest?.status || device.status,
        lastSeen: latest?.lastSeen || latest?.lastTimestamp || latest?.timestamp || latest?.receivedAt || device.lastSeen,
      };
    });
  }, [devices, latestTelemetry]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    setTelemetryError('');

    Promise.allSettled([
      fetchDevices({ signal: controller.signal }),
      fetchLatestTelemetry({ signal: controller.signal }),
    ]).then(([deviceResult, telemetryResult]) => {
      if (controller.signal.aborted) return;
      if (deviceResult.status === 'rejected') {
        setDevices([]);
        setError(deviceResult.reason.message || 'Devices could not be loaded.');
      } else {
        setDevices(deviceResult.value);
      }
      if (telemetryResult.status === 'rejected') {
        setLatestTelemetry([]);
        setTelemetryError(telemetryResult.reason.message || 'Latest sensor values could not be loaded.');
      } else {
        setLatestTelemetry(telemetryResult.value);
      }
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
      })

    return () => controller.abort();
  }, [reloadKey]);

  useEffect(() => connectTelemetrySocket({
    onStatus: (status) => {
      setSocketStatus(status);
      if (status === 'connected') setSocketError('');
    },
    onError: setSocketError,
    onPacket: (packet) => {
      if (packet.event === 'telemetry' && packet.data && typeof packet.data === 'object' && !Array.isArray(packet.data)) {
        const record = packet.data;
        if (!deviceKey(record)) return;
        setLatestTelemetry((current) => upsertLatestTelemetry(current, record).slice(0, 100));
        setTelemetryError('');
        return;
      }

      if (packet.event === 'device:status' && packet.data && typeof packet.data === 'object' && !Array.isArray(packet.data)) {
        setDevices((current) => upsertByDeviceId(current, packet.data));
        return;
      }

      if (packet.event === 'device:deleted' && packet.data && typeof packet.data === 'object') {
        const deletedKey = deviceKey(packet.data);
        setDevices((current) => current.filter((device) => deviceKey(device) !== deletedKey));
        setLatestTelemetry((current) => current.filter((record) => deviceKey(record) !== deletedKey));
      }
    },
  }), []);

  useEffect(() => {
    setSelectedDeviceId((current) => (
      current && devicesWithLatest.some((device) => deviceIdOf(device) === current)
        ? current
        : deviceIdOf(devicesWithLatest[0])
    ));
  }, [devicesWithLatest]);

  const selectedDevice = devicesWithLatest.find((device) => deviceIdOf(device) === selectedDeviceId);
  const onlineCount = devicesWithLatest.filter((device) => isOnlineStatus(device.status)).length;
  const readingCount = devicesWithLatest.reduce((total, device) => total + metricReadingsOf(device).length, 0);
  const latestTimestamp = devicesWithLatest
    .map((device) => device.latestTelemetry?.timestamp || device.latestTelemetry?.receivedAt || device.lastSeen)
    .filter(Boolean)
    .map((value) => ({ value, time: new Date(value).getTime() }))
    .filter((item) => Number.isFinite(item.time))
    .sort((left, right) => right.time - left.time)[0]?.value;
  const latestUpdate = latestTimestamp && !Number.isNaN(new Date(latestTimestamp).getTime())
    ? new Date(latestTimestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : 'Waiting for data';

  return (
    <section className="panel telemetry-panel" aria-labelledby="telemetry-panel-heading" aria-busy={loading}>
      <div className="panel-heading telemetry-panel-heading">
        <div>
          <div className="panel-title-row">
            <h2 id="telemetry-panel-heading">Live telemetry</h2>
            <span className={`telemetry-api-badge telemetry-live-${socketStatus}`} aria-live="polite" title="Real-time telemetry connection">
              <i aria-hidden="true" />{socketStatus === 'connected' ? 'Live' : socketStatus === 'connecting' ? 'Connecting' : 'Reconnecting'}
            </span>
          </div>
          <p>{loading ? 'Loading device readings…' : `${devicesWithLatest.length} ${devicesWithLatest.length === 1 ? 'device' : 'devices'} · latest reported values`}</p>
        </div>
        <button
          className="telemetry-refresh"
          type="button"
          onClick={() => setReloadKey((current) => current + 1)}
          disabled={loading}
          aria-label="Refresh telemetry"
          title="Refresh telemetry"
        >
          <RefreshCw size={15} aria-hidden="true" />
        </button>
      </div>

      <div className="telemetry-summary-strip" aria-label="Live device summary">
        <div className="telemetry-summary-item">
          <span className="telemetry-summary-indicator" />
          <strong>{loading ? '—' : `${onlineCount}/${devicesWithLatest.length}`}</strong>
          <span>online</span>
        </div>
        <div className="telemetry-summary-item">
          <Activity size={13} aria-hidden="true" />
          <strong>{loading ? '—' : readingCount}</strong>
          <span>reported metrics</span>
        </div>
        <div className="telemetry-summary-updated">Updated {loading ? '—' : latestUpdate}</div>
      </div>

      {loading ? <TelemetrySkeleton /> : error ? (
        <div className="telemetry-state telemetry-error" role="alert">
          <strong>Telemetry is unavailable</strong>
          <p>{error}</p>
          <button className="button button-secondary" type="button" onClick={() => setReloadKey((current) => current + 1)}>
            Try again
          </button>
        </div>
      ) : devices.length ? (
        <>
          <div className="telemetry-reading-grid">
            {devicesWithLatest.map((device, index) => (
              <TelemetryDeviceCard
                device={device}
                key={deviceIdOf(device) || `${device.name || 'device'}-${index}`}
                selected={deviceIdOf(device) === selectedDeviceId}
                onSelect={() => setSelectedDeviceId(deviceIdOf(device))}
              />
            ))}
          </div>
          {telemetryError && <p className="telemetry-panel-warning" role="status">Latest sensor values could not be refreshed: {telemetryError}</p>}
          {(socketStatus !== 'connected' || socketError) && <p className="telemetry-panel-warning" role="status">{socketStatus === 'connected' ? 'The live stream reported an error.' : 'Live updates are reconnecting; showing the latest API data.'}{socketError ? ` ${socketError}` : ''}</p>}
          <TelemetryHistory
            deviceId={selectedDeviceId}
            deviceName={selectedDevice?.name || selectedDeviceId}
            unit={selectedDevice?.unit || selectedDevice?.latestTelemetry?.unit || ''}
            liveRecord={selectedDevice?.latestTelemetry}
          />
          <p className="telemetry-panel-footnote">Current values load from the NexusFlow API and update in real time when the stream is connected.</p>
        </>
      ) : (
        <div className="telemetry-state telemetry-empty">
          <span className="telemetry-empty-icon"><Radio size={19} aria-hidden="true" /></span>
          <strong>No device readings yet</strong>
          <p>Register a device to see its latest sensor reading here.</p>
          {onOpenDevices && <button className="button button-secondary" type="button" onClick={onOpenDevices}>Open devices</button>}
        </div>
      )}
    </section>
  );
}
