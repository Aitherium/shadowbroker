'use client';

/**
 * Live Aither Twins & Spaces geospatial pins hook.
 *
 * Hydrates public Earth coordinates from `GET https://api.aitherium.com/api/town/geo-pins`
 * (refreshed every 60s), listens to optimistic local drop events (`sb:aither-twin-dropped`),
 * and subscribes to `EventSource('https://api.aitherium.com/api/town/stream')`
 * (`twin.presence` + `world_pulse`) to live-update moving twin `(lat, lng, heading,
 * elevation_m, slope_deg, action, trail)` and district alert halos in real time.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AITHER_GEO_PINS_URL,
  AITHER_TOWN_STREAM_URL,
  AITHER_TWIN_DROPPED_EVENT,
  applyDroppedPinOptimistic,
  applyLocalCommandOptimistic,
  applyTwinCommandUpdate,
  applyTwinPresenceUpdate,
  applyTwinReactionUpdate,
  applyWorldPulseUpdate,
  pinsToCommandRoutesGeoJSON,
  pinsToCommandTargetsGeoJSON,
  pinsToGeoJSON,
  pinsToTrailsGeoJSON,
  sanitizeAitherGeoPinsPayload,
  setAitherGeoPinsCount,
  type AitherActiveCommand,
  type AitherGeoPin,
} from '@/lib/aitherGeoPins';

export type AitherStreamStatus = 'idle' | 'connecting' | 'live' | 'degraded';

export interface AitherGeoPinsState {
  pins: AitherGeoPin[];
  geojson: GeoJSON.FeatureCollection<GeoJSON.Point>;
  trailsGeoJSON: GeoJSON.FeatureCollection<GeoJSON.LineString>;
  commandRoutesGeoJSON: GeoJSON.FeatureCollection<GeoJSON.LineString>;
  commandTargetsGeoJSON: GeoJSON.FeatureCollection<GeoJSON.Point>;
  loading: boolean;
  streamStatus: AitherStreamStatus;
  error: string | null;
  updatedAt: string | null;
  applyLocalDrop: (pin: AitherGeoPin) => void;
  applyLocalCommand: (handle: string, command: AitherActiveCommand) => void;
}

const POLL_INTERVAL_MS = 60_000;
const SSE_RECONNECT_BASE_MS = 5_000;
const SSE_RECONNECT_MAX_MS = 30_000;

const EMPTY_POINTS_FC: GeoJSON.FeatureCollection<GeoJSON.Point> = {
  type: 'FeatureCollection',
  features: [],
};

const EMPTY_TRAILS_FC: GeoJSON.FeatureCollection<GeoJSON.LineString> = {
  type: 'FeatureCollection',
  features: [],
};

export function useAitherGeoPins(enabled: boolean): AitherGeoPinsState {
  const [pins, setPins] = useState<AitherGeoPin[]>([]);
  const [loading, setLoading] = useState(false);
  const [streamStatus, setStreamStatus] = useState<AitherStreamStatus>('idle');
  const [error, setError] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);

  const applyLocalDrop = useCallback((dropped: AitherGeoPin) => {
    setPins((prev) => {
      const next = applyDroppedPinOptimistic(prev, dropped);
      setAitherGeoPinsCount(next.length);
      return next;
    });
  }, []);

  const applyLocalCommand = useCallback((handle: string, command: AitherActiveCommand) => {
    setPins((prev) => applyLocalCommandOptimistic(prev, handle, command));
  }, []);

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

    const onLocalDropEvent = (ev: Event) => {
      const detail = (ev as CustomEvent<AitherGeoPin>).detail;
      if (detail && typeof detail === 'object' && detail.handle) {
        applyLocalDrop(detail);
      }
    };
    window.addEventListener(AITHER_TWIN_DROPPED_EVENT, onLocalDropEvent);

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

        const handlePresenceFrame = (ev: Event) => {
          if (cancelled) return;
          try {
            const payload = JSON.parse((ev as MessageEvent<string>).data);
            setStreamStatus('live');
            setPins((prev) => {
              const next = applyTwinPresenceUpdate(prev, payload);
              if (next.length !== prev.length) setAitherGeoPinsCount(next.length);
              return next;
            });
          } catch {
            /* ignore malformed frame */
          }
        };

        es.addEventListener('twin.presence', handlePresenceFrame);
        es.addEventListener('twin.explore.drop', handlePresenceFrame);
        es.addEventListener('twin.explore.pose', handlePresenceFrame);
        es.addEventListener('twin.thought', handlePresenceFrame);

        es.addEventListener('twin.reaction', (ev) => {
          if (cancelled) return;
          try {
            const payload = JSON.parse((ev as MessageEvent<string>).data);
            setStreamStatus('live');
            setPins((prev) => {
              const next = applyTwinReactionUpdate(prev, payload);
              if (next.length !== prev.length) setAitherGeoPinsCount(next.length);
              return next;
            });
          } catch {
            /* ignore malformed frame */
          }
        });

        es.addEventListener('twin.command', (ev) => {
          if (cancelled) return;
          try {
            const payload = JSON.parse((ev as MessageEvent<string>).data);
            setStreamStatus('live');
            setPins((prev) => applyTwinCommandUpdate(prev, payload));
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
      window.removeEventListener(AITHER_TWIN_DROPPED_EVENT, onLocalDropEvent);
      activeController?.abort();
      if (pollTimer) clearInterval(pollTimer);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (eventSource) eventSource.close();
    };
  }, [enabled, applyLocalDrop]);

  const geojson = useMemo(() => (pins.length ? pinsToGeoJSON(pins) : EMPTY_POINTS_FC), [pins]);
  const trailsGeoJSON = useMemo(
    () => (pins.length ? pinsToTrailsGeoJSON(pins) : EMPTY_TRAILS_FC),
    [pins],
  );
  const commandRoutesGeoJSON = useMemo(
    () => (pins.length ? pinsToCommandRoutesGeoJSON(pins) : EMPTY_TRAILS_FC),
    [pins],
  );
  const commandTargetsGeoJSON = useMemo(
    () => (pins.length ? pinsToCommandTargetsGeoJSON(pins) : EMPTY_POINTS_FC),
    [pins],
  );

  return {
    pins,
    geojson,
    trailsGeoJSON,
    commandRoutesGeoJSON,
    commandTargetsGeoJSON,
    loading,
    streamStatus,
    error,
    updatedAt,
    applyLocalDrop,
    applyLocalCommand,
  };
}
