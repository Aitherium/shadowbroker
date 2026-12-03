'use client';

/**
 * PanelDock — a side column that docked panels portal into, plus the
 * floating layer and the PANELS menu.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { motion } from '@/lib/motion';
import { LayoutGrid, RotateCcw, Check, Search, X, Radar } from 'lucide-react';
import {
  PANEL_PRESETS,
  bringToFront,
  clampDockWidth,
  patchPanel,
  resolvePanelState,
  setDockWidth,
  type DockSide,
} from '@/lib/panelLayout';
import { MOBILE_BAR_HEIGHT, usePanelWorkspace } from './PanelWorkspace';

const SLIDE_GAP = 40;

const MOBILE_SHORT_LABELS: Record<string, string> = {
  'data-layers': 'LAYERS',
  'intel-feed': 'INTEL',
  'mesh-chat': 'MESH',
  'data-filters': 'FILTERS',
  'time-machine': 'TIME',
  'agent-chat': 'AGENT',
  shodan: 'SHODAN',
  recon: 'RECON',
  'supply-chain': 'SCM',
  'cyber-threats': 'CYBER',
  civic: 'CIVIC',
  'ai-intel': 'AI',
};

const MOBILE_TAB_PRIORITY: Record<string, number> = {
  'data-layers': 1,
  'intel-feed': 2,
  'mesh-chat': 3,
  'data-filters': 4,
  'time-machine': 5,
  'agent-chat': 6,
  civic: 7,
  'cyber-threats': 8,
  shodan: 9,
  recon: 10,
  'supply-chain': 11,
  'ai-intel': 12,
};

export interface PanelDockProps {
  side: DockSide;
  /** false = slid off-screen (the LAYERS / INTEL edge tabs). */
  open: boolean;
  /** Tailwind positioning for the column (top/bottom/edge offsets, z). */
  className?: string;
  /** Fixed, non-panel content pinned above the panels (e.g. top controls). */
  children?: React.ReactNode;
}

export function PanelDock({ side, open, className = '', children }: PanelDockProps) {
  const { effectiveDockWidth, setDockEl, update, viewport, isMobile } = usePanelWorkspace();
  const width = effectiveDockWidth(side);
  const [liveWidth, setLiveWidth] = useState<number | null>(null);
  const [mobileToolsOpen, setMobileToolsOpen] = useState(false);
  const mobileDrawerRef = useRef<HTMLDivElement | null>(null);
  const w = liveWidth ?? width;
  const ref = useCallback((el: HTMLDivElement | null) => setDockEl(side, el), [setDockEl, side]);
  const vpRef = useRef(viewport);
  vpRef.current = viewport;

  useEffect(() => {
    if (!mobileToolsOpen) return undefined;
    const onDown = (e: PointerEvent) => {
      if (mobileDrawerRef.current && !mobileDrawerRef.current.contains(e.target as Node)) {
        setMobileToolsOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileToolsOpen(false);
    };
    window.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [mobileToolsOpen]);

  const beginWidthDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const sx = e.clientX;
    const startW = w;
    const pointerId = e.pointerId;
    let next: number | null = null;
    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      const dx = ev.clientX - sx;
      next = clampDockWidth(side === 'left' ? startW + dx : startW - dx, vpRef.current);
      setLiveWidth(next);
    };
    const onEnd = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onEnd);
      window.removeEventListener('pointercancel', onEnd);
      setLiveWidth(null);
      if (next !== null) {
        const n = next;
        update((l) => setDockWidth(l, side, n, vpRef.current));
      }
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onEnd);
    window.addEventListener('pointercancel', onEnd);
  };

  const hiddenX = side === 'left' ? -(w + SLIDE_GAP) : w + SLIDE_GAP;

  // Phone width: no side columns. Panels live in the mobile bottom sheet;
  // the right dock's pinned controls (search, node, terminal, updates) collapse
  // behind a compact top-right chip so the globe stays unobstructed on phones.
  if (isMobile) {
    if (!children || side === 'left') return null;
    return (
      <div
        ref={mobileDrawerRef}
        className="absolute top-2 right-2 z-[220] pointer-events-none hud-zone flex flex-col items-end"
        data-panel-dock={side}
      >
        <button
          type="button"
          data-testid="mobile-top-tools-toggle"
          aria-expanded={mobileToolsOpen}
          aria-label={mobileToolsOpen ? 'Hide search and node controls' : 'Open search and node controls'}
          onClick={() => setMobileToolsOpen((v) => !v)}
          className={`pointer-events-auto flex items-center gap-1.5 h-8 px-2.5 rounded border backdrop-blur-md text-[10px] font-mono tracking-[0.14em] font-semibold transition-colors shadow-[0_6px_18px_rgba(0,0,0,0.55)] ${
            mobileToolsOpen
              ? 'bg-[#0C0E13]/96 border-cyan-400/60 text-cyan-200'
              : 'bg-[#07080B]/90 border-white/[0.12] text-cyan-300/90 active:bg-[#0C0E13]'
          }`}
        >
          {mobileToolsOpen ? <X size={13} /> : <Search size={12} />}
          <span>{mobileToolsOpen ? 'CLOSE' : 'SEARCH'}</span>
        </button>
        <div
          className={
            mobileToolsOpen
              ? 'pointer-events-auto mt-2 w-[calc(100vw-1rem)] max-w-[440px] p-2.5 rounded-lg bg-[#07080B]/96 backdrop-blur-md border border-white/[0.12] shadow-[0_14px_36px_rgba(0,0,0,0.85)] flex flex-col gap-2'
              : 'hidden'
          }
        >
          {children}
        </div>
      </div>
    );
  }

  return (
    <motion.div
      className={`absolute pointer-events-none hud-zone ${className}`}
      style={{ width: w }}
      animate={{ x: open ? 0 : hiddenX }}
      transition={{ type: 'spring', damping: 30, stiffness: 250 }}
      data-panel-dock={side}
    >
      <div
        ref={ref}
        className={`h-full flex flex-col ${side === 'left' ? 'gap-3 pl-2 pr-2' : 'gap-4 pr-2 pl-2'} overflow-y-auto styled-scrollbar pointer-events-auto`}
        // Left dock keeps its scrollbar on the outer (left) edge, as before.
        style={{ direction: side === 'left' ? 'rtl' : 'ltr' }}
      >
        {children ? (
          <div className="flex flex-col gap-4 flex-shrink-0" style={{ order: -1000, direction: 'ltr' }}>
            {children}
          </div>
        ) : null}
      </div>
      <div
        className={`absolute top-0 bottom-0 w-2 cursor-ew-resize pointer-events-auto group ${side === 'left' ? '-right-2' : '-left-2'}`}
        style={{ touchAction: 'none' }}
        title="Drag to resize column; double-click to reset"
        onPointerDown={beginWidthDrag}
        onDoubleClick={() => update((l) => setDockWidth(l, side, side === 'left' ? 320 : 400))}
        data-dock-resize={side}
      >
        <div className="mx-auto h-full w-[2px] bg-transparent group-hover:bg-cyan-500/40 transition-colors" />
      </div>
    </motion.div>
  );
}

/** Full-viewport layer that floating panels portal into. */
export function PanelFloatLayer({ className = '' }: { className?: string }) {
  const { setFloatEl } = usePanelWorkspace();
  return <div ref={setFloatEl} className={`absolute inset-0 pointer-events-none hud-zone ${className}`} data-panel-float-layer />;
}

/** PANELS menu: reopen/raise any registered panel, presets, reset. */
export function PanelsMenu({ className = '' }: { className?: string }) {
  const { definitions, layout, update, applyPreset, resetLayout, arrangeFloats } = usePanelWorkspace();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const closedCount = definitions.filter((d) => resolvePanelState(layout, d).closed).length;
  const floatingCount = definitions.filter((d) => {
    const s = resolvePanelState(layout, d);
    return s.mode === 'floating' && !s.closed && !s.poppedOut;
  }).length;

  return (
    <div ref={rootRef} className={`relative pointer-events-auto hud-zone ${className}`}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex items-center gap-1.5 px-2.5 py-1 bg-[#07080B]/92 backdrop-blur-md border border-white/[0.09] rounded-[3px] text-cyan-300/85 hover:text-cyan-200 hover:border-cyan-400/45 hover:bg-[#0C0E13]/95 shadow-[0_6px_20px_rgba(0,0,0,0.45)] transition-colors"
        aria-expanded={open}
        aria-haspopup="menu"
        title="Show, hide and arrange panels"
      >
        <LayoutGrid size={11} />
        <span className="text-[9px] font-mono tracking-[0.25em] font-bold">PANELS</span>
        {closedCount > 0 && <span className="text-[9px] font-mono text-amber-400/90">{closedCount} HIDDEN</span>}
      </button>
      {open && (
        <div
          role="menu"
          className="absolute left-1/2 -translate-x-1/2 mt-1 w-64 max-h-[70vh] overflow-y-auto styled-scrollbar bg-[#07080B]/96 backdrop-blur-md border border-white/[0.09] rounded-[4px] shadow-[0_14px_40px_rgba(0,0,0,0.82)] font-mono text-[10px] z-50"
        >
          <div className="px-3 pt-2 pb-1 text-[9px] tracking-[0.25em] text-white/40">PANELS</div>
          {definitions.map((d) => {
            const s = resolvePanelState(layout, d);
            const where = s.poppedOut ? 'WINDOW' : s.mode === 'floating' ? 'FLOAT' : s.dock.toUpperCase();
            return (
              <button
                key={d.id}
                type="button"
                role="menuitemcheckbox"
                aria-checked={!s.closed}
                onClick={() =>
                  update((l) =>
                    s.closed
                      ? bringToFront(patchPanel(l, d.id, { closed: false, minimized: false }), d.id)
                      : patchPanel(l, d.id, { closed: true, poppedOut: false }),
                  )
                }
                className="w-full flex items-center gap-2 px-3 py-1.5 text-left hover:bg-white/[0.05] transition-colors"
              >
                <span className={`w-3 h-3 border rounded-[2px] flex items-center justify-center ${s.closed ? 'border-white/20' : 'border-cyan-400/70 text-cyan-300 bg-cyan-500/10'}`}>
                  {!s.closed && <Check size={9} />}
                </span>
                <span className={`flex-1 truncate tracking-wider ${s.closed ? 'text-white/45' : 'text-cyan-200/90'}`}>{d.title}</span>
                <span className="text-[8px] text-white/35 tracking-widest">{s.closed ? '' : s.minimized ? 'MIN' : where}</span>
              </button>
            );
          })}
          <div className="mt-1 border-t border-white/[0.08] px-3 pt-2 pb-1 text-[9px] tracking-[0.25em] text-white/40">
            FLOATING ({floatingCount})
          </div>
          {(['tile', 'cascade'] as const).map((kind) => (
            <button
              key={kind}
              type="button"
              role="menuitem"
              disabled={floatingCount === 0}
              title={
                kind === 'tile'
                  ? 'Arrange floating panels in a grid over the free map area'
                  : 'Stack floating panels diagonally over the free map area'
              }
              onClick={() => {
                arrangeFloats(kind);
                setOpen(false);
              }}
              className="w-full px-3 py-1.5 text-left text-cyan-300/85 tracking-wider hover:bg-white/[0.05] transition-colors disabled:text-white/25 disabled:hover:bg-transparent"
            >
              {kind === 'tile' ? 'TILE' : 'CASCADE'}
            </button>
          ))}
          <div className="mt-1 border-t border-white/[0.08] px-3 pt-2 pb-1 text-[9px] tracking-[0.25em] text-white/40">LAYOUT</div>
          {PANEL_PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              role="menuitem"
              title={p.description}
              onClick={() => {
                applyPreset(p.id);
                setOpen(false);
              }}
              className="w-full px-3 py-1.5 text-left text-cyan-300/85 tracking-wider hover:bg-white/[0.05] transition-colors"
            >
              {p.label.toUpperCase()}
            </button>
          ))}
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              resetLayout();
              setOpen(false);
            }}
            className="w-full flex items-center gap-2 px-3 py-2 text-left text-amber-400/90 tracking-wider hover:bg-amber-950/30 border-t border-white/[0.08] transition-colors"
          >
            <RotateCcw size={10} /> RESET LAYOUT
          </button>
        </div>
      )}
    </div>
  );
}


export interface MobilePanelBarProps {
  onOpenRadial?: () => void;
  radialOpen?: boolean;
  activeLayerCount?: number;
}

/**
 * Phone-width tab bar: pinned RADIAL trigger + compact buttons for registered
 * panels. Tapping opens that panel as the bottom sheet (tap again or X to
 * return to the map).
 */
export function MobilePanelBar({
  onOpenRadial,
  radialOpen = false,
  activeLayerCount,
}: MobilePanelBarProps = {}) {
  const { isMobile, definitions, mobileActive, setMobileActive } = usePanelWorkspace();
  if (!isMobile) return null;

  const orderedDefs = [...definitions].sort((a, b) => {
    const pa = MOBILE_TAB_PRIORITY[a.id] ?? 99;
    const pb = MOBILE_TAB_PRIORITY[b.id] ?? 99;
    if (pa !== pb) return pa - pb;
    return a.order - b.order;
  });

  return (
    <nav
      aria-label="Panels"
      className="fixed left-0 right-0 bottom-0 z-[8800] flex items-center bg-[#07080B]/97 backdrop-blur-md border-t border-white/[0.1] hud-zone"
      style={{ minHeight: MOBILE_BAR_HEIGHT, paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
    >
      {onOpenRadial && (
        <div className="shrink-0 flex items-center pl-2 pr-1.5 py-1.5 border-r border-white/[0.08]">
          <button
            type="button"
            data-testid="mobile-radial-button"
            aria-expanded={radialOpen}
            onClick={() => {
              setMobileActive(null);
              onOpenRadial();
            }}
            className={`flex items-center gap-1.5 h-9 px-2.5 rounded-[4px] border text-[10px] font-mono tracking-[0.14em] font-bold whitespace-nowrap transition-colors ${
              radialOpen
                ? 'text-cyan-200 border-cyan-400/75 bg-cyan-500/20'
                : 'text-cyan-300 border-cyan-500/45 bg-cyan-500/10 active:bg-cyan-500/20'
            }`}
          >
            <Radar size={13} />
            <span>RADIAL</span>
            {typeof activeLayerCount === 'number' && (
              <span className="px-1 py-0.5 rounded bg-[#07080B]/90 border border-cyan-400/40 text-[9px] tabular-nums leading-none text-cyan-200">
                {activeLayerCount}
              </span>
            )}
          </button>
        </div>
      )}
      <div className="flex-1 min-w-0 flex items-center gap-1 px-1.5 py-1.5 overflow-x-auto styled-scrollbar">
        {orderedDefs.map((d) => {
          const on = mobileActive === d.id;
          const shortLabel = MOBILE_SHORT_LABELS[d.id] ?? d.title.split(' — ')[0];
          return (
            <button
              key={d.id}
              type="button"
              aria-pressed={on}
              onClick={() => setMobileActive(on ? null : d.id)}
              className={`shrink-0 h-9 px-2.5 text-[10px] font-mono tracking-[0.14em] font-semibold border rounded-[4px] whitespace-nowrap transition-colors ${
                on
                  ? 'text-cyan-200 border-cyan-400/70 bg-cyan-500/15'
                  : 'text-white/60 border-white/[0.09] active:bg-white/[0.07]'
              }`}
            >
              {shortLabel}
            </button>
          );
        })}
      </div>
    </nav>
  );
}
