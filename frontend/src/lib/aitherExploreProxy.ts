/**
 * Fail-closed allowlist & spectator fallback helpers for `/api/aither-explore/[...path]`.
 *
 * Strictly enforces:
 *   - GET    /api/aither-explore/session          -> Genesis GET    /api/town/explore/session (returns clean spectator JSON on anon/401)
 *   - POST   /api/aither-explore/drop             -> Genesis POST   /api/town/explore/drop (401 fail-closed without credentials)
 *   - POST   /api/aither-explore/{handle}/command -> Genesis POST   /api/town/explore/{handle}/command (401 fail-closed)
 *   - DELETE /api/aither-explore/{handle}/command -> Genesis DELETE /api/town/explore/{handle}/command (401 fail-closed)
 *   - Everything else -> 404 (or 405 for disallowed verb, 400 for invalid handle).
 */

export const AITHER_EXPLORE_UPSTREAM_BASE = 'https://api.aitherium.com/api/town/explore';
export const AITHER_LOGIN_URL = 'https://app.aitherium.com/login';

const HANDLE_RE = /^[a-z0-9][a-z0-9._-]{0,47}$/;

export interface SpectatorSessionPayload {
  authenticated: false;
  role: 'spectator';
  user_id: null;
  username: null;
  aionyn_profile_url: null;
  controllable_handles: string[];
  can_control_constellation: false;
  login_url: string;
}

export function buildSpectatorSessionPayload(): SpectatorSessionPayload {
  return {
    authenticated: false,
    role: 'spectator',
    user_id: null,
    username: null,
    aionyn_profile_url: null,
    controllable_handles: [],
    can_control_constellation: false,
    login_url: AITHER_LOGIN_URL,
  };
}

export type ExploreProxyResolution =
  | {
      ok: true;
      upstreamPath: string;
      method: 'GET' | 'POST' | 'DELETE';
      requiresAuth: boolean;
      isSession: boolean;
    }
  | { ok: false; status: number; detail: string };

export function resolveAitherExploreProxyRequest(
  method: string,
  segments: string[] | undefined,
): ExploreProxyResolution {
  const upper = method.toUpperCase();
  const parts = (segments ?? []).map((s) => s.trim()).filter(Boolean);

  if (parts.length === 1 && parts[0] === 'session') {
    if (upper !== 'GET') return { ok: false, status: 405, detail: 'Method not allowed' };
    return {
      ok: true,
      upstreamPath: '/session',
      method: 'GET',
      requiresAuth: false,
      isSession: true,
    };
  }

  if (parts.length === 1 && parts[0] === 'drop') {
    if (upper !== 'POST') return { ok: false, status: 405, detail: 'Method not allowed' };
    return {
      ok: true,
      upstreamPath: '/drop',
      method: 'POST',
      requiresAuth: true,
      isSession: false,
    };
  }

  if (parts.length === 2 && parts[1] === 'command') {
    if (upper !== 'POST' && upper !== 'DELETE') {
      return { ok: false, status: 405, detail: 'Method not allowed' };
    }
    const handle = parts[0].toLowerCase();
    if (!HANDLE_RE.test(handle)) {
      return { ok: false, status: 400, detail: 'Invalid twin handle' };
    }
    return {
      ok: true,
      upstreamPath: `/${encodeURIComponent(handle)}/command`,
      method: upper,
      requiresAuth: true,
      isSession: false,
    };
  }

  return { ok: false, status: 404, detail: 'Unknown Aither Explore route' };
}
