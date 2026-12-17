import dotenv from 'dotenv';
import mqtt, { MqttClient } from 'mqtt';
import { MUMBAI_VASAI_LOOPS, Waypoint } from './routes';

dotenv.config();

interface TelemetryPacket {
  tenant_id: string;
  vehicle_id: string;
  device_id: string;
  ts: number;
  lat: number;
  lng: number;
  speed_kmh: number;
  heading: number;
  accuracy_m: number;
  ignition: boolean;
  event: string | null;
  seq: number;
}

interface SimVehicle {
  vehicleId: string;
  deviceId: string;
  loopIndex: number;
  segmentIndex: number;
  segmentProgress: number;
  lat: number;
  lng: number;
  speedKmh: number;
  heading: number;
  seq: number;
  lastSentTs: number | null;
  lastSentHeading: number | null;
}

const TENANT_ID = process.env.TENANT_ID || 't_102';
const VEHICLE_COUNT = Math.max(1, Number(process.env.VEHICLE_COUNT || 50));
const TRANSPORT = (process.env.TRANSPORT || 'mqtt').toLowerCase();
const MQTT_URL = process.env.MQTT_URL || 'mqtt://localhost:1883';
const API_URL = (process.env.API_URL || 'http://localhost:8080').replace(
  /\/+$/,
  '',
);
const TICK_MS = Math.max(250, Number(process.env.TICK_MS || 1000));

const EARTH_RADIUS_M = 6371000;

function toRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

function toDeg(rad: number): number {
  return (rad * 180) / Math.PI;
}

function haversineMeters(a: Waypoint, b: Waypoint): number {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.sqrt(h));
}

function bearingDegrees(a: Waypoint, b: Waypoint): number {
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const dLng = toRad(b.lng - a.lng);
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) -
    Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  return ((toDeg(Math.atan2(y, x)) % 360) + 360) % 360;
}

function headingDelta(a: number, b: number): number {
  const diff = Math.abs(a - b) % 360;
  return diff > 180 ? 360 - diff : diff;
}

function evaluateAdaptiveSend(
  vehicle: SimVehicle,
  nowSec: number,
  accuracyM: number,
): { send: boolean; event: string | null } {
  // Stationary anti-drift filter: ignore jitter if speed < 5 km/h or accuracy_m > 25
  if (vehicle.speedKmh < 5 || accuracyM > 25) {
    return { send: false, event: null };
  }

  if (vehicle.lastSentTs === null || vehicle.lastSentHeading === null) {
    return { send: true, event: null };
  }

  // Heading change > 15° while speed > 10 km/h -> immediate send
  if (
    vehicle.speedKmh > 10 &&
    headingDelta(vehicle.heading, vehicle.lastSentHeading) > 15
  ) {
    return { send: true, event: 'HEADING_TURN' };
  }

  // Speed > 15 km/h -> every 5s; Speed 3-15 km/h -> every 15s
  const intervalSec = vehicle.speedKmh > 15 ? 5 : 15;
  if (nowSec - vehicle.lastSentTs >= intervalSec) {
    return { send: true, event: null };
  }

  return { send: false, event: null };
}

function createFleet(count: number): SimVehicle[] {
  const fleet: SimVehicle[] = [];
  for (let i = 0; i < count; i++) {
    const loopIndex = i % MUMBAI_VASAI_LOOPS.length;
    const waypoints = MUMBAI_VASAI_LOOPS[loopIndex].waypoints;
    const segmentIndex = i % waypoints.length;
    const segmentProgress = ((i * 0.17) % 0.9);
    const a = waypoints[segmentIndex];
    const b = waypoints[(segmentIndex + 1) % waypoints.length];

    // Small lateral offset per vehicle so vehicles on the same loop stay distinct
    const laneOffset = ((i % 7) - 3) * 0.00025;
    const lat = a.lat + (b.lat - a.lat) * segmentProgress + laneOffset;
    const lng = a.lng + (b.lng - a.lng) * segmentProgress + laneOffset;
    const vehicleNum = 8801 + i;

    fleet.push({
      vehicleId: `v_${vehicleNum}`,
      deviceId: `sim_device_${String(i + 1).padStart(2, '0')}`,
      loopIndex,
      segmentIndex,
      segmentProgress,
      lat,
      lng,
      speedKmh: b.targetSpeedKmh,
      heading: Math.round(bearingDegrees(a, b)),
      seq: 1,
      lastSentTs: null,
      lastSentHeading: null,
    });
  }
  return fleet;
}

function advanceVehicle(v: SimVehicle, dtSec: number): void {
  const loop = MUMBAI_VASAI_LOOPS[v.loopIndex].waypoints;
  const a = loop[v.segmentIndex];
  const b = loop[(v.segmentIndex + 1) % loop.length];

  const distM = Math.max(10, haversineMeters(a, b));
  const speedVariation = 0.88 + Math.random() * 0.24;
  v.speedKmh = Number((b.targetSpeedKmh * speedVariation).toFixed(1));
  const speedMs = (v.speedKmh * 1000) / 3600;
  v.segmentProgress += (speedMs * dtSec) / distM;

  while (v.segmentProgress >= 1) {
    v.segmentProgress -= 1;
    v.segmentIndex = (v.segmentIndex + 1) % loop.length;
  }

  const curA = loop[v.segmentIndex];
  const curB = loop[(v.segmentIndex + 1) % loop.length];
  v.lat = Number(
    (curA.lat + (curB.lat - curA.lat) * v.segmentProgress).toFixed(6),
  );
  v.lng = Number(
    (curA.lng + (curB.lng - curA.lng) * v.segmentProgress).toFixed(6),
  );
  v.heading = Math.round(bearingDegrees(curA, curB));
}

async function publishHttpBatch(packets: TelemetryPacket[]): Promise<void> {
  if (packets.length === 0) return;
  const res = await fetch(`${API_URL}/api/telemetry`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ packets }),
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
}

async function main(): Promise<void> {
  const fleet = createFleet(VEHICLE_COUNT);
  let mqttClient: MqttClient | null = null;
  let mqttReady = false;

  if (TRANSPORT === 'mqtt') {
    mqttClient = mqtt.connect(MQTT_URL, { reconnectPeriod: 2000 });
    mqttClient.on('connect', () => {
      mqttReady = true;
      console.log(`[simulator] MQTT connected to ${MQTT_URL}`);
    });
    mqttClient.on('close', () => {
      mqttReady = false;
    });
    mqttClient.on('error', (err) => {
      console.error('[simulator] MQTT error:', err.message);
    });
  }

  console.log(
    `[simulator] Starting ${fleet.length} vehicles for tenant=${TENANT_ID} via ${TRANSPORT.toUpperCase()}`,
  );

  let totalSent = 0;
  let ticks = 0;

  const timer = setInterval(async () => {
    ticks++;
    const nowSec = Math.floor(Date.now() / 1000);
    const dtSec = TICK_MS / 1000;
    const toSend: TelemetryPacket[] = [];

    for (const v of fleet) {
      advanceVehicle(v, dtSec);
      const accuracyM = Math.round(4 + Math.random() * 6);
      const decision = evaluateAdaptiveSend(v, nowSec, accuracyM);
      if (!decision.send) continue;

      const pkt: TelemetryPacket = {
        tenant_id: TENANT_ID,
        vehicle_id: v.vehicleId,
        device_id: v.deviceId,
        ts: nowSec,
        lat: v.lat,
        lng: v.lng,
        speed_kmh: v.speedKmh,
        heading: v.heading,
        accuracy_m: accuracyM,
        ignition: true,
        event: decision.event,
        seq: v.seq++,
      };

      v.lastSentTs = nowSec;
      v.lastSentHeading = v.heading;
      toSend.push(pkt);
    }

    if (toSend.length === 0) return;

    try {
      if (TRANSPORT === 'mqtt' && mqttClient && mqttReady) {
        for (const pkt of toSend) {
          mqttClient.publish(
            `telemetry/${pkt.tenant_id}/${pkt.vehicle_id}`,
            JSON.stringify(pkt),
            { qos: 0 },
          );
        }
      } else {
        await publishHttpBatch(toSend);
      }
      totalSent += toSend.length;
      if (ticks % 5 === 0) {
        console.log(
          `[simulator] tick=${ticks} sent_this_tick=${toSend.length} total_sent=${totalSent}`,
        );
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      console.error('[simulator] publish error:', message);
    }
  }, TICK_MS);

  const shutdown = () => {
    console.log('[simulator] stopping...');
    clearInterval(timer);
    mqttClient?.end(true);
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('[simulator] fatal error:', err);
  process.exit(1);
});
