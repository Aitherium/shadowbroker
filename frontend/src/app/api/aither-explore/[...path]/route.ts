/**
 * Same-origin fail-closed proxy for Aither Explore session detection & mutating twin controls.
 *
 * Security invariants:
 *  - `GET /api/aither-explore/session`: forwards caller Cookie/Authorization to Genesis
 *    `GET /api/town/explore/session`, returning clean `{authenticated: false, role: "spectator", ...}`
 *    with HTTP 200 when unauthenticated or upstream returns 401 (zero browser console 401 noise).
 *  - ALL mutating routes (`POST /drop`, `POST /{handle}/command`, `DELETE /{handle}/command`):
 *    fail-closed HTTP 401 immediately without contacting upstream if caller has no Cookie or Bearer token.
 *  - Responses are NEVER cached (`Cache-Control: no-store, private, max-age=0`).
 */

import { NextRequest, NextResponse } from 'next/server';
import {
  AITHER_EXPLORE_UPSTREAM_BASE,
  buildSpectatorSessionPayload,
  resolveAitherExploreProxyRequest,
} from '@/lib/aitherExploreProxy';

const UPSTREAM_TIMEOUT_MS = 8_000;
const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, private, max-age=0',
  Pragma: 'no-cache',
};

function exploreApiBase(): string {
  return (process.env.AITHER_EXPLORE_API_BASE || AITHER_EXPLORE_UPSTREAM_BASE).replace(/\/+$/, '');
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
  const resolved = resolveAitherExploreProxyRequest(req.method, path);
  if (!resolved.ok) {
    return NextResponse.json(
      { detail: resolved.detail },
      { status: resolved.status, headers: NO_STORE_HEADERS },
    );
  }

  const hasCreds = hasCallerCredentials(req);

  // Clean spectator fallback for anonymous session checks (no upstream call, no 401 console spam)
  if (resolved.isSession && !hasCreds) {
    return NextResponse.json(buildSpectatorSessionPayload(), {
      status: 200,
      headers: NO_STORE_HEADERS,
    });
  }

  // Strictly fail-closed for all mutating explore routes
  if (resolved.requiresAuth && !hasCreds) {
    return NextResponse.json(
      { detail: 'Authentication required — spectators watch live in read-only mode.' },
      { status: 401, headers: NO_STORE_HEADERS },
    );
  }

  const upstreamUrl = `${exploreApiBase()}${resolved.upstreamPath}`;
  const forwardHeaders = new Headers({
    Accept: 'application/json',
    'User-Agent': 'shadowbroker-frontend/1.0',
    Origin: 'https://shadowbroker.aitherium.com',
  });

  const cookie = req.headers.get('cookie');
  if (cookie) forwardHeaders.set('Cookie', cookie);
  const authorization = req.headers.get('authorization');
  if (authorization) forwardHeaders.set('Authorization', authorization);

  let bodyText: string | undefined;
  if (resolved.method === 'POST') {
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

    if (resolved.isSession && (upstream.status === 401 || upstream.status === 403 || !upstream.ok)) {
      return NextResponse.json(buildSpectatorSessionPayload(), {
        status: 200,
        headers: NO_STORE_HEADERS,
      });
    }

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
    if (resolved.isSession) {
      return NextResponse.json(buildSpectatorSessionPayload(), {
        status: 200,
        headers: NO_STORE_HEADERS,
      });
    }
    return NextResponse.json(
      { detail: 'Aither Explore control service temporarily unavailable' },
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

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ path: string[] }> },
): Promise<NextResponse> {
  return handleProxy(req, context);
}
