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

function normalizeBaseUrl(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

async function postPackets(
  serverUrl: string,
  packets: TelemetryPacket[],
): Promise<void> {
  const baseUrl = normalizeBaseUrl(serverUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);

  try {
    const response = await fetch(`${baseUrl}/api/telemetry`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(packets.length === 1 ? packets[0] : { packets }),
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
  } finally {
    clearTimeout(timer);
  }
}

export async function flushOfflineBuffer(
  serverUrl: string,
): Promise<{ flushedCount: number; bufferedCount: number; online: boolean; error: string | null }> {
  let flushedCount = 0;
  try {
    while (true) {
      const batch = await peekBufferedPackets(50);
      if (batch.length === 0) break;

      await postPackets(
        serverUrl,
        batch.map((item) => item.packet),
      );
      await deleteBufferedPackets(batch.map((item) => item.id));
      flushedCount += batch.length;
    }

    const bufferedCount = await getBufferedCount();
    return { flushedCount, bufferedCount, online: true, error: null };
  } catch (err: unknown) {
    const bufferedCount = await getBufferedCount();
    const message = err instanceof Error ? err.message : String(err);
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
      online: true,
      lastError: null,
    };
  } catch (err: unknown) {
    const bufferedCount = await enqueueBufferedPackets([packet]);
    const message = err instanceof Error ? err.message : String(err);
    return {
      sentDelta: 0,
      bufferedCount,
      online: false,
      lastError: message,
    };
  }
}
