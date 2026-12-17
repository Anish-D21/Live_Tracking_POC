import dotenv from 'dotenv';

dotenv.config();

export const config = {
  port: Number(process.env.PORT || 8080),
  redisUrl: process.env.REDIS_URL || 'redis://localhost:6379',
  databaseUrl:
    process.env.DATABASE_URL ||
    'postgresql://fleet:fleet_password@localhost:5432/fleet_telemetry',
  mqttUrl: process.env.MQTT_URL || 'mqtt://localhost:1883',
  mqttTopic: process.env.MQTT_TOPIC || 'telemetry/#',
  streamKey: process.env.STREAM_KEY || 'stream:telemetry',
  streamMaxLen: Number(process.env.STREAM_MAX_LEN || 100000),
  coldBatchIntervalMs: Number(process.env.COLD_BATCH_INTERVAL_MS || 3000),
  coldBatchMaxSize: Number(process.env.COLD_BATCH_MAX_SIZE || 500),
};
