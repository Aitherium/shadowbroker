'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  KeyRound,
  Lock,
  Network,
  RefreshCw,
  Search,
  Send,
} from 'lucide-react';
import { timeAgo } from './utils';
import {
  AIONYN_SIGN_IN_URL,
  type AitherCommsStatus,
  type AitherMeshEnvelope,
  type AitherMeshPeer,
} from './types';

export interface AitherMeshPanelProps {
  active: boolean;
  commsStatus?: AitherCommsStatus | null;
  onStatusLoaded?: (status: AitherCommsStatus) => void;
}

function normalizeUnixSeconds(ts: number): number {
  return ts > 1e11 ? ts / 1000 : ts;
}

export function formatPeerSeen(lastSeen: string | null): string {
  if (!lastSeen) return 'never';
  const parsedMs = Date.parse(lastSeen);
  if (!Number.isFinite(parsedMs)) return lastSeen;
  const seconds = parsedMs / 1000;
  if (Date.now() / 1000 - seconds < 1) return 'now';
  return timeAgo(seconds);
}

function formatEnvelopeTime(env: AitherMeshEnvelope): string {
  let seconds = NaN;
  if (typeof env.ts === 'number' && Number.isFinite(env.ts) && env.ts > 0) {
    seconds = normalizeUnixSeconds(env.ts);
  } else if (env.created_at) {
    const parsedMs = Date.parse(env.created_at);
    if (Number.isFinite(parsedMs)) {
      seconds = parsedMs / 1000;
    }
  }
  if (!Number.isFinite(seconds)) return 'now';
  if (Date.now() / 1000 - seconds < 1) return 'now';
  return timeAgo(seconds);
}

function mergeEnvelopes(prev: AitherMeshEnvelope[], incoming: AitherMeshEnvelope[]): AitherMeshEnvelope[] {
  const byId = new Map<string, AitherMeshEnvelope>();
  for (const item of prev) byId.set(item.id, item);
  for (const item of incoming) byId.set(item.id, item);
  return Array.from(byId.values()).sort((a, b) => (a.ts || 0) - (b.ts || 0));
}

export default function AitherMeshPanel({
  active,
  commsStatus,
  onStatusLoaded,
}: AitherMeshPanelProps) {
  const [peers, setPeers] = useState<AitherMeshPeer[]>([]);
  const [overlayCidr, setOverlayCidr] = useState<string>('10.77.0.0/16');
  const [meshMode, setMeshMode] = useState<string>('headscale');
  const [peerFilter, setPeerFilter] = useState<string>('');
  const [selectedRecipient, setSelectedRecipient] = useState<string>('@mesh-all');
  const [envelopes, setEnvelopes] = useState<AitherMeshEnvelope[]>([]);
  const [draft, setDraft] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(false);
  const [sending, setSending] = useState<boolean>(false);
  const [error, setError] = useState<string>('');
  const [localStatus, setLocalStatus] = useState<AitherCommsStatus | null>(commsStatus ?? null);

  const feedEndRef = useRef<HTMLDivElement>(null);
  const fetchGenRef = useRef<number>(0);

  useEffect(() => {
    if (commsStatus) {
      setLocalStatus(commsStatus);
    }
  }, [commsStatus]);

  const effectiveStatus = commsStatus ?? localStatus;
  const operatorAuthenticated = Boolean(effectiveStatus?.operator_authenticated);

  const fetchMeshState = useCallback(
    async (recipient: string, silent = false) => {
      const gen = ++fetchGenRef.current;
      if (!silent) setLoading(true);
      try {
        const peerQuery =
          recipient && recipient !== '@mesh-all'
            ? `?peer=${encodeURIComponent(recipient)}&limit=50`
            : '?limit=50';
        const requests: Promise<Response>[] = [
          fetch('/api/aither-comms/mesh/peers', { cache: 'no-store' }),
          fetch(`/api/aither-comms/mesh/messages${peerQuery}`, { cache: 'no-store' }),
        ];
        if (!commsStatus) {
          requests.push(fetch('/api/aither-comms/status', { cache: 'no-store' }));
        }
        const [peersRes, msgRes, statusRes] = await Promise.all(requests);

        if (peersRes.ok) {
          const peerData = (await peersRes.json()) as {
            peers?: AitherMeshPeer[];
            overlay_cidr?: string;
            mode?: string;
          };
          if (Array.isArray(peerData.peers)) {
            setPeers(peerData.peers);
          }
          if (peerData.overlay_cidr) setOverlayCidr(peerData.overlay_cidr);
          if (peerData.mode) setMeshMode(peerData.mode);
        }

        if (msgRes.ok && gen === fetchGenRef.current) {
          const msgData = (await msgRes.json()) as { messages?: AitherMeshEnvelope[] };
          if (Array.isArray(msgData.messages)) {
            setEnvelopes(msgData.messages);
          }
        }

        if (statusRes?.ok) {
          const st = (await statusRes.json()) as AitherCommsStatus;
          setLocalStatus(st);
          onStatusLoaded?.(st);
        }

        setError('');
      } catch {
        if (!silent) setError('Could not load AitherMesh peers.');
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [commsStatus, onStatusLoaded],
  );

  useEffect(() => {
    if (!active) return;
    void fetchMeshState(selectedRecipient);
  }, [active, selectedRecipient, fetchMeshState]);

  // Listen for live aithermesh.envelope events over AitherFlux SSE
  useEffect(() => {
    if (!active || typeof EventSource === 'undefined') return;
    let closed = false;
    let es: EventSource | null = null;
    try {
      es = new EventSource('/api/aither-comms/flux/stream');
      es.addEventListener('aithermesh.envelope', (evt) => {
        if (closed || !(evt instanceof MessageEvent)) return;
        try {
          const parsed = JSON.parse(String(evt.data || '')) as {
            envelope?: AitherMeshEnvelope;
            message?: AitherMeshEnvelope;
          } & Partial<AitherMeshEnvelope>;
          const env =
            parsed.envelope ??
            parsed.message ??
            (parsed.id && parsed.text ? (parsed as AitherMeshEnvelope) : null);
          if (env) {
            setEnvelopes((prev) => mergeEnvelopes(prev, [env]));
          }
        } catch {
          // Ignore malformed event
        }
      });
    } catch {
      // Fallback to manual/periodic refresh
    }
    return () => {
      closed = true;
      es?.close();
    };
  }, [active]);

  useEffect(() => {
    feedEndRef.current?.scrollIntoView?.({ behavior: 'smooth' });
  }, [envelopes.length]);

  const filteredPeers = useMemo(() => {
    const q = peerFilter.trim().toLowerCase();
    if (!q) return peers;
    return peers.filter(
      (p) =>
        p.hostname.toLowerCase().includes(q) ||
        p.ip.toLowerCase().includes(q) ||
        p.id.toLowerCase().includes(q),
    );
  }, [peerFilter, peers]);

  const onlineCount = useMemo(() => peers.filter((p) => p.online).length, [peers]);

  const handleSend = useCallback(async () => {
    const trimmed = draft.trim();
    if (!trimmed || sending || !operatorAuthenticated) return;
    fetchGenRef.current += 1;
    setSending(true);
    setError('');
    try {
      const res = await fetch('/api/aither-comms/mesh/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          recipient: selectedRecipient,
          text: trimmed,
        }),
      });
      if (res.status === 401 || res.status === 403) {
        setError('Operator authentication required to send signed awseal envelopes.');
        return;
      }
      if (!res.ok) {
        setError(`Mesh send failed (${res.status})`);
        return;
      }
      const data = (await res.json()) as {
        envelope?: AitherMeshEnvelope;
        message?: AitherMeshEnvelope;
      };
      const created = data.envelope ?? data.message;
      if (created) {
        setEnvelopes((prev) => mergeEnvelopes(prev, [created]));
      }
      setDraft('');
    } catch {
      setError('Failed to send AitherMesh envelope.');
    } finally {
      setSending(false);
    }
  }, [draft, operatorAuthenticated, selectedRecipient, sending]);

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-[#07080B] text-slate-100">
      {/* WireGuard & Ed25519 Header */}
      <div className="flex items-center justify-between gap-2 px-3 py-1.5 bg-[#0C0E13] border-b border-white/[0.08] shrink-0">
        <div className="flex items-center gap-1.5 min-w-0">
          <Network size={12} className="text-cyan-400 shrink-0" />
          <span className="text-[10px] font-mono tracking-[0.14em] text-cyan-300 uppercase truncate">
            WG 10.77 · ED25519
          </span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <span className="text-[10px] font-mono text-emerald-300">
            {onlineCount}/{peers.length} ONLINE
          </span>
          <button
            type="button"
            onClick={() => void fetchMeshState(selectedRecipient)}
            disabled={loading}
            title={`Refresh ${overlayCidr} peers (${meshMode})`}
            className="p-1 border border-white/10 text-slate-400 hover:text-cyan-300 hover:border-cyan-500/40 disabled:opacity-40 transition-colors"
          >
            <RefreshCw size={10} className={loading ? 'animate-spin' : ''} />
          </button>
        </div>
      </div>

      {/* Fleet Peer Filter & Selector */}
      <div className="px-2.5 py-2 bg-[#0A0C11] border-b border-white/[0.08] space-y-1.5 shrink-0">
        <div className="flex items-center gap-1.5 border border-white/[0.08] bg-[#07080B] px-2 py-1">
          <Search size={10} className="text-slate-500 shrink-0" />
          <input
            value={peerFilter}
            onChange={(e) => setPeerFilter(e.target.value)}
            placeholder={`Filter ${overlayCidr} fleet peers…`}
            className="flex-1 bg-transparent text-[11px] font-mono text-slate-200 placeholder:text-slate-600 outline-none"
          />
        </div>

        <div className="max-h-28 overflow-y-auto styled-scrollbar space-y-1">
          <button
            type="button"
            onClick={() => setSelectedRecipient('@mesh-all')}
            className={`w-full flex items-center justify-between gap-2 px-2 py-1 text-left text-[10px] font-mono border transition-colors ${
              selectedRecipient === '@mesh-all'
                ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-200'
                : 'border-white/[0.06] bg-[#0C0E13] text-slate-300 hover:border-white/20'
            }`}
          >
            <span className="flex items-center gap-1.5">
              <span className="w-1.5 h-1.5 rounded-full bg-cyan-400" />
              @mesh-all
            </span>
            <span className="text-[9px] text-slate-500 uppercase">FLEET BROADCAST</span>
          </button>

          {filteredPeers.map((peer) => {
            const selected = selectedRecipient === peer.id || selectedRecipient === peer.hostname;
            return (
              <button
                key={peer.id}
                type="button"
                onClick={() => setSelectedRecipient(peer.hostname || peer.id)}
                className={`w-full flex items-center justify-between gap-2 px-2 py-1 text-left text-[10px] font-mono border transition-colors ${
                  selected
                    ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-100'
                    : 'border-white/[0.06] bg-[#0C0E13] text-slate-300 hover:border-white/20'
                }`}
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  <span
                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                      peer.online ? 'bg-emerald-400 animate-pulse' : 'bg-slate-600'
                    }`}
                  />
                  <span className="truncate font-semibold">{peer.hostname}</span>
                  {peer.is_local && (
                    <span className="px-1 text-[8px] border border-emerald-500/30 text-emerald-300">
                      LOCAL
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2 shrink-0 text-[9px] text-slate-400">
                  <span className="text-cyan-300/90">{peer.ip}</span>
                  <span>{formatPeerSeen(peer.last_seen)}</span>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Signed Envelopes Feed */}
      <div className="flex-1 min-h-0 overflow-y-auto styled-scrollbar px-3 py-2 space-y-2">
        {envelopes.length === 0 ? (
          <div className="border border-white/[0.06] bg-[#0C0E13]/80 px-3 py-4 text-center">
            <div className="text-[11px] font-mono text-slate-300">
              No awseal envelopes for {selectedRecipient} yet.
            </div>
            <div className="mt-1 text-[10px] font-sans text-slate-500">
              Envelopes are Ed25519-signed and routed across the private 10.77.0.0/16 WireGuard fleet.
            </div>
          </div>
        ) : (
          envelopes.map((env) => (
            <div
              key={env.id}
              className="border border-white/[0.07] bg-[#0C0E13]/90 px-2.5 py-2"
            >
              <div className="flex items-center justify-between gap-2 mb-1">
                <div className="flex items-center gap-1.5 min-w-0 text-[10px] font-mono">
                  <span className="text-cyan-300 font-semibold truncate">{env.sender}</span>
                  <span className="text-slate-500">→</span>
                  <span className="text-emerald-300 truncate">{env.recipient}</span>
                  {env.signature?.verified && (
                    <span
                      title={`awseal ${env.signature.alg} · ${env.signature.key_id}`}
                      className="inline-flex items-center gap-0.5 px-1 text-[9px] border border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                    >
                      <CheckCircle2 size={8} />
                      AWSEAL
                    </span>
                  )}
                </div>
                <span className="text-[10px] font-mono text-slate-500 shrink-0">
                  {formatEnvelopeTime(env)}
                </span>
              </div>
              <div className="text-[12px] font-sans text-slate-200 leading-relaxed whitespace-pre-wrap break-words">
                {env.text}
              </div>
            </div>
          ))
        )}
        <div ref={feedEndRef} />
      </div>

      {error && (
        <div className="px-3 py-1.5 text-[11px] font-mono border-t border-amber-500/30 bg-amber-950/20 text-amber-300 shrink-0">
          {error}
        </div>
      )}

      {/* Signed P2P Envelope Composer */}
      <div className="p-2.5 bg-[#0C0E13] border-t border-white/[0.08] shrink-0">
        {operatorAuthenticated ? (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[10px] font-mono text-slate-400">
              <span className="inline-flex items-center gap-1 text-cyan-300/90">
                <KeyRound size={10} />
                AWSEAL TO: {selectedRecipient}
              </span>
              <span className="text-[9px] text-emerald-400/80 uppercase">ED25519 SIGNED</span>
            </div>
            <div className="flex items-end gap-1.5 border border-white/[0.1] bg-[#07080B] px-2 py-1.5 focus-within:border-cyan-500/50">
              <textarea
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void handleSend();
                  }
                }}
                placeholder={`Signed awseal envelope to ${selectedRecipient}…`}
                rows={1}
                disabled={sending}
                className="flex-1 bg-transparent text-[12px] font-mono text-slate-100 placeholder:text-slate-600 outline-none resize-none leading-snug max-h-20"
              />
              <button
                type="button"
                aria-label="Send signed AitherMesh envelope"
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
                <span>Operator session required for awseal P2P</span>
              </div>
              <div className="mt-0.5 text-[10px] font-sans text-slate-400">
                Sign in with Aionyn to transmit signed WireGuard mesh envelopes.
              </div>
            </div>
            <a
              href={AIONYN_SIGN_IN_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[10px] font-mono tracking-wider uppercase border border-cyan-500/50 bg-cyan-500/15 text-cyan-200 hover:bg-cyan-500/25 whitespace-nowrap shrink-0 transition-colors"
            >
              Sign in with Aionyn
              <ExternalLink size={9} />
            </a>
          </div>
        )}
      </div>
    </div>
  );
}
