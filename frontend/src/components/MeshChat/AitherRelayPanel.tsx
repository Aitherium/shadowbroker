'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  Hash,
  Lock,
  MapPin,
  Radio,
  Send,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { timeAgo } from './utils';
import {
  AIONYN_SIGN_IN_URL,
  type AitherCommsStatus,
  type AitherRelayChannel,
  type AitherRelayMessage,
} from './types';

const DEFAULT_ROOMS: AitherRelayChannel[] = [
  { id: 'ops', name: '#ops', topic: 'Live operations & coordination', message_count: 0, last_message_at: null, private: true },
  { id: 'threats', name: '#threats', topic: 'Threat intel & alerts', message_count: 0, last_message_at: null, private: true },
  { id: 'decisions', name: '#decisions', topic: 'Operator decisions & approvals', message_count: 0, last_message_at: null, private: true },
  { id: 'osint-infonet', name: '#osint-infonet', topic: 'External OSINT triage', message_count: 0, last_message_at: null, private: true },
];

export interface AitherRelayPanelProps {
  active: boolean;
  commsStatus?: AitherCommsStatus | null;
  onStatusLoaded?: (status: AitherCommsStatus) => void;
  onFlyTo?: (lat: number, lng: number) => void;
  viewport?: { lat: number; lon: number; label?: string } | null;
}

function normalizeChannelId(raw: string): string {
  return String(raw || 'ops').trim().replace(/^#+/, '').toLowerCase() || 'ops';
}

function mergeMessages(prev: AitherRelayMessage[], incoming: AitherRelayMessage[]): AitherRelayMessage[] {
  const byId = new Map<string, AitherRelayMessage>();
  for (const m of prev) {
    byId.set(m.id, m);
  }
  for (const m of incoming) {
    byId.set(m.id, m);
  }
  return Array.from(byId.values()).sort((a, b) => (a.ts || 0) - (b.ts || 0));
}

function normalizeUnixSeconds(ts: number): number {
  return ts > 1e11 ? ts / 1000 : ts;
}

function formatMessageTime(msg: AitherRelayMessage): string {
  let seconds = NaN;
  if (typeof msg.ts === 'number' && Number.isFinite(msg.ts) && msg.ts > 0) {
    seconds = normalizeUnixSeconds(msg.ts);
  } else if (msg.created_at) {
    const parsedMs = Date.parse(msg.created_at);
    if (Number.isFinite(parsedMs)) {
      seconds = parsedMs / 1000;
    }
  }
  if (!Number.isFinite(seconds)) return 'now';
  if (Date.now() / 1000 - seconds < 1) return 'now';
  return timeAgo(seconds);
}

export default function AitherRelayPanel({
  active,
  commsStatus,
  onStatusLoaded,
  onFlyTo,
  viewport,
}: AitherRelayPanelProps) {
  const [rooms, setRooms] = useState<AitherRelayChannel[]>(DEFAULT_ROOMS);
  const [activeChannel, setActiveChannel] = useState<string>('ops');
  const [messages, setMessages] = useState<AitherRelayMessage[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [draft, setDraft] = useState<string>('');
  const [sending, setSending] = useState<boolean>(false);
  const [pinning, setPinning] = useState<boolean>(false);
  const [pinNotice, setPinNotice] = useState<string>('');
  const [error, setError] = useState<string>('');
  const [fluxState, setFluxState] = useState<'live' | 'poll'>('poll');
  const [localStatus, setLocalStatus] = useState<AitherCommsStatus | null>(commsStatus ?? null);

  const feedEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const activeChannelRef = useRef<string>(activeChannel);
  const fetchGenRef = useRef<number>(0);

  useEffect(() => {
    activeChannelRef.current = activeChannel;
  }, [activeChannel]);

  useEffect(() => {
    if (commsStatus) {
      setLocalStatus(commsStatus);
    }
  }, [commsStatus]);

  const effectiveStatus = commsStatus ?? localStatus;
  const operatorAuthenticated = Boolean(effectiveStatus?.operator_authenticated);
  const operatorName = effectiveStatus?.operator || '';

  const fetchStatusAndChannels = useCallback(async () => {
    try {
      const [statusRes, channelsRes] = await Promise.all([
        fetch('/api/aither-comms/status', { cache: 'no-store' }),
        fetch('/api/aither-comms/relay/channels', { cache: 'no-store' }),
      ]);
      if (statusRes.ok) {
        const statusData = (await statusRes.json()) as AitherCommsStatus;
        setLocalStatus(statusData);
        onStatusLoaded?.(statusData);
      }
      if (channelsRes.ok) {
        const chData = (await channelsRes.json()) as { channels?: AitherRelayChannel[] };
        if (Array.isArray(chData.channels) && chData.channels.length > 0) {
          setRooms(chData.channels);
        }
      }
    } catch {
      // Keep defaults and fail gracefully
    }
  }, [onStatusLoaded]);

  const fetchMessages = useCallback(async (channel: string, silent = false) => {
    const gen = ++fetchGenRef.current;
    if (!silent) setLoading(true);
    try {
      const res = await fetch(
        `/api/aither-comms/relay/messages?channel=${encodeURIComponent(channel)}&limit=50`,
        { cache: 'no-store' },
      );
      if (!res.ok) {
        if (!silent && res.status !== 401 && res.status !== 403) {
          setError(`Relay read failed (${res.status})`);
        }
        return;
      }
      const data = (await res.json()) as { messages?: AitherRelayMessage[] };
      if (Array.isArray(data.messages) && gen === fetchGenRef.current) {
        setMessages(data.messages);
        setError('');
      }
    } catch {
      if (!silent) {
        setError('AitherRelay unreachable — retrying in poll mode.');
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!active) return;
    void fetchStatusAndChannels();
  }, [active, fetchStatusAndChannels]);

  useEffect(() => {
    if (!active) return;
    void fetchMessages(activeChannel);
  }, [active, activeChannel, fetchMessages]);

  // Live AitherFlux SSE subscription with automatic poll fallback
  useEffect(() => {
    if (!active) return;
    let es: EventSource | null = null;
    let closed = false;

    const handleIncomingEvent = (rawData: string) => {
      try {
        const parsed = JSON.parse(rawData) as {
          type?: string;
          message?: AitherRelayMessage;
          payload?: { message?: AitherRelayMessage } & Partial<AitherRelayMessage>;
        } & Partial<AitherRelayMessage>;

        const msg: AitherRelayMessage | null =
          parsed.message ??
          parsed.payload?.message ??
          (parsed.id && parsed.channel && typeof parsed.text === 'string'
            ? (parsed as AitherRelayMessage)
            : null);

        if (msg && normalizeChannelId(msg.channel) === activeChannelRef.current) {
          setMessages((prev) => mergeMessages(prev, [msg]));
        }
      } catch {
        // Ignore malformed SSE chunks or keepalive payloads
      }
    };

    if (typeof EventSource !== 'undefined') {
      try {
        es = new EventSource('/api/aither-comms/flux/stream');
        es.onopen = () => {
          if (!closed) setFluxState('live');
        };
        es.addEventListener('connected', () => {
          if (!closed) setFluxState('live');
        });
        es.addEventListener('shadowbroker.relay.message', (evt) => {
          if (!closed && evt instanceof MessageEvent) {
            setFluxState('live');
            handleIncomingEvent(String(evt.data || ''));
          }
        });
        es.addEventListener('shadowbroker.intercept.pin', (evt) => {
          if (!closed && evt instanceof MessageEvent) {
            setFluxState('live');
            handleIncomingEvent(String(evt.data || ''));
          }
        });
        es.onmessage = (evt) => {
          if (!closed) {
            handleIncomingEvent(String(evt.data || ''));
          }
        };
        es.onerror = () => {
          if (!closed) setFluxState('poll');
        };
      } catch {
        setFluxState('poll');
      }
    } else {
      setFluxState('poll');
    }

    const pollTimer = window.setInterval(() => {
      if (!closed && fluxState === 'poll') {
        void fetchMessages(activeChannelRef.current, true);
      }
    }, 15_000);

    return () => {
      closed = true;
      window.clearInterval(pollTimer);
      es?.close();
    };
  }, [active, fetchMessages, fluxState]);

  // Auto-scroll to newest message
  useEffect(() => {
    feedEndRef.current?.scrollIntoView?.({ behavior: 'smooth' });
  }, [messages.length, activeChannel]);

  const handleSend = useCallback(async () => {
    const trimmed = draft.trim();
    if (!trimmed || sending || !operatorAuthenticated) return;
    fetchGenRef.current += 1;
    setSending(true);
    setError('');
    try {
      const res = await fetch('/api/aither-comms/relay/messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          channel: activeChannel,
          text: trimmed,
        }),
      });
      if (res.status === 401 || res.status === 403) {
        setError('Operator authentication required. Sign in with Aionyn to post.');
        return;
      }
      if (!res.ok) {
        setError(`Send failed (${res.status})`);
        return;
      }
      const data = (await res.json()) as { message?: AitherRelayMessage };
      if (data.message) {
        setMessages((prev) => mergeMessages(prev, [data.message!]));
      }
      setDraft('');
    } catch {
      setError('Failed to send message to AitherRelay.');
    } finally {
      setSending(false);
    }
  }, [activeChannel, draft, operatorAuthenticated, sending]);

  const handleSummonAither = useCallback(() => {
    setDraft((prev) => {
      const trimmed = prev.trimStart();
      if (trimmed.toLowerCase().startsWith('@aither')) return prev;
      return prev ? `@aither ${prev}` : '@aither ';
    });
    window.setTimeout(() => inputRef.current?.focus(), 0);
  }, []);

  const handlePinViewport = useCallback(async () => {
    if (pinning || !operatorAuthenticated) return;
    fetchGenRef.current += 1;
    setPinning(true);
    setError('');
    setPinNotice('');
    try {
      const lat = viewport?.lat ?? 37.7749;
      const lon = viewport?.lon ?? -122.4194;
      const label = viewport?.label || `Viewport ${lat.toFixed(3)}, ${lon.toFixed(3)}`;
      const res = await fetch('/api/aither-comms/relay/pin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lat,
          lon,
          label,
          source: 'viewport',
          channel: activeChannel,
          summary: draft.trim() || `Tactical viewport pinned to #${activeChannel}`,
          create_decision_card: activeChannel === 'decisions',
        }),
      });
      if (res.status === 401 || res.status === 403) {
        setError('Operator authentication required to pin viewport.');
        return;
      }
      if (!res.ok) {
        setError(`Pin failed (${res.status})`);
        return;
      }
      const data = (await res.json()) as { message?: AitherRelayMessage };
      if (data.message) {
        setMessages((prev) => mergeMessages(prev, [data.message!]));
      }
      setPinNotice(`Pinned to #${activeChannel}`);
      window.setTimeout(() => setPinNotice(''), 3000);
    } catch {
      setError('Could not pin viewport to AitherRelay.');
    } finally {
      setPinning(false);
    }
  }, [activeChannel, draft, operatorAuthenticated, pinning, viewport]);

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-[#07080B] text-slate-100">
      {/* Trust & Flux Status Header */}
      <div className="flex items-center justify-between gap-2 px-3 py-1.5 bg-[#0C0E13] border-b border-white/[0.08] shrink-0">
        <div className="flex items-center gap-1.5 min-w-0">
          <ShieldCheck size={12} className="text-emerald-400 shrink-0" />
          <span className="text-[10px] font-mono tracking-[0.14em] text-emerald-300 uppercase truncate">
            PRIVATE · RELAY · FLUX
          </span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <span
            data-testid="flux-stream-badge"
            className={`inline-flex items-center gap-1 px-1.5 py-0.5 text-[9px] font-mono tracking-[0.14em] border ${
              fluxState === 'live'
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                : 'border-amber-500/35 bg-amber-500/10 text-amber-300'
            }`}
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                fluxState === 'live' ? 'bg-emerald-400 animate-pulse' : 'bg-amber-400'
              }`}
            />
            {fluxState === 'live' ? 'FLUX LIVE' : 'POLL'}
          </span>
        </div>
      </div>

      {/* Room Selector Bar */}
      <div className="flex items-center gap-1 px-2.5 py-1.5 bg-[#0A0C11] border-b border-white/[0.08] overflow-x-auto styled-scrollbar shrink-0">
        {rooms.map((room) => {
          const id = normalizeChannelId(room.id);
          const selected = id === activeChannel;
          return (
            <button
              key={id}
              type="button"
              onClick={() => setActiveChannel(id)}
              className={`inline-flex items-center gap-0.5 px-2 py-0.5 text-[10px] font-mono tracking-wider whitespace-nowrap border transition-colors ${
                selected
                  ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-200 font-semibold'
                  : 'border-white/[0.08] bg-[#0C0E13] text-slate-400 hover:text-slate-200 hover:border-white/20'
              }`}
            >
              <Hash size={9} className={selected ? 'text-cyan-400' : 'text-slate-500'} />
              {id}
            </button>
          );
        })}
      </div>

      {/* Message Feed */}
      <div className="flex-1 min-h-0 overflow-y-auto styled-scrollbar px-3 py-2 space-y-2">
        {loading && messages.length === 0 && (
          <div className="text-[11px] font-mono text-slate-500 text-center py-6">
            Syncing #{activeChannel} from AitherRelay…
          </div>
        )}
        {!loading && messages.length === 0 && (
          <div className="border border-white/[0.06] bg-[#0C0E13]/80 px-3 py-4 text-center">
            <div className="text-[11px] font-mono text-slate-300">No messages in #{activeChannel} yet.</div>
            <div className="mt-1 text-[10px] font-sans text-slate-500">
              Signed operator updates, @aither calls, and viewport pins stream live via AitherFlux.
            </div>
          </div>
        )}

        {messages.map((msg) => {
          const isAgent =
            msg.sender_role === 'agent' ||
            msg.sender.toLowerCase().includes('aither');
          const isPin = msg.kind === 'pin' && Boolean(msg.pin);
          const sigAlg = (msg.signature?.alg || '').toUpperCase();
          return (
            <div
              key={msg.id}
              className={`border px-2.5 py-2 ${
                isPin
                  ? 'border-cyan-500/35 bg-cyan-950/20'
                  : 'border-white/[0.07] bg-[#0C0E13]/90'
              }`}
            >
              <div className="flex items-center justify-between gap-2 mb-1">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span
                    className={`text-[11px] font-mono font-semibold truncate ${
                      isAgent ? 'text-cyan-300' : 'text-emerald-300'
                    }`}
                  >
                    {msg.sender}
                  </span>
                  <span
                    className={`px-1 py-0.2 text-[9px] font-mono tracking-wider uppercase border ${
                      isAgent
                        ? 'border-cyan-500/35 bg-cyan-500/10 text-cyan-300'
                        : 'border-white/10 bg-white/[0.04] text-slate-400'
                    }`}
                  >
                    {msg.sender_role || (isAgent ? 'agent' : 'operator')}
                  </span>
                  {msg.signature?.verified && (
                    <span
                      title={`awseal ${sigAlg || 'ED25519'} · key ${msg.signature.key_id}`}
                      className="inline-flex items-center gap-0.5 px-1 text-[9px] font-mono text-emerald-300/90 border border-emerald-500/30 bg-emerald-500/10"
                    >
                      <CheckCircle2 size={8} />
                      {sigAlg || 'ED25519'}
                    </span>
                  )}
                </div>
                <span className="text-[10px] font-mono text-slate-500 shrink-0">
                  {formatMessageTime(msg)}
                </span>
              </div>

              <div className="text-[12px] font-sans text-slate-200 leading-relaxed whitespace-pre-wrap break-words">
                {msg.text}
              </div>

              {isPin && msg.pin && (
                <div className="mt-1.5 pt-1.5 border-t border-cyan-500/20 flex items-center justify-between gap-2 text-[10px] font-mono text-cyan-200/90">
                  <span className="inline-flex items-center gap-1 truncate">
                    <MapPin size={10} className="text-cyan-400 shrink-0" />
                    {msg.pin.label} ({msg.pin.lat.toFixed(3)}, {msg.pin.lon.toFixed(3)})
                  </span>
                  {onFlyTo && (
                    <button
                      type="button"
                      onClick={() => onFlyTo(msg.pin!.lat, msg.pin!.lon)}
                      className="px-1.5 py-0.5 border border-cyan-500/40 bg-cyan-500/10 text-cyan-300 hover:bg-cyan-500/20 shrink-0"
                    >
                      FLY TO
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        })}
        <div ref={feedEndRef} />
      </div>

      {/* Inline Feedback */}
      {(error || pinNotice) && (
        <div
          className={`px-3 py-1.5 text-[11px] font-mono border-t shrink-0 ${
            error
              ? 'border-amber-500/30 bg-amber-950/20 text-amber-300'
              : 'border-emerald-500/30 bg-emerald-950/20 text-emerald-300'
          }`}
        >
          {error || pinNotice}
        </div>
      )}

      {/* Composer or Unauthenticated Aionyn Sign-In Prompt */}
      <div className="p-2.5 bg-[#0C0E13] border-t border-white/[0.08] shrink-0">
        {operatorAuthenticated ? (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-1.5">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleSummonAither}
                  className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-mono tracking-wider border border-cyan-500/40 bg-cyan-500/10 text-cyan-200 hover:bg-cyan-500/20 transition-colors"
                >
                  <Sparkles size={9} />
                  @aither
                </button>
                <button
                  type="button"
                  onClick={() => void handlePinViewport()}
                  disabled={pinning}
                  className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-mono tracking-wider border border-white/15 bg-white/[0.04] text-slate-200 hover:border-cyan-500/40 hover:text-cyan-200 disabled:opacity-50 transition-colors"
                >
                  <MapPin size={9} />
                  {pinning ? 'Pinning…' : 'Pin Viewport to Relay'}
                </button>
              </div>
              {operatorName && (
                <span className="text-[9px] font-mono text-slate-500 truncate">
                  {operatorName}
                </span>
              )}
            </div>

            <div className="flex items-end gap-1.5 border border-white/[0.1] bg-[#07080B] px-2 py-1.5 focus-within:border-cyan-500/50">
              <textarea
                ref={inputRef}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void handleSend();
                  }
                }}
                placeholder={`Message #${activeChannel} (Enter to send)`}
                rows={1}
                disabled={sending}
                className="flex-1 bg-transparent text-[12px] font-mono text-slate-100 placeholder:text-slate-600 outline-none resize-none leading-snug max-h-20"
              />
              <button
                type="button"
                aria-label="Send to AitherRelay"
                onClick={() => void handleSend()}
                disabled={!draft.trim() || sending}
                className="p-1.5 border border-cyan-500/40 bg-cyan-500/15 text-cyan-200 hover:bg-cyan-500/25 disabled:opacity-30 transition-colors shrink-0"
              >
                <Send size={11} />
              </button>
            </div>
          </div>
        ) : (
          <div className="border border-white/[0.1] bg-[#07080B] px-3 py-2.5 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-[11px] font-mono text-slate-200">
                <Lock size={11} className="text-cyan-400 shrink-0" />
                <span>Operator session required to post</span>
              </div>
              <div className="mt-0.5 text-[10px] font-sans text-slate-400">
                Read-only relay view active. Authenticate via Aionyn OIDC to post or pin targets.
              </div>
            </div>
            <a
              href={AIONYN_SIGN_IN_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[10px] font-mono tracking-wider uppercase border border-cyan-500/50 bg-cyan-500/15 text-cyan-200 hover:bg-cyan-500/25 whitespace-nowrap shrink-0 transition-colors"
            >
              <Radio size={10} />
              Sign in with Aionyn
              <ExternalLink size={9} />
            </a>
          </div>
        )}
      </div>
    </div>
  );
}
