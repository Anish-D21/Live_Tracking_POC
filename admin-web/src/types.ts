export interface TelemetryPacket {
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

export type VehicleStatus = 'Moving' | 'Idle' | 'Offline';

export function getVehicleStatus(
  packet: TelemetryPacket,
  nowSec: number,
): VehicleStatus {
  const ageSec = Math.max(0, nowSec - packet.ts);
  if (ageSec >= 60) return 'Offline';
  if (packet.speed_kmh >= 3) return 'Moving';
  return 'Idle';
}

export function getAdaptiveIntervalInfo(packet: TelemetryPacket): {
  label: string;
  cadence: string;
  detail: string;
} {
  if (packet.event === 'HEADING_TURN') {
    return {
      label: 'Immediate Turn Trigger',
      cadence: 'Immediate',
      detail: 'Heading delta > 15° while speed > 10 km/h',
    };
  }
  if (packet.accuracy_m > 25 || packet.speed_kmh < 5) {
    return {
      label: 'Anti-Drift / Stationary',
      cadence: 'Filtered / 15s',
      detail: 'Speed < 5 km/h or accuracy > 25m jitter guard',
    };
  }
  if (packet.speed_kmh > 15) {
    return {
      label: 'High-Speed Cruise',
      cadence: '5s interval',
      detail: 'Speed > 15 km/h active telemetry rate',
    };
  }
  return {
    label: 'Urban / Low Speed',
    cadence: '15s interval',
    detail: 'Speed 3–15 km/h battery-saving rate',
  };
}
