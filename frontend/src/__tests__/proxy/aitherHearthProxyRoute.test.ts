import { afterEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import {
  buildHearth3DUrl,
  extractHearthIotInventory,
  extractHearthSpatialSummary,
  resolveAitherHearthProxyRequest,
} from '@/lib/aitherHearth';
import { DELETE, GET, POST, PUT } from '@/app/api/aither-hearth/[...path]/route';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('aither-hearth proxy allowlist & helpers', () => {
  it('allows only the 8 Hearth spatial + 6 IoT quarantine route+verb pairs and rejects bad verbs/paths/IDs', () => {
    expect(resolveAitherHearthProxyRequest('GET', ['floorplan'])).toEqual({
      ok: true,
      upstreamGroup: 'spatial',
      upstreamPath: '/floorplan',
      method: 'GET',
    });
    expect(resolveAitherHearthProxyRequest('PUT', ['floorplan'])).toEqual({
      ok: true,
      upstreamGroup: 'spatial',
      upstreamPath: '/floorplan',
      method: 'PUT',
    });
    expect(resolveAitherHearthProxyRequest('DELETE', ['floorplan'])).toEqual({
      ok: true,
      upstreamGroup: 'spatial',
      upstreamPath: '/floorplan',
      method: 'DELETE',
    });
    expect(resolveAitherHearthProxyRequest('POST', ['starter-layout'])).toEqual({
      ok: true,
      upstreamGroup: 'spatial',
      upstreamPath: '/starter-layout',
      method: 'POST',
    });
    expect(resolveAitherHearthProxyRequest('POST', ['scan', 'sample'])).toEqual({
      ok: true,
      upstreamGroup: 'spatial',
      upstreamPath: '/scan/sample',
      method: 'POST',
    });
    expect(resolveAitherHearthProxyRequest('POST', ['presence', 'tick'])).toEqual({
      ok: true,
      upstreamGroup: 'spatial',
      upstreamPath: '/presence/tick',
      method: 'POST',
    });
    expect(resolveAitherHearthProxyRequest('POST', ['lan-presence'])).toEqual({
      ok: true,
      upstreamGroup: 'spatial',
      upstreamPath: '/lan-presence',
      method: 'POST',
    });
    expect(resolveAitherHearthProxyRequest('POST', ['csi', 'frame'])).toEqual({
      ok: true,
      upstreamGroup: 'spatial',
      upstreamPath: '/csi/frame',
      method: 'POST',
    });

    // IoT quarantine routes
    expect(resolveAitherHearthProxyRequest('GET', ['iot', 'devices'])).toEqual({
      ok: true,
      upstreamGroup: 'iot',
      upstreamPath: '/devices',
      method: 'GET',
    });
    expect(resolveAitherHearthProxyRequest('POST', ['iot', 'scan'])).toEqual({
      ok: true,
      upstreamGroup: 'iot',
      upstreamPath: '/scan',
      method: 'POST',
    });
    expect(resolveAitherHearthProxyRequest('POST', ['iot', 'devices', 'tuya-plug-1', 'quarantine'])).toEqual({
      ok: true,
      upstreamGroup: 'iot',
      upstreamPath: '/devices/tuya-plug-1/quarantine',
      method: 'POST',
    });
    expect(resolveAitherHearthProxyRequest('POST', ['iot', 'devices', 'pixel_9', 'trust'])).toEqual({
      ok: true,
      upstreamGroup: 'iot',
      upstreamPath: '/devices/pixel_9/trust',
      method: 'POST',
    });
    expect(resolveAitherHearthProxyRequest('GET', ['iot', 'policy'])).toEqual({
      ok: true,
      upstreamGroup: 'iot',
      upstreamPath: '/policy',
      method: 'GET',
    });
    expect(resolveAitherHearthProxyRequest('PUT', ['iot', 'policy'])).toEqual({
      ok: true,
      upstreamGroup: 'iot',
      upstreamPath: '/policy',
      method: 'PUT',
    });

    // Bad device_id -> 400
    expect(resolveAitherHearthProxyRequest('POST', ['iot', 'devices', 'a', 'quarantine'])).toMatchObject({
      ok: false,
      status: 400,
    });
    expect(resolveAitherHearthProxyRequest('POST', ['iot', 'devices', '../admin', 'quarantine'])).toMatchObject({
      ok: false,
      status: 400,
    });
    expect(resolveAitherHearthProxyRequest('POST', ['iot', 'devices', 'bad$id', 'trust'])).toMatchObject({
      ok: false,
      status: 400,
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
    expect(resolveAitherHearthProxyRequest('POST', ['iot', 'devices'])).toMatchObject({
      ok: false,
      status: 405,
    });
    expect(resolveAitherHearthProxyRequest('GET', ['iot', 'scan'])).toMatchObject({
      ok: false,
      status: 405,
    });
    expect(resolveAitherHearthProxyRequest('GET', ['iot', 'devices', 'tuya-plug-1', 'quarantine'])).toMatchObject({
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

  it('enforces fail-closed 401 on all anonymous /iot/* routes, 400 on bad device_id, and bridges aither_auth_token to /api/hearth/iot/*', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    // Anonymous -> ALL 401, zero upstream calls
    const anonDevices = await GET(
      new NextRequest('https://shadowbroker.aitherium.com/api/aither-hearth/iot/devices'),
      { params: Promise.resolve({ path: ['iot', 'devices'] }) },
    );
    expect(anonDevices.status).toBe(401);
    expect(anonDevices.headers.get('cache-control')).toContain('no-store');

    const anonScan = await POST(
      new NextRequest('https://shadowbroker.aitherium.com/api/aither-hearth/iot/scan', {
        method: 'POST',
      }),
      { params: Promise.resolve({ path: ['iot', 'scan'] }) },
    );
    expect(anonScan.status).toBe(401);

    const anonQuarantine = await POST(
      new NextRequest(
        'https://shadowbroker.aitherium.com/api/aither-hearth/iot/devices/tuya-1/quarantine',
        { method: 'POST' },
      ),
      { params: Promise.resolve({ path: ['iot', 'devices', 'tuya-1', 'quarantine'] }) },
    );
    expect(anonQuarantine.status).toBe(401);

    const anonTrust = await POST(
      new NextRequest(
        'https://shadowbroker.aitherium.com/api/aither-hearth/iot/devices/tuya-1/trust',
        { method: 'POST' },
      ),
      { params: Promise.resolve({ path: ['iot', 'devices', 'tuya-1', 'trust'] }) },
    );
    expect(anonTrust.status).toBe(401);

    const anonPolicy = await GET(
      new NextRequest('https://shadowbroker.aitherium.com/api/aither-hearth/iot/policy'),
      { params: Promise.resolve({ path: ['iot', 'policy'] }) },
    );
    expect(anonPolicy.status).toBe(401);

    // Bad device_id -> 400
    const badIdRes = await POST(
      new NextRequest(
        'https://shadowbroker.aitherium.com/api/aither-hearth/iot/devices/..%2Fevil/quarantine',
        { method: 'POST', headers: { Cookie: 'aither_auth_token=tok' } },
      ),
      { params: Promise.resolve({ path: ['iot', 'devices', '../evil', 'quarantine'] }) },
    );
    expect(badIdRes.status).toBe(400);
    expect(fetchSpy).not.toHaveBeenCalled();

    // Authenticated via aither_auth_token cookie -> forwards Bearer to /api/hearth/iot/*
    fetchSpy.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          ok: true,
          summary: { total: 3, quarantined: 2, trusted: 0, unisolated: 1, iot_vlan_id: 30 },
          devices: [
            {
              device_id: 'tuya-plug-1',
              label: 'Tuya Smart Plug',
              vendor: 'Tuya',
              device_class: 'smart_plug',
              risk_level: 'high',
              status: 'unisolated',
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    const authedRes = await GET(
      new NextRequest('https://shadowbroker.aitherium.com/api/aither-hearth/iot/devices', {
        headers: { Cookie: 'aither_auth_token=iot.jwt%2Btok' },
      }),
      { params: Promise.resolve({ path: ['iot', 'devices'] }) },
    );
    expect(authedRes.status).toBe(200);
    expect(String(fetchSpy.mock.calls[0][0])).toMatch(/\/api\/hearth\/iot\/devices$/);
    expect((fetchSpy.mock.calls[0][1]?.headers as Headers).get('authorization')).toBe(
      'Bearer iot.jwt+tok',
    );
    const parsedInv = extractHearthIotInventory(await authedRes.json());
    expect(parsedInv).toMatchObject({
      iotVlanId: 30,
      quarantined: 2,
      unisolated: 1,
    });
  });
});
