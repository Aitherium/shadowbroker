'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PanelLeft, Search, X } from 'lucide-react';
import type { ActiveLayers } from '@/types/dashboard';
import { usePanelWorkspace } from '@/components/panels/PanelWorkspace';
import { bringToFront, patchPanel, resolvePanelState } from '@/lib/panelLayout';
import {
  RADIAL_DOMAINS,
  RADIAL_DOMAIN_BY_ID,
  RADIAL_LAYERS_BY_DOMAIN,
  RADIAL_MODULES,
  RADIAL_PRESETS,
  buildAllOnLayers,
  countActiveLayersInDomain,
  countTotalActiveLayers,
  describeAnnularSector,
  describeArc,
  hexToRgba,
  polarToCartesian,
  searchRadialCatalog,
  sectorMidpoint,
  type RadialDomainId,
  type RadialLayerDomainId,
  type RadialLayerEntry,
  type RadialModuleEntry,
  type RadialPresetMeta,
} from '@/lib/radialCatalog';

export interface RadialCommandMenuProps {
  activeLayers: ActiveLayers;
  setActiveLayers: React.Dispatch<React.SetStateAction<ActiveLayers>>;
  onResetLayers: () => void;
  leftDockOpen: boolean;
  onToggleLeftDock: () => void;
  onSettingsClick: () => void;
  onLegendClick: () => void;
  onOpenSarAoiEditor?: () => void;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}

type HoveredItem =
  | { kind: 'layer'; entry: RadialLayerEntry; accent: string }
  | { kind: 'module'; entry: RadialModuleEntry; accent: string }
  | { kind: 'domain'; domainId: RadialDomainId }
  | { kind: 'preset'; preset: RadialPresetMeta }
  | null;

type OuterWedgeItem =
  | { kind: 'layer'; entry: RadialLayerEntry; accent: string; isActive: boolean }
  | { kind: 'module'; entry: RadialModuleEntry; accent: string; isActive: boolean };

const VIEWBOX_SIZE = 640;
const CX = VIEWBOX_SIZE / 2;
const CY = VIEWBOX_SIZE / 2;
const CORE_R = 98;
const INNER_R_IN = 104;
const INNER_R_OUT = 184;
const OUTER_R_IN = 192;
const OUTER_R_OUT = 306;
const INNER_SECTOR_GAP_DEG = 2.4;
const INNER_START_OFFSET_DEG = -30;
const MAX_SEARCH_WEDGES = 18;
const COMPACT_WHEEL_BREAKPOINT = 640;

// Mobile touch-first domain ring geometry (260x260 viewBox)
const MOBILE_VIEWBOX = 260;
const MOBILE_CX = MOBILE_VIEWBOX / 2;
const MOBILE_CY = MOBILE_VIEWBOX / 2;
const MOBILE_CORE_R = 48;
const MOBILE_INNER_R_IN = 53;
const MOBILE_INNER_R_OUT = 122;

const OBSIDIAN_BG = '#07080B';
const OBSIDIAN_SURFACE = '#0C0E13';
const HAIRLINE_INACTIVE = 'rgba(255,255,255,0.09)';

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (target.isContentEditable) return true;
  return Boolean(target.closest('[contenteditable="true"]'));
}

export function RadialCommandMenu({
  activeLayers,
  setActiveLayers,
  onResetLayers,
  leftDockOpen,
  onToggleLeftDock,
  onSettingsClick,
  onLegendClick,
  onOpenSarAoiEditor,
  open: controlledOpen,
  onOpenChange,
}: RadialCommandMenuProps) {
  const workspace = usePanelWorkspace();
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const isOpen = controlledOpen ?? uncontrolledOpen;
  const isOpenRef = useRef(isOpen);
  isOpenRef.current = isOpen;

  const setOpenState = useCallback(
    (next: boolean) => {
      if (controlledOpen === undefined) setUncontrolledOpen(next);
      onOpenChange?.(next);
    },
    [controlledOpen, onOpenChange],
  );

  const [activeDomainId, setActiveDomainId] = useState<RadialDomainId>('air_space');
  const [hoveredItem, setHoveredItem] = useState<HoveredItem>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const isCompactWheel = workspace.viewport.width < COMPACT_WHEEL_BREAKPOINT;
  const wheelSize = Math.max(
    340,
    Math.min(workspace.viewport.width - 32, workspace.viewport.height - 132, 620),
  );
  const coreScale = wheelSize / VIEWBOX_SIZE;

  const totalStats = useMemo(() => countTotalActiveLayers(activeLayers), [activeLayers]);
  const activeRatio = totalStats.total > 0 ? totalStats.active / totalStats.total : 0;

  const isModuleOpen = useCallback(
    (panelId?: string): boolean => {
      if (!panelId) return false;
      if (workspace.isMobile) {
        return workspace.mobileActive === panelId;
      }
      const def = workspace.definitions.find((d) => d.id === panelId);
      if (def) {
        return !resolvePanelState(workspace.layout, def).closed;
      }
      const stored = workspace.layout.panels[panelId];
      return stored?.closed === false;
    },
    [workspace.definitions, workspace.isMobile, workspace.layout, workspace.mobileActive],
  );

  const openModulesCount = useMemo(
    () =>
      RADIAL_MODULES.filter((m) => m.kind === 'panel' && isModuleOpen(m.panelId)).length,
    [isModuleOpen],
  );
  const panelModulesTotal = useMemo(
    () => RADIAL_MODULES.filter((m) => m.kind === 'panel').length,
    [],
  );

  const closeMenu = useCallback(() => {
    setOpenState(false);
    setHoveredItem(null);
  }, [setOpenState]);

  const toggleMenu = useCallback(() => {
    const next = !isOpenRef.current;
    if (!next) setHoveredItem(null);
    setOpenState(next);
  }, [setOpenState]);

  // Global keyboard shortcuts: R toggles wheel, Escape closes, 1-6/Arrows navigate, / focuses search
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isOpen) {
        e.preventDefault();
        closeMenu();
        return;
      }

      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (isEditableTarget(e.target)) return;

      if (e.key === 'r' || e.key === 'R') {
        e.preventDefault();
        toggleMenu();
        return;
      }

      if (!isOpen) return;

      if (e.key === '/') {
        e.preventDefault();
        searchInputRef.current?.focus();
        return;
      }

      if (e.key >= '1' && e.key <= '6') {
        const idx = Number(e.key) - 1;
        const domain = RADIAL_DOMAINS[idx];
        if (domain) {
          e.preventDefault();
          setSearchQuery('');
          setActiveDomainId(domain.id);
          setHoveredItem(null);
        }
        return;
      }

      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault();
        const delta = e.key === 'ArrowRight' ? 1 : -1;
        setSearchQuery('');
        setActiveDomainId((prev) => {
          const curIdx = RADIAL_DOMAINS.findIndex((d) => d.id === prev);
          const nextIdx = (curIdx + delta + RADIAL_DOMAINS.length) % RADIAL_DOMAINS.length;
          return RADIAL_DOMAINS[nextIdx].id;
        });
        setHoveredItem(null);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [closeMenu, isOpen, toggleMenu]);

  const handleToggleLayer = useCallback(
    (key: keyof ActiveLayers) => {
      setActiveLayers((prev) => ({
        ...prev,
        [key]: !prev[key],
      }));
    },
    [setActiveLayers],
  );

  const handleToggleDomainPower = useCallback(
    (domainId: RadialLayerDomainId) => {
      const entries = RADIAL_LAYERS_BY_DOMAIN[domainId];
      setActiveLayers((prev) => {
        const allOn = entries.every((entry) => prev[entry.key]);
        const next = { ...prev };
        for (const entry of entries) {
          next[entry.key] = !allOn;
        }
        return next;
      });
    },
    [setActiveLayers],
  );

  const handleActivateModule = useCallback(
    (entry: RadialModuleEntry) => {
      if (entry.kind === 'action') {
        if (entry.actionId === 'settings') onSettingsClick();
        else if (entry.actionId === 'legend') onLegendClick();
        closeMenu();
        return;
      }

      const panelId = entry.panelId;
      if (!panelId) return;

      if (workspace.isMobile) {
        workspace.setMobileActive(workspace.mobileActive === panelId ? null : panelId);
        closeMenu();
        return;
      }

      const currentlyOpen = isModuleOpen(panelId);
      if (currentlyOpen) {
        workspace.update((prev) => patchPanel(prev, panelId, { closed: true }));
      } else {
        workspace.update((prev) => {
          const opened = patchPanel(prev, panelId, {
            closed: false,
            minimized: false,
            mode: 'floating',
            poppedOut: false,
          });
          return bringToFront(opened, panelId);
        });
      }
      closeMenu();
    },
    [closeMenu, isModuleOpen, onLegendClick, onSettingsClick, workspace],
  );

  const handleApplyPreset = useCallback(
    (preset: RadialPresetMeta) => {
      if (preset.id === 'reset') {
        onResetLayers();
        return;
      }
      if (preset.id === 'all_on') {
        setActiveLayers((prev) => buildAllOnLayers(prev));
        return;
      }
      setActiveLayers(preset.build());
    },
    [onResetLayers, setActiveLayers],
  );

  const searchMatches = useMemo(() => searchRadialCatalog(searchQuery), [searchQuery]);
  const isSearching = searchQuery.trim().length > 0;

  const outerItems = useMemo<OuterWedgeItem[]>(() => {
    if (isSearching) {
      const matches = isCompactWheel ? searchMatches : searchMatches.slice(0, MAX_SEARCH_WEDGES);
      return matches.map((match) =>
        match.kind === 'layer'
          ? {
              kind: 'layer',
              entry: match.entry,
              accent: match.accent,
              isActive: Boolean(activeLayers[match.entry.key]),
            }
          : {
              kind: 'module',
              entry: match.entry,
              accent: match.accent,
              isActive: match.entry.kind === 'panel' && isModuleOpen(match.entry.panelId),
            },
      );
    }

    if (activeDomainId === 'modules_tools') {
      return RADIAL_MODULES.map((entry) => ({
        kind: 'module',
        entry,
        accent: entry.accent,
        isActive: entry.kind === 'panel' && isModuleOpen(entry.panelId),
      }));
    }

    const domain = RADIAL_DOMAIN_BY_ID[activeDomainId];
    return RADIAL_LAYERS_BY_DOMAIN[activeDomainId].map((entry) => ({
      kind: 'layer',
      entry,
      accent: domain.accent,
      isActive: Boolean(activeLayers[entry.key]),
    }));
  }, [activeDomainId, activeLayers, isCompactWheel, isModuleOpen, isSearching, searchMatches]);

  const activeDomainMeta = RADIAL_DOMAIN_BY_ID[activeDomainId];

  // Center core readout metadata
  const coreReadout = useMemo(() => {
    if (hoveredItem?.kind === 'layer') {
      const isOn = Boolean(activeLayers[hoveredItem.entry.key]);
      return {
        eyebrow: `${RADIAL_DOMAIN_BY_ID[hoveredItem.entry.domain].shortLabel} · ${isOn ? 'ON' : 'OFF'}`,
        title: hoveredItem.entry.label,
        subtitle: hoveredItem.entry.description,
        accent: hoveredItem.accent,
        showSarAoiAction: hoveredItem.entry.key === 'sar' && Boolean(onOpenSarAoiEditor),
      };
    }
    if (hoveredItem?.kind === 'module') {
      const open =
        hoveredItem.entry.kind === 'panel' && isModuleOpen(hoveredItem.entry.panelId);
      return {
        eyebrow:
          hoveredItem.entry.kind === 'panel'
            ? open
              ? 'MODULE · OPEN'
              : 'MODULE · LAUNCH'
            : 'ACTION · MODAL',
        title: hoveredItem.entry.label,
        subtitle: hoveredItem.entry.description,
        accent: hoveredItem.accent,
        showSarAoiAction: false,
      };
    }
    if (hoveredItem?.kind === 'preset') {
      return {
        eyebrow: 'PRESET PROFILE',
        title: hoveredItem.preset.label,
        subtitle: hoveredItem.preset.description,
        accent: '#06b6d4',
        showSarAoiAction: false,
      };
    }
    if (hoveredItem?.kind === 'domain') {
      const dom = RADIAL_DOMAIN_BY_ID[hoveredItem.domainId];
      if (dom.id === 'modules_tools') {
        return {
          eyebrow: `${openModulesCount}/${panelModulesTotal} OPEN`,
          title: dom.label,
          subtitle: dom.description,
          accent: dom.accent,
          showSarAoiAction: false,
        };
      }
      const stats = countActiveLayersInDomain(activeLayers, dom.id);
      return {
        eyebrow: `${stats.active}/${stats.total} LIVE`,
        title: dom.label,
        subtitle: dom.description,
        accent: dom.accent,
        showSarAoiAction: false,
      };
    }
    if (isSearching) {
      return {
        eyebrow: `${searchMatches.length} MATCH${searchMatches.length === 1 ? '' : 'ES'}`,
        title: searchMatches.length > 0 ? 'FILTER ACTIVE' : 'NO MATCHES',
        subtitle:
          searchMatches.length > MAX_SEARCH_WEDGES
            ? `Showing top ${MAX_SEARCH_WEDGES} of ${searchMatches.length} matches`
            : 'Click any outer sector to toggle or launch',
        accent: '#06b6d4',
        showSarAoiAction: false,
      };
    }
    return {
      eyebrow: `${totalStats.active} / ${totalStats.total} LIVE`,
      title: activeDomainMeta.label,
      subtitle: activeDomainMeta.description,
      accent: activeDomainMeta.accent,
      showSarAoiAction: false,
    };
  }, [
    activeDomainMeta,
    activeLayers,
    hoveredItem,
    isModuleOpen,
    isSearching,
    onOpenSarAoiEditor,
    openModulesCount,
    panelModulesTotal,
    searchMatches.length,
    totalStats.active,
    totalStats.total,
  ]);

  // Progress arc geometry for the Floating Command Orb (48x48 SVG, r=21)
  const orbR = 21;
  const orbCircumference = 2 * Math.PI * orbR;
  const orbDashOffset = orbCircumference * (1 - activeRatio);
  const orbAccent = isOpen ? activeDomainMeta.accent : '#06b6d4';

  const hideOrbForMobileSheet = workspace.isMobile && workspace.mobileActive !== null;

  return (
    <>
      {/* ── FLOATING OBSIDIAN COMMAND ORB ─────────────────────────────────── */}
      <div
        className={`fixed right-3 bottom-[4.25rem] md:left-6 md:right-auto md:bottom-[7.25rem] z-[8400] group/orb select-none ${
          hideOrbForMobileSheet ? 'hidden md:block' : ''
        }`}
      >
        <button
          type="button"
          data-testid="radial-command-orb"
          onClick={toggleMenu}
          aria-expanded={isOpen}
          aria-label={isOpen ? 'Close Radial Command Menu (R)' : 'Open Radial Command Menu (R)'}
          className="relative w-12 h-12 rounded-full flex items-center justify-center transition-transform duration-150 ease-out active:scale-95 hover:scale-105 focus:outline-none"
          style={{
            backgroundColor: OBSIDIAN_BG,
            border: `1px solid ${isOpen ? hexToRgba(orbAccent, 0.75) : 'rgba(255,255,255,0.14)'}`,
            boxShadow: '0 8px 24px rgba(0,0,0,0.65)',
          }}
        >
          {/* Perimeter progress ring + concentric orbital icon */}
          <svg
            viewBox="0 0 48 48"
            className="w-12 h-12 absolute inset-0 pointer-events-none"
            aria-hidden="true"
          >
            {/* Track */}
            <circle
              cx="24"
              cy="24"
              r={orbR}
              fill="none"
              stroke="rgba(255,255,255,0.08)"
              strokeWidth="1.75"
            />
            {/* Live active-layer progress arc */}
            <circle
              cx="24"
              cy="24"
              r={orbR}
              fill="none"
              stroke={orbAccent}
              strokeWidth="2"
              strokeLinecap="round"
              strokeDasharray={orbCircumference}
              strokeDashoffset={orbDashOffset}
              transform="rotate(-90 24 24)"
              style={{ transition: 'stroke-dashoffset 220ms ease, stroke 180ms ease' }}
            />
            {/* Concentric radar / orbital icon */}
            <circle
              cx="24"
              cy="24"
              r="12"
              fill="none"
              stroke="rgba(255,255,255,0.22)"
              strokeWidth="1"
              strokeDasharray="6 3"
            />
            <circle
              cx="24"
              cy="24"
              r="6.5"
              fill="none"
              stroke={hexToRgba(orbAccent, 0.85)}
              strokeWidth="1.25"
            />
            <line
              x1="24"
              y1="9"
              x2="24"
              y2="14"
              stroke={hexToRgba(orbAccent, 0.85)}
              strokeWidth="1.25"
            />
            <line
              x1="24"
              y1="34"
              x2="24"
              y2="39"
              stroke="rgba(255,255,255,0.28)"
              strokeWidth="1"
            />
            <line
              x1="9"
              y1="24"
              x2="14"
              y2="24"
              stroke="rgba(255,255,255,0.28)"
              strokeWidth="1"
            />
            <line
              x1="34"
              y1="24"
              x2="39"
              y2="24"
              stroke="rgba(255,255,255,0.28)"
              strokeWidth="1"
            />
            <circle cx="24" cy="24" r="2.2" fill={orbAccent} />
          </svg>

          {/* Active layer count badge */}
          <span
            data-testid="radial-orb-count"
            className="absolute -top-1 -right-1 min-w-[20px] h-[17px] px-1 rounded-full flex items-center justify-center text-[9px] font-mono font-semibold tabular-nums leading-none"
            style={{
              backgroundColor: OBSIDIAN_SURFACE,
              border: `1px solid ${hexToRgba(orbAccent, 0.55)}`,
              color: '#F3F4F6',
            }}
          >
            {totalStats.active}
          </span>
        </button>

        {/* Compact tooltip (desktop hover/focus only) */}
        <div
          className="hidden md:block pointer-events-none absolute left-14 top-1/2 -translate-y-1/2 opacity-0 translate-x-1 group-hover/orb:opacity-100 group-hover/orb:translate-x-0 group-focus-within/orb:opacity-100 group-focus-within/orb:translate-x-0 transition-all duration-150 whitespace-nowrap px-2 py-1 rounded text-[10px] font-mono tracking-widest uppercase"
          style={{
            backgroundColor: OBSIDIAN_SURFACE,
            border: '1px solid rgba(255,255,255,0.12)',
            color: '#E5E7EB',
          }}
        >
          RADIAL <span className="text-cyan-400">[R]</span>
        </div>
      </div>

      {/* ── CONCENTRIC RADIAL WHEEL MODAL OVERLAY ─────────────────────────── */}
      {isOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Radial Command Menu"
          data-testid="radial-command-modal"
          className={`fixed inset-x-0 top-0 z-[8900] flex flex-col items-center select-none ${
            isCompactWheel
              ? 'justify-end p-2 pb-[calc(0.5rem+env(safe-area-inset-bottom,0px))]'
              : 'justify-center p-3'
          }`}
          style={{ bottom: 'var(--aither-cbar-h, 0px)' }}
        >
          {/* Obsidian backdrop */}
          <div
            data-testid="radial-backdrop"
            onClick={closeMenu}
            className="absolute inset-0 bg-[#050609]/80 backdrop-blur-[4px]"
          />

          {isCompactWheel ? (
            /* ── MOBILE TOUCH-FIRST OBSIDIAN RADIAL SHEET (< 640px) ──────── */
            <div
              data-testid="radial-mobile-layout"
              className="relative z-10 w-full max-w-[440px] max-h-full flex flex-col rounded-xl overflow-hidden bg-[#07080B]/97 border border-white/[0.12] shadow-[0_20px_60px_rgba(0,0,0,0.92)]"
            >
              {/* Header */}
              <div className="flex items-center justify-between gap-2 px-3 py-2.5 bg-[#0C0E13]/95 border-b border-white/[0.08] shrink-0">
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{
                      backgroundColor: activeDomainMeta.accent,
                      boxShadow: `0 0 8px ${hexToRgba(activeDomainMeta.accent, 0.7)}`,
                    }}
                  />
                  <span className="text-[11px] font-mono font-bold tracking-[0.18em] text-zinc-100 truncate">
                    RADIAL COMMAND
                  </span>
                  <span className="px-1.5 py-0.5 rounded bg-[#07080B] border border-white/[0.1] text-[9.5px] font-mono tabular-nums text-cyan-300 shrink-0">
                    {totalStats.active}/{totalStats.total}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={closeMenu}
                  aria-label="Close Radial Command Menu"
                  data-testid="radial-close-button"
                  className="w-9 h-9 -mr-1 rounded-md flex items-center justify-center text-zinc-300 hover:text-white active:bg-white/[0.08] transition-colors"
                >
                  <X size={18} />
                </button>
              </div>

              {/* Upper Centerpiece: Touch-Sized 6-Domain Radial Wheel */}
              <div className="shrink-0 flex flex-col items-center pt-2.5 pb-2 px-3 bg-[#07080B]/95 border-b border-white/[0.06]">
                <div className="relative w-[min(236px,62vw)] h-[min(236px,62vw)]">
                  <svg
                    viewBox={`0 0 ${MOBILE_VIEWBOX} ${MOBILE_VIEWBOX}`}
                    className="w-full h-full overflow-visible"
                    role="presentation"
                  >
                    <circle
                      cx={MOBILE_CX}
                      cy={MOBILE_CY}
                      r={MOBILE_INNER_R_OUT + 4}
                      fill="rgba(12,14,19,0.55)"
                      stroke="rgba(255,255,255,0.06)"
                      strokeWidth="1"
                    />
                    <g data-testid="radial-inner-ring">
                      {RADIAL_DOMAINS.map((domain, idx) => {
                        const sectorSpan = 360 / RADIAL_DOMAINS.length;
                        const startDeg =
                          INNER_START_OFFSET_DEG + idx * sectorSpan + INNER_SECTOR_GAP_DEG / 2;
                        const endDeg =
                          INNER_START_OFFSET_DEG +
                          (idx + 1) * sectorSpan -
                          INNER_SECTOR_GAP_DEG / 2;
                        const isSelected = !isSearching && activeDomainId === domain.id;

                        const sectorPath = describeAnnularSector(
                          MOBILE_CX,
                          MOBILE_CY,
                          MOBILE_INNER_R_IN,
                          MOBILE_INNER_R_OUT,
                          startDeg,
                          endDeg,
                        );
                        const outerEdgeArc = describeArc(
                          MOBILE_CX,
                          MOBILE_CY,
                          MOBILE_INNER_R_OUT - 1.5,
                          startDeg + 1,
                          endDeg - 1,
                        );
                        const mid = sectorMidpoint(
                          MOBILE_CX,
                          MOBILE_CY,
                          MOBILE_INNER_R_IN + 10,
                          MOBILE_INNER_R_OUT - 4,
                          startDeg,
                          endDeg,
                        );
                        const powerPos = polarToCartesian(
                          MOBILE_CX,
                          MOBILE_CY,
                          MOBILE_INNER_R_IN + 10,
                          mid.midDeg,
                        );

                        const isLayerDomain = domain.id !== 'modules_tools';
                        const stats = isLayerDomain
                          ? countActiveLayersInDomain(
                              activeLayers,
                              domain.id as RadialLayerDomainId,
                            )
                          : { active: openModulesCount, total: panelModulesTotal };
                        const allDomainOn = isLayerDomain && stats.active === stats.total;
                        const anyDomainOn = stats.active > 0;

                        return (
                          <g
                            key={domain.id}
                            role="button"
                            tabIndex={0}
                            data-testid={`radial-domain-${domain.id}`}
                            aria-label={`${domain.label} (${stats.active}/${stats.total})`}
                            aria-pressed={isSelected}
                            className="cursor-pointer focus:outline-none"
                            onClick={() => {
                              setSearchQuery('');
                              setActiveDomainId(domain.id);
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                setSearchQuery('');
                                setActiveDomainId(domain.id);
                              }
                            }}
                          >
                            <path
                              d={sectorPath}
                              fill={
                                isSelected
                                  ? hexToRgba(domain.accent, 0.2)
                                  : OBSIDIAN_SURFACE
                              }
                              stroke={
                                isSelected
                                  ? hexToRgba(domain.accent, 0.85)
                                  : HAIRLINE_INACTIVE
                              }
                              strokeWidth={isSelected ? 1.5 : 1}
                            />
                            {isSelected && (
                              <path
                                d={outerEdgeArc}
                                fill="none"
                                stroke={domain.accent}
                                strokeWidth="2.5"
                                strokeLinecap="round"
                              />
                            )}
                            {isLayerDomain && (
                              <g
                                role="button"
                                tabIndex={0}
                                data-testid={`radial-domain-power-${domain.id}`}
                                aria-label={`Toggle all ${domain.label} layers`}
                                className="cursor-pointer focus:outline-none"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleToggleDomainPower(domain.id as RadialLayerDomainId);
                                }}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' || e.key === ' ') {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    handleToggleDomainPower(domain.id as RadialLayerDomainId);
                                  }
                                }}
                              >
                                <circle
                                  cx={powerPos.x}
                                  cy={powerPos.y}
                                  r="8"
                                  fill="transparent"
                                />
                                <circle
                                  cx={powerPos.x}
                                  cy={powerPos.y}
                                  r="3.8"
                                  fill={
                                    allDomainOn
                                      ? domain.accent
                                      : anyDomainOn
                                        ? hexToRgba(domain.accent, 0.35)
                                        : OBSIDIAN_BG
                                  }
                                  stroke={
                                    anyDomainOn
                                      ? domain.accent
                                      : 'rgba(255,255,255,0.28)'
                                  }
                                  strokeWidth="1.2"
                                />
                              </g>
                            )}
                            <text
                              x={mid.x}
                              y={mid.y - 4}
                              textAnchor="middle"
                              dominantBaseline="central"
                              fill={isSelected ? '#F8FAFC' : '#CBD5E1'}
                              fontSize="9.5"
                              fontWeight="700"
                              letterSpacing="0.06em"
                              style={{
                                fontFamily:
                                  'var(--font-jetbrains-mono), "JetBrains Mono", ui-monospace, monospace',
                                pointerEvents: 'none',
                              }}
                            >
                              {domain.shortLabel}
                            </text>
                            <text
                              x={mid.x}
                              y={mid.y + 9}
                              textAnchor="middle"
                              dominantBaseline="central"
                              fill={anyDomainOn ? domain.accent : '#6B7280'}
                              fontSize="8.5"
                              fontWeight="600"
                              style={{
                                fontFamily:
                                  'var(--font-jetbrains-mono), "JetBrains Mono", ui-monospace, monospace',
                                pointerEvents: 'none',
                              }}
                            >
                              {stats.active}/{stats.total}
                            </text>
                          </g>
                        );
                      })}
                    </g>
                    <circle
                      cx={MOBILE_CX}
                      cy={MOBILE_CY}
                      r={MOBILE_CORE_R}
                      fill={OBSIDIAN_BG}
                      stroke={hexToRgba(coreReadout.accent, 0.7)}
                      strokeWidth="1.25"
                    />
                  </svg>

                  {/* Mobile Center Core Readout */}
                  <div
                    data-testid="radial-center-core"
                    className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-[35%] h-[35%] rounded-full flex flex-col items-center justify-center px-1 text-center pointer-events-none"
                  >
                    <div
                      className="text-[8px] font-mono font-bold tracking-[0.1em] uppercase truncate max-w-full"
                      style={{ color: coreReadout.accent }}
                    >
                      {isSearching
                        ? `${searchMatches.length} FOUND`
                        : activeDomainId === 'modules_tools'
                          ? `${openModulesCount}/${panelModulesTotal} OPEN`
                          : (() => {
                              const s = countActiveLayersInDomain(
                                activeLayers,
                                activeDomainId as RadialLayerDomainId,
                              );
                              return `${s.active}/${s.total} LIVE`;
                            })()}
                    </div>
                    <div
                      data-testid="radial-core-title"
                      className="text-[10px] font-sans font-semibold text-zinc-100 leading-tight line-clamp-2 max-w-full mt-0.5"
                    >
                      {coreReadout.title}
                    </div>
                  </div>
                </div>
              </div>

              {/* Search + Presets Strip */}
              <div className="shrink-0 px-3 py-2 bg-[#0C0E13]/80 border-b border-white/[0.08] flex flex-col gap-2">
                <div className="relative w-full">
                  <Search
                    size={13}
                    className="absolute left-2.5 top-1/2 -translate-y-1/2 text-zinc-500 pointer-events-none"
                  />
                  <input
                    ref={searchInputRef}
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Filter 66 layers & tools..."
                    aria-label="Filter radial layers and modules"
                    data-testid="radial-search-input"
                    className="w-full h-9 pl-8 pr-8 rounded-md text-[12px] font-mono text-zinc-100 placeholder:text-zinc-500 outline-none transition-colors"
                    style={{
                      backgroundColor: OBSIDIAN_BG,
                      border: `1px solid ${
                        isSearching ? hexToRgba('#06b6d4', 0.7) : 'rgba(255,255,255,0.12)'
                      }`,
                    }}
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      aria-label="Clear radial filter"
                      className="absolute right-2 top-1/2 -translate-y-1/2 w-6 h-6 flex items-center justify-center text-zinc-400 hover:text-white"
                    >
                      <X size={13} />
                    </button>
                  )}
                </div>

                <div
                  data-testid="radial-presets"
                  className="flex items-center gap-1.5 overflow-x-auto styled-scrollbar pb-0.5"
                >
                  {RADIAL_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      data-testid={`radial-preset-${preset.id}`}
                      onClick={() => handleApplyPreset(preset)}
                      className="shrink-0 h-7 px-2.5 rounded text-[9.5px] font-mono font-semibold tracking-wider text-zinc-200 active:bg-cyan-500/20 transition-colors"
                      style={{
                        backgroundColor: OBSIDIAN_BG,
                        border: '1px solid rgba(255,255,255,0.12)',
                      }}
                    >
                      {preset.label}
                    </button>
                  ))}
                  {!workspace.isMobile && (
                    <button
                      type="button"
                      data-testid="radial-classic-dock-toggle"
                      onClick={onToggleLeftDock}
                      className="shrink-0 h-7 inline-flex items-center gap-1 px-2.5 rounded text-[9.5px] font-mono font-semibold tracking-wider transition-colors"
                      style={{
                        backgroundColor: leftDockOpen
                          ? hexToRgba('#06b6d4', 0.16)
                          : OBSIDIAN_BG,
                        border: `1px solid ${
                          leftDockOpen ? hexToRgba('#06b6d4', 0.65) : 'rgba(255,255,255,0.12)'
                        }`,
                        color: leftDockOpen ? '#67e8f9' : '#D1D5DB',
                      }}
                    >
                      <PanelLeft size={10} />
                      <span>{leftDockOpen ? 'HIDE DOCK' : 'CLASSIC DOCK'}</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Domain Section Header + Batch Toggle */}
              <div className="shrink-0 flex items-center justify-between gap-2 px-3 py-1.5 bg-[#07080B] border-b border-white/[0.06]">
                <span
                  className="text-[10px] font-mono font-bold tracking-[0.14em] uppercase truncate"
                  style={{ color: isSearching ? '#06b6d4' : activeDomainMeta.accent }}
                >
                  {isSearching
                    ? `${outerItems.length} MATCH${outerItems.length === 1 ? '' : 'ES'}`
                    : activeDomainMeta.label}
                </span>
                <div className="flex items-center gap-1.5 shrink-0">
                  {!isSearching &&
                    activeDomainId === 'air_space' &&
                    onOpenSarAoiEditor && (
                      <button
                        type="button"
                        onClick={() => {
                          onOpenSarAoiEditor();
                          closeMenu();
                        }}
                        className="px-2 py-0.5 rounded text-[9px] font-mono tracking-wider text-cyan-300 border border-cyan-500/40 bg-cyan-950/40"
                      >
                        SAR AOIs
                      </button>
                    )}
                  {!isSearching && activeDomainId !== 'modules_tools' && (
                    <button
                      type="button"
                      onClick={() =>
                        handleToggleDomainPower(activeDomainId as RadialLayerDomainId)
                      }
                      className="px-2 py-0.5 rounded text-[9px] font-mono font-semibold tracking-wider text-zinc-300 border border-white/[0.12] bg-[#0C0E13] active:bg-white/[0.08]"
                    >
                      TOGGLE ALL
                    </button>
                  )}
                </div>
              </div>

              {/* Touch-Friendly 2-Column Layer / Module Grid */}
              <div
                data-testid="radial-outer-ring"
                className="flex-1 min-h-[140px] overflow-y-auto styled-scrollbar p-2.5 grid grid-cols-2 gap-1.5 content-start bg-[#07080B]"
              >
                {outerItems.length === 0 ? (
                  <div className="col-span-2 py-6 text-center text-[11px] font-mono text-zinc-500">
                    No matching layers or modules
                  </div>
                ) : (
                  outerItems.map((item) => {
                    const keyId =
                      item.kind === 'layer'
                        ? `layer-${item.entry.key}`
                        : `module-${item.entry.id}`;
                    const statusTag =
                      item.kind === 'layer'
                        ? item.isActive
                          ? 'ON'
                          : 'OFF'
                        : item.entry.kind === 'panel'
                          ? item.isActive
                            ? 'OPEN'
                            : 'PANEL'
                          : 'MODAL';
                    const onActivate = () => {
                      if (item.kind === 'layer') {
                        handleToggleLayer(item.entry.key);
                      } else {
                        handleActivateModule(item.entry);
                      }
                    };
                    return (
                      <button
                        key={keyId}
                        type="button"
                        data-testid={`radial-${keyId}`}
                        aria-label={`${item.entry.label} (${item.entry.shortLabel})`}
                        aria-pressed={item.isActive}
                        onClick={onActivate}
                        className="relative min-h-[50px] px-2.5 py-2 rounded-md text-left flex flex-col justify-between gap-1 transition-colors active:scale-[0.98]"
                        style={{
                          backgroundColor: item.isActive
                            ? hexToRgba(item.accent, 0.14)
                            : OBSIDIAN_SURFACE,
                          border: `1px solid ${
                            item.isActive
                              ? hexToRgba(item.accent, 0.65)
                              : 'rgba(255,255,255,0.09)'
                          }`,
                        }}
                      >
                        <div className="flex items-center justify-between gap-1.5 w-full">
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{
                              backgroundColor: item.isActive ? item.accent : OBSIDIAN_BG,
                              border: `1px solid ${
                                item.isActive ? item.accent : 'rgba(255,255,255,0.25)'
                              }`,
                            }}
                          />
                          <span
                            className="text-[9px] font-mono font-bold tracking-[0.12em]"
                            style={{
                              color: item.isActive ? item.accent : 'rgba(156,163,175,0.65)',
                            }}
                          >
                            {statusTag}
                          </span>
                        </div>
                        <div className="text-[11px] font-mono font-semibold text-zinc-100 leading-tight truncate w-full">
                          {item.entry.label}
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          ) : (
            /* ── DESKTOP / TABLET CONCENTRIC RADIAL WHEEL (>= 640px) ──────── */
            <div className="relative z-10 flex flex-col items-center">
              {/* Top-right compact close button */}
              <button
                type="button"
                onClick={closeMenu}
                aria-label="Close Radial Command Menu"
                data-testid="radial-close-button"
                className="absolute -top-1 -right-1 z-20 flex items-center gap-1 px-2 py-1 rounded text-[10px] font-mono tracking-wider text-zinc-300 hover:text-white transition-colors"
                style={{
                  backgroundColor: OBSIDIAN_SURFACE,
                  border: '1px solid rgba(255,255,255,0.12)',
                }}
              >
                <span>ESC</span>
                <X size={12} />
              </button>

              <div
                className="relative"
                style={{ width: wheelSize, height: wheelSize }}
              >
              <svg
                viewBox={`0 0 ${VIEWBOX_SIZE} ${VIEWBOX_SIZE}`}
                className="w-full h-full overflow-visible"
                role="presentation"
              >
                {/* Structural obsidian guide rings & axis hairlines */}
                <circle
                  cx={CX}
                  cy={CY}
                  r={OUTER_R_OUT + 6}
                  fill="rgba(7,8,11,0.58)"
                  stroke="rgba(255,255,255,0.06)"
                  strokeWidth="1"
                />
                <circle
                  cx={CX}
                  cy={CY}
                  r={(INNER_R_OUT + OUTER_R_IN) / 2}
                  fill="none"
                  stroke="rgba(255,255,255,0.07)"
                  strokeWidth="1"
                  strokeDasharray="3 5"
                />

                {/* ── OUTER RING (r = 192..306) ──────────────────────────── */}
                <g data-testid="radial-outer-ring">
                  {outerItems.length === 0 ? (
                    <circle
                      cx={CX}
                      cy={CY}
                      r={(OUTER_R_IN + OUTER_R_OUT) / 2}
                      fill="none"
                      stroke="rgba(255,255,255,0.07)"
                      strokeWidth="1"
                      strokeDasharray="4 6"
                    />
                  ) : (
                    outerItems.map((item, idx) => {
                      const count = outerItems.length;
                      const isSingle = count === 1;
                      const fullStep = isSingle ? 120 : 360 / count;
                      const gap = isSingle ? 0 : count > 12 ? 1.3 : 1.8;
                      const startBase = isSingle ? -60 : idx * fullStep - fullStep / 2;
                      const startDeg = startBase + gap / 2;
                      const endDeg = startBase + fullStep - gap / 2;

                      const sectorPath = describeAnnularSector(
                        CX,
                        CY,
                        OUTER_R_IN,
                        OUTER_R_OUT,
                        startDeg,
                        endDeg,
                      );
                      const rimArc = describeArc(
                        CX,
                        CY,
                        OUTER_R_OUT - 2,
                        startDeg + 0.6,
                        endDeg - 0.6,
                      );

                      const mid = sectorMidpoint(
                        CX,
                        CY,
                        OUTER_R_IN + 10,
                        OUTER_R_OUT - 6,
                        startDeg,
                        endDeg,
                      );
                      const ledPos = polarToCartesian(CX, CY, OUTER_R_IN + 15, mid.midDeg);

                      const keyId =
                        item.kind === 'layer' ? `layer-${item.entry.key}` : `module-${item.entry.id}`;
                      const isHovered =
                        (item.kind === 'layer' &&
                          hoveredItem?.kind === 'layer' &&
                          hoveredItem.entry.key === item.entry.key) ||
                        (item.kind === 'module' &&
                          hoveredItem?.kind === 'module' &&
                          hoveredItem.entry.id === item.entry.id);

                      const fill = isHovered
                        ? hexToRgba(item.accent, item.isActive ? 0.24 : 0.14)
                        : item.isActive
                          ? hexToRgba(item.accent, 0.12)
                          : OBSIDIAN_SURFACE;

                      const stroke =
                        isHovered || item.isActive
                          ? hexToRgba(item.accent, isHovered ? 0.9 : 0.65)
                          : HAIRLINE_INACTIVE;

                      const statusTag =
                        item.kind === 'layer'
                          ? item.isActive
                            ? 'ON'
                            : 'OFF'
                          : item.entry.kind === 'panel'
                            ? item.isActive
                              ? 'OPEN'
                              : 'PANEL'
                            : 'MODAL';

                      const onActivate = () => {
                        if (item.kind === 'layer') {
                          handleToggleLayer(item.entry.key);
                        } else {
                          handleActivateModule(item.entry);
                        }
                      };

                      return (
                        <g
                          key={keyId}
                          role="button"
                          tabIndex={0}
                          data-testid={`radial-${keyId}`}
                          aria-label={`${item.entry.label} (${item.entry.shortLabel})`}
                          aria-pressed={item.isActive}
                          className="cursor-pointer focus:outline-none"
                          onMouseEnter={() =>
                            setHoveredItem(
                              item.kind === 'layer'
                                ? { kind: 'layer', entry: item.entry, accent: item.accent }
                                : { kind: 'module', entry: item.entry, accent: item.accent },
                            )
                          }
                          onMouseLeave={() => setHoveredItem(null)}
                          onClick={onActivate}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              onActivate();
                            }
                          }}
                        >
                          <path
                            d={sectorPath}
                            fill={fill}
                            stroke={stroke}
                            strokeWidth={isHovered ? 1.5 : 1}
                            style={{ transition: 'fill 110ms ease, stroke 110ms ease' }}
                          />
                          {/* Outer rim indicator bar */}
                          <path
                            d={rimArc}
                            fill="none"
                            stroke={
                              item.isActive
                                ? item.accent
                                : isHovered
                                  ? hexToRgba(item.accent, 0.5)
                                  : 'rgba(255,255,255,0.05)'
                            }
                            strokeWidth={item.isActive ? 2.5 : 1.5}
                            strokeLinecap="round"
                          />
                          {/* ON/OFF LED indicator */}
                          <circle
                            cx={ledPos.x}
                            cy={ledPos.y}
                            r={item.isActive ? 3.2 : 2.5}
                            fill={item.isActive ? item.accent : OBSIDIAN_BG}
                            stroke={
                              item.isActive
                                ? item.accent
                                : isHovered
                                  ? hexToRgba(item.accent, 0.7)
                                  : 'rgba(255,255,255,0.22)'
                            }
                            strokeWidth="1.2"
                          />
                          {/* Crisp upright short label */}
                          <text
                            x={mid.x}
                            y={mid.y - 4}
                            textAnchor="middle"
                            dominantBaseline="central"
                            fill={item.isActive || isHovered ? '#F8FAFC' : '#9CA3AF'}
                            fontSize={count > 13 ? '8.8' : '9.5'}
                            fontWeight={item.isActive || isHovered ? '700' : '600'}
                            letterSpacing="0.06em"
                            style={{
                              fontFamily:
                                'var(--font-jetbrains-mono), "JetBrains Mono", ui-monospace, monospace',
                              pointerEvents: 'none',
                            }}
                          >
                            {item.entry.shortLabel}
                          </text>
                          {/* Micro state tag */}
                          <text
                            x={mid.x}
                            y={mid.y + 8}
                            textAnchor="middle"
                            dominantBaseline="central"
                            fill={
                              item.isActive
                                ? item.accent
                                : isHovered
                                  ? '#CBD5E1'
                                  : 'rgba(156,163,175,0.52)'
                            }
                            fontSize="7.4"
                            fontWeight="600"
                            letterSpacing="0.1em"
                            style={{
                              fontFamily:
                                'var(--font-jetbrains-mono), "JetBrains Mono", ui-monospace, monospace',
                              pointerEvents: 'none',
                            }}
                          >
                            {statusTag}
                          </text>
                        </g>
                      );
                    })
                  )}
                </g>

                {/* ── INNER RING (r = 104..184, 6 Domains) ───────────────── */}
                <g data-testid="radial-inner-ring">
                  {RADIAL_DOMAINS.map((domain, idx) => {
                    const sectorSpan = 360 / RADIAL_DOMAINS.length;
                    const startDeg =
                      INNER_START_OFFSET_DEG + idx * sectorSpan + INNER_SECTOR_GAP_DEG / 2;
                    const endDeg =
                      INNER_START_OFFSET_DEG + (idx + 1) * sectorSpan - INNER_SECTOR_GAP_DEG / 2;

                    const isSelected = !isSearching && activeDomainId === domain.id;
                    const isHovered =
                      hoveredItem?.kind === 'domain' && hoveredItem.domainId === domain.id;

                    const sectorPath = describeAnnularSector(
                      CX,
                      CY,
                      INNER_R_IN,
                      INNER_R_OUT,
                      startDeg,
                      endDeg,
                    );
                    const outerEdgeArc = describeArc(
                      CX,
                      CY,
                      INNER_R_OUT - 1.5,
                      startDeg + 1,
                      endDeg - 1,
                    );

                    const mid = sectorMidpoint(
                      CX,
                      CY,
                      INNER_R_IN + 12,
                      INNER_R_OUT - 4,
                      startDeg,
                      endDeg,
                    );
                    const powerPos = polarToCartesian(CX, CY, INNER_R_IN + 12, mid.midDeg);

                    const isLayerDomain = domain.id !== 'modules_tools';
                    const stats = isLayerDomain
                      ? countActiveLayersInDomain(activeLayers, domain.id as RadialLayerDomainId)
                      : { active: openModulesCount, total: panelModulesTotal };
                    const allDomainOn = isLayerDomain && stats.active === stats.total;
                    const anyDomainOn = stats.active > 0;

                    const fill = isSelected
                      ? hexToRgba(domain.accent, 0.16)
                      : isHovered
                        ? hexToRgba(domain.accent, 0.1)
                        : OBSIDIAN_SURFACE;
                    const stroke =
                      isSelected || isHovered
                        ? hexToRgba(domain.accent, isSelected ? 0.8 : 0.55)
                        : HAIRLINE_INACTIVE;

                    const onSelectDomain = (e?: React.MouseEvent) => {
                      if (e?.shiftKey && isLayerDomain) {
                        handleToggleDomainPower(domain.id as RadialLayerDomainId);
                        return;
                      }
                      setSearchQuery('');
                      setActiveDomainId(domain.id);
                    };

                    return (
                      <g
                        key={domain.id}
                        role="button"
                        tabIndex={0}
                        data-testid={`radial-domain-${domain.id}`}
                        aria-label={`${domain.label} (${stats.active}/${stats.total})`}
                        aria-pressed={isSelected}
                        className="cursor-pointer focus:outline-none"
                        onMouseEnter={() => {
                          setHoveredItem({ kind: 'domain', domainId: domain.id });
                          if (!isSearching) {
                            setActiveDomainId(domain.id);
                          }
                        }}
                        onMouseLeave={() => setHoveredItem(null)}
                        onClick={onSelectDomain}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            onSelectDomain();
                          }
                        }}
                      >
                        <path
                          d={sectorPath}
                          fill={fill}
                          stroke={stroke}
                          strokeWidth={isSelected ? 1.5 : 1}
                          style={{ transition: 'fill 120ms ease, stroke 120ms ease' }}
                        />

                        {/* Active outer edge accent hairline */}
                        {(isSelected || isHovered) && (
                          <path
                            d={outerEdgeArc}
                            fill="none"
                            stroke={domain.accent}
                            strokeWidth="2.5"
                            strokeLinecap="round"
                          />
                        )}

                        {/* Mini domain power toggle dot (5 layer domains) */}
                        {isLayerDomain && (
                          <g
                            role="button"
                            tabIndex={0}
                            data-testid={`radial-domain-power-${domain.id}`}
                            aria-label={`Toggle all ${domain.label} layers`}
                            className="cursor-pointer focus:outline-none"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleToggleDomainPower(domain.id as RadialLayerDomainId);
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                e.stopPropagation();
                                handleToggleDomainPower(domain.id as RadialLayerDomainId);
                              }
                            }}
                          >
                            <title>
                              {allDomainOn
                                ? `Disable all ${domain.label} layers`
                                : `Enable all ${domain.label} layers`}
                            </title>
                            <circle
                              cx={powerPos.x}
                              cy={powerPos.y}
                              r="6.5"
                              fill="transparent"
                            />
                            <circle
                              cx={powerPos.x}
                              cy={powerPos.y}
                              r="4"
                              fill={
                                allDomainOn
                                  ? domain.accent
                                  : anyDomainOn
                                    ? hexToRgba(domain.accent, 0.35)
                                    : OBSIDIAN_BG
                              }
                              stroke={
                                anyDomainOn
                                  ? domain.accent
                                  : 'rgba(255,255,255,0.24)'
                              }
                              strokeWidth="1.25"
                            />
                          </g>
                        )}

                        {/* Domain short label */}
                        <text
                          x={mid.x}
                          y={mid.y - 5}
                          textAnchor="middle"
                          dominantBaseline="central"
                          fill={isSelected || isHovered ? '#F8FAFC' : '#CBD5E1'}
                          fontSize="9.5"
                          fontWeight="700"
                          letterSpacing="0.08em"
                          style={{
                            fontFamily:
                              'var(--font-jetbrains-mono), "JetBrains Mono", ui-monospace, monospace',
                            pointerEvents: 'none',
                          }}
                        >
                          {domain.shortLabel}
                        </text>

                        {/* Live active/total count pill */}
                        <rect
                          x={mid.x - 24}
                          y={mid.y + 4}
                          width="48"
                          height="15"
                          rx="7.5"
                          fill={OBSIDIAN_BG}
                          stroke={
                            isSelected
                              ? hexToRgba(domain.accent, 0.65)
                              : 'rgba(255,255,255,0.1)'
                          }
                          strokeWidth="1"
                          style={{ pointerEvents: 'none' }}
                        />
                        <text
                          x={mid.x}
                          y={mid.y + 11.5}
                          textAnchor="middle"
                          dominantBaseline="central"
                          fill={anyDomainOn ? domain.accent : '#6B7280'}
                          fontSize="8.2"
                          fontWeight="600"
                          style={{
                            fontFamily:
                              'var(--font-jetbrains-mono), "JetBrains Mono", ui-monospace, monospace',
                            pointerEvents: 'none',
                          }}
                        >
                          {domain.shortcutKey} · {stats.active}/{stats.total}
                        </text>
                      </g>
                    );
                  })}
                </g>

                {/* ── CENTER OBSIDIAN CORE BACKPLATE (r = 0..98) ─────────── */}
                <circle
                  cx={CX}
                  cy={CY}
                  r={CORE_R}
                  fill={OBSIDIAN_BG}
                  stroke={hexToRgba(coreReadout.accent, 0.65)}
                  strokeWidth="1.25"
                />
                <circle
                  cx={CX}
                  cy={CY}
                  r={CORE_R - 4}
                  fill="none"
                  stroke="rgba(255,255,255,0.06)"
                  strokeWidth="1"
                />
              </svg>

              {/* ── CENTER OBSIDIAN CORE HTML OVERLAY ──────────────────── */}
              <div
                data-testid="radial-center-core"
                className="absolute left-1/2 top-1/2 w-[188px] h-[188px] rounded-full flex flex-col items-center justify-center px-3 py-2 text-center pointer-events-auto"
                style={{
                  transform: `translate(-50%, -50%) scale(${coreScale.toFixed(4)})`,
                }}
              >
                {/* Live domain / count eyebrow */}
                <div
                  className="text-[8.5px] font-mono font-semibold tracking-[0.12em] uppercase truncate max-w-[126px]"
                  style={{ color: coreReadout.accent }}
                >
                  {coreReadout.eyebrow}
                </div>

                {/* Hovered item / active domain title & concise subtitle */}
                <div className="mt-0.5 w-full max-w-[152px] min-h-[30px] flex flex-col items-center justify-center">
                  <div
                    data-testid="radial-core-title"
                    className="text-[11px] font-sans font-semibold text-zinc-100 leading-tight truncate max-w-full"
                  >
                    {coreReadout.title}
                  </div>
                  <div className="text-[8.5px] font-sans text-zinc-400 leading-tight line-clamp-1 max-w-full mt-0.5">
                    {coreReadout.subtitle}
                  </div>
                </div>

                {/* Optional SAR AOI quick trigger when hovering SAR */}
                {coreReadout.showSarAoiAction && onOpenSarAoiEditor && (
                  <button
                    type="button"
                    onClick={() => {
                      onOpenSarAoiEditor();
                      closeMenu();
                    }}
                    className="mt-0.5 px-1.5 py-0.5 rounded text-[8px] font-mono tracking-wider text-cyan-300 border border-cyan-500/40 bg-cyan-950/40 hover:bg-cyan-950/70 transition-colors"
                  >
                    EDIT SAR AOIs
                  </button>
                )}

                {/* Instant search input (/ focuses) */}
                <div className="relative w-[150px] mt-1.5">
                  <Search
                    size={10}
                    className="absolute left-2 top-1/2 -translate-y-1/2 text-zinc-500 pointer-events-none"
                  />
                  <input
                    ref={searchInputRef}
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Filter [/]"
                    aria-label="Filter radial layers and modules"
                    data-testid="radial-search-input"
                    className="w-full h-[23px] pl-6 pr-5 rounded text-[10px] font-mono text-zinc-100 placeholder:text-zinc-500 outline-none transition-colors"
                    style={{
                      backgroundColor: OBSIDIAN_SURFACE,
                      border: `1px solid ${
                        isSearching ? hexToRgba('#06b6d4', 0.7) : 'rgba(255,255,255,0.12)'
                      }`,
                    }}
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      aria-label="Clear radial filter"
                      className="absolute right-1.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-white"
                    >
                      <X size={10} />
                    </button>
                  )}
                </div>

                {/* Compact preset pills */}
                <div
                  data-testid="radial-presets"
                  className="mt-1.5 flex flex-wrap items-center justify-center gap-1 max-w-[154px]"
                >
                  {RADIAL_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      data-testid={`radial-preset-${preset.id}`}
                      onMouseEnter={() => setHoveredItem({ kind: 'preset', preset })}
                      onMouseLeave={() => setHoveredItem(null)}
                      onClick={() => handleApplyPreset(preset)}
                      className="px-1.5 py-[2px] rounded text-[8px] font-mono font-semibold tracking-wider text-zinc-300 hover:text-white transition-colors"
                      style={{
                        backgroundColor: OBSIDIAN_SURFACE,
                        border: '1px solid rgba(255,255,255,0.11)',
                      }}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>

                {/* Classic Dock toggle */}
                <button
                  type="button"
                  data-testid="radial-classic-dock-toggle"
                  onClick={onToggleLeftDock}
                  className="mt-1.5 inline-flex items-center gap-1 px-2 py-[3px] rounded text-[8.5px] font-mono font-semibold tracking-wider transition-colors"
                  style={{
                    backgroundColor: leftDockOpen
                      ? hexToRgba('#06b6d4', 0.16)
                      : OBSIDIAN_SURFACE,
                    border: `1px solid ${
                      leftDockOpen ? hexToRgba('#06b6d4', 0.65) : 'rgba(255,255,255,0.12)'
                    }`,
                    color: leftDockOpen ? '#67e8f9' : '#D1D5DB',
                  }}
                >
                  <PanelLeft size={9} />
                  <span>{leftDockOpen ? 'HIDE DOCK' : 'CLASSIC DOCK'}</span>
                </button>
              </div>
            </div>

            {/* Subtle Obsidian shortcut footer bar */}
            <div
              className="mt-2 px-3 py-1 rounded text-[9.5px] font-mono tracking-wider text-zinc-400 flex flex-wrap items-center justify-center gap-x-3 gap-y-0.5"
              style={{
                backgroundColor: 'rgba(12,14,19,0.9)',
                border: '1px solid rgba(255,255,255,0.08)',
              }}
            >
              <span>
                <strong className="text-zinc-200">1–6</strong> DOMAIN
              </span>
              <span>
                <strong className="text-zinc-200">←/→</strong> CYCLE
              </span>
              <span>
                <strong className="text-zinc-200">SHIFT+CLICK</strong> DOMAIN POWER
              </span>
              <span>
                <strong className="text-zinc-200">/</strong> SEARCH
              </span>
              <span>
                <strong className="text-zinc-200">ESC</strong> CLOSE
              </span>
            </div>
          </div>
          )}
        </div>
      )}
    </>
  );
}

export default RadialCommandMenu;
