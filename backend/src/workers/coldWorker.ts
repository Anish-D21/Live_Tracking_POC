import { config } from '../config';
import { ensureConsumerGroup, pgPool, redisCold, redisState } from '../clients';
import { TelemetryPacket } from '../schema';

const GROUP_NAME = 'cold-workers';
const CONSUMER_NAME = 'cold-1';

type StreamEntry = [string, string[]];
type StreamResponse = [string, StreamEntry[]][];

interface BufferedItem {
  id: string;
  packet: TelemetryPacket;
}

function parseEntry(fields: string[]): TelemetryPacket | null {
  for (let i = 0; i < fields.length; i += 2) {
    if (fields[i] === 'payload') {
      return JSON.parse(fields[i + 1]) as TelemetryPacket;
    }
  }
  return null;
}

export class ColdPathWorker {
  private running = false;
  private buffer: BufferedItem[] = [];
  private flushTimer: NodeJS.Timeout | null = null;
  private flushing = false;

  async start(): Promise<void> {
    await ensureConsumerGroup(redisCold, config.streamKey, GROUP_NAME);
    this.running = true;
    this.flushTimer = setInterval(() => {
      void this.flush();
    }, config.coldBatchIntervalMs);
    console.log(
      `[cold-worker] started (micro-batch interval=${config.coldBatchIntervalMs}ms)`,
    );
    void this.loop();
  }

  async stop(): Promise<void> {
    this.running = false;
    if (this.flushTimer) {
      clearInterval(this.flushTimer);
      this.flushTimer = null;
    }
    await this.flush();
  }

  private async loop(): Promise<void> {
    while (this.running) {
      try {
        const res = (await redisCold.xreadgroup(
          'GROUP',
          GROUP_NAME,
          CONSUMER_NAME,
          'COUNT',
          '250',
          'BLOCK',
          '1000',
          'STREAMS',
          config.streamKey,
          '>',
        )) as StreamResponse | null;

        if (!res) continue;

        const invalidIds: string[] = [];
        for (const [, entries] of res) {
          for (const [id, fields] of entries) {
            try {
              const packet = parseEntry(fields);
              if (packet) {
                this.buffer.push({ id, packet });
              } else {
                invalidIds.push(id);
              }
            } catch {
              invalidIds.push(id);
            }
          }
        }

        if (invalidIds.length > 0) {
          await redisState.xack(config.streamKey, GROUP_NAME, ...invalidIds);
        }

        if (this.buffer.length >= config.coldBatchMaxSize) {
          await this.flush();
        }
      } catch (err: unknown) {
        if (!this.running) break;
        const message = err instanceof Error ? err.message : String(err);
        console.error('[cold-worker] loop error:', message);
        await new Promise((r) => setTimeout(r, 1000));
      }
    }
  }

  async flush(): Promise<void> {
    if (this.flushing || this.buffer.length === 0) return;

    this.flushing = true;
    const batch = this.buffer.splice(0, config.coldBatchMaxSize);

    try {
      const values: unknown[] = [];
      const placeholders: string[] = [];

      batch.forEach(({ packet }, idx) => {
        const offset = idx * 9;
        placeholders.push(
          `(to_timestamp($${offset + 1}), $${offset + 2}, $${offset + 3}, $${offset + 4}, $${offset + 5}, $${offset + 6}, $${offset + 7}, $${offset + 8}, $${offset + 9}::jsonb)`,
        );
        values.push(
          packet.ts,
          packet.tenant_id,
          packet.vehicle_id,
          packet.lat,
          packet.lng,
          packet.speed_kmh,
          packet.heading,
          packet.ignition,
          JSON.stringify({
            device_id: packet.device_id,
            accuracy_m: packet.accuracy_m,
            event: packet.event,
            seq: packet.seq,
          }),
        );
      });

      const sql = `
        INSERT INTO positions (ts, tenant_id, vehicle_id, lat, lng, speed_kmh, heading, ignition, attrs)
        VALUES ${placeholders.join(', ')}
        ON CONFLICT (tenant_id, vehicle_id, ts) DO NOTHING
      `;

      await pgPool.query(sql, values);
      const ids = batch.map((item) => item.id);
      await redisState.xack(config.streamKey, GROUP_NAME, ...ids);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      console.error('[cold-worker] batch insert failed, re-queueing batch:', message);
      this.buffer.unshift(...batch);
    } finally {
      this.flushing = false;
    }
  }
}
