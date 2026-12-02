'use client';

import React from 'react';
import { ExternalLink, EyeOff, ShieldAlert } from 'lucide-react';
import type { NewsCoverage, SourceMeta } from '@/types/dashboard';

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
  return cleaned ? `https://ground.news/search?q=${encodeURIComponent(cleaned)}` : 'https://ground.news/';
}

export function SourceBiasBadge({ meta }: { meta?: SourceMeta | null }) {
  if (!meta) return null;
  const pill = biasPillStyle(meta.bias_bucket);
  const tooltipParts = [
    `${meta.canonical_name}: ${meta.bias.replace(/_/g, ' ').toUpperCase()}`,
    meta.factuality && meta.factuality !== 'unrated'
      ? `Factuality: ${formatFactuality(meta.factuality)}`
      : null,
    meta.alignment_label ? `Alignment: ${meta.alignment_label}` : null,
    meta.ownership ? `Ownership: ${meta.ownership}` : null,
  ].filter(Boolean);

  return (
    <span className="inline-flex items-center gap-1 shrink-0" title={tooltipParts.join(' · ')}>
      <span
        className={`text-[9px] font-bold font-mono px-1 py-0 border rounded-sm leading-tight ${pill.cls}`}
      >
        {pill.text}
      </span>
      {meta.is_state_media && (
        <span className="text-[9px] font-bold font-mono px-1 py-0 border rounded-sm leading-tight bg-amber-500/15 text-amber-300 border-amber-500/40">
          {meta.alignment_label}
        </span>
      )}
    </span>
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

  if (!coverage && !headline) return null;

  const nonWesternAlignments = Object.entries(coverage?.alignment_counts || {}).filter(
    ([key, count]) =>
      count > 0 &&
      key !== 'western' &&
      key !== 'independent' &&
      key !== 'hazard_official'
  );

  return (
    <div
      className={`font-mono ${
        compact
          ? 'mt-1 px-1.5 py-1 bg-black/50 border border-slate-800/80 rounded-sm'
          : 'p-2.5 bg-black/60 border border-slate-800 rounded-sm'
      } flex flex-col gap-1`}
    >
      {/* Top row: Blindspot / Uncorroborated / Source count + Ground News deep link */}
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

          {coverage?.uncorroborated && !blindspot && (
            <span
              className="inline-flex items-center gap-0.5 text-[9px] font-bold px-1 py-0.5 rounded-sm border bg-orange-500/15 text-orange-300 border-orange-500/40"
              title="High-risk report carried by a single source so far"
            >
              <ShieldAlert size={9} />
              SINGLE SRC
            </span>
          )}

          {!compact && coverage?.factuality_summary && coverage.factuality_summary !== 'UNRATED' && (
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

      {/* 3-segment Left / Center / Right bar */}
      {rated > 0 && (
        <div className="flex flex-col gap-0.5">
          <div
            className="w-full h-1.5 rounded-sm overflow-hidden flex bg-zinc-900 border border-zinc-800"
            title={`Left ${leftPct}% (${coverage?.left_count ?? 0}) · Center ${centerPct}% (${coverage?.center_count ?? 0}) · Right ${rightPct}% (${coverage?.right_count ?? 0})`}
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

      {/* Geopolitical alignment / state media breakdown (detailed mode or when state media present) */}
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
