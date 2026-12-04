/**
 * Aither Twins & Spaces native geospatial layer for ShadowBroker's MapLibre canvas.
 *
 * Consumes:
 *   - GET  https://api.aitherium.com/api/town/geo-pins       (CP002-safe public city/hub anchors + live dropped poses)
 *   - SSE  https://api.aitherium.com/api/town/stream         (live twin.presence moving lat/lng/heading/trail + world_pulse)
 *   - POST https://api.aitherium.com/api/town/explore/drop   (drop any allowlisted twin anywhere on Earth)
 *
 * Every string is sanitized before hitting MapLibre labels or React DOM, every URL is
 * restricted to http(s), and DarkMatter 3D World deep links always target the real
 * PG-isolated DarkMatter engine at https://town.aitherium.com/ (never live.agentvs.ai).
 */

export const AITHER_GEO_PINS_URL =
  process.env.NEXT_PUBLIC_AITHER_GEO_PINS_URL || 'https://api.aitherium.com/api/town/geo-pins';

export const AITHER_TOWN_STREAM_URL =
  process.env.NEXT_PUBLIC_AITHER_TOWN_STREAM_URL || 'https://api.aitherium.com/api/town/stream';

export const AITHER_EXPLORE_BASE_URL =
  process.env.NEXT_PUBLIC_AITHER_EXPLORE_PROXY_BASE || '/api/aither-explore';

export const AITHER_EXPLORE_DROP_URL = `${AITHER_EXPLORE_BASE_URL.replace(/\/+$/, '')}/drop`;

export const AITHER_EXPLORE_SESSION_URL = `${AITHER_EXPLORE_BASE_URL.replace(/\/+$/, '')}/session`;

export const AITHER_EXPLORE_SESSION_EVENT = 'sb:aither-explore-session';
export const AITHER_APP_LOGIN_URL = 'https://app.aitherium.com/login';

export const AITHER_DARKMATTER_TOWN_BASE =
  process.env.NEXT_PUBLIC_DARKMATTER_TOWN_URL || 'https://town.aitherium.com/';

export const AITHER_APP_ORIGIN = 'https://app.aitherium.com';
export const AITHER_SHADOWBROKER_ORIGIN = 'https://shadowbroker.aitherium.com';
export const AITHER_GEO_PIN_ENTITY_TYPE = 'aither_geo_pin' as const;
export const AITHER_TWIN_DROPPED_EVENT = 'sb:aither-twin-dropped';

export type AitherPinKind = 'twin' | 'space';
export type AitherDistrictId = 'civic' | 'cyber' | 'airspace' | 'maritime' | 'commons';
export type AitherAlertLevel = 'nominal' | 'advisory' | 'elevated' | 'critical';

export interface DroppableTwinSpec {
  handle: string;
  name: string;
  district: AitherDistrictId;
  form: string;
}

export const DROPPABLE_TWINS: readonly DroppableTwinSpec[] = [
  { handle: 'aither', name: 'Aither', district: 'civic', form: 'luminary' },
  { handle: 'demiurge', name: 'Demiurge', district: 'cyber', form: 'architect' },
  { handle: 'lyra', name: 'Lyra', district: 'airspace', form: 'star-owl' },
  { handle: 'atlas', name: 'Atlas', district: 'maritime', form: 'sentinel' },
  { handle: 'hera', name: 'Hera', district: 'civic', form: 'herald' },
  { handle: 'vera', name: 'Vera', district: 'cyber', form: 'verifier' },
  { handle: 'david', name: 'David', district: 'commons', form: 'explorer' },
] as const;

export interface AitherCnsNeurochemistry {
  curiosity: number;
  caution: number;
  awe: number;
  surprise?: number;
  cns_steps?: number;
}

export interface AitherNearbyCctv {
  id: string;
  title: string;
  proxy_url: string;
  distance_km?: number | null;
  source_agency?: string;
}

export interface AitherNearbyPoi {
  name: string;
  category: string;
  distance_km: number | null;
  source?: string;
}

export interface AitherActiveCommand {
  command_id: string;
  instruction: string;
  target_lat: number | null;
  target_lng: number | null;
  target_label: string;
  status?: 'active' | 'arrived' | 'cancelled' | 'geocode_failed';
  ts?: string | null;
}

export interface AitherTwinDialogue {
  from_handle: string;
  to_handle: string;
  line: string;
  thought?: string;
  ts?: string | null;
}

export interface AitherTwinReaction {
  thought: string;
  spoken_line: string;
  expression: string;
  model: string;
  vision_caption?: string;
  vision_model?: string;
  cns: AitherCnsNeurochemistry | null;
  recalled_count: number;
  nearby_cctv: AitherNearbyCctv[];
  motion_clip?: string;
  updated_at?: string | null;
}

export interface AitherGeoPin {
  id: string;
  handle: string;
  name: string;
  kind: AitherPinKind;
  district: string;
  lat: number;
  lng: number;
  city: string;
  mood: string;
  stage: string;
  form: string;
  status_line: string;
  space_url: string;
  relay_channel: string;
  darkmatter_url: string;
  district_alert: AitherAlertLevel;
  elevation_m?: number | null;
  slope_deg?: number | null;
  heading?: number | null;
  speed?: number | null;
  action?: string;
  thought?: string;
  spoken_line?: string;
  expression?: string;
  model?: string;
  vision_caption?: string;
  vision_model?: string;
  cns?: AitherCnsNeurochemistry | null;
  recalled_count?: number;
  nearby_cctv?: AitherNearbyCctv[];
  nearby_pois?: AitherNearbyPoi[];
  active_command?: AitherActiveCommand | null;
  command_history?: AitherActiveCommand[];
  last_dialogue?: AitherTwinDialogue | null;
  reaction?: AitherTwinReaction | null;
  trail?: [number, number][];
  exploring?: boolean;
}

export interface AitherGeoPinsPayload {
  pins: AitherGeoPin[];
  updatedAt: string | null;
}

export const DISTRICT_COLORS: Record<string, string> = {
  civic: '#22d3ee',
  cyber: '#10b981',
  airspace: '#a78bfa',
  maritime: '#3b82f6',
  commons: '#f59e0b',
};

const MOOD_COLORS: Record<string, string> = {
  content: '#10b981',
  calm: '#10b981',
  peaceful: '#34d399',
  curious: '#38bdf8',
  focused: '#22d3ee',
  active: '#22d3ee',
  exploring: '#22d3ee',
  excited: '#f59e0b',
  energized: '#f59e0b',
  joyful: '#facc15',
  alert: '#fb923c',
  cautious: '#fb923c',
  tense: '#f97316',
  critical: '#ef4444',
  warning: '#ef4444',
};

const ALERT_LEVELS = new Set<AitherAlertLevel>(['nominal', 'advisory', 'elevated', 'critical']);
const HANDLE_RE = /^[a-zA-Z0-9._-]{1,48}$/;
const MAX_TRAIL_POINTS = 60;

export function districtColor(district: string): string {
  return DISTRICT_COLORS[district.toLowerCase()] || '#22d3ee';
}

export function moodColor(mood: string): string {
  return MOOD_COLORS[mood.toLowerCase()] || '#a78bfa';
}

/** Plain text sanitizer: strips tags, control chars, angle brackets; caps length. */
export function sanitizeAitherText(v: unknown, max = 160): string {
  if (typeof v !== 'string') return '';
  const cleaned = v
    .replace(/<[^>]*>/g, ' ')
    .replace(/[\u0000-\u001f\u007f<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length > max ? `${cleaned.slice(0, max - 1)}…` : cleaned;
}

function sanitizeHandle(v: unknown): string {
  const raw = sanitizeAitherText(v, 48).replace(/^@+/, '').toLowerCase();
  return HANDLE_RE.test(raw) ? raw : '';
}

function finiteCoord(v: unknown, min: number, max: number): number | null {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  if (!Number.isFinite(n) || n < min || n > max) return null;
  return n;
}

function finiteNumOrNull(v: unknown, min?: number, max?: number): number | null {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  if (!Number.isFinite(n)) return null;
  if (min !== undefined && n < min) return null;
  if (max !== undefined && n > max) return null;
  return n;
}

function normalizeAlertLevel(v: unknown): AitherAlertLevel {
  const s = typeof v === 'string' ? v.trim().toLowerCase() : '';
  return ALERT_LEVELS.has(s as AitherAlertLevel) ? (s as AitherAlertLevel) : 'nominal';
}

/** Validate bounded `[lng, lat][]` walk-trail breadcrumb coordinates. */
export function sanitizeTrail(raw: unknown): [number, number][] {
  if (!Array.isArray(raw)) return [];
  const out: [number, number][] = [];
  for (const pt of raw) {
    if (!Array.isArray(pt) || pt.length < 2) continue;
    const lng = finiteCoord(pt[0], -180, 180);
    const lat = finiteCoord(pt[1], -90, 90);
    if (lng === null || lat === null) continue;
    out.push([lng, lat]);
  }
  return out.length > MAX_TRAIL_POINTS ? out.slice(-MAX_TRAIL_POINTS) : out;
}

function appendTrailPoint(
  prev: [number, number][] | undefined,
  lng: number,
  lat: number,
): [number, number][] {
  const list = prev ? [...prev] : [];
  const last = list[list.length - 1];
  if (last) {
    const dLng = Math.abs(last[0] - lng);
    const dLat = Math.abs(last[1] - lat);
    if (dLng < 0.00001 && dLat < 0.00001) return list;
  }
  list.push([lng, lat]);
  return list.length > MAX_TRAIL_POINTS ? list.slice(-MAX_TRAIL_POINTS) : list;
}

/**
 * Build ShadowBroker deep-link return URL matching `universeDeepLink.ts` (`?lat&lng&zoom&world`).
 */
export function buildShadowBrokerReturnUrl(
  pin: Pick<AitherGeoPin, 'handle' | 'lat' | 'lng'>,
  origin?: string,
): string {
  let base = AITHER_SHADOWBROKER_ORIGIN;
  if (origin) {
    try {
      const parsed = new URL(origin);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        base = parsed.origin;
      }
    } catch {
      /* fallback to canonical origin */
    }
  }
  const params = new URLSearchParams({
    lat: String(Number(pin.lat.toFixed(5))),
    lng: String(Number(pin.lng.toFixed(5))),
    zoom: '14',
    world: pin.handle,
  });
  return `${base}/?${params.toString()}`;
}

/**
 * Canonical DarkMatter 3D World URL for a Twin/Space pin.
 * Always targets the real PG-isolated DarkMatter engine at `https://town.aitherium.com/`
 * (rejects legacy `live.agentvs.ai` URLs even if still present in an older upstream payload).
 */
export function buildDarkMatterWorldUrl(
  pin: Pick<AitherGeoPin, 'handle' | 'lat' | 'lng' | 'city' | 'district' | 'darkmatter_url'>,
  options?: { returnOrigin?: string; baseUrl?: string; explore?: boolean; embed?: boolean },
): string {
  let base = options?.baseUrl || AITHER_DARKMATTER_TOWN_BASE;

  if (!options?.baseUrl && pin.darkmatter_url) {
    try {
      const candidate = new URL(pin.darkmatter_url);
      const host = candidate.hostname.toLowerCase();
      if (
        (candidate.protocol === 'https:' || candidate.protocol === 'http:') &&
        host !== 'live.agentvs.ai' &&
        (host === 'town.aitherium.com' ||
          host.endsWith('.aitherium.com') ||
          host === 'localhost' ||
          host === '127.0.0.1')
      ) {
        base = `${candidate.origin}${candidate.pathname || '/'}`;
      }
    } catch {
      /* keep canonical base */
    }
  }

  let url: URL;
  try {
    url = new URL(base);
  } catch {
    url = new URL('https://town.aitherium.com/');
  }

  url.searchParams.set('twin', pin.handle);
  url.searchParams.set('lat', String(Number(pin.lat.toFixed(5))));
  url.searchParams.set('lng', String(Number(pin.lng.toFixed(5))));
  if (pin.city) url.searchParams.set('city', pin.city);
  if (pin.district) url.searchParams.set('district', pin.district);
  if (options?.explore) url.searchParams.set('explore', '1');
  if (options?.embed) url.searchParams.set('embed', '1');
  url.searchParams.set('return', buildShadowBrokerReturnUrl(pin, options?.returnOrigin));
  return url.toString();
}

/** Resolve pin's AitherSpace link to a safe https URL. */
export function buildSpaceUrl(pin: Pick<AitherGeoPin, 'handle' | 'space_url'>): string {
  const raw = (pin.space_url || '').trim();
  if (raw.startsWith('/')) {
    return `${AITHER_APP_ORIGIN}${raw}`;
  }
  if (raw) {
    try {
      const u = new URL(raw);
      if (u.protocol === 'https:' || u.protocol === 'http:') return u.toString();
    } catch {
      /* fallback below */
    }
  }
  return `${AITHER_APP_ORIGIN}/spaces/view/?h=${encodeURIComponent(pin.handle)}`;
}

/** Build AitherRelay channel deep link. */
export function buildRelayUrl(pin: Pick<AitherGeoPin, 'handle' | 'relay_channel'>): string {
  const channel = sanitizeAitherText(pin.relay_channel, 64) || `#space-${pin.handle}`;
  const normalized = channel.startsWith('#') ? channel : `#${channel}`;
  return `${AITHER_APP_ORIGIN}/relay?channel=${encodeURIComponent(normalized)}`;
}

function clampUnit(v: unknown, fallback = 0): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(1, n));
}

/** Validate and clamp AitherCNS continuous neurochemistry vector (`curiosity`, `caution`, `awe`). */
export function sanitizeCnsNeurochemistry(raw: unknown): AitherCnsNeurochemistry | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const hasAny =
    r.curiosity !== undefined || r.caution !== undefined || r.awe !== undefined;
  if (!hasAny) return null;
  const surprise = finiteNumOrNull(r.surprise, 0, 1);
  const cnsSteps = finiteNumOrNull(r.cns_steps, 0, 1_000_000);
  return {
    curiosity: clampUnit(r.curiosity, 0),
    caution: clampUnit(r.caution, 0),
    awe: clampUnit(r.awe, 0),
    ...(surprise !== null ? { surprise } : {}),
    ...(cnsSteps !== null ? { cns_steps: Math.round(cnsSteps) } : {}),
  };
}

/** Sanitize nearest live ShadowBroker CCTV entries into safe same-origin `/api/cctv/media?url=...` items. */
export function sanitizeNearbyCctvList(raw: unknown): AitherNearbyCctv[] {
  if (!Array.isArray(raw)) return [];
  const out: AitherNearbyCctv[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    const rawProxy =
      typeof r.proxy_url === 'string' && r.proxy_url.trim()
        ? r.proxy_url.trim()
        : typeof r.media_proxy_url === 'string' && r.media_proxy_url.trim()
          ? r.media_proxy_url.trim()
          : '';
    const rawMedia = typeof r.media_url === 'string' ? r.media_url.trim() : '';
    let proxyUrl = '';
    if (rawProxy.startsWith('/api/cctv/media?')) {
      proxyUrl = rawProxy;
    } else if (rawProxy) {
      try {
        const u = new URL(rawProxy);
        if (
          (u.protocol === 'https:' || u.protocol === 'http:') &&
          u.pathname === '/api/cctv/media'
        ) {
          proxyUrl = `${u.pathname}${u.search}`;
        }
      } catch {
        /* ignore malformed proxy url */
      }
    } else if (rawMedia) {
      try {
        const u = new URL(rawMedia);
        if (u.protocol === 'https:' || u.protocol === 'http:') {
          proxyUrl = `/api/cctv/media?url=${encodeURIComponent(u.toString())}`;
        }
      } catch {
        /* ignore malformed url */
      }
    }
    if (!proxyUrl || seen.has(proxyUrl)) continue;
    seen.add(proxyUrl);
    const id = sanitizeAitherText(r.id, 80) || `cctv-${out.length + 1}`;
    const title =
      sanitizeAitherText(r.title || r.name || r.direction_facing || r.source_agency, 96) ||
      'Live Camera';
    const distanceKm = finiteNumOrNull(r.distance_km, 0, 5000);
    const sourceAgency = sanitizeAitherText(r.source_agency, 48) || undefined;
    out.push({
      id,
      title,
      proxy_url: proxyUrl,
      distance_km: distanceKm,
      source_agency: sourceAgency,
    });
    if (out.length >= 4) break;
  }
  return out;
}

/** Validate an active direct natural-language command attached to a twin. */
export function sanitizeActiveCommand(raw: unknown): AitherActiveCommand | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const instruction = sanitizeAitherText(r.instruction || r.command || r.text, 200);
  const targetLat = finiteCoord(r.target_lat ?? r.lat, -90, 90);
  const targetLng = finiteCoord(r.target_lng ?? r.lng, -180, 180);
  const targetLabel = sanitizeAitherText(r.target_label || r.label, 96) || instruction;
  if (!instruction && (targetLat === null || targetLng === null)) return null;
  const commandId =
    sanitizeAitherText(r.command_id || r.id, 64) || `cmd-${Date.now().toString(36)}`;
  const rawStatus = sanitizeAitherText(r.status, 24).toLowerCase();
  const status: AitherActiveCommand['status'] =
    rawStatus === 'arrived' || rawStatus === 'cancelled' || rawStatus === 'geocode_failed'
      ? rawStatus
      : 'active';
  const ts = typeof r.ts === 'string' ? sanitizeAitherText(r.ts, 48) : null;
  return {
    command_id: commandId,
    instruction: instruction || targetLabel,
    target_lat: targetLat !== null && targetLng !== null ? targetLat : null,
    target_lng: targetLat !== null && targetLng !== null ? targetLng : null,
    target_label: targetLabel,
    status,
    ts,
  };
}

export function sanitizeCommandHistory(raw: unknown): AitherActiveCommand[] {
  if (!Array.isArray(raw)) return [];
  const out: AitherActiveCommand[] = [];
  for (const item of raw) {
    const cmd = sanitizeActiveCommand(item);
    if (cmd) out.push(cmd);
    if (out.length >= 6) break;
  }
  return out;
}

/** Sanitize nearby named POIs / landmarks returned by `/api/ground-truth`. */
export function sanitizeNearbyPoiList(raw: unknown): AitherNearbyPoi[] {
  if (!Array.isArray(raw)) return [];
  const out: AitherNearbyPoi[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    const name = sanitizeAitherText(r.name || r.title, 72);
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      name,
      category: sanitizeAitherText(r.category, 32) || 'landmark',
      distance_km: finiteNumOrNull(r.distance_km, 0, 500),
      source: sanitizeAitherText(r.source, 32) || undefined,
    });
    if (out.length >= 6) break;
  }
  return out;
}

/** Build a sanitized AitherGeoPin from an arbitrary object (geo-pins, drop response, or SSE twin). */
export function sanitizeAitherGeoPinRecord(raw: unknown): AitherGeoPin | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const lat = finiteCoord(r.lat, -90, 90);
  const lng = finiteCoord(r.lng, -180, 180);
  if (lat === null || lng === null) return null;

  const handle = sanitizeHandle(r.handle || r.id);
  if (!handle) return null;

  const kind: AitherPinKind = r.kind === 'space' ? 'space' : 'twin';
  const id = sanitizeAitherText(r.id, 80) || `${kind}:${handle}`;
  const spec = DROPPABLE_TWINS.find((d) => d.handle === handle);
  const name = sanitizeAitherText(r.name, 64) || spec?.name || handle;
  const district = sanitizeAitherText(r.district, 32).toLowerCase() || spec?.district || 'civic';
  const city = sanitizeAitherText(r.city, 80);
  const mood = sanitizeAitherText(r.mood, 32).toLowerCase() || (kind === 'space' ? 'active' : 'content');
  const stage = sanitizeAitherText(r.stage, 32).toLowerCase() || 'live';
  const form = sanitizeAitherText(r.form, 48).toLowerCase() || spec?.form || (kind === 'space' ? 'hub' : 'twin');
  const statusLine = sanitizeAitherText(r.status_line, 180);
  const rawSpaceUrl = typeof r.space_url === 'string' ? r.space_url.trim() : '';
  const relayChannel = sanitizeAitherText(r.relay_channel, 64) || `#space-${handle}`;
  const rawDarkmatter = typeof r.darkmatter_url === 'string' ? r.darkmatter_url.trim() : '';

  const elevationM = finiteNumOrNull(r.elevation_m, -500, 10000);
  const slopeDeg = finiteNumOrNull(r.slope_deg, 0, 90);
  const rawHeading = finiteNumOrNull(r.heading);
  const heading = rawHeading !== null ? ((rawHeading % 360) + 360) % 360 : null;
  const speed = finiteNumOrNull(r.speed, 0, 120);
  const action = sanitizeAitherText(r.action, 48).toLowerCase();
  const thought = sanitizeAitherText(r.thought, 220);
  const spokenLine = sanitizeAitherText(r.spoken_line, 220);
  const expression = sanitizeAitherText(r.expression, 32).toLowerCase();
  const model = sanitizeAitherText(r.model, 64);
  const visionCaption = sanitizeAitherText(r.vision_caption, 220);
  const visionModel = sanitizeAitherText(r.vision_model, 64);
  const cns = sanitizeCnsNeurochemistry(r.cns);
  const recalledCount =
    finiteNumOrNull(r.recalled_count, 0, 1000) ??
    (Array.isArray(r.recalled_memories) ? r.recalled_memories.length : 0);
  const nearbyCctv = sanitizeNearbyCctvList(r.nearby_cctv);
  const nearbyPois = sanitizeNearbyPoiList(r.nearby_pois ?? r.pois);
  const activeCommand = sanitizeActiveCommand(r.active_command);
  const commandHistory = sanitizeCommandHistory(r.command_history);
  const trail = sanitizeTrail(r.trail);
  const exploring = Boolean(
    r.exploring || action === 'walking' || action === 'exploring' || trail.length > 1 || activeCommand,
  );
  const hasReaction = Boolean(thought || spokenLine || cns || model || visionCaption);
  const reaction: AitherTwinReaction | null = hasReaction
    ? {
        thought,
        spoken_line: spokenLine,
        expression,
        model,
        vision_caption: visionCaption || undefined,
        vision_model: visionModel || undefined,
        cns,
        recalled_count: Math.round(recalledCount),
        nearby_cctv: nearbyCctv,
        motion_clip: sanitizeAitherText(r.motion_clip, 64) || undefined,
        updated_at: typeof r.updatedAt === 'string' ? sanitizeAitherText(r.updatedAt, 48) : null,
      }
    : null;

  const pin: AitherGeoPin = {
    id,
    handle,
    name,
    kind,
    district,
    lat,
    lng,
    city,
    mood,
    stage,
    form,
    status_line: statusLine,
    space_url: rawSpaceUrl || `/spaces/view/?h=${encodeURIComponent(handle)}`,
    relay_channel: relayChannel,
    darkmatter_url: '',
    district_alert: normalizeAlertLevel(r.district_alert),
    elevation_m: elevationM,
    slope_deg: slopeDeg,
    heading,
    speed,
    action,
    thought,
    spoken_line: spokenLine || undefined,
    expression: expression || undefined,
    model: model || undefined,
    vision_caption: visionCaption || undefined,
    vision_model: visionModel || undefined,
    cns,
    recalled_count: Math.round(recalledCount),
    nearby_cctv: nearbyCctv.length ? nearbyCctv : undefined,
    nearby_pois: nearbyPois.length ? nearbyPois : undefined,
    active_command: activeCommand,
    command_history: commandHistory.length ? commandHistory : undefined,
    reaction,
    trail: trail.length ? trail : undefined,
    exploring,
  };
  pin.darkmatter_url = buildDarkMatterWorldUrl({ ...pin, darkmatter_url: rawDarkmatter }, { explore: exploring });
  return pin;
}

/** Validate and sanitize `GET /api/town/geo-pins` response payload. */
export function sanitizeAitherGeoPinsPayload(raw: unknown): AitherGeoPinsPayload {
  if (!raw || typeof raw !== 'object') return { pins: [], updatedAt: null };
  const obj = raw as Record<string, unknown>;
  const rawPins = Array.isArray(obj.pins) ? obj.pins : [];
  const seen = new Set<string>();
  const pins: AitherGeoPin[] = [];

  for (const entry of rawPins) {
    const pin = sanitizeAitherGeoPinRecord(entry);
    if (!pin || seen.has(pin.id)) continue;
    seen.add(pin.id);
    pins.push(pin);
  }

  const updatedAt = typeof obj.updatedAt === 'string' ? sanitizeAitherText(obj.updatedAt, 48) : null;
  return { pins, updatedAt };
}

/** Merge live `twin.presence` / `twin.explore.*` SSE updates (including moving lat/lng/heading/elevation/trail) into pins. */
export function applyTwinPresenceUpdate(pins: AitherGeoPin[], rawEvent: unknown): AitherGeoPin[] {
  if (!rawEvent || typeof rawEvent !== 'object') return pins;
  const obj = rawEvent as Record<string, unknown>;
  const twins: unknown[] = Array.isArray(obj.twins)
    ? obj.twins
    : obj.twin && typeof obj.twin === 'object'
      ? [obj.twin]
      : obj.pin && typeof obj.pin === 'object'
        ? [obj.pin]
        : typeof obj.handle === 'string'
          ? [obj]
          : [];
  if (!twins.length) return pins;

  const byHandle = new Map<string, Record<string, unknown>>();
  for (const item of twins) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const h = sanitizeHandle(rec.handle);
    if (h) byHandle.set(h, rec);
  }
  if (!byHandle.size) return pins;

  let changed = false;
  const seenHandles = new Set<string>();
  const next = pins.map((pin) => {
    seenHandles.add(pin.handle);
    const patch = byHandle.get(pin.handle);
    if (!patch) return pin;

    const patchLat = finiteCoord(patch.lat, -90, 90);
    const patchLng = finiteCoord(patch.lng, -180, 180);
    const lat = patchLat !== null ? patchLat : pin.lat;
    const lng = patchLng !== null ? patchLng : pin.lng;
    const moved = Math.abs(lat - pin.lat) > 0.00001 || Math.abs(lng - pin.lng) > 0.00001;

    const mood = sanitizeAitherText(patch.mood, 32).toLowerCase() || pin.mood;
    const stage = sanitizeAitherText(patch.stage, 32).toLowerCase() || pin.stage;
    const form = sanitizeAitherText(patch.form, 48).toLowerCase() || pin.form;
    const district = sanitizeAitherText(patch.district, 32).toLowerCase() || pin.district;
    const city = sanitizeAitherText(patch.city, 80) || pin.city;
    const statusLine = sanitizeAitherText(patch.status_line, 180) || pin.status_line;

    const elevPatch = finiteNumOrNull(patch.elevation_m, -500, 10000);
    const elevation_m = elevPatch !== null ? elevPatch : pin.elevation_m ?? null;

    const slopePatch = finiteNumOrNull(patch.slope_deg, 0, 90);
    const slope_deg = slopePatch !== null ? slopePatch : pin.slope_deg ?? null;

    const rawHeading = finiteNumOrNull(patch.heading);
    const heading =
      rawHeading !== null ? ((rawHeading % 360) + 360) % 360 : pin.heading ?? null;

    const speedPatch = finiteNumOrNull(patch.speed, 0, 120);
    const speed = speedPatch !== null ? speedPatch : pin.speed ?? null;

    const action = sanitizeAitherText(patch.action, 48).toLowerCase() || pin.action || '';
    const thought = sanitizeAitherText(patch.thought, 180) || pin.thought || '';

    const rawTrail = sanitizeTrail(patch.trail);
    let trail = pin.trail;
    if (rawTrail.length > 0) {
      trail = rawTrail;
    } else if (moved) {
      trail = appendTrailPoint(pin.trail ?? [[pin.lng, pin.lat]], lng, lat);
    }

    const activeCommand =
      patch.active_command !== undefined
        ? sanitizeActiveCommand(patch.active_command)
        : pin.active_command ?? null;

    const exploring =
      patch.exploring !== undefined
        ? Boolean(patch.exploring)
        : Boolean(
            pin.exploring ||
              moved ||
              (trail && trail.length > 1) ||
              action === 'walking' ||
              action === 'exploring' ||
              activeCommand,
          );

    const commandChanged =
      (activeCommand?.command_id ?? '') !== (pin.active_command?.command_id ?? '') ||
      (activeCommand?.target_lat ?? null) !== (pin.active_command?.target_lat ?? null) ||
      (activeCommand?.target_lng ?? null) !== (pin.active_command?.target_lng ?? null);

    const trailChanged =
      (trail?.length ?? 0) !== (pin.trail?.length ?? 0) ||
      (trail &&
        pin.trail &&
        trail.length > 0 &&
        (trail[trail.length - 1][0] !== pin.trail[pin.trail.length - 1]?.[0] ||
          trail[trail.length - 1][1] !== pin.trail[pin.trail.length - 1]?.[1]));

    if (
      !moved &&
      !trailChanged &&
      !commandChanged &&
      mood === pin.mood &&
      stage === pin.stage &&
      form === pin.form &&
      district === pin.district &&
      city === pin.city &&
      statusLine === pin.status_line &&
      elevation_m === (pin.elevation_m ?? null) &&
      slope_deg === (pin.slope_deg ?? null) &&
      heading === (pin.heading ?? null) &&
      speed === (pin.speed ?? null) &&
      action === (pin.action || '') &&
      thought === (pin.thought || '') &&
      exploring === Boolean(pin.exploring)
    ) {
      return pin;
    }

    changed = true;
    const updated: AitherGeoPin = {
      ...pin,
      lat,
      lng,
      city,
      mood,
      stage,
      form,
      district,
      status_line: statusLine,
      elevation_m,
      slope_deg,
      heading,
      speed,
      action,
      thought,
      active_command: activeCommand,
      trail,
      exploring,
    };
    updated.darkmatter_url = buildDarkMatterWorldUrl(updated, { explore: exploring });
    return updated;
  });

  // Spawn any ad-hoc dropped twin emitted on SSE that is not yet in the local pin list
  for (const [handle, rec] of byHandle.entries()) {
    if (seenHandles.has(handle)) continue;
    const spawned = sanitizeAitherGeoPinRecord(rec);
    if (spawned) {
      next.push(spawned);
      changed = true;
    }
  }

  return changed ? next : pins;
}

/** Merge live `twin.reaction` SSE events (situated thought, CNS neurochemistry, model, CCTV) into pins. */
export function applyTwinReactionUpdate(pins: AitherGeoPin[], rawEvent: unknown): AitherGeoPin[] {
  if (!rawEvent || typeof rawEvent !== 'object') return pins;
  const obj = rawEvent as Record<string, unknown>;
  const items: unknown[] = Array.isArray(obj.reactions)
    ? obj.reactions
    : obj.reaction && typeof obj.reaction === 'object'
      ? [obj.reaction]
      : typeof obj.handle === 'string'
        ? [obj]
        : [];
  if (!items.length) return pins;

  const byHandle = new Map<string, Record<string, unknown>>();
  for (const entry of items) {
    if (!entry || typeof entry !== 'object') continue;
    const rec = entry as Record<string, unknown>;
    const h = sanitizeHandle(rec.handle);
    if (h) byHandle.set(h, rec);
  }
  if (!byHandle.size) return pins;

  let changed = false;
  const seen = new Set<string>();
  const next = pins.map((pin) => {
    seen.add(pin.handle);
    const rec = byHandle.get(pin.handle);
    if (!rec) return pin;

    const thought = sanitizeAitherText(rec.thought, 220) || pin.thought || '';
    const spokenLine = sanitizeAitherText(rec.spoken_line, 220) || pin.spoken_line || '';
    const expression = sanitizeAitherText(rec.expression, 32).toLowerCase() || pin.expression || '';
    const model = sanitizeAitherText(rec.model, 64) || pin.model || '';
    const visionCaption = sanitizeAitherText(rec.vision_caption, 220) || pin.vision_caption || '';
    const visionModel = sanitizeAitherText(rec.vision_model, 64) || pin.vision_model || '';
    const mood = sanitizeAitherText(rec.mood, 32).toLowerCase() || pin.mood;
    const motionClip = sanitizeAitherText(rec.motion_clip, 64) || pin.reaction?.motion_clip || undefined;
    const cns = sanitizeCnsNeurochemistry(rec.cns) ?? pin.cns ?? null;
    const recalledRaw = finiteNumOrNull(rec.recalled_count, 0, 1000);
    const recalledCount =
      recalledRaw !== null
        ? Math.round(recalledRaw)
        : Array.isArray(rec.recalled_memories)
          ? rec.recalled_memories.length
          : pin.recalled_count ?? 0;
    const incomingCctv = sanitizeNearbyCctvList(rec.nearby_cctv);
    const nearbyCctv = incomingCctv.length ? incomingCctv : pin.nearby_cctv ?? [];
    const updatedAt =
      typeof rec.updatedAt === 'string'
        ? sanitizeAitherText(rec.updatedAt, 48)
        : typeof rec.updated_at === 'string'
          ? sanitizeAitherText(rec.updated_at, 48)
          : new Date().toISOString();

    const patchLat = finiteCoord(rec.lat, -90, 90);
    const patchLng = finiteCoord(rec.lng, -180, 180);
    const lat = patchLat !== null ? patchLat : pin.lat;
    const lng = patchLng !== null ? patchLng : pin.lng;
    const city = sanitizeAitherText(rec.city, 80) || pin.city;
    const elevPatch = finiteNumOrNull(rec.elevation_m, -500, 10000);
    const elevation_m = elevPatch !== null ? elevPatch : pin.elevation_m ?? null;
    const slopePatch = finiteNumOrNull(rec.slope_deg, 0, 90);
    const slope_deg = slopePatch !== null ? slopePatch : pin.slope_deg ?? null;

    changed = true;
    const reaction: AitherTwinReaction = {
      thought,
      spoken_line: spokenLine,
      expression,
      model,
      vision_caption: visionCaption || undefined,
      vision_model: visionModel || undefined,
      cns,
      recalled_count: recalledCount,
      nearby_cctv: nearbyCctv,
      motion_clip: motionClip,
      updated_at: updatedAt,
    };

    return {
      ...pin,
      lat,
      lng,
      city,
      elevation_m,
      slope_deg,
      mood,
      thought,
      spoken_line: spokenLine || undefined,
      expression: expression || undefined,
      model: model || undefined,
      vision_caption: visionCaption || undefined,
      vision_model: visionModel || undefined,
      cns,
      recalled_count: recalledCount,
      nearby_cctv: nearbyCctv.length ? nearbyCctv : undefined,
      reaction,
      status_line: spokenLine || thought || pin.status_line,
      exploring: true,
    };
  });

  for (const [handle, rec] of byHandle.entries()) {
    if (seen.has(handle)) continue;
    const spawned = sanitizeAitherGeoPinRecord(rec);
    if (spawned) {
      next.push(spawned);
      changed = true;
    }
  }

  return changed ? next : pins;
}

/** Optimistically apply a freshly dropped twin onto the local pin array. */
export function applyDroppedPinOptimistic(pins: AitherGeoPin[], dropped: AitherGeoPin): AitherGeoPin[] {
  const idx = pins.findIndex((p) => p.handle === dropped.handle);
  if (idx === -1) return [...pins, dropped];
  const next = [...pins];
  next[idx] = {
    ...pins[idx],
    ...dropped,
    id: pins[idx].id,
    trail: dropped.trail && dropped.trail.length ? dropped.trail : [[dropped.lng, dropped.lat]],
    exploring: true,
  };
  return next;
}

/** Merge live `world_pulse` SSE district alert levels into pins. */
export function applyWorldPulseUpdate(pins: AitherGeoPin[], rawEvent: unknown): AitherGeoPin[] {
  if (!pins.length || !rawEvent || typeof rawEvent !== 'object') return pins;
  const obj = rawEvent as Record<string, unknown>;
  const districts = Array.isArray(obj.districts) ? obj.districts : [];
  if (!districts.length) return pins;

  const alertByDistrict = new Map<string, AitherAlertLevel>();
  for (const d of districts) {
    if (!d || typeof d !== 'object') continue;
    const rec = d as Record<string, unknown>;
    const id = sanitizeAitherText(rec.district || rec.id || rec.name, 32).toLowerCase();
    if (!id) continue;
    alertByDistrict.set(id, normalizeAlertLevel(rec.alertLevel || rec.alert_level || rec.severity));
  }
  if (!alertByDistrict.size) return pins;

  let changed = false;
  const next = pins.map((pin) => {
    const level = alertByDistrict.get(pin.district);
    if (!level || level === pin.district_alert) return pin;
    changed = true;
    return { ...pin, district_alert: level };
  });

  return changed ? next : pins;
}

/** Convert sanitized pins into a MapLibre GeoJSON FeatureCollection for GL halos & hit targets. */
export function pinsToGeoJSON(pins: AitherGeoPin[]): GeoJSON.FeatureCollection<GeoJSON.Point> {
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
        type: AITHER_GEO_PIN_ENTITY_TYPE,
        handle: pin.handle,
        name: pin.name,
        kind: pin.kind,
        district: pin.district,
        district_color: districtColor(pin.district),
        mood: pin.mood,
        mood_color: moodColor(pin.mood),
        stage: pin.stage,
        form: pin.form,
        city: pin.city,
        status_line: pin.status_line,
        space_url: pin.space_url,
        relay_channel: pin.relay_channel,
        darkmatter_url: pin.darkmatter_url,
        district_alert: pin.district_alert,
        elevation_m: pin.elevation_m ?? null,
        slope_deg: pin.slope_deg ?? null,
        heading: pin.heading ?? null,
        speed: pin.speed ?? null,
        action: pin.action ?? '',
        lat: pin.lat,
        lng: pin.lng,
      },
    })),
  };
}

function pushCommandHistory(
  history: AitherActiveCommand[] | undefined,
  entry: AitherActiveCommand | null,
): AitherActiveCommand[] {
  const prev = history ?? [];
  if (!entry) return prev;
  const deduped = prev.filter((item) => item.command_id !== entry.command_id);
  return [entry, ...deduped].slice(0, 6);
}

/** Merge live `twin.command` SSE events into pins (active, arrived, cancelled). */
export function applyTwinCommandUpdate(pins: AitherGeoPin[], rawEvent: unknown): AitherGeoPin[] {
  if (!rawEvent || typeof rawEvent !== 'object') return pins;
  const obj = rawEvent as Record<string, unknown>;
  const handle = sanitizeHandle(obj.handle);
  if (!handle) return pins;

  const statusRaw = sanitizeAitherText(obj.status, 24).toLowerCase();
  const cmd = sanitizeActiveCommand(obj.active_command ?? obj.command ?? obj);

  let changed = false;
  const next = pins.map((pin) => {
    if (pin.handle !== handle) return pin;
    if (statusRaw === 'cancelled' || statusRaw === 'canceled') {
      changed = true;
      const archived: AitherActiveCommand | null = pin.active_command
        ? { ...pin.active_command, status: 'cancelled' }
        : cmd
          ? { ...cmd, status: 'cancelled' }
          : null;
      return {
        ...pin,
        active_command: null,
        command_history: pushCommandHistory(pin.command_history, archived),
        action: 'exploring',
        status_line: 'Mission cancelled — resuming free exploration',
      };
    }
    if (statusRaw === 'arrived') {
      changed = true;
      const archived: AitherActiveCommand | null =
        cmd ?? pin.active_command
          ? { ...(cmd ?? pin.active_command)!, status: 'arrived' }
          : null;
      const label = archived?.target_label || archived?.instruction || 'destination';
      return {
        ...pin,
        active_command: null,
        command_history: pushCommandHistory(pin.command_history, archived),
        action: 'arrived',
        status_line: `Arrived at ${label}`,
        exploring: true,
      };
    }
    if (!cmd) return pin;
    changed = true;
    const activeCmd: AitherActiveCommand = { ...cmd, status: 'active' };
    return {
      ...pin,
      active_command: activeCmd,
      command_history: pushCommandHistory(pin.command_history, activeCmd),
      action: pin.action || 'en-route',
      status_line: `Heading to ${cmd.target_label || cmd.instruction}`,
      exploring: true,
    };
  });
  return changed ? next : pins;
}

/** Optimistically apply a direct command onto a local twin pin. */
export function applyLocalCommandOptimistic(
  pins: AitherGeoPin[],
  handle: string,
  command: AitherActiveCommand,
): AitherGeoPin[] {
  const cleanHandle = sanitizeHandle(handle);
  if (!cleanHandle) return pins;
  const activeCmd: AitherActiveCommand = { ...command, status: 'active' };
  return pins.map((pin) =>
    pin.handle === cleanHandle
      ? {
          ...pin,
          active_command: activeCmd,
          command_history: pushCommandHistory(pin.command_history, activeCmd),
          action: 'en-route',
          status_line: `Heading to ${command.target_label || command.instruction}`,
          exploring: true,
        }
      : pin,
  );
}

/** Optimistically cancel an active command on a local twin pin. */
export function applyLocalCancelCommandOptimistic(
  pins: AitherGeoPin[],
  handle: string,
): AitherGeoPin[] {
  const cleanHandle = sanitizeHandle(handle);
  if (!cleanHandle) return pins;
  return pins.map((pin) => {
    if (pin.handle !== cleanHandle) return pin;
    const archived: AitherActiveCommand | null = pin.active_command
      ? { ...pin.active_command, status: 'cancelled' }
      : null;
    return {
      ...pin,
      active_command: null,
      command_history: pushCommandHistory(pin.command_history, archived),
      action: 'exploring',
      status_line: 'Mission cancelled — resuming free exploration',
    };
  });
}

/** Merge live `twin.dialogue` SSE peer exchanges onto speaker & listener pins. */
export function applyTwinDialogueUpdate(pins: AitherGeoPin[], rawEvent: unknown): AitherGeoPin[] {
  if (!rawEvent || typeof rawEvent !== 'object') return pins;
  const obj = rawEvent as Record<string, unknown>;
  const fromHandle = sanitizeHandle(obj.from_handle ?? obj.handle ?? obj.speaker);
  const toHandle = sanitizeHandle(obj.to_handle ?? obj.peer ?? obj.target);
  const line = sanitizeAitherText(obj.line ?? obj.spoken_line ?? obj.message, 220);
  if (!fromHandle || !line) return pins;

  const dialogue: AitherTwinDialogue = {
    from_handle: fromHandle,
    to_handle: toHandle || 'peer',
    line,
    thought: sanitizeAitherText(obj.thought, 180) || undefined,
    ts: typeof obj.ts === 'string' ? sanitizeAitherText(obj.ts, 48) : new Date().toISOString(),
  };

  let changed = false;
  const next = pins.map((pin) => {
    if (pin.handle !== fromHandle) return pin;
    changed = true;
    return {
      ...pin,
      last_dialogue: dialogue,
      spoken_line: line,
      thought: dialogue.thought || pin.thought,
      status_line: toHandle ? `@${fromHandle} → @${toHandle}: ${line}` : line,
      exploring: true,
    };
  });
  return changed ? next : pins;
}

/** Smoothly interpolate a twin's `(lat, lng, heading)` between SSE poses (shortest-arc angle). */
export function interpolatePinPose(
  from: { lat: number; lng: number; heading?: number | null },
  to: { lat: number; lng: number; heading?: number | null },
  alpha: number,
): { lat: number; lng: number; heading: number | null } {
  const t = Math.max(0, Math.min(1, alpha));
  const lat = from.lat + (to.lat - from.lat) * t;
  const lng = from.lng + (to.lng - from.lng) * t;
  let heading: number | null = to.heading ?? from.heading ?? null;
  if (typeof from.heading === 'number' && typeof to.heading === 'number') {
    let delta = ((to.heading - from.heading + 540) % 360) - 180;
    if (delta < -180) delta += 360;
    heading = (((from.heading + delta * t) % 360) + 360) % 360;
  }
  return { lat, lng, heading };
}

export type AitherExploreRole = 'owner' | 'member' | 'spectator';

export interface AitherExploreSession {
  authenticated: boolean;
  role: AitherExploreRole;
  userId: string | null;
  username: string | null;
  aionynProfileUrl: string | null;
  controllableHandles: string[];
  canControlConstellation: boolean;
  loginUrl: string;
  loaded: boolean;
}

export interface AitherExploreSessionController extends AitherExploreSession {
  canControl: (handle: string) => boolean;
  canControlAny: boolean;
}

const CONSTELLATION_HANDLES = new Set([
  'aither',
  'demiurge',
  'lyra',
  'atlas',
  'hera',
  'vera',
  'david',
  'openaw',
  'aionyn',
  'wesyn',
  'eusyra',
]);

export function buildExploreSessionController(
  session: AitherExploreSession,
): AitherExploreSessionController {
  const handleSet = new Set(session.controllableHandles.map((h) => h.toLowerCase()));
  const canControl = (handle: string): boolean => {
    if (!session.authenticated || session.role === 'spectator') return false;
    const clean = sanitizeHandle(handle);
    if (!clean) return false;
    if (session.role === 'owner' || session.canControlConstellation) {
      return CONSTELLATION_HANDLES.has(clean) || handleSet.has(clean);
    }
    return handleSet.has(clean);
  };
  const canControlAny =
    session.authenticated &&
    session.role !== 'spectator' &&
    (session.role === 'owner' ||
      session.canControlConstellation ||
      session.controllableHandles.length > 0);
  return { ...session, canControl, canControlAny };
}

export const DEFAULT_EXPLORE_SESSION: AitherExploreSessionController =
  buildExploreSessionController({
    authenticated: false,
    role: 'spectator',
    userId: null,
    username: null,
    aionynProfileUrl: null,
    controllableHandles: [],
    canControlConstellation: false,
    loginUrl: AITHER_APP_LOGIN_URL,
    loaded: false,
  });

export function sanitizeExploreSession(raw: unknown): AitherExploreSessionController {
  if (!raw || typeof raw !== 'object') {
    return buildExploreSessionController({ ...DEFAULT_EXPLORE_SESSION, loaded: true });
  }
  const r = raw as Record<string, unknown>;
  const authenticated = Boolean(r.authenticated);
  const rawRole = sanitizeAitherText(r.role, 24).toLowerCase();
  const role: AitherExploreRole = !authenticated
    ? 'spectator'
    : rawRole === 'owner'
      ? 'owner'
      : rawRole === 'member'
        ? 'member'
        : 'spectator';
  const rawHandles = Array.isArray(r.controllable_handles) ? r.controllable_handles : [];
  const controllableHandles = Array.from(
    new Set(
      rawHandles
        .map((h) => sanitizeHandle(h))
        .filter((h): h is string => Boolean(h)),
    ),
  );
  const canControlConstellation =
    authenticated && (role === 'owner' || Boolean(r.can_control_constellation));
  const rawLogin = typeof r.login_url === 'string' ? r.login_url.trim() : '';
  let loginUrl = AITHER_APP_LOGIN_URL;
  if (rawLogin) {
    try {
      const u = new URL(rawLogin);
      if (u.protocol === 'https:' || u.protocol === 'http:') loginUrl = u.toString();
    } catch {
      /* keep default */
    }
  }
  const rawAionyn = typeof r.aionyn_profile_url === 'string' ? r.aionyn_profile_url.trim() : '';
  let aionynProfileUrl: string | null = null;
  if (rawAionyn) {
    try {
      const u = new URL(rawAionyn);
      if (u.protocol === 'https:' || u.protocol === 'http:') aionynProfileUrl = u.toString();
    } catch {
      /* ignore */
    }
  }
  return buildExploreSessionController({
    authenticated,
    role,
    userId: sanitizeAitherText(r.user_id, 80) || null,
    username: sanitizeAitherText(r.username, 64) || null,
    aionynProfileUrl,
    controllableHandles,
    canControlConstellation,
    loginUrl,
    loaded: true,
  });
}

let cachedExploreSession: AitherExploreSessionController = DEFAULT_EXPLORE_SESSION;

export function getCachedExploreSession(): AitherExploreSessionController {
  return cachedExploreSession;
}

export function setCachedExploreSession(next: AitherExploreSessionController): void {
  cachedExploreSession = next;
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent<AitherExploreSessionController>(AITHER_EXPLORE_SESSION_EVENT, {
        detail: next,
      }),
    );
  }
}

/** Cancel an active mission via fail-closed same-origin `DELETE /api/aither-explore/{handle}/command`. */
export async function cancelTwinCommand(
  handle: string,
): Promise<{ ok: boolean; status?: number; error?: string }> {
  const cleanHandle = sanitizeHandle(handle);
  if (!cleanHandle) return { ok: false, error: 'Invalid twin handle' };
  const url = `${AITHER_EXPLORE_BASE_URL}/${encodeURIComponent(cleanHandle)}/command`;
  try {
    const res = await fetch(url, {
      method: 'DELETE',
      credentials: 'include',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return { ok: false, status: res.status, error: `Cancel HTTP ${res.status}` };
    return { ok: true, status: res.status };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Cancel network error' };
  }
}

/** Convert active moving/dropped twin breadcrumb trails into a GeoJSON LineString collection. */
export function pinsToTrailsGeoJSON(
  pins: AitherGeoPin[],
): GeoJSON.FeatureCollection<GeoJSON.LineString> {
  const features: GeoJSON.Feature<GeoJSON.LineString>[] = [];
  for (const pin of pins) {
    if (!pin.trail || pin.trail.length < 2) continue;
    features.push({
      type: 'Feature',
      geometry: {
        type: 'LineString',
        coordinates: pin.trail,
      },
      properties: {
        id: `${pin.id}-trail`,
        handle: pin.handle,
        district: pin.district,
        district_color: districtColor(pin.district),
      },
    });
  }
  return { type: 'FeatureCollection', features };
}

/** Convert active twin natural-language command routes into dashed MapLibre LineStrings. */
export function pinsToCommandRoutesGeoJSON(
  pins: AitherGeoPin[],
): GeoJSON.FeatureCollection<GeoJSON.LineString> {
  const features: GeoJSON.Feature<GeoJSON.LineString>[] = [];
  for (const pin of pins) {
    const cmd = pin.active_command;
    if (!cmd || cmd.target_lat === null || cmd.target_lng === null) continue;
    features.push({
      type: 'Feature',
      geometry: {
        type: 'LineString',
        coordinates: [
          [pin.lng, pin.lat],
          [cmd.target_lng, cmd.target_lat],
        ],
      },
      properties: {
        id: `${pin.id}-cmd-route`,
        handle: pin.handle,
        command_id: cmd.command_id,
        target_label: cmd.target_label,
        district_color: districtColor(pin.district),
      },
    });
  }
  return { type: 'FeatureCollection', features };
}

/** Convert active command destinations into GeoJSON Points for destination target markers. */
export function pinsToCommandTargetsGeoJSON(
  pins: AitherGeoPin[],
): GeoJSON.FeatureCollection<GeoJSON.Point> {
  const features: GeoJSON.Feature<GeoJSON.Point>[] = [];
  for (const pin of pins) {
    const cmd = pin.active_command;
    if (!cmd || cmd.target_lat === null || cmd.target_lng === null) continue;
    features.push({
      type: 'Feature',
      geometry: {
        type: 'Point',
        coordinates: [cmd.target_lng, cmd.target_lat],
      },
      properties: {
        id: `${pin.id}-cmd-target`,
        handle: pin.handle,
        target_label: cmd.target_label,
        instruction: cmd.instruction,
        district_color: districtColor(pin.district),
      },
    });
  }
  return { type: 'FeatureCollection', features };
}

export interface SendTwinCommandResult {
  ok: boolean;
  command: AitherActiveCommand | null;
  persisted: boolean;
  error?: string;
}

/**
 * Send a direct natural-language exploration command (or map click waypoint) to a twin
 * via Genesis `POST https://api.aitherium.com/api/town/explore/{handle}/command`.
 */
export async function sendTwinCommand(params: {
  handle: string;
  instruction: string;
  target_lat?: number | null;
  target_lng?: number | null;
  target_label?: string;
}): Promise<SendTwinCommandResult> {
  const handle = sanitizeHandle(params.handle);
  const instruction = sanitizeAitherText(params.instruction, 200);
  if (!handle || !instruction) {
    return { ok: false, command: null, persisted: false, error: 'Missing twin handle or instruction' };
  }

  const targetLat = finiteCoord(params.target_lat, -90, 90);
  const targetLng = finiteCoord(params.target_lng, -180, 180);
  const targetLabel = sanitizeAitherText(params.target_label, 96) || instruction;
  const fallbackCmd: AitherActiveCommand = {
    command_id: `cmd-${Date.now().toString(36)}`,
    instruction,
    target_lat: targetLat !== null && targetLng !== null ? targetLat : null,
    target_lng: targetLat !== null && targetLng !== null ? targetLng : null,
    target_label: targetLabel,
    ts: new Date().toISOString(),
  };

  const url = `${AITHER_EXPLORE_BASE_URL}/${encodeURIComponent(handle)}/command`;
  try {
    const res = await fetch(url, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        instruction,
        ...(targetLat !== null && targetLng !== null
          ? {
              target_lat: Number(targetLat.toFixed(6)),
              target_lng: Number(targetLng.toFixed(6)),
            }
          : {}),
        ...(params.target_label ? { target_label: targetLabel } : {}),
      }),
    });
    if (!res.ok) {
      const errBody = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      const detail = typeof errBody.detail === 'string' ? errBody.detail : `Command HTTP ${res.status}`;
      return {
        ok: false,
        command: null,
        persisted: false,
        error: detail,
      };
    }
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    const parsed =
      sanitizeActiveCommand(body.active_command ?? body.command ?? body) ?? fallbackCmd;
    return { ok: true, command: parsed, persisted: true };
  } catch (err) {
    return {
      ok: false,
      command: null,
      persisted: false,
      error: err instanceof Error ? err.message : 'Command network error',
    };
  }
}

export interface DropTwinResult {
  ok: boolean;
  pin: AitherGeoPin;
  townUrl: string;
  persisted: boolean;
  error?: string;
}

/**
 * Drop an allowlisted twin at any (lat, lng) on Earth via Genesis `POST /api/town/explore/drop`.
 * Returns the live updated pin + canonical DarkMatter 3D World URL (`explore=1`).
 */
export async function dropTwinAtLocation(params: {
  handle: string;
  lat: number;
  lng: number;
  city?: string;
  district?: string;
  elevation_m?: number | null;
  slope_deg?: number | null;
  nearby_cctv?: AitherNearbyCctv[];
  nearby_pois?: AitherNearbyPoi[];
  returnOrigin?: string;
}): Promise<DropTwinResult> {
  const handle = sanitizeHandle(params.handle) || 'aither';
  const spec = DROPPABLE_TWINS.find((d) => d.handle === handle);
  const district = params.district || spec?.district || 'civic';
  const fallbackCity =
    sanitizeAitherText(params.city, 80) || `${params.lat.toFixed(4)}, ${params.lng.toFixed(4)}`;

  const fallbackPin: AitherGeoPin = {
    id: `twin:${handle}`,
    handle,
    name: spec?.name || handle,
    kind: 'twin',
    district,
    lat: params.lat,
    lng: params.lng,
    city: fallbackCity,
    mood: 'curious',
    stage: 'live',
    form: spec?.form || 'explorer',
    status_line: `Dropped at ${fallbackCity} — exploring real terrain`,
    space_url: `/spaces/view/?h=${encodeURIComponent(handle)}`,
    relay_channel: `#space-${handle}`,
    darkmatter_url: '',
    district_alert: 'nominal',
    elevation_m: params.elevation_m ?? null,
    slope_deg: params.slope_deg ?? null,
    nearby_cctv: params.nearby_cctv?.length ? params.nearby_cctv : undefined,
    nearby_pois: params.nearby_pois?.length ? params.nearby_pois : undefined,
    heading: 0,
    speed: 0,
    action: 'exploring',
    trail: [[params.lng, params.lat]],
    exploring: true,
  };
  fallbackPin.darkmatter_url = buildDarkMatterWorldUrl(fallbackPin, {
    explore: true,
    returnOrigin: params.returnOrigin,
  });

  try {
    const res = await fetch(AITHER_EXPLORE_DROP_URL, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        handle,
        lat: Number(params.lat.toFixed(6)),
        lng: Number(params.lng.toFixed(6)),
        city: params.city || undefined,
        district,
        explore: true,
      }),
    });
    if (!res.ok) {
      const errBody = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      const detail = typeof errBody.detail === 'string' ? errBody.detail : `Drop endpoint HTTP ${res.status}`;
      return {
        ok: false,
        pin: fallbackPin,
        townUrl: fallbackPin.darkmatter_url,
        persisted: false,
        error: detail,
      };
    }
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    const rawTwin =
      (body.twin && typeof body.twin === 'object' ? body.twin : null) ??
      (body.pin && typeof body.pin === 'object' ? body.pin : null) ??
      (typeof body.handle === 'string' ? body : null);
    const parsedTwin = sanitizeAitherGeoPinRecord(rawTwin);
    const mergedPin: AitherGeoPin = parsedTwin
      ? {
          ...fallbackPin,
          ...parsedTwin,
          elevation_m: parsedTwin.elevation_m ?? fallbackPin.elevation_m,
          slope_deg: parsedTwin.slope_deg ?? fallbackPin.slope_deg,
          nearby_cctv: parsedTwin.nearby_cctv?.length
            ? parsedTwin.nearby_cctv
            : fallbackPin.nearby_cctv,
          nearby_pois: parsedTwin.nearby_pois?.length
            ? parsedTwin.nearby_pois
            : fallbackPin.nearby_pois,
          trail:
            parsedTwin.trail && parsedTwin.trail.length
              ? parsedTwin.trail
              : [[parsedTwin.lng, parsedTwin.lat]],
          exploring: true,
        }
      : fallbackPin;
    const rawTownUrl =
      typeof body.town_url === 'string'
        ? body.town_url
        : typeof body.darkmatter_url === 'string'
          ? body.darkmatter_url
          : mergedPin.darkmatter_url;
    const townUrl = buildDarkMatterWorldUrl(
      {
        ...mergedPin,
        darkmatter_url: rawTownUrl,
      },
      { explore: true, returnOrigin: params.returnOrigin },
    );
    mergedPin.darkmatter_url = townUrl;
    return { ok: true, pin: mergedPin, townUrl, persisted: true };
  } catch (err) {
    return {
      ok: false,
      pin: fallbackPin,
      townUrl: fallbackPin.darkmatter_url,
      persisted: false,
      error: err instanceof Error ? err.message : 'Drop network error',
    };
  }
}

/** Notify mounted MapLibre pin hooks about an optimistic local drop. */
export function emitAitherTwinDropped(pin: AitherGeoPin): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent<AitherGeoPin>(AITHER_TWIN_DROPPED_EVENT, { detail: pin }));
  }
}

/** Compact initials crest for map marker badges (2 chars max). */
export function pinMonogram(pin: Pick<AitherGeoPin, 'name' | 'handle'>): string {
  const source = (pin.name || pin.handle || '?').trim();
  const parts = source.split(/[\s_-]+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

// ─── Lightweight count store for WorldviewLeftPanel badge ────────────────────

export const AITHER_GEO_PINS_COUNT_EVENT = 'sb:aither-geo-pins-count';

let cachedPinCount: number | null = null;

export function getAitherGeoPinsCount(): number | null {
  return cachedPinCount;
}

export function setAitherGeoPinsCount(count: number | null): void {
  if (cachedPinCount === count) return;
  cachedPinCount = count;
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(AITHER_GEO_PINS_COUNT_EVENT, { detail: count }));
  }
}
