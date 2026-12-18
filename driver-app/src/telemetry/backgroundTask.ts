import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import {
  AdaptiveDecision,
  AdaptiveState,
  evaluateAdaptiveTelemetry,
} from './adaptiveRules';
import { TelemetryPacket } from './schema';
import { FlushResult, RuntimeConfig, sendOrBufferPacket } from './transport';

export const LOCATION_TASK_NAME = 'FLEETPULSE_BACKGROUND_LOCATION';

export interface TelemetrySnapshot {
  lastPacket: TelemetryPacket | null;
  lastDecision: AdaptiveDecision | null;
  sentCount: number;
  bufferedCount: number;
  online: boolean;
  lastError: string | null;
  lastRawSpeedKmh: number;
  lastRawAccuracyM: number;
  lastRawHeading: number;
}

type Listener = (snapshot: TelemetrySnapshot) => void;

const listeners = new Set<Listener>();

let runtimeConfig: RuntimeConfig = {
  serverUrl:
    process.env.EXPO_PUBLIC_SERVER_URL || 'http://192.168.1.100:8080',
  tenantId: process.env.EXPO_PUBLIC_TENANT_ID || 't_102',
  vehicleId: process.env.EXPO_PUBLIC_VEHICLE_ID || 'v_8841',
  deviceId: process.env.EXPO_PUBLIC_DEVICE_ID || 'phone_driver_01',
};

let seqCounter = 1;
const adaptiveState: AdaptiveState = {
  lastSentTs: null,
  lastSentHeading: null,
};

let snapshot: TelemetrySnapshot = {
  lastPacket: null,
  lastDecision: null,
  sentCount: 0,
  bufferedCount: 0,
  online: true,
  lastError: null,
  lastRawSpeedKmh: 0,
  lastRawAccuracyM: 0,
  lastRawHeading: 0,
};

function emit(): void {
  const copy = { ...snapshot };
  for (const listener of listeners) {
    listener(copy);
  }
}

export function subscribeTelemetry(listener: Listener): () => void {
  listeners.add(listener);
  listener({ ...snapshot });
  return () => {
    listeners.delete(listener);
  };
}

export function updateRuntimeConfig(next: Partial<RuntimeConfig>): void {
  runtimeConfig = { ...runtimeConfig, ...next };
}

export function getRuntimeConfig(): RuntimeConfig {
  return { ...runtimeConfig };
}

export function updateCounters(patch: Partial<TelemetrySnapshot>): void {
  snapshot = { ...snapshot, ...patch };
  emit();
}

export function applyFlushResult(res: FlushResult): void {
  snapshot = {
    ...snapshot,
    sentCount: snapshot.sentCount + res.flushedCount,
    bufferedCount: res.bufferedCount,
    online: res.online,
    lastError: res.error,
  };
  emit();
}

export function nextSequence(): number {
  return seqCounter++;
}

export function resetAdaptiveState(): void {
  adaptiveState.lastSentTs = null;
  adaptiveState.lastSentHeading = null;
}

export async function processLocationObject(
  loc: Location.LocationObject,
): Promise<void> {
  const ts = Math.floor((loc.timestamp || Date.now()) / 1000);
  const rawSpeedMs = loc.coords.speed ?? 0;
  const speedKmh = Math.max(0, Number((rawSpeedMs * 3.6).toFixed(1)));
  const heading =
    loc.coords.heading != null && loc.coords.heading >= 0
      ? Math.round(loc.coords.heading)
      : 0;
  const accuracyM = Math.round(loc.coords.accuracy ?? 99);

  const decision = evaluateAdaptiveTelemetry(adaptiveState, {
    ts,
    speed_kmh: speedKmh,
    heading,
    accuracy_m: accuracyM,
  });

  snapshot = {
    ...snapshot,
    lastDecision: decision,
    lastRawSpeedKmh: speedKmh,
    lastRawAccuracyM: accuracyM,
    lastRawHeading: heading,
  };

  if (!decision.shouldSend) {
    if (decision.reason === 'jitter_filtered') {
      console.log(
        `[adaptive] Filtered GPS sample: speed=${speedKmh} km/h (<5) or accuracy=${accuracyM}m (>25)`,
      );
    } else {
      console.log(
        `[adaptive] Skipping GPS sample (${decision.reason}): interval=${decision.targetIntervalSec}s, speed=${speedKmh} km/h`,
      );
    }
    emit();
    return;
  }

  const packet: TelemetryPacket = {
    tenant_id: runtimeConfig.tenantId.trim() || 't_102',
    vehicle_id: runtimeConfig.vehicleId.trim() || 'v_8841',
    device_id: runtimeConfig.deviceId.trim() || 'phone_driver_01',
    ts,
    lat: Number(loc.coords.latitude.toFixed(6)),
    lng: Number(loc.coords.longitude.toFixed(6)),
    speed_kmh: speedKmh,
    heading,
    accuracy_m: accuracyM,
    ignition: true,
    event: decision.reason === 'heading_turn' ? 'HEADING_TURN' : null,
    seq: nextSequence(),
  };

  console.log(
    `[adaptive] Transmitting packet seq=${packet.seq} reason=${decision.reason} speed=${speedKmh} km/h heading=${heading}° acc=${accuracyM}m`,
  );

  adaptiveState.lastSentTs = ts;
  adaptiveState.lastSentHeading = heading;

  const result = await sendOrBufferPacket(runtimeConfig.serverUrl, packet);
  snapshot = {
    ...snapshot,
    lastPacket: packet,
    sentCount: snapshot.sentCount + result.sentDelta,
    bufferedCount: result.bufferedCount,
    online: result.online,
    lastError: result.lastError,
  };
  emit();
}

TaskManager.defineTask(LOCATION_TASK_NAME, async ({ data, error }) => {
  if (error) {
    snapshot = { ...snapshot, lastError: error.message };
    emit();
    return;
  }
  const locations = (data as { locations?: Location.LocationObject[] } | undefined)
    ?.locations;
  if (!locations || locations.length === 0) return;

  for (const loc of locations) {
    await processLocationObject(loc);
  }
});
