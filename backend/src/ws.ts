import { Server as HttpServer } from 'http';
import { WebSocketServer, WebSocket } from 'ws';
import { TelemetryPacket } from './schema';

interface ClientMeta {
  ws: WebSocket;
  tenantId: string | null;
}

const clients = new Set<ClientMeta>();
let wss: WebSocketServer | null = null;

export function initWebSocketServer(server: HttpServer): WebSocketServer {
  wss = new WebSocketServer({ server });

  wss.on('connection', (ws, req) => {
    let tenantId: string | null = null;
    if (req.url) {
      try {
        const parsed = new URL(req.url, 'http://localhost');
        tenantId = parsed.searchParams.get('tenant_id');
      } catch {
        tenantId = null;
      }
    }

    const meta: ClientMeta = { ws, tenantId };
    clients.add(meta);
    console.log(
      `[ws] client connected (tenant=${tenantId ?? 'all'}, total=${clients.size})`,
    );

    ws.send(
      JSON.stringify({
        type: 'connected',
        ts: Math.floor(Date.now() / 1000),
      }),
    );

    ws.on('close', () => {
      clients.delete(meta);
    });

    ws.on('error', (err) => {
      console.error('[ws] client error:', err.message);
      clients.delete(meta);
    });
  });

  return wss;
}

export function broadcastTelemetry(packet: TelemetryPacket): void {
  if (!wss || clients.size === 0) return;

  const message = JSON.stringify({
    type: 'telemetry',
    data: packet,
  });

  for (const client of clients) {
    if (client.ws.readyState !== WebSocket.OPEN) continue;
    if (client.tenantId && client.tenantId !== packet.tenant_id) continue;
    client.ws.send(message);
  }
}

export function closeWebSocketServer(): Promise<void> {
  return new Promise((resolve) => {
    if (!wss) return resolve();
    for (const client of clients) {
      client.ws.close();
    }
    clients.clear();
    wss.close(() => resolve());
  });
}
