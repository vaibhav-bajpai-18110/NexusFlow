import { EventEmitter } from 'node:events';
import { WebSocket, WebSocketServer } from 'ws';
import { validateTelemetryPayload } from '../middleware/validateTelemetry.js';
import { deviceService } from './device.service.js';
import {
  getTelemetryHistoryFromDB,
  saveTelemetry,
  saveTelemetryBatch,
} from './persistence.service.js';
import { ruleEvaluationService } from './ruleEvaluation.service.js';
import { telemetryService } from './telemetry.service.js';

/**
 * WebSocket Service for real-time telemetry, device status, and alert broadcasting.
 */
export class WebSocketService extends EventEmitter {
  constructor() {
    super();
    /** @type {WebSocketServer|null} */
    this.wss = null;
    /** @type {Set<WebSocket>} */
    this.clients = new Set();
    /** @type {NodeJS.Timeout|null} */
    this.heartbeatInterval = null;
    /** Operational statistics */
    this.stats = {
      totalConnections: 0,
      totalBroadcasts: 0,
      totalTelemetryBroadcasts: 0,
      totalAlertBroadcasts: 0,
      totalDeviceStatusBroadcasts: 0,
      totalIngestedViaWs: 0,
      totalHistoryQueriesViaWs: 0,
    };

    this._boundTelemetryListener = null;
    this._boundAlertListener = null;
    this._boundDeviceUpdateListener = null;
    this._boundDeviceStatusListener = null;
    this._boundDeviceDeletedListener = null;
  }

  /**
   * Initializes WebSocket server attached to an existing HTTP server.
   * @param {import('node:http').Server} httpServer
   * @param {object} [options]
   * @param {string} [options.path='/ws']
   * @returns {WebSocketServer}
   */
  init(httpServer, options = {}) {
    if (this.wss) {
      return this.wss;
    }

    const wsPath = options.path || '/ws';

    // Support both specific path /ws and general upgrade
    this.wss = new WebSocketServer({
      server: httpServer,
      path: wsPath,
      ...options,
    });

    this.wss.on('connection', (ws, req) => {
      this._handleConnection(ws, req);
    });

    this.wss.on('error', (err) => {
      console.error('[WebSocket] Server error:', err.message);
      this.emit('error', err);
    });

    // Start heartbeat interval (every 30 seconds)
    this.heartbeatInterval = setInterval(() => {
      this._checkHeartbeats();
    }, 30000);

    // Wire up domain event listeners for real-time broadcasting
    this._bindDomainEvents();

    console.log(`[WebSocket] Real-time service initialized on path "${wsPath}"`);
    return this.wss;
  }

  /**
   * Handles a new WebSocket client connection.
   * @private
   * @param {WebSocket} ws
   * @param {import('node:http').IncomingMessage} req
   */
  _handleConnection(ws, req) {
    ws.isAlive = true;
    ws.subscribedDeviceId = null;
    ws.subscribedDeviceIds = new Set();
    ws.subscribedEvents = null;
    ws.subscribedMetrics = null;
    ws.connectedAt = new Date().toISOString();
    ws.remoteAddress = req?.socket?.remoteAddress || 'unknown';

    // Support initial URL query subscriptions, e.g. /ws?deviceId=TURBINE_001&metrics=temperature
    if (req?.url) {
      try {
        const parsedUrl = new URL(req.url, 'http://localhost');
        const singleId = parsedUrl.searchParams.get('deviceId');
        const multiIds = parsedUrl.searchParams.get('deviceIds');
        const eventsParam = parsedUrl.searchParams.get('events');
        const metricsParam = parsedUrl.searchParams.get('metrics');

        if (singleId && singleId.trim() && singleId.trim() !== '*') {
          const normalized = singleId.trim().toUpperCase();
          ws.subscribedDeviceIds.add(normalized);
          ws.subscribedDeviceId = normalized;
        }
        if (multiIds) {
          for (const id of multiIds.split(',')) {
            const trimmed = id.trim().toUpperCase();
            if (trimmed && trimmed !== '*') {
              ws.subscribedDeviceIds.add(trimmed);
            }
          }
          if (ws.subscribedDeviceIds.size === 1) {
            ws.subscribedDeviceId = Array.from(ws.subscribedDeviceIds)[0];
          }
        }
        if (eventsParam) {
          const evSet = new Set(
            eventsParam
              .split(',')
              .map((e) => e.trim())
              .filter(Boolean)
          );
          if (evSet.size > 0) {
            ws.subscribedEvents = evSet;
          }
        }
        if (metricsParam) {
          const metricSet = new Set(
            metricsParam
              .split(',')
              .map((m) => m.trim().toLowerCase())
              .filter(Boolean)
          );
          if (metricSet.size > 0) {
            ws.subscribedMetrics = metricSet;
          }
        }
      } catch {
        // Ignore malformed query string safely
      }
    }

    this.clients.add(ws);
    this.stats.totalConnections += 1;

    ws.on('pong', () => {
      ws.isAlive = true;
    });

    ws.on('message', (message) => {
      this._handleClientMessage(ws, message);
    });

    ws.on('close', () => {
      this.clients.delete(ws);
      this.emit('clientDisconnected', ws);
    });

    ws.on('error', (err) => {
      console.error('[WebSocket] Client error:', err.message);
      this.clients.delete(ws);
    });

    // Send welcome handshake message
    this._send(ws, {
      event: 'connected',
      type: 'connection',
      message: 'Connected to NexusFlow Real-Time Telemetry & Rule Engine Stream',
      clientCount: this.clients.size,
      subscriptions: {
        deviceIds:
          ws.subscribedDeviceIds.size > 0
            ? Array.from(ws.subscribedDeviceIds)
            : ['*'],
        events: ws.subscribedEvents ? Array.from(ws.subscribedEvents) : ['*'],
        metrics: ws.subscribedMetrics ? Array.from(ws.subscribedMetrics) : ['*'],
      },
      timestamp: new Date().toISOString(),
    });

    this.emit('clientConnected', ws);
  }

  /**
   * Processes incoming messages from a connected client.
   * Supports: ping, subscribe, unsubscribe, get_latest, get_history, get_stats, ingest/telemetry.
   * @private
   * @param {WebSocket} ws
   * @param {string|Buffer} rawMessage
   */
  _handleClientMessage(ws, rawMessage) {
    try {
      const parsed = JSON.parse(rawMessage.toString());
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        this._send(ws, {
          event: 'error',
          type: 'error',
          message: 'WebSocket message must be a JSON object',
          timestamp: new Date().toISOString(),
        });
        return;
      }

      const action = (parsed.action || parsed.type || parsed.event || '').toLowerCase();

      switch (action) {
        case 'ping':
          this._send(ws, {
            event: 'pong',
            type: 'pong',
            timestamp: new Date().toISOString(),
          });
          break;

        case 'subscribe':
          if (Array.isArray(parsed.events)) {
            const evSet = new Set(
              parsed.events.map((e) => String(e).trim()).filter(Boolean)
            );
            ws.subscribedEvents = evSet.size > 0 ? evSet : null;
          }
          if (Array.isArray(parsed.metrics)) {
            const metricSet = new Set(
              parsed.metrics.map((m) => String(m).trim().toLowerCase()).filter(Boolean)
            );
            ws.subscribedMetrics = metricSet.size > 0 ? metricSet : null;
          }

          if (Array.isArray(parsed.deviceIds)) {
            ws.subscribedDeviceIds.clear();
            for (const id of parsed.deviceIds) {
              const normalized = String(id).trim().toUpperCase();
              if (normalized && normalized !== '*') {
                ws.subscribedDeviceIds.add(normalized);
              }
            }
            ws.subscribedDeviceId =
              ws.subscribedDeviceIds.size === 1
                ? Array.from(ws.subscribedDeviceIds)[0]
                : null;

            const subscribedList =
              ws.subscribedDeviceIds.size > 0
                ? Array.from(ws.subscribedDeviceIds)
                : ['*'];

            this._send(ws, {
              event: 'subscribed',
              type: 'subscription',
              deviceIds: subscribedList,
              deviceId: ws.subscribedDeviceId || '*',
              events: ws.subscribedEvents ? Array.from(ws.subscribedEvents) : ['*'],
              metrics: ws.subscribedMetrics ? Array.from(ws.subscribedMetrics) : ['*'],
              message: `Subscribed to telemetry stream for: ${subscribedList.join(', ')}`,
              timestamp: new Date().toISOString(),
            });
          } else if (parsed.deviceId && parsed.deviceId !== '*') {
            const normalized = parsed.deviceId.toString().toUpperCase().trim();
            ws.subscribedDeviceIds.clear();
            ws.subscribedDeviceIds.add(normalized);
            ws.subscribedDeviceId = normalized;
            this._send(ws, {
              event: 'subscribed',
              type: 'subscription',
              deviceId: normalized,
              deviceIds: [normalized],
              events: ws.subscribedEvents ? Array.from(ws.subscribedEvents) : ['*'],
              metrics: ws.subscribedMetrics ? Array.from(ws.subscribedMetrics) : ['*'],
              message: `Subscribed to telemetry for device "${normalized}"`,
              timestamp: new Date().toISOString(),
            });
          } else {
            ws.subscribedDeviceIds.clear();
            ws.subscribedDeviceId = null;
            this._send(ws, {
              event: 'subscribed',
              type: 'subscription',
              deviceId: '*',
              deviceIds: ['*'],
              events: ws.subscribedEvents ? Array.from(ws.subscribedEvents) : ['*'],
              metrics: ws.subscribedMetrics ? Array.from(ws.subscribedMetrics) : ['*'],
              message: 'Subscribed to all devices telemetry stream',
              timestamp: new Date().toISOString(),
            });
          }
          break;

        case 'unsubscribe':
          if (parsed.deviceId) {
            const target = parsed.deviceId.toString().toUpperCase().trim();
            ws.subscribedDeviceIds.delete(target);
            if (ws.subscribedDeviceId === target) {
              ws.subscribedDeviceId =
                ws.subscribedDeviceIds.size === 1
                  ? Array.from(ws.subscribedDeviceIds)[0]
                  : null;
            }
          } else {
            ws.subscribedDeviceIds.clear();
            ws.subscribedDeviceId = null;
            ws.subscribedEvents = null;
            ws.subscribedMetrics = null;
          }

          this._send(ws, {
            event: 'unsubscribed',
            type: 'subscription',
            deviceIds:
              ws.subscribedDeviceIds.size > 0
                ? Array.from(ws.subscribedDeviceIds)
                : ['*'],
            message: 'Updated stream subscription',
            timestamp: new Date().toISOString(),
          });
          break;

        case 'ingest':
        case 'telemetry':
          this._handleWsTelemetryIngest(ws, parsed);
          break;

        case 'get_latest':
        case 'snapshot':
          {
            const latest = telemetryService.getLatest(parsed.deviceId);
            this._send(ws, {
              event: 'snapshot',
              type: 'snapshot',
              data: latest,
              timestamp: new Date().toISOString(),
            });
          }
          break;

        case 'get_history':
        case 'history':
          this._handleWsHistoryQuery(ws, parsed);
          break;

        case 'get_stats':
        case 'stats':
          this._send(ws, {
            event: 'stats',
            type: 'stats',
            data: {
              telemetry: telemetryService.getStats(),
              devices: deviceService.getStats(),
              rules: ruleEvaluationService.getStats(),
              websocket: this.getStats(),
            },
            timestamp: new Date().toISOString(),
          });
          break;

        default:
          this._send(ws, {
            event: 'ack',
            type: 'ack',
            message: `Received action: ${action}`,
            timestamp: new Date().toISOString(),
          });
          break;
      }
    } catch {
      // Non-JSON message: check if plain "ping"
      if (rawMessage.toString().trim().toLowerCase() === 'ping') {
        this._send(ws, {
          event: 'pong',
          type: 'pong',
          timestamp: new Date().toISOString(),
        });
      } else {
        this._send(ws, {
          event: 'error',
          type: 'error',
          message: 'Invalid WebSocket message format. Expected valid JSON payload.',
          timestamp: new Date().toISOString(),
        });
      }
    }
  }

  /**
   * Handles bidirectional telemetry ingestion received over WebSocket.
   * @private
   * @param {WebSocket} ws
   * @param {object} parsed
   */
  async _handleWsTelemetryIngest(ws, parsed) {
    try {
      let rawPayload = parsed.data ?? parsed.payload ?? parsed.batch;
      if (rawPayload === undefined) {
        const cloned = { ...parsed };
        delete cloned.action;
        delete cloned.type;
        delete cloned.event;
        delete cloned.requestId;
        rawPayload = cloned;
      }

      const validation = validateTelemetryPayload(rawPayload);
      if (!validation.valid) {
        this._send(ws, {
          event: 'error',
          type: 'error',
          requestId: parsed.requestId || null,
          message: validation.message,
          details: validation.errors,
          timestamp: new Date().toISOString(),
        });
        return;
      }

      if (validation.isBatch) {
        const records = await saveTelemetryBatch(validation.data);
        this.stats.totalIngestedViaWs += records.length;
        this._send(ws, {
          event: 'ingested',
          type: 'ack',
          requestId: parsed.requestId || null,
          count: records.length,
          data: records,
          timestamp: new Date().toISOString(),
        });
      } else {
        const record = await saveTelemetry(validation.data);
        this.stats.totalIngestedViaWs += 1;
        this._send(ws, {
          event: 'ingested',
          type: 'ack',
          requestId: parsed.requestId || null,
          count: 1,
          data: record,
          timestamp: new Date().toISOString(),
        });
      }
    } catch (err) {
      this._send(ws, {
        event: 'error',
        type: 'error',
        requestId: parsed.requestId || null,
        message: err.message || 'Failed to ingest telemetry over WebSocket',
        timestamp: new Date().toISOString(),
      });
    }
  }

  /**
   * Handles telemetry history queries over WebSocket.
   * @private
   * @param {WebSocket} ws
   * @param {object} parsed
   */
  async _handleWsHistoryQuery(ws, parsed) {
    try {
      const result = await getTelemetryHistoryFromDB({
        deviceId: parsed.deviceId,
        metric: parsed.metric,
        sort: parsed.sort || 'desc',
        limit: parsed.limit || 50,
        page: parsed.page || 1,
      });
      this.stats.totalHistoryQueriesViaWs += 1;
      this._send(ws, {
        event: 'history',
        type: 'history',
        requestId: parsed.requestId || null,
        count: result.records.length,
        pagination: {
          total: result.total,
          page: result.page,
          limit: result.limit,
          totalPages: result.totalPages,
        },
        data: result.records,
        timestamp: new Date().toISOString(),
      });
    } catch (err) {
      this._send(ws, {
        event: 'error',
        type: 'error',
        requestId: parsed.requestId || null,
        message: err.message || 'Failed to fetch telemetry history',
        timestamp: new Date().toISOString(),
      });
    }
  }

  /**
   * Safely sends JSON payload to a specific WebSocket client.
   * @private
   * @param {WebSocket} ws
   * @param {object} payload
   */
  _send(ws, payload) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      try {
        ws.send(JSON.stringify(payload));
      } catch (err) {
        console.error('[WebSocket] Failed to send message:', err.message);
      }
    }
  }

  /**
   * Checks heartbeat status of all connected sockets and closes dead ones.
   * @private
   */
  _checkHeartbeats() {
    for (const ws of this.clients) {
      if (ws.isAlive === false) {
        this.clients.delete(ws);
        ws.terminate();
      } else {
        ws.isAlive = false;
        try {
          ws.ping();
        } catch {
          this.clients.delete(ws);
          ws.terminate();
        }
      }
    }
  }

  /**
   * Binds to telemetryService, ruleEvaluationService, and deviceService events
   * to automatically broadcast real-time events.
   * @private
   */
  _bindDomainEvents() {
    // 1. Live Telemetry Broadcasting
    this._boundTelemetryListener = (record) => {
      this.broadcastTelemetry(record);
    };
    telemetryService.on('telemetry', this._boundTelemetryListener);

    // 2. Real-Time Alert Broadcasting
    this._boundAlertListener = (alertResult) => {
      this.broadcastAlert(alertResult);
    };
    ruleEvaluationService.on('alert', this._boundAlertListener);

    // 3. Device Status & Lifecycle Broadcasting
    this._boundDeviceUpdateListener = (deviceRecord) => {
      this.broadcastDeviceStatus(deviceRecord);
    };
    deviceService.on('deviceUpdated', this._boundDeviceUpdateListener);
    deviceService.on('deviceTelemetryUpdated', this._boundDeviceUpdateListener);
    deviceService.on('deviceDiscovered', this._boundDeviceUpdateListener);

    this._boundDeviceStatusListener = (deviceRecord) => {
      this.broadcastDeviceStatus(deviceRecord);
    };
    deviceService.on('deviceCreated', this._boundDeviceStatusListener);

    this._boundDeviceDeletedListener = (deviceRecord) => {
      this.broadcast('device:deleted', deviceRecord, deviceRecord?.deviceId);
    };
    deviceService.on('deviceDeleted', this._boundDeviceDeletedListener);
  }

  /**
   * Unbinds domain event listeners.
   * @private
   */
  _unbindDomainEvents() {
    if (this._boundTelemetryListener) {
      telemetryService.off('telemetry', this._boundTelemetryListener);
      this._boundTelemetryListener = null;
    }
    if (this._boundAlertListener) {
      ruleEvaluationService.off('alert', this._boundAlertListener);
      this._boundAlertListener = null;
    }
    if (this._boundDeviceUpdateListener) {
      deviceService.off('deviceUpdated', this._boundDeviceUpdateListener);
      deviceService.off('deviceTelemetryUpdated', this._boundDeviceUpdateListener);
      deviceService.off('deviceDiscovered', this._boundDeviceUpdateListener);
      this._boundDeviceUpdateListener = null;
    }
    if (this._boundDeviceStatusListener) {
      deviceService.off('deviceCreated', this._boundDeviceStatusListener);
      this._boundDeviceStatusListener = null;
    }
    if (this._boundDeviceDeletedListener) {
      deviceService.off('deviceDeleted', this._boundDeviceDeletedListener);
      this._boundDeviceDeletedListener = null;
    }
  }

  /**
   * Broadcasts a message to all connected clients (with optional device & event filtering).
   * @param {string} event Event name (e.g. 'telemetry', 'alert', 'device:status')
   * @param {object} data Payload data
   * @param {string} [targetDeviceId] Optional target deviceId for client subscription filtering
   * @returns {number} Number of clients that received the broadcast
   */
  broadcast(event, data, targetDeviceId = null) {
    if (this.clients.size === 0) {
      return 0;
    }

    const sequence = this.stats.totalBroadcasts + 1;
    const payload = JSON.stringify({
      event,
      type: event,
      sequence,
      data,
      deviceId: targetDeviceId || data?.deviceId || null,
      timestamp: data?.timestamp || new Date().toISOString(),
    });

    let sentCount = 0;
    const targetKey = targetDeviceId ? targetDeviceId.toUpperCase().trim() : null;

    for (const ws of this.clients) {
      if (ws.readyState === WebSocket.OPEN) {
        if (ws.subscribedEvents && !ws.subscribedEvents.has(event)) {
          continue;
        }

        // If client specifically subscribed to device(s), only send matching records
        const hasDeviceFilter =
          (ws.subscribedDeviceIds && ws.subscribedDeviceIds.size > 0) ||
          Boolean(ws.subscribedDeviceId);

        if (targetKey && hasDeviceFilter) {
          const matchedSet = ws.subscribedDeviceIds?.has(targetKey);
          const matchedSingle = ws.subscribedDeviceId === targetKey;
          if (!matchedSet && !matchedSingle) {
            continue;
          }
        }

        if (event === 'telemetry' && ws.subscribedMetrics && ws.subscribedMetrics.size > 0) {
          const recordMetrics = Object.keys(data?.metrics || {}).map((m) => m.toLowerCase());
          const hasMatchingMetric = recordMetrics.some((m) => ws.subscribedMetrics.has(m));
          if (!hasMatchingMetric) {
            continue;
          }
        }

        try {
          ws.send(payload);
          sentCount += 1;
        } catch (err) {
          console.error('[WebSocket] Broadcast error to client:', err.message);
        }
      }
    }

    this.stats.totalBroadcasts = sequence;
    this.emit('broadcast', { event, sequence, count: sentCount, data });
    return sentCount;
  }

  /**
   * Broadcasts incoming telemetry record to connected WebSocket clients.
   * @param {object} record
   * @returns {number}
   */
  broadcastTelemetry(record) {
    if (!record) return 0;
    this.stats.totalTelemetryBroadcasts += 1;
    return this.broadcast('telemetry', record, record.deviceId);
  }

  /**
   * Broadcasts generated alert to connected WebSocket clients.
   * @param {object} alertResult
   * @returns {number}
   */
  broadcastAlert(alertResult) {
    if (!alertResult) return 0;
    this.stats.totalAlertBroadcasts += 1;
    return this.broadcast('alert', alertResult, alertResult.deviceId);
  }

  /**
   * Broadcasts device status transition to connected WebSocket clients.
   * @param {object} deviceRecord
   * @returns {number}
   */
  broadcastDeviceStatus(deviceRecord) {
    if (!deviceRecord) return 0;
    this.stats.totalDeviceStatusBroadcasts += 1;
    return this.broadcast('device:status', deviceRecord, deviceRecord.deviceId);
  }

  /**
   * Returns operational statistics of the WebSocket service.
   * @returns {object}
   */
  getStats() {
    return {
      connectedClients: this.clients.size,
      isRunning: Boolean(this.wss),
      path: '/ws',
      stats: { ...this.stats },
    };
  }

  /**
   * Closes WebSocket server, disconnects all clients, and cleans up intervals.
   * @returns {Promise<void>}
   */
  async close() {
    if (this.heartbeatInterval) {
      clearInterval(this.heartbeatInterval);
      this.heartbeatInterval = null;
    }

    this._unbindDomainEvents();

    // Terminate all remaining client sockets
    for (const ws of this.clients) {
      try {
        ws.terminate();
      } catch {
        // Ignore termination errors during shutdown
      }
    }
    this.clients.clear();

    if (this.wss) {
      await new Promise((resolve) => {
        this.wss.close(() => {
          this.wss = null;
          resolve();
        });
      });
    }

    console.log('[WebSocket] Server closed cleanly.');
  }
}

export const websocketService = new WebSocketService();
export default websocketService;
