import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AitherGeoPinPopupBody } from '@/components/map/AitherGeoPinsLayer';
import OwnerPrivateWorldsLayer, {
  OwnerPrivateWorldPopupBody,
} from '@/components/map/OwnerPrivateWorldsLayer';
import DarkMatterPipPanel from '@/components/map/DarkMatterPipPanel';
import AitherWorldsDrawer from '@/components/AitherWorldsDrawer';
import {
  applyTwinCommandUpdate,
  applyTwinReactionUpdate,
  sanitizeAitherGeoPinsPayload,
  sanitizeExploreSession,
} from '@/lib/aitherGeoPins';
import { extractOwnerPrivatePins, ownerPrivatePinsToGeoJSON } from '@/lib/aitherWorlds';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('AitherGeoPinPopupBody', () => {
  it('renders pin details and links directly to town.aitherium.com DarkMatter 3D World', () => {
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
          mood: 'focused',
          stage: 'awakened',
          form: 'luminary',
          status_line: 'Live sovereign mesh sync',
          elevation_m: 248.7,
          slope_deg: 27.6,
          space_url: '/spaces/view/?h=aither',
          relay_channel: '#space-aither',
          darkmatter_url: 'https://town.aitherium.com/?twin=aither',
        },
      ],
    });

    const onEnter = vi.fn();
    const onToggleFollow = vi.fn();
    render(
      <AitherGeoPinPopupBody
        pin={pins[0]}
        streamStatus="live"
        following={false}
        onToggleFollow={onToggleFollow}
        onEnterDarkMatter={onEnter}
      />,
    );

    const popup = screen.getByTestId('aither-geo-pin-popup');
    expect(popup.textContent).toContain('Aither');
    expect(popup.textContent).toContain('@aither');
    expect(popup.textContent).toContain('San Francisco, US');
    expect(popup.textContent).toContain('Live sovereign mesh sync');
    expect(popup.textContent).toContain('249m');
    expect(popup.textContent).toContain('27.6°');

    const dmBtn = screen.getByTestId('enter-darkmatter-btn') as HTMLAnchorElement;
    expect(dmBtn.href).toMatch(/^https:\/\/town\.aitherium\.com\/\?/);
    expect(dmBtn.href).toContain('twin=aither');
    expect(dmBtn.href).toContain('lat=37.775');
    expect(dmBtn.href).toContain('lng=-122.419');
    expect(dmBtn.href).toContain('explore=1');
    expect(dmBtn.href).not.toContain('live.agentvs.ai');

    fireEvent.click(screen.getByTestId('follow-twin-btn'));
    expect(onToggleFollow).toHaveBeenCalledWith('aither');

    const spaceLink = screen.getByTestId('open-space-link') as HTMLAnchorElement;
    expect(spaceLink.href).toBe('https://app.aitherium.com/spaces/view/?h=aither');

    const relayLink = screen.getByTestId('open-relay-link') as HTMLAnchorElement;
    expect(relayLink.href).toBe('https://app.aitherium.com/relay?channel=%23space-aither');

    dmBtn.addEventListener('click', (e) => e.preventDefault());
    fireEvent.click(dmBtn);
    expect(onEnter).toHaveBeenCalledTimes(1);
    expect(onEnter.mock.calls[0][0].handle).toBe('aither');
  });

  it('renders live situated thought, CNS neurochemistry pills, honest model badge, and nearest CCTV preview', () => {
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
          elevation_m: 248.7,
          slope_deg: 27.6,
        },
      ],
    });
    const reacted = applyTwinReactionUpdate(pins, {
      handle: 'aither',
      thought: 'Ridge wind picking up at 249m elevation.',
      spoken_line: 'Watching seven flights bank over San Francisco Bay.',
      expression: 'surprised',
      model: 'deepseek-v4-flash',
      cns: { curiosity: 0.85, awe: 0.91, caution: 0.24 },
      recalled_count: 3,
      nearby_cctv: [
        {
          id: 'sf-cam-1',
          title: 'US-101 @ Octavia St',
          proxy_url: '/api/cctv/media?url=https%3A%2F%2Fcwwp2.dot.ca.gov%2Fcam.jpg',
          distance_km: 1.2,
          source_agency: 'Caltrans',
        },
      ],
    });

    render(<AitherGeoPinPopupBody pin={reacted[0]} streamStatus="live" />);

    const panel = screen.getByTestId('aither-reaction-panel');
    expect(panel.textContent).toContain('Watching seven flights bank over San Francisco Bay.');
    expect(panel.textContent).toContain('Ridge wind picking up at 249m elevation.');
    expect(panel.textContent).toContain('3 mem');
    expect(screen.getByTestId('aither-reaction-model').textContent).toBe('deepseek-v4-flash');

    const cns = screen.getByTestId('aither-cns-pills');
    expect(cns.textContent).toContain('Curiosity');
    expect(cns.textContent).toContain('85%');
    expect(cns.textContent).toContain('Awe');
    expect(cns.textContent).toContain('91%');
    expect(cns.textContent).toContain('Caution');
    expect(cns.textContent).toContain('24%');

    const cctv = screen.getByTestId('aither-nearby-cctv');
    expect(cctv.textContent).toContain('US-101 @ Octavia St');
    expect(cctv.textContent).toContain('1.2km');
    const img = cctv.querySelector('img');
    expect(img?.getAttribute('src')).toContain('/api/cctv/media?url=');
  });

  it('submits direct natural-language twin command and renders nearby POIs fallback when no CCTV exists', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          ok: true,
          active_command: {
            command_id: 'cmd-1',
            instruction: 'Walk to Golden Gate Bridge',
            target_lat: 37.8199,
            target_lng: -122.4783,
            target_label: 'Golden Gate Bridge',
          },
        }),
        { status: 200 },
      ),
    );
    const { pins } = sanitizeAitherGeoPinsPayload({
      pins: [
        {
          id: 'twin:aither',
          handle: 'aither',
          name: 'Aither',
          kind: 'twin',
          district: 'civic',
          lat: 47.3769,
          lng: 8.5417,
          city: 'Zurich',
          mood: 'curious',
          stage: 'live',
          form: 'luminary',
          status_line: 'Exploring Zurich',
          pois: [
            { name: 'Bahnhofbrücke', category: 'landmark', distance_km: 0.1 },
            { name: 'Lindenhof', category: 'landmark', distance_km: 0.4 },
          ],
        },
      ],
    });
    const commanded = applyTwinCommandUpdate(pins, {
      handle: 'aither',
      command_id: 'cmd-0',
      instruction: 'Head to Lindenhof',
      target_lat: 47.373,
      target_lng: 8.541,
      target_label: 'Lindenhof',
    });

    const onCommandSent = vi.fn();
    const onCommandCancelled = vi.fn();
    const onOpenPip = vi.fn();
    const ownerSession = sanitizeExploreSession({
      authenticated: true,
      role: 'owner',
      username: 'david',
      controllable_handles: ['aither'],
      can_control_constellation: true,
    });
    render(
      <AitherGeoPinPopupBody
        pin={commanded[0]}
        streamStatus="live"
        exploreSession={ownerSession}
        onCommandSent={onCommandSent}
        onCommandCancelled={onCommandCancelled}
        onOpenPip={onOpenPip}
      />,
    );

    expect(screen.getByTestId('aither-owner-badge').textContent).toContain('OWNER');
    expect(screen.queryByTestId('aither-live-watch-badge')).toBeNull();
    expect(screen.getByTestId('aither-active-command').textContent).toContain('Lindenhof');
    expect(screen.getByTestId('aither-nearby-pois').textContent).toContain('Bahnhofbrücke');

    fireEvent.click(screen.getByTestId('open-darkmatter-pip-btn'));
    expect(onOpenPip).toHaveBeenCalledTimes(1);

    fireEvent.change(screen.getByTestId('aither-command-input'), {
      target: { value: 'Walk to Golden Gate Bridge' },
    });
    fireEvent.submit(screen.getByTestId('aither-command-form'));

    await waitFor(() => {
      expect(onCommandSent).toHaveBeenCalledWith(
        'aither',
        expect.objectContaining({ target_label: 'Golden Gate Bridge' }),
      );
    });
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/aither-explore/aither/command',
      expect.objectContaining({ method: 'POST', credentials: 'include' }),
    );

    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    fireEvent.click(screen.getByTestId('aither-command-cancel'));
    await waitFor(() => {
      expect(onCommandCancelled).toHaveBeenCalledWith('aither');
    });
  });

  it('hides command & cancel controls for spectators and signed-in non-owners while keeping LIVE WATCH observation intact', () => {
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
          status_line: 'Watching the bay',
          pois: [{ name: 'Sutro Tower', category: 'landmark', distance_km: 0.7 }],
        },
      ],
    });
    const commanded = applyTwinCommandUpdate(pins, {
      handle: 'aither',
      command_id: 'cmd-spec-1',
      instruction: 'Walk to Golden Gate Bridge',
      target_lat: 37.8199,
      target_lng: -122.4783,
      target_label: 'Golden Gate Bridge',
    });

    // 1. Anonymous spectator
    const { rerender } = render(
      <AitherGeoPinPopupBody
        pin={commanded[0]}
        streamStatus="live"
        onToggleFollow={vi.fn()}
        onOpenPip={vi.fn()}
      />,
    );

    expect(screen.getByTestId('aither-live-watch-badge').textContent).toContain('LIVE WATCH');
    expect(screen.queryByTestId('aither-owner-badge')).toBeNull();
    expect(screen.queryByTestId('aither-command-form')).toBeNull();
    expect(screen.queryByTestId('aither-command-cancel')).toBeNull();
    expect(screen.getByTestId('aither-spectator-notice').textContent).toContain('Owner-controlled');
    expect(
      (screen.getByTestId('aither-spectator-login-link') as HTMLAnchorElement).href,
    ).toBe('https://app.aitherium.com/login');

    // Read-only observation remains 100% available
    expect(screen.getByTestId('aither-active-command').textContent).toContain('Golden Gate Bridge');
    expect(screen.getByTestId('follow-twin-btn')).toBeTruthy();
    expect(screen.getByTestId('open-darkmatter-pip-btn')).toBeTruthy();
    expect(screen.getByTestId('enter-darkmatter-btn')).toBeTruthy();
    expect(screen.getByTestId('aither-nearby-pois').textContent).toContain('Sutro Tower');

    // 2. Signed-in non-owner Aionyn member watching @aither
    const nonOwnerMember = sanitizeExploreSession({
      authenticated: true,
      role: 'member',
      username: 'alice',
      controllable_handles: ['alice-twin'],
      can_control_constellation: false,
    });
    rerender(
      <AitherGeoPinPopupBody
        pin={commanded[0]}
        streamStatus="live"
        exploreSession={nonOwnerMember}
        onToggleFollow={vi.fn()}
        onOpenPip={vi.fn()}
      />,
    );
    expect(screen.getByTestId('aither-live-watch-badge').textContent).toContain('LIVE WATCH');
    expect(screen.queryByTestId('aither-command-form')).toBeNull();
    expect(screen.queryByTestId('aither-command-cancel')).toBeNull();
    expect(screen.getByTestId('aither-spectator-notice').textContent).toContain(
      'Watching @aither (Owner-Controlled)',
    );
    expect(screen.queryByTestId('aither-spectator-login-link')).toBeNull();

    // 3. Same Aionyn member viewing THEIR OWN twin -> unlocked with ✓ YOUR TWIN
    const ownPin = { ...commanded[0], id: 'twin:alice-twin', handle: 'alice-twin', name: 'Alice Twin' };
    rerender(
      <AitherGeoPinPopupBody
        pin={ownPin}
        streamStatus="live"
        exploreSession={nonOwnerMember}
        onToggleFollow={vi.fn()}
        onOpenPip={vi.fn()}
      />,
    );
    expect(screen.getByTestId('aither-owner-badge').textContent).toContain('YOUR TWIN');
    expect(screen.getByTestId('aither-command-form')).toBeTruthy();
    expect(screen.getByTestId('aither-command-cancel')).toBeTruthy();
  });
});

describe('OwnerPrivateWorldsLayer (fail-closed CP002)', () => {
  it('renders ZERO DOM nodes when unauthenticated (401 fail-closed)', () => {
    const pins = extractOwnerPrivatePins({
      worlds: [
        {
          slug: 'hearth-home',
          name: 'Hearth Home',
          kind: 'family',
          visibility: 'family',
          lat: 37.76,
          lng: -122.43,
        },
      ],
    });
    const { container } = render(
      <OwnerPrivateWorldsLayer
        state={{
          authenticated: false,
          pins,
          geojson: ownerPrivatePinsToGeoJSON(pins),
          loading: false,
        }}
        visible={true}
        onSelectPin={vi.fn()}
      />,
    );
    expect(container.innerHTML).toBe('');
  });

  it('renders OwnerPrivateWorldPopupBody with owner-only badge and Hearth 3D Spatial bridge for authenticated family space', () => {
    const [familyPin] = extractOwnerPrivatePins({
      worlds: [
        {
          slug: 'hearth-home',
          name: 'Hearth Home',
          kind: 'family',
          visibility: 'family',
          location: { lat: 37.76, lng: -122.43, label: 'Hearth SF' },
        },
      ],
    });
    const onOpenHearthPip = vi.fn();
    render(
      <OwnerPrivateWorldPopupBody
        pin={familyPin}
        hearthSummary={{
          homeName: 'Hearth Home',
          roomCount: 4,
          apAnchorCount: 3,
          rttAnchorCount: 3,
          liveDeviceCount: 2,
          activeRoom: 'Office',
          sampleCount: 18,
          updatedAt: '2026-12-04T08:00:00Z',
        }}
        onOpenHearthPip={onOpenHearthPip}
      />,
    );
    const popup = screen.getByTestId('owner-private-world-popup');
    expect(popup.textContent).toContain('Hearth Home');
    expect(popup.textContent).toContain('🏡 Family');
    expect(popup.textContent).toContain('Owner-only');

    const spatial = screen.getByTestId('owner-hearth-spatial-card');
    expect(spatial.textContent).toContain('Rooms: 4');
    expect(spatial.textContent).toContain('Nest RTT APs: 3');
    expect(spatial.textContent).toContain('Live Devices: 2');
    expect(spatial.textContent).toContain('Active: Office');

    const enterHearth = screen.getByTestId('enter-hearth-3d-btn') as HTMLAnchorElement;
    expect(enterHearth.href).toMatch(/^https:\/\/town\.aitherium\.com\/\?mode=hearth/);
    fireEvent.click(screen.getByTestId('open-hearth-3d-pip-btn'));
    expect(onOpenHearthPip).toHaveBeenCalledTimes(1);
  });

  it('renders DarkMatterPipPanel in mode="hearth" embedding town.aitherium.com/?mode=hearth&embed=1', () => {
    render(
      <DarkMatterPipPanel
        mode="hearth"
        hearthSummary={{
          homeName: 'Hearth Home',
          roomCount: 4,
          apAnchorCount: 3,
          rttAnchorCount: 3,
          liveDeviceCount: 2,
          activeRoom: 'Office',
          sampleCount: 18,
          updatedAt: null,
        }}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByTestId('hearth-pip-header').textContent).toContain('3D HEARTH');
    const iframe = screen.getByTestId('darkmatter-pip-iframe') as HTMLIFrameElement;
    expect(iframe.src).toContain('https://town.aitherium.com/?mode=hearth&embed=1');
    const popout = screen.getByTestId('darkmatter-pip-popout') as HTMLAnchorElement;
    expect(popout.href).toContain('https://town.aitherium.com/?mode=hearth');
    expect(popout.href).not.toContain('embed=1');
  });
});

describe('AitherWorldsDrawer', () => {
  it('fails closed with Aitherium ID sign-in prompt, ZERO /api/aither-hearth calls, and ZERO Hearth 3D buttons when /api/aither-worlds/mine returns 401', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ detail: 'Authentication required' }), { status: 401 }),
    );

    render(<AitherWorldsDrawer open={true} onOpenChange={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getByTestId('aither-worlds-unauth')).toBeTruthy();
    });
    expect(screen.getByTestId('aither-worlds-unauth').textContent).toContain(
      'Sign in with Aitherium ID',
    );
    expect(screen.queryByTestId('drawer-hearth-spatial-card')).toBeNull();
    expect(screen.queryByTestId('drawer-hearth-iot-shield')).toBeNull();
    expect(screen.queryByTestId('drawer-enter-hearth-3d-btn')).toBeNull();
    expect(screen.queryByTestId('drawer-open-hearth-3d-pip-btn')).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toBe('/api/aither-worlds/mine');
  });

  it('lists private workspaces & family spaces, renders owner Hearth 3D Spatial card, and hard-locks family creation private', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url === '/api/aither-worlds/mine') {
        return new Response(
          JSON.stringify({
            ok: true,
            worlds: [
              {
                slug: 'hearth-home',
                name: 'Hearth Home',
                kind: 'family',
                visibility: 'family',
                public_listing: false,
                relay_channel: '#family-hearth-home',
              },
              {
                slug: 'ops-lab',
                name: 'Ops Lab',
                kind: 'workspace',
                visibility: 'private',
                public_listing: false,
                relay_channel: '#ops-lab',
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url === '/api/aither-hearth/floorplan') {
        return new Response(
          JSON.stringify({
            home_name: 'Hearth Home',
            rooms: [{ room_id: 'r1' }, { room_id: 'r2' }, { room_id: 'r3' }, { room_id: 'r4' }],
            ap_anchors: [
              { bssid_hash: 'a1', supports_rtt: true },
              { bssid_hash: 'a2', supports_rtt: true },
              { bssid_hash: 'a3', supports_rtt: true },
            ],
            live_devices: [
              { device_id: 'pixel', room_name: 'Office' },
              { device_id: 'watch', room_name: 'Office' },
            ],
            aither_indoor: { room_name: 'Office' },
            rtt_anchor_count: 3,
          }),
          { status: 200 },
        );
      }
      if (url === '/api/aither-hearth/iot/devices') {
        return new Response(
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
          { status: 200 },
        );
      }
      if (url === '/api/aither-hearth/iot/scan' && init?.method === 'POST') {
        return new Response(
          JSON.stringify({
            ok: true,
            newly_discovered_count: 1,
            auto_quarantined_count: 0,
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
          { status: 200 },
        );
      }
      if (url === '/api/aither-hearth/iot/devices/tuya-plug-1/quarantine' && init?.method === 'POST') {
        return new Response(
          JSON.stringify({
            ok: true,
            adapter_action: { applied: false, note: 'Quarantined tuya-plug-1 into VLAN 30 (local policy)' },
          }),
          { status: 200 },
        );
      }
      if (url === '/api/aither-worlds/hearth-home/link-openaw' && init?.method === 'POST') {
        return new Response(
          JSON.stringify({
            ok: true,
            openaw_url: 'https://www.openaw.org/p/hearth-family',
          }),
          { status: 200 },
        );
      }
      if (url === '/api/aither-worlds/create' && init?.method === 'POST') {
        return new Response(
          JSON.stringify({
            ok: true,
            world: {
              slug: 'weekend-cabin',
              name: 'Weekend Cabin',
              kind: 'family',
              visibility: 'family',
              public_listing: false,
              relay_channel: '#family-weekend-cabin',
            },
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ detail: 'not found' }), { status: 404 });
    });

    const onOpenHearthPip = vi.fn();
    const onOpenChange = vi.fn();
    render(
      <AitherWorldsDrawer
        open={true}
        onOpenChange={onOpenChange}
        onOpenHearthPip={onOpenHearthPip}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId('aither-world-card-hearth-home')).toBeTruthy();
      expect(screen.getByTestId('aither-world-card-ops-lab')).toBeTruthy();
      expect(screen.getByTestId('drawer-hearth-spatial-card')).toBeTruthy();
      expect(screen.getByTestId('drawer-hearth-spatial-stats').textContent).toContain('Rooms: 4');
    });

    expect(screen.getByTestId('drawer-hearth-spatial-stats').textContent).toContain(
      'Nest RTT APs: 3',
    );
    expect(screen.getByTestId('drawer-hearth-spatial-stats').textContent).toContain(
      'Live Devices: 2',
    );
    expect(screen.getByTestId('drawer-hearth-spatial-stats').textContent).toContain(
      'Active Room: Office',
    );
    expect(
      (screen.getByTestId('drawer-enter-hearth-3d-btn') as HTMLAnchorElement).href,
    ).toMatch(/^https:\/\/town\.aitherium\.com\/\?mode=hearth/);

    fireEvent.click(screen.getByTestId('drawer-open-hearth-3d-pip-btn'));
    expect(onOpenHearthPip).toHaveBeenCalledTimes(1);
    expect(onOpenHearthPip.mock.calls[0][0]).toMatchObject({
      roomCount: 4,
      rttAnchorCount: 3,
      liveDeviceCount: 2,
      activeRoom: 'Office',
    });

    expect(screen.getByTestId('aither-world-card-hearth-home').textContent).toContain(
      'FAMILY PRIVATE',
    );

    // Owner IoT VLAN Shield: summary + Scan LAN IoT + 1-tap Quarantine
    expect(screen.getByTestId('drawer-hearth-iot-stats').textContent).toContain('VLAN 30');
    expect(screen.getByTestId('drawer-hearth-iot-stats').textContent).toContain('2 Quarantined');
    expect(screen.getByTestId('drawer-hearth-iot-stats').textContent).toContain('1 Unisolated');

    fireEvent.click(screen.getByTestId('drawer-iot-scan-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('drawer-iot-feedback').textContent).toContain('Scan complete');
    });

    fireEvent.click(screen.getByTestId('drawer-iot-quarantine-tuya-plug-1'));
    await waitFor(() => {
      expect(screen.getByTestId('drawer-hearth-iot-stats').textContent).toContain('3 Quarantined');
      expect(screen.getByTestId('drawer-hearth-iot-stats').textContent).toContain('0 Unisolated');
    });

    // Inline Link openAW on private world card
    fireEvent.click(screen.getByTestId('link-openaw-toggle-hearth-home'));
    fireEvent.change(screen.getByTestId('link-openaw-input-hearth-home'), {
      target: { value: 'hearth-family' },
    });
    fireEvent.submit(screen.getByTestId('link-openaw-form-hearth-home'));
    await waitFor(() => {
      expect(
        (screen.getByTestId('world-openaw-link-hearth-home') as HTMLAnchorElement).href,
      ).toBe('https://www.openaw.org/p/hearth-family');
    });

    fireEvent.click(screen.getByTestId('aither-worlds-create-toggle'));
    fireEvent.click(screen.getByRole('button', { name: 'Family Space' }));
    fireEvent.change(screen.getByPlaceholderText('e.g. Hearth Home'), {
      target: { value: 'Weekend Cabin' },
    });
    fireEvent.submit(screen.getByTestId('aither-worlds-create-form'));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/aither-worlds/create',
        expect.objectContaining({ method: 'POST' }),
      );
    });
    const createCall = fetchMock.mock.calls.find((c) => String(c[0]) === '/api/aither-worlds/create');
    const postInit = createCall?.[1] as RequestInit;
    const sent = JSON.parse(String(postInit.body));
    expect(sent).toMatchObject({
      kind: 'family',
      name: 'Weekend Cabin',
      slug: 'weekend-cabin',
      visibility: 'family',
      public_listing: false,
    });
  });
});
