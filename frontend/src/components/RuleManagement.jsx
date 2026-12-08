import { useMemo, useState } from 'react';
import { AlertCircle, Check, Clock3, ListFilter, Pencil, Plus, Power, RefreshCw, SlidersHorizontal, Trash2, X } from 'lucide-react';
import './RuleManagement.css';

const metrics = [
  { value: 'temperature', label: 'Temperature' },
  { value: 'humidity', label: 'Humidity' },
  { value: 'pressure', label: 'Pressure' },
  { value: 'vibration', label: 'Vibration' },
  { value: 'reading', label: 'Device reading' },
];

const conditions = [
  { value: 'greater_than', label: 'Greater than (>)' },
  { value: 'greater_than_or_equal', label: 'Greater than or equal (≥)' },
  { value: 'less_than', label: 'Less than (<)' },
  { value: 'less_than_or_equal', label: 'Less than or equal (≤)' },
  { value: 'equal_to', label: 'Equal to (=)' },
  { value: 'not_equal_to', label: 'Not equal to (≠)' },
];

const severities = [
  { value: 'info', label: 'Informational' },
  { value: 'warning', label: 'Warning' },
  { value: 'critical', label: 'Critical' },
];

const initialForm = { name: '', deviceId: '', metric: '', condition: 'greater_than', threshold: '', severity: 'warning' };

function idOf(device) {
  return device?.deviceId || device?.id || '';
}

function deviceIdFromRule(rule) {
  return rule?.deviceId || rule?.device?.deviceId || rule?.device?.id || '';
}

function ruleIdOf(rule) {
  return String(rule?.ruleId || rule?.id || rule?._id || '');
}

function isRuleEnabled(rule) {
  if (typeof rule?.enabled === 'boolean') return rule.enabled;
  if (typeof rule?.isActive === 'boolean') return rule.isActive;
  return String(rule?.status || '').toLowerCase() === 'active';
}

function formValuesForRule(rule) {
  const rawOperator = rule?.condition?.operator || rule?.condition || rule?.operator || 'greater_than';
  const operatorAliases = {
    '>': 'greater_than', gt: 'greater_than',
    '>=': 'greater_than_or_equal', gte: 'greater_than_or_equal',
    '<': 'less_than', lt: 'less_than',
    '<=': 'less_than_or_equal', lte: 'less_than_or_equal',
    '==': 'equal_to', '=': 'equal_to', eq: 'equal_to',
    '!=': 'not_equal_to', ne: 'not_equal_to', not_equal_to: 'not_equal_to',
  };
  return {
    name: rule?.name || rule?.ruleName || '',
    deviceId: deviceIdFromRule(rule),
    metric: rule?.metric || '',
    condition: operatorAliases[String(rawOperator).toLowerCase()] || 'greater_than',
    threshold: String(rule?.condition?.threshold ?? rule?.threshold ?? rule?.value ?? ''),
    severity: rule?.action?.severity || rule?.severity || 'warning',
  };
}

function executionLabel(rule) {
  const lastTriggeredAt = rule?.lastTriggeredAt || rule?.lastExecutedAt || rule?.lastExecutionAt;
  if (!lastTriggeredAt) return 'No trigger recorded';
  const date = new Date(lastTriggeredAt);
  return Number.isNaN(date.getTime()) ? 'Last trigger time unavailable' : `Last triggered ${date.toLocaleString()}`;
}

function readableCondition(condition) {
  const operator = typeof condition === 'object' && condition !== null
    ? condition.operator
    : condition;
  const operatorLabels = {
    '>': 'Greater than (>)',
    '>=': 'Greater than or equal (≥)',
    '<': 'Less than (<)',
    '<=': 'Less than or equal (≤)',
    '==': 'Equal to (=)',
    '!=': 'Not equal to (≠)',
  };
  return conditions.find((item) => item.value === operator)?.label || operatorLabels[operator] || operator || '—';
}

function conditionSymbol(condition) {
  return {
    greater_than: '>',
    greater_than_or_equal: '≥',
    less_than: '<',
    less_than_or_equal: '≤',
    equal_to: '=',
    not_equal_to: '≠',
  }[condition] || '…';
}

function metricLabel(value) {
  return String(value || '').replace(/[_-]+/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function RuleCard({ rule, device, onEdit, onToggle, onRequestDelete, onConfirmDelete, onCancelDelete, busy, confirmDelete }) {
  const name = rule.name || rule.ruleName || 'Unnamed rule';
  const deviceId = deviceIdFromRule(rule);
  const condition = rule.condition || rule.operator;
  const threshold = rule.threshold ?? rule.condition?.threshold ?? rule.value ?? '—';
  const active = isRuleEnabled(rule);
  const severity = rule.action?.severity || rule.severity || 'warning';

  return (
    <article className="rule-card">
      <span className="rule-card-icon"><SlidersHorizontal size={16} aria-hidden="true" /></span>
      <div className="rule-card-main">
        <div className="rule-card-title-row">
          <h3>{name}</h3>
          <div className="rule-card-badges">
            <span className={`rule-severity rule-severity-${severity}`}>{severity}</span>
            <span className={`rule-state${active ? '' : ' rule-state-disabled'}`}>
              <i aria-hidden="true" />{active ? 'Active' : 'Inactive'}
            </span>
          </div>
        </div>
        <p>{device?.name || rule.deviceName || deviceId || 'Device'} <span>·</span> {rule.metric || 'Metric'}</p>
        <div className="rule-expression">
          <span>{readableCondition(condition)}</span>
          <strong>{threshold}{rule.unit ? ` ${rule.unit}` : ''}</strong>
        </div>
        <div className="rule-card-footer">
          <span className="rule-execution-status"><Clock3 size={12} aria-hidden="true" />{executionLabel(rule)}</span>
          <div className="rule-card-actions">
            <button type="button" onClick={() => onEdit(rule)} disabled={busy} aria-label={`Edit ${name}`} title="Edit rule"><Pencil size={13} />Edit</button>
            <button type="button" onClick={() => onToggle(rule)} disabled={busy} aria-label={`${active ? 'Deactivate' : 'Activate'} ${name}`} title={active ? 'Deactivate rule' : 'Activate rule'}><Power size={13} />{active ? 'Deactivate' : 'Activate'}</button>
            <button className="rule-delete-action" type="button" onClick={() => onRequestDelete(rule)} disabled={busy} aria-label={`Delete ${name}`} title="Delete rule"><Trash2 size={13} />Delete</button>
          </div>
        </div>
        {confirmDelete && (
          <div className="rule-delete-confirm" role="alert">
            <span>Delete <strong>{name}</strong>?</span>
            <button type="button" onClick={onCancelDelete} disabled={busy}><X size={12} />Cancel</button>
            <button className="rule-delete-confirm-button" type="button" onClick={() => onConfirmDelete(rule)} disabled={busy}>
              {busy ? <span className="mini-spinner" aria-hidden="true" /> : <Trash2 size={12} />}
              {busy ? 'Deleting…' : 'Confirm delete'}
            </button>
          </div>
        )}
      </div>
    </article>
  );
}

export default function RuleManagement({
  devices = [],
  devicesLoading = false,
  devicesError = '',
  rules = [],
  rulesLoading = false,
  rulesError = '',
  rulesApiAvailable = false,
  onRetryRules,
  onRetryDevices,
  onCreateRule,
  onUpdateRule,
  onDeleteRule,
}) {
  const [form, setForm] = useState(initialForm);
  const [editingRuleId, setEditingRuleId] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});
  const [creating, setCreating] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [successMessage, setSuccessMessage] = useState('');
  const [operationError, setOperationError] = useState('');
  const [pendingRuleId, setPendingRuleId] = useState('');
  const [deleteConfirmId, setDeleteConfirmId] = useState('');
  const devicesById = useMemo(() => new Map(devices.map((device) => [idOf(device), device])), [devices]);
  const selectedDevice = devicesById.get(form.deviceId);
  const deviceMetricData = selectedDevice?.latestTelemetry?.metrics || selectedDevice?.lastMetrics;
  const metricOptions = [...new Map([
    ...metrics,
    ...(deviceMetricData && typeof deviceMetricData === 'object' && !Array.isArray(deviceMetricData)
      ? Object.keys(deviceMetricData).map((value) => ({ value, label: metricLabel(value) }))
      : []),
  ].map((item) => [item.value.toLowerCase(), item])).values()];

  const changeField = (event) => {
    const { name, value } = event.target;
    setForm((current) => ({ ...current, [name]: value }));
    setFieldErrors((current) => current[name] ? { ...current, [name]: '' } : current);
    setSubmitError('');
    setSuccessMessage('');
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    const nextErrors = {};
    if (form.name.trim().length < 2) nextErrors.name = 'Enter at least 2 characters for the rule name.';
    if (!form.deviceId) nextErrors.deviceId = 'Select a device.';
    if (!form.metric) nextErrors.metric = 'Select a metric.';
    if (!form.condition) nextErrors.condition = 'Select a condition.';
    if (form.threshold === '' || !Number.isFinite(Number(form.threshold))) nextErrors.threshold = 'Enter a valid threshold.';
    setFieldErrors(nextErrors);
    if (Object.keys(nextErrors).length) return;
    if (!rulesApiAvailable || (editingRuleId ? !onUpdateRule : !onCreateRule)) {
      setSubmitError(editingRuleId ? 'Rule editing is unavailable until the backend API is connected.' : 'Rule creation will be available when the backend API is connected.');
      return;
    }

    setCreating(true);
    setSubmitError('');
    setSuccessMessage('');
    try {
      const payload = {
        name: form.name.trim(),
        deviceId: form.deviceId,
        metric: form.metric.trim(),
        condition: form.condition,
        threshold: Number(form.threshold),
        action: { type: 'alert', severity: form.severity },
      };
      if (editingRuleId) await onUpdateRule(editingRuleId, payload);
      else await onCreateRule(payload);
      setForm(initialForm);
      setEditingRuleId('');
      setFieldErrors({});
      setSuccessMessage(editingRuleId ? 'Rule updated successfully.' : 'Rule created successfully.');
    } catch (error) {
      setSubmitError(error.message || 'The rule could not be created.');
    } finally {
      setCreating(false);
    }
  };

  const beginEdit = (rule) => {
    setEditingRuleId(ruleIdOf(rule));
    setForm(formValuesForRule(rule));
    setFieldErrors({});
    setSubmitError('');
    setSuccessMessage('');
    setOperationError('');
    document.getElementById('rules-editor-heading')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const cancelEdit = () => {
    setEditingRuleId('');
    setForm(initialForm);
    setFieldErrors({});
    setSubmitError('');
    setSuccessMessage('');
  };

  const toggleRule = async (rule) => {
    const ruleId = ruleIdOf(rule);
    if (!ruleId || !onUpdateRule) return;
    setPendingRuleId(ruleId);
    setOperationError('');
    try {
      await onUpdateRule(ruleId, { enabled: !isRuleEnabled(rule) });
    } catch (error) {
      setOperationError(error.message || 'The rule status could not be updated.');
    } finally {
      setPendingRuleId('');
    }
  };

  const confirmDelete = async (rule) => {
    const ruleId = ruleIdOf(rule);
    if (!ruleId || !onDeleteRule) return;
    setPendingRuleId(ruleId);
    setOperationError('');
    try {
      await onDeleteRule(ruleId);
      setDeleteConfirmId('');
      if (editingRuleId === ruleId) cancelEdit();
    } catch (error) {
      setOperationError(error.message || 'The rule could not be deleted.');
    } finally {
      setPendingRuleId('');
    }
  };

  return (
    <section className="rules-management-grid" aria-label="Rules management">
      <form className="panel rule-form-panel" onSubmit={handleSubmit} noValidate aria-busy={creating}>
        <div className="rule-form-heading" id="rules-editor-heading">
          <span className="rule-form-icon">{editingRuleId ? <Pencil size={16} aria-hidden="true" /> : <Plus size={17} aria-hidden="true" />}</span>
          <div>
            <h2>{editingRuleId ? 'Edit rule' : 'Create a rule'}</h2>
            <p>{editingRuleId ? 'Update the device condition and alert settings.' : 'Set a threshold condition for a device metric.'}</p>
          </div>
        </div>

        <div className={`rule-field${fieldErrors.name ? ' rule-field-invalid' : ''}`}>
          <label htmlFor="rule-name">Rule name</label>
          <input id="rule-name" name="name" value={form.name} onChange={changeField} maxLength={100} placeholder="e.g. High temperature alert" aria-invalid={Boolean(fieldErrors.name)} />
          {fieldErrors.name && <span className="rule-field-error" role="alert">{fieldErrors.name}</span>}
        </div>

        <div className={`rule-field${fieldErrors.deviceId ? ' rule-field-invalid' : ''}`}>
          <label htmlFor="rule-device">Device</label>
          <select id="rule-device" name="deviceId" value={form.deviceId} onChange={changeField} disabled={devicesLoading || devices.length === 0} aria-invalid={Boolean(fieldErrors.deviceId)}>
            <option value="">{devicesLoading ? 'Loading devices…' : devices.length ? 'Choose a device' : 'No devices available'}</option>
            {devices.map((device) => {
              const deviceId = idOf(device);
              return <option value={deviceId} key={deviceId}>{device.name || deviceId}</option>;
            })}
          </select>
          {fieldErrors.deviceId && <span className="rule-field-error" role="alert">{fieldErrors.deviceId}</span>}
          {devicesError && (
            <span className="rule-field-note rule-field-note-error">
              Device options could not be loaded: {devicesError}
              {onRetryDevices && <button className="rule-inline-retry" type="button" onClick={onRetryDevices}>Retry</button>}
            </span>
          )}
          {!devicesLoading && !devicesError && devices.length === 0 && <span className="rule-field-note">Add a device before creating a rule.</span>}
        </div>

        <div className="rule-form-row">
          <div className={`rule-field${fieldErrors.metric ? ' rule-field-invalid' : ''}`}>
            <label htmlFor="rule-metric">Metric</label>
            <input id="rule-metric" name="metric" type="text" list="rule-metric-options" value={form.metric} onChange={changeField} maxLength={50} placeholder="e.g. temperature" aria-invalid={Boolean(fieldErrors.metric)} />
            <datalist id="rule-metric-options">
              {metricOptions.map((metric) => <option value={metric.value} key={metric.value}>{metric.label}</option>)}
            </datalist>
            <span className="rule-field-note">Choose a common metric or enter a custom sensor metric.</span>
            {fieldErrors.metric && <span className="rule-field-error" role="alert">{fieldErrors.metric}</span>}
          </div>
          <div className={`rule-field${fieldErrors.condition ? ' rule-field-invalid' : ''}`}>
            <label htmlFor="rule-condition">Condition</label>
            <select id="rule-condition" name="condition" value={form.condition} onChange={changeField} aria-invalid={Boolean(fieldErrors.condition)}>
              {conditions.map((condition) => <option value={condition.value} key={condition.value}>{condition.label}</option>)}
            </select>
            {fieldErrors.condition && <span className="rule-field-error" role="alert">{fieldErrors.condition}</span>}
          </div>
        </div>

        <div className="rule-field">
          <label htmlFor="rule-severity">Alert severity</label>
          <select id="rule-severity" name="severity" value={form.severity} onChange={changeField}>
            {severities.map((severity) => <option value={severity.value} key={severity.value}>{severity.label}</option>)}
          </select>
        </div>

        <div className={`rule-field${fieldErrors.threshold ? ' rule-field-invalid' : ''}`}>
          <label htmlFor="rule-threshold">Threshold</label>
          <input id="rule-threshold" name="threshold" type="number" step="any" value={form.threshold} onChange={changeField} placeholder="Enter a value" aria-invalid={Boolean(fieldErrors.threshold)} />
          {fieldErrors.threshold && <span className="rule-field-error" role="alert">{fieldErrors.threshold}</span>}
        </div>

        <div className={`rule-preview rule-preview-${form.severity}`} aria-live="polite" aria-label="Rule preview">
          <div className="rule-preview-heading"><span>Rule preview</span><span className="rule-preview-live"><i />Live</span></div>
          <p>When <strong>{selectedDevice?.name || selectedDevice?.deviceId || 'the selected device'}</strong> reports <strong>{form.metric || 'a metric'}</strong></p>
          <div className="rule-preview-condition">
            <span>{conditionSymbol(form.condition)}</span>
            <strong>{form.threshold === '' ? 'threshold' : form.threshold}</strong>
          </div>
          <p>Send a <strong>{form.severity}</strong> alert when this condition is met.</p>
        </div>

        <button className="button button-primary rule-submit" type="submit" disabled={!rulesApiAvailable || creating || devicesLoading || (!editingRuleId && devices.length === 0)}>
          {creating ? <span className="mini-spinner" aria-hidden="true" /> : <Check size={15} aria-hidden="true" />}
          {creating ? (editingRuleId ? 'Saving changes…' : 'Creating rule…') : (editingRuleId ? 'Save changes' : 'Create rule')}
        </button>
        {editingRuleId && <button className="button button-secondary rule-cancel-edit" type="button" onClick={cancelEdit} disabled={creating}>Cancel editing</button>}
        {!rulesApiAvailable && <p className="rule-api-note" role="status">Rule saving will be enabled when the backend provides a Rules API endpoint.</p>}
        {submitError && <p className="rule-submit-message rule-submit-error" role="alert"><AlertCircle size={14} />{submitError}</p>}
        {successMessage && <p className="rule-submit-message rule-submit-success" role="status"><Check size={14} />{successMessage}</p>}
      </form>

      <section className="panel rule-list-panel" aria-labelledby="rules-list-heading" aria-busy={rulesLoading}>
        <div className="panel-heading rule-list-heading">
          <div>
            <h2 id="rules-list-heading">Configured rules</h2>
            <p>{rulesLoading ? 'Fetching saved rules…' : `${rules.length} ${rules.length === 1 ? 'rule' : 'rules'} from the API`}</p>
          </div>
          {onRetryRules && <button className="rule-refresh" type="button" onClick={onRetryRules} disabled={rulesLoading} aria-label="Refresh rules"><RefreshCw size={15} /></button>}
        </div>
        {operationError && <p className="rule-operation-error" role="alert"><AlertCircle size={13} />{operationError}</p>}

        {rulesLoading ? (
          <div className="rule-list-state" role="status"><span className="large-spinner" /><strong>Loading rules</strong><p>Fetching your saved rules from NexusFlow.</p></div>
        ) : rulesError ? (
          <div className="rule-list-state rule-list-error" role="alert"><strong>Rules could not be loaded</strong><p>{rulesError}</p><button className="button button-secondary" type="button" onClick={onRetryRules}>Try again</button></div>
        ) : !rulesApiAvailable ? (
          <div className="rule-list-state rule-api-pending" role="status">
            <span className="rule-empty-icon"><ListFilter size={18} aria-hidden="true" /></span>
            <strong>Rules API connection pending</strong>
            <p>The Rules screen is ready. Saved rules will appear after the backend provides a Rules API endpoint.</p>
          </div>
        ) : rules.length ? (
          <div className="rule-list">
            {rules.map((rule, index) => {
              const ruleId = rule.ruleId || rule.id || rule._id || `${rule.name || rule.ruleName || 'rule'}-${index}`;
              const identity = ruleIdOf(rule) || ruleId;
              const busy = pendingRuleId === identity;
              return (
                <RuleCard
                  key={identity}
                  rule={rule}
                  device={devicesById.get(deviceIdFromRule(rule))}
                  onEdit={beginEdit}
                  onToggle={toggleRule}
                  onRequestDelete={(candidate) => { setDeleteConfirmId(ruleIdOf(candidate)); setOperationError(''); }}
                  onConfirmDelete={confirmDelete}
                  onCancelDelete={() => setDeleteConfirmId('')}
                  busy={busy}
                  confirmDelete={deleteConfirmId === identity}
                />
              );
            })}
          </div>
        ) : (
          <div className="rule-list-state rule-list-empty">
            <span className="rule-empty-icon"><ListFilter size={18} aria-hidden="true" /></span>
            <strong>No rules configured</strong>
            <p>Create your first rule to monitor a device metric against a threshold.</p>
          </div>
        )}
      </section>
    </section>
  );
}
