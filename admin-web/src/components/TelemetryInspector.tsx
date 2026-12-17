import React, { useState } from 'react';
import { Activity, History, X } from 'lucide-react';
import {
  TelemetryPacket,
  getAdaptiveIntervalInfo,
  getVehicleStatus,
} from '../types';

interface TelemetryInspectorProps {
  vehicle: TelemetryPacket | null;
  nowSec: number;
  playbackMode: boolean;
  playbackLoading: boolean;
  playbackError: string | null;
  onStartPlayback: (minutes: number) => void;
  onExitPlayback: () => void;
  onClose: () => void;
}

export const TelemetryInspector: React.FC<TelemetryInspectorProps> = ({
  vehicle,
  nowSec,
  playbackMode,
  playbackLoading,
  playbackError,
  onStartPlayback,
  onExitPlayback,
  onClose,
}) => {
  const [minutes, setMinutes] = useState(30);

  if (!vehicle) return null;

  const status = getVehicleStatus(vehicle, nowSec);
  const adaptive = getAdaptiveIntervalInfo(vehicle);
  const ageSec = Math.max(0, nowSec - vehicle.ts);

  return (
    <aside className="w-96 h-full bg-slate-950/95 backdrop-blur-md border-l border-slate-800 flex flex-col z-10">
      <div className="p-4 border-b border-slate-800 flex items-center justify-between">
        <div>
          <div className="text-xs uppercase tracking-wider text-slate-400">
            Telemetry Inspector
          </div>
          <div className="font-mono text-lg font-bold text-slate-100">
            {vehicle.vehicle_id}
          </div>
        </div>
        <button
          onClick={onClose}
          className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800"
          aria-label="Close Inspector"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {/* Adaptive Interval Status */}
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-3 space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-sky-400">
              <Activity className="w-3.5 h-3.5" />
              Adaptive Interval Status
            </span>
            <span className="text-xs font-mono font-bold text-emerald-400">
              {adaptive.cadence}
            </span>
          </div>
          <div className="text-sm font-semibold text-slate-100">
            {adaptive.label}
          </div>
          <div className="text-xs text-slate-400">{adaptive.detail}</div>
        </div>

        {/* Metrics Grid */}
        <div className="grid grid-cols-2 gap-2.5 text-xs">
          <div className="bg-slate-900 border border-slate-800 rounded-lg p-2.5">
            <div className="text-slate-400">Status / Last Seen</div>
            <div className="mt-0.5 font-semibold text-slate-100">
              {status} ({ageSec}s ago)
            </div>
          </div>
          <div className="bg-slate-900 border border-slate-800 rounded-lg p-2.5">
            <div className="text-slate-400">Speed / Heading</div>
            <div className="mt-0.5 font-semibold text-slate-100">
              {vehicle.speed_kmh.toFixed(1)} km/h · {Math.round(vehicle.heading)}°
            </div>
          </div>
          <div className="bg-slate-900 border border-slate-800 rounded-lg p-2.5">
            <div className="text-slate-400">Accuracy / Seq</div>
            <div className="mt-0.5 font-semibold text-slate-100">
              ±{vehicle.accuracy_m}m · #{vehicle.seq}
            </div>
          </div>
          <div className="bg-slate-900 border border-slate-800 rounded-lg p-2.5">
            <div className="text-slate-400">Ignition / Device</div>
            <div className="mt-0.5 font-semibold text-slate-100 truncate">
              {vehicle.ignition ? 'ON' : 'OFF'} · {vehicle.device_id}
            </div>
          </div>
        </div>

        {/* Trip Playback Controls */}
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-3 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-200">
              <History className="w-3.5 h-3.5 text-sky-400" />
              Trip Playback (TimescaleDB)
            </span>
            <select
              value={minutes}
              onChange={(e) => setMinutes(Number(e.target.value))}
              className="bg-slate-950 border border-slate-700 rounded px-2 py-1 text-xs text-slate-200"
            >
              <option value={15}>Last 15m</option>
              <option value={30}>Last 30m</option>
              <option value={60}>Last 60m</option>
              <option value={180}>Last 3h</option>
            </select>
          </div>

          {playbackMode ? (
            <button
              onClick={onExitPlayback}
              className="w-full py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-xs font-semibold text-white transition-colors"
            >
              Exit Trip Playback
            </button>
          ) : (
            <button
              disabled={playbackLoading}
              onClick={() => onStartPlayback(minutes)}
              className="w-full py-2 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-xs font-semibold text-white transition-colors"
            >
              {playbackLoading
                ? 'Loading Historical Breadcrumbs...'
                : `Load Trip Playback (${minutes}m)`}
            </button>
          )}

          {playbackError ? (
            <div className="text-xs text-amber-400">{playbackError}</div>
          ) : null}
        </div>

        {/* Raw JSON */}
        <div className="space-y-1.5">
          <div className="text-xs font-semibold text-slate-400">
            Canonical Telemetry JSON
          </div>
          <pre className="bg-slate-900 border border-slate-800 rounded-xl p-3 text-[11px] leading-relaxed font-mono text-emerald-300 overflow-x-auto">
            {JSON.stringify(vehicle, null, 2)}
          </pre>
        </div>
      </div>
    </aside>
  );
};
