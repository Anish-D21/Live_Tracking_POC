import {
  deleteBufferedPackets,
  enqueueBufferedPackets,
  getBufferedCount,
  peekBufferedPackets,
} from '../storage/offlineQueue';
import { TelemetryPacket } from './schema';

export interface RuntimeConfig {
  serverUrl: string;
  tenantId: string;
  vehicleId: string;
  deviceId: string;
}

export interface TransportResult {
  sentDelta: number;
  bufferedCount: number;
  online: boolean;
  lastError: string | null;
}

export interface FlushResult {
  flushedCount: number;
  bufferedCount: number;
  online: boolean;
  error: string | null;
}

export interface HealthCheckResult {
  ok: boolean;
  url: string;
  status?: number;
  message: string;
}

const REQUEST_TIMEOUT_MS = 15000;
const HEALTH_TIMEOUT_MS = 10000;

export function normalizeBaseUrl(rawUrl: string): string {
  let cleaned = rawUrl.trim();
  if (!cleaned) {
    throw new Error('Server URL is empty. Enter a LAN IP or tunnel URL.');
  }

  if (!/^https?:\/\//i.test(cleaned)) {
    cleaned = `http://${cleaned}`;
  } else {
    cleaned = cleaned.replace(/^https?:\/\//i, (m) => m.toLowerCase());
  }

  // Strip trailing slashes and any accidentally pasted endpoint suffix.
  cleaned = cleaned.replace(/\/+$/, '');
  cleaned = cleaned.replace(/\/(api\/telemetry|health)$/i, '');
  cleaned = cleaned.replace(/\/+$/, '');

  return cleaned;
}

function formatTransportError(err: unknown, targetUrl: string): string {
  if (err instanceof Error) {
    if (err.name === 'AbortError') {
      return `Timeout after ${REQUEST_TIMEOUT_MS / 1000}s connecting to ${targetUrl}`;
    }
    if (/network request failed|failed to fetch/i.test(err.message)) {
      return `Network request failed for ${targetUrl}. Check Wi-Fi/LAN IP, tunnel URL, or http:// cleartext config.`;
    }
    return err.message;
  }
  return String(err);
}

async function readSnippet(response: Response): Promise<string> {
  try {
    const text = (await response.text()).trim();
    if (!text) return '(empty response body)';
    return text.length > 160 ? `${text.slice(0, 160)}...` : text;
  } catch {
    return '(unreadable response body)';
  }
}

async function postPackets(
  serverUrl: string,
  packets: TelemetryPacket[],
): Promise<void> {
  const baseUrl = normalizeBaseUrl(serverUrl);
  const endpoint = `${baseUrl}/api/telemetry`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'Bypass-Tunnel-Reminder': 'true',
      },
      body: JSON.stringify(packets.length === 1 ? packets[0] : { packets }),
      signal: controller.signal,
    });

    const contentType = response.headers.get('content-type') || '';

    if (!response.ok) {
      const bodySnippet = await readSnippet(response);
      throw new Error(`HTTP ${response.status} from ${endpoint}: ${bodySnippet}`);
    }

    if (contentType.includes('text/html')) {
      const bodySnippet = await readSnippet(response);
      throw new Error(
        `Received HTML instead of JSON from ${endpoint} (possible tunnel interstitial): ${bodySnippet}`,
      );
    }
  } catch (err: unknown) {
    throw new Error(formatTransportError(err, endpoint));
  } finally {
    clearTimeout(timer);
  }
}

export async function testServerHealth(
  serverUrl: string,
): Promise<HealthCheckResult> {
  let endpoint = '';
  try {
    const baseUrl = normalizeBaseUrl(serverUrl);
    endpoint = `${baseUrl}/health`;
  } catch (err: unknown) {
    return {
      ok: false,
      url: serverUrl,
      message: err instanceof Error ? err.message : String(err),
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), HEALTH_TIMEOUT_MS);

  try {
    const response = await fetch(endpoint, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'Bypass-Tunnel-Reminder': 'true',
      },
      signal: controller.signal,
    });

    const contentType = response.headers.get('content-type') || '';
    if (!response.ok) {
      const snippet = await readSnippet(response);
      return {
        ok: false,
        url: endpoint,
        status: response.status,
        message: `HTTP ${response.status} from ${endpoint}: ${snippet}`,
      };
    }

    if (contentType.includes('text/html')) {
      const snippet = await readSnippet(response);
      return {
        ok: false,
        url: endpoint,
        status: response.status,
        message: `Tunnel returned HTML instead of JSON at ${endpoint}: ${snippet}`,
      };
    }

    const data = (await response.json()) as { status?: string; service?: string };
    return {
      ok: true,
      url: endpoint,
      status: response.status,
      message: `Connected (${response.status} OK) — ${data.service ?? 'fleet-backend'} (${data.status ?? 'ok'})`,
    };
  } catch (err: unknown) {
    return {
      ok: false,
      url: endpoint,
      message: formatTransportError(err, endpoint),
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Drains SQLite buffered packets directly to POST /api/telemetry.
 * Intentionally bypasses adaptive speed/accuracy filters so dead-zone and
 * simulated offline points are always delivered once connectivity returns.
 */
export async function flushOfflineBuffer(
  serverUrl: string,
): Promise<FlushResult> {
  let flushedCount = 0;
  try {
    while (true) {
      const batch = await peekBufferedPackets(50);
      if (batch.length === 0) break;

      console.log(
        `[flush] Sending batch of ${batch.length} buffered packet(s) to ${serverUrl} (adaptive filter bypassed)`,
      );

      await postPackets(
        serverUrl,
        batch.map((item) => item.packet),
      );
      await deleteBufferedPackets(batch.map((item) => item.id));
      flushedCount += batch.length;
    }

    const bufferedCount = await getBufferedCount();
    console.log(
      `[flush] Completed: flushed=${flushedCount}, remaining_buffered=${bufferedCount}`,
    );
    return { flushedCount, bufferedCount, online: true, error: null };
  } catch (err: unknown) {
    const bufferedCount = await getBufferedCount();
    const message = err instanceof Error ? err.message : String(err);
    console.warn(
      `[flush] Failed after flushing ${flushedCount} packet(s): ${message}`,
    );
    return { flushedCount, bufferedCount, online: false, error: message };
  }
}

export async function sendOrBufferPacket(
  serverUrl: string,
  packet: TelemetryPacket,
): Promise<TransportResult> {
  try {
    await postPackets(serverUrl, [packet]);
    const flushRes = await flushOfflineBuffer(serverUrl);
    return {
      sentDelta: 1 + flushRes.flushedCount,
      bufferedCount: flushRes.bufferedCount,
      online: flushRes.online,
      lastError: flushRes.error,
    };
  } catch (err: unknown) {
    const bufferedCount = await enqueueBufferedPackets([packet]);
    const message = err instanceof Error ? err.message : String(err);
    console.warn(`[transport] Live send failed, buffered in SQLite: ${message}`);
    return {
      sentDelta: 0,
      bufferedCount,
      online: false,
      lastError: message,
    };
  }
}
