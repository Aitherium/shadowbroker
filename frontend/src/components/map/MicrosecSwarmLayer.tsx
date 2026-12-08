'use client';

/**
 * Live Animated Zero-Libc Micro-Agent Swarm Visualizer for ShadowBroker's MapLibre Globe.
 *
 * Polls `/api/microsec/prospectors`, `/api/microsec/geojson`, and `/api/microsec/status`,
 * then renders real-time WebGL layers directly onto the MapLibre 3D/2D globe:
 *   1. Exact geodesic scan-radius footprints (`radius_km`) around every Prospector zone.
 *   2. Animated expanding radar sweep pulse rings radiating from active Prospector corridors.
 *   3. Great-circle spherical flight arcs linking sovereign command hubs, global Prospector
 *      corridors, live triaged OSINT threat targets, and verified RED->PATCH->GREEN shields.
 *   4. 30fps imperative WebGL swarm particles (`GeoJSONSource.setData`, zero React churn)
 *      visibly flying along the great-circle arcs + patrolling Prospector orbits in real time.
 *   5. Collapsible Aitherium Obsidian Swarm Command HUD with 1-click corridor `flyTo`,
 *      live synthesized MW/DC/SIGINT/Threat metrics, and operator click-to-drop deployment.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Layer, Source, type MapRef } from 'react-map-gl/maplibre';
import {
  Activity,
  ChevronDown,
  ChevronUp,
  Crosshair,
  ExternalLink,
  Globe,
  Radar,
  ShieldCheck,
  Zap,
} from 'lucide-react';
import { API_BASE } from '@/lib/api';

const EMPTY_FC: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };

export interface ProspectorDeploymentItem {
  deployment_id: string;
  name: string;
  lat: number;
  lng: number;
  radius_km: number;
  mission_profile: string;
  classification: string;
  color?: string;
  agent_count: number;
  wall_ms: number;
  merkle_root: string;
  deployed_at_utc: string;
  inventory?: {
    datacenters?: number;
    power_plants?: number;
    total_capacity_mw?: number;
    fuel_mix_mw?: Record<string, number>;
    military_bases?: number;
    airports?: number;
    active_flights?: number;
    ships?: number;
    sigint?: number;
    cctv?: number;
    osint_signals?: number;
    malware_c2?: number;
    internet_outages?: number;
    liveuamap?: number;
  };
  scores?: {
    compute_opportunity?: number;
    energy_density?: number;
    threat_exposure?: number;
    signal_activity?: number;
  };
  signature?: {
    alg?: string;
    key_id?: string;
    verified?: boolean;
  };
}

export interface MicrosecSwarmStatus {
  binary?: {
    available?: boolean;
    binary_bytes?: number;
    binary_sha256?: string;
    elf_static_zero_libc?: boolean;
  };
  signer?: {
    algorithm?: string;
    key_id?: string;
  };
  latest_sweep?: {
    sweep_id?: string;
    total_triaged?: number;
    merkle_root?: string;
    severity_counts?: Record<string, number>;
  };
  receipts?: {
    verified_bundles?: number;
    total_verified_agents?: number;
    tier2_verified_patches?: number;
  };
}

export interface MicrosecSwarmState {
  enabled: boolean;
  setEnabled: React.Dispatch<React.SetStateAction<boolean>>;
  dropArmed: boolean;
  setDropArmed: React.Dispatch<React.SetStateAction<boolean>>;
  dropNotice: string | null;
  setDropNotice: React.Dispatch<React.SetStateAction<string | null>>;
  prospectors: ProspectorDeploymentItem[];
  geojson: GeoJSON.FeatureCollection | null;
  status: MicrosecSwarmStatus | null;
  lastUpdatedMs: number;
  refresh: () => Promise<void>;
  deployAtCoord: (lat: number, lng: number) => Promise<void>;
}

interface SwarmArcDef {
  id: string;
  coords: [number, number][];
  color: string;
  kind: 'prospector' | 'threat' | 'patch';
  speed: number;
  phase: number;
  particles: number;
}

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;
const EARTH_RADIUS_KM = 6371.0088;

function classificationColor(cls: string | undefined): string {
  switch (cls) {
    case 'CONTESTED_INFRA_HOTSPOT':
      return '#ef4444';
    case 'CYBER_THREAT_CLUSTER':
      return '#f97316';
    case 'SOVEREIGN_COMPUTE_CORRIDOR':
      return '#10b981';
    case 'ENERGY_POWERHOUSE_ZONE':
      return '#22d3ee';
    case 'MARITIME_AIR_CHOKEPOINT':
      return '#38bdf8';
    case 'SIGINT_SENSOR_HUB':
      return '#a855f7';
    default:
      return '#06b6d4';
  }
}

/** Build a true spherical geodesic circle polygon (radius_km) for MapLibre. */
function buildGeodesicCircle(lng: number, lat: number, radiusKm: number, steps = 40): [number, number][] {
  const latR = lat * DEG2RAD;
  const lngR = lng * DEG2RAD;
  const angDist = Math.max(2, radiusKm) / EARTH_RADIUS_KM;
  const ring: [number, number][] = [];
  for (let i = 0; i <= steps; i += 1) {
    const bearing = (2 * Math.PI * i) / steps;
    const sinLat = Math.sin(latR) * Math.cos(angDist) + Math.cos(latR) * Math.sin(angDist) * Math.cos(bearing);
    const ptLat = Math.asin(Math.max(-1, Math.min(1, sinLat)));
    const ptLng =
      lngR +
      Math.atan2(
        Math.sin(bearing) * Math.sin(angDist) * Math.cos(latR),
        Math.cos(angDist) - Math.sin(latR) * Math.sin(ptLat),
      );
    let degLng = ptLng * RAD2DEG;
    if (degLng > 180) degLng -= 360;
    if (degLng < -180) degLng += 360;
    ring.push([Number(degLng.toFixed(4)), Number((ptLat * RAD2DEG).toFixed(4))]);
  }
  return ring;
}

/** Spherical linear interpolation (great-circle arc) split cleanly across the antimeridian. */
function slerpGreatCircle(
  from: [number, number],
  to: [number, number],
  segments = 36,
): [number, number][] {
  const lat1 = from[1] * DEG2RAD;
  const lon1 = from[0] * DEG2RAD;
  const lat2 = to[1] * DEG2RAD;
  const lon2 = to[0] * DEG2RAD;

  const x1 = Math.cos(lat1) * Math.cos(lon1);
  const y1 = Math.cos(lat1) * Math.sin(lon1);
  const z1 = Math.sin(lat1);

  const x2 = Math.cos(lat2) * Math.cos(lon2);
  const y2 = Math.cos(lat2) * Math.sin(lon2);
  const z2 = Math.sin(lat2);

  const dot = Math.max(-1, Math.min(1, x1 * x2 + y1 * y2 + z1 * z2));
  const omega = Math.acos(dot);
  const sinOmega = Math.sin(omega);

  const pts: [number, number][] = [];
  for (let i = 0; i <= segments; i += 1) {
    const t = i / segments;
    let x: number;
    let y: number;
    let z: number;
    if (sinOmega < 1e-5) {
      x = x1 + (x2 - x1) * t;
      y = y1 + (y2 - y1) * t;
      z = z1 + (z2 - z1) * t;
    } else {
      const a = Math.sin((1 - t) * omega) / sinOmega;
      const b = Math.sin(t * omega) / sinOmega;
      x = a * x1 + b * x2;
      y = a * y1 + b * y2;
      z = a * z1 + b * z2;
    }
    const len = Math.hypot(x, y, z) || 1;
    const lat = Math.asin(Math.max(-1, Math.min(1, z / len))) * RAD2DEG;
    const lon = Math.atan2(y / len, x / len) * RAD2DEG;
    pts.push([Number(lon.toFixed(4)), Number(lat.toFixed(4))]);
  }
  return pts;
}

/** Split a coordinate sequence into segments that never jump across +/-180 deg longitude. */
function splitAntimeridian(coords: [number, number][]): [number, number][][] {
  if (coords.length < 2) return [];
  const segs: [number, number][][] = [];
  let current: [number, number][] = [coords[0]];
  for (let i = 1; i < coords.length; i += 1) {
    const prev = coords[i - 1];
    const next = coords[i];
    if (Math.abs(next[0] - prev[0]) > 180) {
      if (current.length >= 2) segs.push(current);
      current = [next];
    } else {
      current.push(next);
    }
  }
  if (current.length >= 2) segs.push(current);
  return segs;
}

function sampleAlongArc(coords: [number, number][], t: number): [number, number] {
  if (coords.length === 0) return [0, 0];
  if (coords.length === 1) return coords[0];
  const clamped = ((t % 1) + 1) % 1;
  const exact = clamped * (coords.length - 1);
  const idx = Math.min(coords.length - 2, Math.floor(exact));
  const frac = exact - idx;
  const a = coords[idx];
  const b = coords[idx + 1];
  if (Math.abs(b[0] - a[0]) > 180) return frac < 0.5 ? a : b;
  return [a[0] + (b[0] - a[0]) * frac, a[1] + (b[1] - a[1]) * frac];
}

export function useMicrosecSwarm(active: boolean): MicrosecSwarmState {
  const [enabled, setEnabled] = useState<boolean>(true);
  const [dropArmed, setDropArmed] = useState<boolean>(false);
  const [dropNotice, setDropNotice] = useState<string | null>(null);
  const [prospectors, setProspectors] = useState<ProspectorDeploymentItem[]>([]);
  const [geojson, setGeojson] = useState<GeoJSON.FeatureCollection | null>(null);
  const [status, setStatus] = useState<MicrosecSwarmStatus | null>(null);
  const [lastUpdatedMs, setLastUpdatedMs] = useState<number>(0);

  const refresh = useCallback(async () => {
    try {
      const [pRes, gRes, sRes] = await Promise.all([
        fetch(`${API_BASE}/api/microsec/prospectors`, { cache: 'no-store' }),
        fetch(`${API_BASE}/api/microsec/geojson`, { cache: 'no-store' }),
        fetch(`${API_BASE}/api/microsec/status`, { cache: 'no-store' }),
      ]);
      if (pRes.ok) {
        const pd = await pRes.json();
        if (Array.isArray(pd?.deployments)) {
          // Deduplicate visually by rounded (lat, lng) keeping newest deployment first
          const seen = new Set<string>();
          const unique: ProspectorDeploymentItem[] = [];
          for (const item of pd.deployments as ProspectorDeploymentItem[]) {
            const k = `${Number(item.lat).toFixed(2)},${Number(item.lng).toFixed(2)}`;
            if (seen.has(k)) continue;
            seen.add(k);
            unique.push(item);
          }
          setProspectors(unique);
        }
      }
      if (gRes.ok) {
        const gd = await gRes.json();
        if (gd?.type === 'FeatureCollection') setGeojson(gd);
      }
      if (sRes.ok) {
        setStatus(await sRes.json());
      }
      setLastUpdatedMs(Date.now());
    } catch {
      /* non-fatal */
    }
  }, []);

  useEffect(() => {
    if (!active) return undefined;
    refresh();
    const id = setInterval(refresh, 15_000);
    return () => clearInterval(id);
  }, [active, refresh]);

  const deployAtCoord = useCallback(
    async (lat: number, lng: number) => {
      setDropArmed(false);
      setDropNotice(`Launching Prospector squad to ${lat.toFixed(2)}, ${lng.toFixed(2)}...`);
      try {
        const res = await fetch(`${API_BASE}/api/microsec/prospect`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: `Prospector ${lat >= 0 ? `${lat.toFixed(1)}N` : `${Math.abs(lat).toFixed(1)}S`} ${lng >= 0 ? `${lng.toFixed(1)}E` : `${Math.abs(lng).toFixed(1)}W`}`,
            lat,
            lng,
            radius_km: 180,
            mission_profile: 'full_spectrum',
            max_sub_agents: 6,
            sync_pins: true,
          }),
        });
        if (res.status === 403) {
          setDropNotice('Operator auth required to deploy live Prospector squads (read-only public view).');
          return;
        }
        if (!res.ok) {
          setDropNotice(`Deployment failed (HTTP ${res.status}).`);
          return;
        }
        const data = await res.json();
        const dep = data?.deployment;
        const inv = dep?.inventory || {};
        setDropNotice(
          `Deployed ${dep?.agent_count ?? 1} zero-libc ELF agents (${dep?.classification ?? 'ACTIVE'} · ${inv.datacenters ?? 0} DCs · ${Math.round(Number(inv.total_capacity_mw ?? 0))} MW)`,
        );
        await refresh();
      } catch {
        setDropNotice('Network error while deploying Prospector squad.');
      }
    },
    [refresh],
  );

  return {
    enabled,
    setEnabled,
    dropArmed,
    setDropArmed,
    dropNotice,
    setDropNotice,
    prospectors,
    geojson,
    status,
    lastUpdatedMs,
    refresh,
    deployAtCoord,
  };
}

/** WebGL MapLibre layers + 30fps imperative particle/radar animation inside <Map>. */
export function MicrosecSwarmMapLayers({
  state,
  visible,
  mapRef,
}: {
  state: MicrosecSwarmState;
  visible: boolean;
  mapRef: React.RefObject<MapRef | null>;
}) {
  const { prospectors, geojson, dropArmed, deployAtCoord } = state;

  // Build static geodesic radius footprints + beacon points + great-circle swarm arcs
  const { ringsFC, beaconsFC, arcsFC, arcDefs } = useMemo(() => {
    if (!visible) {
      return { ringsFC: EMPTY_FC, beaconsFC: EMPTY_FC, arcsFC: EMPTY_FC, arcDefs: [] as SwarmArcDef[] };
    }

    const ringFeatures: GeoJSON.Feature[] = [];
    const beaconFeatures: GeoJSON.Feature[] = [];
    const arcFeatures: GeoJSON.Feature[] = [];
    const defs: SwarmArcDef[] = [];

    // Primary Sovereign Command Hub (Silicon Valley / DGX Spark anchor) & US-East Relay (Ashburn)
    const hubWest: [number, number] = [-121.9552, 37.3541];
    const hubEast: [number, number] = [-77.4875, 39.0438];

    prospectors.forEach((dep, idx) => {
      const color = dep.color || classificationColor(dep.classification);
      const ring = buildGeodesicCircle(dep.lng, dep.lat, dep.radius_km || 150, 44);
      ringFeatures.push({
        type: 'Feature',
        properties: {
          id: dep.deployment_id,
          color,
          classification: dep.classification,
        },
        geometry: {
          type: 'Polygon',
          coordinates: [ring],
        },
      });

      const dcs = dep.inventory?.datacenters ?? 0;
      const gw = ((dep.inventory?.total_capacity_mw ?? 0) / 1000).toFixed(1);
      const shortName = dep.name.split(' ').slice(0, 2).join(' ').toUpperCase();
      beaconFeatures.push({
        type: 'Feature',
        properties: {
          id: dep.deployment_id,
          color,
          label: `${shortName} · ${dcs} DC · ${gw} GW`,
          agents: dep.agent_count,
          threat: dep.scores?.threat_exposure ?? 0,
        },
        geometry: {
          type: 'Point',
          coordinates: [dep.lng, dep.lat],
        },
      });

      // Route swarm arc from nearest sovereign command hub to this Prospector zone
      const origin = dep.lng < -30 ? hubWest : hubEast;
      const distDeg = Math.hypot(dep.lng - origin[0], dep.lat - origin[1]);
      if (distDeg > 1.5) {
        const gc = slerpGreatCircle(origin, [dep.lng, dep.lat], 40);
        const segs = splitAntimeridian(gc);
        segs.forEach((seg, sIdx) => {
          arcFeatures.push({
            type: 'Feature',
            properties: { id: `arc-p-${idx}-${sIdx}`, color, kind: 'prospector' },
            geometry: { type: 'LineString', coordinates: seg },
          });
        });
        defs.push({
          id: `prosp-${dep.deployment_id}`,
          coords: gc,
          color,
          kind: 'prospector',
          speed: 0.11 + (idx % 4) * 0.025,
          phase: (idx * 0.17) % 1,
          particles: Math.min(4, Math.max(2, dep.agent_count)),
        });
      }
    });

    // Add inter-corridor global mesh ring arcs linking adjacent Prospector hubs around the world
    if (prospectors.length >= 3) {
      const sortedLon = [...prospectors].sort((a, b) => a.lng - b.lng);
      for (let i = 0; i < sortedLon.length; i += 1) {
        const a = sortedLon[i];
        const b = sortedLon[(i + 1) % sortedLon.length];
        const gc = slerpGreatCircle([a.lng, a.lat], [b.lng, b.lat], 32);
        const segs = splitAntimeridian(gc);
        segs.forEach((seg, sIdx) => {
          arcFeatures.push({
            type: 'Feature',
            properties: { id: `arc-mesh-${i}-${sIdx}`, color: '#22d3ee', kind: 'prospector' },
            geometry: { type: 'LineString', coordinates: seg },
          });
        });
        defs.push({
          id: `mesh-${i}`,
          coords: gc,
          color: '#22d3ee',
          kind: 'prospector',
          speed: 0.08 + (i % 3) * 0.02,
          phase: (i * 0.23) % 1,
          particles: 1,
        });
      }
    }

    // Add high-priority OSINT threat & RED->PATCH->GREEN interceptor arcs
    const extraFeatures = (geojson?.features || []).filter((f) => {
      const layer = String((f.properties as Record<string, unknown>)?.layer || '');
      return layer === 'awzeal_microsec_osint' || layer === 'awzeal_microsec_patches';
    });
    extraFeatures.slice(0, 14).forEach((feat, idx) => {
      if (feat.geometry?.type !== 'Point') return;
      const [lng, lat] = feat.geometry.coordinates as [number, number];
      const props = (feat.properties || {}) as Record<string, unknown>;
      const isPatch = props.layer === 'awzeal_microsec_patches';
      const sev = String(props.severity || 'MEDIUM').toUpperCase();
      if (!isPatch && sev !== 'CRITICAL' && sev !== 'HIGH') return;
      const origin = lng < -20 ? hubWest : hubEast;
      const gc = slerpGreatCircle(origin, [lng, lat], 30);
      const color = isPatch ? '#10b981' : sev === 'CRITICAL' ? '#ef4444' : '#f59e0b';
      const segs = splitAntimeridian(gc);
      segs.forEach((seg, sIdx) => {
        arcFeatures.push({
          type: 'Feature',
          properties: { id: `arc-t-${idx}-${sIdx}`, color, kind: isPatch ? 'patch' : 'threat' },
          geometry: { type: 'LineString', coordinates: seg },
        });
      });
      defs.push({
        id: `thr-${idx}`,
        coords: gc,
        color,
        kind: isPatch ? 'patch' : 'threat',
        speed: isPatch ? 0.16 : 0.22 + (idx % 3) * 0.04,
        phase: (idx * 0.13) % 1,
        particles: isPatch ? 2 : 1,
      });
    });

    return {
      ringsFC: { type: 'FeatureCollection' as const, features: ringFeatures },
      beaconsFC: { type: 'FeatureCollection' as const, features: beaconFeatures },
      arcsFC: { type: 'FeatureCollection' as const, features: arcFeatures },
      arcDefs: defs,
    };
  }, [visible, prospectors, geojson]);

  const arcDefsRef = useRef<SwarmArcDef[]>(arcDefs);
  arcDefsRef.current = arcDefs;
  const prospectorsRef = useRef<ProspectorDeploymentItem[]>(prospectors);
  prospectorsRef.current = prospectors;

  // Map-click handler when operator arms "DROP PROSPECTOR ON CLICK"
  useEffect(() => {
    const map = mapRef.current?.getMap?.();
    if (!map || !dropArmed) return undefined;
    const canvas = map.getCanvas();
    const prevCursor = canvas.style.cursor;
    canvas.style.cursor = 'crosshair';
    const onClick = (ev: { lngLat?: { lat: number; lng: number } }) => {
      if (!ev?.lngLat) return;
      void deployAtCoord(ev.lngLat.lat, ev.lngLat.lng);
    };
    map.on('click', onClick);
    return () => {
      canvas.style.cursor = prevCursor;
      map.off('click', onClick);
    };
  }, [dropArmed, deployAtCoord, mapRef]);

  // 30fps zero-React-churn imperative WebGL animation loop for flying micro-agents & radar sweeps
  useEffect(() => {
    if (!visible) return undefined;
    let rafId = 0;
    let lastFrame = 0;

    const tick = (now: number) => {
      rafId = requestAnimationFrame(tick);
      if (now - lastFrame < 33) return; // ~30fps smooth swarm
      lastFrame = now;

      const map = mapRef.current?.getMap?.();
      if (!map) return;

      const particleSrc = map.getSource('microsec-swarm-particles') as
        | { setData?: (d: GeoJSON.FeatureCollection) => void }
        | undefined;
      const pulseSrc = map.getSource('microsec-swarm-pulses') as
        | { setData?: (d: GeoJSON.FeatureCollection) => void }
        | undefined;

      const tSec = now * 0.001;

      if (particleSrc?.setData) {
        const pts: GeoJSON.Feature[] = [];
        for (const arc of arcDefsRef.current) {
          for (let p = 0; p < arc.particles; p += 1) {
            const frac = (tSec * arc.speed + arc.phase + p / arc.particles) % 1;
            const [lng, lat] = sampleAlongArc(arc.coords, frac);
            pts.push({
              type: 'Feature',
              properties: {
                color: arc.color,
                radius: arc.kind === 'threat' ? 4.2 : arc.kind === 'patch' ? 4.5 : 3.6,
              },
              geometry: { type: 'Point', coordinates: [lng, lat] },
            });
          }
        }
        // Add tight local orbital patrol micro-agents circling each active Prospector corridor
        prospectorsRef.current.forEach((dep, idx) => {
          const color = dep.color || classificationColor(dep.classification);
          const orbitCount = Math.min(5, Math.max(2, dep.agent_count));
          const orbitR = Math.max(40, (dep.radius_km || 150) * 0.72);
          const angDist = orbitR / EARTH_RADIUS_KM;
          const latR = dep.lat * DEG2RAD;
          const lngR = dep.lng * DEG2RAD;
          for (let k = 0; k < orbitCount; k += 1) {
            const bearing = tSec * (0.65 + (idx % 3) * 0.15) + (2 * Math.PI * k) / orbitCount;
            const sinLat = Math.sin(latR) * Math.cos(angDist) + Math.cos(latR) * Math.sin(angDist) * Math.cos(bearing);
            const ptLat = Math.asin(Math.max(-1, Math.min(1, sinLat)));
            const ptLng =
              lngR +
              Math.atan2(
                Math.sin(bearing) * Math.sin(angDist) * Math.cos(latR),
                Math.cos(angDist) - Math.sin(latR) * Math.sin(ptLat),
              );
            pts.push({
              type: 'Feature',
              properties: { color, radius: 3.1 },
              geometry: { type: 'Point', coordinates: [ptLng * RAD2DEG, ptLat * RAD2DEG] },
            });
          }
        });
        particleSrc.setData({ type: 'FeatureCollection', features: pts });
      }

      if (pulseSrc?.setData) {
        const pulseFeats: GeoJSON.Feature[] = [];
        prospectorsRef.current.forEach((dep, idx) => {
          const cycle = (tSec * 0.34 + idx * 0.19) % 1;
          const curRadius = Math.max(12, (dep.radius_km || 150) * (0.15 + 0.85 * cycle));
          const ring = buildGeodesicCircle(dep.lng, dep.lat, curRadius, 32);
          pulseFeats.push({
            type: 'Feature',
            properties: {
              color: dep.color || classificationColor(dep.classification),
              opacity: Number(((1 - cycle) * 0.78).toFixed(3)),
            },
            geometry: { type: 'LineString', coordinates: ring },
          });
        });
        pulseSrc.setData({ type: 'FeatureCollection', features: pulseFeats });
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [visible, mapRef]);

  if (!visible) return null;

  return (
    <>
      {/* 1. Prospector geodesic scan radius footprints */}
      <Source id="microsec-swarm-rings" type="geojson" data={ringsFC}>
        <Layer
          id="microsec-swarm-rings-fill"
          type="fill"
          paint={{
            'fill-color': ['get', 'color'],
            'fill-opacity': 0.11,
          }}
        />
        <Layer
          id="microsec-swarm-rings-line"
          type="line"
          paint={{
            'line-color': ['get', 'color'],
            'line-width': 1.4,
            'line-opacity': 0.65,
            'line-dasharray': [2.5, 2],
          }}
        />
      </Source>

      {/* 2. Animated expanding radar sweep pulse rings */}
      <Source id="microsec-swarm-pulses" type="geojson" data={EMPTY_FC}>
        <Layer
          id="microsec-swarm-pulses-line"
          type="line"
          paint={{
            'line-color': ['get', 'color'],
            'line-width': 2.0,
            'line-opacity': ['get', 'opacity'],
          }}
        />
      </Source>

      {/* 3. Great-circle zero-libc micro-agent swarm arcs */}
      <Source id="microsec-swarm-arcs" type="geojson" data={arcsFC}>
        <Layer
          id="microsec-swarm-arcs-glow"
          type="line"
          paint={{
            'line-color': ['get', 'color'],
            'line-width': 6.5,
            'line-opacity': 0.24,
            'line-blur': 3.5,
          }}
        />
        <Layer
          id="microsec-swarm-arcs-core"
          type="line"
          paint={{
            'line-color': ['get', 'color'],
            'line-width': 1.9,
            'line-opacity': 0.78,
          }}
        />
      </Source>

      {/* 4. 30fps live flying zero-libc micro-agent particles */}
      <Source id="microsec-swarm-particles" type="geojson" data={EMPTY_FC}>
        <Layer
          id="microsec-swarm-particles-glow"
          type="circle"
          paint={{
            'circle-radius': ['*', ['get', 'radius'], 2.4],
            'circle-color': ['get', 'color'],
            'circle-opacity': 0.28,
            'circle-blur': 0.7,
          }}
        />
        <Layer
          id="microsec-swarm-particles-core"
          type="circle"
          paint={{
            'circle-radius': ['get', 'radius'],
            'circle-color': '#ffffff',
            'circle-stroke-width': 1.8,
            'circle-stroke-color': ['get', 'color'],
            'circle-opacity': 0.96,
          }}
        />
      </Source>

      {/* 5. Prospector zone core beacons & tactical labels */}
      <Source id="microsec-swarm-beacons" type="geojson" data={beaconsFC}>
        <Layer
          id="microsec-swarm-beacons-halo"
          type="circle"
          paint={{
            'circle-radius': 10,
            'circle-color': ['get', 'color'],
            'circle-opacity': 0.25,
            'circle-blur': 0.4,
          }}
        />
        <Layer
          id="microsec-swarm-beacons-dot"
          type="circle"
          paint={{
            'circle-radius': 5,
            'circle-color': ['get', 'color'],
            'circle-stroke-width': 1.5,
            'circle-stroke-color': '#07080B',
          }}
        />
        <Layer
          id="microsec-swarm-beacons-label"
          type="symbol"
          minzoom={1.5}
          layout={{
            'text-field': ['get', 'label'],
            'text-size': 10,
            'text-offset': [0, 1.45],
            'text-anchor': 'top',
            'text-font': ['Open Sans Bold', 'Arial Unicode MS Bold'],
            'text-allow-overlap': false,
          }}
          paint={{
            'text-color': '#e2e8f0',
            'text-halo-color': '#07080B',
            'text-halo-width': 1.6,
          }}
        />
      </Source>
    </>
  );
}

/** Compact floating Aitherium Obsidian Swarm Command HUD over the ShadowBroker globe. */
export function MicrosecSwarmHud({
  state,
  mapRef,
}: {
  state: MicrosecSwarmState;
  mapRef: React.RefObject<MapRef | null>;
}) {
  const [expanded, setExpanded] = useState(false);
  const { enabled, setEnabled, dropArmed, setDropArmed, dropNotice, setDropNotice, prospectors, status } = state;

  const totals = useMemo(() => {
    let agents = 0;
    let dcs = 0;
    let mw = 0;
    let hotspots = 0;
    for (const d of prospectors) {
      agents += d.agent_count || 0;
      dcs += d.inventory?.datacenters || 0;
      mw += d.inventory?.total_capacity_mw || 0;
      if (d.classification === 'CONTESTED_INFRA_HOTSPOT') hotspots += 1;
    }
    return {
      zones: prospectors.length,
      agents,
      dcs,
      gw: (mw / 1000).toFixed(1),
      hotspots,
    };
  }, [prospectors]);

  const flyToZone = useCallback(
    (dep: ProspectorDeploymentItem) => {
      mapRef.current?.flyTo({
        center: [dep.lng, dep.lat],
        zoom: 6.2,
        duration: 1400,
        essential: true,
      });
    },
    [mapRef],
  );

  if (prospectors.length === 0 && !status?.binary?.available) {
    return null;
  }

  const elfBytes = status?.binary?.binary_bytes ?? 14856;
  const critCount = status?.latest_sweep?.severity_counts?.CRITICAL ?? 0;
  const patchesVerified = status?.receipts?.tier2_verified_patches ?? 0;

  return (
    <div className="pointer-events-auto fixed top-3.5 left-1/2 -translate-x-1/2 z-[90] flex flex-col items-center gap-1.5 max-w-[380px] select-none">
      {/* Compact always-accessible Obsidian toggle pill in open top-center header space */}
      <div className="flex items-center gap-1 rounded border border-cyan-400/50 bg-[#07080B]/92 px-2.5 py-1 shadow-[0_0_24px_rgba(34,211,238,0.22)] backdrop-blur-md">
        <button
          type="button"
          onClick={() => setEnabled((v) => !v)}
          className={`inline-flex items-center gap-1.5 rounded px-1.5 py-0.5 text-[10px] font-mono font-bold tracking-wider transition-colors ${
            enabled
              ? 'text-cyan-200 bg-cyan-950/70 border border-cyan-400/55'
              : 'text-slate-400 bg-white/[0.04] border border-white/10'
          }`}
          title="Toggle live animated zero-libc micro-agent swarm arcs & radar rings"
        >
          <Zap size={11} className={enabled ? 'text-cyan-300' : 'text-slate-500'} />
          <span>SWARM {enabled ? 'LIVE' : 'OFF'}</span>
        </button>

        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="inline-flex items-center gap-1.5 px-1.5 py-0.5 text-[10px] font-mono text-slate-100 hover:text-white"
        >
          <Activity size={11} className="text-emerald-400" />
          <span>
            {totals.zones}Z · {totals.agents} ELF · {totals.gw} GW
          </span>
          {expanded ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
        </button>
      </div>

      {dropNotice && (
        <div className="flex items-center gap-2 rounded border border-cyan-500/40 bg-[#07080B]/95 px-2.5 py-1.5 text-[10px] font-mono text-cyan-200 shadow-lg backdrop-blur-md">
          <Radar size={12} className="text-cyan-400 shrink-0" />
          <span className="leading-snug">{dropNotice}</span>
          <button
            type="button"
            onClick={() => setDropNotice(null)}
            className="text-slate-400 hover:text-white ml-1"
          >
            ×
          </button>
        </div>
      )}

      {expanded && (
        <div className="w-[360px] max-h-[62vh] flex flex-col rounded border border-white/15 bg-[#07080B]/96 shadow-[0_18px_48px_rgba(0,0,0,0.85)] backdrop-blur-md overflow-hidden">
          <div className="flex items-center justify-between border-b border-white/[0.08] bg-[#0C0E13] px-3 py-2">
            <div className="flex items-center gap-2">
              <Globe size={13} className="text-cyan-400" />
              <span className="text-[11px] font-mono font-bold tracking-wider text-slate-100">
                PROSPECTOR ZERO-LIBC SWARM
              </span>
            </div>
            <span className="inline-flex items-center gap-1 rounded border border-emerald-500/40 bg-emerald-950/40 px-1.5 py-0.5 text-[9px] font-mono text-emerald-300">
              <ShieldCheck size={10} />
              ED25519
            </span>
          </div>

          <div className="grid grid-cols-4 gap-1 border-b border-white/[0.06] bg-black/40 px-2.5 py-2 text-center font-mono">
            <div>
              <div className="text-[12px] font-bold text-cyan-300">{totals.zones}</div>
              <div className="text-[9px] text-slate-400">ZONES</div>
            </div>
            <div>
              <div className="text-[12px] font-bold text-emerald-300">{totals.agents}</div>
              <div className="text-[9px] text-slate-400">0-LIBC ELF</div>
            </div>
            <div>
              <div className="text-[12px] font-bold text-amber-300">{totals.gw}</div>
              <div className="text-[9px] text-slate-400">GRID GW</div>
            </div>
            <div>
              <div className="text-[12px] font-bold text-rose-400">{critCount}</div>
              <div className="text-[9px] text-slate-400">CRIT CVES</div>
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 border-b border-white/[0.06] px-3 py-1.5 text-[10px] font-mono text-slate-400">
            <span>
              {(elfBytes / 1024).toFixed(1)} KB ELF · {totals.dcs} DCs · {patchesVerified}/3 GREEN
            </span>
            <button
              type="button"
              onClick={() => setDropArmed((v) => !v)}
              className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[9px] font-bold tracking-wider transition-colors ${
                dropArmed
                  ? 'border border-amber-400 bg-amber-500/25 text-amber-200 animate-pulse'
                  : 'border border-cyan-500/40 bg-cyan-950/40 text-cyan-300 hover:bg-cyan-900/50'
              }`}
              title="Click anywhere on the globe to deploy a Prospector squad"
            >
              <Crosshair size={10} />
              {dropArmed ? 'CLICK MAP' : 'DROP SCOUT'}
            </button>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-white/[0.05] px-2 py-1">
            {prospectors.map((dep) => {
              const col = dep.color || classificationColor(dep.classification);
              const dcs = dep.inventory?.datacenters ?? 0;
              const gw = ((dep.inventory?.total_capacity_mw ?? 0) / 1000).toFixed(1);
              const threat = dep.scores?.threat_exposure ?? 0;
              const compute = dep.scores?.compute_opportunity ?? 0;
              return (
                <button
                  key={dep.deployment_id}
                  type="button"
                  onClick={() => flyToZone(dep)}
                  className="w-full text-left px-1.5 py-1.5 hover:bg-white/[0.04] transition-colors rounded"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span
                        className="inline-block h-2 w-2 rounded-full shrink-0"
                        style={{ backgroundColor: col, boxShadow: `0 0 8px ${col}` }}
                      />
                      <span className="truncate text-[11px] font-mono font-semibold text-slate-100">
                        {dep.name}
                      </span>
                    </div>
                    <span className="shrink-0 text-[9px] font-mono text-slate-400">
                      {dep.agent_count} ELF
                    </span>
                  </div>
                  <div className="mt-0.5 flex items-center justify-between text-[9px] font-mono text-slate-400 pl-3.5">
                    <span>
                      {dcs} DC · {gw} GW · C:{compute}
                    </span>
                    <span
                      style={{ color: threat >= 65 ? '#f87171' : '#34d399' }}
                      className="font-semibold"
                    >
                      THR {threat}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>

          <div className="flex items-center justify-between border-t border-white/[0.08] bg-[#0C0E13] px-3 py-1.5 text-[9px] font-mono">
            <a
              href="https://swarm10k.agentvs.ai/"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-cyan-400 hover:text-cyan-200"
            >
              Swarm10K Auditor <ExternalLink size={9} />
            </a>
            <a
              href="https://live.agentvs.ai/?stage=swarm"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-emerald-400 hover:text-emerald-200"
            >
              Live Stage <ExternalLink size={9} />
            </a>
          </div>
        </div>
      )}
    </div>
  );
}
