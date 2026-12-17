import mqtt, { MqttClient } from 'mqtt';
import { config } from './config';
import { redisIngest } from './clients';
import { parseTelemetryInput, TelemetryPacket } from './schema';

export async function enqueueTelemetry(packets: TelemetryPacket[]): Promise<number> {
  if (packets.length === 0) return 0;

  const pipeline = redisIngest.pipeline();
  for (const packet of packets) {
    pipeline.xadd(
      config.streamKey,
      'MAXLEN',
      '~',
      String(config.streamMaxLen),
      '*',
      'payload',
      JSON.stringify(packet),
    );
  }
  await pipeline.exec();
  return packets.length;
}

export function startMqttIngestor(): MqttClient {
  const client = mqtt.connect(config.mqttUrl, {
    reconnectPeriod: 3000,
    connectTimeout: 5000,
  });

  client.on('connect', () => {
    console.log(`[mqtt] connected to ${config.mqttUrl}`);
    client.subscribe(config.mqttTopic, { qos: 1 }, (err) => {
      if (err) {
        console.error('[mqtt] subscribe failed:', err.message);
      } else {
        console.log(`[mqtt] subscribed to ${config.mqttTopic}`);
      }
    });
  });

  client.on('message', async (_topic, payloadBuffer) => {
    try {
      const parsed = JSON.parse(payloadBuffer.toString('utf8'));
      const packets = parseTelemetryInput(parsed);
      await enqueueTelemetry(packets);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      console.warn('[mqtt] dropped invalid telemetry payload:', message);
    }
  });

  client.on('error', (err) => {
    console.error('[mqtt] error:', err.message);
  });

  return client;
}
