'use client';

/**
 * Public MapLibre layer (`aither_netindex`) rendering geo-located AitherNet Index
 * records (`world`, `gate`, `space`, `room`, `node`) from `index.aitherium.com`
 * via `/api/netindex/geojson`.
 */

import React from 'react';
import { Layer, Marker, Source } from 'react-map-gl/maplibre';
import { Compass, ExternalLink, Globe, ShieldCheck, X } from 'lucide-react';
import type { NetIndexPin } from '@/lib/netIndex';
import type { NetIndexPinsState } from '@/components/map/hooks/useNetIndexPins';

export const NETINDEX_LAYER_ID = 'aither-netindex-layer';

export function netIndexInteractiveIds(state: NetIndexPinsState, visible: boolean): string[] {
  return visible && state.pins.length > 0 ? [NETINDEX_LAYER_ID] : [];
}

function trustAccent(trust: string): string {
  const t = trust.toLowerCase();
  if (t === 'verified') return '#10b981';
  if (t === 'vouched') return '#38bdf8';
  if (t === 'checked') return '#60a5fa';
  return '#a1a1aa';
}

export interface NetIndexLayerProps {
  state: NetIndexPinsState;
  visible: boolean;
  selectedPinId?: string | null;
  onSelectPin: (pin: NetIndexPin) => void;
}

export default function NetIndexLayer({
  state,
  visible,
  selectedPinId,
  onSelectPin,
}: NetIndexLayerProps) {
  if (!visible || state.pins.length === 0) return null;

  return (
    <>
      <Source id="aither-netindex-source" type="geojson" data={state.geojson}>
        <Layer
          id="aither-netindex-halo"
          type="circle"
          paint={{
            'circle-color': '#38bdf8',
            'circle-radius': 15,
            'circle-opacity': 0.22,
            'circle-blur': 0.5,
          }}
        />
        <Layer
          id={NETINDEX_LAYER_ID}
          type="circle"
          paint={{
            'circle-color': '#07080B',
            'circle-radius': 11,
            'circle-opacity': 0.01,
          }}
        />
      </Source>

      {state.pins.map((pin) => {
        const accent = trustAccent(pin.trust);
        const isSelected = selectedPinId === pin.id;
        return (
          <Marker
            key={pin.id}
            longitude={pin.lng}
            latitude={pin.lat}
            anchor="center"
            style={{ zIndex: isSelected ? 124 : 104 }}
            onClick={(e) => {
              e.originalEvent.stopPropagation();
              onSelectPin(pin);
            }}
          >
            <button
              type="button"
              data-testid={`netindex-pin-${pin.id}`}
              aria-label={`${pin.title} (${pin.kind})`}
              className="group relative flex flex-col items-center cursor-pointer focus:outline-none select-none"
            >
              <span
                className="flex items-center justify-center rounded-md transition-transform duration-150 group-hover:scale-110"
                style={{
                  width: isSelected ? 32 : 26,
                  height: isSelected ? 32 : 26,
                  backgroundColor: '#07080B',
                  border: `${isSelected ? 2 : 1.5}px solid ${accent}`,
                  boxShadow: `0 0 12px ${accent}66, 0 2px 6px rgba(0,0,0,0.85)`,
                  color: accent,
                }}
              >
                <Compass size={13} />
              </span>
              <span
                className="mt-1 px-1.5 py-[1px] rounded font-mono text-[8.5px] font-bold tracking-wider whitespace-nowrap leading-tight"
                style={{
                  backgroundColor: 'rgba(7, 8, 11, 0.92)',
                  border: `1px solid ${accent}88`,
                  color: '#F8FAFC',
                }}
              >
                {pin.kind.toUpperCase()} · {pin.title}
              </span>
            </button>
          </Marker>
        );
      })}
    </>
  );
}

export function NetIndexPinPopupBody({
  pin,
  onClose,
}: {
  pin: NetIndexPin;
  onClose?: () => void;
}) {
  const accent = trustAccent(pin.trust);
  return (
    <div className="bg-[#07080B] border border-white/15 rounded-md p-3 text-slate-200 font-mono text-[11px] space-y-2 shadow-2xl">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-[9.5px] tracking-widest uppercase">
            <span style={{ color: accent }} className="font-bold">
              {pin.kind}
            </span>
            <span className="text-slate-600">·</span>
            <span className="inline-flex items-center gap-1 text-slate-400">
              <ShieldCheck size={10} style={{ color: accent }} />
              {pin.trust}
            </span>
          </div>
          <div className="text-[12px] font-semibold text-white mt-0.5 leading-snug">
            {pin.title}
          </div>
          {pin.location_label && (
            <div className="text-[10px] text-slate-400 mt-0.5">{pin.location_label}</div>
          )}
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="text-slate-500 hover:text-white p-0.5"
            aria-label="Close"
          >
            <X size={12} />
          </button>
        )}
      </div>

      {pin.names.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {pin.names.map((n) => (
            <span
              key={n}
              className="px-1.5 py-0.5 rounded bg-cyan-950/60 border border-cyan-800/60 text-cyan-300 text-[10px]"
            >
              {n}
            </span>
          ))}
        </div>
      )}

      {(pin.domain_age_days !== null || pin.threat_level) && (
        <div className="flex flex-wrap gap-2 text-[10px] text-slate-400 border-t border-white/10 pt-1.5">
          {pin.domain_age_days !== null && <span>RDAP {pin.domain_age_days}d</span>}
          {pin.threat_level && <span>THREAT {pin.threat_level}</span>}
          {pin.sanctions_hits !== null && <span>SANCTIONS {pin.sanctions_hits}</span>}
        </div>
      )}

      <div className="flex items-center gap-2 pt-1 border-t border-white/10">
        {pin.url && (
          <a
            href={pin.url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 px-2 py-1 rounded bg-cyan-950/60 border border-cyan-700/60 text-cyan-300 hover:text-white text-[10px]"
          >
            <ExternalLink size={10} />
            OPEN
          </a>
        )}
        <a
          href="https://index.aitherium.com/"
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 px-2 py-1 rounded bg-white/5 border border-white/10 text-slate-300 hover:text-white text-[10px]"
        >
          <Globe size={10} />
          INDEX
        </a>
      </div>
    </div>
  );
}
