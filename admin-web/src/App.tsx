import React, { useCallback, useEffect, useState } from 'react';
import { FleetMap } from './components/FleetMap';
import { PlaybackControls } from './components/PlaybackControls';
import { TelemetryInspector } from './components/TelemetryInspector';
import { VehicleSidebar } from './components/VehicleSidebar';
import { TelemetryPacket } from './types';

const API_URL = (import.meta.env.VITE_API_URL || 'http://localhost:8080').replace(
  /\/+$/,
  '',
);
const WS_URL = (import.meta.env.VITE_WS_URL || 'ws://localhost:8080').replace(
  /\/+$/,
  '',
);
const DEFAULT_TENANT = import.meta.env.VITE_DEFAULT_TENANT || 't_102';

export function App() {
  const [tenantId, setTenantId] = useState(DEFAULT_TENANT);
  const [vehiclesMap, setVehiclesMap] = useState<Record<string, TelemetryPacket>>(
    {},
  );
  const [selectedVehicleId, setSelectedVehicleId] = useState<string | null>(
    null,
  );
  const [wsConnected, setWsConnected] = useState(false);
  const [nowSec, setNowSec] = useState(() => Math.floor(Date.now() / 1000));
  const [focusTarget, setFocusTarget] = useState<{
    lat: number;
    lng: number;
    nonce: number;
  } | null>(null);

  // Trip Playback state
  const [playbackMode, setPlaybackMode] = useState(false);
  const [playbackPoints, setPlaybackPoints] = useState<TelemetryPacket[]>([]);
  const [playbackIndex, setPlaybackIndex] = useState(0);
  const [playbackPlaying, setPlaybackPlaying] = useState(false);
  const [playbackSpeed, setPlaybackSpeed] = useState(1);
  const [playbackLoading, setPlaybackLoading] = useState(false);
  const [playbackError, setPlaybackError] = useState<string | null>(null);

  // 1-second clock tick for live "last seen Xs ago" updates
  useEffect(() => {
    const timer = setInterval(() => {
      setNowSec(Math.floor(Date.now() / 1000));
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  // Load initial vehicles from Redis via REST + subscribe to live WebSocket updates
  useEffect(() => {
    let cancelled = false;
    setVehiclesMap({});
    setSelectedVehicleId(null);
    setPlaybackMode(false);
    setPlaybackPoints([]);

    (async () => {
      try {
        const res = await fetch(
          `${API_URL}/api/vehicles/${encodeURIComponent(tenantId)}`,
        );
        if (!res.ok) return;
        const json = (await res.json()) as { vehicles?: TelemetryPacket[] };
        if (cancelled || !json.vehicles) return;

        const next: Record<string, TelemetryPacket> = {};
        for (const v of json.vehicles) {
          next[v.vehicle_id] = v;
        }
        setVehiclesMap(next);
      } catch {
        // Backend may still be booting
      }
    })();

    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;

    const connect = () => {
      if (cancelled) return;
      ws = new WebSocket(
        `${WS_URL}?tenant_id=${encodeURIComponent(tenantId)}`,
      );

      ws.onopen = () => {
        if (!cancelled) setWsConnected(true);
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data) as {
            type: string;
            data?: TelemetryPacket;
          };
          if (msg.type === 'telemetry' && msg.data) {
            const pkt = msg.data;
            if (pkt.tenant_id !== tenantId) return;
            setVehiclesMap((prev) => ({
              ...prev,
              [pkt.vehicle_id]: pkt,
            }));
          }
        } catch {
          // Ignore malformed frame
        }
      };

      ws.onclose = () => {
        if (!cancelled) {
          setWsConnected(false);
          reconnectTimer = window.setTimeout(connect, 2000);
        }
      };

      ws.onerror = () => {
        ws?.close();
      };
    };

    connect();

    return () => {
      cancelled = true;
      if (reconnectTimer !== null) clearTimeout(reconnectTimer);
      ws?.close();
    };
  }, [tenantId]);

  // Playback animation timer
  useEffect(() => {
    if (!playbackMode || !playbackPlaying || playbackPoints.length <= 1) return;

    const intervalMs = Math.max(80, Math.floor(600 / playbackSpeed));
    const timer = window.setInterval(() => {
      setPlaybackIndex((prev) => {
        if (prev >= playbackPoints.length - 1) {
          setPlaybackPlaying(false);
          return prev;
        }
        return prev + 1;
      });
    }, intervalMs);

    return () => clearInterval(timer);
  }, [playbackMode, playbackPlaying, playbackSpeed, playbackPoints.length]);

  const handleSelectVehicle = useCallback(
    (vehicleId: string) => {
      setSelectedVehicleId(vehicleId);
      setPlaybackMode(false);
      setPlaybackPlaying(false);
      setPlaybackError(null);

      const pkt = vehiclesMap[vehicleId];
      if (pkt) {
        setFocusTarget({ lat: pkt.lat, lng: pkt.lng, nonce: Date.now() });
      }
    },
    [vehiclesMap],
  );

  const handleStartPlayback = useCallback(
    async (minutes: number) => {
      if (!selectedVehicleId) return;
      setPlaybackLoading(true);
      setPlaybackError(null);

      try {
        const res = await fetch(
          `${API_URL}/api/vehicles/${encodeURIComponent(tenantId)}/${encodeURIComponent(selectedVehicleId)}/history?minutes=${minutes}`,
        );
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = (await res.json()) as { points?: TelemetryPacket[] };
        const points = json.points ?? [];
        if (points.length === 0) {
          setPlaybackError(
            `No historical points found in the last ${minutes} minutes.`,
          );
          return;
        }
        setPlaybackPoints(points);
        setPlaybackIndex(0);
        setPlaybackMode(true);
        setPlaybackPlaying(true);
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        setPlaybackError(`Failed to load history: ${message}`);
      } finally {
        setPlaybackLoading(false);
      }
    },
    [tenantId, selectedVehicleId],
  );

  const handleExitPlayback = useCallback(() => {
    setPlaybackMode(false);
    setPlaybackPlaying(false);
    setPlaybackPoints([]);
    setPlaybackIndex(0);
  }, []);

  const vehiclesList = Object.values(vehiclesMap);
  const selectedVehicle = selectedVehicleId
    ? vehiclesMap[selectedVehicleId] ?? null
    : null;
  const inspectedVehicle =
    playbackMode && playbackPoints.length > 0
      ? playbackPoints[Math.min(playbackIndex, playbackPoints.length - 1)]
      : selectedVehicle;

  return (
    <div className="w-screen h-screen flex bg-slate-950 text-slate-100 overflow-hidden">
      <VehicleSidebar
        tenantId={tenantId}
        onTenantChange={setTenantId}
        wsConnected={wsConnected}
        vehicles={vehiclesList}
        selectedVehicleId={selectedVehicleId}
        onSelectVehicle={handleSelectVehicle}
        nowSec={nowSec}
      />

      <main className="relative flex-1 h-full">
        <FleetMap
          vehicles={vehiclesMap}
          selectedVehicleId={selectedVehicleId}
          onSelectVehicle={handleSelectVehicle}
          nowSec={nowSec}
          focusTarget={focusTarget}
          playbackMode={playbackMode}
          playbackPoints={playbackPoints}
          playbackIndex={playbackIndex}
        />

        {playbackMode ? (
          <PlaybackControls
            points={playbackPoints}
            index={playbackIndex}
            playing={playbackPlaying}
            speedMultiplier={playbackSpeed}
            onIndexChange={(idx) => {
              setPlaybackPlaying(false);
              setPlaybackIndex(idx);
            }}
            onTogglePlay={() => setPlaybackPlaying((p) => !p)}
            onCycleSpeed={() =>
              setPlaybackSpeed((s) => (s === 1 ? 2 : s === 2 ? 5 : 1))
            }
            onReset={() => {
              setPlaybackIndex(0);
              setPlaybackPlaying(true);
            }}
            onExit={handleExitPlayback}
          />
        ) : null}
      </main>

      {inspectedVehicle ? (
        <TelemetryInspector
          vehicle={inspectedVehicle}
          nowSec={nowSec}
          playbackMode={playbackMode}
          playbackLoading={playbackLoading}
          playbackError={playbackError}
          onStartPlayback={handleStartPlayback}
          onExitPlayback={handleExitPlayback}
          onClose={() => {
            handleExitPlayback();
            setSelectedVehicleId(null);
          }}
        />
      ) : null}
    </div>
  );
}

export default App;
