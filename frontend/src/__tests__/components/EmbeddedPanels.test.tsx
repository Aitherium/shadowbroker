import React from 'react';
import fs from 'node:fs';
import path from 'node:path';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { I18nProvider } from '@/i18n';
import { ThemeProvider } from '@/lib/ThemeContext';
import ReconPanel from '@/components/ReconPanel';
import ScmPanel from '@/components/ScmPanel';
import CyberThreatPanel from '@/components/CyberThreatPanel';
import CivicPanel from '@/components/CivicPanel';
import ShodanPanel from '@/components/ShodanPanel';
import AIIntelPanel from '@/components/AIIntelPanel';
import { LeftHudToolbar } from '@/components/WorldviewLeftPanel';

vi.mock('@/lib/motion', () => ({
  motion: {
    div: ({ children, ...props }: React.ComponentProps<'div'> & Record<string, unknown>) => {
      const rest = { ...props };
      for (const key of ['initial', 'animate', 'exit', 'transition']) delete rest[key];
      return <div {...(rest as React.ComponentProps<'div'>)}>{children}</div>;
    },
  },
  AnimatePresence: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

function installMemoryStorage(): Storage {
  const data = new Map<string, string>();
  const mem: Storage = {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (k) => (data.has(k) ? data.get(k)! : null),
    key: (i) => Array.from(data.keys())[i] ?? null,
    removeItem: (k) => void data.delete(k),
    setItem: (k, v) => void data.set(k, String(v)),
  };
  vi.stubGlobal('localStorage', mem);
  Object.defineProperty(window, 'localStorage', { value: mem, configurable: true });
  return mem;
}

function wrap(node: React.ReactNode) {
  return (
    <ThemeProvider>
      <I18nProvider>{node}</I18nProvider>
    </ThemeProvider>
  );
}

describe('embedded mode removes duplicate internal title bars', () => {
  beforeEach(() => {
    installMemoryStorage();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ ok: true, layers: [], pins: [], suppliers: [], threats: [] }), { status: 200 })),
    );
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('ReconPanel hides its internal accordion header and renders open when embedded', () => {
    const { rerender } = render(wrap(<ReconPanel />));
    expect(screen.getByText(/RECON TOOLKIT/i)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /run/i })).toBeNull();

    rerender(wrap(<ReconPanel embedded />));
    expect(screen.queryByText(/RECON TOOLKIT/i)).toBeNull();
    expect(screen.getByRole('button', { name: /run/i })).toBeTruthy();
  });

  it('ScmPanel hides its internal accordion header and keeps refresh action when embedded', () => {
    const { rerender } = render(wrap(<ScmPanel layerEnabled={false} />));
    expect(screen.getByText(/^SUPPLY CHAIN$/)).toBeTruthy();

    rerender(wrap(<ScmPanel layerEnabled={false} embedded />));
    expect(screen.queryByText(/^SUPPLY CHAIN$/)).toBeNull();
    expect(screen.getByTitle(/Refresh SCM overlay/i)).toBeTruthy();
  });

  it('CyberThreatPanel hides its internal accordion header and keeps refresh action when embedded', () => {
    const { rerender } = render(wrap(<CyberThreatPanel layerEnabled={false} />));
    expect(screen.getByText(/^CYBER THREATS$/)).toBeTruthy();

    rerender(wrap(<CyberThreatPanel layerEnabled={false} embedded />));
    expect(screen.queryByText(/^CYBER THREATS$/)).toBeNull();
    expect(screen.getByTitle(/Refresh CISA KEV overlay/i)).toBeTruthy();
    expect(screen.getByText(/Enable the Cyber Threats layer/i)).toBeTruthy();
  });

  it('CivicPanel hides its internal accordion header and keeps map-centre lookup when embedded', () => {
    const { rerender } = render(wrap(<CivicPanel layerEnabled={false} />));
    expect(screen.getByText(/^CIVIC$/i)).toBeTruthy();

    rerender(wrap(<CivicPanel layerEnabled={false} embedded />));
    expect(screen.queryByText(/^CIVIC$/i)).toBeNull();
    expect(screen.getByTitle(/Who represents the map centre/i)).toBeTruthy();
  });

  it('ShodanPanel hides its internal accordion header and renders search tabs open when embedded', () => {
    const noop = vi.fn();
    const { rerender } = render(
      wrap(
        <ShodanPanel
          currentResults={[]}
          onOpenSettings={noop}
          onResultsChange={noop}
          onSelectEntity={noop}
          onStyleChange={noop}
        />,
      ),
    );
    expect(screen.getByText(/SHODAN CONNECTOR/i)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^SEARCH$/i })).toBeNull();

    rerender(
      wrap(
        <ShodanPanel
          embedded
          currentResults={[]}
          onOpenSettings={noop}
          onResultsChange={noop}
          onSelectEntity={noop}
          onStyleChange={noop}
        />,
      ),
    );
    expect(screen.queryByText(/SHODAN CONNECTOR/i)).toBeNull();
    expect(screen.getAllByRole('button', { name: /^SEARCH$/i }).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByRole('button', { name: /^COUNT$/i })).toBeTruthy();
  });

  it('AIIntelPanel hides its internal accordion header and renders body open when embedded', () => {
    const { rerender } = render(wrap(<AIIntelPanel />));
    expect(screen.getByText(/AI INTEL/i)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /CONNECT AI AGENT/i })).toBeNull();

    rerender(wrap(<AIIntelPanel embedded />));
    expect(screen.queryByText(/^AI INTEL$/i)).toBeNull();
    expect(screen.getByRole('button', { name: /CONNECT AI AGENT/i })).toBeTruthy();
  });

  it('LeftHudToolbar renders compact persistent strip without classification banner when compact=true', () => {
    const { rerender } = render(wrap(<LeftHudToolbar onSettingsClick={vi.fn()} onLegendClick={vi.fn()} />));
    expect(screen.getByText(/TOP SECRET/i)).toBeTruthy();
    expect(screen.getByText('FLIR')).toBeTruthy();

    rerender(wrap(<LeftHudToolbar compact onSettingsClick={vi.fn()} onLegendClick={vi.fn()} />));
    expect(screen.queryByText(/TOP SECRET/i)).toBeNull();
    expect(screen.getByText('FLIR')).toBeTruthy();
    expect(screen.getByTitle('System Settings')).toBeTruthy();
    expect(screen.getByTitle('Map Legend / Icon Key')).toBeTruthy();
  });
});

describe('page.tsx map-first workspace wiring', () => {
  const page = fs.readFileSync(path.resolve(__dirname, '../../app/page.tsx'), 'utf-8');

  it('defaults leftOpen to false for a map-first desktop landing view', () => {
    expect(page).toMatch(/\[leftOpen,\s*setLeftOpen\]\s*=\s*useState\(false\)/);
  });

  it('mounts RadialCommandMenu wired to activeLayers, dock toggle, settings, legend, and SAR editor', () => {
    expect(page).toContain('<RadialCommandMenu');
    expect(page).toContain('activeLayers={activeLayers}');
    expect(page).toContain('setActiveLayers={setActiveLayers}');
    expect(page).toContain('onResetLayers={resetActiveLayers}');
    expect(page).toContain('leftDockOpen={leftOpen}');
    expect(page).toContain('onToggleLeftDock={() => setLeftOpen((v) => !v)}');
    expect(page).toContain('onOpenSarAoiEditor={() => setSarAoiEditorOpen(true)}');
  });

  it('starts secondary tool panels closed as floating drawers with embedded bodies', () => {
    for (const id of ['mesh-chat', 'shodan', 'recon', 'supply-chain', 'cyber-threats', 'civic', 'ai-intel']) {
      const idx = page.indexOf(`id="${id}"`);
      expect(idx, `FloatingPanel id="${id}" missing`).toBeGreaterThan(-1);
      const block = page.slice(idx, idx + 450);
      expect(block, `${id} should start defaultClosed`).toContain('defaultClosed');
      expect(block, `${id} should float by default`).toContain('defaultDock={null}');
      expect(block, `${id} should define defaultRect`).toContain('defaultRect=');
    }
  });
});
