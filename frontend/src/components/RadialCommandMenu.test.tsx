import React, { useEffect, useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ActiveLayers } from '@/types/dashboard';
import { getDefaultActiveLayers } from '@/lib/layerPreferences';
import {
  PanelWorkspaceProvider,
  usePanelWorkspace,
  type PanelWorkspaceValue,
} from '@/components/panels/PanelWorkspace';
import { definePanel, resolvePanelState } from '@/lib/panelLayout';
import {
  CIVIC_PRESET_KEYS,
  CYBER_PRESET_KEYS,
  MINIMAL_PRESET_KEYS,
  RADIAL_ALL_ON_EXCLUDED_LAYERS,
  RADIAL_DOMAINS,
  RADIAL_LAYERS,
  RADIAL_LAYERS_BY_DOMAIN,
  RADIAL_LAYER_CATALOG,
  RADIAL_MODULES,
  buildAllOnLayers,
  buildCivicLayers,
  buildCyberLayers,
  buildMinimalLayers,
  buildResetLayers,
  describeAnnularSector,
  polarToCartesian,
  searchRadialCatalog,
  sectorMidpoint,
} from '@/lib/radialCatalog';
import RadialCommandMenu, { type RadialCommandMenuProps } from './RadialCommandMenu';

/** Registers test panels in PanelWorkspace and exposes live workspace state for assertions. */
function WorkspaceHarness({
  panelIds = ['shodan', 'recon', 'cyber-threats', 'supply-chain', 'civic', 'ai-intel', 'mesh-chat', 'time-machine', 'data-filters'],
  onWorkspace,
}: {
  panelIds?: string[];
  onWorkspace: (ws: PanelWorkspaceValue) => void;
}) {
  const ws = usePanelWorkspace();
  const { register } = ws;

  useEffect(() => {
    const cleanups = panelIds.map((id, idx) =>
      register(
        definePanel({
          id,
          title: id.toUpperCase(),
          defaultDock: 'left',
          order: idx * 10,
          defaultClosed: true,
        }),
      ),
    );
    return () => cleanups.forEach((fn) => fn());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [register]);

  useEffect(() => {
    onWorkspace(ws);
  }, [onWorkspace, ws]);

  return null;
}

function StatefulRadialHarness({
  initialLayers,
  leftDockOpen = false,
  onResetLayers = vi.fn(),
  onToggleLeftDock = vi.fn(),
  onSettingsClick = vi.fn(),
  onLegendClick = vi.fn(),
  onOpenSarAoiEditor,
  onLayersChange,
  onWorkspace = () => {},
  extraChildren,
}: {
  initialLayers?: ActiveLayers;
  leftDockOpen?: boolean;
  onResetLayers?: () => void;
  onToggleLeftDock?: () => void;
  onSettingsClick?: () => void;
  onLegendClick?: () => void;
  onOpenSarAoiEditor?: () => void;
  onLayersChange?: (layers: ActiveLayers) => void;
  onWorkspace?: (ws: PanelWorkspaceValue) => void;
  extraChildren?: React.ReactNode;
}) {
  const [layers, setLayers] = useState<ActiveLayers>(
    () => initialLayers ?? getDefaultActiveLayers(),
  );

  const handleSetLayers: RadialCommandMenuProps['setActiveLayers'] = (updater) => {
    setLayers((prev) => {
      const next = typeof updater === 'function' ? updater(prev) : updater;
      onLayersChange?.(next);
      return next;
    });
  };

  return (
    <PanelWorkspaceProvider>
      <WorkspaceHarness onWorkspace={onWorkspace} />
      {extraChildren}
      <RadialCommandMenu
        activeLayers={layers}
        setActiveLayers={handleSetLayers}
        onResetLayers={onResetLayers}
        leftDockOpen={leftDockOpen}
        onToggleLeftDock={onToggleLeftDock}
        onSettingsClick={onSettingsClick}
        onLegendClick={onLegendClick}
        onOpenSarAoiEditor={onOpenSarAoiEditor}
      />
    </PanelWorkspaceProvider>
  );
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  cleanup();
});

// ─── 1. PURE GEOMETRY & CATALOG COVERAGE TESTS ───────────────────────────────

describe('radialCatalog geometry & ActiveLayers coverage', () => {
  it('computes polarToCartesian with 0° at 12 o-clock clockwise', () => {
    expect(polarToCartesian(320, 320, 100, 0)).toEqual({ x: 320, y: 220 });
    expect(polarToCartesian(320, 320, 100, 90)).toEqual({ x: 420, y: 320 });
    expect(polarToCartesian(320, 320, 100, 180)).toEqual({ x: 320, y: 420 });
    expect(polarToCartesian(320, 320, 100, 270)).toEqual({ x: 220, y: 320 });
  });

  it('builds closed annular sector SVG paths with accurate large-arc flags', () => {
    const smallArc = describeAnnularSector(320, 320, 104, 184, 0, 60);
    expect(smallArc).toMatch(/^M 320 136 A 184 184 0 0 1 /);
    expect(smallArc).toMatch(/A 104 104 0 0 0 320 216 Z$/);

    const largeArc = describeAnnularSector(320, 320, 104, 184, 0, 240);
    expect(largeArc).toContain('A 184 184 0 1 1');
    expect(largeArc).toContain('A 104 104 0 1 0');

    // Full 360° sweep clamps cleanly below 360 so SVG does not collapse
    const clampedFull = describeAnnularSector(320, 320, 100, 200, 0, 360);
    expect(clampedFull).toContain('A 200 200 0 1 1');
    expect(clampedFull.endsWith('Z')).toBe(true);
  });

  it('computes accurate sectorMidpoint coordinates', () => {
    const topMid = sectorMidpoint(320, 320, 100, 200, -30, 30);
    expect(topMid).toEqual({ x: 320, y: 170, midDeg: 0 });
  });

  it('exhaustively maps every ActiveLayers boolean key across the 5 layer domains with zero duplicates', () => {
    const defaultKeys = Object.keys(getDefaultActiveLayers()).sort();
    const catalogKeys = Object.keys(RADIAL_LAYER_CATALOG).sort();
    expect(catalogKeys).toEqual(defaultKeys);

    const domainKeys = Object.values(RADIAL_LAYERS_BY_DOMAIN)
      .flat()
      .map((entry) => entry.key)
      .sort();
    expect(domainKeys).toEqual(defaultKeys);
    expect(RADIAL_LAYERS).toHaveLength(defaultKeys.length);

    // Confirm all 6 domains and AitherDesktop palette colors
    expect(RADIAL_DOMAINS.map((d) => [d.id, d.accent])).toEqual([
      ['air_space', '#06b6d4'],
      ['maritime_infra', '#3b82f6'],
      ['cyber_sigint', '#10b981'],
      ['hazards_intel', '#f59e0b'],
      ['civic_local', '#8b5cf6'],
      ['modules_tools', '#ec4899'],
    ]);

    // Confirm all 11 modules & modal actions
    expect(RADIAL_MODULES.map((m) => m.id)).toEqual([
      'shodan',
      'recon',
      'cyber-threats',
      'supply-chain',
      'civic',
      'ai-intel',
      'mesh-chat',
      'time-machine',
      'data-filters',
      'settings',
      'legend',
    ]);
  });

  it('builds exact preset layer profiles for MINIMAL, CYBER, CIVIC, ALL ON, and RESET', () => {
    const minimal = buildMinimalLayers();
    const minimalOn = Object.entries(minimal)
      .filter(([, v]) => v)
      .map(([k]) => k)
      .sort();
    expect(minimalOn).toEqual([...MINIMAL_PRESET_KEYS].sort());

    const cyber = buildCyberLayers();
    const cyberOn = Object.entries(cyber)
      .filter(([, v]) => v)
      .map(([k]) => k)
      .sort();
    expect(cyberOn).toEqual([...CYBER_PRESET_KEYS].sort());

    const civic = buildCivicLayers();
    const civicOn = Object.entries(civic)
      .filter(([, v]) => v)
      .map(([k]) => k)
      .sort();
    expect(civicOn).toEqual([...CIVIC_PRESET_KEYS].sort());

    const allOn = buildAllOnLayers(buildMinimalLayers());
    for (const [key, enabled] of Object.entries(allOn)) {
      if (RADIAL_ALL_ON_EXCLUDED_LAYERS.has(key as keyof ActiveLayers)) {
        expect(enabled).toBe(false);
      } else {
        expect(enabled).toBe(true);
      }
    }

    expect(buildResetLayers()).toEqual(getDefaultActiveLayers());
  });

  it('searches across layers and modules by label, shortLabel, key, and keywords', () => {
    const alprMatches = searchRadialCatalog('deflock');
    expect(alprMatches.some((m) => m.kind === 'layer' && m.entry.key === 'civic_alpr')).toBe(true);

    const shodanMatches = searchRadialCatalog('shodan');
    expect(shodanMatches.some((m) => m.kind === 'layer' && m.entry.key === 'shodan_overlay')).toBe(
      true,
    );
    expect(shodanMatches.some((m) => m.kind === 'module' && m.entry.id === 'shodan')).toBe(true);
  });
});

// ─── 2. COMPONENT INTERACTION & KEYBOARD SHORTCUT TESTS ──────────────────────

describe('RadialCommandMenu component', () => {
  it('opens from the floating Command Orb and closes via close button or backdrop', () => {
    render(<StatefulRadialHarness />);

    const orb = screen.getByTestId('radial-command-orb');
    expect(orb).toBeTruthy();
    expect(screen.queryByTestId('radial-command-modal')).toBeNull();

    // Active count badge matches default active layers
    const expectedActive = Object.values(getDefaultActiveLayers()).filter(Boolean).length;
    expect(screen.getByTestId('radial-orb-count').textContent).toBe(String(expectedActive));

    // Click Orb -> opens modal
    fireEvent.click(orb);
    expect(screen.getByTestId('radial-command-modal')).toBeTruthy();

    // Click backdrop -> closes modal
    fireEvent.click(screen.getByTestId('radial-backdrop'));
    expect(screen.queryByTestId('radial-command-modal')).toBeNull();

    // Reopen and close via close icon button
    fireEvent.click(orb);
    expect(screen.getByTestId('radial-command-modal')).toBeTruthy();
    fireEvent.click(screen.getByTestId('radial-close-button'));
    expect(screen.queryByTestId('radial-command-modal')).toBeNull();
  });

  it('opens on R hotkey, ignores R inside inputs/textareas/contentEditable, and closes on Escape', () => {
    render(
      <StatefulRadialHarness
        extraChildren={
          <div>
            <input data-testid="external-input" />
            <textarea data-testid="external-textarea" />
          </div>
        }
      />,
    );

    // Typing 'r' in an external input must NOT open the wheel
    const extInput = screen.getByTestId('external-input');
    extInput.focus();
    fireEvent.keyDown(extInput, { key: 'r' });
    expect(screen.queryByTestId('radial-command-modal')).toBeNull();

    const extTextarea = screen.getByTestId('external-textarea');
    extTextarea.focus();
    fireEvent.keyDown(extTextarea, { key: 'R' });
    expect(screen.queryByTestId('radial-command-modal')).toBeNull();

    // Pressing 'r' globally opens the wheel
    fireEvent.keyDown(window, { key: 'r' });
    expect(screen.getByTestId('radial-command-modal')).toBeTruthy();

    // Pressing Escape closes the wheel
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId('radial-command-modal')).toBeNull();

    // Pressing 'R' opens again; Escape still closes even when search input is focused
    fireEvent.keyDown(window, { key: 'R' });
    const searchInput = screen.getByTestId('radial-search-input');
    searchInput.focus();
    fireEvent.keyDown(searchInput, { key: 'Escape' });
    expect(screen.queryByTestId('radial-command-modal')).toBeNull();
  });

  it('switches outer wedges on inner domain click/keyboard and toggles layers without closing', () => {
    let latestLayers = getDefaultActiveLayers();
    render(
      <StatefulRadialHarness
        initialLayers={latestLayers}
        onLayersChange={(next) => {
          latestLayers = next;
        }}
      />,
    );

    fireEvent.click(screen.getByTestId('radial-command-orb'));

    // Default active domain is air_space -> flights wedge present
    const flightsWedge = screen.getByTestId('radial-layer-flights');
    expect(flightsWedge.getAttribute('aria-pressed')).toBe('true');

    // Click flights wedge -> toggles flights OFF and keeps modal open
    fireEvent.click(flightsWedge);
    expect(latestLayers.flights).toBe(false);
    expect(screen.getByTestId('radial-command-modal')).toBeTruthy();
    expect(screen.getByTestId('radial-layer-flights').getAttribute('aria-pressed')).toBe('false');

    // Click civic_local domain -> switches outer wedges, sticky after mouseLeave
    const civicDomain = screen.getByTestId('radial-domain-civic_local');
    fireEvent.click(civicDomain);
    fireEvent.mouseLeave(civicDomain);
    expect(screen.getByTestId('radial-layer-civic_alpr')).toBeTruthy();
    expect(screen.queryByTestId('radial-layer-flights')).toBeNull();

    // Keyboard shortcut '3' selects cyber_sigint
    fireEvent.keyDown(window, { key: '3' });
    expect(screen.getByTestId('radial-layer-malware_c2')).toBeTruthy();

    // ArrowRight cycles to hazards_intel (domain 4)
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(screen.getByTestId('radial-layer-earthquakes')).toBeTruthy();

    // ArrowLeft cycles back to cyber_sigint (domain 3)
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(screen.getByTestId('radial-layer-cyber_threats')).toBeTruthy();

    // Domain mini power dot toggles ALL layers in cyber_sigint ON then OFF
    fireEvent.click(screen.getByTestId('radial-domain-power-cyber_sigint'));
    expect(
      RADIAL_LAYERS_BY_DOMAIN.cyber_sigint.every((entry) => latestLayers[entry.key] === true),
    ).toBe(true);
    fireEvent.click(screen.getByTestId('radial-domain-power-cyber_sigint'));
    expect(
      RADIAL_LAYERS_BY_DOMAIN.cyber_sigint.every((entry) => latestLayers[entry.key] === false),
    ).toBe(true);
  });

  it('applies MINIMAL, CYBER, CIVIC, ALL ON presets and invokes onResetLayers for RESET', () => {
    let latestLayers = getDefaultActiveLayers();
    const onResetLayers = vi.fn();
    render(
      <StatefulRadialHarness
        initialLayers={latestLayers}
        onResetLayers={onResetLayers}
        onLayersChange={(next) => {
          latestLayers = next;
        }}
      />,
    );

    fireEvent.click(screen.getByTestId('radial-command-orb'));

    fireEvent.click(screen.getByTestId('radial-preset-minimal'));
    expect(latestLayers).toEqual(buildMinimalLayers());

    fireEvent.click(screen.getByTestId('radial-preset-cyber'));
    expect(latestLayers).toEqual(buildCyberLayers());

    fireEvent.click(screen.getByTestId('radial-preset-civic'));
    expect(latestLayers).toEqual(buildCivicLayers());

    fireEvent.click(screen.getByTestId('radial-preset-all_on'));
    expect(latestLayers.flights).toBe(true);
    expect(latestLayers.malware_c2).toBe(true);
    expect(latestLayers.gibs_imagery).toBe(false);

    fireEvent.click(screen.getByTestId('radial-preset-reset'));
    expect(onResetLayers).toHaveBeenCalledTimes(1);
  });

  it('filters across all domains & modules via instant search and focuses search on /', () => {
    render(<StatefulRadialHarness />);
    fireEvent.click(screen.getByTestId('radial-command-orb'));

    // Pressing '/' focuses search input
    fireEvent.keyDown(window, { key: '/' });
    const searchInput = screen.getByTestId('radial-search-input');
    expect(document.activeElement).toBe(searchInput);

    // Search 'shodan' shows both the shodan_overlay layer and shodan workspace module
    fireEvent.change(searchInput, { target: { value: 'shodan' } });
    expect(screen.getByTestId('radial-layer-shodan_overlay')).toBeTruthy();
    expect(screen.getByTestId('radial-module-shodan')).toBeTruthy();

    // Search 'alpr' finds civic_alpr from civic_local domain
    fireEvent.change(searchInput, { target: { value: 'alpr' } });
    expect(screen.getByTestId('radial-layer-civic_alpr')).toBeTruthy();
    expect(screen.queryByTestId('radial-layer-flights')).toBeNull();
  });

  it('opens and toggles FloatingPanel modules via PanelWorkspace and triggers settings/legend actions', () => {
    let latestWs: PanelWorkspaceValue | null = null;
    const onSettingsClick = vi.fn();
    const onLegendClick = vi.fn();

    render(
      <StatefulRadialHarness
        onSettingsClick={onSettingsClick}
        onLegendClick={onLegendClick}
        onWorkspace={(ws) => {
          latestWs = ws;
        }}
      />,
    );

    // Open wheel & switch to MODULES & TOOLS (domain 6)
    fireEvent.click(screen.getByTestId('radial-command-orb'));
    fireEvent.click(screen.getByTestId('radial-domain-modules_tools'));

    // Click SHODAN module -> opens shodan as floating panel, brings to front, closes wheel
    fireEvent.click(screen.getByTestId('radial-module-shodan'));
    expect(screen.queryByTestId('radial-command-modal')).toBeNull();
    expect(latestWs).not.toBeNull();
    const shodanDef = latestWs!.definitions.find((d) => d.id === 'shodan')!;
    const openedState = resolvePanelState(latestWs!.layout, shodanDef);
    expect(openedState.closed).toBe(false);
    expect(openedState.mode).toBe('floating');
    expect(openedState.z).toBeGreaterThan(0);

    // Reopen wheel, switch to modules_tools, click SHODAN again -> closes it
    fireEvent.click(screen.getByTestId('radial-command-orb'));
    fireEvent.click(screen.getByTestId('radial-domain-modules_tools'));
    expect(screen.getByTestId('radial-module-shodan').getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByTestId('radial-module-shodan'));
    expect(screen.queryByTestId('radial-command-modal')).toBeNull();
    expect(resolvePanelState(latestWs!.layout, shodanDef).closed).toBe(true);

    // Settings action calls onSettingsClick and dismisses wheel
    fireEvent.click(screen.getByTestId('radial-command-orb'));
    fireEvent.click(screen.getByTestId('radial-domain-modules_tools'));
    fireEvent.click(screen.getByTestId('radial-module-settings'));
    expect(onSettingsClick).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('radial-command-modal')).toBeNull();

    // Map Key action calls onLegendClick and dismisses wheel
    fireEvent.click(screen.getByTestId('radial-command-orb'));
    fireEvent.click(screen.getByTestId('radial-domain-modules_tools'));
    fireEvent.click(screen.getByTestId('radial-module-legend'));
    expect(onLegendClick).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('radial-command-modal')).toBeNull();
  });

  it('calls onToggleLeftDock when CLASSIC DOCK / HIDE DOCK button is clicked', () => {
    const onToggleLeftDock = vi.fn();
    const { rerender } = render(
      <StatefulRadialHarness leftDockOpen={false} onToggleLeftDock={onToggleLeftDock} />,
    );

    fireEvent.click(screen.getByTestId('radial-command-orb'));
    const dockBtn = screen.getByTestId('radial-classic-dock-toggle');
    expect(dockBtn.textContent).toContain('CLASSIC DOCK');
    fireEvent.click(dockBtn);
    expect(onToggleLeftDock).toHaveBeenCalledTimes(1);

    rerender(<StatefulRadialHarness leftDockOpen={true} onToggleLeftDock={onToggleLeftDock} />);
    expect(screen.getByTestId('radial-classic-dock-toggle').textContent).toContain('HIDE DOCK');
  });

  it('renders touch-first Obsidian Radial Sheet on mobile (<640px) with 6-domain ring, 2-col layer grid, and mobile module sheet routing', () => {
    const originalWidth = window.innerWidth;
    const originalHeight = window.innerHeight;
    Object.defineProperty(window, 'innerWidth', { value: 390, configurable: true, writable: true });
    Object.defineProperty(window, 'innerHeight', { value: 844, configurable: true, writable: true });

    try {
      let latestLayers = getDefaultActiveLayers();
      let latestWs: PanelWorkspaceValue | null = null;
      render(
        <StatefulRadialHarness
          initialLayers={latestLayers}
          onLayersChange={(next) => {
            latestLayers = next;
          }}
          onWorkspace={(ws) => {
            latestWs = ws;
          }}
        />,
      );

      // Open from the floating Command Orb
      fireEvent.click(screen.getByTestId('radial-command-orb'));
      expect(screen.getByTestId('radial-mobile-layout')).toBeTruthy();

      // 6-domain radial ring is rendered & interactive
      expect(screen.getByTestId('radial-domain-air_space')).toBeTruthy();
      expect(screen.getByTestId('radial-domain-civic_local')).toBeTruthy();

      // Switch domain via radial wedge and toggle a touch card without closing
      fireEvent.click(screen.getByTestId('radial-domain-civic_local'));
      const alprBtn = screen.getByTestId('radial-layer-civic_alpr');
      const prevAlpr = latestLayers.civic_alpr;
      fireEvent.click(alprBtn);
      expect(latestLayers.civic_alpr).toBe(!prevAlpr);
      expect(screen.getByTestId('radial-command-modal')).toBeTruthy();

      // Launch a module -> opens as mobile bottom sheet and closes radial menu
      fireEvent.click(screen.getByTestId('radial-domain-modules_tools'));
      fireEvent.click(screen.getByTestId('radial-module-shodan'));
      expect(screen.queryByTestId('radial-command-modal')).toBeNull();
      expect(latestWs).not.toBeNull();
      const ws = latestWs!;
      expect(ws.isMobile).toBe(true);
      expect(ws.mobileActive).toBe('shodan');
    } finally {
      Object.defineProperty(window, 'innerWidth', {
        value: originalWidth,
        configurable: true,
        writable: true,
      });
      Object.defineProperty(window, 'innerHeight', {
        value: originalHeight,
        configurable: true,
        writable: true,
      });
    }
  });
});
