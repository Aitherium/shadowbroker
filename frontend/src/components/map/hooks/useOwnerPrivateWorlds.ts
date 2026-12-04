'use client';

/**
 * Authenticated owner-only Private / Family Worlds & Hearth canvas hook.
 *
 * Strictly fail-closed (CP002):
 *  - Calls same-origin `GET /api/aither-worlds/mine` (`credentials: 'same-origin'`, `cache: 'no-store'`).
 *  - On HTTP 401 / 403 / network error, guarantees `authenticated: false` and `pins: []` (0 private data).
 *  - Never writes to localStorage or public caches.
 */

import { useEffect, useMemo, useState } from 'react';
import {
  AITHER_WORLDS_REFRESH_EVENT,
  extractOwnerPrivatePins,
  ownerPrivatePinsToGeoJSON,
  type OwnerPrivatePin,
} from '@/lib/aitherWorlds';
import {
  AITHER_HEARTH_PROXY_BASE,
  extractHearthSpatialSummary,
  type HearthSpatialSummary,
} from '@/lib/aitherHearth';

export interface OwnerPrivateWorldsState {
  authenticated: boolean;
  pins: OwnerPrivatePin[];
  geojson: GeoJSON.FeatureCollection<GeoJSON.Point>;
  loading: boolean;
  hearthSummary?: HearthSpatialSummary | null;
}

const EMPTY_FC: GeoJSON.FeatureCollection<GeoJSON.Point> = {
  type: 'FeatureCollection',
  features: [],
};

const AUTH_POLL_INTERVAL_MS = 60_000;

export function useOwnerPrivateWorlds(enabled: boolean): OwnerPrivateWorldsState {
  const [authenticated, setAuthenticated] = useState(false);
  const [pins, setPins] = useState<OwnerPrivatePin[]>([]);
  const [hearthSummary, setHearthSummary] = useState<HearthSpatialSummary | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!enabled) {
      setAuthenticated(false);
      setPins([]);
      setHearthSummary(null);
      setLoading(false);
      return;
    }

    let cancelled = false;
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    let activeController: AbortController | null = null;

    const load = async (isInitial: boolean) => {
      activeController?.abort();
      const controller = new AbortController();
      activeController = controller;
      if (isInitial) setLoading(true);
      try {
        const res = await fetch('/api/aither-worlds/mine', {
          credentials: 'same-origin',
          cache: 'no-store',
          signal: controller.signal,
          headers: { Accept: 'application/json' },
        });
        if (cancelled || controller.signal.aborted) return;
        if (res.status === 401 || res.status === 403 || !res.ok) {
          setAuthenticated(false);
          setPins([]);
          setHearthSummary(null);
          if (pollTimer) {
            clearInterval(pollTimer);
            pollTimer = null;
          }
          return;
        }
        const payload: unknown = await res.json().catch(() => ({}));
        if (cancelled || controller.signal.aborted) return;
        setAuthenticated(true);
        setPins(extractOwnerPrivatePins(payload));

        // Authenticated-only Hearth 3D Spatial summary (NEVER fires for anonymous visitors)
        try {
          const hearthRes = await fetch(`${AITHER_HEARTH_PROXY_BASE}/floorplan`, {
            credentials: 'include',
            cache: 'no-store',
            signal: controller.signal,
            headers: { Accept: 'application/json' },
          });
          if (!cancelled && !controller.signal.aborted) {
            if (hearthRes.ok) {
              const hearthData: unknown = await hearthRes.json().catch(() => null);
              if (!cancelled && !controller.signal.aborted) {
                setHearthSummary(extractHearthSpatialSummary(hearthData));
              }
            } else {
              setHearthSummary(null);
            }
          }
        } catch {
          if (!cancelled && !controller.signal.aborted) {
            setHearthSummary(null);
          }
        }

        if (!pollTimer) {
          pollTimer = setInterval(() => void load(false), AUTH_POLL_INTERVAL_MS);
        }
      } catch {
        if (cancelled || controller.signal.aborted) return;
        setAuthenticated(false);
        setPins([]);
        setHearthSummary(null);
      } finally {
        if (!cancelled && !controller.signal.aborted && isInitial) {
          setLoading(false);
        }
      }
    };

    const onRefresh = () => {
      void load(false);
    };
    window.addEventListener(AITHER_WORLDS_REFRESH_EVENT, onRefresh);
    void load(true);

    return () => {
      cancelled = true;
      window.removeEventListener(AITHER_WORLDS_REFRESH_EVENT, onRefresh);
      activeController?.abort();
      if (pollTimer) clearInterval(pollTimer);
    };
  }, [enabled]);

  const geojson = useMemo(
    () => (authenticated && pins.length ? ownerPrivatePinsToGeoJSON(pins) : EMPTY_FC),
    [authenticated, pins],
  );

  return { authenticated, pins, geojson, loading, hearthSummary };
}
