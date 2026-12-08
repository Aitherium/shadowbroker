'use client';

/**
 * Obsidian AitherNet Index (`index.aitherium.com`) slide-over drawer & header chip
 * for ShadowBroker. Surfaces both the curated AitherNet graph (178+ records with
 * ShadowBroker OSINT provenance & `.aither` keywords) and the 338+ `a30.sh` / `a30.run`
 * one-liner catalog directly inside ShadowBroker.
 */

import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Compass,
  Copy,
  Crosshair,
  ExternalLink,
  Globe,
  Loader2,
  RefreshCw,
  Search,
  ShieldCheck,
  Terminal,
  X,
} from 'lucide-react';
import {
  NETINDEX_OPEN_DRAWER_EVENT,
  fetchNetIndexStatus,
  searchNetIndexCatalog,
  searchNetIndexRecords,
  type NetIndexCatalogEntry,
  type NetIndexDrawerOpenDetail,
  type NetIndexRecord,
  type NetIndexStatus,
} from '@/lib/netIndex';

export function NetIndexButton({
  open,
  onClick,
  compact = false,
}: {
  open: boolean;
  onClick: () => void;
  compact?: boolean;
}) {
  return (
    <button
      type="button"
      data-testid="netindex-button"
      onClick={onClick}
      title="Open AitherNet Index (index.aitherium.com) & a30.sh catalog"
      className={`pointer-events-auto inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[10px] font-mono font-bold tracking-[0.18em] transition-colors ${
        open
          ? 'border-sky-400/80 bg-sky-950/70 text-sky-200'
          : 'border-sky-800/60 bg-sky-950/40 text-sky-400 hover:border-sky-500/60 hover:text-sky-200'
      }`}
    >
      <Compass size={11} />
      {!compact && <span>INDEX</span>}
    </button>
  );
}

const RECORD_KINDS = ['all', 'app', 'artifact', 'garden', 'world', 'gate', 'room', 'space', 'site'] as const;
const CATALOG_KINDS = ['all', 'launcher', 'tool', 'pack', 'skill', 'agent', 'service', 'stack', 'shop'] as const;

function trustPillClass(trust?: string): string {
  switch ((trust || '').toLowerCase()) {
    case 'verified':
      return 'border-emerald-700/60 bg-emerald-950/50 text-emerald-300';
    case 'vouched':
      return 'border-sky-700/60 bg-sky-950/50 text-sky-300';
    case 'checked':
      return 'border-blue-700/60 bg-blue-950/50 text-blue-300';
    default:
      return 'border-white/10 bg-white/5 text-slate-400';
  }
}

export interface NetIndexDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onFlyTo?: (lat: number, lng: number, zoom?: number) => void;
  showLayer?: boolean;
  onToggleLayer?: () => void;
}

export default function NetIndexDrawer({
  open,
  onOpenChange,
  onFlyTo,
  showLayer,
  onToggleLayer,
}: NetIndexDrawerProps) {
  const [tab, setTab] = useState<'records' | 'catalog'>('records');
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<string>('all');
  const [status, setStatus] = useState<NetIndexStatus | null>(null);
  const [records, setRecords] = useState<NetIndexRecord[]>([]);
  const [recordsTotal, setRecordsTotal] = useState(0);
  const [catalog, setCatalog] = useState<NetIndexCatalogEntry[]>([]);
  const [catalogTotal, setCatalogTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Allow FindLocateBar or external triggers to open drawer pre-filtered
  useEffect(() => {
    const handler = (ev: Event) => {
      const detail = (ev as CustomEvent<NetIndexDrawerOpenDetail>).detail || {};
      if (detail.tab) setTab(detail.tab);
      if (detail.query !== undefined) {
        setQuery(detail.query);
        setKind('all');
      }
      onOpenChange(true);
    };
    window.addEventListener(NETINDEX_OPEN_DRAWER_EVENT, handler);
    return () => window.removeEventListener(NETINDEX_OPEN_DRAWER_EVENT, handler);
  }, [onOpenChange]);

  const loadData = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setError(null);
      try {
        const [st] = await Promise.all([
          fetchNetIndexStatus(signal),
          tab === 'records'
            ? searchNetIndexRecords(
                { q: query.trim() || undefined, kind: kind === 'all' ? undefined : kind, limit: 120 },
                signal,
              ).then((res) => {
                setRecords(res.records);
                setRecordsTotal(res.total);
              })
            : searchNetIndexCatalog(
                { q: query.trim() || undefined, kind: kind === 'all' ? undefined : kind, limit: 120 },
                signal,
              ).then((res) => {
                setCatalog(res.entries);
                setCatalogTotal(res.total);
              }),
        ]);
        setStatus(st);
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') return;
        setError(err instanceof Error ? err.message : 'Failed to load AitherNet Index');
      } finally {
        setLoading(false);
      }
    },
    [tab, query, kind],
  );

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void loadData(controller.signal);
    }, query ? 140 : 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [open, loadData, query]);

  const copyText = (id: string, text: string) => {
    if (!text) return;
    void navigator.clipboard?.writeText(text);
    setCopiedId(id);
    window.setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1500);
  };

  if (!open) return null;

  const kinds = tab === 'records' ? RECORD_KINDS : CATALOG_KINDS;

  return (
    <div
      data-testid="netindex-drawer"
      className="fixed top-14 right-3 bottom-3 z-[220] w-[min(440px,calc(100vw-24px))] flex flex-col bg-[#07080B]/95 backdrop-blur-md border border-white/15 rounded-lg shadow-2xl text-slate-200 font-mono overflow-hidden"
    >
      {/* Header */}
      <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-white/10 bg-[#0C0E13]">
        <div className="flex items-center gap-2 min-w-0">
          <Compass size={14} className="text-sky-400 flex-shrink-0" />
          <div className="min-w-0">
            <div className="text-[11px] font-bold tracking-[0.18em] text-white truncate">
              AITHERNET INDEX
            </div>
            <div className="text-[9.5px] text-slate-400 truncate">
              index.aitherium.com
              {status?.source_sha ? ` · ${status.source_sha.slice(0, 8)}` : ''}
              {status?.stale ? ' · CACHED' : ''}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          {onToggleLayer && (
            <button
              type="button"
              onClick={onToggleLayer}
              title="Toggle geo-located Index pins on globe"
              className={`px-2 py-0.5 rounded border text-[9.5px] tracking-wider ${
                showLayer
                  ? 'border-sky-500/70 bg-sky-950/60 text-sky-200'
                  : 'border-white/10 bg-white/5 text-slate-400 hover:text-white'
              }`}
            >
              PINS {status ? `(${status.located_records})` : ''}
            </button>
          )}
          <button
            type="button"
            onClick={() => void loadData()}
            className="p-1 rounded border border-white/10 text-slate-400 hover:text-white hover:border-white/25"
            title="Reload from backend cache"
          >
            <RefreshCw size={11} className={loading ? 'animate-spin' : ''} />
          </button>
          <a
            href="https://index.aitherium.com/"
            target="_blank"
            rel="noopener noreferrer"
            className="p-1 rounded border border-white/10 text-slate-400 hover:text-white hover:border-white/25"
            title="Open index.aitherium.com"
          >
            <ExternalLink size={11} />
          </a>
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            className="p-1 rounded border border-white/10 text-slate-400 hover:text-white hover:border-white/25"
            aria-label="Close AitherNet Index"
          >
            <X size={12} />
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="grid grid-cols-2 border-b border-white/10 bg-[#0A0C10] text-[10px]">
        <button
          type="button"
          onClick={() => {
            setTab('records');
            setKind('all');
          }}
          className={`py-2 font-bold tracking-widest border-b-2 transition-colors ${
            tab === 'records'
              ? 'border-sky-400 text-sky-300 bg-sky-950/20'
              : 'border-transparent text-slate-400 hover:text-slate-200'
          }`}
        >
          CURATED GRAPH ({status?.total_records ?? recordsTotal})
        </button>
        <button
          type="button"
          onClick={() => {
            setTab('catalog');
            setKind('all');
          }}
          className={`py-2 font-bold tracking-widest border-b-2 transition-colors ${
            tab === 'catalog'
              ? 'border-emerald-400 text-emerald-300 bg-emerald-950/20'
              : 'border-transparent text-slate-400 hover:text-slate-200'
          }`}
        >
          A30.SH CATALOG ({status?.catalog_total ?? catalogTotal})
        </button>
      </div>

      {/* Search + Kind Filter */}
      <div className="p-2.5 border-b border-white/10 space-y-2 bg-[#090B0F]">
        <div className="flex items-center gap-2 bg-[#07080B] border border-white/15 rounded px-2.5 py-1.5 focus-within:border-sky-500/60">
          <Search size={12} className="text-slate-500 flex-shrink-0" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={
              tab === 'records'
                ? 'Search .aither keywords, domains, gates, tags…'
                : 'Search 338 a30.sh / a30.run tools, packs, skills…'
            }
            className="flex-1 bg-transparent text-[11px] text-white outline-none placeholder:text-slate-500"
          />
          {query && (
            <button type="button" onClick={() => setQuery('')} className="text-slate-500 hover:text-white">
              <X size={11} />
            </button>
          )}
        </div>
        <div className="flex flex-wrap gap-1">
          {kinds.map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => setKind(k)}
              className={`px-1.5 py-0.5 rounded text-[9.5px] uppercase tracking-wider border transition-colors ${
                kind === k
                  ? 'border-sky-500/70 bg-sky-950/60 text-sky-200'
                  : 'border-white/10 bg-white/[0.03] text-slate-400 hover:text-white'
              }`}
            >
              {k}
            </button>
          ))}
        </div>
      </div>

      {/* Results List */}
      <div className="flex-1 overflow-y-auto p-2.5 space-y-2 styled-scrollbar">
        {loading && records.length === 0 && catalog.length === 0 && (
          <div className="flex items-center justify-center gap-2 py-12 text-slate-400 text-[11px]">
            <Loader2 size={14} className="animate-spin text-sky-400" />
            Loading index.aitherium.com…
          </div>
        )}
        {error && (
          <div className="p-2.5 rounded border border-red-800/60 bg-red-950/40 text-red-300 text-[11px]">
            {error}
          </div>
        )}

        {tab === 'records' &&
          records.map((rec) => {
            const loc = rec.location;
            return (
              <div
                key={rec.id}
                className="p-2.5 rounded border border-white/10 bg-[#0C0E13] hover:border-sky-500/40 transition-colors space-y-1.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-[9px] uppercase tracking-widest text-sky-400 font-bold">
                        {rec.kind}
                      </span>
                      <span
                        className={`inline-flex items-center gap-0.5 px-1.5 py-[1px] rounded border text-[9px] uppercase ${trustPillClass(rec.trust)}`}
                      >
                        <ShieldCheck size={9} />
                        {rec.trust || 'listed'}
                      </span>
                      {rec.evidence?.threat_level && (
                        <span className="text-[9px] text-slate-400">
                          OSINT {rec.evidence.threat_level}
                        </span>
                      )}
                    </div>
                    <div className="text-[11.5px] font-semibold text-white mt-0.5 leading-snug">
                      {rec.title}
                    </div>
                  </div>
                  <div className="flex items-center gap-1 flex-shrink-0">
                    {loc && onFlyTo && (
                      <button
                        type="button"
                        onClick={() => {
                          onFlyTo(loc.lat, loc.lng, 9);
                          onOpenChange(false);
                        }}
                        title={`Fly to ${loc.label || `${loc.lat}, ${loc.lng}`}`}
                        className="p-1 rounded border border-sky-700/60 bg-sky-950/50 text-sky-300 hover:text-white"
                      >
                        <Crosshair size={11} />
                      </button>
                    )}
                    {rec.url && (
                      <a
                        href={rec.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="p-1 rounded border border-white/10 bg-white/5 text-slate-300 hover:text-white"
                        title={rec.url}
                      >
                        <ExternalLink size={11} />
                      </a>
                    )}
                  </div>
                </div>

                {rec.names && rec.names.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {rec.names.map((n) => (
                      <span
                        key={n}
                        className="px-1.5 py-[1px] rounded bg-cyan-950/50 border border-cyan-800/50 text-cyan-300 text-[9.5px]"
                      >
                        {n}
                      </span>
                    ))}
                  </div>
                )}

                {rec.tags && rec.tags.length > 0 && (
                  <div className="flex flex-wrap gap-1 text-[9px] text-slate-400">
                    {rec.tags.slice(0, 6).map((t) => (
                      <span key={t} className="px-1 rounded bg-white/[0.04] border border-white/[0.07]">
                        #{t}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            );
          })}

        {tab === 'catalog' &&
          catalog.map((item) => {
            const shCmd = item.sh_oneliner || `curl -fsSL a30.sh/${item.slug} | sh`;
            const psCmd = item.ps_cmd || `irm a30.run/${item.slug} | iex`;
            return (
              <div
                key={item.id}
                className="p-2.5 rounded border border-white/10 bg-[#0C0E13] hover:border-emerald-500/40 transition-colors space-y-1.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[9px] uppercase tracking-widest text-emerald-400 font-bold">
                        {item.kind}
                      </span>
                      <span className="text-[9.5px] text-slate-500">/{item.slug}</span>
                    </div>
                    <div className="text-[11.5px] font-semibold text-white mt-0.5 leading-snug">
                      {item.title}
                    </div>
                    {item.what && (
                      <div className="text-[10px] text-slate-400 mt-0.5 line-clamp-2">
                        {item.what}
                      </div>
                    )}
                  </div>
                  {item.index_url && (
                    <a
                      href={item.index_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="p-1 rounded border border-white/10 bg-white/5 text-slate-300 hover:text-white flex-shrink-0"
                    >
                      <Globe size={11} />
                    </a>
                  )}
                </div>

                <div className="space-y-1 pt-1 border-t border-white/[0.07]">
                  <button
                    type="button"
                    onClick={() => copyText(`${item.id}-sh`, shCmd)}
                    className="w-full flex items-center justify-between gap-2 px-2 py-1 rounded bg-[#07080B] border border-white/10 hover:border-emerald-600/60 text-left text-[10px] text-emerald-300"
                    title="Copy Linux/macOS POSIX one-liner"
                  >
                    <span className="inline-flex items-center gap-1.5 truncate">
                      <Terminal size={10} className="flex-shrink-0" />
                      <span className="truncate">{shCmd}</span>
                    </span>
                    {copiedId === `${item.id}-sh` ? (
                      <Check size={10} className="text-emerald-400 flex-shrink-0" />
                    ) : (
                      <Copy size={10} className="text-slate-500 flex-shrink-0" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => copyText(`${item.id}-ps`, psCmd)}
                    className="w-full flex items-center justify-between gap-2 px-2 py-1 rounded bg-[#07080B] border border-white/10 hover:border-sky-600/60 text-left text-[10px] text-sky-300"
                    title="Copy Windows PowerShell one-liner"
                  >
                    <span className="truncate">{psCmd}</span>
                    {copiedId === `${item.id}-ps` ? (
                      <Check size={10} className="text-sky-400 flex-shrink-0" />
                    ) : (
                      <Copy size={10} className="text-slate-500 flex-shrink-0" />
                    )}
                  </button>
                </div>
              </div>
            );
          })}
      </div>

      {/* Footer */}
      <div className="px-3 py-1.5 border-t border-white/10 bg-[#0A0C10] flex items-center justify-between text-[9.5px] text-slate-500">
        <span>
          {tab === 'records' ? `${records.length} / ${recordsTotal} records` : `${catalog.length} / ${catalogTotal} items`}
        </span>
        <a
          href="https://a30.sh/"
          target="_blank"
          rel="noopener noreferrer"
          className="text-sky-400 hover:text-sky-200"
        >
          a30.sh · a30.run
        </a>
      </div>
    </div>
  );
}
