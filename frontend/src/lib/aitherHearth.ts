/**
 * Aither Hearth 3D Spatial & Indoor RF Presence helpers and fail-closed proxy allowlist.
 *
 * Hard CP002 security invariants:
 *  - Home floorplans, Nest Wifi 802.11mc RTT anchors, live indoor devices, and room presence
 *    are STRICTLY owner-only — never fetched for anonymous visitors and never persisted to
 *    localStorage or public caches.
 *  - All mutating/read calls go through same-origin `/api/aither-hearth/*` with
 *    `Cache-Control: no-store, private, max-age=0`.
 */

import { sanitizeAitherText } from '@/lib/aitherGeoPins';

export const AITHER_HEARTH_UPSTREAM_BASE = 'https://api.aitherium.com/api/hearth/spatial';
export const AITHER_HEARTH_IOT_UPSTREAM_BASE = 'https://api.aitherium.com/api/hearth/iot';
export const AITHER_HEARTH_PROXY_BASE = '/api/aither-hearth';
export const AITHER_HEARTH_3D_BASE = 'https://town.aitherium.com/';
export const AITHER_HEARTH_OPEN_PIP_EVENT = 'sb:aither-hearth-open-pip';

export type HearthProxyMethod = 'GET' | 'PUT' | 'POST' | 'DELETE';
export type HearthProxyGroup = 'spatial' | 'iot';

const IOT_DEVICE_ID_RE = /^[a-zA-Z0-9._-]{2,64}$/;

export type HearthProxyResolution =
  | {
      ok: true;
      upstreamGroup: HearthProxyGroup;
      upstreamPath: string;
      method: HearthProxyMethod;
    }
  | { ok: false; status: number; detail: string };

/** Strict path + verb allowlist for `/api/aither-hearth/[...path]` (spatial + IoT quarantine). */
export function resolveAitherHearthProxyRequest(
  method: string,
  segments: string[] | undefined,
): HearthProxyResolution {
  const upper = method.toUpperCase();
  const parts = (segments ?? []).map((s) => s.trim()).filter(Boolean);

  if (parts.length === 1 && parts[0] === 'floorplan') {
    if (upper === 'GET' || upper === 'PUT' || upper === 'DELETE') {
      return { ok: true, upstreamGroup: 'spatial', upstreamPath: '/floorplan', method: upper };
    }
    return { ok: false, status: 405, detail: 'Method not allowed' };
  }

  if (parts.length === 1 && parts[0] === 'starter-layout') {
    if (upper === 'POST') {
      return { ok: true, upstreamGroup: 'spatial', upstreamPath: '/starter-layout', method: 'POST' };
    }
    return { ok: false, status: 405, detail: 'Method not allowed' };
  }

  if (parts.length === 2 && parts[0] === 'scan' && parts[1] === 'sample') {
    if (upper === 'POST') {
      return { ok: true, upstreamGroup: 'spatial', upstreamPath: '/scan/sample', method: 'POST' };
    }
    return { ok: false, status: 405, detail: 'Method not allowed' };
  }

  if (parts.length === 2 && parts[0] === 'presence' && parts[1] === 'tick') {
    if (upper === 'POST') {
      return { ok: true, upstreamGroup: 'spatial', upstreamPath: '/presence/tick', method: 'POST' };
    }
    return { ok: false, status: 405, detail: 'Method not allowed' };
  }

  if (parts.length === 1 && parts[0] === 'lan-presence') {
    if (upper === 'POST') {
      return { ok: true, upstreamGroup: 'spatial', upstreamPath: '/lan-presence', method: 'POST' };
    }
    return { ok: false, status: 405, detail: 'Method not allowed' };
  }

  if (parts.length === 2 && parts[0] === 'csi' && parts[1] === 'frame') {
    if (upper === 'POST') {
      return { ok: true, upstreamGroup: 'spatial', upstreamPath: '/csi/frame', method: 'POST' };
    }
    return { ok: false, status: 405, detail: 'Method not allowed' };
  }

  // ── IoT Auto-Discovery & AitherMesh VLAN Quarantine routes ────────────────
  if (parts[0] === 'iot') {
    if (parts.length === 2 && parts[1] === 'devices') {
      if (upper === 'GET') {
        return { ok: true, upstreamGroup: 'iot', upstreamPath: '/devices', method: 'GET' };
      }
      return { ok: false, status: 405, detail: 'Method not allowed' };
    }

    if (parts.length === 2 && parts[1] === 'scan') {
      if (upper === 'POST') {
        return { ok: true, upstreamGroup: 'iot', upstreamPath: '/scan', method: 'POST' };
      }
      return { ok: false, status: 405, detail: 'Method not allowed' };
    }

    if (parts.length === 2 && parts[1] === 'policy') {
      if (upper === 'GET' || upper === 'PUT') {
        return { ok: true, upstreamGroup: 'iot', upstreamPath: '/policy', method: upper };
      }
      return { ok: false, status: 405, detail: 'Method not allowed' };
    }

    if (
      parts.length === 4 &&
      parts[1] === 'devices' &&
      (parts[3] === 'quarantine' || parts[3] === 'trust')
    ) {
      if (upper !== 'POST') {
        return { ok: false, status: 405, detail: 'Method not allowed' };
      }
      const deviceId = parts[2];
      if (!IOT_DEVICE_ID_RE.test(deviceId) || deviceId.includes('..')) {
        return { ok: false, status: 400, detail: 'Invalid IoT device ID' };
      }
      return {
        ok: true,
        upstreamGroup: 'iot',
        upstreamPath: `/devices/${encodeURIComponent(deviceId)}/${parts[3]}`,
        method: 'POST',
      };
    }
  }

  return { ok: false, status: 404, detail: 'Unknown Aither Hearth route' };
}

export interface HearthSpatialSummary {
  homeName: string;
  roomCount: number;
  apAnchorCount: number;
  rttAnchorCount: number;
  liveDeviceCount: number;
  activeRoom: string | null;
  sampleCount: number;
  updatedAt: string | null;
}

function nonNegInt(v: unknown, fallback = 0): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  if (!Number.isFinite(n) || n < 0) return fallback;
  return Math.floor(n);
}

/**
 * Extract compact, sanitized Hearth 3D Spatial status metrics from Genesis
 * `GET /api/hearth/spatial/floorplan`. Returns null if payload is invalid.
 */
export function extractHearthSpatialSummary(raw: unknown): HearthSpatialSummary | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const rooms = Array.isArray(obj.rooms) ? obj.rooms : [];
  const apAnchors = Array.isArray(obj.ap_anchors) ? obj.ap_anchors : [];
  const liveDevices = Array.isArray(obj.live_devices) ? obj.live_devices : [];

  const rttFromAnchors = apAnchors.filter(
    (ap) => ap && typeof ap === 'object' && Boolean((ap as Record<string, unknown>).supports_rtt),
  ).length;
  const rttAnchorCount =
    obj.rtt_anchor_count !== undefined
      ? nonNegInt(obj.rtt_anchor_count, rttFromAnchors)
      : rttFromAnchors;

  let activeRoom: string | null = null;
  if (obj.aither_indoor && typeof obj.aither_indoor === 'object') {
    const indoor = obj.aither_indoor as Record<string, unknown>;
    const candidate = sanitizeAitherText(indoor.room_name ?? indoor.room, 64);
    if (candidate) activeRoom = candidate;
  }
  if (!activeRoom) {
    for (const dev of liveDevices) {
      if (!dev || typeof dev !== 'object') continue;
      const candidate = sanitizeAitherText((dev as Record<string, unknown>).room_name, 64);
      if (candidate) {
        activeRoom = candidate;
        break;
      }
    }
  }

  return {
    homeName: sanitizeAitherText(obj.home_name, 64) || 'Aither Hearth',
    roomCount: rooms.length,
    apAnchorCount: apAnchors.length,
    rttAnchorCount,
    liveDeviceCount: liveDevices.length,
    activeRoom,
    sampleCount: nonNegInt(obj.sample_count, 0),
    updatedAt: typeof obj.updated_at === 'string' ? obj.updated_at : null,
  };
}

/** Build canonical DarkMatter 3D Hearth Interior URL (`https://town.aitherium.com/?mode=hearth`). */
export function buildHearth3DUrl(options?: { embed?: boolean; returnOrigin?: string }): string {
  const url = new URL(AITHER_HEARTH_3D_BASE);
  url.searchParams.set('mode', 'hearth');
  if (options?.embed) {
    url.searchParams.set('embed', '1');
  }
  if (options?.returnOrigin) {
    try {
      const parsed = new URL(options.returnOrigin);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        url.searchParams.set('return', `${parsed.origin}/`);
      }
    } catch {
      /* ignore invalid origin */
    }
  }
  return url.toString();
}

export interface HearthIotDevice {
  device_id: string;
  label: string;
  vendor: string;
  device_class: string;
  risk_level: 'high' | 'medium' | 'low';
  status: 'quarantined' | 'trusted' | 'unisolated' | 'unknown';
  vlan_id: number | null;
}

export interface HearthIotInventory {
  iotVlanId: number;
  iotVlanName: string;
  adapter: string;
  total: number;
  quarantined: number;
  trusted: number;
  unisolated: number;
  devices: HearthIotDevice[];
}

/** Extract sanitized Hearth IoT VLAN Shield summary & device list from Genesis `/api/hearth/iot/*`. */
export function extractHearthIotInventory(raw: unknown): HearthIotInventory | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const summary =
    obj.summary && typeof obj.summary === 'object'
      ? (obj.summary as Record<string, unknown>)
      : {};
  const policy =
    obj.policy && typeof obj.policy === 'object' ? (obj.policy as Record<string, unknown>) : {};
  const rawDevices = Array.isArray(obj.devices) ? obj.devices : [];

  const devices: HearthIotDevice[] = [];
  for (const item of rawDevices) {
    if (!item || typeof item !== 'object') continue;
    const d = item as Record<string, unknown>;
    const deviceId = sanitizeAitherText(d.device_id ?? d.id, 64);
    if (!deviceId || !IOT_DEVICE_ID_RE.test(deviceId)) continue;
    const rawStatus = sanitizeAitherText(d.status ?? d.quarantine_status, 24).toLowerCase();
    const status: HearthIotDevice['status'] =
      rawStatus === 'quarantined'
        ? 'quarantined'
        : rawStatus === 'trusted'
          ? 'trusted'
          : rawStatus === 'unisolated' || rawStatus === 'discovered' || rawStatus === 'active'
            ? 'unisolated'
            : 'unknown';
    const rawRisk = sanitizeAitherText(d.risk_level, 16).toLowerCase();
    const risk_level: HearthIotDevice['risk_level'] =
      rawRisk === 'high' ? 'high' : rawRisk === 'low' ? 'low' : 'medium';
    devices.push({
      device_id: deviceId,
      label: sanitizeAitherText(d.label ?? d.name ?? deviceId, 64) || deviceId,
      vendor: sanitizeAitherText(d.vendor ?? d.oui_vendor, 48) || 'Unknown',
      device_class: sanitizeAitherText(d.device_class ?? d.kind, 32) || 'unknown',
      risk_level,
      status,
      vlan_id:
        typeof d.vlan_id === 'number' && Number.isFinite(d.vlan_id) ? Math.floor(d.vlan_id) : null,
    });
  }

  const quarantinedCount = devices.filter((d) => d.status === 'quarantined').length;
  const trustedCount = devices.filter((d) => d.status === 'trusted').length;
  const unisolatedCount = devices.filter(
    (d) => d.status !== 'quarantined' && d.status !== 'trusted',
  ).length;

  return {
    iotVlanId: nonNegInt(summary.iot_vlan_id ?? policy.iot_vlan_id, 30) || 30,
    iotVlanName: sanitizeAitherText(policy.iot_vlan_name, 48) || 'Aither-IoT',
    adapter: sanitizeAitherText(summary.adapter ?? policy.adapter, 48) || 'awwall',
    total: summary.total !== undefined ? nonNegInt(summary.total, devices.length) : devices.length,
    quarantined:
      summary.quarantined !== undefined
        ? nonNegInt(summary.quarantined, quarantinedCount)
        : quarantinedCount,
    trusted:
      summary.trusted !== undefined ? nonNegInt(summary.trusted, trustedCount) : trustedCount,
    unisolated:
      summary.unisolated !== undefined
        ? nonNegInt(summary.unisolated, unisolatedCount)
        : unisolatedCount,
    devices,
  };
}

/** Notify mounted MaplibreViewer to open the docked DarkMatter 3D Hearth Interior PiP. */
export function emitOpenHearthPip(summary?: HearthSpatialSummary | null): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent<{ summary: HearthSpatialSummary | null }>(AITHER_HEARTH_OPEN_PIP_EVENT, {
        detail: { summary: summary ?? null },
      }),
    );
  }
}
