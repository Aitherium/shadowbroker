/**
 * Same-origin fail-closed proxy for Aither Hearth 3D Spatial & Indoor RF Presence.
 *
 * Security invariants (CP002 — nuclear-grade private home data):
 *  - Fail-closed: requests without Cookie or Authorization receive HTTP 401 immediately
 *    without contacting upstream.
 *  - Strict path + verb allowlist via `resolveAitherHearthProxyRequest`
 *    (unknown paths -> 404, disallowed verbs -> 405).
 *  - Reuses `attachAitherAuthForwardHeaders` to bridge `.aitherium.com` `aither_auth_token`
 *    cookies to `Authorization: Bearer <decoded>` alongside `Cookie` for Genesis.
 *  - Responses are NEVER cached (`Cache-Control: no-store, private, max-age=0`).
 */

import { NextRequest, NextResponse } from 'next/server';
import { attachAitherAuthForwardHeaders } from '@/lib/aitherExploreProxy';
import {
  AITHER_HEARTH_IOT_UPSTREAM_BASE,
  AITHER_HEARTH_UPSTREAM_BASE,
  resolveAitherHearthProxyRequest,
} from '@/lib/aitherHearth';

const UPSTREAM_TIMEOUT_MS = 8_000;
const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, private, max-age=0',
  Pragma: 'no-cache',
};

function hearthSpatialApiBase(): string {
  return (process.env.AITHER_HEARTH_API_BASE || AITHER_HEARTH_UPSTREAM_BASE).replace(/\/+$/, '');
}

function hearthIotApiBase(): string {
  return (process.env.AITHER_HEARTH_IOT_API_BASE || AITHER_HEARTH_IOT_UPSTREAM_BASE).replace(
    /\/+$/,
    '',
  );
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
  const resolved = resolveAitherHearthProxyRequest(req.method, path);
  if (!resolved.ok) {
    return NextResponse.json(
      { detail: resolved.detail },
      { status: resolved.status, headers: NO_STORE_HEADERS },
    );
  }

  if (!hasCallerCredentials(req)) {
    return NextResponse.json(
      { detail: 'Authentication required — Aither Hearth 3D Spatial is strictly owner-only.' },
      { status: 401, headers: NO_STORE_HEADERS },
    );
  }

  const base = resolved.upstreamGroup === 'iot' ? hearthIotApiBase() : hearthSpatialApiBase();
  const upstreamUrl = `${base}${resolved.upstreamPath}`;
  const forwardHeaders = new Headers({
    Accept: 'application/json',
    'User-Agent': 'shadowbroker-frontend/1.0',
    Origin: 'https://shadowbroker.aitherium.com',
  });

  attachAitherAuthForwardHeaders(forwardHeaders, req.headers);

  let bodyText: string | undefined;
  if (resolved.method === 'POST' || resolved.method === 'PUT') {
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
      { detail: 'Aither Hearth spatial service temporarily unavailable' },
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

export async function PUT(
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
