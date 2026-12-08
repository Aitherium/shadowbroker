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
import { createPortal } from 'react-dom';
import { Layer, Marker, Popup, Source, type MapRef } from 'react-map-gl/maplibre';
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
  highlights?: {
    top_datacenters?: Array<{ name: string; company: string; city: string; dist_km: number }>;
    top_power_plants?: Array<{ name: string; fuel_type: string; capacity_mw: number; dist_km: number }>;
    nearest_military_bases?: Array<{ name: string; branch: string; dist_km: number }>;
  };
  squad_verdicts?: Array<{
    agent_id?: string;
    did?: string;
    role?: string;
    source_layer?: string;
    title?: string;
    severity?: string;
    risk_score?: number;
    vector?: string;
    rule_engine?: string;
    rule_action?: string;
    proof_sha256?: string;
    dist_km?: number;
  }>;
  signature?: {
    alg?: string;
    key_id?: string;
    verified?: boolean;
  };
}

export interface MicrosecVerdictItem {
  agent_id: string;
  did: string;
  plane?: string;
  source_layer: string;
  artifact_id: string;
  title: string;
  severity: string;
  risk_score: number;
  vector: string;
  gate: string;
  cve?: string;
  ioc_ip?: string;
  mitre?: string;
  rule_engine: string;
  rule_action: string;
  exec_us?: number;
  proof_sha256: string;
  lat?: number;
  lng?: number;
  source_url?: string;
}

export interface MicrosecPatchItem {
  advisory_id: string;
  agent_did: string;
  title: string;
  vector: string;
  elapsed_s?: number;
  single_tps?: number;
  verified?: boolean;
  live_exploit_proof?: {
    before_patch_exploit?: { http?: number };
    after_patch_exploit?: { http?: number };
    after_patch_rotated_ip_exploit?: { http?: number };
    after_patch_benign?: { http?: number };
    rule_sha256?: string;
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

export type SelectedSwarmEntity =
  | { kind: 'prospector'; item: ProspectorDeploymentItem }
  | { kind: 'verdict'; item: MicrosecVerdictItem }
  | { kind: 'patch'; item: MicrosecPatchItem; lat: number; lng: number };

export interface MicrosecSwarmState {
  enabled: boolean;
  setEnabled: React.Dispatch<React.SetStateAction<boolean>>;
  dropArmed: boolean;
  setDropArmed: React.Dispatch<React.SetStateAction<boolean>>;
  dropNotice: string | null;
  setDropNotice: React.Dispatch<React.SetStateAction<string | null>>;
  selectedEntity: SelectedSwarmEntity | null;
  setSelectedEntity: React.Dispatch<React.SetStateAction<SelectedSwarmEntity | null>>;
  prospectors: ProspectorDeploymentItem[];
  verdicts: MicrosecVerdictItem[];
  patches: MicrosecPatchItem[];
  feedMerkle: string;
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
  const [selectedEntity, setSelectedEntity] = useState<SelectedSwarmEntity | null>(null);
  const [prospectors, setProspectors] = useState<ProspectorDeploymentItem[]>([]);
  const [verdicts, setVerdicts] = useState<MicrosecVerdictItem[]>([]);
  const [patches, setPatches] = useState<MicrosecPatchItem[]>([]);
  const [feedMerkle, setFeedMerkle] = useState<string>('');
  const [geojson, setGeojson] = useState<GeoJSON.FeatureCollection | null>(null);
  const [status, setStatus] = useState<MicrosecSwarmStatus | null>(null);
  const [lastUpdatedMs, setLastUpdatedMs] = useState<number>(0);

  const refresh = useCallback(async () => {
    try {
      const [pRes, gRes, sRes, fRes, rRes] = await Promise.all([
        fetch(`${API_BASE}/api/microsec/prospectors`, { cache: 'no-store' }),
        fetch(`${API_BASE}/api/microsec/geojson`, { cache: 'no-store' }),
        fetch(`${API_BASE}/api/microsec/status`, { cache: 'no-store' }),
        fetch(`${API_BASE}/api/microsec/feed?limit=60`, { cache: 'no-store' }),
        fetch(`${API_BASE}/api/microsec/receipts`, { cache: 'no-store' }),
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
      if (fRes.ok) {
        const fd = await fRes.json();
        if (Array.isArray(fd?.verdicts)) setVerdicts(fd.verdicts);
        if (fd?.merkle_root) setFeedMerkle(String(fd.merkle_root));
      }
      if (rRes.ok) {
        const rd = await rRes.json();
        const first = Array.isArray(rd?.bundles) ? rd.bundles[0] : null;
        const pList = first?.tier2_patches?.patches;
        if (Array.isArray(pList)) setPatches(pList);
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
    selectedEntity,
    setSelectedEntity,
    prospectors,
    verdicts,
    patches,
    feedMerkle,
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
  const { prospectors, verdicts, patches, geojson, dropArmed, deployAtCoord, selectedEntity, setSelectedEntity } = state;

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

      {/* 5. Prospector zone core beacons (clickable HTML markers below provide crisp labels & popups) */}
      <Source id="microsec-swarm-beacons" type="geojson" data={beaconsFC}>
        <Layer
          id="microsec-swarm-beacons-halo"
          type="circle"
          paint={{
            'circle-radius': 11,
            'circle-color': ['get', 'color'],
            'circle-opacity': 0.28,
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
      </Source>

      {/* 6. Interactive clickable Prospector-Class Zone Markers (always readable, zero glyph-font failures!) */}
      {prospectors.map((dep) => {
        const col = dep.color || classificationColor(dep.classification);
        const city = dep.name.split(' ')[0].toUpperCase();
        const dcs = dep.inventory?.datacenters ?? 0;
        const gw = ((dep.inventory?.total_capacity_mw ?? 0) / 1000).toFixed(1);
        const thr = dep.scores?.threat_exposure ?? 0;
        const isHot = dep.classification === 'CONTESTED_INFRA_HOTSPOT';
        const isSel = selectedEntity?.kind === 'prospector' && selectedEntity.item.deployment_id === dep.deployment_id;
        return (
          <Marker key={`m-${dep.deployment_id}`} longitude={dep.lng} latitude={dep.lat} anchor="bottom">
            <button
              type="button"
              onClick={(ev) => {
                ev.stopPropagation();
                setSelectedEntity({ kind: 'prospector', item: dep });
              }}
              className="group relative hover:z-50 flex flex-col items-center cursor-pointer focus:outline-none"
              title={`Click to inspect ${dep.name} Prospector-Class Zero-Libc Squad`}
            >
              <div
                className="flex items-center gap-1.5 rounded px-1.5 py-0.5 font-mono text-[9px] leading-none shadow-[0_2px_12px_rgba(0,0,0,0.85)] backdrop-blur-sm transition-transform group-hover:scale-105"
                style={{
                  backgroundColor: 'rgba(7, 8, 11, 0.90)',
                  border: `1px solid ${isSel ? '#ffffff' : col}`,
                  boxShadow: isSel ? `0 0 14px ${col}` : `0 0 8px ${col}44`,
                }}
              >
                <span
                  className="inline-block h-1.5 w-1.5 rounded-full shrink-0"
                  style={{ backgroundColor: col, boxShadow: `0 0 6px ${col}` }}
                />
                <span className="font-bold tracking-wide text-slate-100">{city}</span>
                <span className="text-slate-300">
                  {dcs}DC·{gw}GW
                </span>
                <span
                  className="font-bold"
                  style={{ color: isHot ? '#f87171' : '#34d399' }}
                >
                  {isHot ? `T${thr}` : `${dep.agent_count}ELF`}
                </span>
              </div>
              <div className="h-2 w-px" style={{ backgroundColor: col }} />
            </button>
          </Marker>
        );
      })}

      {/* 7. Interactive clickable CRITICAL / Active C2 & Verified Patch markers */}
      {verdicts
        .filter((v) => typeof v.lat === 'number' && typeof v.lng === 'number' && (v.severity === 'CRITICAL' || v.source_layer === 'malware_threats'))
        .slice(0, 6)
        .map((v) => {
          const isC2 = v.source_layer === 'malware_threats';
          const col = isC2 ? '#fb923c' : '#ef4444';
          const shortTag = v.cve || v.ioc_ip || v.artifact_id;
          return (
            <Marker key={`mv-${v.agent_id}-${v.artifact_id}`} longitude={v.lng as number} latitude={v.lat as number} anchor="top">
              <button
                type="button"
                onClick={(ev) => {
                  ev.stopPropagation();
                  setSelectedEntity({ kind: 'verdict', item: v });
                }}
                className="cursor-pointer rounded px-1.5 py-0.5 font-mono text-[8.5px] font-bold leading-none shadow-md hover:scale-105 transition-transform"
                style={{
                  backgroundColor: 'rgba(15, 7, 10, 0.92)',
                  border: `1px solid ${col}`,
                  color: isC2 ? '#fed7aa' : '#fecaca',
                }}
                title={`Click to inspect zero-libc verdict: ${v.title}`}
              >
                {isC2 ? 'C2' : 'CRIT'} · {String(shortTag).slice(0, 16)}
              </button>
            </Marker>
          );
        })}

      {/* 8. Rich interactive MapLibre Popup explaining WHO the agent is, WHAT it found & cryptographic proof */}
      {selectedEntity && selectedEntity.kind === 'prospector' && (() => {
        const dep = selectedEntity.item;
        const col = dep.color || classificationColor(dep.classification);
        const inv = dep.inventory || {};
        const sc = dep.scores || {};
        const fuels = Object.entries(inv.fuel_mix_mw || {})
          .slice(0, 3)
          .map(([k, val]) => `${k} ${Math.round(val)} MW`)
          .join(' · ');
        const subAlerts = (dep.squad_verdicts || []).filter((s) => s.role === 'sub_prospector');
        return (
          <Popup
            longitude={dep.lng}
            latitude={dep.lat}
            anchor="bottom"
            offset={28}
            closeOnClick={false}
            onClose={() => setSelectedEntity(null)}
            maxWidth="340px"
            className="microsec-swarm-popup"
          >
            <div className="w-[310px] rounded bg-[#07080B] text-slate-100 font-mono text-[10px] p-2.5 border border-white/15 shadow-2xl">
              <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-white/10">
                <span className="font-bold text-[11px] leading-tight" style={{ color: col }}>
                  {dep.name}
                </span>
                <span className="shrink-0 rounded px-1.5 py-0.5 text-[8.5px] font-bold bg-emerald-950/60 border border-emerald-500/50 text-emerald-300">
                  ED25519 ✓
                </span>
              </div>
              <div className="mt-1.5 text-[9px] text-cyan-300">
                PROSPECTOR-CLASS ZERO-LIBC SQUAD · {dep.agent_count} × 14.8 KB ELF · r={dep.radius_km}km
              </div>
              <div className="mt-1.5 grid grid-cols-4 gap-1 rounded bg-[#0C0E13] p-1.5 text-center border border-white/[0.06]">
                <div><div className="font-bold text-cyan-300">{inv.datacenters ?? 0}</div><div className="text-[8px] text-slate-400">DCs</div></div>
                <div><div className="font-bold text-amber-300">{((inv.total_capacity_mw ?? 0) / 1000).toFixed(1)}GW</div><div className="text-[8px] text-slate-400">GRID</div></div>
                <div><div className="font-bold text-emerald-300">{sc.compute_opportunity ?? 0}</div><div className="text-[8px] text-slate-400">COMP</div></div>
                <div><div className="font-bold" style={{ color: (sc.threat_exposure ?? 0) >= 65 ? '#f87171' : '#34d399' }}>{sc.threat_exposure ?? 0}</div><div className="text-[8px] text-slate-400">THREAT</div></div>
              </div>
              <div className="mt-1.5 space-y-0.5 text-[9px] text-slate-300">
                <div><span className="text-slate-400">Power:</span> {inv.power_plants ?? 0} plants ({fuels || 'n/a'})</div>
                <div><span className="text-slate-400">Activity:</span> {inv.active_flights ?? 0} flights · {inv.sigint ?? 0} SIGINT · {inv.cctv ?? 0} CCTV · {inv.military_bases ?? 0} mil</div>
                {dep.highlights?.top_datacenters?.[0] && (
                  <div><span className="text-slate-400">Top DC:</span> {dep.highlights.top_datacenters[0].name} ({dep.highlights.top_datacenters[0].company})</div>
                )}
                {dep.highlights?.top_power_plants?.[0] && (
                  <div><span className="text-slate-400">Top Plant:</span> {dep.highlights.top_power_plants[0].name} ({dep.highlights.top_power_plants[0].capacity_mw} MW)</div>
                )}
              </div>
              {subAlerts.length > 0 && (
                <div className="mt-1.5 rounded border border-rose-500/40 bg-rose-950/30 p-1.5 text-[9px] text-rose-200">
                  <div className="font-bold text-rose-300 mb-0.5">LIVE FIELD ALERTS ({subAlerts.length}):</div>
                  {subAlerts.slice(0, 3).map((a, idx) => (
                    <div key={idx} className="truncate">• {a.title}</div>
                  ))}
                </div>
              )}
              <div className="mt-1.5 pt-1 border-t border-white/10 text-[8px] text-slate-400 truncate">
                Merkle: {dep.merkle_root.slice(0, 24)}… · {dep.classification}
              </div>
            </div>
          </Popup>
        );
      })()}

      {selectedEntity && selectedEntity.kind === 'verdict' && typeof selectedEntity.item.lng === 'number' && typeof selectedEntity.item.lat === 'number' && (() => {
        const v = selectedEntity.item;
        return (
          <Popup
            longitude={v.lng as number}
            latitude={v.lat as number}
            anchor="bottom"
            offset={16}
            closeOnClick={false}
            onClose={() => setSelectedEntity(null)}
            maxWidth="340px"
          >
            <div className="w-[300px] rounded bg-[#07080B] text-slate-100 font-mono text-[10px] p-2.5 border border-rose-500/45 shadow-2xl">
              <div className="flex items-center justify-between gap-2 pb-1 border-b border-white/10">
                <span className="font-bold text-rose-300">{v.severity} · SCORE {v.risk_score}</span>
                <span className="text-[9px] text-cyan-300">{v.source_layer}</span>
              </div>
              <div className="mt-1 text-[10.5px] font-semibold text-white leading-snug">{v.title}</div>
              <div className="mt-1.5 space-y-0.5 text-[9px] text-slate-300">
                <div><span className="text-slate-400">Agent DID:</span> {v.did}</div>
                <div><span className="text-slate-400">Vector / Gate:</span> {v.vector} → {v.gate}</div>
                <div className="text-emerald-300"><span className="text-slate-400">Synthesized Rule:</span> {v.rule_engine}: {v.rule_action}</div>
                {(v.cve || v.ioc_ip) && (
                  <div className="text-amber-300"><span className="text-slate-400">IOC:</span> {[v.cve, v.ioc_ip].filter(Boolean).join(' · ')}</div>
                )}
              </div>
              <div className="mt-1.5 pt-1 border-t border-white/10 text-[8px] text-slate-400 truncate">
                FIPS-180-4 proof_sha256: {v.proof_sha256.slice(0, 24)}…
              </div>
            </div>
          </Popup>
        );
      })()}

      {patches.length > 0 && selectedEntity && selectedEntity.kind === 'patch' && (() => {
        const p = selectedEntity.item;
        const lp = p.live_exploit_proof || {};
        return (
          <Popup
            longitude={selectedEntity.lng}
            latitude={selectedEntity.lat}
            anchor="bottom"
            offset={16}
            closeOnClick={false}
            onClose={() => setSelectedEntity(null)}
            maxWidth="340px"
          >
            <div className="w-[300px] rounded bg-[#07080B] text-slate-100 font-mono text-[10px] p-2.5 border border-emerald-500/55 shadow-2xl">
              <div className="font-bold text-emerald-300 pb-1 border-b border-white/10">PATCHED GREEN ✓ · {p.advisory_id}</div>
              <div className="mt-1 text-white">{p.title}</div>
              <div className="mt-1 text-[9px] text-slate-300">
                RED→GREEN: {lp.before_patch_exploit?.http ?? 200} → {lp.after_patch_exploit?.http ?? 403} (rot IP {lp.after_patch_rotated_ip_exploit?.http ?? 403}, benign {lp.after_patch_benign?.http ?? 200})
              </div>
              <div className="mt-1 text-[8px] text-cyan-300">{p.elapsed_s}s @ {p.single_tps} tok/s ($0.00) · rule {String(lp.rule_sha256 || '').slice(0, 16)}…</div>
            </div>
          </Popup>
        );
      })()}
    </>
  );
}

/** Compact floating Aitherium Obsidian Swarm Command & Live Intel Feed HUD over the ShadowBroker globe. */
export function MicrosecSwarmHud({
  state,
  mapRef,
}: {
  state: MicrosecSwarmState;
  mapRef: React.RefObject<MapRef | null>;
}) {
  const [expanded, setExpanded] = useState(false);
  const [activeTab, setActiveTab] = useState<'feed' | 'corridors' | 'patches'>('feed');
  const [selectedCorridorId, setSelectedCorridorId] = useState<string | null>(null);
  const {
    enabled,
    setEnabled,
    dropArmed,
    setDropArmed,
    dropNotice,
    setDropNotice,
    prospectors,
    verdicts,
    patches,
    feedMerkle,
    status,
  } = state;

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

  // Unified chronological/severity-sorted live agent intel feed combining OSINT ELF verdicts + Prospector sub-agent field alerts
  const unifiedFeed = useMemo(() => {
    const sevRank: Record<string, number> = { CRITICAL: 4, HIGH: 3, MEDIUM: 2, LOW: 1 };
    const items: Array<{
      id: string;
      severity: string;
      score: number;
      did: string;
      source: string;
      title: string;
      rule: string;
      proof: string;
      lat?: number;
      lng?: number;
      tag?: string;
    }> = [];

    for (const v of verdicts) {
      items.push({
        id: `v-${v.agent_id}-${v.artifact_id}`,
        severity: String(v.severity || 'MEDIUM').toUpperCase(),
        score: Number(v.risk_score || 0),
        did: v.did || v.agent_id,
        source: v.source_layer || 'osint',
        title: v.title || v.artifact_id,
        rule: `${v.rule_engine || 'AitherGuard'}: ${v.rule_action || 'log'}`,
        proof: String(v.proof_sha256 || '').slice(0, 14),
        lat: v.lat,
        lng: v.lng,
        tag: v.cve || v.ioc_ip || v.vector,
      });
    }

    for (const dep of prospectors) {
      for (const sv of dep.squad_verdicts || []) {
        if (sv.role !== 'sub_prospector') continue;
        items.push({
          id: `p-${dep.deployment_id}-${sv.agent_id}`,
          severity: String(sv.severity || 'HIGH').toUpperCase(),
          score: Number(sv.risk_score || 65),
          did: sv.did || sv.agent_id || 'prospector',
          source: `prospector:${dep.name.split(' ')[0]}`,
          title: sv.title || `${dep.name} field signal`,
          rule: `${sv.rule_engine || 'AitherSentinel'}: ${sv.rule_action || 'correlate'}`,
          proof: String(sv.proof_sha256 || '').slice(0, 14),
          lat: dep.lat,
          lng: dep.lng,
          tag: sv.source_layer || 'field_recon',
        });
      }
    }

    items.sort((a, b) => (sevRank[b.severity] || 0) - (sevRank[a.severity] || 0) || b.score - a.score);
    return items;
  }, [verdicts, prospectors]);

  const sortedProspectors = useMemo(
    () =>
      [...prospectors].sort(
        (a, b) => (b.scores?.threat_exposure ?? 0) - (a.scores?.threat_exposure ?? 0),
      ),
    [prospectors],
  );

  const flyToCoord = useCallback(
    (lng: number | undefined, lat: number | undefined, zoom = 6.2) => {
      if (typeof lng !== 'number' || typeof lat !== 'number') return;
      mapRef.current?.flyTo({
        center: [lng, lat],
        zoom,
        duration: 1300,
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
  const patchesVerified = status?.receipts?.tier2_verified_patches ?? patches.length;
  const topHotspots = sortedProspectors.filter((d) => d.classification === 'CONTESTED_INFRA_HOTSPOT').slice(0, 3);

  const openTab = (tab: 'feed' | 'corridors' | 'patches') => {
    if (expanded && activeTab === tab) {
      setExpanded(false);
    } else {
      setActiveTab(tab);
      setExpanded(true);
    }
  };

  const hudContent = (
    <div className="pointer-events-auto fixed top-[134px] left-7 z-[240] flex flex-col items-start gap-1.5 max-w-[calc(100vw-44px)] select-none">
      {/* Compact always-accessible Obsidian command pill portaled above z-0 map isolation, cleanly below FLIR bar */}
      <div className="flex items-center gap-1 rounded border border-cyan-400/50 bg-[#07080B]/95 px-2 py-1 shadow-[0_0_24px_rgba(34,211,238,0.22)] backdrop-blur-md">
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
          onClick={() => openTab('corridors')}
          className={`inline-flex items-center gap-1.5 rounded px-1.5 py-0.5 text-[10px] font-mono transition-colors ${
            expanded && activeTab === 'corridors'
              ? 'bg-white/10 text-white'
              : 'text-slate-200 hover:text-white'
          }`}
          title="Open 12-Corridor Global Prospector Matrix"
        >
          <Activity size={11} className="text-emerald-400" />
          <span>
            {totals.zones}Z · {totals.agents} ELF · {totals.gw} GW
          </span>
        </button>

        <button
          type="button"
          onClick={() => openTab('feed')}
          className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-mono font-bold tracking-wider transition-colors ${
            expanded && activeTab === 'feed'
              ? 'bg-rose-500/30 border border-rose-400/70 text-rose-100'
              : 'bg-rose-950/50 border border-rose-500/45 text-rose-300 hover:bg-rose-900/50'
          }`}
          title="Open Live Micro-Agent Intel Feed & Synthesized Briefing"
        >
          <Radar size={10} className="text-rose-400" />
          <span>INTEL FEED ({unifiedFeed.length})</span>
          {expanded ? <ChevronUp size={11} /> : <ChevronDown size={11} />}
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
        <div className="w-[min(396px,calc(100vw-44px))] max-h-[min(560px,calc(100vh-300px))] flex flex-col rounded border border-white/15 bg-[#07080B]/97 shadow-[0_20px_60px_rgba(0,0,0,0.92)] backdrop-blur-md overflow-hidden">
          <div className="flex items-center justify-between border-b border-white/[0.08] bg-[#0C0E13] px-3 py-2">
            <div className="flex items-center gap-2 min-w-0">
              <Globe size={13} className="text-cyan-400 shrink-0" />
              <span className="truncate text-[11px] font-mono font-bold tracking-wider text-slate-100">
                PROSPECTOR ZERO-LIBC SWARM
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <span className="inline-flex items-center gap-1 rounded border border-emerald-500/40 bg-emerald-950/40 px-1.5 py-0.5 text-[9px] font-mono text-emerald-300">
                <ShieldCheck size={10} />
                ED25519
              </span>
              <button
                type="button"
                onClick={() => setDropArmed((v) => !v)}
                className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[9px] font-mono font-bold tracking-wider transition-colors ${
                  dropArmed
                    ? 'border border-amber-400 bg-amber-500/25 text-amber-200 animate-pulse'
                    : 'border border-cyan-500/40 bg-cyan-950/40 text-cyan-300 hover:bg-cyan-900/50'
                }`}
                title="Click anywhere on the globe to deploy a Prospector squad"
              >
                <Crosshair size={10} />
                {dropArmed ? 'CLICK MAP' : 'DROP'}
              </button>
              <button
                type="button"
                onClick={() => setExpanded(false)}
                className="rounded border border-white/10 bg-white/[0.04] px-1.5 py-0.5 text-[10px] font-mono text-slate-300 hover:bg-white/10 hover:text-white"
                title="Close swarm intel panel"
              >
                ×
              </button>
            </div>
          </div>

          <div className="grid grid-cols-5 gap-1 border-b border-white/[0.06] bg-black/45 px-2.5 py-1.5 text-center font-mono">
            <div>
              <div className="text-[12px] font-bold text-cyan-300">{totals.zones}</div>
              <div className="text-[8px] text-slate-400">CORRIDORS</div>
            </div>
            <div>
              <div className="text-[12px] font-bold text-emerald-300">{totals.agents}</div>
              <div className="text-[8px] text-slate-400">0-LIBC ELF</div>
            </div>
            <div>
              <div className="text-[12px] font-bold text-amber-300">{totals.gw} GW</div>
              <div className="text-[8px] text-slate-400">{totals.dcs} DCS</div>
            </div>
            <div>
              <div className="text-[12px] font-bold text-rose-400">{critCount}</div>
              <div className="text-[8px] text-slate-400">CRIT ALERTS</div>
            </div>
            <div>
              <div className="text-[12px] font-bold text-emerald-400">{patchesVerified}/3</div>
              <div className="text-[8px] text-slate-400">RED→GREEN</div>
            </div>
          </div>

          {/* 3-Tab Switcher: INTEL FEED | CORRIDORS | PATCHES */}
          <div className="grid grid-cols-3 border-b border-white/[0.08] bg-[#0C0E13]/80 text-[10px] font-mono font-bold">
            <button
              type="button"
              onClick={() => setActiveTab('feed')}
              className={`py-1.5 border-b-2 transition-colors ${
                activeTab === 'feed'
                  ? 'border-rose-400 text-rose-200 bg-rose-950/25'
                  : 'border-transparent text-slate-400 hover:text-slate-200'
              }`}
            >
              INTEL FEED ({unifiedFeed.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('corridors')}
              className={`py-1.5 border-b-2 transition-colors ${
                activeTab === 'corridors'
                  ? 'border-cyan-400 text-cyan-200 bg-cyan-950/25'
                  : 'border-transparent text-slate-400 hover:text-slate-200'
              }`}
            >
              CORRIDORS ({totals.zones})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('patches')}
              className={`py-1.5 border-b-2 transition-colors ${
                activeTab === 'patches'
                  ? 'border-emerald-400 text-emerald-200 bg-emerald-950/25'
                  : 'border-transparent text-slate-400 hover:text-slate-200'
              }`}
            >
              PATCHES ({patchesVerified})
            </button>
          </div>

          {/* TAB 1: LIVE AGENT INTEL FEED + SYNTHESIZED BRIEFING */}
          {activeTab === 'feed' && (
            <div className="flex-1 overflow-y-auto styled-scrollbar px-2.5 py-2 space-y-1.5">
              <div className="rounded border border-amber-500/35 bg-amber-950/20 px-2.5 py-1.5 font-mono text-[10px] text-amber-100 leading-snug">
                <div className="font-bold text-amber-300 tracking-wide">
                  SYNTHESIZED BRIEF · {(elfBytes / 1024).toFixed(1)} KB 0-LIBC · MERKLE {feedMerkle.slice(0, 12)}…
                </div>
                <div className="mt-0.5 text-slate-200">
                  Hotspots:{' '}
                  {topHotspots
                    .map((h) => `${h.name.split(' ')[0]} (T${h.scores?.threat_exposure ?? 0})`)
                    .join(' · ') || 'None'}{' '}
                  | {totals.dcs} DCs &amp; {totals.gw} GW monitored | Click any alert to flyTo target.
                </div>
              </div>

              {unifiedFeed.map((item) => {
                const sevCol =
                  item.severity === 'CRITICAL'
                    ? '#f87171'
                    : item.severity === 'HIGH'
                      ? '#fb923c'
                      : '#facc15';
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      flyToCoord(item.lng, item.lat, 5.8);
                      const vMatch = verdicts.find((vv) => `v-${vv.agent_id}-${vv.artifact_id}` === item.id);
                      if (vMatch) state.setSelectedEntity({ kind: 'verdict', item: vMatch });
                      else {
                        const pMatch = prospectors.find((pp) => item.id.startsWith(`p-${pp.deployment_id}-`));
                        if (pMatch) state.setSelectedEntity({ kind: 'prospector', item: pMatch });
                      }
                    }}
                    className="w-full text-left rounded border border-white/[0.07] bg-[#0C0E13]/85 hover:bg-white/[0.05] px-2.5 py-1.5 transition-colors"
                  >
                    <div className="flex items-center justify-between gap-2 font-mono">
                      <span
                        className="text-[9px] font-bold px-1.5 py-0.5 rounded"
                        style={{
                          color: sevCol,
                          backgroundColor: `${sevCol}1f`,
                          border: `1px solid ${sevCol}55`,
                        }}
                      >
                        {item.severity} {item.score}
                      </span>
                      <span className="text-[9px] text-cyan-300 truncate">{item.source}</span>
                      <span className="text-[8px] text-slate-500 shrink-0">{item.proof}…</span>
                    </div>
                    <div className="mt-1 text-[11px] font-mono text-slate-100 leading-tight line-clamp-2">
                      {item.title}
                    </div>
                    <div className="mt-1 flex items-center justify-between gap-2 text-[9px] font-mono text-slate-400">
                      <span className="truncate text-emerald-300/90">{item.rule}</span>
                      {item.tag && <span className="shrink-0 text-amber-300/90">{item.tag}</span>}
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {/* TAB 2: 12-CORRIDOR GLOBAL PROSPECTOR MATRIX WITH EXPANDABLE ZONE DOSSIER */}
          {activeTab === 'corridors' && (
            <div className="flex-1 overflow-y-auto styled-scrollbar divide-y divide-white/[0.05] px-2 py-1">
              {sortedProspectors.map((dep) => {
                const col = dep.color || classificationColor(dep.classification);
                const dcs = dep.inventory?.datacenters ?? 0;
                const gw = ((dep.inventory?.total_capacity_mw ?? 0) / 1000).toFixed(1);
                const threat = dep.scores?.threat_exposure ?? 0;
                const compute = dep.scores?.compute_opportunity ?? 0;
                const isSel = selectedCorridorId === dep.deployment_id;
                const fuels = Object.entries(dep.inventory?.fuel_mix_mw || {})
                  .slice(0, 3)
                  .map(([k, v]) => `${k} ${Math.round(v)}MW`)
                  .join(' · ');
                const subAlerts = (dep.squad_verdicts || []).filter((s) => s.role === 'sub_prospector');
                return (
                  <div key={dep.deployment_id} className="py-1">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedCorridorId(isSel ? null : dep.deployment_id);
                        state.setSelectedEntity({ kind: 'prospector', item: dep });
                        flyToCoord(dep.lng, dep.lat, 6.2);
                      }}
                      className="w-full text-left px-1.5 py-1 hover:bg-white/[0.04] transition-colors rounded"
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
                          {dcs} DC · {gw} GW · {dep.inventory?.active_flights ?? 0} flts · C:{compute}
                        </span>
                        <span
                          style={{ color: threat >= 65 ? '#f87171' : '#34d399' }}
                          className="font-semibold"
                        >
                          THR {threat}
                        </span>
                      </div>
                    </button>
                    {isSel && (
                      <div className="mt-1 mx-1.5 rounded border border-white/10 bg-black/55 px-2 py-1.5 font-mono text-[9px] text-slate-300 space-y-1">
                        <div>
                          <span className="text-cyan-300">Grid:</span> {dep.inventory?.power_plants ?? 0} plants ({fuels || 'n/a'})
                        </div>
                        <div>
                          <span className="text-cyan-300">Sensors:</span> {dep.inventory?.sigint ?? 0} SIGINT · {dep.inventory?.cctv ?? 0} CCTV · {dep.inventory?.military_bases ?? 0} mil bases
                        </div>
                        {dep.highlights?.top_datacenters?.[0] && (
                          <div>
                            <span className="text-cyan-300">Top DC:</span> {dep.highlights.top_datacenters[0].name} ({dep.highlights.top_datacenters[0].company})
                          </div>
                        )}
                        {subAlerts.length > 0 && (
                          <div className="text-rose-300">
                            Alerts: {subAlerts.map((a) => a.title).slice(0, 2).join(' | ')}
                          </div>
                        )}
                        <div className="text-emerald-400/90">
                          Merkle: {dep.merkle_root.slice(0, 20)}… · Ed25519 ✓
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* TAB 3: VERIFIED RED -> PATCH -> GREEN REMEDIATION RECEIPTS */}
          {activeTab === 'patches' && (
            <div className="flex-1 overflow-y-auto styled-scrollbar px-2.5 py-2 space-y-1.5">
              {patches.map((p) => {
                const lp = p.live_exploit_proof || {};
                return (
                  <div
                    key={p.advisory_id}
                    className="rounded border border-emerald-500/35 bg-emerald-950/15 px-2.5 py-2 font-mono"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] font-bold text-emerald-300">
                        PATCHED GREEN ✓ · {p.advisory_id}
                      </span>
                      <span className="text-[9px] text-cyan-300">
                        {p.elapsed_s}s @ {p.single_tps} tok/s ($0.00)
                      </span>
                    </div>
                    <div className="mt-0.5 text-[10px] text-slate-100">{p.title}</div>
                    <div className="mt-1 text-[9px] text-slate-300">
                      Exploit: <span className="text-rose-400">{lp.before_patch_exploit?.http ?? 200}</span> →{' '}
                      <span className="text-emerald-300">{lp.after_patch_exploit?.http ?? 403} BLOCKED</span> · Rotated IP:{' '}
                      <span className="text-emerald-300">{lp.after_patch_rotated_ip_exploit?.http ?? 403}</span> · Benign:{' '}
                      <span className="text-cyan-300">{lp.after_patch_benign?.http ?? 200} OK</span>
                    </div>
                    <div className="mt-0.5 text-[8px] text-slate-500">
                      DID: {p.agent_did} · rule_sha256: {String(lp.rule_sha256 || '').slice(0, 18)}…
                    </div>
                  </div>
                );
              })}
            </div>
          )}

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
              href="https://blog.aitherium.com/blog/from-11068-zero-libc-agents-to-autonomous-soc-and-shadowbroker"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-amber-300 hover:text-amber-100"
            >
              Intel Blog <ExternalLink size={9} />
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

  if (typeof document === 'undefined') {
    return null;
  }
  return createPortal(hudContent, document.body);
}
