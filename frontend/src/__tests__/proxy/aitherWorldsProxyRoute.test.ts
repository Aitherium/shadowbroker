import { afterEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { resolveAitherWorldsProxyRequest } from '@/lib/aitherWorlds';
import { GET, PATCH, POST } from '@/app/api/aither-worlds/[...path]/route';
import { buildCsp } from '@/proxy';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('aither-worlds proxy allowlist', () => {
  it('allows only expected verbs and routes', () => {
    expect(resolveAitherWorldsProxyRequest('GET', ['mine'])).toEqual({
      ok: true,
      upstreamPath: '/mine',
      method: 'GET',
    });
    expect(resolveAitherWorldsProxyRequest('POST', ['mine'])).toMatchObject({
      ok: false,
      status: 405,
    });
    expect(resolveAitherWorldsProxyRequest('POST', ['create'])).toEqual({
      ok: true,
      upstreamPath: '/create',
      method: 'POST',
    });
    expect(resolveAitherWorldsProxyRequest('POST', ['my-family', 'invite'])).toEqual({
      ok: true,
      upstreamPath: '/my-family/invite',
      method: 'POST',
    });
    expect(resolveAitherWorldsProxyRequest('PATCH', ['my-family', 'location'])).toEqual({
      ok: true,
      upstreamPath: '/my-family/location',
      method: 'PATCH',
    });
    expect(resolveAitherWorldsProxyRequest('GET', ['my-family', 'location'])).toMatchObject({
      ok: false,
      status: 405,
    });
    expect(resolveAitherWorldsProxyRequest('POST', ['private-twin', 'drop'])).toEqual({
      ok: true,
      upstreamPath: '/private-twin/drop',
      method: 'POST',
    });
    expect(resolveAitherWorldsProxyRequest('GET', ['private-twin', 'drop'])).toMatchObject({
      ok: false,
      status: 405,
    });
    expect(resolveAitherWorldsProxyRequest('POST', ['../admin', 'invite'])).toMatchObject({
      ok: false,
      status: 400,
    });
    expect(resolveAitherWorldsProxyRequest('GET', ['secret', 'dump'])).toMatchObject({
      ok: false,
      status: 404,
    });
  });
});

describe('/api/aither-worlds/[...path] fail-closed route handler', () => {
  it('returns 401 immediately without calling upstream when caller has no credentials', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const req = new NextRequest('https://shadowbroker.aitherium.com/api/aither-worlds/mine');
    const res = await GET(req, { params: Promise.resolve({ path: ['mine'] }) });

    expect(res.status).toBe(401);
    expect(res.headers.get('cache-control')).toContain('no-store');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('forwards Cookie and Authorization headers for authenticated POST /create', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ ok: true, world: { slug: 'demo-lab' } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const req = new NextRequest('https://shadowbroker.aitherium.com/api/aither-worlds/create', {
      method: 'POST',
      headers: {
        Cookie: 'aither_session=test-cookie',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ kind: 'workspace', name: 'Demo Lab', slug: 'demo-lab' }),
    });
    const res = await POST(req, { params: Promise.resolve({ path: ['create'] }) });

    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toContain('no-store');
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0];
    expect(String(url)).toMatch(/\/api\/worlds\/create$/);
    const sentHeaders = init?.headers as Headers;
    expect(sentHeaders.get('cookie')).toBe('aither_session=test-cookie');
  });

  it('fails closed 401 on PATCH /{slug}/location and POST /private-twin/drop when unauthenticated', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    const patchReq = new NextRequest(
      'https://shadowbroker.aitherium.com/api/aither-worlds/hearth-home/location',
      {
        method: 'PATCH',
        body: JSON.stringify({ lat: 37.76, lng: -122.43 }),
      },
    );
    const patchRes = await PATCH(patchReq, {
      params: Promise.resolve({ path: ['hearth-home', 'location'] }),
    });
    expect(patchRes.status).toBe(401);
    expect(patchRes.headers.get('cache-control')).toContain('no-store');

    const dropReq = new NextRequest(
      'https://shadowbroker.aitherium.com/api/aither-worlds/private-twin/drop',
      {
        method: 'POST',
        body: JSON.stringify({ handle: 'hearth-scout', lat: 37.76, lng: -122.43 }),
      },
    );
    const dropRes = await POST(dropReq, {
      params: Promise.resolve({ path: ['private-twin', 'drop'] }),
    });
    expect(dropRes.status).toBe(401);
    expect(dropRes.headers.get('cache-control')).toContain('no-store');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('forwards URL-encoded aither_auth_token cookie as Authorization Bearer alongside Cookie on GET /mine', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ ok: true, worlds: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const req = new NextRequest('https://shadowbroker.aitherium.com/api/aither-worlds/mine', {
      headers: {
        Cookie: 'prefs=1; aither_auth_token=eyJhbGci.eyJzdWI%2B.sig%3D',
      },
    });
    const res = await GET(req, { params: Promise.resolve({ path: ['mine'] }) });

    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toContain('no-store');
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const sentHeaders = fetchSpy.mock.calls[0][1]?.headers as Headers;
    expect(sentHeaders.get('cookie')).toContain('aither_auth_token=eyJhbGci.eyJzdWI%2B.sig%3D');
    expect(sentHeaders.get('authorization')).toBe('Bearer eyJhbGci.eyJzdWI+.sig=');
  });

  it('allows https://town.aitherium.com in ShadowBroker frame-src CSP for 3D Agent Cam PiP', () => {
    const csp = buildCsp('test-nonce', false);
    expect(csp).toContain('frame-src');
    expect(csp).toContain('https://town.aitherium.com');
  });
});
