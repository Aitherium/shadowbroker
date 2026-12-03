import React, { useEffect } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FloatingPanel,
  MobilePanelBar,
  PanelDock,
  PanelFloatLayer,
  PanelsMenu,
  PanelWorkspaceProvider,
} from '@/components/panels';
import { PANEL_LAYOUT_STORAGE_KEY } from '@/lib/panelLayout';

const mounts = vi.fn();

// Node 22+ ships a global localStorage that shadows jsdom's and is unusable
// without --localstorage-file; give the workspace a real in-memory one.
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
let storage: Storage;

function Probe() {
  useEffect(() => {
    mounts();
  }, []);
  return <div data-testid="probe">probe body</div>;
}

function Harness() {
  return (
    <PanelWorkspaceProvider>
      <PanelFloatLayer />
      <PanelsMenu />
      <PanelDock side="left" open />
      <PanelDock side="right" open />
      <FloatingPanel id="probe" title="PROBE PANEL" defaultDock="left" order={5}>
        <Probe />
      </FloatingPanel>
    </PanelWorkspaceProvider>
  );
}

describe('FloatingPanel workspace', () => {
  beforeEach(() => {
    storage = installMemoryStorage();
    mounts.mockClear();
  });

  it('docks into its column, closes, and reopens from the PANELS menu', async () => {
    render(<Harness />);
    const body = await screen.findByTestId('probe');
    expect(body.closest('[data-panel-dock="left"]')).not.toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /close panel/i }));
    expect(screen.queryByTestId('probe')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /panels/i }));
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: /probe panel/i }));
    expect(await screen.findByTestId('probe')).toBeTruthy();
  });

  it('undocking moves the body to the float layer without remounting it, and persists', async () => {
    vi.useFakeTimers();
    try {
      render(<Harness />);
      await act(async () => {});
      expect(mounts).toHaveBeenCalledTimes(1);
      fireEvent.click(screen.getByRole('button', { name: /undock/i }));
      const body = screen.getByTestId('probe');
      expect(body.closest('[data-panel-float-layer]')).not.toBeNull();
      expect(mounts).toHaveBeenCalledTimes(1);

      await act(async () => {
        vi.advanceTimersByTime(300);
      });
      const saved = JSON.parse(storage.getItem(PANEL_LAYOUT_STORAGE_KEY) ?? '{}');
      expect(saved.panels.probe.mode).toBe('floating');

      fireEvent.click(screen.getByRole('button', { name: /dock back/i }));
      expect(screen.getByTestId('probe').closest('[data-panel-dock="left"]')).not.toBeNull();
      expect(mounts).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('collapse hides the body but keeps it mounted', async () => {
    render(<Harness />);
    await screen.findByTestId('probe');
    fireEvent.click(screen.getByRole('button', { name: /collapse panel/i }));
    expect(mounts).toHaveBeenCalledTimes(1);
    const hiddenSlot = screen.getByTestId('probe').closest('[data-panel-body]')?.parentElement as HTMLElement;
    expect(hiddenSlot.style.display).toBe('none');
    fireEvent.click(screen.getByRole('button', { name: /expand panel/i }));
    const slot = screen.getByTestId('probe').closest('[data-panel-body]')?.parentElement as HTMLElement;
    expect(slot.style.display).not.toBe('none');
    expect(mounts).toHaveBeenCalledTimes(1);
  });

  it('contentCollapsed shrinks a dockGrow panel to auto height with no empty void or splitter', async () => {
    function CollapsibleHarness({ collapsed }: { collapsed: boolean }) {
      return (
        <PanelWorkspaceProvider>
          <PanelFloatLayer />
          <PanelDock side="left" open>
            <div data-testid="dock-header">FLIR</div>
          </PanelDock>
          <FloatingPanel
            id="data-layers"
            title="DATA LAYERS"
            defaultDock="left"
            order={0}
            dockGrow
            contentCollapsed={collapsed}
            minHeight={200}
          >
            <Probe />
          </FloatingPanel>
        </PanelWorkspaceProvider>
      );
    }

    const { rerender } = render(<CollapsibleHarness collapsed={false} />);
    await screen.findByTestId('probe');
    const shell = document.querySelector('[data-panel-id="data-layers"]') as HTMLElement;
    expect(shell).not.toBeNull();
    expect(shell.style.minHeight).toBe('260px');
    expect(shell.querySelector('[data-resize="dock-s"]')).not.toBeNull();
    // Pinned dock header sits before docked panels inside the left dock.
    const dockHeader = screen.getByTestId('dock-header');
    expect(dockHeader.closest('[data-panel-dock="left"]')).not.toBeNull();
    expect(dockHeader.parentElement?.style.order).toBe('-1000');

    rerender(<CollapsibleHarness collapsed />);
    const collapsedShell = document.querySelector('[data-panel-id="data-layers"]') as HTMLElement;
    expect(collapsedShell.dataset.contentCollapsed).toBe('true');
    expect(collapsedShell.style.flex).toBe('0 0 auto');
    expect(collapsedShell.style.minHeight).toBe('');
    expect(collapsedShell.style.height).toBe('');
    expect(collapsedShell.querySelector('[data-resize="dock-s"]')).toBeNull();

    // Expanding again restores dockGrow and the splitter cleanly.
    rerender(<CollapsibleHarness collapsed={false} />);
    const expandedShell = document.querySelector('[data-panel-id="data-layers"]') as HTMLElement;
    expect(expandedShell.dataset.contentCollapsed).toBeUndefined();
    expect(expandedShell.style.minHeight).toBe('260px');
    expect(expandedShell.querySelector('[data-resize="dock-s"]')).not.toBeNull();
  });

  it('contentCollapsed omits fixed height and resize handles when floating', async () => {
    function FloatCollapsible({ collapsed }: { collapsed: boolean }) {
      return (
        <PanelWorkspaceProvider>
          <PanelFloatLayer />
          <FloatingPanel
            id="float-layers"
            title="DATA LAYERS"
            defaultDock={null}
            defaultRect={() => ({ x: 40, y: 100, w: 360, h: 600 })}
            dockGrow
            contentCollapsed={collapsed}
          >
            <Probe />
          </FloatingPanel>
        </PanelWorkspaceProvider>
      );
    }

    render(<FloatCollapsible collapsed />);
    await screen.findByTestId('probe');
    const shell = document.querySelector('[data-panel-id="float-layers"]') as HTMLElement;
    expect(shell.dataset.panelMode).toBe('floating');
    expect(shell.style.height).toBe('');
    expect(shell.querySelector('[data-resize="se"]')).toBeNull();
  });

  it('collapses right-dock mobile tools behind a top toggle chip and exposes pinned RADIAL button in MobilePanelBar', async () => {
    const originalWidth = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', { value: 390, configurable: true, writable: true });
    const onOpenRadial = vi.fn();

    try {
      render(
        <PanelWorkspaceProvider>
          <PanelDock side="right" open>
            <div data-testid="mobile-top-controls">NODE + SEARCH</div>
          </PanelDock>
          <FloatingPanel id="data-layers" title="DATA LAYERS" defaultDock="left" order={0}>
            <Probe />
          </FloatingPanel>
          <MobilePanelBar onOpenRadial={onOpenRadial} activeLayerCount={19} />
        </PanelWorkspaceProvider>,
      );

      // Top search/node controls start collapsed on mobile so the globe stays unobstructed
      const toggleBtn = await screen.findByTestId('mobile-top-tools-toggle');
      expect(toggleBtn.getAttribute('aria-expanded')).toBe('false');
      fireEvent.click(toggleBtn);
      expect(toggleBtn.getAttribute('aria-expanded')).toBe('true');
      expect(screen.getByTestId('mobile-top-controls')).toBeTruthy();

      // Pinned RADIAL button in MobilePanelBar shows count and fires onOpenRadial
      const radialBtn = screen.getByTestId('mobile-radial-button');
      expect(radialBtn.textContent).toContain('RADIAL');
      expect(radialBtn.textContent).toContain('19');
      fireEvent.click(radialBtn);
      expect(onOpenRadial).toHaveBeenCalledTimes(1);
    } finally {
      Object.defineProperty(window, 'innerWidth', {
        value: originalWidth,
        configurable: true,
        writable: true,
      });
    }
  });
});
