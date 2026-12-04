'use client';

/**
 * Native Aither Twins & Spaces geospatial layer for ShadowBroker's MapLibre canvas.
 *
 * Renders:
 *  1. WebGL glowing walk-trail LineStrings (`aither-geo-pins-trails-source`) for
 *     live exploring/dropped twins.
 *  2. WebGL <Source>/<Layer> pulsing district halos & clickable beacon circles
 *     directly inside the MapLibre canvas (`aither-geo-pins-layer`).
 *  3. Crisp native MapLibre <Marker> Twin/Space emblems anchored to real Earth
 *     [lng, lat] with live directional heading cone, mood dot, live action/thought
 *     pill, and @handle tag.
 *  4. Native MapLibre <Popup> card (`AitherGeoPinPopupBody`) with elevation/slope
 *     telemetry, Follow Twin camera lock, Space & Relay links, and 1-click
 *     "Enter Real 3D Terrain (DarkMatter)" targeting town.aitherium.com.
 */

import React, { useEffect, useRef, useState } from 'react';
import { Layer, Marker, Source } from 'react-map-gl/maplibre';
import {
  Brain,
  Camera,
  Compass,
  Crosshair,
  Eye,
  ExternalLink,
  Flag,
  History,
  MapPin,
  MessageSquare,
  Mountain,
  PictureInPicture2,
  Send,
  Sparkles,
  X,
} from 'lucide-react';
import { API_BASE } from '@/lib/api';
import {
  AITHER_GEO_PIN_ENTITY_TYPE,
  DEFAULT_EXPLORE_SESSION,
  buildDarkMatterWorldUrl,
  buildRelayUrl,
  buildSpaceUrl,
  cancelTwinCommand,
  districtColor,
  interpolatePinPose,
  moodColor,
  pinMonogram,
  sanitizeAitherText,
  sanitizeNearbyCctvList,
  sanitizeNearbyPoiList,
  sendTwinCommand,
  type AitherActiveCommand,
  type AitherExploreSessionController,
  type AitherGeoPin,
  type AitherNearbyCctv,
  type AitherNearbyPoi,
} from '@/lib/aitherGeoPins';
import type { AitherGeoPinsState } from '@/components/map/hooks/useAitherGeoPins';

export const AITHER_GEO_PINS_LAYER_ID = 'aither-geo-pins-layer';
const PULSE_FRAME_MS = 140;

/** Interactive WebGL layer IDs currently drawn by AitherGeoPinsLayer. */
export function aitherGeoPinsInteractiveIds(
  state: AitherGeoPinsState,
  visible: boolean,
): string[] {
  return visible && state.pins.length > 0 ? [AITHER_GEO_PINS_LAYER_ID] : [];
}

function useBeaconPulse(active: boolean): number {
  const [t, setT] = useState(0);
  useEffect(() => {
    if (!active) return;
    const started = Date.now();
    const id = setInterval(() => setT(((Date.now() - started) % 2200) / 2200), PULSE_FRAME_MS);
    return () => clearInterval(id);
  }, [active]);
  return active ? Math.sin(t * Math.PI) : 0;
}

const INTERP_DURATION_MS = 900;

/** Smoothly lerp twin markers (`lat`, `lng`, `heading`) between discrete SSE ticks via `rAF`. */
function useInterpolatedPins(pins: AitherGeoPin[]): AitherGeoPin[] {
  const [rendered, setRendered] = useState<AitherGeoPin[]>(pins);
  const currentRef = useRef<Map<string, { lat: number; lng: number; heading: number | null }>>(
    new Map(),
  );

  useEffect(() => {
    if (!pins.length) {
      currentRef.current.clear();
      setRendered(pins);
      return;
    }

    const transitions = new Map<
      string,
      {
        from: { lat: number; lng: number; heading: number | null };
        to: { lat: number; lng: number; heading: number | null };
      }
    >();

    for (const pin of pins) {
      const prev = currentRef.current.get(pin.id);
      const target = { lat: pin.lat, lng: pin.lng, heading: pin.heading ?? null };
      if (!prev) {
        currentRef.current.set(pin.id, target);
      } else {
        const dLat = Math.abs(target.lat - prev.lat);
        const dLng = Math.abs(target.lng - prev.lng);
        const dHdg =
          typeof prev.heading === 'number' && typeof target.heading === 'number'
            ? Math.abs(target.heading - prev.heading)
            : 0;
        // Skip lerp on huge cross-city teleports (>0.5 deg) so drops snap cleanly
        if ((dLat > 0.000002 || dLng > 0.000002 || dHdg > 0.5) && dLat < 0.5 && dLng < 0.5) {
          transitions.set(pin.id, { from: prev, to: target });
        } else {
          currentRef.current.set(pin.id, target);
        }
      }
    }

    if (!transitions.size || typeof requestAnimationFrame === 'undefined') {
      setRendered(pins);
      return;
    }

    let rafId = 0;
    const startedAt = performance.now();
    const step = (now: number) => {
      const rawT = Math.min(1, (now - startedAt) / INTERP_DURATION_MS);
      // Cubic ease-out
      const ease = 1 - (1 - rawT) ** 3;
      const framePins = pins.map((pin) => {
        const tr = transitions.get(pin.id);
        if (!tr) return pin;
        const pose = interpolatePinPose(tr.from, tr.to, ease);
        currentRef.current.set(pin.id, pose);
        return { ...pin, lat: pose.lat, lng: pose.lng, heading: pose.heading };
      });
      setRendered(framePins);
      if (rawT < 1) {
        rafId = requestAnimationFrame(step);
      }
    };
    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [pins]);

  return rendered;
}

export interface AitherGeoPinsLayerProps {
  state: AitherGeoPinsState;
  visible: boolean;
  zoom: number;
  selectedPinId?: string | number | null;
  followedHandle?: string | null;
  onSelectPin: (pin: AitherGeoPin) => void;
}

export default function AitherGeoPinsLayer({
  state,
  visible,
  zoom,
  selectedPinId,
  followedHandle,
  onSelectPin,
}: AitherGeoPinsLayerProps) {
  const active = visible && state.pins.length > 0;
  const pulse = useBeaconPulse(active);
  const smoothPins = useInterpolatedPins(state.pins);

  if (!active) return null;

  const showHandlePill = zoom >= 2.2;
  const hasTrails = state.trailsGeoJSON.features.length > 0;
  const hasCommandRoutes = state.commandRoutesGeoJSON.features.length > 0;

  return (
    <>
      {/* WebGL glowing walk-trail LineStrings for dropped / exploring twins */}
      {hasTrails && (
        <Source id="aither-geo-pins-trails-source" type="geojson" data={state.trailsGeoJSON}>
          <Layer
            id="aither-geo-pins-trails-glow"
            type="line"
            layout={{ 'line-cap': 'round', 'line-join': 'round' }}
            paint={{
              'line-color': ['get', 'district_color'],
              'line-width': 6,
              'line-opacity': 0.25,
              'line-blur': 3,
            }}
          />
          <Layer
            id="aither-geo-pins-trails-line"
            type="line"
            layout={{ 'line-cap': 'round', 'line-join': 'round' }}
            paint={{
              'line-color': ['get', 'district_color'],
              'line-width': 2.2,
              'line-opacity': 0.92,
              'line-dasharray': [2, 1.2],
            }}
          />
        </Source>
      )}

      {/* WebGL dashed target route LineStrings for active direct twin commands */}
      {hasCommandRoutes && (
        <Source
          id="aither-command-routes-source"
          type="geojson"
          data={state.commandRoutesGeoJSON}
        >
          <Layer
            id="aither-command-routes-glow"
            type="line"
            layout={{ 'line-cap': 'round', 'line-join': 'round' }}
            paint={{
              'line-color': '#f59e0b',
              'line-width': 5,
              'line-opacity': 0.22,
              'line-blur': 2.5,
            }}
          />
          <Layer
            id="aither-command-routes-line"
            type="line"
            layout={{ 'line-cap': 'round', 'line-join': 'round' }}
            paint={{
              'line-color': '#fbbf24',
              'line-width': 2.2,
              'line-opacity': 0.95,
              'line-dasharray': [3, 2],
            }}
          />
        </Source>
      )}

      {/* Destination markers for active direct twin commands */}
      {state.pins.map((pin) => {
        const cmd = pin.active_command;
        if (!cmd || cmd.target_lat === null || cmd.target_lng === null) return null;
        return (
          <Marker
            key={`cmd-target-${pin.handle}`}
            longitude={cmd.target_lng}
            latitude={cmd.target_lat}
            anchor="bottom"
            style={{ zIndex: 115 }}
          >
            <div
              data-testid={`aither-command-target-${pin.handle}`}
              className="flex flex-col items-center pointer-events-none select-none font-mono"
            >
              <span className="px-1.5 py-0.5 rounded bg-[#07080B]/95 border border-amber-400/75 text-[8.5px] font-bold tracking-wider text-amber-200 whitespace-nowrap max-w-[165px] truncate shadow-lg">
                @{pin.handle} → {cmd.target_label}
              </span>
              <span className="mt-0.5 flex items-center justify-center w-5 h-5 rounded-full bg-amber-500/20 border border-amber-400 text-amber-300 shadow-[0_0_12px_rgba(251,191,36,0.5)]">
                <Flag size={10} />
              </span>
            </div>
          </Marker>
        );
      })}

      {/* WebGL pulsing district halos & GL hit-targets */}
      <Source id="aither-geo-pins-source" type="geojson" data={state.geojson}>
        <Layer
          id="aither-geo-pins-halo"
          type="circle"
          paint={{
            'circle-color': ['get', 'district_color'],
            'circle-radius': [
              'case',
              ['==', ['get', 'district_alert'], 'critical'],
              17 + pulse * 13,
              ['==', ['get', 'district_alert'], 'elevated'],
              15 + pulse * 10,
              13 + pulse * 8,
            ],
            'circle-opacity': 0.28 * (1 - pulse * 0.72),
            'circle-blur': 0.4,
          }}
        />
        <Layer
          id="aither-geo-pins-ring"
          type="circle"
          paint={{
            'circle-color': 'rgba(7, 8, 11, 0.75)',
            'circle-radius': 10,
            'circle-stroke-width': 1.5,
            'circle-stroke-color': ['get', 'district_color'],
            'circle-stroke-opacity': 0.85,
          }}
        />
        <Layer
          id={AITHER_GEO_PINS_LAYER_ID}
          type="circle"
          paint={{
            'circle-color': ['get', 'mood_color'],
            'circle-radius': 14,
            'circle-opacity': 0.01,
          }}
        />
      </Source>

      {/* Native MapLibre <Marker> Twin & Space avatar/mood/heading emblems (smoothly rAF-interpolated) */}
      {smoothPins.map((pin) => {
        const accent = districtColor(pin.district);
        const moodDot = moodColor(pin.mood);
        const isSelected = selectedPinId === pin.id;
        const isFollowed = followedHandle === pin.handle;
        const isSpace = pin.kind === 'space';
        const monogram = pinMonogram(pin);
        const showHeadingCone =
          !isSpace &&
          pin.heading !== null &&
          pin.heading !== undefined &&
          (pin.exploring || (pin.speed ?? 0) > 0.05 || (pin.trail?.length ?? 0) > 1);
        const dialogueLabel = pin.last_dialogue
          ? `@${pin.last_dialogue.from_handle} → @${pin.last_dialogue.to_handle}`
          : '';
        const hasReaction = Boolean(
          pin.last_dialogue?.line ||
            pin.reaction?.spoken_line ||
            pin.reaction?.thought ||
            pin.spoken_line ||
            pin.thought,
        );
        const livePill =
          pin.last_dialogue?.line ||
          pin.reaction?.spoken_line ||
          pin.reaction?.thought ||
          pin.spoken_line ||
          pin.thought ||
          (pin.exploring
            ? pin.action && pin.status_line
              ? `${pin.action} · ${pin.status_line}`
              : pin.status_line || pin.action || ''
            : '');
        const showThoughtBubble =
          Boolean(livePill) && (hasReaction ? zoom >= 3 || isSelected || isFollowed : zoom >= 6 || isSelected || isFollowed);

        return (
          <Marker
            key={pin.id}
            longitude={pin.lng}
            latitude={pin.lat}
            anchor="center"
            style={{ zIndex: isSelected || isFollowed ? 125 : hasReaction ? 112 : isSpace ? 96 : 100 }}
            onClick={(e) => {
              e.originalEvent.stopPropagation();
              onSelectPin(pin);
            }}
          >
            <button
              type="button"
              data-testid={`aither-geo-pin-${pin.handle}`}
              aria-label={`${pin.name} (@${pin.handle}) — ${pin.city || pin.district}`}
              title={`${pin.name} (@${pin.handle}) · ${pin.mood}${pin.city ? ` · ${pin.city}` : ''}`}
              className="group relative flex flex-col items-center cursor-pointer focus:outline-none select-none"
            >
              {/* Floating live situated Thought / Peer Dialogue Bubble */}
              {showThoughtBubble && (
                <span
                  data-testid={`aither-geo-pin-thought-${pin.handle}`}
                  className="relative mb-1.5 max-w-[192px] px-2 py-1 rounded-md font-sans text-[9.5px] leading-tight text-zinc-100 text-left"
                  style={{
                    backgroundColor: 'rgba(7, 8, 11, 0.94)',
                    border: `1px solid ${dialogueLabel ? '#a78bfa' : accent}88`,
                    boxShadow: `0 6px 16px rgba(0,0,0,0.85), 0 0 10px ${accent}22`,
                  }}
                >
                  <span className="flex items-center gap-1 font-mono text-[7.5px] uppercase tracking-wider text-zinc-400 mb-0.5">
                    <span
                      className="inline-block w-1.5 h-1.5 rounded-full shrink-0"
                      style={{ backgroundColor: dialogueLabel ? '#a78bfa' : moodDot }}
                    />
                    <span className="truncate">
                      {dialogueLabel ||
                        pin.expression ||
                        pin.reaction?.expression ||
                        pin.action ||
                        pin.mood}
                    </span>
                  </span>
                  <span className="block line-clamp-2">{livePill}</span>
                  <span
                    aria-hidden="true"
                    className="absolute left-1/2 -bottom-[4px] -translate-x-1/2 w-2 h-2 rotate-45"
                    style={{
                      backgroundColor: 'rgba(7, 8, 11, 0.94)',
                      borderRight: `1px solid ${accent}88`,
                      borderBottom: `1px solid ${accent}88`,
                    }}
                  />
                </span>
              )}

              {/* Emblem container with optional directional heading cone */}
              <span className="relative flex items-center justify-center">
                {showHeadingCone && (
                  <svg
                    aria-hidden="true"
                    width="64"
                    height="64"
                    viewBox="0 0 64 64"
                    className="absolute pointer-events-none"
                    style={{
                      transform: `rotate(${pin.heading ?? 0}deg)`,
                      transition: 'transform 350ms ease-out',
                    }}
                  >
                    <defs>
                      <linearGradient id={`cone-${pin.handle}`} x1="0" y1="1" x2="0" y2="0">
                        <stop offset="0%" stopColor={accent} stopOpacity="0.65" />
                        <stop offset="100%" stopColor={accent} stopOpacity="0.0" />
                      </linearGradient>
                    </defs>
                    <path d="M 32 32 L 19 4 A 30 30 0 0 1 45 4 Z" fill={`url(#cone-${pin.handle})`} />
                  </svg>
                )}

                <span
                  className="relative flex items-center justify-center font-mono font-bold transition-transform duration-150 group-hover:scale-110"
                  style={{
                    width: isSelected || isFollowed ? 34 : 28,
                    height: isSelected || isFollowed ? 34 : 28,
                    borderRadius: isSpace ? '7px' : '9999px',
                    transform: isSpace ? 'rotate(45deg)' : undefined,
                    backgroundColor: '#07080B',
                    border: `${isSelected || isFollowed ? 2 : 1.5}px solid ${accent}`,
                    boxShadow:
                      isSelected || isFollowed
                        ? `0 0 18px ${accent}aa, 0 0 0 3px ${accent}33`
                        : `0 0 12px ${accent}55, 0 2px 6px rgba(0,0,0,0.85)`,
                    color: '#F8FAFC',
                    fontSize: isSelected || isFollowed ? '11px' : '10px',
                    letterSpacing: '0.04em',
                  }}
                >
                  <span style={{ transform: isSpace ? 'rotate(-45deg)' : undefined }}>{monogram}</span>
                  {/* Live mood indicator dot */}
                  <span
                    aria-hidden="true"
                    className="absolute rounded-full"
                    style={{
                      width: 8,
                      height: 8,
                      top: -2,
                      right: -2,
                      backgroundColor: moodDot,
                      border: '1.5px solid #07080B',
                      boxShadow: `0 0 6px ${moodDot}`,
                      transform: isSpace ? 'rotate(-45deg)' : undefined,
                    }}
                  />
                </span>
              </span>

              {/* Compact @handle label pill */}
              {(showHandlePill || isSelected || isFollowed) && (
                <span
                  className="mt-1 px-1.5 py-[1px] rounded font-mono text-[9px] font-semibold tracking-wider whitespace-nowrap leading-tight transition-colors"
                  style={{
                    backgroundColor:
                      isSelected || isFollowed ? 'rgba(12, 14, 19, 0.96)' : 'rgba(7, 8, 11, 0.86)',
                    border: `1px solid ${isSelected || isFollowed ? accent : 'rgba(255,255,255,0.14)'}`,
                    color: isSelected || isFollowed ? '#FFFFFF' : '#E2E8F0',
                    textShadow: '0 1px 2px rgba(0,0,0,0.9)',
                  }}
                >
                  @{pin.handle}
                  {pin.elevation_m != null && zoom >= 9 ? ` · ${Math.round(pin.elevation_m)}m` : ''}
                </span>
              )}
            </button>
          </Marker>
        );
      })}
    </>
  );
}

// ─── Native MapLibre <Popup> body ────────────────────────────────────────────

export interface AitherGeoPinPopupBodyProps {
  pin: AitherGeoPin;
  streamStatus?: AitherGeoPinsState['streamStatus'];
  exploreSession?: AitherExploreSessionController;
  following?: boolean;
  pipOpen?: boolean;
  enableCctvLookup?: boolean;
  onToggleFollow?: (handle: string) => void;
  onOpenPip?: (pin: AitherGeoPin) => void;
  onCommandSent?: (handle: string, command: AitherActiveCommand) => void;
  onCommandCancelled?: (handle: string) => void;
  onClose?: () => void;
  onEnterDarkMatter?: (pin: AitherGeoPin, url: string) => void;
}

const CCTV_REFRESH_MS = 30_000;

export function AitherGeoPinPopupBody({
  pin,
  streamStatus,
  exploreSession = DEFAULT_EXPLORE_SESSION,
  following = false,
  pipOpen = false,
  enableCctvLookup = false,
  onToggleFollow,
  onOpenPip,
  onCommandSent,
  onCommandCancelled,
  onClose,
  onEnterDarkMatter,
}: AitherGeoPinPopupBodyProps) {
  const accent = districtColor(pin.district);
  const moodDot = moodColor(pin.mood);
  const returnOrigin = typeof window !== 'undefined' ? window.location.origin : undefined;
  const darkmatterUrl = buildDarkMatterWorldUrl(pin, {
    returnOrigin,
    explore: true,
  });
  const spaceUrl = buildSpaceUrl(pin);
  const relayUrl = buildRelayUrl(pin);
  const monogram = pinMonogram(pin);
  const isSpace = pin.kind === 'space';
  const canControlThisTwin = !isSpace && exploreSession.canControl(pin.handle);
  const isConstellationOwner =
    exploreSession.role === 'owner' || exploreSession.canControlConstellation;

  const pinCctv = pin.reaction?.nearby_cctv?.length
    ? pin.reaction.nearby_cctv
    : pin.nearby_cctv ?? [];
  const pinPois = pin.nearby_pois ?? [];
  const [fetchedCctv, setFetchedCctv] = useState<AitherNearbyCctv[]>([]);
  const [fetchedPois, setFetchedPois] = useState<AitherNearbyPoi[]>([]);
  const [cctvImgFailed, setCctvImgFailed] = useState(false);
  const [cctvTick, setCctvTick] = useState(0);

  // Direct natural-language command form state
  const [commandInput, setCommandInput] = useState('');
  const [commandSending, setCommandSending] = useState(false);
  const [commandCancelling, setCommandCancelling] = useState(false);
  const [commandFeedback, setCommandFeedback] = useState<{ text: string; isError: boolean } | null>(
    null,
  );

  const primaryCctv = pinCctv[0] ?? fetchedCctv[0] ?? null;
  const visiblePois = pinPois.length ? pinPois : fetchedPois;
  const baseCctvSrc = primaryCctv
    ? primaryCctv.proxy_url.startsWith('/api/')
      ? `${API_BASE}${primaryCctv.proxy_url}`
      : primaryCctv.proxy_url
    : '';
  const primaryCctvSrc =
    baseCctvSrc && cctvTick > 0
      ? `${baseCctvSrc}${baseCctvSrc.includes('?') ? '&' : '?'}_t=${cctvTick}`
      : baseCctvSrc;

  useEffect(() => {
    setCctvImgFailed(false);
  }, [baseCctvSrc]);

  // 30s live cache-busted CCTV frame refresh while popup is open
  useEffect(() => {
    if (!baseCctvSrc) return;
    const id = window.setInterval(() => {
      setCctvTick((t) => t + 1);
    }, CCTV_REFRESH_MS);
    return () => window.clearInterval(id);
  }, [baseCctvSrc]);

  // Lazy fail-soft Ground-Truth lookup (nearest CCTV + nearby named POIs/landmarks)
  useEffect(() => {
    if (!enableCctvLookup || (pinCctv.length > 0 && pinPois.length > 0) || isSpace) return;
    if (!Number.isFinite(pin.lat) || !Number.isFinite(pin.lng)) return;
    let cancelled = false;
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 3000);
    fetch(
      `${API_BASE}/api/ground-truth?lat=${encodeURIComponent(pin.lat.toFixed(5))}&lng=${encodeURIComponent(pin.lng.toFixed(5))}&cctv_limit=1`,
      { signal: controller.signal, headers: { Accept: 'application/json' } },
    )
      .then((res) => (res.ok ? res.json() : null))
      .then((gt) => {
        if (cancelled || !gt || typeof gt !== 'object') return;
        const obj = gt as { cctv?: unknown; pois?: unknown };
        const cams = sanitizeNearbyCctvList(obj.cctv);
        if (cams.length) setFetchedCctv(cams);
        const pois = sanitizeNearbyPoiList(obj.pois);
        if (pois.length) setFetchedPois(pois);
      })
      .catch(() => {
        /* fail-soft */
      })
      .finally(() => {
        window.clearTimeout(timer);
      });
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [enableCctvLookup, pinCctv.length, pinPois.length, isSpace, pin.lat, pin.lng]);

  const handleCommandSubmit = async (ev: React.FormEvent) => {
    ev.preventDefault();
    const clean = commandInput.trim();
    if (!clean || commandSending) return;
    setCommandSending(true);
    setCommandFeedback(null);
    try {
      const res = await sendTwinCommand({
        handle: pin.handle,
        instruction: clean,
      });
      if (res.ok && res.command) {
        onCommandSent?.(pin.handle, res.command);
        setCommandInput('');
        const hasCoords =
          res.command.target_lat !== null && res.command.target_lng !== null;
        setCommandFeedback({
          text: hasCoords
            ? `Dispatched → ${res.command.target_label}`
            : `Sent "${res.command.target_label}" (could not geocode exact map pin; twin navigating by bearing)`,
          isError: !hasCoords,
        });
      } else {
        setCommandFeedback({
          text: res.error || 'Could not geocode or dispatch command — try adding a city name.',
          isError: true,
        });
      }
    } finally {
      setCommandSending(false);
    }
  };

  const handleCommandCancel = async () => {
    if (commandCancelling) return;
    setCommandCancelling(true);
    setCommandFeedback(null);
    try {
      const res = await cancelTwinCommand(pin.handle);
      onCommandCancelled?.(pin.handle);
      setCommandFeedback({
        text: res.ok ? 'Mission cancelled' : res.error || 'Mission cancelled locally',
        isError: !res.ok,
      });
    } finally {
      setCommandCancelling(false);
    }
  };

  const reactionThought = pin.reaction?.thought || pin.thought || '';
  const reactionSpoken = pin.reaction?.spoken_line || pin.spoken_line || '';
  const reactionModel = pin.reaction?.model || pin.model || '';
  const reactionVision = pin.reaction?.vision_caption || pin.vision_caption || '';
  const reactionVisionModel = pin.reaction?.vision_model || pin.vision_model || '';
  const reactionExpression = pin.reaction?.expression || pin.expression || '';
  const reactionCns = pin.reaction?.cns ?? pin.cns ?? null;
  const recalledCount = pin.reaction?.recalled_count ?? pin.recalled_count ?? 0;
  const hasReactionCard = Boolean(
    reactionThought || reactionSpoken || reactionCns || reactionModel || reactionVision,
  );
  const isFallbackModel = /fallback|timeout|offline/i.test(reactionModel);

  const handleEnterClick = () => {
    if (typeof window !== 'undefined' && window.parent && window.parent !== window) {
      try {
        window.parent.postMessage(
          {
            type: 'aither:enter-darkmatter',
            entityType: AITHER_GEO_PIN_ENTITY_TYPE,
            id: pin.id,
            twin: pin.handle,
            name: pin.name,
            kind: pin.kind,
            lat: pin.lat,
            lng: pin.lng,
            city: pin.city,
            district: pin.district,
            mood: pin.mood,
            elevation_m: pin.elevation_m ?? null,
            slope_deg: pin.slope_deg ?? null,
            url: darkmatterUrl,
          },
          '*',
        );
      } catch {
        /* ignore postMessage restriction */
      }
    }
    onEnterDarkMatter?.(pin, darkmatterUrl);
  };

  return (
    <div
      data-testid="aither-geo-pin-popup"
      className="map-popup bg-[#07080B] text-[#E5E7EB] min-w-[280px] max-w-[332px] font-mono"
      style={{ border: `1px solid ${accent}66`, boxShadow: '0 14px 36px rgba(0,0,0,0.85)' }}
    >
      {/* Header */}
      <div
        className="flex items-start gap-2.5 border-b pb-2 mb-2"
        style={{ borderColor: `${accent}33` }}
      >
        <div
          className="shrink-0 flex items-center justify-center font-bold text-xs"
          style={{
            width: 32,
            height: 32,
            borderRadius: isSpace ? '6px' : '9999px',
            backgroundColor: '#0C0E13',
            border: `1.5px solid ${accent}`,
            color: '#F8FAFC',
          }}
        >
          {monogram}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="text-[12px] font-bold tracking-wider truncate" style={{ color: accent }}>
              {sanitizeAitherText(pin.name, 48)}
            </span>
            <span
              className="px-1 py-[1px] rounded text-[8px] font-bold tracking-widest uppercase"
              style={{
                backgroundColor: `${accent}22`,
                border: `1px solid ${accent}55`,
                color: accent,
              }}
            >
              {isSpace ? 'SPACE' : 'TWIN'}
            </span>
            {!isSpace &&
              (canControlThisTwin ? (
                <span
                  data-testid="aither-owner-badge"
                  className="px-1 py-[1px] rounded text-[7.5px] font-bold tracking-wider uppercase bg-amber-500/20 border border-amber-400/55 text-amber-200 shrink-0"
                >
                  {isConstellationOwner ? '👑 OWNER' : '✓ YOUR TWIN'}
                </span>
              ) : (
                <span
                  data-testid="aither-live-watch-badge"
                  className="px-1 py-[1px] rounded text-[7.5px] font-bold tracking-wider uppercase bg-cyan-500/15 border border-cyan-400/40 text-cyan-200 shrink-0"
                >
                  👁 LIVE WATCH
                </span>
              ))}
          </div>
          <div className="text-[10px] text-zinc-400 flex items-center gap-1.5 mt-0.5">
            <span>@{pin.handle}</span>
            <span>·</span>
            <span className="inline-flex items-center gap-1 text-zinc-200">
              <span
                className="inline-block w-1.5 h-1.5 rounded-full"
                style={{ backgroundColor: moodDot }}
              />
              {pin.action || pin.mood}
            </span>
            {streamStatus === 'live' && (
              <span className="ml-auto text-[8px] tracking-widest text-emerald-400 uppercase">
                LIVE
              </span>
            )}
          </div>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close pin popup"
            className="ml-1 text-zinc-400 hover:text-white shrink-0 px-1"
          >
            ✕
          </button>
        )}
      </div>

      {/* Live Situated Mind & CNS Neurochemistry (from twin.reaction SSE) */}
      {hasReactionCard ? (
        <div
          data-testid="aither-reaction-panel"
          className="mb-2 rounded bg-[#0C0E13] border px-2 py-1.5 space-y-1.5"
          style={{ borderColor: `${accent}44` }}
        >
          <div className="flex items-center justify-between gap-1.5">
            <span className="inline-flex items-center gap-1 text-[8.5px] font-bold tracking-[0.14em] uppercase text-cyan-300">
              <Brain size={10} />
              <span>LIVE MIND</span>
              {reactionExpression && (
                <span className="px-1 py-[0.5px] rounded bg-white/[0.06] text-zinc-200 font-normal">
                  {reactionExpression}
                </span>
              )}
            </span>
            <div className="flex items-center gap-1 min-w-0">
              {recalledCount > 0 && (
                <span className="px-1 py-[0.5px] rounded bg-indigo-500/20 border border-indigo-400/40 text-[8px] text-indigo-200 shrink-0">
                  {recalledCount} mem
                </span>
              )}
              {reactionModel && (
                <span
                  data-testid="aither-reaction-model"
                  title={`Model: ${reactionModel}`}
                  className={`px-1 py-[0.5px] rounded text-[8px] truncate max-w-[125px] border ${
                    isFallbackModel
                      ? 'bg-amber-500/15 border-amber-500/40 text-amber-200'
                      : 'bg-emerald-500/15 border-emerald-500/40 text-emerald-200'
                  }`}
                >
                  {reactionModel}
                </span>
              )}
            </div>
          </div>

          {reactionSpoken && (
            <p className="text-[11px] leading-snug text-white font-sans">
              “{reactionSpoken}”
            </p>
          )}
          {reactionThought && reactionThought !== reactionSpoken && (
            <p className="text-[10px] leading-snug text-zinc-300 font-sans italic">
              {reactionThought}
            </p>
          )}
          {reactionVision && (
            <div
              data-testid="aither-reaction-vision"
              className="flex items-start gap-1 text-[9.5px] leading-snug text-cyan-200/90 bg-[#07080B]/80 border border-cyan-500/20 rounded px-1.5 py-1 font-sans"
            >
              <Eye size={10} className="text-cyan-400 shrink-0 mt-0.5" />
              <span className="min-w-0">
                {reactionVision}
                {reactionVisionModel ? (
                  <span className="ml-1 font-mono text-[8px] text-cyan-400/75">
                    [{reactionVisionModel}]
                  </span>
                ) : null}
              </span>
            </div>
          )}

          {reactionCns && (
            <div data-testid="aither-cns-pills" className="grid grid-cols-3 gap-1 pt-0.5">
              {(
                [
                  ['Curiosity', reactionCns.curiosity, '#22d3ee'],
                  ['Awe', reactionCns.awe, '#a78bfa'],
                  ['Caution', reactionCns.caution, '#f59e0b'],
                ] as const
              ).map(([label, val, color]) => {
                const pct = Math.round(Math.max(0, Math.min(1, val)) * 100);
                return (
                  <div
                    key={label}
                    className="rounded bg-[#07080B] border border-white/[0.08] px-1.5 py-1"
                  >
                    <div className="flex items-center justify-between text-[8px] uppercase tracking-wider">
                      <span className="text-zinc-400">{label}</span>
                      <span className="text-zinc-100 tabular-nums font-bold">{pct}%</span>
                    </div>
                    <div className="mt-1 h-[3px] w-full rounded-full bg-white/[0.08] overflow-hidden">
                      <div
                        className="h-full rounded-full transition-all duration-300"
                        style={{ width: `${pct}%`, backgroundColor: color }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        pin.status_line && (
          <p className="text-[11px] leading-snug text-zinc-200 mb-2 font-sans">
            {pin.status_line}
          </p>
        )
      )}

      <div className="grid grid-cols-2 gap-x-2 gap-y-1 text-[10px] text-zinc-400 bg-[#0C0E13] border border-white/[0.08] rounded px-2 py-1.5 mb-2">
        <div>
          <span className="text-zinc-500 uppercase text-[8px] block">ANCHOR</span>
          <span className="text-zinc-200 truncate block">{pin.city || 'Earth Drop'}</span>
        </div>
        <div>
          <span className="text-zinc-500 uppercase text-[8px] block">DISTRICT</span>
          <span className="uppercase font-semibold" style={{ color: accent }}>
            {pin.district}
            {pin.district_alert !== 'nominal' ? ` · ${pin.district_alert}` : ''}
          </span>
        </div>
        <div>
          <span className="text-zinc-500 uppercase text-[8px] block">COORDS</span>
          <span className="text-zinc-300 tabular-nums">
            {pin.lat.toFixed(4)}, {pin.lng.toFixed(4)}
          </span>
        </div>
        <div>
          <span className="text-zinc-500 uppercase text-[8px] block">TERRAIN / MOTION</span>
          <span className="text-zinc-300 tabular-nums truncate block">
            {pin.elevation_m != null
              ? `${Math.round(pin.elevation_m)}m${pin.slope_deg != null ? ` · ${pin.slope_deg.toFixed(1)}°` : ''}`
              : `${pin.form} · ${pin.stage}`}
          </span>
        </div>
      </div>

      {/* Follow Twin + Heading/Trail bar */}
      {!isSpace && onToggleFollow && (
        <div className="flex items-center justify-between gap-2 mb-2">
          <button
            type="button"
            data-testid="follow-twin-btn"
            onClick={() => onToggleFollow(pin.handle)}
            className={`flex-1 flex items-center justify-center gap-1.5 px-2 py-1 rounded text-[9.5px] font-bold tracking-wider uppercase transition-colors border ${
              following
                ? 'border-cyan-400/80 bg-cyan-950/70 text-cyan-100'
                : 'border-white/[0.12] bg-[#0C0E13] text-zinc-300 hover:border-cyan-500/50 hover:text-white'
            }`}
          >
            <Crosshair size={10} className={following ? 'text-cyan-300' : 'text-zinc-400'} />
            <span>{following ? 'Following Twin (Lock ON)' : 'Follow Twin'}</span>
          </button>
          {pin.heading != null && (
            <span className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#0C0E13] border border-white/[0.08] text-[9.5px] text-zinc-300 tabular-nums">
              <Mountain size={10} style={{ color: accent }} />
              {Math.round(pin.heading)}°
              {pin.speed != null && pin.speed > 0 ? ` · ${pin.speed.toFixed(1)}m/s` : ''}
            </span>
          )}
        </div>
      )}

      {/* Active Command Mission + Owner-Only Command Input + Read-Only Spectator Notice */}
      {!isSpace && (
        <div className="mb-2 space-y-1.5">
          {pin.active_command && (
            <div
              data-testid="aither-active-command"
              className="flex items-center justify-between gap-1.5 px-2 py-1 rounded bg-amber-500/12 border border-amber-400/45 text-[9.5px] text-amber-100"
            >
              <span className="inline-flex items-center gap-1.5 min-w-0">
                <Flag size={10} className="text-amber-300 shrink-0" />
                <span className="truncate font-semibold">
                  Mission: {pin.active_command.target_label || pin.active_command.instruction}
                </span>
              </span>
              {canControlThisTwin && (
                <button
                  type="button"
                  data-testid="aither-command-cancel"
                  disabled={commandCancelling}
                  onClick={() => void handleCommandCancel()}
                  title="Cancel active mission"
                  className="shrink-0 inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-red-500/20 hover:bg-red-500/35 border border-red-400/50 text-[8.5px] font-bold uppercase tracking-wider text-red-200 cursor-pointer disabled:opacity-40"
                >
                  <X size={9} />
                  Cancel
                </button>
              )}
            </div>
          )}

          {canControlThisTwin ? (
            <>
              <form
                data-testid="aither-command-form"
                onSubmit={(ev) => void handleCommandSubmit(ev)}
                className="flex items-center gap-1"
              >
                <input
                  type="text"
                  data-testid="aither-command-input"
                  value={commandInput}
                  onChange={(e) => setCommandInput(e.target.value)}
                  placeholder={`Command @${pin.handle}… (Walk to Golden Gate Bridge)`}
                  maxLength={180}
                  disabled={commandSending}
                  className="flex-1 min-w-0 px-2 py-1 rounded bg-[#0C0E13] border border-white/[0.14] focus:border-cyan-400/70 focus:outline-none text-[10px] text-zinc-100 placeholder:text-zinc-500 font-sans"
                />
                <button
                  type="submit"
                  data-testid="aither-command-submit"
                  disabled={commandSending || !commandInput.trim()}
                  title={`Send command to @${pin.handle}`}
                  className="shrink-0 inline-flex items-center justify-center px-2 py-1 rounded bg-cyan-500/20 hover:bg-cyan-500/35 border border-cyan-400/50 text-cyan-100 text-[9.5px] font-bold uppercase tracking-wider disabled:opacity-40 cursor-pointer"
                >
                  <Send size={10} />
                </button>
              </form>
              {commandFeedback && (
                <div
                  data-testid="aither-command-feedback"
                  className={`text-[9px] truncate px-0.5 ${
                    commandFeedback.isError ? 'text-rose-300' : 'text-amber-200/90'
                  }`}
                >
                  {commandFeedback.text}
                </div>
              )}
            </>
          ) : (
            <div
              data-testid="aither-spectator-notice"
              className="flex items-center justify-between gap-2 px-2 py-1 rounded bg-[#0C0E13] border border-white/[0.08] text-[9px] text-zinc-400"
            >
              {exploreSession.authenticated ? (
                <span className="truncate">
                  Watching <strong className="text-zinc-200">@{pin.handle}</strong> (Owner-Controlled)
                </span>
              ) : (
                <>
                  <span className="truncate">Owner-controlled · Live Watch</span>
                  <a
                    href={exploreSession.loginUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-testid="aither-spectator-login-link"
                    className="shrink-0 text-cyan-300 hover:text-cyan-100 underline underline-offset-2"
                  >
                    Sign in via Aionyn / Aitherium
                  </a>
                </>
              )}
            </div>
          )}

          {pin.command_history && pin.command_history.length > 0 && (
            <div
              data-testid="aither-command-history"
              className="rounded bg-[#0C0E13] border border-white/[0.08] px-2 py-1 space-y-0.5"
            >
              <div className="flex items-center gap-1 text-[8px] uppercase tracking-wider text-zinc-500">
                <History size={9} />
                <span>Recent Commands</span>
              </div>
              {pin.command_history.slice(0, 3).map((item) => (
                <div
                  key={item.command_id}
                  className="flex items-center justify-between gap-1.5 text-[9px] text-zinc-300"
                >
                  <span className="truncate">{item.target_label || item.instruction}</span>
                  <span
                    className={`shrink-0 text-[8px] uppercase ${
                      item.status === 'arrived'
                        ? 'text-emerald-400'
                        : item.status === 'cancelled'
                          ? 'text-zinc-500'
                          : 'text-amber-300'
                    }`}
                  >
                    {item.status || 'active'}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Nearest Live ShadowBroker CCTV Preview (30s auto-refresh) OR Nearby Named Landmarks Fallback */}
      {primaryCctv ? (
        <div
          data-testid="aither-nearby-cctv"
          className="mb-2 rounded overflow-hidden bg-[#0C0E13] border border-white/[0.12]"
        >
          <div className="flex items-center justify-between gap-1.5 px-2 py-1 border-b border-white/[0.08] text-[8.5px] uppercase tracking-wider">
            <span className="inline-flex items-center gap-1 text-emerald-300 font-bold truncate">
              <Camera size={10} className="shrink-0" />
              <span className="truncate">{primaryCctv.title}</span>
            </span>
            <span className="text-zinc-400 shrink-0 tabular-nums">
              {primaryCctv.distance_km != null ? `${primaryCctv.distance_km.toFixed(1)}km · ` : ''}
              LIVE 30s
            </span>
          </div>
          {!cctvImgFailed ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={primaryCctvSrc}
              alt={primaryCctv.title}
              loading="lazy"
              onError={() => setCctvImgFailed(true)}
              className="w-full h-[86px] object-cover bg-black block"
            />
          ) : (
            <div className="px-2 py-2 text-[9px] text-zinc-400">
              Live CCTV feed standby{primaryCctv.source_agency ? ` · ${primaryCctv.source_agency}` : ''}
            </div>
          )}
        </div>
      ) : visiblePois.length > 0 ? (
        <div
          data-testid="aither-nearby-pois"
          className="mb-2 rounded bg-[#0C0E13] border border-white/[0.1] px-2 py-1.5"
        >
          <div className="flex items-center gap-1 text-[8px] font-bold uppercase tracking-[0.14em] text-zinc-400 mb-1">
            <MapPin size={9} className="text-cyan-400 shrink-0" />
            <span>NEARBY LANDMARKS & STREETS</span>
          </div>
          <div className="flex flex-wrap gap-1">
            {visiblePois.slice(0, 4).map((poi) => (
              <span
                key={`${poi.name}-${poi.distance_km ?? ''}`}
                className="px-1.5 py-0.5 rounded bg-[#07080B] border border-white/[0.08] text-[9px] text-zinc-200 truncate max-w-[140px]"
              >
                {poi.name}
                {poi.distance_km != null ? ` · ${poi.distance_km.toFixed(1)}km` : ''}
              </span>
            ))}
          </div>
        </div>
      ) : null}

      {/* Primary CTAs: Enter Real DarkMatter 3D Terrain + Inline 3D Cam PiP */}
      <div className="flex items-center gap-1.5 mb-2">
        <a
          href={darkmatterUrl}
          data-testid="enter-darkmatter-btn"
          onClick={handleEnterClick}
          className="flex-1 flex items-center justify-center gap-1.5 px-2.5 py-2 rounded text-[9.5px] font-bold tracking-[0.11em] uppercase transition-colors"
          style={{
            backgroundColor: `${accent}24`,
            border: `1px solid ${accent}99`,
            color: '#F8FAFC',
          }}
        >
          <Sparkles size={12} style={{ color: accent }} />
          <span className="truncate">Enter Real 3D Terrain (DarkMatter)</span>
        </a>
        {!isSpace && onOpenPip && (
          <button
            type="button"
            data-testid="open-darkmatter-pip-btn"
            onClick={() => onOpenPip(pin)}
            title="Toggle inline live 3D Agent Cam PiP inside ShadowBroker Earth"
            className={`shrink-0 inline-flex items-center gap-1 px-2 py-2 rounded text-[9px] font-bold tracking-wider uppercase border transition-colors cursor-pointer ${
              pipOpen
                ? 'bg-cyan-500/25 border-cyan-400 text-cyan-100'
                : 'bg-[#0C0E13] border-white/[0.16] text-zinc-200 hover:border-cyan-400/60 hover:text-cyan-100'
            }`}
          >
            <PictureInPicture2 size={11} />
            <span>3D PiP</span>
          </button>
        )}
      </div>

      {/* Secondary doors: AitherSpace + Relay */}
      <div className="grid grid-cols-2 gap-1.5">
        <a
          href={spaceUrl}
          target="_blank"
          rel="noopener noreferrer"
          data-testid="open-space-link"
          className="flex items-center justify-center gap-1 px-2 py-1.5 rounded bg-[#0C0E13] border border-white/[0.12] hover:border-cyan-500/60 text-[10px] text-zinc-200 hover:text-white transition-colors"
        >
          <Compass size={11} className="text-cyan-400 shrink-0" />
          <span className="truncate">AitherSpace</span>
          <ExternalLink size={9} className="text-zinc-500 shrink-0" />
        </a>
        <a
          href={relayUrl}
          target="_blank"
          rel="noopener noreferrer"
          data-testid="open-relay-link"
          className="flex items-center justify-center gap-1 px-2 py-1.5 rounded bg-[#0C0E13] border border-white/[0.12] hover:border-emerald-500/60 text-[10px] text-zinc-200 hover:text-white transition-colors"
        >
          <MessageSquare size={11} className="text-emerald-400 shrink-0" />
          <span className="truncate">{pin.relay_channel}</span>
          <ExternalLink size={9} className="text-zinc-500 shrink-0" />
        </a>
      </div>
    </div>
  );
}
