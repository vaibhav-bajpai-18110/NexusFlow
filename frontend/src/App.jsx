import { useEffect, useState } from 'react';
import {
  Activity,
  ArrowUpRight,
  Bell,
  Check,
  ChevronDown,
  Cpu,
  Plus,
  Radio,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Thermometer,
  Workflow,
} from 'lucide-react';
import Sidebar from './components/Sidebar.jsx';
import Navbar from './components/Navbar.jsx';
import MetricCard from './components/MetricCard.jsx';
import WorkflowCanvas from './components/WorkflowCanvas.jsx';
import NodeInformationPanel from './components/NodeInformationPanel.jsx';
import DeviceRegistrationForm from './components/DeviceRegistrationForm.jsx';
import DeviceList from './components/DeviceList.jsx';
import TelemetryPanel from './components/TelemetryPanel.jsx';
import RuleManagement from './components/RuleManagement.jsx';
import { fetchDevice, fetchDevices, registerDevice } from './services/deviceApi.js';
import { createRule, fetchRules } from './services/ruleApi.js';

const pageCopy = {
  Devices: {
    eyebrow: 'Connected fleet',
    title: 'Device Management',
    description: 'Register devices and review their IDs, types, and connection status.',
    icon: Cpu,
  },
  Rules: {
    eyebrow: 'Automation',
    title: 'Rules Management',
    description: 'Create threshold rules to monitor device metrics.',
    icon: SlidersHorizontal,
  },
  Pipelines: {
    eyebrow: 'Visual editor',
    title: 'Pipelines',
    description: 'Connect sensors, processing steps, rules, and actions on a visual canvas.',
    icon: Workflow,
  },
  Alerts: {
    eyebrow: 'Rule engine output',
    title: 'Alert Center',
    description: 'Review critical, warning, and resolved events from the demo workflow.',
    icon: Bell,
  },
  Activity: {
    eyebrow: 'Execution history',
    title: 'Activity',
    description: 'Follow device and pipeline events as they move through NexusFlow.',
    icon: Activity,
  },
  Settings: {
    eyebrow: 'Workspace',
    title: 'Settings',
    description: 'Workspace settings will connect to the project services in a later step.',
    icon: ShieldCheck,
  },
};

const metrics = [
  { label: 'Devices online', value: '24', note: 'Connected devices', icon: Cpu, tone: 'violet' },
  { label: 'Active pipelines', value: '08', note: 'Running now', icon: Workflow, tone: 'cyan' },
  { label: 'Open alerts', value: '03', note: 'Review alert center', icon: Bell, tone: 'amber' },
  { label: 'Events today', value: '1.2k', note: 'Simulator sample', icon: Activity, tone: 'green' },
];

const events = [
  {
    icon: Thermometer,
    tone: 'amber',
    title: 'Turbine 01 · High temp',
    detail: 'Temperature above 80°C · Critical',
    value: '85°C',
  },
  {
    icon: Radio,
    tone: 'green',
    title: 'Motor 02 · Online',
    detail: 'Vibration reading · 2.1 mm/s',
    value: 'Online',
  },
  {
    icon: Workflow,
    tone: 'blue',
    title: 'Pipeline · Deployed',
    detail: 'Temperature Safety',
    value: 'Ready',
  },
  {
    icon: Bell,
    tone: 'violet',
    title: 'Sensor 03 · Warning',
    detail: 'Reading approaching its configured limit',
    value: 'Review',
  },
];

const alerts = [
  { level: 'Critical', device: 'Turbine 01', message: 'Temperature above threshold', value: '85°C', tone: 'critical' },
  { level: 'Warning', device: 'Motor 02', message: 'Vibration approaching limit', value: '2.1 mm/s', tone: 'warning' },
  { level: 'Resolved', device: 'Pump 03', message: 'Device connection restored', value: 'Recovered', tone: 'resolved' },
];

function readSavedTheme() {
  try {
    return window.localStorage.getItem('nexusflow-theme') === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

function EventList({ compact = false }) {
  return (
    <div className={compact ? 'event-list event-list-compact' : 'event-list'}>
      {events.map((event) => {
        const Icon = event.icon;
        return (
          <article className="event-item" key={event.title}>
            <div className={'event-icon event-icon-' + event.tone}><Icon size={15} strokeWidth={2.1} /></div>
            <div className="event-copy">
              <h3>{event.title}</h3>
              <p>{event.detail}</p>
            </div>
            <span className="event-value">{event.value}</span>
          </article>
        );
      })}
    </div>
  );
}

function Overview({ onOpenPipelines, onOpenActivity, onOpenDevices }) {
  return (
    <>
      <section className="page-heading">
        <div>
          <p className="eyebrow">NexusFlow · Overview</p>
          <h1>Operations Overview</h1>
          <p className="page-description">Monitor device health, temperature telemetry, and active pipelines.</p>
        </div>
        <div className="heading-actions">
          <div className="system-pill"><span className="system-pulse" /> Telemetry · NexusFlow API</div>
          <button className="button button-primary" onClick={onOpenPipelines}>
            <Plus size={16} strokeWidth={2.4} /> New pipeline
          </button>
        </div>
      </section>

      <section className="metrics-grid" aria-label="Operations metrics">
        {metrics.map((metric) => <MetricCard key={metric.label} {...metric} />)}
      </section>

      <section className="dashboard-grid">
        <TelemetryPanel onOpenDevices={onOpenDevices} />

        <div className="panel activity-panel">
          <div className="panel-heading activity-heading">
            <div>
              <h2>Recent events</h2>
              <p>Signals and actions from the demo workspace</p>
            </div>
            <button className="icon-button panel-more" aria-label="Event options"><ChevronDown size={17} /></button>
          </div>
          <EventList compact />
          <button className="activity-link" onClick={onOpenActivity}>
            View all activity <ArrowUpRight size={14} />
          </button>
        </div>
      </section>

      <section className="bottom-strip">
        <div className="bottom-strip-icon"><Sparkles size={16} /></div>
        <div>
          <strong>Demo runs without physical hardware</strong>
          <span>The telemetry simulator provides repeatable sample readings for the pipeline.</span>
        </div>
        <button className="subtle-button" onClick={onOpenPipelines}>Open pipeline <ArrowUpRight size={14} /></button>
      </section>
    </>
  );
}

function deviceIdOf(device) {
  return device?.deviceId || device?.id || '';
}

function asDeviceNode(device) {
  if (!device) return null;
  const deviceId = deviceIdOf(device);
  return {
    nodeType: 'device',
    category: 'DEVICE',
    title: device.name || deviceId,
    deviceName: device.name || deviceId,
    deviceId,
    deviceType: device.type || device.deviceType || 'Device',
    connectionStatus: device.status || 'unknown',
    readingLabel: 'Latest reading',
    reading: device.lastValue ?? '—',
    unit: device.unit || '',
    location: device.location,
    lastSeen: device.lastSeen,
    description: device.description || '',
  };
}

function DevicesPage({ setNotice }) {
  const [devices, setDevices] = useState([]);
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState('');
  const [listRetry, setListRetry] = useState(0);
  const [selectedDeviceId, setSelectedDeviceId] = useState('');
  const [deviceDetails, setDeviceDetails] = useState(null);
  const [deviceDetailsId, setDeviceDetailsId] = useState('');
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [detailsError, setDetailsError] = useState('');
  const [detailsRetry, setDetailsRetry] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setListLoading(true);
    setListError('');

    fetchDevices({ signal: controller.signal })
      .then((result) => {
        setDevices(result);
        setSelectedDeviceId((currentId) => (
          currentId && result.some((device) => deviceIdOf(device) === currentId)
            ? currentId
            : deviceIdOf(result[0])
        ));
      })
      .catch((error) => {
        if (error.name === 'AbortError') return;
        setDevices([]);
        setSelectedDeviceId('');
        setListError(error.message || 'The device list could not be loaded.');
      })
      .finally(() => {
        if (!controller.signal.aborted) setListLoading(false);
      });

    return () => controller.abort();
  }, [listRetry]);

  useEffect(() => {
    if (!selectedDeviceId) {
      setDeviceDetails(null);
      setDeviceDetailsId('');
      setDetailsError('');
      setDetailsLoading(false);
      return undefined;
    }

    const controller = new AbortController();
    setDeviceDetails(null);
    setDeviceDetailsId(selectedDeviceId);
    setDetailsLoading(true);
    setDetailsError('');

    fetchDevice(selectedDeviceId, { signal: controller.signal })
      .then((device) => setDeviceDetails(device))
      .catch((error) => {
        if (error.name === 'AbortError') return;
        setDetailsError(error.message || 'Device details could not be loaded.');
      })
      .finally(() => {
        if (!controller.signal.aborted) setDetailsLoading(false);
      });

    return () => controller.abort();
  }, [selectedDeviceId, detailsRetry]);

  const handleRegisterDevice = async (device) => {
    const createdDevice = await registerDevice(device);
    const createdId = deviceIdOf(createdDevice);
    if (!createdId) throw new Error('The API created the device but did not return its deviceId.');

    setDevices((currentDevices) => [
      createdDevice,
      ...currentDevices.filter((currentDevice) => deviceIdOf(currentDevice) !== createdId),
    ]);
    setListError('');
    setSelectedDeviceId(createdId);
    setListRetry((current) => current + 1);
    setNotice(`${createdDevice.name || createdId} registered successfully.`);
  };

  const displayedDevice = deviceDetailsId === selectedDeviceId ? deviceDetails : null;
  const showingDetailsLoading = Boolean(selectedDeviceId) && (detailsLoading || deviceDetailsId !== selectedDeviceId);

  return (
    <section className="device-management-grid" aria-label="Device management">
      <DeviceRegistrationForm existingDevices={devices} onRegister={handleRegisterDevice} />
      <div className="device-dashboard-column">
        <DeviceList
          devices={devices}
          loading={listLoading}
          error={listError}
          selectedDeviceId={selectedDeviceId}
          onSelect={setSelectedDeviceId}
          onRetry={() => setListRetry((current) => current + 1)}
        />
        <NodeInformationPanel
          node={asDeviceNode(displayedDevice)}
          loading={showingDetailsLoading}
          error={deviceDetailsId === selectedDeviceId ? detailsError : ''}
          onRetry={() => setDetailsRetry((current) => current + 1)}
          heading="Device details"
          emptyHint={listError ? 'Device details will appear when the API is reachable.' : 'Select a device to see its details.'}
          extendedDeviceDetails
        />
      </div>
    </section>
  );
}

function RulesPage() {
  const [devices, setDevices] = useState([]);
  const [devicesLoading, setDevicesLoading] = useState(true);
  const [devicesError, setDevicesError] = useState('');
  const [devicesRetry, setDevicesRetry] = useState(0);
  const [rules, setRules] = useState([]);
  const [rulesLoading, setRulesLoading] = useState(true);
  const [rulesError, setRulesError] = useState('');
  const [rulesRetry, setRulesRetry] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setDevicesLoading(true);
    setDevicesError('');

    fetchDevices({ signal: controller.signal })
      .then(setDevices)
      .catch((error) => {
        if (error.name === 'AbortError') return;
        setDevices([]);
        setDevicesError(error.message || 'Device options could not be loaded.');
      })
      .finally(() => {
        if (!controller.signal.aborted) setDevicesLoading(false);
      });

    return () => controller.abort();
  }, [devicesRetry]);

  useEffect(() => {
    const controller = new AbortController();
    setRulesLoading(true);
    setRulesError('');

    fetchRules({ signal: controller.signal })
      .then(setRules)
      .catch((error) => {
        if (error.name === 'AbortError') return;
        setRules([]);
        setRulesError(error.message || 'Rules could not be loaded.');
      })
      .finally(() => {
        if (!controller.signal.aborted) setRulesLoading(false);
      });

    return () => controller.abort();
  }, [rulesRetry]);

  const handleCreateRule = async (rule) => {
    const created = await createRule(rule);
    setRules((currentRules) => [
      created,
      ...currentRules.filter((currentRule) => (currentRule.ruleId || currentRule._id || currentRule.id) !== (created.ruleId || created._id || created.id)),
    ]);
    setRulesError('');
    setRulesRetry((current) => current + 1);
    return created;
  };

  return (
    <RuleManagement
      devices={devices}
      devicesLoading={devicesLoading}
      devicesError={devicesError}
      onRetryDevices={() => setDevicesRetry((current) => current + 1)}
      rules={rules}
      rulesLoading={rulesLoading}
      rulesError={rulesError}
      onRetryRules={() => setRulesRetry((current) => current + 1)}
      onCreateRule={handleCreateRule}
      rulesApiAvailable
    />
  );
}

function AlertsPage() {
  return (
    <section className="panel data-panel">
      <div className="panel-heading data-panel-heading">
        <div><h2>Alert Center</h2><p>Rule results and device events</p></div>
        <span className="demo-label">SIMULATOR DATA</span>
      </div>
      <div className="alert-list">
        {alerts.map((alert) => (
          <article className="alert-row" key={alert.device}>
            <span className={'alert-level alert-level-' + alert.tone}>{alert.level}</span>
            <div className="alert-copy"><strong>{alert.device}</strong><span>{alert.message}</span></div>
            <span className="alert-reading">{alert.value}</span>
            <ArrowUpRight size={15} className="alert-open-icon" />
          </article>
        ))}
      </div>
      <p className="panel-footnote">Critical demo event: Turbine 01 sample is 85°C against an 80°C threshold.</p>
    </section>
  );
}

const nodeLibrary = [
  { type: 'sensor', icon: Radio, label: 'Sensor', detail: 'Read device data' },
  { type: 'filter', icon: Activity, label: 'Filter', detail: 'Average last 5 values' },
  { type: 'threshold', icon: Workflow, label: 'Threshold', detail: 'Compare with a limit' },
  { type: 'alert', icon: Bell, label: 'Alert', detail: 'Create an event' },
];

function PipelineWorkspace({ setNotice }) {
  const [selectedNode, setSelectedNode] = useState({
    nodeType: 'device',
    icon: Radio,
    tone: 'device',
    category: 'SENSOR',
    title: 'Turbine 01',
    deviceName: 'Turbine 01',
    deviceId: 'TURBINE_001',
    connectionStatus: 'Online',
    description: 'Temperature sensor',
    readingLabel: 'Latest sample',
    reading: '85°C',
  });

  return (
    <>
      <div className="pipeline-toolbar">
        <div className="pipeline-name"><span className="pipeline-state-dot" /><div><strong>Temperature Safety</strong><small>Sample pipeline · simulator source</small></div></div>
        <div className="pipeline-actions">
          <button className="button button-secondary" onClick={() => setNotice('This frontend demo does not save pipelines to a backend yet.')}>Save</button>
          <button className="button button-secondary" onClick={() => setNotice('Demo test: 85°C is above the configured 80°C threshold.')}>Test</button>
          <button className="button button-primary" onClick={() => setNotice('The UI is ready; deployment will connect when the backend is available.')}>Deploy</button>
        </div>
      </div>
      <section className="pipeline-editor">
        <aside className="node-library">
          <div className="editor-section-heading"><strong>Node library</strong><span>Drag to canvas</span></div>
          {nodeLibrary.map(({ type, icon: Icon, label, detail }) => (
            <button
              className="library-node"
              key={type}
              draggable
              onDragStart={(event) => {
                event.dataTransfer.setData('application/reactflow', type);
                event.dataTransfer.effectAllowed = 'move';
              }}
            >
              <span className={'library-icon library-icon-' + type}><Icon size={15} /></span>
              <span><strong>{label}</strong><small>{detail}</small></span>
            </button>
          ))}
          <div className="library-hint">Drag a node onto the canvas to add it to this sample flow.</div>
        </aside>

        <div className="pipeline-canvas-column">
          <div className="canvas-toolbar"><span><span className="canvas-dot" />Temperature Safety</span><span>Drag nodes · connect ports · zoom canvas</span></div>
          <WorkflowCanvas onNodeSelect={setSelectedNode} />
          <div className="canvas-footer"><span>4 steps · 3 connections</span><span>Illustrative sample pipeline</span></div>
        </div>

        <NodeInformationPanel node={selectedNode} />
      </section>
    </>
  );
}

function ActivityPage() {
  return (
    <section className="panel data-panel">
      <div className="panel-heading data-panel-heading">
        <div><h2>Execution history</h2><p>Recent sample telemetry and pipeline events</p></div>
        <span className="demo-label">SIMULATOR DATA</span>
      </div>
      <EventList />
      <p className="panel-footnote">Full execution history will be persisted by the backend service.</p>
    </section>
  );
}

function SettingsPage() {
  return (
    <section className="placeholder-panel">
      <div className="placeholder-icon"><ShieldCheck size={24} /></div>
      <p className="eyebrow">Workspace</p>
      <h2>Settings will connect to the project services later</h2>
      <p>The current frontend uses sample workspace data while the backend and database are built.</p>
    </section>
  );
}

export default function App() {
  const [activeView, setActiveView] = useState('Overview');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [notice, setNotice] = useState('');
  const [theme, setTheme] = useState(readSavedTheme);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      window.localStorage.setItem('nexusflow-theme', theme);
    } catch {
      // The selected theme still works when browser storage is unavailable.
    }
  }, [theme]);

  const handleNavigate = (view) => {
    setActiveView(view);
    setMobileNavOpen(false);
  };

  const currentPage = activeView === 'Overview' ? null : pageCopy[activeView];

  return (
    <div className="app-shell">
      <Sidebar activeItem={activeView} onNavigate={handleNavigate} mobileOpen={mobileNavOpen} />
      {mobileNavOpen && <button className="mobile-scrim" aria-label="Close menu" onClick={() => setMobileNavOpen(false)} />}
      <div className="app-main">
        <Navbar
          activeView={activeView}
          theme={theme}
          onOpenMobileMenu={() => setMobileNavOpen(true)}
          onNotificationClick={() => setNotice('This demo has no unseen notifications.')}
          onToggleTheme={() => setTheme((current) => current === 'dark' ? 'light' : 'dark')}
        />

        <main className="page-content">
          {activeView === 'Overview' ? (
            <Overview
              onOpenPipelines={() => handleNavigate('Pipelines')}
              onOpenActivity={() => handleNavigate('Activity')}
              onOpenDevices={() => handleNavigate('Devices')}
            />
          ) : (
            <>
              <section className="page-heading">
                <div><p className="eyebrow">{currentPage.eyebrow}</p><h1>{currentPage.title}</h1><p className="page-description">{currentPage.description}</p></div>
                <div className="heading-actions"><div className="system-pill"><span className="system-pulse" />{activeView === 'Devices' ? 'NexusFlow API' : activeView === 'Rules' ? 'API connection pending' : 'Simulator sample data'}</div></div>
              </section>
              {activeView === 'Devices' && <DevicesPage setNotice={setNotice} />}
              {activeView === 'Rules' && <RulesPage />}
              {activeView === 'Pipelines' && <PipelineWorkspace setNotice={setNotice} />}
              {activeView === 'Alerts' && <AlertsPage />}
              {activeView === 'Activity' && <ActivityPage />}
              {activeView === 'Settings' && <SettingsPage />}
            </>
          )}
        </main>
      </div>
      {notice && (
        <div className="toast" role="status">
          <span><Check size={15} /></span>{notice}
          <button aria-label="Dismiss notification" onClick={() => setNotice('')}>×</button>
        </div>
      )}
    </div>
  );
}
