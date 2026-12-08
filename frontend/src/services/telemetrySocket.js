const SOCKET_URL = import.meta.env.VITE_TELEMETRY_WS_URL;

function resolveSocketUrl() {
  if (typeof SOCKET_URL === 'string' && SOCKET_URL.trim()) return SOCKET_URL.trim();

  const apiBaseUrl = import.meta.env.VITE_API_BASE_URL || '/api';
  const apiUrl = new URL(apiBaseUrl, window.location.origin);
  const basePath = apiUrl.pathname.replace(/\/api\/?$/i, '').replace(/\/$/, '');
  const socketPath = `${basePath}/ws`;
  const protocol = apiUrl.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${apiUrl.host}${socketPath}`;
}

export function connectTelemetrySocket({ onPacket, onStatus, onError, events = ['telemetry', 'device:status', 'device:deleted'] } = {}) {
  let socket;
  let reconnectTimer;
  let reconnectAttempt = 0;
  let closedByClient = false;

  const scheduleReconnect = () => {
    if (closedByClient || reconnectTimer) return;
    onStatus?.('reconnecting');
    const delay = Math.min(1000 * (2 ** reconnectAttempt), 15000);
    reconnectAttempt += 1;
    reconnectTimer = window.setTimeout(() => {
      reconnectTimer = undefined;
      openSocket();
    }, delay);
  };

  const openSocket = () => {
    if (closedByClient) return;
    onStatus?.(reconnectAttempt ? 'reconnecting' : 'connecting');

    try {
      socket = new WebSocket(resolveSocketUrl());
    } catch (error) {
      onError?.(error.message || 'The real-time connection could not be opened.');
      scheduleReconnect();
      return;
    }

    const connection = socket;

    connection.addEventListener('open', () => {
      reconnectAttempt = 0;
      onStatus?.('connected');
      try {
        connection.send(JSON.stringify({
          action: 'subscribe',
          events,
        }));
      } catch {
        connection.close();
      }
    });

    connection.addEventListener('message', (message) => {
      try {
        const packet = JSON.parse(message.data);
        if (!packet || typeof packet !== 'object' || Array.isArray(packet)) return;
        if (packet.event === 'error') {
          onError?.(packet.message || 'The real-time service reported an error.');
          return;
        }
        onPacket?.(packet);
      } catch {
        onError?.('The real-time service sent an unreadable message.');
      }
    });

    connection.addEventListener('error', () => {
      onError?.('Real-time updates are temporarily unavailable.');
    });

    connection.addEventListener('close', scheduleReconnect);
  };

  openSocket();

  return () => {
    closedByClient = true;
    if (reconnectTimer) window.clearTimeout(reconnectTimer);
    socket?.close();
  };
}
