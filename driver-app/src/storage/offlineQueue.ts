import * as SQLite from 'expo-sqlite';
import { TelemetryPacket } from '../telemetry/schema';

const DB_NAME = 'fleet_telemetry_buffer.db';

let dbPromise: Promise<SQLite.SQLiteDatabase> | null = null;

async function getDb(): Promise<SQLite.SQLiteDatabase> {
  if (!dbPromise) {
    dbPromise = (async () => {
      const db = await SQLite.openDatabaseAsync(DB_NAME);
      await db.execAsync(`
        CREATE TABLE IF NOT EXISTS pending_packets (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          payload TEXT NOT NULL,
          created_at INTEGER NOT NULL
        );
      `);
      return db;
    })();
  }
  return dbPromise;
}

export async function initBufferDb(): Promise<void> {
  await getDb();
}

export async function enqueueBufferedPackets(
  packets: TelemetryPacket[],
): Promise<number> {
  if (packets.length === 0) return getBufferedCount();
  const db = await getDb();
  const now = Math.floor(Date.now() / 1000);

  await db.withTransactionAsync(async () => {
    for (const packet of packets) {
      await db.runAsync(
        'INSERT INTO pending_packets (payload, created_at) VALUES (?, ?)',
        JSON.stringify(packet),
        now,
      );
    }
  });

  return getBufferedCount();
}

export async function getBufferedCount(): Promise<number> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ cnt: number }>(
    'SELECT COUNT(*) as cnt FROM pending_packets',
  );
  return row?.cnt ?? 0;
}

export interface BufferedRow {
  id: number;
  packet: TelemetryPacket;
}

export async function peekBufferedPackets(limit = 50): Promise<BufferedRow[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<{ id: number; payload: string }>(
    'SELECT id, payload FROM pending_packets ORDER BY id ASC LIMIT ?',
    limit,
  );
  return rows.map((r) => ({
    id: r.id,
    packet: JSON.parse(r.payload) as TelemetryPacket,
  }));
}

export async function deleteBufferedPackets(ids: number[]): Promise<void> {
  if (ids.length === 0) return;
  const db = await getDb();
  const placeholders = ids.map(() => '?').join(', ');
  await db.runAsync(
    `DELETE FROM pending_packets WHERE id IN (${placeholders})`,
    ...ids,
  );
}
