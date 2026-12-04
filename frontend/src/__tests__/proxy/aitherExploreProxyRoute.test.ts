import { afterEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import {
  extractAitherAuthBearerFromCookie,
  resolveAitherExploreProxyRequest,
} from '@/lib/aitherExploreProxy';
import { DELETE, GET, POST } from '@/app/api/aither-explore/[...path]/route';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('aither-explore proxy allowlist', () => {
  it('allows only session, drop, and {handle}/command with strict HTTP verbs', () => {
    expect(resolveAitherExploreProxyRequest('GET', ['session'])).toEqual({
      ok: true,
      upstreamPath: '/session',
      method: 'GET',
      requiresAuth: false,
      isSession: true,
    });
    expect(resolveAitherExploreProxyRequest('POST', ['session'])).toMatchObject({
      ok: false,
      status: 405,
    });
    expect(resolveAitherExploreProxyRequest('POST', ['drop'])).toEqual({
      ok: true,
      upstreamPath: '/drop',
      method: 'POST',
      requiresAuth: true,
      isSession: false,
    });
    expect(resolveAitherExploreProxyRequest('GET', ['drop'])).toMatchObject({
      ok: false,
      status: 405,
    });
    expect(resolveAitherExploreProxyRequest('POST', ['aither', 'command'])).toEqual({
      ok: true,
      upstreamPath: '/aither/command',
      method: 'POST',
      requiresAuth: true,
      isSession: false,
    });
    expect(resolveAitherExploreProxyRequest('DELETE', ['aither', 'command'])).toEqual({
      ok: true,
      upstreamPath: '/aither/command',
      method: 'DELETE',
      requiresAuth: true,
      isSession: false,
    });
    expect(resolveAitherExploreProxyRequest('GET', ['aither', 'command'])).toMatchObject({
      ok: false,
      status: 405,
    });
    expect(resolveAitherExploreProxyRequest('POST', ['../admin', 'command'])).toMatchObject({
      ok: false,
      status: 400,
    });
    expect(resolveAitherExploreProxyRequest('POST', ['aither', 'perceive'])).toMatchObject({
      ok: false,
      status: 404,
    });
  });
});

describe('/api/aither-explore/[...path] fail-closed route handler', () => {
  it('returns HTTP 200 clean spectator JSON on unauthenticated GET /session without calling upstream', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const req = new NextRequest('https://shadowbroker.aitherium.com/api/aither-explore/session');
    const res = await GET(req, { params: Promise.resolve({ path: ['session'] }) });

    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toContain('no-store');
    expect(fetchSpy).not.toHaveBeenCalled();

    const body = await res.json();
    expect(body).toMatchObject({
      authenticated: false,
      role: 'spectator',
      controllable_handles: [],
      can_control_constellation: false,
      login_url: 'https://app.aitherium.com/login',
    });
  });

  it('forwards credentials on GET /session and degrades upstream 401 to HTTP 200 spectator JSON', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            authenticated: true,
            role: 'owner',
            username: 'david',
            controllable_handles: ['aither', 'demiurge'],
            can_control_constellation: true,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(new Response(JSON.stringify({ detail: 'expired' }), { status: 401 }));

    const authedReq = new NextRequest(
      'https://shadowbroker.aitherium.com/api/aither-explore/session',
      { headers: { Cookie: 'aither_session=owner-cookie' } },
    );
    const authedRes = await GET(authedReq, { params: Promise.resolve({ path: ['session'] }) });
    expect(authedRes.status).toBe(200);
    expect(authedRes.headers.get('cache-control')).toContain('no-store');
    expect(await authedRes.json()).toMatchObject({
      authenticated: true,
      role: 'owner',
      can_control_constellation: true,
    });
    const [url, init] = fetchSpy.mock.calls[0];
    expect(String(url)).toMatch(/\/api\/town\/explore\/session$/);
    expect((init?.headers as Headers).get('cookie')).toBe('aither_session=owner-cookie');

    const expiredReq = new NextRequest(
      'https://shadowbroker.aitherium.com/api/aither-explore/session',
      { headers: { Cookie: 'aither_session=expired-cookie' } },
    );
    const expiredRes = await GET(expiredReq, { params: Promise.resolve({ path: ['session'] }) });
    expect(expiredRes.status).toBe(200);
    expect(await expiredRes.json()).toMatchObject({
      authenticated: false,
      role: 'spectator',
      controllable_handles: [],
    });
  });

  it('fails closed HTTP 401 immediately on unauthenticated POST /drop, POST /aither/command, and DELETE /aither/command', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    const dropReq = new NextRequest('https://shadowbroker.aitherium.com/api/aither-explore/drop', {
      method: 'POST',
      body: JSON.stringify({ handle: 'aither', lat: 37.7544, lng: -122.4477 }),
    });
    const dropRes = await POST(dropReq, { params: Promise.resolve({ path: ['drop'] }) });
    expect(dropRes.status).toBe(401);
    expect(dropRes.headers.get('cache-control')).toContain('no-store');

    const cmdReq = new NextRequest(
      'https://shadowbroker.aitherium.com/api/aither-explore/aither/command',
      {
        method: 'POST',
        body: JSON.stringify({ instruction: 'Walk to Coit Tower' }),
      },
    );
    const cmdRes = await POST(cmdReq, {
      params: Promise.resolve({ path: ['aither', 'command'] }),
    });
    expect(cmdRes.status).toBe(401);
    expect(cmdRes.headers.get('cache-control')).toContain('no-store');

    const delReq = new NextRequest(
      'https://shadowbroker.aitherium.com/api/aither-explore/aither/command',
      { method: 'DELETE' },
    );
    const delRes = await DELETE(delReq, {
      params: Promise.resolve({ path: ['aither', 'command'] }),
    });
    expect(delRes.status).toBe(401);
    expect(delRes.headers.get('cache-control')).toContain('no-store');

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('forwards Cookie and Bearer credentials cleanly on authenticated POST /drop and DELETE /{handle}/command', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true, handle: 'aither' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );

    const dropReq = new NextRequest('https://shadowbroker.aitherium.com/api/aither-explore/drop', {
      method: 'POST',
      headers: {
        Cookie: 'aither_session=owner-cookie',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ handle: 'aither', lat: 37.7544, lng: -122.4477 }),
    });
    const dropRes = await POST(dropReq, { params: Promise.resolve({ path: ['drop'] }) });
    expect(dropRes.status).toBe(200);
    expect(dropRes.headers.get('cache-control')).toContain('no-store');
    expect(String(fetchSpy.mock.calls[0][0])).toMatch(/\/api\/town\/explore\/drop$/);
    expect((fetchSpy.mock.calls[0][1]?.headers as Headers).get('cookie')).toBe(
      'aither_session=owner-cookie',
    );

    const delReq = new NextRequest(
      'https://shadowbroker.aitherium.com/api/aither-explore/aither/command',
      {
        method: 'DELETE',
        headers: { Authorization: 'Bearer owner-token' },
      },
    );
    const delRes = await DELETE(delReq, {
      params: Promise.resolve({ path: ['aither', 'command'] }),
    });
    expect(delRes.status).toBe(200);
    expect(String(fetchSpy.mock.calls[1][0])).toMatch(/\/api\/town\/explore\/aither\/command$/);
    expect((fetchSpy.mock.calls[1][1]?.headers as Headers).get('authorization')).toBe(
      'Bearer owner-token',
    );
  });

  it('URI-decodes aither_auth_token cookie into Authorization Bearer alongside Cookie without overwriting explicit Authorization', async () => {
    expect(extractAitherAuthBearerFromCookie('other=1; fake_aither_auth_token=nope')).toBeNull();
    expect(
      extractAitherAuthBearerFromCookie('foo=1; aither_auth_token=eyJ%2Babc.def%2Fghi; bar=2'),
    ).toBe('eyJ+abc.def/ghi');

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            authenticated: true,
            role: 'owner',
            controllable_handles: ['aither'],
            can_control_constellation: true,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );

    // 1. Cookie-only request carrying URL-encoded aither_auth_token -> forwards BOTH Cookie and Authorization: Bearer
    const cookieSessionReq = new NextRequest(
      'https://shadowbroker.aitherium.com/api/aither-explore/session',
      {
        headers: {
          Cookie: 'theme=dark; aither_auth_token=hdr.pay%2Bload.sig%3D; other=1',
        },
      },
    );
    const sessionRes = await GET(cookieSessionReq, {
      params: Promise.resolve({ path: ['session'] }),
    });
    expect(sessionRes.status).toBe(200);
    expect(sessionRes.headers.get('cache-control')).toContain('no-store');
    const firstHeaders = fetchSpy.mock.calls[0][1]?.headers as Headers;
    expect(firstHeaders.get('cookie')).toContain('aither_auth_token=hdr.pay%2Bload.sig%3D');
    expect(firstHeaders.get('authorization')).toBe('Bearer hdr.pay+load.sig=');

    // 2. Explicit Authorization header is NEVER overwritten by aither_auth_token cookie
    const explicitAuthReq = new NextRequest(
      'https://shadowbroker.aitherium.com/api/aither-explore/drop',
      {
        method: 'POST',
        headers: {
          Cookie: 'aither_auth_token=cookie.jwt.val',
          Authorization: 'Bearer explicit.jwt.val',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ handle: 'aither', lat: 37.75, lng: -122.44 }),
      },
    );
    const dropRes = await POST(explicitAuthReq, { params: Promise.resolve({ path: ['drop'] }) });
    expect(dropRes.status).toBe(200);
    const secondHeaders = fetchSpy.mock.calls[1][1]?.headers as Headers;
    expect(secondHeaders.get('cookie')).toBe('aither_auth_token=cookie.jwt.val');
    expect(secondHeaders.get('authorization')).toBe('Bearer explicit.jwt.val');
  });
});
