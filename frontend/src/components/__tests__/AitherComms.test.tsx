import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  AITHER_AUTH_USER_AGENT,
  clearAitherOperatorCache,
  resolveAitherOperator,
} from '@/lib/aitherOperatorAuth';
import { GET as proxyGet, POST as proxyPost } from '@/app/api/[...path]/route';
import AitherRelayPanel from '@/components/MeshChat/AitherRelayPanel';
import AitherMeshPanel, { formatPeerSeen } from '@/components/MeshChat/AitherMeshPanel';
import InfonetTerminalPanel from '@/components/MeshChat/InfonetTerminalPanel';
import MeshChat from '@/components/MeshChat';
import type { AitherCommsStatus } from '@/components/MeshChat/types';

vi.mock('@/components/MeshChat/AgentShellPanel', () => ({
  default: function MockAgentShellPanel() {
    return <div data-testid="mock-agent-shell">MOCK AGENT SHELL</div>;
  },
}));

vi.mock('@/components/InfonetTerminal/InfonetShell', () => ({
  default: function MockInfonetShell() {
    return <div data-testid="mock-infonet-shell">MOCK INFONET SHELL</div>;
  },
}));

const AUTHENTICATED_STATUS: AitherCommsStatus = {
  ok: true,
  operator_authenticated: true,
  operator: 'david',
  aither_relay: {
    reachable: true,
    mode: 'local_sqlite',
    active_rooms: 4,
    channels: ['ops', 'threats', 'decisions', 'osint-infonet'],
  },
  aither_flux: {
    reachable: true,
    sse_enabled: true,
    stream_path: '/api/aither-comms/flux/stream',
    subscribers: 1,
  },
  aither_mesh: {
    reachable: true,
    mode: 'headscale',
    peer_count: 2,
    online_count: 2,
    overlay_cidr: '10.77.0.0/16',
    signing_algorithm: 'ed25519',
    awseal_enabled: true,
  },
  external_lanes: {
    infonet: {
      trust_tier: 'unaudited_testnet',
      label: 'UNAUDITED TOR TESTNET',
      bridge_reachable: true,
      bridge_status: 'online',
    },
    meshtastic: {
      trust_tier: 'public_rf_unencrypted',
      label: 'PUBLIC RF · UNENCRYPTED',
    },
  },
  timestamp: '2026-12-02T15:00:00Z',
};

const UNAUTHENTICATED_STATUS: AitherCommsStatus = {
  ...AUTHENTICATED_STATUS,
  operator_authenticated: false,
  operator: null,
  external_lanes: {
    ...AUTHENTICATED_STATUS.external_lanes,
    infonet: {
      ...AUTHENTICATED_STATUS.external_lanes.infonet,
      bridge_reachable: false,
      bridge_status: 'offline',
    },
  },
};

class MockEventSource {
  static instances: MockEventSource[] = [];
  url: string;
  onopen: ((ev: Event) => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  listeners = new Map<string, Array<(ev: Event) => void>>();
  closed = false;

  constructor(url: string) {
    this.url = url;
    MockEventSource.instances.push(this);
  }

  addEventListener(type: string, listener: (ev: Event) => void) {
    const arr = this.listeners.get(type) || [];
    arr.push(listener);
    this.listeners.set(type, arr);
  }

  emit(type: string, data?: unknown) {
    if (type === 'open') {
      this.onopen?.(new Event('open'));
      return;
    }
    const ev = new MessageEvent(type, {
      data: typeof data === 'string' ? data : JSON.stringify(data ?? {}),
    });
    for (const fn of this.listeners.get(type) || []) {
      fn(ev);
    }
  }

  close() {
    this.closed = true;
  }
}

describe('resolveAitherOperator & server-side proxy auth', () => {
  const savedEnv = {
    SHADOWBROKER_ADMIN_KEY: process.env.SHADOWBROKER_ADMIN_KEY,
    ADMIN_KEY: process.env.ADMIN_KEY,
    SHADOWBROKER_LAN_MODE: process.env.SHADOWBROKER_LAN_MODE,
    AITHER_IDENTITY_ME_URL: process.env.AITHER_IDENTITY_ME_URL,
    AITHER_OPERATOR_ALLOWLIST: process.env.AITHER_OPERATOR_ALLOWLIST,
    AITHER_OPERATOR_LOOPBACK_DEV: process.env.AITHER_OPERATOR_LOOPBACK_DEV,
    BACKEND_URL: process.env.BACKEND_URL,
  };

  beforeEach(() => {
    clearAitherOperatorCache();
    process.env.SHADOWBROKER_ADMIN_KEY = 'sb-super-secret-server-key-32-chars!!';
    delete process.env.ADMIN_KEY;
    process.env.SHADOWBROKER_LAN_MODE = 'true';
    process.env.AITHER_IDENTITY_ME_URL = 'https://idp.aitherium.com/auth/me';
    process.env.AITHER_OPERATOR_ALLOWLIST = 'ops@aitherium.com,david';
    delete process.env.AITHER_OPERATOR_LOOPBACK_DEV;
    process.env.BACKEND_URL = 'http://127.0.0.1:8000';
    vi.restoreAllMocks();
  });

  afterEach(() => {
    clearAitherOperatorCache();
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('fails closed for anonymous visitors without hitting IdP', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const req = new NextRequest('https://shadowbroker.aitherium.com/api/aither-comms/relay/messages', {
      method: 'POST',
      headers: { host: 'shadowbroker.aitherium.com', origin: 'https://shadowbroker.aitherium.com' },
    });

    const result = await resolveAitherOperator(req);
    expect(result.authorized).toBe(false);
    expect(result.authenticated).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('authorizes allowlisted operator via Aionyn cookie with custom User-Agent and caches for 60s', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          id: 'usr-1',
          username: 'david',
          display_name: 'David',
          email: 'ops@aitherium.com',
          role: 'member',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    const req = new NextRequest('https://shadowbroker.aitherium.com/api/aither-comms/status', {
      method: 'GET',
      headers: {
        host: 'shadowbroker.aitherium.com',
        cookie: 'aither_auth_token=tok-allowlist-123',
      },
    });

    const first = await resolveAitherOperator(req);
    expect(first.authorized).toBe(true);
    expect(first.username).toBe('david');
    expect(first.cached).toBeFalsy();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const sentHeaders = new Headers((fetchMock.mock.calls[0]?.[1] as RequestInit)?.headers);
    expect(sentHeaders.get('user-agent')).toBe(AITHER_AUTH_USER_AGENT);
    expect(sentHeaders.get('authorization')).toBe('Bearer tok-allowlist-123');

    const second = await resolveAitherOperator(req);
    expect(second.authorized).toBe(true);
    expect(second.cached).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('denies authenticated non-operator users (fail-closed)', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          id: 'usr-2',
          username: 'guest',
          email: 'guest@example.com',
          role: 'viewer',
          is_admin: false,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    const req = new NextRequest('https://shadowbroker.aitherium.com/api/aither-comms/relay/messages', {
      method: 'POST',
      headers: {
        host: 'shadowbroker.aitherium.com',
        authorization: 'Bearer guest-token-xyz',
      },
    });

    const res = await resolveAitherOperator(req);
    expect(res.authenticated).toBe(true);
    expect(res.authorized).toBe(false);
  });

  it('injects X-Admin-Key and X-Aither-Operator in proxy for verified Aionyn operator even in LAN mode', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/auth/me')) {
        return new Response(
          JSON.stringify({
            id: 'usr-admin',
            username: 'operator1',
            email: 'admin@aitherium.com',
            is_admin: true,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    const req = new NextRequest('https://shadowbroker.aitherium.com/api/aither-comms/relay/messages', {
      method: 'POST',
      body: JSON.stringify({ channel: 'ops', text: 'hello' }),
      headers: {
        host: 'shadowbroker.aitherium.com',
        origin: 'https://shadowbroker.aitherium.com',
        cookie: 'aither_auth_token=tok-admin-456',
        'x-aither-operator': 'spoofed-user',
        'content-type': 'application/json',
      },
    });

    const res = await proxyPost(req, {
      params: Promise.resolve({ path: ['aither-comms', 'relay', 'messages'] }),
    });
    expect(res.status).toBe(200);

    const backendCall = fetchMock.mock.calls.find(([u]) => String(u).includes('/api/aither-comms/relay/messages'));
    expect(backendCall).toBeDefined();
    const backendHeaders = new Headers((backendCall?.[1] as RequestInit)?.headers);
    expect(backendHeaders.get('X-Admin-Key')).toBe('sb-super-secret-server-key-32-chars!!');
    expect(backendHeaders.get('X-Aither-Operator')).toBe('operator1');
  });

  it('strips spoofed headers and withholds X-Admin-Key for anonymous internet visitors', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ detail: 'forbidden' }), {
        status: 403,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const req = new NextRequest('https://shadowbroker.aitherium.com/api/aither-comms/relay/messages', {
      method: 'POST',
      body: JSON.stringify({ channel: 'ops', text: 'intruder' }),
      headers: {
        host: 'shadowbroker.aitherium.com',
        origin: 'https://shadowbroker.aitherium.com',
        'x-admin-key': 'spoofed-key',
        'x-aither-operator': 'spoofed-op',
        'content-type': 'application/json',
      },
    });

    const res = await proxyPost(req, {
      params: Promise.resolve({ path: ['aither-comms', 'relay', 'messages'] }),
    });
    expect(res.status).toBe(403);

    const backendHeaders = new Headers((fetchMock.mock.calls[0]?.[1] as RequestInit)?.headers);
    expect(backendHeaders.get('X-Admin-Key')).toBeNull();
    expect(backendHeaders.get('X-Aither-Operator')).toBeNull();
  });

  it('streams /api/aither-comms/flux/stream without response buffering', async () => {
    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode('event: connected\ndata: {"type":"connected"}\n\n'));
        controller.close();
      },
    });
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(stream, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const req = new NextRequest('https://shadowbroker.aitherium.com/api/aither-comms/flux/stream', {
      method: 'GET',
      headers: { host: 'shadowbroker.aitherium.com' },
    });

    const res = await proxyGet(req, {
      params: Promise.resolve({ path: ['aither-comms', 'flux', 'stream'] }),
    });

    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    expect(res.headers.get('x-accel-buffering')).toBe('no');
    expect(res.headers.get('cache-control')).toContain('no-cache');
    const bodyText = await res.text();
    expect(bodyText).toContain('event: connected');
  });
});

describe('AitherRelayPanel', () => {
  beforeEach(() => {
    MockEventSource.instances = [];
    vi.stubGlobal('EventSource', MockEventSource as unknown as typeof EventSource);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('switches rooms, sends messages, summons @aither, and pins viewport', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/aither-comms/status')) {
        return new Response(JSON.stringify(AUTHENTICATED_STATUS), { status: 200 });
      }
      if (url.includes('/api/aither-comms/relay/channels')) {
        return new Response(
          JSON.stringify({
            ok: true,
            channels: [
              { id: 'ops', name: '#ops', message_count: 1, last_message_at: null, private: true },
              { id: 'threats', name: '#threats', message_count: 1, last_message_at: null, private: true },
              { id: 'decisions', name: '#decisions', message_count: 0, last_message_at: null, private: true },
              { id: 'osint-infonet', name: '#osint-infonet', message_count: 0, last_message_at: null, private: true },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.includes('/api/aither-comms/relay/messages') && (!init?.method || init.method === 'GET')) {
        const ch = url.includes('channel=threats') ? 'threats' : 'ops';
        return new Response(
          JSON.stringify({
            ok: true,
            channel: ch,
            messages: [
              {
                id: `msg-${ch}-1`,
                channel: ch,
                sender: 'aither',
                sender_role: 'agent',
                text: `Initial intel in #${ch}`,
                kind: 'message',
                signature: { alg: 'ed25519', scheme: 'awseal-v1', key_id: 'k1', sig: 'abc', verified: true },
                created_at: '2026-12-02T15:00:00Z',
                ts: Date.now() - 10_000,
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.includes('/api/aither-comms/relay/messages') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body || '{}')) as { channel: string; text: string };
        return new Response(
          JSON.stringify({
            ok: true,
            message: {
              id: 'msg-posted-2',
              channel: body.channel,
              sender: 'david',
              sender_role: 'operator',
              text: body.text,
              kind: 'message',
              signature: { alg: 'ed25519', scheme: 'awseal-v1', key_id: 'k1', sig: 'xyz', verified: true },
              created_at: '2026-12-02T15:01:00Z',
              ts: Date.now(),
            },
          }),
          { status: 200 },
        );
      }
      if (url.includes('/api/aither-comms/relay/pin') && init?.method === 'POST') {
        return new Response(
          JSON.stringify({
            ok: true,
            message: {
              id: 'msg-pin-3',
              channel: 'threats',
              sender: 'david',
              sender_role: 'operator',
              text: 'Pinned target',
              kind: 'pin',
              pin: { lat: 37.775, lon: -122.419, label: 'SF Bay Sector' },
              signature: { alg: 'ed25519', scheme: 'awseal-v1', key_id: 'k1', sig: 'pin', verified: true },
              created_at: '2026-12-02T15:02:00Z',
              ts: Date.now(),
            },
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<AitherRelayPanel active commsStatus={AUTHENTICATED_STATUS} />);

    expect(screen.getByText(/PRIVATE · RELAY · FLUX/i)).toBeTruthy();
    await waitFor(() => expect(screen.getByText('Initial intel in #ops')).toBeTruthy());

    // Emit SSE open event -> badge flips to FLUX LIVE
    act(() => {
      MockEventSource.instances[0]?.emit('open');
    });
    await waitFor(() => expect(screen.getByTestId('flux-stream-badge').textContent).toContain('FLUX LIVE'));

    // Switch room to #threats
    fireEvent.click(screen.getByRole('button', { name: /threats/i }));
    await waitFor(() => expect(screen.getByText('Initial intel in #threats')).toBeTruthy());

    // Quick @aither summon pill + send
    fireEvent.click(screen.getByRole('button', { name: /@aither/i }));
    const textarea = screen.getByPlaceholderText(/Message #threats/i) as HTMLTextAreaElement;
    expect(textarea.value).toBe('@aither ');
    fireEvent.change(textarea, { target: { value: '@aither verify radar track' } });
    fireEvent.click(screen.getByRole('button', { name: /Send to AitherRelay/i }));
    await waitFor(() => expect(screen.getByText('@aither verify radar track')).toBeTruthy());

    // Pin Viewport to Relay
    fireEvent.click(screen.getByRole('button', { name: /Pin Viewport to Relay/i }));
    await waitFor(() => expect(screen.getByText(/SF Bay Sector/i)).toBeTruthy());
  });

  it('shows Sign in with Aionyn CTA when operator is unauthenticated', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ ok: true, channels: [], messages: [] }), { status: 200 })),
    );

    render(<AitherRelayPanel active commsStatus={UNAUTHENTICATED_STATUS} />);

    const link = await screen.findByRole('link', { name: /Sign in with Aionyn/i });
    expect(link.getAttribute('href')).toBe('https://aionyn.aitherium.com');
  });
});

describe('AitherMeshPanel', () => {
  beforeEach(() => {
    MockEventSource.instances = [];
    vi.stubGlobal('EventSource', MockEventSource as unknown as typeof EventSource);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('renders live WireGuard peer roster and sends signed awseal P2P envelope', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/aither-comms/mesh/peers')) {
        return new Response(
          JSON.stringify({
            ok: true,
            mode: 'headscale',
            overlay_cidr: '10.77.0.0/16',
            peers: [
              {
                id: 'peer-1',
                hostname: 'dgx-spark',
                ip: '10.77.0.12',
                online: true,
                last_seen: '2026-12-02T15:00:00Z',
                is_local: false,
              },
              {
                id: 'peer-2',
                hostname: 'atlas-node',
                ip: '10.77.0.5',
                online: true,
                last_seen: '2026-12-02T15:00:00Z',
                is_local: true,
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.includes('/api/aither-comms/mesh/messages')) {
        return new Response(JSON.stringify({ ok: true, messages: [] }), { status: 200 });
      }
      if (url.includes('/api/aither-comms/mesh/send') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body || '{}')) as { recipient: string; text: string };
        return new Response(
          JSON.stringify({
            ok: true,
            envelope: {
              id: 'env-1',
              sender: 'david',
              recipient: body.recipient,
              text: body.text,
              signature: { alg: 'ed25519', scheme: 'awseal-v1', key_id: 'k2', sig: 'sig', verified: true },
              created_at: '2026-12-02T15:05:00Z',
              ts: Date.now(),
            },
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<AitherMeshPanel active commsStatus={AUTHENTICATED_STATUS} />);

    expect(screen.getByText(/WG 10\.77 · ED25519/i)).toBeTruthy();
    await waitFor(() => expect(screen.getByText('dgx-spark')).toBeTruthy());
    expect(screen.getByText('10.77.0.12')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /dgx-spark/i }));
    const input = screen.getByPlaceholderText(/Signed awseal envelope to dgx-spark/i);
    fireEvent.change(input, { target: { value: 'Sync inference weights' } });
    fireEvent.click(screen.getByRole('button', { name: /Send signed AitherMesh envelope/i }));

    await waitFor(() => expect(screen.getByText('AWSEAL')).toBeTruthy());
    expect(screen.getByText('Sync inference weights')).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/-\d+s/);
  });

  it('formatPeerSeen converts ISO-8601 last_seen to Unix seconds and never emits negative durations', () => {
    expect(formatPeerSeen(null)).toBe('never');
    const twoMinutesAgoIso = new Date(Date.now() - 125_000).toISOString();
    expect(formatPeerSeen(twoMinutesAgoIso)).toBe('2m');
    const slightlyInFutureIso = new Date(Date.now() + 30_000).toISOString();
    expect(formatPeerSeen(slightlyInFutureIso)).toBe('now');
    const fiveSecondsAgoIso = new Date(Date.now() - 5_000).toISOString();
    expect(formatPeerSeen(fiveSecondsAgoIso)).toMatch(/^[456]s$/);
  });
});

describe('MeshChat trust-tiered tabs & InfonetTerminalPanel', () => {
  beforeEach(() => {
    MockEventSource.instances = [];
    vi.stubGlobal('EventSource', MockEventSource as unknown as typeof EventSource);
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/api/aither-comms/status')) {
          return new Response(JSON.stringify(AUTHENTICATED_STATUS), { status: 200 });
        }
        if (url.includes('/api/aither-comms/relay/channels')) {
          return new Response(JSON.stringify({ ok: true, channels: [] }), { status: 200 });
        }
        if (url.includes('/api/aither-comms/relay/messages')) {
          return new Response(JSON.stringify({ ok: true, messages: [] }), { status: 200 });
        }
        if (url.includes('/api/aither-comms/mesh/peers')) {
          return new Response(JSON.stringify({ ok: true, peers: [] }), { status: 200 });
        }
        if (url.includes('/api/aither-comms/mesh/messages')) {
          return new Response(JSON.stringify({ ok: true, messages: [] }), { status: 200 });
        }
        return new Response(JSON.stringify({ ok: true, gates: [], channels: [], messages: [] }), { status: 200 });
      }),
    );
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('defaults to AITHER RELAY in embedded mode with zero duplicate header and switches cleanly across all 5 lanes', async () => {
    render(<MeshChat embedded expanded />);

    // Zero duplicate internal accordion header in embedded mode
    expect(screen.queryByText(/^AITHER COMMS$/i)).toBeNull();
    expect(screen.queryByText(/^MESHTASTIC CHAT$/i)).toBeNull();

    // Default lane is AITHER RELAY
    const relayTab = screen.getByRole('tab', { name: /AITHER RELAY/i });
    expect(relayTab.getAttribute('aria-selected')).toBe('true');
    expect(screen.getByText(/PRIVATE · RELAY · FLUX/i)).toBeTruthy();

    // Switch to AITHERMESH
    fireEvent.click(screen.getByRole('tab', { name: /AITHERMESH/i }));
    await waitFor(() => expect(screen.getByText(/WG 10\.77 · ED25519/i)).toBeTruthy());

    // Switch to SHELL
    fireEvent.click(screen.getByRole('tab', { name: /SHELL/i }));
    await waitFor(() => expect(screen.getByTestId('mock-agent-shell')).toBeTruthy());

    // Switch to INFONET
    fireEvent.click(screen.getByRole('tab', { name: /INFONET/i }));
    await waitFor(() => expect(screen.getByText('UNAUDITED TOR TESTNET')).toBeTruthy());
    expect(screen.getByTestId('infonet-bridge-status').textContent).toContain('online');

    // Switch to MESHTASTIC
    fireEvent.click(screen.getByRole('tab', { name: /MESHTASTIC/i }));
    await waitFor(() => expect(screen.getByText('PUBLIC RF · UNENCRYPTED')).toBeTruthy());
  });

  it('InfonetTerminalPanel shows Sign in with Aionyn when unauthenticated and hides admin-key wall when authenticated', () => {
    const { rerender } = render(
      <InfonetTerminalPanel
        active
        expanded
        wormholeBusy={false}
        operatorAuthenticated={false}
        commsStatus={UNAUTHENTICATED_STATUS}
        onExpandedChange={vi.fn()}
        onEnterWormhole={vi.fn(async () => {})}
        onTeardown={vi.fn()}
      />,
    );

    expect(screen.getByText('UNAUDITED TOR TESTNET')).toBeTruthy();
    expect(screen.getByTestId('infonet-bridge-status').textContent).toContain('offline');
    expect(screen.getByRole('link', { name: /Sign in with Aionyn/i }).getAttribute('href')).toBe(
      'https://aionyn.aitherium.com',
    );

    rerender(
      <InfonetTerminalPanel
        active
        expanded
        wormholeBusy={false}
        operatorAuthenticated
        commsStatus={AUTHENTICATED_STATUS}
        onExpandedChange={vi.fn()}
        onEnterWormhole={vi.fn(async () => {})}
        onTeardown={vi.fn()}
      />,
    );

    expect(screen.queryByRole('link', { name: /Sign in with Aionyn/i })).toBeNull();
    expect(screen.getByRole('button', { name: /ENTER WORMHOLE/i })).toBeTruthy();
  });
});
