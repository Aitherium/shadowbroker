'use client';

/**
 * Inline live 3D DarkMatter Agent Cam PiP / Split-Pane docked inside ShadowBroker Earth.
 *
 * Embeds `https://town.aitherium.com/?twin=...&lat=...&lng=...&explore=1&embed=1`
 * (authorized by `frame-src https://town.aitherium.com` in `src/proxy.ts` and
 * `frame-ancestors https://shadowbroker.aitherium.com` on `town.aitherium.com`),
 * with strict origin-checked bidirectional `postMessage` sync:
 *   - Outbound -> DarkMatter: `dm:selectTwin`, `dm:setCoords`, `dm:command`
 *   - Inbound  <- DarkMatter: `dm:pose`, `dm:reaction`
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ExternalLink, Home, Maximize2, Minimize2, Sparkles, X } from 'lucide-react';
import {
  buildDarkMatterWorldUrl,
  districtColor,
  type AitherActiveCommand,
  type AitherGeoPin,
} from '@/lib/aitherGeoPins';
import { buildHearth3DUrl, type HearthSpatialSummary } from '@/lib/aitherHearth';

export const DARKMATTER_TOWN_ORIGIN = 'https://town.aitherium.com';

export type DarkMatterInboundMessage =
  | { type: 'dm:pose'; payload: Record<string, unknown> }
  | { type: 'dm:reaction'; payload: Record<string, unknown> };

/** Strictly validate origin + message shape for DarkMatter PiP postMessage events. */
export function parseDarkMatterPipMessage(
  origin: string,
  data: unknown,
): DarkMatterInboundMessage | null {
  if (origin !== DARKMATTER_TOWN_ORIGIN) return null;
  if (!data || typeof data !== 'object') return null;
  const obj = data as Record<string, unknown>;
  if (obj.type === 'dm:pose') {
    return { type: 'dm:pose', payload: obj };
  }
  if (obj.type === 'dm:reaction') {
    return { type: 'dm:reaction', payload: obj };
  }
  return null;
}

export interface DarkMatterPipPanelProps {
  mode?: 'twin' | 'hearth';
  pin?: AitherGeoPin;
  hearthSummary?: HearthSpatialSummary | null;
  lastCommand?: { handle: string; command: AitherActiveCommand; nonce: number } | null;
  onPoseFromPip?: (payload: Record<string, unknown>) => void;
  onReactionFromPip?: (payload: Record<string, unknown>) => void;
  onClose: () => void;
}

export default function DarkMatterPipPanel({
  mode = 'twin',
  pin,
  hearthSummary,
  lastCommand,
  onPoseFromPip,
  onReactionFromPip,
  onClose,
}: DarkMatterPipPanelProps) {
  const isHearth = mode === 'hearth' || !pin;
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const [expanded, setExpanded] = useState(false);
  const initialPinRef = useRef(pin);
  const lastTwinRef = useRef(pin?.handle ?? '');
  const lastCoordsRef = useRef(pin ? `${pin.lat.toFixed(4)},${pin.lng.toFixed(4)}` : '');
  const lastCmdNonceRef = useRef<number>(0);

  const accent = isHearth ? '#f59e0b' : districtColor(pin.district);
  const returnOrigin = typeof window !== 'undefined' ? window.location.origin : undefined;

  const initialEmbedUrl = useMemo(
    () =>
      isHearth
        ? buildHearth3DUrl({ embed: true, returnOrigin })
        : buildDarkMatterWorldUrl(initialPinRef.current!, {
            explore: true,
            embed: true,
            returnOrigin,
          }),
    [isHearth, returnOrigin],
  );

  const fullTabUrl = useMemo(
    () =>
      isHearth
        ? buildHearth3DUrl({ returnOrigin })
        : buildDarkMatterWorldUrl(pin!, { explore: true, returnOrigin }),
    [isHearth, pin, returnOrigin],
  );

  // Inbound postMessage bridge (dm:pose / dm:reaction from town.aitherium.com)
  useEffect(() => {
    if (isHearth) return;
    const onMessage = (ev: MessageEvent) => {
      const parsed = parseDarkMatterPipMessage(ev.origin, ev.data);
      if (!parsed) return;
      if (parsed.type === 'dm:pose') {
        onPoseFromPip?.(parsed.payload);
      } else if (parsed.type === 'dm:reaction') {
        onReactionFromPip?.(parsed.payload);
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [isHearth, onPoseFromPip, onReactionFromPip]);

  // Outbound dm:selectTwin / dm:setCoords sync when twin or coordinates change
  useEffect(() => {
    if (isHearth || !pin) return;
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    if (pin.handle !== lastTwinRef.current) {
      lastTwinRef.current = pin.handle;
      lastCoordsRef.current = `${pin.lat.toFixed(4)},${pin.lng.toFixed(4)}`;
      try {
        win.postMessage(
          {
            type: 'dm:selectTwin',
            twin: pin.handle,
            handle: pin.handle,
            lat: pin.lat,
            lng: pin.lng,
            city: pin.city,
            district: pin.district,
          },
          DARKMATTER_TOWN_ORIGIN,
        );
      } catch {
        /* ignore postMessage restriction */
      }
      return;
    }
    const coordKey = `${pin.lat.toFixed(4)},${pin.lng.toFixed(4)}`;
    if (coordKey !== lastCoordsRef.current) {
      lastCoordsRef.current = coordKey;
      try {
        win.postMessage(
          {
            type: 'dm:setCoords',
            handle: pin.handle,
            lat: pin.lat,
            lng: pin.lng,
            city: pin.city,
          },
          DARKMATTER_TOWN_ORIGIN,
        );
      } catch {
        /* ignore postMessage restriction */
      }
    }
  }, [isHearth, pin]);

  // Outbound dm:command sync when user dispatches a mission from ShadowBroker Earth
  useEffect(() => {
    if (isHearth || !pin) return;
    if (!lastCommand || lastCommand.nonce === lastCmdNonceRef.current) return;
    if (lastCommand.handle !== pin.handle) return;
    lastCmdNonceRef.current = lastCommand.nonce;
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    try {
      win.postMessage(
        {
          type: 'dm:command',
          handle: lastCommand.handle,
          command: lastCommand.command,
          instruction: lastCommand.command.instruction,
          target_lat: lastCommand.command.target_lat,
          target_lng: lastCommand.command.target_lng,
          target_label: lastCommand.command.target_label,
        },
        DARKMATTER_TOWN_ORIGIN,
      );
    } catch {
      /* ignore postMessage restriction */
    }
  }, [isHearth, lastCommand, pin]);

  return (
    <div
      data-testid="darkmatter-pip-panel"
      data-pip-mode={isHearth ? 'hearth' : 'twin'}
      className="fixed bottom-16 right-4 z-[8550] flex flex-col rounded-lg overflow-hidden bg-[#07080B]/95 backdrop-blur-md shadow-[0_20px_54px_rgba(0,0,0,0.92)] font-mono transition-all duration-200"
      style={{
        width: expanded ? 'min(52vw, 680px)' : 'min(92vw, 420px)',
        height: expanded ? 'min(62vh, 460px)' : '278px',
        border: `1px solid ${accent}88`,
      }}
    >
      <div
        className="flex items-center justify-between gap-2 px-2.5 py-1.5 bg-[#0C0E13] border-b shrink-0"
        style={{ borderColor: `${accent}33` }}
      >
        <div className="flex items-center gap-1.5 min-w-0">
          {isHearth ? (
            <>
              <Home size={11} style={{ color: accent }} className="shrink-0" />
              <span
                data-testid="hearth-pip-header"
                className="text-[10px] font-bold tracking-[0.14em] uppercase text-amber-200 truncate"
              >
                3D HEARTH · {hearthSummary?.homeName || 'PRIVATE INTERIOR'}
              </span>
              {hearthSummary?.activeRoom && (
                <span className="px-1 py-[0.5px] rounded bg-emerald-500/15 border border-emerald-400/40 text-[8.5px] text-emerald-200 truncate hidden sm:inline">
                  {hearthSummary.activeRoom}
                </span>
              )}
            </>
          ) : (
            <>
              <Sparkles size={11} style={{ color: accent }} className="shrink-0" />
              <span className="text-[10px] font-bold tracking-[0.14em] uppercase text-zinc-100 truncate">
                3D CAM · @{pin.handle}
              </span>
              <span className="text-[9px] text-zinc-400 truncate hidden sm:inline">
                {pin.city || `${pin.lat.toFixed(3)}, ${pin.lng.toFixed(3)}`}
              </span>
            </>
          )}
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <a
            href={fullTabUrl}
            target="_blank"
            rel="noopener noreferrer"
            data-testid="darkmatter-pip-popout"
            title={isHearth ? 'Open full-screen 3D Hearth Interior' : 'Open full-screen DarkMatter 3D World'}
            className="p-1 rounded text-zinc-400 hover:text-cyan-200 hover:bg-white/[0.06] transition-colors"
          >
            <ExternalLink size={11} />
          </a>
          <button
            type="button"
            data-testid="darkmatter-pip-resize"
            onClick={() => setExpanded((v) => !v)}
            title={expanded ? 'Compact PiP' : 'Expand Split-View'}
            className="p-1 rounded text-zinc-400 hover:text-white hover:bg-white/[0.06] transition-colors cursor-pointer"
          >
            {expanded ? <Minimize2 size={11} /> : <Maximize2 size={11} />}
          </button>
          <button
            type="button"
            data-testid="darkmatter-pip-close"
            onClick={onClose}
            aria-label={isHearth ? 'Close 3D Hearth PiP' : 'Close 3D Agent Cam PiP'}
            className="p-1 rounded text-zinc-400 hover:text-white hover:bg-white/[0.06] transition-colors cursor-pointer"
          >
            <X size={12} />
          </button>
        </div>
      </div>

      <iframe
        ref={iframeRef}
        src={initialEmbedUrl}
        title={isHearth ? 'Aither Hearth 3D Interior' : `DarkMatter 3D Agent Cam — @${pin.handle}`}
        allow="autoplay"
        data-testid="darkmatter-pip-iframe"
        className="w-full flex-1 border-0 bg-[#050608]"
      />
    </div>
  );
}
