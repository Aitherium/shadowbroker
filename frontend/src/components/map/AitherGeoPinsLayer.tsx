'use client';

/**
 * Native Aither Twins & Spaces geospatial layer for ShadowBroker's MapLibre canvas.
 *
 * Renders:
 *  1. WebGL <Source>/<Layer> pulsing district halos & clickable beacon circles
 *     directly inside the MapLibre canvas (`aither-geo-pins-layer`).
 *  2. Crisp native MapLibre <Marker> Twin/Space emblems anchored to real Earth
 *     [lng, lat] with live mood dots and @handle tags.
 *  3. Native MapLibre <Popup> card (`AitherGeoPinPopupBody`) with direct Space link,
 *     Relay link, and "Enter DarkMatter 3D World" button targeting town.aitherium.com.
 */

import React, { useEffect, useState } from 'react';
import { Layer, Marker, Source } from 'react-map-gl/maplibre';
import { Compass, ExternalLink, MessageSquare, Sparkles } from 'lucide-react';
import {
  AITHER_GEO_PIN_ENTITY_TYPE,
  buildDarkMatterWorldUrl,
  buildRelayUrl,
  buildSpaceUrl,
  districtColor,
  moodColor,
  pinMonogram,
  sanitizeAitherText,
  type AitherGeoPin,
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

export interface AitherGeoPinsLayerProps {
  state: AitherGeoPinsState;
  visible: boolean;
  zoom: number;
  selectedPinId?: string | number | null;
  onSelectPin: (pin: AitherGeoPin) => void;
}

export default function AitherGeoPinsLayer({
  state,
  visible,
  zoom,
  selectedPinId,
  onSelectPin,
}: AitherGeoPinsLayerProps) {
  const active = visible && state.pins.length > 0;
  const pulse = useBeaconPulse(active);

  if (!active) return null;

  const showHandlePill = zoom >= 2.2;

  return (
    <>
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

      {/* Native MapLibre <Marker> Twin & Space avatar/mood emblems */}
      {state.pins.map((pin) => {
        const accent = districtColor(pin.district);
        const moodDot = moodColor(pin.mood);
        const isSelected = selectedPinId === pin.id;
        const isSpace = pin.kind === 'space';
        const monogram = pinMonogram(pin);

        return (
          <Marker
            key={pin.id}
            longitude={pin.lng}
            latitude={pin.lat}
            anchor="center"
            style={{ zIndex: isSelected ? 120 : isSpace ? 96 : 100 }}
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
              {/* Emblem crest */}
              <span
                className="relative flex items-center justify-center font-mono font-bold transition-transform duration-150 group-hover:scale-110"
                style={{
                  width: isSelected ? 34 : 28,
                  height: isSelected ? 34 : 28,
                  borderRadius: isSpace ? '7px' : '9999px',
                  transform: isSpace ? 'rotate(45deg)' : undefined,
                  backgroundColor: '#07080B',
                  border: `${isSelected ? 2 : 1.5}px solid ${accent}`,
                  boxShadow: isSelected
                    ? `0 0 18px ${accent}aa, 0 0 0 3px ${accent}33`
                    : `0 0 12px ${accent}55, 0 2px 6px rgba(0,0,0,0.85)`,
                  color: '#F8FAFC',
                  fontSize: isSelected ? '11px' : '10px',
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

              {/* Compact @handle label pill */}
              {(showHandlePill || isSelected) && (
                <span
                  className="mt-1 px-1.5 py-[1px] rounded font-mono text-[9px] font-semibold tracking-wider whitespace-nowrap leading-tight transition-colors"
                  style={{
                    backgroundColor: isSelected ? 'rgba(12, 14, 19, 0.96)' : 'rgba(7, 8, 11, 0.86)',
                    border: `1px solid ${isSelected ? accent : 'rgba(255,255,255,0.14)'}`,
                    color: isSelected ? '#FFFFFF' : '#E2E8F0',
                    textShadow: '0 1px 2px rgba(0,0,0,0.9)',
                  }}
                >
                  @{pin.handle}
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
  onClose?: () => void;
  onEnterDarkMatter?: (pin: AitherGeoPin, url: string) => void;
}

export function AitherGeoPinPopupBody({
  pin,
  streamStatus,
  onClose,
  onEnterDarkMatter,
}: AitherGeoPinPopupBodyProps) {
  const accent = districtColor(pin.district);
  const moodDot = moodColor(pin.mood);
  const returnOrigin = typeof window !== 'undefined' ? window.location.origin : undefined;
  const darkmatterUrl = buildDarkMatterWorldUrl(pin, { returnOrigin });
  const spaceUrl = buildSpaceUrl(pin);
  const relayUrl = buildRelayUrl(pin);
  const monogram = pinMonogram(pin);
  const isSpace = pin.kind === 'space';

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
      className="map-popup bg-[#07080B] text-[#E5E7EB] min-w-[270px] max-w-[320px] font-mono"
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
          </div>
          <div className="text-[10px] text-zinc-400 flex items-center gap-1.5 mt-0.5">
            <span>@{pin.handle}</span>
            <span>·</span>
            <span className="inline-flex items-center gap-1 text-zinc-200">
              <span
                className="inline-block w-1.5 h-1.5 rounded-full"
                style={{ backgroundColor: moodDot }}
              />
              {pin.mood}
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

      {/* Location & status */}
      {pin.status_line && (
        <p className="text-[11px] leading-snug text-zinc-200 mb-2 font-sans">
          {pin.status_line}
        </p>
      )}

      <div className="grid grid-cols-2 gap-x-2 gap-y-1 text-[10px] text-zinc-400 bg-[#0C0E13] border border-white/[0.08] rounded px-2 py-1.5 mb-2.5">
        <div>
          <span className="text-zinc-500 uppercase text-[8px] block">ANCHOR</span>
          <span className="text-zinc-200 truncate block">{pin.city || 'Earth Hub'}</span>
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
            {pin.lat.toFixed(3)}, {pin.lng.toFixed(3)}
          </span>
        </div>
        <div>
          <span className="text-zinc-500 uppercase text-[8px] block">FORM / STAGE</span>
          <span className="text-zinc-300 truncate block">
            {pin.form} · {pin.stage}
          </span>
        </div>
      </div>

      {/* Primary CTA: Enter Real DarkMatter 3D World */}
      <a
        href={darkmatterUrl}
        data-testid="enter-darkmatter-btn"
        onClick={handleEnterClick}
        className="w-full flex items-center justify-center gap-1.5 px-3 py-2 rounded text-[10px] font-bold tracking-[0.14em] uppercase transition-colors mb-2"
        style={{
          backgroundColor: `${accent}24`,
          border: `1px solid ${accent}99`,
          color: '#F8FAFC',
        }}
      >
        <Sparkles size={12} style={{ color: accent }} />
        <span>Enter DarkMatter 3D World</span>
      </a>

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
