'use client';

/**
 * Authenticated owner-only MapLibre layer (`aither_owner_private_worlds`) for
 * Private Workspaces (`🔒 Private`), Family Spaces (`🏡 Family`), and Hearth twins.
 *
 * Hard CP002 invariant: renders NOTHING unless `visible && state.authenticated && state.pins.length > 0`.
 */

import React from 'react';
import { Layer, Marker, Source } from 'react-map-gl/maplibre';
import { Compass, ExternalLink, Home, Lock, MessageSquare, PictureInPicture2, ShieldCheck, Wifi } from 'lucide-react';
import { AITHER_APP_ORIGIN } from '@/lib/aitherGeoPins';
import { buildHearth3DUrl, type HearthSpatialSummary } from '@/lib/aitherHearth';
import type { OwnerPrivatePin } from '@/lib/aitherWorlds';
import type { OwnerPrivateWorldsState } from '@/components/map/hooks/useOwnerPrivateWorlds';

export const OWNER_PRIVATE_WORLDS_LAYER_ID = 'aither-owner-private-worlds-layer';

export function ownerPrivateWorldsInteractiveIds(
  state: OwnerPrivateWorldsState,
  visible: boolean,
): string[] {
  return visible && state.authenticated && state.pins.length > 0
    ? [OWNER_PRIVATE_WORLDS_LAYER_ID]
    : [];
}

function pinAccent(kind: OwnerPrivatePin['kind']): string {
  if (kind === 'family') return '#f59e0b';
  if (kind === 'hearth_twin') return '#e879f9';
  return '#8b5cf6';
}

function pinBadge(kind: OwnerPrivatePin['kind']): string {
  if (kind === 'family') return '🏡 Family';
  if (kind === 'hearth_twin') return '🔒 Hearth';
  return '🔒 Private';
}

export interface OwnerPrivateWorldsLayerProps {
  state: OwnerPrivateWorldsState;
  visible: boolean;
  selectedPinId?: string | null;
  onSelectPin: (pin: OwnerPrivatePin) => void;
}

export default function OwnerPrivateWorldsLayer({
  state,
  visible,
  selectedPinId,
  onSelectPin,
}: OwnerPrivateWorldsLayerProps) {
  if (!visible || !state.authenticated || state.pins.length === 0) return null;

  return (
    <>
      <Source id="aither-owner-private-worlds-source" type="geojson" data={state.geojson}>
        <Layer
          id="aither-owner-private-worlds-halo"
          type="circle"
          paint={{
            'circle-color': [
              'match',
              ['get', 'kind'],
              'family',
              '#f59e0b',
              'hearth_twin',
              '#e879f9',
              '#8b5cf6',
            ],
            'circle-radius': 16,
            'circle-opacity': 0.24,
            'circle-blur': 0.5,
          }}
        />
        <Layer
          id={OWNER_PRIVATE_WORLDS_LAYER_ID}
          type="circle"
          paint={{
            'circle-color': '#07080B',
            'circle-radius': 12,
            'circle-opacity': 0.01,
          }}
        />
      </Source>

      {state.pins.map((pin) => {
        const accent = pinAccent(pin.kind);
        const isSelected = selectedPinId === pin.id;
        const badge = pinBadge(pin.kind);

        return (
          <Marker
            key={pin.id}
            longitude={pin.lng}
            latitude={pin.lat}
            anchor="center"
            style={{ zIndex: isSelected ? 128 : 108 }}
            onClick={(e) => {
              e.originalEvent.stopPropagation();
              onSelectPin(pin);
            }}
          >
            <button
              type="button"
              data-testid={`owner-private-pin-${pin.slug}`}
              aria-label={`${pin.name} (${badge})`}
              className="group relative flex flex-col items-center cursor-pointer focus:outline-none select-none"
            >
              <span
                className="flex items-center justify-center rounded-md transition-transform duration-150 group-hover:scale-110"
                style={{
                  width: isSelected ? 34 : 28,
                  height: isSelected ? 34 : 28,
                  backgroundColor: '#07080B',
                  border: `${isSelected ? 2 : 1.5}px solid ${accent}`,
                  boxShadow: `0 0 14px ${accent}77, 0 2px 6px rgba(0,0,0,0.85)`,
                  color: accent,
                }}
              >
                {pin.kind === 'family' ? <Home size={14} /> : <Lock size={13} />}
              </span>
              <span
                className="mt-1 px-1.5 py-[1px] rounded font-mono text-[8.5px] font-bold tracking-wider whitespace-nowrap leading-tight"
                style={{
                  backgroundColor: 'rgba(7, 8, 11, 0.92)',
                  border: `1px solid ${accent}88`,
                  color: '#F8FAFC',
                }}
              >
                {badge} · {pin.name}
              </span>
            </button>
          </Marker>
        );
      })}
    </>
  );
}

export interface OwnerPrivateWorldPopupBodyProps {
  pin: OwnerPrivatePin;
  hearthSummary?: HearthSpatialSummary | null;
  onOpenHearthPip?: () => void;
  onClose?: () => void;
}

export function OwnerPrivateWorldPopupBody({
  pin,
  hearthSummary,
  onOpenHearthPip,
  onClose,
}: OwnerPrivateWorldPopupBodyProps) {
  const accent = pinAccent(pin.kind);
  const badge = pinBadge(pin.kind);
  const relayUrl = `${AITHER_APP_ORIGIN}/relay?channel=${encodeURIComponent(pin.relay_channel)}`;
  const isHearthPin = pin.kind === 'family' || pin.kind === 'hearth_twin';
  const hearth3dUrl = buildHearth3DUrl({
    returnOrigin: typeof window !== 'undefined' ? window.location.origin : undefined,
  });

  return (
    <div
      data-testid="owner-private-world-popup"
      className="map-popup bg-[#07080B] text-[#E5E7EB] min-w-[270px] max-w-[320px] font-mono"
      style={{ border: `1px solid ${accent}77`, boxShadow: '0 14px 36px rgba(0,0,0,0.88)' }}
    >
      <div
        className="flex items-start justify-between gap-2 border-b pb-2 mb-2"
        style={{ borderColor: `${accent}33` }}
      >
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="text-[12px] font-bold truncate" style={{ color: accent }}>
              {pin.name}
            </span>
            <span
              className="px-1.5 py-[1px] rounded text-[8px] font-bold tracking-widest uppercase shrink-0"
              style={{
                backgroundColor: `${accent}22`,
                border: `1px solid ${accent}66`,
                color: accent,
              }}
            >
              {badge}
            </span>
          </div>
          <div className="text-[9.5px] text-zinc-400 flex items-center gap-1 mt-0.5">
            <ShieldCheck size={10} className="text-emerald-400 shrink-0" />
            <span>Owner-only · Never listed publicly</span>
          </div>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close private world popup"
            className="text-zinc-400 hover:text-white px-1 cursor-pointer"
          >
            ✕
          </button>
        )}
      </div>

      {pin.description && (
        <p className="text-[11px] leading-snug text-zinc-200 mb-2 font-sans">{pin.description}</p>
      )}

      <div className="grid grid-cols-2 gap-2 text-[10px] bg-[#0C0E13] border border-white/[0.08] rounded px-2 py-1.5 mb-2">
        <div>
          <span className="text-zinc-500 uppercase text-[8px] block">LOCATION</span>
          <span className="text-zinc-200 truncate block">{pin.location_label}</span>
        </div>
        <div>
          <span className="text-zinc-500 uppercase text-[8px] block">COORDS</span>
          <span className="text-zinc-300 tabular-nums">
            {pin.lat.toFixed(4)}, {pin.lng.toFixed(4)}
          </span>
        </div>
      </div>

      {/* Owner-Only Aither Hearth 3D Spatial & Wi-Fi Interior Bridge */}
      {isHearthPin && (
        <div
          data-testid="owner-hearth-spatial-card"
          className="mb-2 rounded bg-[#0C0E13] border border-amber-500/35 px-2 py-1.5 space-y-1.5"
        >
          <div className="flex items-center justify-between gap-1.5 text-[8.5px] uppercase tracking-[0.12em]">
            <span className="inline-flex items-center gap-1 font-bold text-amber-300">
              <Wifi size={9} />
              <span>Hearth 3D Spatial</span>
            </span>
            {hearthSummary?.activeRoom && (
              <span className="px-1 py-[0.5px] rounded bg-emerald-500/15 border border-emerald-400/40 text-emerald-200 truncate max-w-[120px]">
                Active: {hearthSummary.activeRoom}
              </span>
            )}
          </div>
          <div className="text-[9.5px] text-zinc-300 tabular-nums">
            {hearthSummary ? (
              <>
                Rooms: <strong>{hearthSummary.roomCount}</strong> · Nest RTT APs:{' '}
                <strong>{hearthSummary.rttAnchorCount}</strong> · Live Devices:{' '}
                <strong>{hearthSummary.liveDeviceCount}</strong>
              </>
            ) : (
              <span className="text-zinc-400">Owner-only 3D home interior &amp; Nest Wi-Fi RTT</span>
            )}
          </div>
          <div className="flex items-center gap-1.5">
            <a
              href={hearth3dUrl}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="enter-hearth-3d-btn"
              className="flex-1 inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/60 text-[9.5px] font-bold tracking-wider uppercase text-amber-100 transition-colors"
            >
              <span>🏠 Enter 3D Hearth</span>
              <ExternalLink size={9} />
            </a>
            {onOpenHearthPip && (
              <button
                type="button"
                data-testid="open-hearth-3d-pip-btn"
                onClick={onOpenHearthPip}
                title="Open docked 3D Hearth Interior PiP inside ShadowBroker Earth"
                className="shrink-0 inline-flex items-center gap-1 px-2 py-1.5 rounded bg-[#07080B] hover:border-amber-400/70 border border-white/[0.16] text-[9px] font-bold tracking-wider uppercase text-zinc-200 hover:text-amber-100 transition-colors cursor-pointer"
              >
                <PictureInPicture2 size={10} />
                <span>3D Hearth PiP</span>
              </button>
            )}
          </div>
        </div>
      )}

      <div className="grid grid-cols-2 gap-1.5">
        <a
          href={pin.space_url}
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center justify-center gap-1 px-2 py-1.5 rounded bg-[#0C0E13] border border-white/[0.12] hover:border-violet-400/60 text-[10px] text-zinc-200 hover:text-white transition-colors"
        >
          <Compass size={11} style={{ color: accent }} />
          <span className="truncate">Open Space</span>
          <ExternalLink size={9} className="text-zinc-500" />
        </a>
        <a
          href={relayUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center justify-center gap-1 px-2 py-1.5 rounded bg-[#0C0E13] border border-white/[0.12] hover:border-emerald-400/60 text-[10px] text-zinc-200 hover:text-white transition-colors"
        >
          <MessageSquare size={11} className="text-emerald-400" />
          <span className="truncate">{pin.relay_channel}</span>
          <ExternalLink size={9} className="text-zinc-500" />
        </a>
      </div>
    </div>
  );
}
