import crypto from 'crypto';
import type { NextRequest } from 'next/server';

export const DEFAULT_AITHER_IDENTITY_ME_URL = 'https://idp.aitherium.com/auth/me';
export const AITHER_AUTH_USER_AGENT = 'shadowbroker-frontend/1.0';

const SESSION_COOKIE_NAMES = [
  'aither_auth_token',
  'aitheros-token',
  'aither_session',
  'aionyn_session',
] as const;

const OPERATOR_ROLES = new Set([
  'admin',
  'super_admin',
  'superadmin',
  'platform_admin',
  'operator',
]);

const OPERATOR_SCOPE_BADGES = new Set(['veil:admin', 'platform:admin']);

const CACHE_TTL_MS = 60_000;
const MAX_CACHE_ENTRIES = 256;
const FETCH_TIMEOUT_MS = 4_000;

export interface AitherIdentityProfile {
  id?: string;
  sub?: string;
  username?: string;
  display_name?: string;
  email?: string;
  role?: string;
  roles?: string[];
  is_admin?: boolean;
  scope_badges?: string[];
  tenant_id?: string;
  user?: {
    id?: string;
    username?: string;
    display_name?: string;
    email?: string;
    role?: string;
    roles?: string[];
    is_admin?: boolean;
  };
}

export interface AitherOperatorResolution {
  authorized: boolean;
  authenticated: boolean;
  username: string;
  displayName: string;
  email: string;
  authMethod: 'cookie' | 'bearer' | 'loopback-dev' | 'none';
  reason: string;
  cached?: boolean;
}

interface CacheEntry {
  expiresAt: number;
  value: AitherOperatorResolution;
}

const operatorCache = new Map<string, CacheEntry>();

export function clearAitherOperatorCache(): void {
  operatorCache.clear();
}

export function getAitherOperatorCacheSize(): number {
  return operatorCache.size;
}

function getCacheEntry(key: string): AitherOperatorResolution | null {
  const entry = operatorCache.get(key);
  if (!entry) return null;
  if (Date.now() >= entry.expiresAt) {
    operatorCache.delete(key);
    return null;
  }
  // Refresh LRU recency
  operatorCache.delete(key);
  operatorCache.set(key, entry);
  return { ...entry.value, cached: true };
}

function setCacheEntry(key: string, value: AitherOperatorResolution): void {
  if (operatorCache.has(key)) {
    operatorCache.delete(key);
  } else if (operatorCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = operatorCache.keys().next().value;
    if (oldestKey !== undefined) {
      operatorCache.delete(oldestKey);
    }
  }
  operatorCache.set(key, {
    expiresAt: Date.now() + CACHE_TTL_MS,
    value: { ...value, cached: false },
  });
}

function hashCredential(input: string): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

function parseAllowlist(raw: string | undefined): Set<string> {
  if (!raw) return new Set();
  return new Set(
    raw
      .split(/[\s,;]+/)
      .map((entry) => entry.trim().toLowerCase())
      .filter(Boolean),
  );
}

function parseCookieHeader(cookieHeader: string | null): Map<string, string> {
  const out = new Map<string, string>();
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const name = part.slice(0, idx).trim();
    const rawVal = part.slice(idx + 1).trim();
    if (!name || !rawVal) continue;
    try {
      out.set(name, decodeURIComponent(rawVal));
    } catch {
      out.set(name, rawVal);
    }
  }
  return out;
}

function extractCredential(req: NextRequest): {
  authMethod: 'bearer' | 'cookie' | 'none';
  bearerToken: string;
  cookieHeader: string;
  cacheKeySeed: string;
} {
  const authHeader = (req.headers.get('authorization') || '').trim();
  if (/^bearer\s+\S+/i.test(authHeader)) {
    const token = authHeader.replace(/^bearer\s+/i, '').trim();
    return {
      authMethod: 'bearer',
      bearerToken: token,
      cookieHeader: '',
      cacheKeySeed: `bearer:${token}`,
    };
  }

  const rawCookieHeader = req.headers.get('cookie') || '';
  const parsedCookies = parseCookieHeader(rawCookieHeader);
  for (const name of SESSION_COOKIE_NAMES) {
    const fromNext = req.cookies?.get?.(name)?.value || '';
    const value = (fromNext || parsedCookies.get(name) || '').trim();
    if (value) {
      return {
        authMethod: 'cookie',
        bearerToken: name === 'aither_auth_token' || name === 'aitheros-token' ? value : '',
        cookieHeader: rawCookieHeader || `${name}=${encodeURIComponent(value)}`,
        cacheKeySeed: `cookie:${name}:${value}`,
      };
    }
  }

  return {
    authMethod: 'none',
    bearerToken: '',
    cookieHeader: '',
    cacheKeySeed: '',
  };
}

function isLoopbackHost(hostHeader: string | null): boolean {
  const raw = (hostHeader || '').trim().toLowerCase();
  if (!raw) return false;
  try {
    const hostname = new URL(`http://${raw}`).hostname.toLowerCase();
    return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1' || hostname === '[::1]';
  } catch {
    return false;
  }
}

function isLoopbackDevAllowed(req: NextRequest): boolean {
  const flag = String(process.env.AITHER_OPERATOR_LOOPBACK_DEV || '')
    .trim()
    .toLowerCase();
  if (!['1', 'true', 'yes', 'on'].includes(flag)) return false;

  const lanMode = ['1', 'true', 'yes', 'on'].includes(
    String(process.env.SHADOWBROKER_LAN_MODE || '')
      .trim()
      .toLowerCase(),
  );
  if (lanMode) return false;

  if (req.headers.get('cf-connecting-ip') || req.headers.get('cf-ray') || req.headers.get('x-forwarded-host')) {
    return false;
  }

  const xff = (req.headers.get('x-forwarded-for') || '').trim();
  if (xff) {
    const firstIp = xff.split(',')[0].trim();
    if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(firstIp)) {
      return false;
    }
  }

  if (!isLoopbackHost(req.headers.get('host'))) return false;

  const origin = req.headers.get('origin');
  if (origin) {
    try {
      const originUrl = new URL(origin);
      if (!isLoopbackHost(originUrl.host)) return false;
    } catch {
      return false;
    }
  }

  return true;
}

export function isAuthorizedOperatorProfile(
  profile: AitherIdentityProfile | null | undefined,
  allowlistRaw: string | undefined = process.env.AITHER_OPERATOR_ALLOWLIST,
): { authorized: boolean; username: string; displayName: string; email: string; reason: string } {
  if (!profile || typeof profile !== 'object') {
    return {
      authorized: false,
      username: '',
      displayName: '',
      email: '',
      reason: 'empty_profile',
    };
  }

  const nested = profile.user && typeof profile.user === 'object' ? profile.user : undefined;
  const username = String(
    profile.username || nested?.username || profile.email || nested?.email || profile.id || profile.sub || '',
  ).trim();
  const displayName = String(
    profile.display_name || nested?.display_name || username,
  ).trim();
  const email = String(profile.email || nested?.email || '').trim().toLowerCase();
  const usernameLower = username.toLowerCase();

  const allowlist = parseAllowlist(allowlistRaw);
  if (
    allowlist.size > 0 &&
    ((email && allowlist.has(email)) || (usernameLower && allowlist.has(usernameLower)))
  ) {
    return { authorized: true, username, displayName, email, reason: 'allowlist_match' };
  }

  if (profile.is_admin === true || nested?.is_admin === true) {
    return { authorized: true, username, displayName, email, reason: 'is_admin_flag' };
  }

  if (Array.isArray(profile.scope_badges)) {
    const hasBadge = profile.scope_badges.some(
      (b) => typeof b === 'string' && OPERATOR_SCOPE_BADGES.has(b.trim().toLowerCase()),
    );
    if (hasBadge) {
      return { authorized: true, username, displayName, email, reason: 'scope_badge' };
    }
  }

  const singleRoles = [profile.role, nested?.role]
    .filter((r): r is string => typeof r === 'string')
    .map((r) => r.trim().toLowerCase());
  const listRoles = [
    ...(Array.isArray(profile.roles) ? profile.roles : []),
    ...(Array.isArray(nested?.roles) ? nested.roles : []),
  ]
    .filter((r): r is string => typeof r === 'string')
    .map((r) => r.trim().toLowerCase());

  const allRoles = [...singleRoles, ...listRoles];
  if (allRoles.some((r) => OPERATOR_ROLES.has(r))) {
    return { authorized: true, username, displayName, email, reason: 'admin_role' };
  }

  const tenantId = typeof profile.tenant_id === 'string' ? profile.tenant_id.trim().toLowerCase() : '';
  if (tenantId === 'platform' && allRoles.includes('owner')) {
    return { authorized: true, username, displayName, email, reason: 'platform_owner' };
  }

  return {
    authorized: false,
    username,
    displayName,
    email,
    reason: 'not_an_operator',
  };
}

/**
 * Resolve whether an incoming NextRequest belongs to an authorized Aither operator.
 * Fails closed on any missing credential, IdP error, timeout, or non-operator role.
 */
export async function resolveAitherOperator(req: NextRequest): Promise<AitherOperatorResolution> {
  const credential = extractCredential(req);

  if (credential.authMethod === 'none') {
    if (isLoopbackDevAllowed(req)) {
      return {
        authorized: true,
        authenticated: true,
        username: 'local-dev',
        displayName: 'Local Dev Operator',
        email: '',
        authMethod: 'loopback-dev',
        reason: 'loopback_dev_mode',
      };
    }
    return {
      authorized: false,
      authenticated: false,
      username: '',
      displayName: '',
      email: '',
      authMethod: 'none',
      reason: 'no_credentials',
    };
  }

  const meUrl = (process.env.AITHER_IDENTITY_ME_URL || DEFAULT_AITHER_IDENTITY_ME_URL).trim();
  const allowlistRaw = process.env.AITHER_OPERATOR_ALLOWLIST || '';
  const cacheKey = hashCredential(`${meUrl}|${allowlistRaw}|${credential.cacheKeySeed}`);

  const cached = getCacheEntry(cacheKey);
  if (cached) {
    return cached;
  }

  const headers = new Headers({
    Accept: 'application/json',
    'User-Agent': AITHER_AUTH_USER_AGENT,
  });
  if (credential.bearerToken) {
    headers.set('Authorization', `Bearer ${credential.bearerToken}`);
  }
  if (credential.cookieHeader) {
    headers.set('Cookie', credential.cookieHeader);
  }

  let res: Response;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      res = await fetch(meUrl, {
        method: 'GET',
        headers,
        cache: 'no-store',
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
  } catch {
    // Transient network error — fail closed without caching so recovery is immediate.
    return {
      authorized: false,
      authenticated: false,
      username: '',
      displayName: '',
      email: '',
      authMethod: credential.authMethod,
      reason: 'identity_unreachable',
    };
  }

  if (res.status === 401 || res.status === 403) {
    const denied: AitherOperatorResolution = {
      authorized: false,
      authenticated: false,
      username: '',
      displayName: '',
      email: '',
      authMethod: credential.authMethod,
      reason: `identity_http_${res.status}`,
    };
    setCacheEntry(cacheKey, denied);
    return denied;
  }

  if (!res.ok) {
    // Upstream 5xx — fail closed without caching.
    return {
      authorized: false,
      authenticated: false,
      username: '',
      displayName: '',
      email: '',
      authMethod: credential.authMethod,
      reason: `identity_http_${res.status}`,
    };
  }

  let profile: AitherIdentityProfile;
  try {
    profile = (await res.json()) as AitherIdentityProfile;
  } catch {
    return {
      authorized: false,
      authenticated: false,
      username: '',
      displayName: '',
      email: '',
      authMethod: credential.authMethod,
      reason: 'identity_invalid_json',
    };
  }

  const verdict = isAuthorizedOperatorProfile(profile, allowlistRaw);
  const resolved: AitherOperatorResolution = {
    authorized: verdict.authorized,
    authenticated: true,
    username: verdict.username,
    displayName: verdict.displayName,
    email: verdict.email,
    authMethod: credential.authMethod,
    reason: verdict.reason,
  };
  setCacheEntry(cacheKey, resolved);
  return resolved;
}

export function getServerAdminKey(): string {
  return (process.env.SHADOWBROKER_ADMIN_KEY || process.env.ADMIN_KEY || '').trim();
}
