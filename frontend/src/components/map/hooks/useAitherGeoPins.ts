'use client';

/**
 * Live Aither Twins & Spaces geospatial pins hook.
 *
 * Hydrates public Earth coordinates from `GET https://api.aitherium.com/api/town/geo-pins`
 * (refreshed every 60s) and subscribes to `EventSource('https://api.aitherium.com/api/town/stream')`
 * (`twin.presence` + `world_pulse`) to update twin mood, stage, status_line, and district alert
 * halos directly on ShadowBroker's MapLibre canvas in real time.
 */

import { useEffect, useMemo, useState } from 'react';
import {
  AITHER_GEO_PINS_URL,
  AITHER_TOWN_STREAM_URL,
  applyTwinPresenceUpdate,
  applyWorldPulseUpdate,
  pinsToGeoJSON,
  sanitizeAitherGeoPinsPayload,
  setAitherGeoPinsCount,
  type AitherGeoPin,
} from '@/lib/aitherGeoPins';

export type AitherStreamStatus = 'idle' | 'connecting' | 'live' | 'degraded';

export interface AitherGeoPinsState {
  pins: AitherGeoPin[];
  geojson: GeoJSON.FeatureCollection<GeoJSON.Point>;
  loading: boolean;
  streamStatus: AitherStreamStatus;
  error: string | null;
  updatedAt: string | null;
}

const POLL_INTERVAL_MS = 60_000;
const SSE_RECONNECT_BASE_MS = 5_000;
const SSE_RECONNECT_MAX_MS = 30_000;

const EMPTY_FC: GeoJSON.FeatureCollection<GeoJSON.Point> = {
  type: 'FeatureCollection',
  features: [],
};

export function useAitherGeoPins(enabled: boolean): AitherGeoPinsState {
  const [pins, setPins] = useState<AitherGeoPin[]>([]);
  const [loading, setLoading] = useState(false);
  const [streamStatus, setStreamStatus] = useState<AitherStreamStatus>('idle');
  const [error, setError] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);

  useEffect(() => {
    if (!enabled) {
      setPins([]);
      setLoading(false);
      setStreamStatus('idle');
      setError(null);
      setAitherGeoPinsCount(null);
      return;
    }

    let cancelled = false;
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let eventSource: EventSource | null = null;
    let reconnectAttempt = 0;
    let activeController: AbortController | null = null;

    const fetchPins = async (isInitial: boolean) => {
      activeController?.abort();
      const controller = new AbortController();
      activeController = controller;
      if (isInitial) setLoading(true);
      try {
        const res = await fetch(AITHER_GEO_PINS_URL, {
          signal: controller.signal,
          headers: { Accept: 'application/json' },
          cache: 'no-store',
        });
        if (cancelled || controller.signal.aborted) return;
        if (!res.ok) throw new Error(`geo-pins HTTP ${res.status}`);
        const parsed = sanitizeAitherGeoPinsPayload(await res.json());
        if (cancelled || controller.signal.aborted) return;
        setPins(parsed.pins);
        setUpdatedAt(parsed.updatedAt);
        setError(null);
        setAitherGeoPinsCount(parsed.pins.length);
      } catch (err) {
        if (cancelled || controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : 'Unable to reach Aither Geo-Pins');
      } finally {
        if (!cancelled && !controller.signal.aborted && isInitial) {
          setLoading(false);
        }
      }
    };

    const connectStream = () => {
      if (cancelled || typeof EventSource === 'undefined') return;
      if (eventSource) {
        eventSource.close();
        eventSource = null;
      }
      setStreamStatus((prev) => (prev === 'live' ? 'live' : 'connecting'));
      try {
        const es = new EventSource(AITHER_TOWN_STREAM_URL);
        eventSource = es;

        es.onopen = () => {
          if (cancelled) return;
          reconnectAttempt = 0;
          setStreamStatus('live');
        };

        es.addEventListener('twin.presence', (ev) => {
          if (cancelled) return;
          try {
            const payload = JSON.parse((ev as MessageEvent<string>).data);
            setStreamStatus('live');
            setPins((prev) => applyTwinPresenceUpdate(prev, payload));
          } catch {
            /* ignore malformed frame */
          }
        });

        es.addEventListener('world_pulse', (ev) => {
          if (cancelled) return;
          try {
            const payload = JSON.parse((ev as MessageEvent<string>).data);
            setStreamStatus('live');
            setPins((prev) => applyWorldPulseUpdate(prev, payload));
          } catch {
            /* ignore malformed frame */
          }
        });

        es.onerror = () => {
          if (cancelled) return;
          es.close();
          if (eventSource === es) eventSource = null;
          setStreamStatus('degraded');
          const delay = Math.min(
            SSE_RECONNECT_MAX_MS,
            SSE_RECONNECT_BASE_MS * 2 ** Math.min(reconnectAttempt, 4),
          );
          reconnectAttempt += 1;
          reconnectTimer = setTimeout(connectStream, delay);
        };
      } catch {
        setStreamStatus('degraded');
      }
    };

    void fetchPins(true);
    pollTimer = setInterval(() => void fetchPins(false), POLL_INTERVAL_MS);
    connectStream();

    return () => {
      cancelled = true;
      activeController?.abort();
      if (pollTimer) clearInterval(pollTimer);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (eventSource) eventSource.close();
    };
  }, [enabled]);

  const geojson = useMemo(() => (pins.length ? pinsToGeoJSON(pins) : EMPTY_FC), [pins]);

  return { pins, geojson, loading, streamStatus, error, updatedAt };
}
