import { afterEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import {
  buildHearth3DUrl,
  extractHearthSpatialSummary,
  resolveAitherHearthProxyRequest,
} from '@/lib/aitherHearth';
import { DELETE, GET, POST, PUT } from '@/app/api/aither-hearth/[...path]/route';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('aither-hearth proxy allowlist & helpers', () => {
  it('allows only the 8 Hearth spatial route+verb pairs and rejects bad verbs/paths', () => {
    expect(resolveAitherHearthProxyRequest('GET', ['floorplan'])).toEqual({
      ok: true,
      upstreamPath: '/floorplan',
      method: 'GET',
    });
    expect(resolveAitherHearthProxyRequest('PUT', ['floorplan'])).toEqual({
      ok: true,
      upstreamPath: '/floorplan',
      method: 'PUT',
    });
    expect(resolveAitherHearthProxyRequest('DELETE', ['floorplan'])).toEqual({
      ok: true,
      upstreamPath: '/floorplan',
      method: 'DELETE',
    });
    expect(resolveAitherHearthProxyRequest('POST', ['starter-layout'])).toEqual({
      ok: true,
      upstreamPath: '/starter-layout',
      method: 'POST',
    });
    expect(resolveAitherHearthProxyRequest('POST', ['scan', 'sample'])).toEqual({
      ok: true,
      upstreamPath: '/scan/sample',
      method: 'POST',
    });
    expect(resolveAitherHearthProxyRequest('POST', ['presence', 'tick'])).toEqual({
      ok: true,
      upstreamPath: '/presence/tick',
      method: 'POST',
    });
    expect(resolveAitherHearthProxyRequest('POST', ['lan-presence'])).toEqual({
      ok: true,
      upstreamPath: '/lan-presence',
      method: 'POST',
    });
    expect(resolveAitherHearthProxyRequest('POST', ['csi', 'frame'])).toEqual({
      ok: true,
      upstreamPath: '/csi/frame',
      method: 'POST',
    });

    // Disallowed verbs -> 405
    expect(resolveAitherHearthProxyRequest('POST', ['floorplan'])).toMatchObject({
      ok: false,
      status: 405,
    });
    expect(resolveAitherHearthProxyRequest('GET', ['starter-layout'])).toMatchObject({
      ok: false,
      status: 405,
    });
    expect(resolveAitherHearthProxyRequest('GET', ['scan', 'sample'])).toMatchObject({
      ok: false,
      status: 405,
    });

    // Unknown paths -> 404
    expect(resolveAitherHearthProxyRequest('GET', ['secret'])).toMatchObject({
      ok: false,
      status: 404,
    });
    expect(resolveAitherHearthProxyRequest('GET', ['..', 'admin'])).toMatchObject({
      ok: false,
      status: 404,
    });
  });

  it('extracts sanitized Hearth spatial summary metrics and builds canonical 3D Hearth URLs', () => {
    const summary = extractHearthSpatialSummary({
      home_name: '<b>Hearth Home</b>',
      rooms: [{ room_id: 'r1' }, { room_id: 'r2' }, { room_id: 'r3' }, { room_id: 'r4' }],
      ap_anchors: [
        { bssid_hash: 'h1', supports_rtt: true },
        { bssid_hash: 'h2', supports_rtt: true },
        { bssid_hash: 'h3', supports_rtt: true },
      ],
      live_devices: [
        { device_id: 'pixel', room_name: 'Office' },
        { device_id: 'watch', room_name: 'Office' },
      ],
      aither_indoor: { room_name: 'Office' },
      sample_count: 42,
      rtt_anchor_count: 3,
      updated_at: '2026-12-04T08:00:00Z',
    });

    expect(summary).toEqual({
      homeName: 'Hearth Home',
      roomCount: 4,
      apAnchorCount: 3,
      rttAnchorCount: 3,
      liveDeviceCount: 2,
      activeRoom: 'Office',
      sampleCount: 42,
      updatedAt: '2026-12-04T08:00:00Z',
    });

    expect(buildHearth3DUrl()).toBe('https://town.aitherium.com/?mode=hearth');
    expect(
      buildHearth3DUrl({ embed: true, returnOrigin: 'https://shadowbroker.aitherium.com' }),
    ).toBe(
      'https://town.aitherium.com/?mode=hearth&embed=1&return=https%3A%2F%2Fshadowbroker.aitherium.com%2F',
    );
  });
});

describe('/api/aither-hearth/[...path] fail-closed CP002 route handler', () => {
  it('returns HTTP 401 immediately without contacting upstream for ALL anonymous Hearth routes', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    const getRes = await GET(
      new NextRequest('https://shadowbroker.aitherium.com/api/aither-hearth/floorplan'),
      { params: Promise.resolve({ path: ['floorplan'] }) },
    );
    expect(getRes.status).toBe(401);
    expect(getRes.headers.get('cache-control')).toContain('no-store');

    const putRes = await PUT(
      new NextRequest('https://shadowbroker.aitherium.com/api/aither-hearth/floorplan', {
        method: 'PUT',
        body: JSON.stringify({ rooms: [] }),
      }),
      { params: Promise.resolve({ path: ['floorplan'] }) },
    );
    expect(putRes.status).toBe(401);
    expect(putRes.headers.get('cache-control')).toContain('no-store');

    const delRes = await DELETE(
      new NextRequest('https://shadowbroker.aitherium.com/api/aither-hearth/floorplan', {
        method: 'DELETE',
      }),
      { params: Promise.resolve({ path: ['floorplan'] }) },
    );
    expect(delRes.status).toBe(401);
    expect(delRes.headers.get('cache-control')).toContain('no-store');

    const starterRes = await POST(
      new NextRequest('https://shadowbroker.aitherium.com/api/aither-hearth/starter-layout', {
        method: 'POST',
      }),
      { params: Promise.resolve({ path: ['starter-layout'] }) },
    );
    expect(starterRes.status).toBe(401);
    expect(starterRes.headers.get('cache-control')).toContain('no-store');

    const scanRes = await POST(
      new NextRequest('https://shadowbroker.aitherium.com/api/aither-hearth/scan/sample', {
        method: 'POST',
        body: JSON.stringify({ samples: [] }),
      }),
      { params: Promise.resolve({ path: ['scan', 'sample'] }) },
    );
    expect(scanRes.status).toBe(401);

    const tickRes = await POST(
      new NextRequest('https://shadowbroker.aitherium.com/api/aither-hearth/presence/tick', {
        method: 'POST',
        body: JSON.stringify({}),
      }),
      { params: Promise.resolve({ path: ['presence', 'tick'] }) },
    );
    expect(tickRes.status).toBe(401);

    const lanRes = await POST(
      new NextRequest('https://shadowbroker.aitherium.com/api/aither-hearth/lan-presence', {
        method: 'POST',
        body: JSON.stringify({ devices: [] }),
      }),
      { params: Promise.resolve({ path: ['lan-presence'] }) },
    );
    expect(lanRes.status).toBe(401);

    const csiRes = await POST(
      new NextRequest('https://shadowbroker.aitherium.com/api/aither-hearth/csi/frame', {
        method: 'POST',
        body: JSON.stringify({}),
      }),
      { params: Promise.resolve({ path: ['csi', 'frame'] }) },
    );
    expect(csiRes.status).toBe(401);

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('returns 404 for unknown routes and 405 for disallowed verbs', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    const unknownRes = await GET(
      new NextRequest('https://shadowbroker.aitherium.com/api/aither-hearth/unknown', {
        headers: { Cookie: 'aither_auth_token=tok' },
      }),
      { params: Promise.resolve({ path: ['unknown'] }) },
    );
    expect(unknownRes.status).toBe(404);
    expect(unknownRes.headers.get('cache-control')).toContain('no-store');

    const badVerbRes = await POST(
      new NextRequest('https://shadowbroker.aitherium.com/api/aither-hearth/floorplan', {
        method: 'POST',
        headers: { Cookie: 'aither_auth_token=tok' },
      }),
      { params: Promise.resolve({ path: ['floorplan'] }) },
    );
    expect(badVerbRes.status).toBe(405);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('forwards URL-encoded aither_auth_token cookie as Authorization Bearer alongside Cookie to Genesis', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            home_name: 'Hearth Home',
            rooms: [{ room_id: 'office', name: 'Office' }],
            ap_anchors: [{ bssid_hash: 'abc', supports_rtt: true }],
            live_devices: [{ device_id: 'phone', room_name: 'Office' }],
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

    const req = new NextRequest('https://shadowbroker.aitherium.com/api/aither-hearth/floorplan', {
      headers: {
        Cookie: 'theme=dark; aither_auth_token=eyJ%2Bowner.pay%2Fload.sig%3D',
      },
    });
    const res = await GET(req, { params: Promise.resolve({ path: ['floorplan'] }) });
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toContain('no-store');
    expect(String(fetchSpy.mock.calls[0][0])).toMatch(/\/api\/hearth\/spatial\/floorplan$/);
    const sentHeaders = fetchSpy.mock.calls[0][1]?.headers as Headers;
    expect(sentHeaders.get('cookie')).toContain(
      'aither_auth_token=eyJ%2Bowner.pay%2Fload.sig%3D',
    );
    expect(sentHeaders.get('authorization')).toBe('Bearer eyJ+owner.pay/load.sig=');

    // Explicit Authorization header is never overwritten by aither_auth_token cookie
    const starterReq = new NextRequest(
      'https://shadowbroker.aitherium.com/api/aither-hearth/starter-layout',
      {
        method: 'POST',
        headers: {
          Cookie: 'aither_auth_token=cookie.tok',
          Authorization: 'Bearer explicit.tok',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({}),
      },
    );
    const starterRes = await POST(starterReq, {
      params: Promise.resolve({ path: ['starter-layout'] }),
    });
    expect(starterRes.status).toBe(200);
    expect(String(fetchSpy.mock.calls[1][0])).toMatch(/\/api\/hearth\/spatial\/starter-layout$/);
    const secondHeaders = fetchSpy.mock.calls[1][1]?.headers as Headers;
    expect(secondHeaders.get('authorization')).toBe('Bearer explicit.tok');
  });
});
