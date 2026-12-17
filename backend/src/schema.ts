import { z } from 'zod';

export const TelemetryPacketSchema = z.object({
  tenant_id: z.string().min(1),
  vehicle_id: z.string().min(1),
  device_id: z.string().min(1),
  ts: z.number().finite().positive(),
  lat: z.number().finite().min(-90).max(90),
  lng: z.number().finite().min(-180).max(180),
  speed_kmh: z.number().finite().min(0),
  heading: z.number().finite().min(0).max(360),
  accuracy_m: z.number().finite().min(0),
  ignition: z.boolean(),
  event: z.string().nullable(),
  seq: z.number().int().nonnegative(),
});

export type TelemetryPacket = z.infer<typeof TelemetryPacketSchema>;

const BatchEnvelopeSchema = z.object({
  packets: z.array(TelemetryPacketSchema).min(1),
});

export function parseTelemetryInput(raw: unknown): TelemetryPacket[] {
  if (Array.isArray(raw)) {
    return z.array(TelemetryPacketSchema).min(1).parse(raw);
  }
  if (raw && typeof raw === 'object' && 'packets' in raw) {
    return BatchEnvelopeSchema.parse(raw).packets;
  }
  return [TelemetryPacketSchema.parse(raw)];
}
