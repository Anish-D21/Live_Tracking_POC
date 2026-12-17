import React from 'react';
import { Pause, Play, RotateCcw, X } from 'lucide-react';
import { TelemetryPacket } from '../types';

interface PlaybackControlsProps {
  points: TelemetryPacket[];
  index: number;
  playing: boolean;
  speedMultiplier: number;
  onIndexChange: (index: number) => void;
  onTogglePlay: () => void;
  onCycleSpeed: () => void;
  onReset: () => void;
  onExit: () => void;
}

export const PlaybackControls: React.FC<PlaybackControlsProps> = ({
  points,
  index,
  playing,
  speedMultiplier,
  onIndexChange,
  onTogglePlay,
  onCycleSpeed,
  onReset,
  onExit,
}) => {
  if (points.length === 0) return null;

  const current = points[Math.min(index, points.length - 1)];
  const timeStr = new Date(current.ts * 1000).toLocaleTimeString();

  return (
    <div className="absolute bottom-6 left-1/2 -translate-x-1/2 z-20 w-[min(680px,calc(100%-3rem))] bg-slate-950/95 backdrop-blur-md border border-slate-700 rounded-2xl p-4 shadow-2xl space-y-3">
      <div className="flex items-center justify-between text-xs">
        <div className="flex items-center gap-2">
          <span className="px-2 py-0.5 rounded bg-sky-500/20 text-sky-300 font-semibold">
            TRIP PLAYBACK
          </span>
          <span className="font-mono font-bold text-slate-100">
            {current.vehicle_id}
          </span>
          <span className="text-slate-400">
            Point {index + 1} / {points.length}
          </span>
        </div>
        <div className="flex items-center gap-3 text-slate-300">
          <span>{timeStr}</span>
          <span>{current.speed_kmh.toFixed(1)} km/h</span>
          <button
            onClick={onExit}
            className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-slate-100"
            title="Exit Playback"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      <input
        type="range"
        min={0}
        max={Math.max(0, points.length - 1)}
        value={index}
        onChange={(e) => onIndexChange(Number(e.target.value))}
        className="w-full accent-sky-400 cursor-pointer"
      />

      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <button
            onClick={onTogglePlay}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-xs font-semibold text-white"
          >
            {playing ? (
              <>
                <Pause className="w-3.5 h-3.5" /> Pause
              </>
            ) : (
              <>
                <Play className="w-3.5 h-3.5" /> Play
              </>
            )}
          </button>
          <button
            onClick={onReset}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200"
          >
            <RotateCcw className="w-3.5 h-3.5" /> Restart
          </button>
        </div>

        <button
          onClick={onCycleSpeed}
          className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-mono font-semibold text-sky-300"
        >
          {speedMultiplier}x speed
        </button>
      </div>
    </div>
  );
};
