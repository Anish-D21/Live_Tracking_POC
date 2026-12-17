import { config } from '../config';
import { ensureConsumerGroup, redisHot, redisState } from '../clients';
import { TelemetryPacket } from '../schema';
import { broadcastTelemetry } from '../ws';

const GROUP_NAME = 'hot-workers';
const CONSUMER_NAME = 'hot-1';

type StreamEntry = [string, string[]];
type StreamResponse = [string, StreamEntry[]][];

function parseEntry(fields: string[]): TelemetryPacket | null {
  for (let i = 0; i < fields.length; i += 2) {
    if (fields[i] === 'payload') {
      return JSON.parse(fields[i + 1]) as TelemetryPacket;
    }
  }
  return null;
}

export class HotPathWorker {
  private running = false;

  async start(): Promise<void> {
    await ensureConsumerGroup(redisHot, config.streamKey, GROUP_NAME);
    this.running = true;
    console.log('[hot-worker] started');
    void this.loop();
  }

  stop(): void {
    this.running = false;
  }

  private async loop(): Promise<void> {
    while (this.running) {
      try {
        const res = (await redisHot.xreadgroup(
          'GROUP',
          GROUP_NAME,
          CONSUMER_NAME,
          'COUNT',
          '100',
          'BLOCK',
          '2000',
          'STREAMS',
          config.streamKey,
          '>',
        )) as StreamResponse | null;

        if (!res) continue;

        for (const [, entries] of res) {
          await this.processEntries(entries);
        }
      } catch (err: unknown) {
        if (!this.running) break;
        const message = err instanceof Error ? err.message : String(err);
        console.error('[hot-worker] loop error:', message);
        await new Promise((r) => setTimeout(r, 1000));
      }
    }
  }

  private async processEntries(entries: StreamEntry[]): Promise<void> {
    const parsedEntries: Array<{ id: string; packet: TelemetryPacket }> = [];
    const invalidIds: string[] = [];

    for (const [id, fields] of entries) {
      try {
        const packet = parseEntry(fields);
        if (packet) {
          parsedEntries.push({ id, packet });
        } else {
          invalidIds.push(id);
        }
      } catch {
        invalidIds.push(id);
      }
    }

    if (invalidIds.length > 0) {
      await redisState.xack(config.streamKey, GROUP_NAME, ...invalidIds);
    }
    if (parsedEntries.length === 0) return;

    // Fetch current stored timestamps in one pipelined batch to detect out-of-order packets.
    const checkPipeline = redisState.pipeline();
    for (const { packet } of parsedEntries) {
      checkPipeline.hmget(`veh:${packet.tenant_id}:${packet.vehicle_id}`, 'ts', 'seq');
    }
    const storedResults = await checkPipeline.exec();

    const writePipeline = redisState.pipeline();
    const toBroadcast: TelemetryPacket[] = [];
    const latestInBatch = new Map<string, { ts: number; seq: number }>();

    for (let i = 0; i < parsedEntries.length; i++) {
      const { id, packet } = parsedEntries[i];
      const vehKey = `veh:${packet.tenant_id}:${packet.vehicle_id}`;
      const geoKey = `geo:${packet.tenant_id}`;
      const setKey = `vehicles:${packet.tenant_id}`;

      const rawTuple = storedResults?.[i]?.[1] as [string | null, string | null] | undefined;
      const storedTs = rawTuple?.[0] != null ? Number(rawTuple[0]) : null;
      const storedSeq = rawTuple?.[1] != null ? Number(rawTuple[1]) : null;

      const batchPrev = latestInBatch.get(vehKey);
      const effectiveTs = batchPrev ? Math.max(storedTs ?? 0, batchPrev.ts) : storedTs;
      const effectiveSeq = batchPrev ? batchPrev.seq : storedSeq;

      const isOutOfOrder =
        effectiveTs !== null &&
        (packet.ts < effectiveTs ||
          (packet.ts === effectiveTs && effectiveSeq !== null && packet.seq < effectiveSeq));

      if (isOutOfOrder) {
        writePipeline.xack(config.streamKey, GROUP_NAME, id);
        continue;
      }

      latestInBatch.set(vehKey, { ts: packet.ts, seq: packet.seq });

      writePipeline.hset(vehKey, {
        tenant_id: packet.tenant_id,
        vehicle_id: packet.vehicle_id,
        device_id: packet.device_id,
        ts: String(packet.ts),
        lat: String(packet.lat),
        lng: String(packet.lng),
        speed_kmh: String(packet.speed_kmh),
        heading: String(packet.heading),
        accuracy_m: String(packet.accuracy_m),
        ignition: String(packet.ignition),
        event: packet.event ?? '',
        seq: String(packet.seq),
        updated_at: String(Math.floor(Date.now() / 1000)),
      });
      writePipeline.sadd(setKey, packet.vehicle_id);
      writePipeline.geoadd(geoKey, packet.lng, packet.lat, packet.vehicle_id);
      writePipeline.xack(config.streamKey, GROUP_NAME, id);

      toBroadcast.push(packet);
    }

    await writePipeline.exec();

    for (const packet of toBroadcast) {
      broadcastTelemetry(packet);
    }
  }
}
