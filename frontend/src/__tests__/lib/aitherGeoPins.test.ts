import { describe, expect, it } from 'vitest';
import {
  AITHER_GEO_PIN_ENTITY_TYPE,
  applyTwinPresenceUpdate,
  applyWorldPulseUpdate,
  buildDarkMatterWorldUrl,
  buildRelayUrl,
  buildShadowBrokerReturnUrl,
  buildSpaceUrl,
  pinsToGeoJSON,
  sanitizeAitherGeoPinsPayload,
} from '@/lib/aitherGeoPins';
import { parseDeepLink } from '@/lib/universeDeepLink';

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
      zoom: 9,
      world: 'lyra',
    });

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
});
