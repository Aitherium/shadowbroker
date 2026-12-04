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

export type AitherWorldKind = 'workspace' | 'family';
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
  created_at: string | null;
}

const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,62}$/;

export type WorldsProxyResolution =
  | { ok: true; upstreamPath: string; method: 'GET' | 'POST' }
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
  const lat = finiteOrNull(r.lat ?? meta?.lat, -90, 90);
  const lng = finiteOrNull(r.lng ?? meta?.lng, -180, 180);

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
