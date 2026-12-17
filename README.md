# FleetPulse Live Tracking POC (Hot/Cold Stream Architecture)

Complete Proof of Concept monorepo for a multi-tenant Fleet Management Live Tracking SaaS.

## Architecture Overview

```
[Driver App / Simulator]
   │  MQTT (1883) or HTTP POST /api/telemetry
   ▼
[Eclipse Mosquitto] ──► [Backend Ingest] ──► [Redis Stream: stream:telemetry]
                                                   │
                        ┌──────────────────────────┴──────────────────────────┐
                        ▼                                                     ▼
           [Hot Path Worker (hot-workers)]                      [Cold Path Worker (cold-workers)]
           - Drops out-of-order (ts < stored ts)                - Micro-batches every 3s
           - Updates Hash veh:{tenant}:{veh}                    - Bulk INSERT into TimescaleDB
           - Updates GEOADD geo:{tenant}                          positions (ON CONFLICT DO NOTHING)
           - Broadcasts via WebSocket (ws://localhost:8080)
                        │                                                     │
                        ▼                                                     ▼
           [Admin Web Dashboard] ◄── REST GET /api/vehicles/:tenant ── [Redis]
                                 ◄── REST GET .../history?minutes=30 ── [TimescaleDB]
```

## Repository Structure

- [`docker-compose.yml`](file:///d:/Desktop/Live_tracking_POC/docker-compose.yml) — Redis, PostgreSQL + TimescaleDB (`pg16`), Eclipse Mosquitto (MQTT 1883 + WebSockets 9001)
- [`infra/timescaledb/init.sql`](file:///d:/Desktop/Live_tracking_POC/infra/timescaledb/init.sql) — `positions` hypertable with `(tenant_id, vehicle_id, ts)` primary key
- [`infra/mosquitto/mosquitto.conf`](file:///d:/Desktop/Live_tracking_POC/infra/mosquitto/mosquitto.conf) — Anonymous local access + WebSockets on port `9001`
- [`backend/`](file:///d:/Desktop/Live_tracking_POC/backend) — Node.js + TypeScript ingest, Hot/Cold workers, WebSocket server, and REST API
- [`driver-app/`](file:///d:/Desktop/Live_tracking_POC/driver-app) — Expo React Native Android telemetry client (`expo-location`, `expo-sqlite`, `eas.json` APK profile)
- [`admin-web/`](file:///d:/Desktop/Live_tracking_POC/admin-web) — React + Vite + Tailwind + MapLibre GL JS live fleet dashboard & trip playback
- [`simulator/`](file:///d:/Desktop/Live_tracking_POC/simulator) — 50-vehicle Mumbai/Vasai adaptive telemetry simulator

---

## 1. Start Infrastructure (Docker)

```bash
docker compose up -d
```

Verify containers are healthy:

```bash
docker compose ps
```

---

## 2. Run the Backend (`/backend`)

```bash
cd backend
cp .env.example .env
npm install
npm run dev
```

On Windows PowerShell:

```powershell
cd backend
Copy-Item .env.example .env
npm install
npm run dev
```

Backend endpoints (default port `8080`):
- `GET /health`
- `POST /api/telemetry` (single packet or `{ "packets": [...] }`)
- `GET /api/vehicles/:tenantId`
- `GET /api/vehicles/:tenantId/:vehicleId/history?minutes=30`
- WebSocket stream: `ws://localhost:8080?tenant_id=t_102`

---

## 3. Run the 50-Vehicle Simulator (`/simulator`)

In a new terminal:

```bash
cd simulator
cp .env.example .env
npm install
npm run simulate
```

On Windows PowerShell:

```powershell
cd simulator
Copy-Item .env.example .env
npm install
npm run simulate
```

This simulates 50 vehicles across 5 Mumbai/Vasai road loops using the adaptive reporting rules and publishes to `mqtt://localhost:1883` (or HTTP fallback if MQTT is unreachable).

---

## 4. Run the Admin Web Dashboard (`/admin-web`)

In a new terminal:

```bash
cd admin-web
cp .env.example .env
npm install
npm run dev
```

On Windows PowerShell:

```powershell
cd admin-web
Copy-Item .env.example .env
npm install
npm run dev
```

Open `http://localhost:5173` in your browser.
- Center: Mumbai (`[72.8397, 19.3919]`) using OpenFreeMap Liberty vector tiles.
- Left sidebar: Live fleet list (`Moving` / `Idle` / `Offline`), speed, and last-seen counter.
- Right drawer: Click any vehicle to inspect adaptive cadence, raw canonical JSON, and launch **Trip Playback** with the timeline scrubber.

---

## 5. Run or Build the Driver Mobile App (`/driver-app`)

### Local development with Expo

```bash
cd driver-app
cp .env.example .env
npm install
npx expo start
```

Set the **Server URL** inside the app to your PC's LAN IP (e.g. `http://192.168.1.100:8080`) or a tunnel URL (e.g. ngrok/Cloudflare Tunnel) so your physical Android phone can reach `/backend`.

### Build standalone Android `.apk` with EAS

```bash
cd driver-app
npm install -g eas-cli
eas login
eas build -p android --profile preview
```

`driver-app/eas.json` is preconfigured with `"preview": { "distribution": "internal", "android": { "buildType": "apk" } }`.
