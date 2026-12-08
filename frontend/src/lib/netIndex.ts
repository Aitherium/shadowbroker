/**
 * Client library for ShadowBroker's direct AitherNet Index integration
 * (`https://index.aitherium.com` cached via `/api/netindex/*`).
 */

export const NETINDEX_ENTITY_TYPE = 'aither_netindex_pin';
export const NETINDEX_OPEN_DRAWER_EVENT = 'sb:open-netindex-drawer';

export interface NetIndexLocation {
  lat: number;
  lng: number;
  label?: string;
}

export interface NetIndexEdge {
  rel?: string;
  to?: string;
  from?: string;
  title?: string | null;
  url?: string | null;
}

export interface NetIndexEvidence {
  by?: string;
  at?: string;
  domain_age_days?: number;
  ct_first_seen?: string;
  sanctions_hits?: number;
  threat_level?: string;
  shared_host?: string;
}

export interface NetIndexRecord {
  id: string;
  kind: string;
  title: string;
  url?: string;
  host?: string;
  tags?: string[];
  names?: string[];
  route?: { type?: string; target?: string };
  edges?: NetIndexEdge[];
  trust?: string;
  location?: NetIndexLocation | null;
  evidence?: NetIndexEvidence | null;
  status?: string;
  last_checked?: string;
}

export interface NetIndexCatalogEntry {
  id: string;
  slug: string;
  title: string;
  kind: string;
  what?: string;
  price?: string;
  ps_cmd?: string;
  sh_oneliner?: string;
  a30_url?: string;
  a30_sh_url?: string;
  index_url?: string;
  source?: string;
  aliases?: string[];
}

export interface NetIndexStatus {
  ok: boolean;
  source_url: string;
  catalog_url: string;
  source_sha: string;
  total_records: number;
  located_records: number;
  catalog_total: number;
  catalog_counts: Record<string, number>;
  kinds: Record<string, number>;
  trust_counts: Record<string, number>;
  fetched_at: string | null;
  cache_age_s: number | null;
  stale: boolean;
  last_error: string | null;
}

export interface NetIndexPin {
  id: string;
  kind: string;
  title: string;
  url: string;
  trust: string;
  names: string[];
  tags: string[];
  edges: NetIndexEdge[];
  lat: number;
  lng: number;
  location_label: string;
  threat_level: string | null;
  domain_age_days: number | null;
  sanctions_hits: number | null;
}

export interface NetIndexDrawerOpenDetail {
  query?: string;
  tab?: 'records' | 'catalog';
}

export function emitOpenNetIndexDrawer(detail: NetIndexDrawerOpenDetail = {}): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<NetIndexDrawerOpenDetail>(NETINDEX_OPEN_DRAWER_EVENT, { detail }));
}

export async function fetchNetIndexStatus(signal?: AbortSignal): Promise<NetIndexStatus> {
  const res = await fetch('/api/netindex/status', { signal, cache: 'no-store' });
  if (!res.ok) throw new Error(`netindex status HTTP ${res.status}`);
  return (await res.json()) as NetIndexStatus;
}

export async function searchNetIndexRecords(
  params: { q?: string; kind?: string; trust?: string; located?: boolean; limit?: number } = {},
  signal?: AbortSignal,
): Promise<{ total: number; source_sha: string; stale: boolean; records: NetIndexRecord[] }> {
  const qs = new URLSearchParams();
  if (params.q) qs.set('q', params.q);
  if (params.kind) qs.set('kind', params.kind);
  if (params.trust) qs.set('trust', params.trust);
  if (params.located !== undefined) qs.set('located', String(params.located));
  if (params.limit) qs.set('limit', String(params.limit));
  const res = await fetch(`/api/netindex/records?${qs.toString()}`, { signal, cache: 'no-store' });
  if (!res.ok) throw new Error(`netindex records HTTP ${res.status}`);
  return (await res.json()) as {
    total: number;
    source_sha: string;
    stale: boolean;
    records: NetIndexRecord[];
  };
}

export async function resolveNetIndexKeyword(
  keyword: string,
  signal?: AbortSignal,
): Promise<{
  keyword: string;
  record: NetIndexRecord;
  location: NetIndexLocation | null;
  edges_out: NetIndexEdge[];
  edges_in: NetIndexEdge[];
} | null> {
  const clean = keyword.trim();
  if (!clean) return null;
  const res = await fetch(`/api/netindex/resolve/${encodeURIComponent(clean)}`, {
    signal,
    cache: 'no-store',
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`netindex resolve HTTP ${res.status}`);
  return (await res.json()) as {
    keyword: string;
    record: NetIndexRecord;
    location: NetIndexLocation | null;
    edges_out: NetIndexEdge[];
    edges_in: NetIndexEdge[];
  };
}

export async function searchNetIndexCatalog(
  params: { q?: string; kind?: string; limit?: number } = {},
  signal?: AbortSignal,
): Promise<{
  total: number;
  stale: boolean;
  counts: Record<string, number>;
  entries: NetIndexCatalogEntry[];
}> {
  const qs = new URLSearchParams();
  if (params.q) qs.set('q', params.q);
  if (params.kind) qs.set('kind', params.kind);
  if (params.limit) qs.set('limit', String(params.limit));
  const res = await fetch(`/api/netindex/catalog?${qs.toString()}`, { signal, cache: 'no-store' });
  if (!res.ok) throw new Error(`netindex catalog HTTP ${res.status}`);
  return (await res.json()) as {
    total: number;
    stale: boolean;
    counts: Record<string, number>;
    entries: NetIndexCatalogEntry[];
  };
}

export async function fetchNetIndexGeoJSON(
  signal?: AbortSignal,
): Promise<{
  geojson: GeoJSON.FeatureCollection<GeoJSON.Point>;
  pins: NetIndexPin[];
  source_sha: string;
}> {
  const res = await fetch('/api/netindex/geojson', { signal, cache: 'no-store' });
  if (!res.ok) throw new Error(`netindex geojson HTTP ${res.status}`);
  const raw = (await res.json()) as {
    type?: string;
    source_sha?: string;
    features?: Array<{
      id?: string;
      geometry?: { type?: string; coordinates?: [number, number] };
      properties?: Record<string, unknown>;
    }>;
  };
  const pins: NetIndexPin[] = [];
  const features: GeoJSON.Feature<GeoJSON.Point>[] = [];
  for (const f of raw.features || []) {
    const coords = f.geometry?.coordinates;
    if (!Array.isArray(coords) || coords.length < 2) continue;
    const [lng, lat] = coords;
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    const p = f.properties || {};
    const pin: NetIndexPin = {
      id: String(p.id || f.id || ''),
      kind: String(p.kind || 'world'),
      title: String(p.title || p.id || ''),
      url: String(p.url || ''),
      trust: String(p.trust || 'unverified'),
      names: Array.isArray(p.names) ? p.names.map(String) : [],
      tags: Array.isArray(p.tags) ? p.tags.map(String) : [],
      edges: Array.isArray(p.edges) ? (p.edges as NetIndexEdge[]) : [],
      lat,
      lng,
      location_label: String(p.location_label || ''),
      threat_level: p.threat_level ? String(p.threat_level) : null,
      domain_age_days: typeof p.domain_age_days === 'number' ? p.domain_age_days : null,
      sanctions_hits: typeof p.sanctions_hits === 'number' ? p.sanctions_hits : null,
    };
    pins.push(pin);
    features.push({
      type: 'Feature',
      id: pin.id,
      geometry: { type: 'Point', coordinates: [lng, lat] },
      properties: p,
    });
  }
  return {
    geojson: { type: 'FeatureCollection', features },
    pins,
    source_sha: String(raw.source_sha || ''),
  };
}
