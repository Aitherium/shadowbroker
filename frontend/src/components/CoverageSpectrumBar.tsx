'use client';

import React, { useMemo, useState } from 'react';
import { ExternalLink, EyeOff, Scale, ShieldAlert } from 'lucide-react';
import type { NewsCoverage, NewsSubArticle, SourceMeta } from '@/types/dashboard';

function biasPillStyle(bucket?: string): { text: string; label: string; cls: string } {
  switch (bucket) {
    case 'left':
      return {
        text: 'L',
        label: 'Left / Lean-Left',
        cls: 'bg-sky-500/15 text-sky-300 border-sky-500/40',
      };
    case 'center':
      return {
        text: 'C',
        label: 'Center',
        cls: 'bg-slate-500/15 text-slate-300 border-slate-500/40',
      };
    case 'right':
      return {
        text: 'R',
        label: 'Right / Lean-Right',
        cls: 'bg-rose-500/15 text-rose-300 border-rose-500/40',
      };
    case 'state':
      return {
        text: 'ST',
        label: 'State Media',
        cls: 'bg-amber-500/15 text-amber-300 border-amber-500/50',
      };
    default:
      return {
        text: '?',
        label: 'Unrated',
        cls: 'bg-zinc-500/15 text-zinc-400 border-zinc-600/40',
      };
  }
}

function formatFactuality(raw?: string): string {
  if (!raw || raw === 'unrated') return 'UNRATED';
  return raw.replace(/_/g, ' ').toUpperCase();
}

export function buildGroundNewsSearchUrl(headline: string): string {
  const cleaned = (headline || '').trim().replace(/\s+/g, ' ').slice(0, 140);
  return cleaned
    ? `https://ground.news/search?q=${encodeURIComponent(cleaned)}`
    : 'https://ground.news/';
}

export function SourceBiasBadge({ meta }: { meta?: SourceMeta | null }) {
  if (!meta) return null;
  const pill = biasPillStyle(meta.bias_bucket);
  const tooltipParts = [
    `${meta.canonical_name}: ${
      meta.is_state_media ? meta.alignment_label : meta.bias.replace(/_/g, ' ').toUpperCase()
    }`,
    meta.factuality && meta.factuality !== 'unrated'
      ? `Factuality: ${formatFactuality(meta.factuality)}`
      : null,
    meta.alignment_label ? `Alignment: ${meta.alignment_label}` : null,
    meta.ownership ? `Ownership: ${meta.ownership}` : null,
  ].filter(Boolean);

  return (
    <span className="inline-flex items-center gap-1 shrink-0" title={tooltipParts.join(' · ')}>
      {meta.is_state_media ? (
        <span className="text-[9px] font-bold font-mono px-1 py-0 border rounded-sm leading-tight bg-amber-500/15 text-amber-300 border-amber-500/50">
          {meta.alignment_label || 'STATE'}
        </span>
      ) : (
        <span
          className={`text-[9px] font-bold font-mono px-1 py-0 border rounded-sm leading-tight ${pill.cls}`}
        >
          {pill.text}
        </span>
      )}
    </span>
  );
}

type LensTab = 'all' | 'left' | 'center' | 'right' | 'state';

export function PerspectiveSourceList({
  articles,
  compact = false,
}: {
  articles: NewsSubArticle[];
  compact?: boolean;
}) {
  const [lens, setLens] = useState<LensTab>('all');

  const counts = useMemo(() => {
    const c = { all: articles.length, left: 0, center: 0, right: 0, state: 0 };
    for (const art of articles) {
      const b = art.source_meta?.bias_bucket;
      if (b === 'left') c.left += 1;
      else if (b === 'center') c.center += 1;
      else if (b === 'right') c.right += 1;
      else if (b === 'state' || art.source_meta?.is_state_media) c.state += 1;
    }
    return c;
  }, [articles]);

  const visible = useMemo(() => {
    if (lens === 'all') return articles;
    return articles.filter((art) => {
      if (lens === 'state') {
        return art.source_meta?.bias_bucket === 'state' || Boolean(art.source_meta?.is_state_media);
      }
      return art.source_meta?.bias_bucket === lens;
    });
  }, [articles, lens]);

  const activeLensCount = [counts.left, counts.center, counts.right, counts.state].filter(
    (n) => n > 0
  ).length;

  const tabs: Array<{ id: LensTab; label: string; count: number; activeCls: string }> = [
    {
      id: 'all',
      label: 'ALL',
      count: counts.all,
      activeCls: 'bg-cyan-500/20 text-cyan-300 border-cyan-500/60',
    },
    {
      id: 'left',
      label: 'LEFT',
      count: counts.left,
      activeCls: 'bg-sky-500/20 text-sky-300 border-sky-500/60',
    },
    {
      id: 'center',
      label: 'CENTER',
      count: counts.center,
      activeCls: 'bg-slate-500/25 text-slate-200 border-slate-400/60',
    },
    {
      id: 'right',
      label: 'RIGHT',
      count: counts.right,
      activeCls: 'bg-rose-500/20 text-rose-300 border-rose-500/60',
    },
    {
      id: 'state',
      label: 'STATE',
      count: counts.state,
      activeCls: 'bg-amber-500/20 text-amber-300 border-amber-500/60',
    },
  ];

  return (
    <div className="flex flex-col gap-1.5 font-mono">
      {activeLensCount > 1 && (
        <div className="flex items-center gap-1 flex-wrap">
          {tabs
            .filter((t) => t.id === 'all' || t.count > 0)
            .map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setLens(t.id);
                }}
                className={`text-[9px] font-bold px-1.5 py-0.5 rounded-sm border transition-colors cursor-pointer ${
                  lens === t.id
                    ? t.activeCls
                    : 'bg-black/40 text-[var(--text-muted)] border-slate-800 hover:text-cyan-300'
                }`}
              >
                {t.label} ({t.count})
              </button>
            ))}
        </div>
      )}

      <div className={`flex flex-col ${compact ? 'gap-1.5' : 'gap-2'}`}>
        {visible.map((sub, idx) => {
          const rs = sub.risk_score ?? 0;
          const rsColor =
            rs >= 9
              ? 'text-red-400'
              : rs >= 7
                ? 'text-orange-400'
                : rs >= 4
                  ? 'text-yellow-500'
                  : 'text-green-400';
          return (
            <div
              key={`${sub.source}-${idx}`}
              className={
                compact
                  ? 'flex flex-col gap-0.5 pl-2 border-l border-cyan-500/25'
                  : 'flex items-start gap-2.5 py-1.5 px-2.5 border-l-2 border-cyan-800/50 bg-black/35 rounded-r'
              }
            >
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between text-[10px] uppercase font-bold gap-1.5">
                  <span className="text-white flex items-center gap-1.5 min-w-0 truncate">
                    <span className="truncate">&gt;_ {sub.source}</span>
                    <SourceBiasBadge meta={sub.source_meta} />
                  </span>
                  <span className={`${rsColor} shrink-0`}>LVL: {rs}/10</span>
                </div>
                <a
                  href={sub.link}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(e) => e.stopPropagation()}
                  className="text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors leading-tight block mt-0.5"
                >
                  {sub.title}
                </a>
                {!compact && sub.source_meta?.ownership && (
                  <div className="text-[9px] text-[var(--text-muted)] mt-0.5">
                    {sub.source_meta.ownership} · FACT:{' '}
                    {formatFactuality(sub.source_meta.factuality)}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

interface CoverageSpectrumBarProps {
  coverage?: NewsCoverage | null;
  headline?: string;
  compact?: boolean;
}

export default function CoverageSpectrumBar({
  coverage,
  headline = '',
  compact = false,
}: CoverageSpectrumBarProps) {
  const groundUrl = coverage?.ground_news_url || buildGroundNewsSearchUrl(headline);
  const rated = coverage?.rated_count ?? 0;
  const leftPct = coverage?.left_pct ?? 0;
  const centerPct = coverage?.center_pct ?? 0;
  const rightPct = coverage?.right_pct ?? 0;
  const blindspot = coverage?.blindspot ?? null;
  const stateCount = coverage?.state_media_count ?? 0;
  const sourceCount = coverage?.source_count ?? 1;
  const detail = coverage?.bias_detail;
  const factCounts = coverage?.factuality_counts;
  const ownerCounts = coverage?.ownership_counts;
  const framingDiff = coverage?.framing_diff;

  if (!coverage && !headline) return null;

  const nonWesternAlignments = Object.entries(coverage?.alignment_counts || {}).filter(
    ([key, count]) =>
      count > 0 && key !== 'western' && key !== 'independent' && key !== 'hazard_official'
  );

  const factTotal = factCounts ? factCounts.high + factCounts.mixed + factCounts.low : 0;
  const ownerEntries = Object.entries(ownerCounts || {}).filter(([, count]) => count > 0);

  const spectrumTooltip = detail
    ? `Independent sources (${rated}): Far-L ${detail.left} · Lean-L ${detail.lean_left} · Center ${detail.center} · Lean-R ${detail.lean_right} · Far-R ${detail.right}${stateCount > 0 ? ` | State media: ${stateCount}` : ''}`
    : `Left ${leftPct}% · Center ${centerPct}% · Right ${rightPct}%`;

  return (
    <div
      className={`font-mono ${
        compact
          ? 'mt-1 px-1.5 py-1 bg-black/50 border border-slate-800/80 rounded-sm'
          : 'p-2.5 bg-black/60 border border-slate-800 rounded-sm'
      } flex flex-col gap-1.5`}
    >
      {/* Top row: Blindspot / Source count / State pill + Ground News deep link */}
      <div className="flex items-center justify-between gap-1.5 flex-wrap">
        <div className="flex items-center gap-1.5 flex-wrap min-w-0">
          {blindspot ? (
            <span
              className={`inline-flex items-center gap-1 text-[10px] font-bold px-1.5 py-0.5 rounded-sm border ${
                blindspot.type === 'state_only'
                  ? 'bg-amber-500/15 text-amber-300 border-amber-500/50'
                  : blindspot.type === 'right'
                    ? 'bg-sky-500/15 text-sky-300 border-sky-500/50'
                    : 'bg-rose-500/15 text-rose-300 border-rose-500/50'
              }`}
              title={blindspot.reason}
            >
              <EyeOff size={10} />
              {blindspot.label}
            </span>
          ) : (
            <span className="text-[10px] text-[var(--text-muted)] tracking-wider uppercase font-bold">
              SPECTRUM · {sourceCount} {sourceCount === 1 ? 'SRC' : 'SRCS'}
            </span>
          )}

          {stateCount > 0 && blindspot?.type !== 'state_only' && (
            <span
              className="text-[9px] font-bold px-1 py-0.5 rounded-sm border bg-amber-500/15 text-amber-300 border-amber-500/40"
              title="State-controlled wire outlets are tracked separately from the independent L/C/R bar"
            >
              +{stateCount} STATE
            </span>
          )}

          {coverage?.uncorroborated && !blindspot && (
            <span
              className="inline-flex items-center gap-0.5 text-[9px] font-bold px-1 py-0.5 rounded-sm border bg-orange-500/15 text-orange-300 border-orange-500/40"
              title="High-risk report carried by a single source so far"
            >
              <ShieldAlert size={9} />
              SINGLE SRC
            </span>
          )}

          {!compact &&
            coverage?.factuality_summary &&
            coverage.factuality_summary !== 'UNRATED' && (
              <span className="text-[9px] px-1.5 py-0.5 rounded-sm border border-cyan-800/50 bg-cyan-950/30 text-cyan-300 font-bold">
                FACT: {coverage.factuality_summary}
              </span>
            )}
        </div>

        <a
          href={groundUrl}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(e) => e.stopPropagation()}
          className="inline-flex items-center gap-1 text-[10px] text-cyan-400 hover:text-cyan-200 transition-colors shrink-0"
          title="Cross-check this story on Ground News"
        >
          <span>GROUND NEWS</span>
          <ExternalLink size={9} />
        </a>
      </div>

      {/* 3-segment Independent Left / Center / Right bar */}
      {rated > 0 && (
        <div className="flex flex-col gap-0.5">
          <div
            className="w-full h-1.5 rounded-sm overflow-hidden flex bg-zinc-900 border border-zinc-800"
            title={spectrumTooltip}
          >
            {leftPct > 0 && (
              <div className="bg-sky-500 h-full transition-all" style={{ width: `${leftPct}%` }} />
            )}
            {centerPct > 0 && (
              <div
                className="bg-slate-400 h-full transition-all"
                style={{ width: `${centerPct}%` }}
              />
            )}
            {rightPct > 0 && (
              <div
                className="bg-rose-500 h-full transition-all"
                style={{ width: `${rightPct}%` }}
              />
            )}
          </div>
          <div className="flex items-center justify-between text-[9px] text-[var(--text-muted)]">
            <span className="text-sky-400">L {leftPct}%</span>
            <span className="text-slate-300">C {centerPct}%</span>
            <span className="text-rose-400">R {rightPct}%</span>
          </div>
        </div>
      )}

      {/* Detailed mode: Factuality & Ownership Breakdown */}
      {!compact && factTotal > 0 && factCounts && (
        <div className="flex flex-col gap-1 pt-1 border-t border-slate-800/80">
          <div className="flex items-center justify-between text-[9px] text-[var(--text-muted)]">
            <span className="tracking-widest font-bold">FACTUALITY MIX</span>
            <span>
              <span className="text-emerald-400">HIGH {factCounts.high}</span>
              {' · '}
              <span className="text-amber-300">MIX {factCounts.mixed}</span>
              {' · '}
              <span className="text-red-400">LOW {factCounts.low}</span>
            </span>
          </div>
          <div className="w-full h-1 rounded-sm overflow-hidden flex bg-zinc-900">
            {factCounts.high > 0 && (
              <div
                className="bg-emerald-500 h-full"
                style={{ width: `${(factCounts.high / factTotal) * 100}%` }}
              />
            )}
            {factCounts.mixed > 0 && (
              <div
                className="bg-amber-400 h-full"
                style={{ width: `${(factCounts.mixed / factTotal) * 100}%` }}
              />
            )}
            {factCounts.low > 0 && (
              <div
                className="bg-red-500 h-full"
                style={{ width: `${(factCounts.low / factTotal) * 100}%` }}
              />
            )}
          </div>
        </div>
      )}

      {!compact && ownerEntries.length > 0 && (
        <div className="flex items-center gap-1 flex-wrap">
          <span className="text-[9px] text-[var(--text-muted)] tracking-wider mr-0.5">OWNERS:</span>
          {ownerEntries.map(([cat, count]) => (
            <span
              key={cat}
              className={`text-[9px] px-1 py-0 rounded-sm border uppercase font-bold ${
                cat === 'state'
                  ? 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                  : cat === 'public'
                    ? 'bg-cyan-500/10 text-cyan-300 border-cyan-500/30'
                    : cat === 'nonprofit'
                      ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30'
                      : 'bg-slate-800/70 text-slate-300 border-slate-700'
              }`}
            >
              {cat} {count}
            </span>
          ))}
        </div>
      )}

      {/* Framing Diff callout */}
      {framingDiff?.summary && (
        <div className="text-[10px] text-cyan-200/90 bg-cyan-950/25 border border-cyan-800/40 rounded-sm px-1.5 py-1 leading-snug flex items-start gap-1.5">
          <Scale size={11} className="text-cyan-400 shrink-0 mt-0.5" />
          <span>
            <span className="text-cyan-400 font-bold">FRAMING: </span>
            {framingDiff.summary}
          </span>
        </div>
      )}

      {/* Geopolitical alignment / state media pills */}
      {(!compact || stateCount > 0) && nonWesternAlignments.length > 0 && (
        <div className="flex items-center gap-1 flex-wrap pt-0.5">
          {nonWesternAlignments.map(([alignment, count]) => {
            const isState = alignment.startsWith('state_');
            return (
              <span
                key={alignment}
                className={`text-[9px] px-1 py-0 rounded-sm border uppercase font-bold ${
                  isState
                    ? 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                    : 'bg-slate-800/70 text-slate-300 border-slate-700'
                }`}
              >
                {alignment.replace(/_/g, '-')} {count}
              </span>
            );
          })}
        </div>
      )}

      {!compact && blindspot?.reason && (
        <div className="text-[10px] text-[var(--text-secondary)] leading-snug pt-0.5">
          {blindspot.reason}
        </div>
      )}
    </div>
  );
}
