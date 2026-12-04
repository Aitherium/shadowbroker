/**
 * Same-origin fail-closed proxy for Aitherium My Worlds (Private Workspaces & Family Spaces).
 *
 * Forwards authenticated caller credentials (`.aitherium.com` session cookies or Bearer JWT)
 * to AitherGenesis `GET /api/worlds/mine`, `POST /api/worlds/create`, `POST /api/worlds/{slug}/invite`,
 * and `POST /api/worlds/{slug}/link-openaw`.
 *
 * Security invariants:
 *  - Fail-closed: requests without any Cookie or Authorization credential receive HTTP 401 immediately.
 *  - Strict allowlist via `resolveAitherWorldsProxyRequest` (unknown paths -> 404, bad verbs -> 405).
 *  - Private & family responses are NEVER cached (`Cache-Control: no-store, private, max-age=0`).
 */

import { NextRequest, NextResponse } from 'next/server';
import {
  AITHER_WORLDS_DEFAULT_API_BASE,
  resolveAitherWorldsProxyRequest,
} from '@/lib/aitherWorlds';

const UPSTREAM_TIMEOUT_MS = 8_000;
const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, private, max-age=0',
  Pragma: 'no-cache',
};

function worldsApiBase(): string {
  return (process.env.AITHER_WORLDS_API_BASE || AITHER_WORLDS_DEFAULT_API_BASE).replace(/\/+$/, '');
}

function hasCallerCredentials(req: NextRequest): boolean {
  const auth = (req.headers.get('authorization') || '').trim();
  if (/^bearer\s+\S+/i.test(auth)) return true;
  const cookie = (req.headers.get('cookie') || '').trim();
  return cookie.length > 0;
}

async function handleProxy(
  req: NextRequest,
  context: { params: Promise<{ path: string[] }> },
): Promise<NextResponse> {
  const { path } = await context.params;
  const resolved = resolveAitherWorldsProxyRequest(req.method, path);
  if (!resolved.ok) {
    return NextResponse.json(
      { detail: resolved.detail },
      { status: resolved.status, headers: NO_STORE_HEADERS },
    );
  }

  if (!hasCallerCredentials(req)) {
    return NextResponse.json(
      { detail: 'Authentication required' },
      { status: 401, headers: NO_STORE_HEADERS },
    );
  }

  const upstreamUrl = `${worldsApiBase()}${resolved.upstreamPath}`;
  const forwardHeaders = new Headers({
    Accept: 'application/json',
    'User-Agent': 'shadowbroker-frontend/1.0',
  });

  const cookie = req.headers.get('cookie');
  if (cookie) forwardHeaders.set('Cookie', cookie);
  const authorization = req.headers.get('authorization');
  if (authorization) forwardHeaders.set('Authorization', authorization);

  let bodyText: string | undefined;
  if (resolved.method === 'POST' || resolved.method === 'PATCH') {
    const contentType = req.headers.get('content-type') || 'application/json';
    forwardHeaders.set('Content-Type', contentType);
    bodyText = await req.text();
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
  try {
    const upstream = await fetch(upstreamUrl, {
      method: resolved.method,
      headers: forwardHeaders,
      body: bodyText,
      cache: 'no-store',
      redirect: 'manual',
      signal: controller.signal,
    });

    const payloadText = await upstream.text();
    const contentType = upstream.headers.get('content-type') || 'application/json; charset=utf-8';
    return new NextResponse(payloadText, {
      status: upstream.status,
      headers: {
        'Content-Type': contentType,
        ...NO_STORE_HEADERS,
      },
    });
  } catch {
    return NextResponse.json(
      { detail: 'Aitherium World Provisioning temporarily unavailable' },
      { status: 502, headers: NO_STORE_HEADERS },
    );
  } finally {
    clearTimeout(timer);
  }
}

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ path: string[] }> },
): Promise<NextResponse> {
  return handleProxy(req, context);
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ path: string[] }> },
): Promise<NextResponse> {
  return handleProxy(req, context);
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ path: string[] }> },
): Promise<NextResponse> {
  return handleProxy(req, context);
}
