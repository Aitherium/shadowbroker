import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AITHER_EXPLORE_BASE_URL,
  AITHER_EXPLORE_DROP_URL,
  AITHER_GEO_PIN_ENTITY_TYPE,
  applyTwinCommandUpdate,
  applyTwinDialogueUpdate,
  applyTwinPresenceUpdate,
  applyTwinReactionUpdate,
  applyWorldPulseUpdate,
  buildDarkMatterWorldUrl,
  buildRelayUrl,
  buildShadowBrokerReturnUrl,
  buildSpaceUrl,
  cancelTwinCommand,
  dropTwinAtLocation,
  interpolatePinPose,
  pinsToCommandRoutesGeoJSON,
  pinsToCommandTargetsGeoJSON,
  pinsToGeoJSON,
  pinsToTrailsGeoJSON,
  sanitizeAitherGeoPinsPayload,
  sanitizeExploreSession,
  sanitizeNearbyCctvList,
  sendTwinCommand,
} from '@/lib/aitherGeoPins';
import {
  extractOwnerPrivatePins,
  ownerPrivatePinsToGeoJSON,
} from '@/lib/aitherWorlds';
import {
  DARKMATTER_TOWN_ORIGIN,
  parseDarkMatterPipMessage,
} from '@/components/map/DarkMatterPipPanel';
import {
  applyMap3DTerrain,
  BUILDINGS_3D_LAYER_ID,
  TERRARIUM_DEM_SOURCE_ID,
} from '@/components/map/styles/mapStyles';
import { parseDeepLink } from '@/lib/universeDeepLink';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('aitherGeoPins sanitization & URL builders', () => {
  it('sanitizes valid pins, drops invalid coords, and strips HTML', () => {
    const payload = {
      ok: true,
      updatedAt: '2026-12-04T05:10:00Z',
      pins: [
        {
          id: 'twin:aither',
          handle: 'aither',
          name: '<b>Aither</b>',
          kind: 'twin',
          district: 'civic',
          lat: 37.775,
          lng: -122.419,
          city: 'San Francisco, US',
          mood: 'content',
          stage: 'adult',
          form: 'luminary',
          status_line: 'Orchestrating <script>x</script> Tagalong Town',
          space_url: '/spaces/view/?h=aither',
          relay_channel: '#space-aither',
          darkmatter_url: 'https://live.agentvs.ai/?twin=aither&lat=37.775&lng=-122.419',
        },
        {
          id: 'bad:coords',
          handle: 'bad',
          name: 'Invalid',
          lat: 120,
          lng: 0,
        },
      ],
    };

    const res = sanitizeAitherGeoPinsPayload(payload);
    expect(res.pins).toHaveLength(1);
    const pin = res.pins[0];
    expect(pin.name).toBe('Aither');
    expect(pin.status_line).toBe('Orchestrating x Tagalong Town');
    // Must NEVER keep legacy live.agentvs.ai URL
    expect(pin.darkmatter_url).not.toContain('live.agentvs.ai');
    expect(pin.darkmatter_url).toMatch(/^https:\/\/town\.aitherium\.com\/\?/);
  });

  it('builds DarkMatter 3D World URL with ShadowBroker deep-link return round-trip', () => {
    const pin = {
      handle: 'lyra',
      lat: 35.676,
      lng: 139.65,
      city: 'Tokyo, JP',
      district: 'airspace',
      darkmatter_url: 'https://live.agentvs.ai/?twin=lyra',
    };
    const dmUrl = new URL(buildDarkMatterWorldUrl(pin));
    expect(dmUrl.origin).toBe('https://town.aitherium.com');
    expect(dmUrl.searchParams.get('twin')).toBe('lyra');
    expect(dmUrl.searchParams.get('lat')).toBe('35.676');
    expect(dmUrl.searchParams.get('lng')).toBe('139.65');
    expect(dmUrl.searchParams.get('city')).toBe('Tokyo, JP');
    expect(dmUrl.searchParams.get('district')).toBe('airspace');

    const ret = dmUrl.searchParams.get('return');
    expect(ret).toBeTruthy();
    const parsedReturn = parseDeepLink(new URL(ret!).search);
    expect(parsedReturn).toEqual({
      lat: 35.676,
      lng: 139.65,
      zoom: 14,
      world: 'lyra',
    });

    const exploreUrl = new URL(buildDarkMatterWorldUrl(pin, { explore: true }));
    expect(exploreUrl.searchParams.get('explore')).toBe('1');

    expect(buildShadowBrokerReturnUrl(pin)).toBe(ret);
    expect(buildSpaceUrl({ handle: 'lyra', space_url: '/spaces/view/?h=lyra' })).toBe(
      'https://app.aitherium.com/spaces/view/?h=lyra',
    );
    expect(buildRelayUrl({ handle: 'lyra', relay_channel: '#space-lyra' })).toBe(
      'https://app.aitherium.com/relay?channel=%23space-lyra',
    );
  });

  it('merges live SSE twin.presence and world_pulse updates onto existing pins', () => {
    const { pins } = sanitizeAitherGeoPinsPayload({
      pins: [
        {
          id: 'twin:aither',
          handle: 'aither',
          name: 'Aither',
          kind: 'twin',
          district: 'civic',
          lat: 37.775,
          lng: -122.419,
          city: 'San Francisco, US',
          mood: 'content',
          stage: 'egg',
          form: 'luminary',
          status_line: 'Idle',
        },
      ],
    });

    const afterPresence = applyTwinPresenceUpdate(pins, {
      twins: [
        {
          handle: 'aither',
          mood: 'focused',
          stage: 'awakened',
          status_line: 'Tracking airspace over SF',
        },
      ],
    });
    expect(afterPresence[0].mood).toBe('focused');
    expect(afterPresence[0].stage).toBe('awakened');
    expect(afterPresence[0].status_line).toBe('Tracking airspace over SF');

    const afterPulse = applyWorldPulseUpdate(afterPresence, {
      districts: [{ district: 'civic', alertLevel: 'elevated' }],
    });
    expect(afterPulse[0].district_alert).toBe('elevated');

    const fc = pinsToGeoJSON(afterPulse);
    expect(fc.type).toBe('FeatureCollection');
    expect(fc.features).toHaveLength(1);
    expect(fc.features[0].geometry.coordinates).toEqual([-122.419, 37.775]);
    expect(fc.features[0].properties?.type).toBe(AITHER_GEO_PIN_ENTITY_TYPE);
    expect(fc.features[0].properties?.district_alert).toBe('elevated');
  });

  it('tracks live moving coords, heading, elevation, slope, and walk-trail LineStrings from SSE', () => {
    const { pins } = sanitizeAitherGeoPinsPayload({
      pins: [
        {
          id: 'twin:aither',
          handle: 'aither',
          name: 'Aither',
          kind: 'twin',
          district: 'civic',
          lat: 37.7544,
          lng: -122.4477,
          city: 'Twin Peaks',
          mood: 'curious',
          stage: 'live',
          form: 'luminary',
          status_line: 'Dropped at Twin Peaks',
        },
      ],
    });

    const moved = applyTwinPresenceUpdate(pins, {
      twins: [
        {
          handle: 'aither',
          lat: 37.7551,
          lng: -122.4471,
          elevation_m: 248.7,
          slope_deg: 27.6,
          heading: 42,
          speed: 1.4,
          action: 'walking',
          thought: 'Climbing toward Twin Peaks ridge',
        },
      ],
    });
    expect(moved[0].lat).toBeCloseTo(37.7551, 4);
    expect(moved[0].lng).toBeCloseTo(-122.4471, 4);
    expect(moved[0].elevation_m).toBeCloseTo(248.7, 1);
    expect(moved[0].slope_deg).toBeCloseTo(27.6, 1);
    expect(moved[0].heading).toBe(42);
    expect(moved[0].exploring).toBe(true);
    expect(moved[0].trail?.length).toBe(2);

    const trails = pinsToTrailsGeoJSON(moved);
    expect(trails.features).toHaveLength(1);
    expect(trails.features[0].geometry.type).toBe('LineString');
    expect(trails.features[0].geometry.coordinates).toEqual([
      [-122.4477, 37.7544],
      [-122.4471, 37.7551],
    ]);
  });

  it('posts to /api/town/explore/drop and returns canonical town.aitherium.com explore URL', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          ok: true,
          twin: {
            id: 'twin:demiurge',
            handle: 'demiurge',
            name: 'Demiurge',
            kind: 'twin',
            district: 'forge',
            lat: 37.7544,
            lng: -122.4477,
            city: 'Twin Peaks',
            mood: 'focused',
            stage: 'live',
            form: 'architect',
            status_line: 'Dropped at Twin Peaks — exploring real terrain',
            trail: [[-122.4477, 37.7544]],
          },
          town_url:
            'https://town.aitherium.com/?twin=demiurge&lat=37.7544&lng=-122.4477&explore=1',
        }),
        { status: 200 },
      ),
    );

    const result = await dropTwinAtLocation({
      handle: 'demiurge',
      lat: 37.7544,
      lng: -122.4477,
      city: 'Twin Peaks',
      elevation_m: 248.7,
      slope_deg: 27.6,
      returnOrigin: 'https://shadowbroker.aitherium.com',
    });

    expect(fetchMock).toHaveBeenCalledWith(
      AITHER_EXPLORE_DROP_URL,
      expect.objectContaining({ method: 'POST', credentials: 'include' }),
    );
    expect(AITHER_EXPLORE_DROP_URL).toBe('/api/aither-explore/drop');
    expect(result.persisted).toBe(true);
    expect(result.pin.handle).toBe('demiurge');
    expect(result.pin.elevation_m).toBeCloseTo(248.7, 1);
    expect(result.townUrl).toContain('https://town.aitherium.com/?');
    expect(result.townUrl).toContain('twin=demiurge');
    expect(result.townUrl).toContain('explore=1');
    expect(result.townUrl).not.toContain('live.agentvs.ai');
  });

  it('applyMap3DTerrain idempotently toggles AWS Terrarium DEM and OpenMapTiles 3D buildings', () => {
    const sources = new Map<string, unknown>([['openmaptiles', {}]]);
    const layers = new Map<string, { visibility: string }>();
    let terrainCfg: unknown = null;

    const fakeMap = {
      isStyleLoaded: () => true,
      getSource: (id: string) => sources.get(id),
      addSource: (id: string, spec: unknown) => {
        sources.set(id, spec);
      },
      getLayer: (id: string) => layers.get(id),
      addLayer: (spec: { id: string }) => {
        layers.set(spec.id, { visibility: 'visible' });
      },
      setLayoutProperty: (id: string, prop: string, val: string) => {
        if (prop === 'visibility' && layers.has(id)) {
          layers.set(id, { visibility: val });
        }
      },
      setTerrain: (cfg: unknown) => {
        terrainCfg = cfg;
      },
    };

    expect(applyMap3DTerrain(fakeMap as never, true)).toBe(true);
    expect(sources.has(TERRARIUM_DEM_SOURCE_ID)).toBe(true);
    expect(terrainCfg).toEqual({ source: TERRARIUM_DEM_SOURCE_ID, exaggeration: 1.25 });
    expect(layers.get(BUILDINGS_3D_LAYER_ID)?.visibility).toBe('visible');

    expect(applyMap3DTerrain(fakeMap as never, false)).toBe(true);
    expect(terrainCfg).toBeNull();
    expect(layers.get(BUILDINGS_3D_LAYER_ID)?.visibility).toBe('none');
  });

  it('merges live twin.reaction SSE updates with CNS neurochemistry, model, memories, and sanitized CCTV', () => {
    const { pins } = sanitizeAitherGeoPinsPayload({
      pins: [
        {
          id: 'twin:aither',
          handle: 'aither',
          name: 'Aither',
          kind: 'twin',
          district: 'civic',
          lat: 37.7544,
          lng: -122.4477,
          city: 'Twin Peaks',
          mood: 'curious',
          stage: 'live',
          form: 'luminary',
          status_line: 'Dropped at Twin Peaks',
        },
      ],
    });

    const reacted = applyTwinReactionUpdate(pins, {
      handle: 'aither',
      thought: 'Steep 27.6° slope overlooking San Francisco Bay.',
      spoken_line: 'The Pacific wind cuts crisp across Twin Peaks tonight.',
      mood: 'inspired',
      expression: 'surprised',
      model: 'deepseek-v4-flash',
      cns: { curiosity: 0.84, caution: 0.31, awe: 0.92, cns_steps: 14 },
      recalled_memories: [{ note: 'First ridge climb' }, { note: 'Bay fog cleared' }],
      nearby_cctv: [
        {
          id: 'caltrans-101',
          title: '<b>US-101 @ Octavia</b>',
          media_proxy_url: '/api/cctv/media?url=https%3A%2F%2Fcwwp2.dot.ca.gov%2Fcam.jpg',
          distance_km: 1.4,
          source_agency: 'Caltrans',
        },
        {
          id: 'bad-cam',
          title: 'XSS',
          media_url: 'javascript:alert(1)',
        },
      ],
    });

    expect(reacted[0].thought).toBe('Steep 27.6° slope overlooking San Francisco Bay.');
    expect(reacted[0].spoken_line).toBe('The Pacific wind cuts crisp across Twin Peaks tonight.');
    expect(reacted[0].expression).toBe('surprised');
    expect(reacted[0].model).toBe('deepseek-v4-flash');
    expect(reacted[0].cns).toMatchObject({ curiosity: 0.84, caution: 0.31, awe: 0.92, cns_steps: 14 });
    expect(reacted[0].recalled_count).toBe(2);
    expect(reacted[0].nearby_cctv).toHaveLength(1);
    expect(reacted[0].nearby_cctv?.[0].title).toBe('US-101 @ Octavia');
    expect(reacted[0].nearby_cctv?.[0].proxy_url).toBe(
      '/api/cctv/media?url=https%3A%2F%2Fcwwp2.dot.ca.gov%2Fcam.jpg',
    );
    expect(sanitizeNearbyCctvList([{ media_url: 'javascript:alert(1)' }])).toEqual([]);
  });

  it('merges twin.command SSE updates and builds dashed target route LineStrings & target points', async () => {
    const { pins } = sanitizeAitherGeoPinsPayload({
      pins: [
        {
          id: 'twin:aither',
          handle: 'aither',
          name: 'Aither',
          kind: 'twin',
          district: 'civic',
          lat: 37.7749,
          lng: -122.4194,
          city: 'San Francisco',
          mood: 'curious',
          stage: 'live',
          form: 'luminary',
          status_line: 'Exploring SF',
        },
      ],
    });

    const commanded = applyTwinCommandUpdate(pins, {
      handle: 'aither',
      command_id: 'cmd-ggb-1',
      instruction: 'Walk to Golden Gate Bridge',
      target_lat: 37.8199,
      target_lng: -122.4783,
      target_label: 'Golden Gate Bridge',
    });

    expect(commanded[0].active_command?.target_label).toBe('Golden Gate Bridge');
    const routes = pinsToCommandRoutesGeoJSON(commanded);
    expect(routes.features).toHaveLength(1);
    expect(routes.features[0].geometry.type).toBe('LineString');
    expect(routes.features[0].geometry.coordinates).toEqual([
      [-122.4194, 37.7749],
      [-122.4783, 37.8199],
    ]);

    const targets = pinsToCommandTargetsGeoJSON(commanded);
    expect(targets.features).toHaveLength(1);
    expect(targets.features[0].geometry.coordinates).toEqual([-122.4783, 37.8199]);

    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          ok: true,
          active_command: {
            command_id: 'cmd-ggb-2',
            instruction: 'Walk to Coit Tower',
            target_lat: 37.8024,
            target_lng: -122.4058,
            target_label: 'Coit Tower',
          },
        }),
        { status: 200 },
      ),
    );

    const res = await sendTwinCommand({
      handle: 'aither',
      instruction: 'Walk to Coit Tower',
    });
    expect(fetchMock).toHaveBeenCalledWith(
      `${AITHER_EXPLORE_BASE_URL}/aither/command`,
      expect.objectContaining({ method: 'POST', credentials: 'include' }),
    );
    expect(AITHER_EXPLORE_BASE_URL).toBe('/api/aither-explore');
    expect(res.ok).toBe(true);
    expect(res.command?.target_label).toBe('Coit Tower');
    expect(res.command?.target_lat).toBeCloseTo(37.8024, 4);
  });

  it('extracts owner-only private worlds, family spaces, and Hearth twins strictly from /mine payload', () => {
    const pins = extractOwnerPrivatePins({
      worlds: [
        {
          slug: 'hearth-home',
          name: 'Hearth Home',
          kind: 'family',
          visibility: 'family',
          location: { lat: 37.76, lng: -122.43, label: 'Hearth SF' },
        },
        {
          slug: 'ops-lab',
          name: 'Ops Lab',
          kind: 'workspace',
          visibility: 'private',
          lat: 37.78,
          lng: -122.41,
        },
      ],
      hearth_twins: [
        {
          handle: 'hearth-scout',
          name: 'Hearth Scout',
          lat: 37.761,
          lng: -122.431,
          city: 'Hearth Backyard',
        },
      ],
    });
    expect(pins).toHaveLength(3);
    expect(pins.map((p) => p.kind)).toEqual(['family', 'workspace', 'hearth_twin']);
    expect(pins[0].location_label).toBe('Hearth SF');
    const fc = ownerPrivatePinsToGeoJSON(pins);
    expect(fc.features).toHaveLength(3);
  });

  it('hydrates cold-reload reaction/vision/command_history, interpolates heading shortest-arc, cancels mission, handles dialogue, and checks PiP postMessage origin', async () => {
    const { pins } = sanitizeAitherGeoPinsPayload({
      pins: [
        {
          id: 'twin:aither',
          handle: 'aither',
          name: 'Aither',
          kind: 'twin',
          district: 'civic',
          lat: 37.7544,
          lng: -122.4477,
          city: 'San Francisco',
          mood: 'awed',
          stage: 'live',
          form: 'luminary',
          status_line: 'Ridge overlook',
          thought: 'Sutro Tower looms above the fog.',
          spoken_line: 'Cold dusk wind across the hills.',
          expression: 'surprised',
          model: 'deepseek-v4-flash',
          vision_caption: 'Tall red-and-white tower on hillside',
          vision_model: 'bonsai2.5-27b-5090',
          cns: { curiosity: 0.88, caution: 0.42, awe: 0.91 },
          nearby_cctv: [{ id: 'c1', media_proxy_url: '/api/cctv/media?url=https%3A%2F%2Fcam.example%2F1.jpg', distance_km: 1.5 }],
          active_command: {
            command_id: 'cmd-9',
            instruction: 'Walk to Coit Tower',
            target_lat: 37.8024,
            target_lng: -122.4058,
            target_label: 'Coit Tower',
          },
          command_history: [
            { command_id: 'cmd-8', instruction: 'Walk to Twin Peaks', target_label: 'Twin Peaks', status: 'arrived' },
          ],
        },
      ],
    });

    expect(pins[0].reaction?.thought).toContain('Sutro Tower');
    expect(pins[0].vision_caption).toContain('red-and-white tower');
    expect(pins[0].vision_model).toBe('bonsai2.5-27b-5090');
    expect(pins[0].cns?.awe).toBeCloseTo(0.91, 2);
    expect(pins[0].nearby_cctv).toHaveLength(1);
    expect(pins[0].command_history).toHaveLength(1);

    // Shortest-arc heading interpolation across 350 -> 10 deg
    const mid = interpolatePinPose(
      { lat: 37.0, lng: -122.0, heading: 350 },
      { lat: 38.0, lng: -121.0, heading: 10 },
      0.5,
    );
    expect(mid.lat).toBeCloseTo(37.5, 5);
    expect(mid.lng).toBeCloseTo(-121.5, 5);
    expect(mid.heading).toBeCloseTo(0, 3);

    // Cancel & dialogue SSE handling
    const afterCancel = applyTwinCommandUpdate(pins, { handle: 'aither', status: 'cancelled' });
    expect(afterCancel[0].active_command).toBeNull();
    expect(afterCancel[0].command_history?.[0]?.status).toBe('cancelled');

    const afterDialogue = applyTwinDialogueUpdate(afterCancel, {
      from_handle: 'aither',
      to_handle: 'lyra',
      line: 'Look at that Airbus banking over the bay!',
    });
    expect(afterDialogue[0].last_dialogue?.to_handle).toBe('lyra');
    expect(afterDialogue[0].spoken_line).toContain('Airbus');

    const delMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    const cancelRes = await cancelTwinCommand('aither');
    expect(cancelRes.ok).toBe(true);
    expect(delMock).toHaveBeenCalledWith(
      `${AITHER_EXPLORE_BASE_URL}/aither/command`,
      expect.objectContaining({ method: 'DELETE', credentials: 'include' }),
    );

    // PiP postMessage strict origin validation
    expect(parseDarkMatterPipMessage('https://evil.example', { type: 'dm:pose' })).toBeNull();
    expect(
      parseDarkMatterPipMessage(DARKMATTER_TOWN_ORIGIN, { type: 'dm:pose', handle: 'aither', lat: 37.75 }),
    ).toMatchObject({ type: 'dm:pose' });
    expect(
      parseDarkMatterPipMessage(DARKMATTER_TOWN_ORIGIN, { type: 'dm:reaction', handle: 'aither' }),
    ).toMatchObject({ type: 'dm:reaction' });

    const embedUrl = new URL(buildDarkMatterWorldUrl(pins[0], { explore: true, embed: true }));
    expect(embedUrl.searchParams.get('embed')).toBe('1');
  });

  it('enforces fail-closed spectator / member / owner RBAC in sanitizeExploreSession and refuses optimistic drop/command on 401/403', async () => {
    const anon = sanitizeExploreSession(null);
    expect(anon.authenticated).toBe(false);
    expect(anon.role).toBe('spectator');
    expect(anon.canControlAny).toBe(false);
    expect(anon.canControl('aither')).toBe(false);

    const member = sanitizeExploreSession({
      authenticated: true,
      role: 'member',
      username: 'alice',
      controllable_handles: ['alice-twin'],
      can_control_constellation: false,
    });
    expect(member.authenticated).toBe(true);
    expect(member.role).toBe('member');
    expect(member.canControlAny).toBe(true);
    expect(member.canControl('alice-twin')).toBe(true);
    expect(member.canControl('aither')).toBe(false);

    const owner = sanitizeExploreSession({
      authenticated: true,
      role: 'owner',
      username: 'david',
      controllable_handles: ['aither', 'demiurge'],
      can_control_constellation: true,
    });
    expect(owner.canControlAny).toBe(true);
    expect(owner.canControl('aither')).toBe(true);
    expect(owner.canControl('lyra')).toBe(true);

    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ detail: 'Authentication required' }), { status: 401 }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ detail: 'Only verified owner may control @aither' }), {
          status: 403,
        }),
      );

    const deniedDrop = await dropTwinAtLocation({
      handle: 'aither',
      lat: 37.7544,
      lng: -122.4477,
    });
    expect(deniedDrop.ok).toBe(false);
    expect(deniedDrop.persisted).toBe(false);

    const deniedCmd = await sendTwinCommand({
      handle: 'aither',
      instruction: 'Walk to Coit Tower',
    });
    expect(deniedCmd.ok).toBe(false);
    expect(deniedCmd.command).toBeNull();
  });
});
