/**
 * Aitherium My Worlds (Private Workspaces & Family Spaces) client helpers and
 * server-side proxy allowlist.
 *
 * Fail-closed contract:
 *  - Proxy ONLY allows:
 *      GET  /api/aither-worlds/mine
 *      POST /api/aither-worlds/create
 *      POST /api/aither-worlds/{slug}/invite
 *      POST /api/aither-worlds/{slug}/link-openaw
 *  - Private and Family worlds NEVER enter any public cache or public map layer.
 *  - Family worlds are always forced to `visibility: 'family'` and `public_listing: false`.
 */

import { AITHER_APP_ORIGIN, sanitizeAitherText } from '@/lib/aitherGeoPins';

export const AITHER_WORLDS_DEFAULT_API_BASE = 'https://api.aitherium.com/api/worlds';
export const AITHER_IDP_LOGIN_URL = 'https://idp.aitherium.com/login';
export const OWNER_PRIVATE_WORLD_ENTITY_TYPE = 'aither_owner_private_world' as const;
export const AITHER_WORLDS_REFRESH_EVENT = 'sb:aither-worlds-refresh';

export type AitherWorldKind = 'workspace' | 'family';
export type OwnerPrivatePinKind = 'workspace' | 'family' | 'hearth_twin';
export type AitherWorldVisibility = 'public' | 'private' | 'invite_only' | 'family';

export interface AitherWorldInvite {
  token: string;
  invite_url: string;
  expires_at: string | null;
}

export interface AitherWorldRecord {
  id: string;
  slug: string;
  name: string;
  description: string;
  kind: AitherWorldKind;
  visibility: AitherWorldVisibility;
  public_listing: boolean;
  relay_channel: string;
  space_url: string;
  openaw_url: string | null;
  invite: AitherWorldInvite | null;
  lat: number | null;
  lng: number | null;
  location_label: string | null;
  created_at: string | null;
}

export interface OwnerPrivatePin {
  id: string;
  slug: string;
  name: string;
  kind: OwnerPrivatePinKind;
  visibility: AitherWorldVisibility;
  lat: number;
  lng: number;
  location_label: string;
  description: string;
  relay_channel: string;
  space_url: string;
  openaw_url: string | null;
  mood?: string;
  status_line?: string;
}

const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,62}$/;

export type WorldsProxyResolution =
  | { ok: true; upstreamPath: string; method: 'GET' | 'POST' | 'PATCH' }
  | { ok: false; status: number; detail: string };

/** Strictly validate method + path segments for `/api/aither-worlds/[...path]`. */
export function resolveAitherWorldsProxyRequest(
  method: string,
  segments: string[] | undefined,
): WorldsProxyResolution {
  const upper = method.toUpperCase();
  const parts = (segments ?? []).map((s) => s.trim()).filter(Boolean);

  if (parts.length === 1 && parts[0] === 'mine') {
    if (upper !== 'GET') return { ok: false, status: 405, detail: 'Method not allowed' };
    return { ok: true, upstreamPath: '/mine', method: 'GET' };
  }

  if (parts.length === 1 && parts[0] === 'create') {
    if (upper !== 'POST') return { ok: false, status: 405, detail: 'Method not allowed' };
    return { ok: true, upstreamPath: '/create', method: 'POST' };
  }

  if (parts.length === 2 && parts[0] === 'private-twin' && parts[1] === 'drop') {
    if (upper !== 'POST') return { ok: false, status: 405, detail: 'Method not allowed' };
    return { ok: true, upstreamPath: '/private-twin/drop', method: 'POST' };
  }

  if (parts.length === 2 && parts[1] === 'location') {
    if (upper !== 'PATCH') return { ok: false, status: 405, detail: 'Method not allowed' };
    const slug = parts[0].toLowerCase();
    if (!SLUG_RE.test(slug)) {
      return { ok: false, status: 400, detail: 'Invalid world slug' };
    }
    return { ok: true, upstreamPath: `/${encodeURIComponent(slug)}/location`, method: 'PATCH' };
  }

  if (parts.length === 2 && (parts[1] === 'invite' || parts[1] === 'link-openaw')) {
    if (upper !== 'POST') return { ok: false, status: 405, detail: 'Method not allowed' };
    const slug = parts[0].toLowerCase();
    if (!SLUG_RE.test(slug)) {
      return { ok: false, status: 400, detail: 'Invalid world slug' };
    }
    return { ok: true, upstreamPath: `/${encodeURIComponent(slug)}/${parts[1]}`, method: 'POST' };
  }

  return { ok: false, status: 404, detail: 'Unknown Aither Worlds route' };
}

export function slugifyWorldName(raw: string): string {
  return raw
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
}

export function isValidWorldSlug(slug: string): boolean {
  return SLUG_RE.test(slug.trim().toLowerCase());
}

function safeHttpsUrl(v: unknown): string | null {
  if (typeof v !== 'string' || !v.trim()) return null;
  try {
    const u = new URL(v.trim());
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : null;
  } catch {
    return null;
  }
}

export function extractAitherWorldInvite(raw: unknown): AitherWorldInvite | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const src =
    obj.invite && typeof obj.invite === 'object' ? (obj.invite as Record<string, unknown>) : obj;
  const token = typeof src.token === 'string' ? src.token.trim() : '';
  const inviteUrl =
    safeHttpsUrl(src.invite_url) ||
    (token ? `${AITHER_APP_ORIGIN}/worlds/join?token=${encodeURIComponent(token)}` : null);
  if (!token && !inviteUrl) return null;
  return {
    token,
    invite_url: inviteUrl || '',
    expires_at: typeof src.expires_at === 'string' ? sanitizeAitherText(src.expires_at, 48) : null,
  };
}

function finiteOrNull(v: unknown, min: number, max: number): number | null {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  return Number.isFinite(n) && n >= min && n <= max ? n : null;
}

export function normalizeAitherWorldRecord(raw: unknown): AitherWorldRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const slug = sanitizeAitherText(r.slug, 64).toLowerCase();
  if (!slug || !SLUG_RE.test(slug)) return null;

  const kind: AitherWorldKind =
    r.kind === 'family' || r.visibility === 'family' ? 'family' : 'workspace';
  const rawVis = typeof r.visibility === 'string' ? r.visibility.trim().toLowerCase() : '';
  const visibility: AitherWorldVisibility =
    kind === 'family'
      ? 'family'
      : rawVis === 'public' || rawVis === 'invite_only' || rawVis === 'private'
        ? rawVis
        : 'private';
  const publicListing = kind === 'family' ? false : Boolean(r.public_listing);
  const name = sanitizeAitherText(r.name || r.display_name, 80) || slug;
  const description = sanitizeAitherText(r.description, 240);
  const relayChannel =
    sanitizeAitherText(r.relay_channel, 64) || (kind === 'family' ? `#family-${slug}` : `#${slug}`);
  const meta =
    r.metadata && typeof r.metadata === 'object' ? (r.metadata as Record<string, unknown>) : null;
  const loc =
    r.location && typeof r.location === 'object' ? (r.location as Record<string, unknown>) : null;
  const lat = finiteOrNull(r.lat ?? loc?.lat ?? meta?.lat, -90, 90);
  const lng = finiteOrNull(r.lng ?? loc?.lng ?? meta?.lng, -180, 180);
  const locationLabel =
    sanitizeAitherText(loc?.label ?? r.location_label ?? meta?.location_label, 96) || null;

  return {
    id: sanitizeAitherText(r.id || r.workspace_id, 80) || `${kind}:${slug}`,
    slug,
    name,
    description,
    kind,
    visibility,
    public_listing: publicListing,
    relay_channel: relayChannel,
    space_url: `${AITHER_APP_ORIGIN}/spaces/view/?h=${encodeURIComponent(slug)}`,
    openaw_url: safeHttpsUrl(r.openaw_url),
    invite: extractAitherWorldInvite(r.invite),
    lat: lat !== null && lng !== null ? lat : null,
    lng: lat !== null && lng !== null ? lng : null,
    location_label: locationLabel,
    created_at: typeof r.created_at === 'string' ? sanitizeAitherText(r.created_at, 48) : null,
  };
}

export function extractAitherWorldList(payload: unknown): AitherWorldRecord[] {
  if (!payload || typeof payload !== 'object') return [];
  const rec = payload as Record<string, unknown>;
  const rawList: unknown[] = [];
  if (Array.isArray(rec.worlds)) rawList.push(...rec.worlds);
  if (Array.isArray(rec.workspaces)) rawList.push(...rec.workspaces);
  if (Array.isArray(rec.family_spaces)) rawList.push(...rec.family_spaces);
  if (Array.isArray(rec.items)) rawList.push(...rec.items);

  const seen = new Set<string>();
  const out: AitherWorldRecord[] = [];
  for (const item of rawList) {
    const norm = normalizeAitherWorldRecord(item);
    if (!norm) continue;
    const key = `${norm.kind}:${norm.slug}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(norm);
  }
  return out;
}

/**
 * Extract owner-only geolocated Private Workspaces, Family Spaces, and Hearth/private twins
 * strictly from an authenticated `GET /api/aither-worlds/mine` response payload.
 * Never consumes public endpoints or public caches.
 */
export function extractOwnerPrivatePins(payload: unknown): OwnerPrivatePin[] {
  if (!payload || typeof payload !== 'object') return [];
  const rec = payload as Record<string, unknown>;
  const out: OwnerPrivatePin[] = [];
  const seen = new Set<string>();

  for (const world of extractAitherWorldList(payload)) {
    if (world.lat === null || world.lng === null) continue;
    const id = `owner-world:${world.kind}:${world.slug}`;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({
      id,
      slug: world.slug,
      name: world.name,
      kind: world.kind,
      visibility: world.visibility,
      lat: world.lat,
      lng: world.lng,
      location_label: world.location_label || `${world.lat.toFixed(3)}, ${world.lng.toFixed(3)}`,
      description: world.description,
      relay_channel: world.relay_channel,
      space_url: world.space_url,
      openaw_url: world.openaw_url,
    });
  }

  const rawTwins: unknown[] = [];
  if (Array.isArray(rec.private_twins)) rawTwins.push(...rec.private_twins);
  if (Array.isArray(rec.hearth_twins)) rawTwins.push(...rec.hearth_twins);
  if (Array.isArray(rec.twins)) rawTwins.push(...rec.twins);

  for (const item of rawTwins) {
    if (!item || typeof item !== 'object') continue;
    const t = item as Record<string, unknown>;
    const loc =
      t.location && typeof t.location === 'object' ? (t.location as Record<string, unknown>) : null;
    const lat = finiteOrNull(t.lat ?? loc?.lat, -90, 90);
    const lng = finiteOrNull(t.lng ?? loc?.lng, -180, 180);
    if (lat === null || lng === null) continue;
    const rawSlug = sanitizeAitherText(t.handle || t.slug || t.id, 64)
      .toLowerCase()
      .replace(/^@+/, '');
    if (!rawSlug) continue;
    const id = `owner-hearth:${rawSlug}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const name = sanitizeAitherText(t.name || t.display_name, 80) || rawSlug;
    const visRaw = typeof t.visibility === 'string' ? t.visibility.trim().toLowerCase() : '';
    const visibility: AitherWorldVisibility =
      visRaw === 'family' ? 'family' : 'private';
    out.push({
      id,
      slug: rawSlug,
      name,
      kind: 'hearth_twin',
      visibility,
      lat,
      lng,
      location_label:
        sanitizeAitherText(loc?.label || t.city || t.location_label, 96) || 'Hearth Private',
      description: sanitizeAitherText(t.status_line || t.description, 200),
      relay_channel: sanitizeAitherText(t.relay_channel, 64) || `#hearth-${rawSlug}`,
      space_url: `${AITHER_APP_ORIGIN}/spaces/view/?h=${encodeURIComponent(rawSlug)}`,
      openaw_url: safeHttpsUrl(t.openaw_url),
      mood: sanitizeAitherText(t.mood, 32).toLowerCase() || 'calm',
      status_line: sanitizeAitherText(t.status_line, 180) || undefined,
    });
  }

  return out;
}

export function ownerPrivatePinsToGeoJSON(
  pins: OwnerPrivatePin[],
): GeoJSON.FeatureCollection<GeoJSON.Point> {
  return {
    type: 'FeatureCollection',
    features: pins.map((pin) => ({
      type: 'Feature',
      geometry: {
        type: 'Point',
        coordinates: [pin.lng, pin.lat],
      },
      properties: {
        id: pin.id,
        type: OWNER_PRIVATE_WORLD_ENTITY_TYPE,
        slug: pin.slug,
        name: pin.name,
        kind: pin.kind,
        visibility: pin.visibility,
        lat: pin.lat,
        lng: pin.lng,
      },
    })),
  };
}

export function emitAitherWorldsRefresh(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(AITHER_WORLDS_REFRESH_EVENT));
  }
}
