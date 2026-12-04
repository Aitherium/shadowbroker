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
  AITHER_EXPLORE_SESSION_URL,
  AITHER_GEO_PINS_URL,
  AITHER_TOWN_STREAM_URL,
  AITHER_TWIN_DROPPED_EVENT,
  DEFAULT_EXPLORE_SESSION,
  applyDroppedPinOptimistic,
  applyLocalCancelCommandOptimistic,
  applyLocalCommandOptimistic,
  applyTwinCommandUpdate,
  applyTwinDialogueUpdate,
  applyTwinPresenceUpdate,
  applyTwinReactionUpdate,
  applyWorldPulseUpdate,
  pinsToCommandRoutesGeoJSON,
  pinsToCommandTargetsGeoJSON,
  pinsToGeoJSON,
  pinsToTrailsGeoJSON,
  sanitizeAitherGeoPinsPayload,
  sanitizeAitherText,
  sanitizeExploreSession,
  setAitherGeoPinsCount,
  setCachedExploreSession,
  type AitherActiveCommand,
  type AitherExploreSessionController,
  type AitherGeoPin,
} from '@/lib/aitherGeoPins';

export type AitherStreamStatus = 'idle' | 'connecting' | 'live' | 'degraded';

export interface AitherArrivalNotice {
  handle: string;
  label: string;
  ts: number;
}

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
  exploreSession: AitherExploreSessionController;
  arrivalNotice: AitherArrivalNotice | null;
  dismissArrivalNotice: () => void;
  applyLocalDrop: (pin: AitherGeoPin) => void;
  applyLocalCommand: (handle: string, command: AitherActiveCommand) => void;
  applyLocalCancelCommand: (handle: string) => void;
  applyPipPose: (payload: Record<string, unknown>) => void;
  applyPipReaction: (payload: Record<string, unknown>) => void;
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
  const [exploreSession, setExploreSession] = useState<AitherExploreSessionController>(
    DEFAULT_EXPLORE_SESSION,
  );
  const [arrivalNotice, setArrivalNotice] = useState<AitherArrivalNotice | null>(null);

  // Detect AitherIdentity / Aionyn session on mount via same-origin fail-closed proxy (always HTTP 200)
  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    fetch(AITHER_EXPLORE_SESSION_URL, {
      credentials: 'include',
      cache: 'no-store',
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled) return;
        const parsed = sanitizeExploreSession(data);
        setExploreSession(parsed);
        setCachedExploreSession(parsed);
      })
      .catch(() => {
        if (cancelled) return;
        const fallback = sanitizeExploreSession(null);
        setExploreSession(fallback);
        setCachedExploreSession(fallback);
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, []);

  const dismissArrivalNotice = useCallback(() => setArrivalNotice(null), []);

  useEffect(() => {
    if (!arrivalNotice) return;
    const t = setTimeout(() => setArrivalNotice(null), 6500);
    return () => clearTimeout(t);
  }, [arrivalNotice]);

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

  const applyLocalCancelCommand = useCallback((handle: string) => {
    setPins((prev) => applyLocalCancelCommandOptimistic(prev, handle));
  }, []);

  const applyPipPose = useCallback((payload: Record<string, unknown>) => {
    setPins((prev) => applyTwinPresenceUpdate(prev, payload));
  }, []);

  const applyPipReaction = useCallback((payload: Record<string, unknown>) => {
    setPins((prev) => applyTwinReactionUpdate(prev, payload));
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
            const payload = JSON.parse((ev as MessageEvent<string>).data) as Record<string, unknown>;
            setStreamStatus('live');
            setPins((prev) => applyTwinCommandUpdate(prev, payload));
            const st = sanitizeAitherText(payload?.status, 24).toLowerCase();
            if (st === 'arrived' && typeof payload?.handle === 'string') {
              const handle = sanitizeAitherText(payload.handle, 48).toLowerCase();
              const label =
                sanitizeAitherText(
                  payload.target_label ||
                    (payload.command as Record<string, unknown> | undefined)?.target_label ||
                    payload.instruction,
                  96,
                ) || 'destination';
              if (handle) {
                setArrivalNotice({ handle, label, ts: Date.now() });
              }
            }
          } catch {
            /* ignore malformed frame */
          }
        });

        es.addEventListener('twin.dialogue', (ev) => {
          if (cancelled) return;
          try {
            const payload = JSON.parse((ev as MessageEvent<string>).data);
            setStreamStatus('live');
            setPins((prev) => applyTwinDialogueUpdate(prev, payload));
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
    exploreSession,
    arrivalNotice,
    dismissArrivalNotice,
    applyLocalDrop,
    applyLocalCommand,
    applyLocalCancelCommand,
    applyPipPose,
    applyPipReaction,
  };
}
