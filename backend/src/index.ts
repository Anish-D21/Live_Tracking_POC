import http from 'http';
import express from 'express';
import cors from 'cors';
import { config } from './config';
import {
  pgPool,
  redisCold,
  redisHot,
  redisIngest,
  redisState,
} from './clients';
import { startMqttIngestor } from './ingest';
import { apiRouter } from './routes/api';
import { ColdPathWorker } from './workers/coldWorker';
import { HotPathWorker } from './workers/hotWorker';
import { closeWebSocketServer, initWebSocketServer } from './ws';

async function main(): Promise<void> {
  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '2mb' }));

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok', service: 'fleet-backend' });
  });

  app.use('/api', apiRouter);

  const server = http.createServer(app);
  initWebSocketServer(server);

  const mqttClient = startMqttIngestor();
  const hotWorker = new HotPathWorker();
  const coldWorker = new ColdPathWorker();

  await hotWorker.start();
  await coldWorker.start();

  server.listen(config.port, '0.0.0.0', () => {
    console.log(`[backend] HTTP + WS listening on http://localhost:${config.port}`);
    console.log(`[backend] WebSocket stream ready at ws://localhost:${config.port}`);
  });

  const shutdown = async (signal: string) => {
    console.log(`[backend] received ${signal}, shutting down...`);
    hotWorker.stop();
    await coldWorker.stop();
    mqttClient.end(true);
    await closeWebSocketServer();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await Promise.allSettled([
      redisIngest.quit(),
      redisHot.quit(),
      redisCold.quit(),
      redisState.quit(),
      pgPool.end(),
    ]);
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err) => {
  console.error('[backend] fatal startup error:', err);
  process.exit(1);
});
