import React, { useMemo, useState } from 'react';
import { Radio, Search, Truck } from 'lucide-react';
import { TelemetryPacket, VehicleStatus, getVehicleStatus } from '../types';

interface VehicleSidebarProps {
  tenantId: string;
  onTenantChange: (tenantId: string) => void;
  wsConnected: boolean;
  vehicles: TelemetryPacket[];
  selectedVehicleId: string | null;
  onSelectVehicle: (vehicleId: string) => void;
  nowSec: number;
}

const STATUS_BADGE_CLASSES: Record<VehicleStatus, string> = {
  Moving: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/40',
  Idle: 'bg-amber-500/15 text-amber-400 border-amber-500/40',
  Offline: 'bg-slate-500/20 text-slate-400 border-slate-500/40',
};

export const VehicleSidebar: React.FC<VehicleSidebarProps> = ({
  tenantId,
  onTenantChange,
  wsConnected,
  vehicles,
  selectedVehicleId,
  onSelectVehicle,
  nowSec,
}) => {
  const [query, setQuery] = useState('');
  const [tenantDraft, setTenantDraft] = useState(tenantId);

  const stats = useMemo(() => {
    let moving = 0;
    let idle = 0;
    let offline = 0;
    for (const v of vehicles) {
      const s = getVehicleStatus(v, nowSec);
      if (s === 'Moving') moving++;
      else if (s === 'Idle') idle++;
      else offline++;
    }
    return { moving, idle, offline };
  }, [vehicles, nowSec]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return vehicles
      .filter((v) => !q || v.vehicle_id.toLowerCase().includes(q))
      .sort((a, b) => a.vehicle_id.localeCompare(b.vehicle_id));
  }, [vehicles, query]);

  return (
    <aside className="w-80 h-full bg-slate-950/90 backdrop-blur-md border-r border-slate-800 flex flex-col z-10">
      <div className="p-4 border-b border-slate-800 space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Truck className="w-5 h-5 text-sky-400" />
            <h1 className="font-bold text-base tracking-tight text-slate-100">
              FleetPulse Live
            </h1>
          </div>
          <span
            className={`inline-flex items-center gap-1.5 text-xs font-semibold px-2 py-0.5 rounded-full border ${
              wsConnected
                ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/40'
                : 'bg-rose-500/15 text-rose-400 border-rose-500/40'
            }`}
          >
            <Radio className="w-3 h-3" />
            {wsConnected ? 'WS Live' : 'Reconnecting'}
          </span>
        </div>

        <form
          className="flex gap-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            if (tenantDraft.trim()) onTenantChange(tenantDraft.trim());
          }}
        >
          <input
            type="text"
            value={tenantDraft}
            onChange={(e) => setTenantDraft(e.target.value)}
            placeholder="Tenant ID"
            className="flex-1 bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-100 focus:outline-none focus:border-sky-500"
          />
          <button
            type="submit"
            className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200 border border-slate-700"
          >
            Switch
          </button>
        </form>

        <div className="grid grid-cols-3 gap-2 text-center">
          <div className="bg-slate-900/90 border border-slate-800 rounded-lg py-1.5">
            <div className="text-sm font-bold text-emerald-400">{stats.moving}</div>
            <div className="text-[11px] text-slate-400">Moving</div>
          </div>
          <div className="bg-slate-900/90 border border-slate-800 rounded-lg py-1.5">
            <div className="text-sm font-bold text-amber-400">{stats.idle}</div>
            <div className="text-[11px] text-slate-400">Idle</div>
          </div>
          <div className="bg-slate-900/90 border border-slate-800 rounded-lg py-1.5">
            <div className="text-sm font-bold text-slate-400">{stats.offline}</div>
            <div className="text-[11px] text-slate-400">Offline</div>
          </div>
        </div>

        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-2.5" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter vehicle ID..."
            className="w-full bg-slate-900 border border-slate-800 rounded-lg pl-8 pr-3 py-1.5 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-sky-500"
          />
        </div>
      </div>

      <div className="flex-1 overflow-y-auto divide-y divide-slate-800/70">
        {filtered.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500">
            No active vehicles for tenant <span className="text-slate-300">{tenantId}</span>.
            Start the simulator or driver app to stream telemetry.
          </div>
        ) : (
          filtered.map((v) => {
            const status = getVehicleStatus(v, nowSec);
            const ageSec = Math.max(0, nowSec - v.ts);
            const selected = v.vehicle_id === selectedVehicleId;

            return (
              <button
                key={v.vehicle_id}
                onClick={() => onSelectVehicle(v.vehicle_id)}
                className={`w-full text-left px-4 py-3 transition-colors hover:bg-slate-900/90 ${
                  selected ? 'bg-sky-950/50 border-l-2 border-l-sky-400' : ''
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="font-mono text-sm font-semibold text-slate-100">
                    {v.vehicle_id}
                  </span>
                  <span
                    className={`text-[11px] font-semibold px-2 py-0.5 rounded-full border ${STATUS_BADGE_CLASSES[status]}`}
                  >
                    {status}
                  </span>
                </div>
                <div className="mt-1.5 flex items-center justify-between text-xs text-slate-400">
                  <span>
                    <strong className="text-slate-200">
                      {v.speed_kmh.toFixed(1)}
                    </strong>{' '}
                    km/h · {Math.round(v.heading)}°
                  </span>
                  <span>{ageSec}s ago</span>
                </div>
              </button>
            );
          })
        )}
      </div>
    </aside>
  );
};
