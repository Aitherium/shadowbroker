/**
 * Aither Twins & Spaces native geospatial layer for ShadowBroker's MapLibre canvas.
 *
 * Consumes:
 *   - GET https://api.aitherium.com/api/town/geo-pins   (CP002-safe public city/hub anchors)
 *   - SSE https://api.aitherium.com/api/town/stream     (live twin.presence + world_pulse)
 *
 * Every string is sanitized before hitting MapLibre labels or React DOM, every URL is
 * restricted to http(s), and DarkMatter 3D World deep links always target the real
 * PG-isolated DarkMatter engine at https://town.aitherium.com/ (never live.agentvs.ai).
 */

export const AITHER_GEO_PINS_URL =
  process.env.NEXT_PUBLIC_AITHER_GEO_PINS_URL || 'https://api.aitherium.com/api/town/geo-pins';

export const AITHER_TOWN_STREAM_URL =
  process.env.NEXT_PUBLIC_AITHER_TOWN_STREAM_URL || 'https://api.aitherium.com/api/town/stream';

export const AITHER_DARKMATTER_TOWN_BASE =
  process.env.NEXT_PUBLIC_DARKMATTER_TOWN_URL || 'https://town.aitherium.com/';

export const AITHER_APP_ORIGIN = 'https://app.aitherium.com';
export const AITHER_SHADOWBROKER_ORIGIN = 'https://shadowbroker.aitherium.com';
export const AITHER_GEO_PIN_ENTITY_TYPE = 'aither_geo_pin' as const;

export type AitherPinKind = 'twin' | 'space';
export type AitherDistrictId = 'civic' | 'cyber' | 'airspace' | 'maritime' | 'commons';
export type AitherAlertLevel = 'nominal' | 'advisory' | 'elevated' | 'critical';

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

function normalizeAlertLevel(v: unknown): AitherAlertLevel {
  const s = typeof v === 'string' ? v.trim().toLowerCase() : '';
  return ALERT_LEVELS.has(s as AitherAlertLevel) ? (s as AitherAlertLevel) : 'nominal';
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
    lat: String(Number(pin.lat.toFixed(4))),
    lng: String(Number(pin.lng.toFixed(4))),
    zoom: '9',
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
  options?: { returnOrigin?: string; baseUrl?: string },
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
  url.searchParams.set('lat', String(Number(pin.lat.toFixed(4))));
  url.searchParams.set('lng', String(Number(pin.lng.toFixed(4))));
  if (pin.city) url.searchParams.set('city', pin.city);
  if (pin.district) url.searchParams.set('district', pin.district);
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

/** Validate and sanitize `GET /api/town/geo-pins` response payload. */
export function sanitizeAitherGeoPinsPayload(raw: unknown): AitherGeoPinsPayload {
  if (!raw || typeof raw !== 'object') return { pins: [], updatedAt: null };
  const obj = raw as Record<string, unknown>;
  const rawPins = Array.isArray(obj.pins) ? obj.pins : [];
  const seen = new Set<string>();
  const pins: AitherGeoPin[] = [];

  for (const entry of rawPins) {
    if (!entry || typeof entry !== 'object') continue;
    const r = entry as Record<string, unknown>;
    const lat = finiteCoord(r.lat, -90, 90);
    const lng = finiteCoord(r.lng, -180, 180);
    if (lat === null || lng === null) continue;

    const handle = sanitizeHandle(r.handle || r.id);
    if (!handle) continue;

    const kind: AitherPinKind = r.kind === 'space' ? 'space' : 'twin';
    const id = sanitizeAitherText(r.id, 80) || `${kind}:${handle}`;
    if (seen.has(id)) continue;
    seen.add(id);

    const name = sanitizeAitherText(r.name, 64) || handle;
    const district = sanitizeAitherText(r.district, 32).toLowerCase() || 'civic';
    const city = sanitizeAitherText(r.city, 80);
    const mood = sanitizeAitherText(r.mood, 32).toLowerCase() || (kind === 'space' ? 'active' : 'content');
    const stage = sanitizeAitherText(r.stage, 32).toLowerCase() || 'live';
    const form = sanitizeAitherText(r.form, 48).toLowerCase() || (kind === 'space' ? 'hub' : 'twin');
    const statusLine = sanitizeAitherText(r.status_line, 180);
    const rawSpaceUrl = typeof r.space_url === 'string' ? r.space_url.trim() : '';
    const relayChannel = sanitizeAitherText(r.relay_channel, 64) || `#space-${handle}`;
    const rawDarkmatter = typeof r.darkmatter_url === 'string' ? r.darkmatter_url.trim() : '';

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
    };
    pin.darkmatter_url = buildDarkMatterWorldUrl({ ...pin, darkmatter_url: rawDarkmatter });
    pins.push(pin);
  }

  const updatedAt = typeof obj.updatedAt === 'string' ? sanitizeAitherText(obj.updatedAt, 48) : null;
  return { pins, updatedAt };
}

/** Merge live `twin.presence` SSE updates into existing pins by handle. */
export function applyTwinPresenceUpdate(pins: AitherGeoPin[], rawEvent: unknown): AitherGeoPin[] {
  if (!pins.length || !rawEvent || typeof rawEvent !== 'object') return pins;
  const obj = rawEvent as Record<string, unknown>;
  const twins = Array.isArray(obj.twins) ? obj.twins : [];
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
  const next = pins.map((pin) => {
    const patch = byHandle.get(pin.handle);
    if (!patch) return pin;
    const mood = sanitizeAitherText(patch.mood, 32).toLowerCase() || pin.mood;
    const stage = sanitizeAitherText(patch.stage, 32).toLowerCase() || pin.stage;
    const form = sanitizeAitherText(patch.form, 48).toLowerCase() || pin.form;
    const district = sanitizeAitherText(patch.district, 32).toLowerCase() || pin.district;
    const statusLine = sanitizeAitherText(patch.status_line, 180) || pin.status_line;
    if (
      mood === pin.mood &&
      stage === pin.stage &&
      form === pin.form &&
      district === pin.district &&
      statusLine === pin.status_line
    ) {
      return pin;
    }
    changed = true;
    const updated: AitherGeoPin = {
      ...pin,
      mood,
      stage,
      form,
      district,
      status_line: statusLine,
    };
    updated.darkmatter_url = buildDarkMatterWorldUrl(updated);
    return updated;
  });

  return changed ? next : pins;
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
        lat: pin.lat,
        lng: pin.lng,
      },
    })),
  };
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
