import React, { useEffect, useRef } from 'react';
import maplibregl, { Map as MapLibreMap, Marker } from 'maplibre-gl';
import { TelemetryPacket, VehicleStatus, getVehicleStatus } from '../types';

const MUMBAI_CENTER: [number, number] = [72.8397, 19.3919];
const STYLE_URL = 'https://tiles.openfreemap.org/styles/liberty';

const ROUTE_SOURCE_ID = 'playback-route-source';
const ROUTE_LINE_LAYER_ID = 'playback-route-line';
const ROUTE_POINTS_LAYER_ID = 'playback-route-points';

interface FleetMapProps {
  vehicles: Record<string, TelemetryPacket>;
  selectedVehicleId: string | null;
  onSelectVehicle: (vehicleId: string) => void;
  nowSec: number;
  focusTarget: { lat: number; lng: number; nonce: number } | null;
  playbackMode: boolean;
  playbackPoints: TelemetryPacket[];
  playbackIndex: number;
}

interface AnimatedMarkerState {
  marker: Marker;
  arrowEl: HTMLDivElement;
  labelEl: HTMLDivElement;
  ringEl: HTMLDivElement;
  currentLat: number;
  currentLng: number;
  currentHeading: number;
  startLat: number;
  startLng: number;
  startHeading: number;
  targetLat: number;
  targetLng: number;
  targetHeading: number;
  animStartMs: number;
  animDurationMs: number;
  animating: boolean;
}

function shortestAngleTarget(fromDeg: number, toDeg: number): number {
  const delta = ((toDeg - fromDeg + 540) % 360) - 180;
  return fromDeg + delta;
}

function statusColors(status: VehicleStatus): { fill: string; stroke: string } {
  switch (status) {
    case 'Moving':
      return { fill: '#10B981', stroke: '#ECFDF5' };
    case 'Idle':
      return { fill: '#F59E0B', stroke: '#FFFBEB' };
    case 'Offline':
      return { fill: '#64748B', stroke: '#E2E8F0' };
  }
}

function createMarkerElements(
  vehicleId: string,
  onClick: () => void,
): {
  root: HTMLDivElement;
  arrowEl: HTMLDivElement;
  labelEl: HTMLDivElement;
  ringEl: HTMLDivElement;
} {
  const root = document.createElement('div');
  root.className = 'fleet-marker-root';
  root.addEventListener('click', (e) => {
    e.stopPropagation();
    onClick();
  });

  const ringEl = document.createElement('div');
  ringEl.style.width = '34px';
  ringEl.style.height = '34px';
  ringEl.style.borderRadius = '9999px';
  ringEl.style.display = 'flex';
  ringEl.style.alignItems = 'center';
  ringEl.style.justifyContent = 'center';
  ringEl.style.transition = 'box-shadow 150ms ease';

  const arrowEl = document.createElement('div');
  arrowEl.style.width = '26px';
  arrowEl.style.height = '26px';
  arrowEl.style.display = 'flex';
  arrowEl.style.alignItems = 'center';
  arrowEl.style.justifyContent = 'center';
  arrowEl.innerHTML = `
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
      <path d="M12 2L19 20L12 16.5L5 20L12 2Z" fill="#10B981" stroke="#ECFDF5" stroke-width="1.8" stroke-linejoin="round"/>
    </svg>
  `;

  ringEl.appendChild(arrowEl);
  root.appendChild(ringEl);

  const labelEl = document.createElement('div');
  labelEl.className = 'fleet-marker-label';
  labelEl.textContent = vehicleId;
  root.appendChild(labelEl);

  return { root, arrowEl, labelEl, ringEl };
}

function applyMarkerAppearance(
  state: AnimatedMarkerState,
  status: VehicleStatus,
  selected: boolean,
): void {
  const { fill, stroke } = statusColors(status);
  const path = state.arrowEl.querySelector('path');
  if (path) {
    path.setAttribute('fill', fill);
    path.setAttribute('stroke', stroke);
  }
  state.ringEl.style.boxShadow = selected
    ? '0 0 0 3px rgba(56, 189, 248, 0.9), 0 0 16px rgba(56, 189, 248, 0.6)'
    : 'none';
  state.labelEl.style.borderColor = selected
    ? '#38BDF8'
    : 'rgba(148, 163, 184, 0.35)';
}

export const FleetMap: React.FC<FleetMapProps> = ({
  vehicles,
  selectedVehicleId,
  onSelectVehicle,
  nowSec,
  focusTarget,
  playbackMode,
  playbackPoints,
  playbackIndex,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const mapLoadedRef = useRef(false);
  const markersRef = useRef<Map<string, AnimatedMarkerState>>(new Map());
  const playbackMarkerRef = useRef<AnimatedMarkerState | null>(null);
  const onSelectRef = useRef(onSelectVehicle);
  onSelectRef.current = onSelectVehicle;

  // Initialize MapLibre GL JS map
  useEffect(() => {
    if (!containerRef.current) return;

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: STYLE_URL,
      center: MUMBAI_CENTER,
      zoom: 11.5,
      attributionControl: false,
    });

    map.addControl(new maplibregl.NavigationControl(), 'bottom-right');
    map.addControl(
      new maplibregl.AttributionControl({ compact: true }),
      'bottom-left',
    );

    map.on('load', () => {
      mapLoadedRef.current = true;
      map.addSource(ROUTE_SOURCE_ID, {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });

      map.addLayer({
        id: ROUTE_LINE_LAYER_ID,
        type: 'line',
        source: ROUTE_SOURCE_ID,
        filter: ['==', ['geometry-type'], 'LineString'],
        layout: {
          'line-join': 'round',
          'line-cap': 'round',
        },
        paint: {
          'line-color': '#38BDF8',
          'line-width': 4,
          'line-opacity': 0.85,
        },
      });

      map.addLayer({
        id: ROUTE_POINTS_LAYER_ID,
        type: 'circle',
        source: ROUTE_SOURCE_ID,
        filter: ['==', ['geometry-type'], 'Point'],
        paint: {
          'circle-radius': 3.5,
          'circle-color': '#0EA5E9',
          'circle-stroke-width': 1,
          'circle-stroke-color': '#F8FAFC',
        },
      });
    });

    mapRef.current = map;

    let rafId = 0;
    const stepAnimations = (now: number) => {
      for (const state of markersRef.current.values()) {
        if (!state.animating) continue;
        const t = Math.min(1, (now - state.animStartMs) / state.animDurationMs);
        // Smooth easeOutCubic
        const eased = 1 - Math.pow(1 - t, 3);
        const lat = state.startLat + (state.targetLat - state.startLat) * eased;
        const lng = state.startLng + (state.targetLng - state.startLng) * eased;
        const heading =
          state.startHeading +
          (state.targetHeading - state.startHeading) * eased;

        state.currentLat = lat;
        state.currentLng = lng;
        state.currentHeading = heading;
        state.marker.setLngLat([lng, lat]);
        state.arrowEl.style.transform = `rotate(${heading}deg)`;

        if (t >= 1) {
          state.currentHeading = ((state.targetHeading % 360) + 360) % 360;
          state.animating = false;
        }
      }
      rafId = requestAnimationFrame(stepAnimations);
    };
    rafId = requestAnimationFrame(stepAnimations);

    return () => {
      cancelAnimationFrame(rafId);
      for (const state of markersRef.current.values()) {
        state.marker.remove();
      }
      markersRef.current.clear();
      playbackMarkerRef.current?.marker.remove();
      playbackMarkerRef.current = null;
      map.remove();
      mapRef.current = null;
      mapLoadedRef.current = false;
    };
  }, []);

  // Sync live vehicle markers (hidden while in Trip Playback mode)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const nowMs = performance.now();
    const activeIds = new Set(Object.keys(vehicles));

    // Remove markers for vehicles no longer present
    for (const [id, state] of markersRef.current.entries()) {
      if (!activeIds.has(id)) {
        state.marker.remove();
        markersRef.current.delete(id);
      }
    }

    for (const packet of Object.values(vehicles)) {
      const status = getVehicleStatus(packet, nowSec);
      const isSelected = packet.vehicle_id === selectedVehicleId;
      let state = markersRef.current.get(packet.vehicle_id);

      if (!state) {
        const { root, arrowEl, labelEl, ringEl } = createMarkerElements(
          packet.vehicle_id,
          () => onSelectRef.current(packet.vehicle_id),
        );
        arrowEl.style.transform = `rotate(${packet.heading}deg)`;
        const marker = new maplibregl.Marker({ element: root, anchor: 'center' })
          .setLngLat([packet.lng, packet.lat])
          .addTo(map);

        state = {
          marker,
          arrowEl,
          labelEl,
          ringEl,
          currentLat: packet.lat,
          currentLng: packet.lng,
          currentHeading: packet.heading,
          startLat: packet.lat,
          startLng: packet.lng,
          startHeading: packet.heading,
          targetLat: packet.lat,
          targetLng: packet.lng,
          targetHeading: packet.heading,
          animStartMs: nowMs,
          animDurationMs: 900,
          animating: false,
        };
        markersRef.current.set(packet.vehicle_id, state);
      } else {
        const moved =
          Math.abs(state.targetLat - packet.lat) > 1e-7 ||
          Math.abs(state.targetLng - packet.lng) > 1e-7 ||
          Math.abs(state.targetHeading - packet.heading) > 0.5;

        if (moved) {
          state.startLat = state.currentLat;
          state.startLng = state.currentLng;
          state.startHeading = state.currentHeading;
          state.targetLat = packet.lat;
          state.targetLng = packet.lng;
          state.targetHeading = shortestAngleTarget(
            state.currentHeading,
            packet.heading,
          );
          state.animStartMs = nowMs;
          state.animDurationMs = 900;
          state.animating = true;
        }
      }

      state.marker.getElement().style.display = playbackMode ? 'none' : 'flex';
      applyMarkerAppearance(state, status, isSelected);
    }
  }, [vehicles, selectedVehicleId, nowSec, playbackMode]);

  // Fly to focused vehicle when selected from sidebar
  useEffect(() => {
    if (!focusTarget || !mapRef.current) return;
    mapRef.current.easeTo({
      center: [focusTarget.lng, focusTarget.lat],
      zoom: Math.max(mapRef.current.getZoom(), 13.5),
      duration: 700,
    });
  }, [focusTarget]);

  // Render Trip Playback route polyline & active playback marker
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoadedRef.current) return;

    const source = map.getSource(ROUTE_SOURCE_ID) as
      | maplibregl.GeoJSONSource
      | undefined;

    if (!playbackMode || playbackPoints.length === 0) {
      source?.setData({ type: 'FeatureCollection', features: [] });
      if (playbackMarkerRef.current) {
        playbackMarkerRef.current.marker.remove();
        playbackMarkerRef.current = null;
      }
      return;
    }

    const coordinates = playbackPoints.map((pt) => [pt.lng, pt.lat]);
    source?.setData({
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: {},
          geometry: { type: 'LineString', coordinates },
        },
        ...playbackPoints.map((pt) => ({
          type: 'Feature' as const,
          properties: { ts: pt.ts },
          geometry: { type: 'Point' as const, coordinates: [pt.lng, pt.lat] },
        })),
      ],
    });

    const activePt =
      playbackPoints[Math.min(playbackIndex, playbackPoints.length - 1)];

    if (!playbackMarkerRef.current) {
      const { root, arrowEl, labelEl, ringEl } = createMarkerElements(
        `${activePt.vehicle_id} (Playback)`,
        () => {},
      );
      const marker = new maplibregl.Marker({ element: root, anchor: 'center' })
        .setLngLat([activePt.lng, activePt.lat])
        .addTo(map);
      playbackMarkerRef.current = {
        marker,
        arrowEl,
        labelEl,
        ringEl,
        currentLat: activePt.lat,
        currentLng: activePt.lng,
        currentHeading: activePt.heading,
        startLat: activePt.lat,
        startLng: activePt.lng,
        startHeading: activePt.heading,
        targetLat: activePt.lat,
        targetLng: activePt.lng,
        targetHeading: activePt.heading,
        animStartMs: 0,
        animDurationMs: 0,
        animating: false,
      };
      applyMarkerAppearance(playbackMarkerRef.current, 'Moving', true);
    }

    playbackMarkerRef.current.marker.setLngLat([activePt.lng, activePt.lat]);
    playbackMarkerRef.current.arrowEl.style.transform = `rotate(${activePt.heading}deg)`;
  }, [playbackMode, playbackPoints, playbackIndex]);

  // Fit bounds once when entering playback with points
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !playbackMode || playbackPoints.length === 0) return;

    const bounds = new maplibregl.LngLatBounds();
    for (const pt of playbackPoints) {
      bounds.extend([pt.lng, pt.lat]);
    }
    map.fitBounds(bounds, { padding: 90, maxZoom: 15, duration: 700 });
  }, [playbackMode, playbackPoints]);

  return <div ref={containerRef} className="w-full h-full" />;
};
