'use client';

import { useEffect, useState } from 'react';
import { fetchNetIndexGeoJSON, type NetIndexPin } from '@/lib/netIndex';

export interface NetIndexPinsState {
  pins: NetIndexPin[];
  geojson: GeoJSON.FeatureCollection<GeoJSON.Point>;
  loading: boolean;
  sourceSha: string;
}

const EMPTY_FC: GeoJSON.FeatureCollection<GeoJSON.Point> = {
  type: 'FeatureCollection',
  features: [],
};

const POLL_MS = 300_000; // 5 minutes (matches 10m backend cache)

export function useNetIndexPins(enabled: boolean): NetIndexPinsState {
  const [state, setState] = useState<NetIndexPinsState>({
    pins: [],
    geojson: EMPTY_FC,
    loading: false,
    sourceSha: '',
  });

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    const controller = new AbortController();

    const load = async () => {
      try {
        setState((prev) => ({ ...prev, loading: true }));
        const data = await fetchNetIndexGeoJSON(controller.signal);
        if (!active) return;
        setState({
          pins: data.pins,
          geojson: data.geojson,
          loading: false,
          sourceSha: data.source_sha,
        });
      } catch {
        if (!active) return;
        setState((prev) => ({ ...prev, loading: false }));
      }
    };

    void load();
    const timer = window.setInterval(() => {
      void load();
    }, POLL_MS);

    return () => {
      active = false;
      controller.abort();
      window.clearInterval(timer);
    };
  }, [enabled]);

  return state;
}
