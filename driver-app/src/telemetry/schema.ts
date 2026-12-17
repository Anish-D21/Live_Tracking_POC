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
