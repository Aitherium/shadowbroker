import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AitherGeoPinPopupBody } from '@/components/map/AitherGeoPinsLayer';
import AitherWorldsDrawer from '@/components/AitherWorldsDrawer';
import { sanitizeAitherGeoPinsPayload } from '@/lib/aitherGeoPins';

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
});

describe('AitherWorldsDrawer', () => {
  it('fails closed with Aitherium ID sign-in prompt when /api/aither-worlds/mine returns 401', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ detail: 'Authentication required' }), { status: 401 }),
    );

    render(<AitherWorldsDrawer open={true} onOpenChange={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getByTestId('aither-worlds-unauth')).toBeTruthy();
    });
    expect(screen.getByTestId('aither-worlds-unauth').textContent).toContain(
      'Sign in with Aitherium ID',
    );
  });

  it('lists private workspaces & family spaces and hard-locks family creation private', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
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
        ),
      )
      .mockResolvedValueOnce(
        new Response(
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
        ),
      )
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true, worlds: [] }), { status: 200 }));

    render(<AitherWorldsDrawer open={true} onOpenChange={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getByTestId('aither-world-card-hearth-home')).toBeTruthy();
      expect(screen.getByTestId('aither-world-card-ops-lab')).toBeTruthy();
    });
    expect(screen.getByTestId('aither-world-card-hearth-home').textContent).toContain(
      'FAMILY PRIVATE',
    );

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
    const postInit = fetchMock.mock.calls[1][1] as RequestInit;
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
