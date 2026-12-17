import { Router, Request, Response } from 'express';
import { ZodError } from 'zod';
import { pgPool, redisState } from '../clients';
import { enqueueTelemetry } from '../ingest';
import { parseTelemetryInput, TelemetryPacket } from '../schema';

export const apiRouter = Router();

function hashToPacket(raw: Record<string, string>): TelemetryPacket | null {
  if (!raw || !raw.vehicle_id) return null;
  return {
    tenant_id: raw.tenant_id,
    vehicle_id: raw.vehicle_id,
    device_id: raw.device_id,
    ts: Number(raw.ts),
    lat: Number(raw.lat),
    lng: Number(raw.lng),
    speed_kmh: Number(raw.speed_kmh),
    heading: Number(raw.heading),
    accuracy_m: Number(raw.accuracy_m),
    ignition: raw.ignition === 'true',
    event: raw.event === '' ? null : raw.event,
    seq: Number(raw.seq),
  };
}

apiRouter.post('/telemetry', async (req: Request, res: Response) => {
  try {
    const packets = parseTelemetryInput(req.body);
    const accepted = await enqueueTelemetry(packets);
    res.status(202).json({ status: 'accepted', accepted });
  } catch (err: unknown) {
    if (err instanceof ZodError) {
      res.status(400).json({ error: 'Invalid telemetry payload', issues: err.issues });
      return;
    }
    const message = err instanceof Error ? err.message : String(err);
    console.error('[api] POST /api/telemetry error:', message);
    res.status(500).json({ error: 'Failed to enqueue telemetry' });
  }
});

apiRouter.get('/vehicles/:tenantId', async (req: Request, res: Response) => {
  const { tenantId } = req.params;
  try {
    const vehicleIds = await redisState.smembers(`vehicles:${tenantId}`);
    if (vehicleIds.length === 0) {
      res.json({ tenant_id: tenantId, count: 0, vehicles: [] });
      return;
    }

    const pipeline = redisState.pipeline();
    for (const vehicleId of vehicleIds) {
      pipeline.hgetall(`veh:${tenantId}:${vehicleId}`);
    }
    const results = await pipeline.exec();

    const vehicles: TelemetryPacket[] = [];
    for (const entry of results ?? []) {
      const hash = entry[1] as Record<string, string> | undefined;
      if (!hash) continue;
      const packet = hashToPacket(hash);
      if (packet) vehicles.push(packet);
    }

    vehicles.sort((a, b) => a.vehicle_id.localeCompare(b.vehicle_id));
    res.json({ tenant_id: tenantId, count: vehicles.length, vehicles });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    console.error('[api] GET /api/vehicles error:', message);
    res.status(500).json({ error: 'Failed to load vehicles from Redis' });
  }
});

apiRouter.get(
  '/vehicles/:tenantId/:vehicleId/history',
  async (req: Request, res: Response) => {
    const { tenantId, vehicleId } = req.params;
    const minutesRaw = Number(req.query.minutes ?? 30);
    const minutes = Number.isFinite(minutesRaw)
      ? Math.max(1, Math.min(1440, Math.floor(minutesRaw)))
      : 30;

    try {
      const { rows } = await pgPool.query(
        `
        SELECT
          EXTRACT(EPOCH FROM ts)::bigint AS ts,
          tenant_id,
          vehicle_id,
          lat,
          lng,
          speed_kmh,
          heading,
          ignition,
          attrs
        FROM positions
        WHERE tenant_id = $1
          AND vehicle_id = $2
          AND ts >= NOW() - ($3::int * INTERVAL '1 minute')
        ORDER BY ts ASC
        `,
        [tenantId, vehicleId, minutes],
      );

      const points: TelemetryPacket[] = rows.map((row) => {
        const attrs = (row.attrs ?? {}) as Record<string, unknown>;
        return {
          tenant_id: row.tenant_id,
          vehicle_id: row.vehicle_id,
          device_id: String(attrs.device_id ?? 'unknown'),
          ts: Number(row.ts),
          lat: Number(row.lat),
          lng: Number(row.lng),
          speed_kmh: Number(row.speed_kmh),
          heading: Number(row.heading),
          accuracy_m: Number(attrs.accuracy_m ?? 0),
          ignition: Boolean(row.ignition),
          event: attrs.event != null ? String(attrs.event) : null,
          seq: Number(attrs.seq ?? 0),
        };
      });

      res.json({
        tenant_id: tenantId,
        vehicle_id: vehicleId,
        minutes,
        count: points.length,
        points,
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      console.error('[api] GET /history error:', message);
      res.status(500).json({ error: 'Failed to query vehicle history' });
    }
  },
);
