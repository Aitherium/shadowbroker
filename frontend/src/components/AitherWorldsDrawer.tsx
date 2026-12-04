'use client';

/**
 * Compact Obsidian "My Worlds (Private & Family)" + "Create World" hook for ShadowBroker.
 *
 * Mounts as a quiet single-button chip in the top-left header next to UniverseTravel so
 * the ShadowBroker map stays completely uncluttered until the operator opens it.
 */

import React, { useCallback, useEffect, useState } from 'react';
import {
  Briefcase,
  Check,
  Copy,
  Crosshair,
  ExternalLink,
  Globe,
  Home,
  KeyRound,
  Link2,
  Loader2,
  Lock,
  MapPin,
  MessageSquare,
  PictureInPicture2,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  UserPlus,
  Wifi,
  X,
} from 'lucide-react';
import { AITHER_APP_ORIGIN } from '@/lib/aitherGeoPins';
import {
  AITHER_HEARTH_PROXY_BASE,
  buildHearth3DUrl,
  emitOpenHearthPip,
  extractHearthIotInventory,
  extractHearthSpatialSummary,
  type HearthIotInventory,
  type HearthSpatialSummary,
} from '@/lib/aitherHearth';
import {
  AITHER_IDP_LOGIN_URL,
  emitAitherWorldsRefresh,
  extractAitherWorldInvite,
  extractAitherWorldList,
  isValidWorldSlug,
  normalizeAitherWorldRecord,
  slugifyWorldName,
  type AitherWorldInvite,
  type AitherWorldKind,
  type AitherWorldRecord,
  type AitherWorldVisibility,
} from '@/lib/aitherWorlds';

export type AitherWorldMapPickPurpose = 'create' | 'pin-world' | 'drop-private-twin';

export interface AitherWorldPickedCoords {
  lat: number;
  lng: number;
  purpose: AitherWorldMapPickPurpose;
  slug?: string;
  nonce: number;
}

export interface AitherWorldsDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onFlyTo?: (lat: number, lng: number, zoom?: number) => void;
  showPrivateLayer?: boolean;
  onTogglePrivateLayer?: () => void;
  pickedCoords?: AitherWorldPickedCoords | null;
  onRequestMapPick?: (purpose: AitherWorldMapPickPurpose, slug?: string) => void;
  onClearPickedCoords?: () => void;
  onOpenHearthPip?: (summary: HearthSpatialSummary | null) => void;
}

export function AitherWorldsButton({
  open,
  onClick,
}: {
  open: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      data-testid="aither-worlds-button"
      aria-expanded={open}
      title="My Worlds — Private Workspaces, Family Spaces & Create World"
      className={`pointer-events-auto rounded border px-2 py-0.5 text-[10px] font-mono font-bold tracking-[0.18em] transition-colors flex items-center gap-1 ${
        open
          ? 'border-violet-400/80 bg-violet-950/70 text-violet-200'
          : 'border-violet-800/60 bg-violet-950/40 text-violet-300 hover:border-violet-500/70 hover:text-violet-100'
      }`}
    >
      <Globe size={10} className="shrink-0" />
      <span>WORLDS</span>
    </button>
  );
}

export default function AitherWorldsDrawer({
  open,
  onOpenChange,
  onFlyTo,
  showPrivateLayer,
  onTogglePrivateLayer,
  pickedCoords,
  onRequestMapPick,
  onClearPickedCoords,
  onOpenHearthPip,
}: AitherWorldsDrawerProps) {
  const [worlds, setWorlds] = useState<AitherWorldRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [authenticated, setAuthenticated] = useState(false);
  const [unauthenticated, setUnauthenticated] = useState(false);
  const [hearthSummary, setHearthSummary] = useState<HearthSpatialSummary | null>(null);
  const [iotInventory, setIotInventory] = useState<HearthIotInventory | null>(null);
  const [iotScanning, setIotScanning] = useState(false);
  const [quarantiningId, setQuarantiningId] = useState<string | null>(null);
  const [iotFeedback, setIotFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Inline Create World state
  const [showCreate, setShowCreate] = useState(false);
  const [createKind, setCreateKind] = useState<AitherWorldKind>('workspace');
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [slugTouched, setSlugTouched] = useState(false);
  const [description, setDescription] = useState('');
  const [visibility, setVisibility] = useState<AitherWorldVisibility>('private');
  const [publicListing, setPublicListing] = useState(false);
  const [createLat, setCreateLat] = useState('');
  const [createLng, setCreateLng] = useState('');
  const [createLocLabel, setCreateLocLabel] = useState('');
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  // Drop Private / Hearth Twin inline state
  const [showPrivateDrop, setShowPrivateDrop] = useState(false);
  const [privateTwinHandle, setPrivateTwinHandle] = useState('hearth-scout');
  const [privateTwinLat, setPrivateTwinLat] = useState('');
  const [privateTwinLng, setPrivateTwinLng] = useState('');
  const [privateTwinLabel, setPrivateTwinLabel] = useState('');
  const [droppingPrivateTwin, setDroppingPrivateTwin] = useState(false);
  const [privateDropStatus, setPrivateDropStatus] = useState<string | null>(null);

  // Per-world pinning + invite mint & copy + inline Link openAW state
  const [pinningSlug, setPinningSlug] = useState<string | null>(null);
  const [mintingSlug, setMintingSlug] = useState<string | null>(null);
  const [invitesBySlug, setInvitesBySlug] = useState<Record<string, AitherWorldInvite>>({});
  const [copiedSlug, setCopiedSlug] = useState<string | null>(null);
  const [linkingOpenAwSlug, setLinkingOpenAwSlug] = useState<string | null>(null);
  const [openAwSlugInput, setOpenAwSlugInput] = useState('');
  const [linkingOpenAwBusy, setLinkingOpenAwBusy] = useState(false);
  const [openAwFeedbackBySlug, setOpenAwFeedbackBySlug] = useState<Record<string, string>>({});

  const loadWorlds = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/aither-worlds/mine', {
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { Accept: 'application/json' },
      });
      if (res.status === 401 || res.status === 403) {
        setAuthenticated(false);
        setUnauthenticated(true);
        setWorlds([]);
        setHearthSummary(null);
        setIotInventory(null);
        return;
      }
      if (!res.ok) {
        setError(`Could not load your worlds (HTTP ${res.status}).`);
        return;
      }
      setAuthenticated(true);
      setUnauthenticated(false);
      const data: unknown = await res.json().catch(() => ({}));
      setWorlds(extractAitherWorldList(data));

      // Authenticated-only Hearth 3D Spatial + IoT VLAN Shield summaries (NEVER fire when anonymous/401)
      await Promise.all([
        fetch(`${AITHER_HEARTH_PROXY_BASE}/floorplan`, {
          credentials: 'include',
          cache: 'no-store',
          headers: { Accept: 'application/json' },
        })
          .then(async (hearthRes) => {
            if (hearthRes.ok) {
              const hearthData: unknown = await hearthRes.json().catch(() => null);
              setHearthSummary(extractHearthSpatialSummary(hearthData));
            } else {
              setHearthSummary(null);
            }
          })
          .catch(() => setHearthSummary(null)),
        fetch(`${AITHER_HEARTH_PROXY_BASE}/iot/devices`, {
          credentials: 'include',
          cache: 'no-store',
          headers: { Accept: 'application/json' },
        })
          .then(async (iotRes) => {
            if (iotRes.ok) {
              const iotData: unknown = await iotRes.json().catch(() => null);
              setIotInventory(extractHearthIotInventory(iotData));
            } else {
              setIotInventory(null);
            }
          })
          .catch(() => setIotInventory(null)),
      ]);
    } catch {
      setError('Could not reach Aitherium World Provisioning.');
    } finally {
      setLoading(false);
    }
  }, []);

  const handleScanLanIot = useCallback(async () => {
    if (iotScanning) return;
    setIotScanning(true);
    setIotFeedback(null);
    try {
      const res = await fetch(`${AITHER_HEARTH_PROXY_BASE}/iot/scan`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({}),
      });
      const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok) {
        setIotFeedback(
          typeof body.detail === 'string' ? body.detail : `IoT scan failed (HTTP ${res.status}).`,
        );
        return;
      }
      const parsed = extractHearthIotInventory(body);
      if (parsed) setIotInventory(parsed);
      const discovered = typeof body.newly_discovered_count === 'number' ? body.newly_discovered_count : 0;
      const autoQ = typeof body.auto_quarantined_count === 'number' ? body.auto_quarantined_count : 0;
      setIotFeedback(`Scan complete · ${discovered} new · ${autoQ} auto-quarantined`);
    } catch {
      setIotFeedback('Network error during LAN IoT scan.');
    } finally {
      setIotScanning(false);
    }
  }, [iotScanning]);

  const handleQuarantineDevice = useCallback(async (deviceId: string) => {
    if (!deviceId) return;
    setQuarantiningId(deviceId);
    setIotFeedback(null);
    try {
      const res = await fetch(
        `${AITHER_HEARTH_PROXY_BASE}/iot/devices/${encodeURIComponent(deviceId)}/quarantine`,
        {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({}),
        },
      );
      const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok) {
        setIotFeedback(
          typeof body.detail === 'string' ? body.detail : `Quarantine failed (HTTP ${res.status}).`,
        );
        return;
      }
      setIotInventory((prev) => {
        if (!prev) return prev;
        const wasAlreadyQuarantined = prev.devices.some(
          (d) => d.device_id === deviceId && d.status === 'quarantined',
        );
        const nextDevices = prev.devices.map((d) =>
          d.device_id === deviceId
            ? { ...d, status: 'quarantined' as const, vlan_id: prev.iotVlanId }
            : d,
        );
        const quarantined = wasAlreadyQuarantined ? prev.quarantined : prev.quarantined + 1;
        const unisolated = Math.max(0, prev.unisolated - (wasAlreadyQuarantined ? 0 : 1));
        return { ...prev, devices: nextDevices, quarantined, unisolated };
      });
      const adapterAction =
        body.adapter_action && typeof body.adapter_action === 'object'
          ? (body.adapter_action as Record<string, unknown>)
          : null;
      const note =
        adapterAction && typeof adapterAction.note === 'string'
          ? adapterAction.note
          : `Quarantined ${deviceId} into VLAN 30`;
      setIotFeedback(note);
    } catch {
      setIotFeedback('Network error while quarantining IoT device.');
    } finally {
      setQuarantiningId(null);
    }
  }, []);

  const handleLinkOpenAwSubmit = useCallback(
    async (e: React.FormEvent, worldSlug: string) => {
      e.preventDefault();
      const targetSlug = slugifyWorldName(openAwSlugInput.trim() || worldSlug);
      if (!targetSlug || !isValidWorldSlug(targetSlug)) {
        setOpenAwFeedbackBySlug((prev) => ({
          ...prev,
          [worldSlug]: 'Enter a valid openAW project slug (letters, numbers, hyphens).',
        }));
        return;
      }
      setLinkingOpenAwBusy(true);
      setOpenAwFeedbackBySlug((prev) => ({ ...prev, [worldSlug]: '' }));
      try {
        const res = await fetch(`/api/aither-worlds/${encodeURIComponent(worldSlug)}/link-openaw`, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({
            openaw_project_slug: targetSlug,
            project_slug: targetSlug,
          }),
        });
        const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
        if (!res.ok) {
          setOpenAwFeedbackBySlug((prev) => ({
            ...prev,
            [worldSlug]:
              typeof body.detail === 'string'
                ? body.detail
                : `Link openAW failed (HTTP ${res.status}).`,
          }));
          return;
        }
        const linkedUrl =
          typeof body.openaw_url === 'string' && body.openaw_url
            ? body.openaw_url
            : `https://www.openaw.org/p/${encodeURIComponent(targetSlug)}`;
        setWorlds((prev) =>
          prev.map((w) => (w.slug === worldSlug ? { ...w, openaw_url: linkedUrl } : w)),
        );
        setOpenAwFeedbackBySlug((prev) => ({
          ...prev,
          [worldSlug]: `Linked to openaw.org (${targetSlug})`,
        }));
        setLinkingOpenAwSlug(null);
        setOpenAwSlugInput('');
      } catch {
        setOpenAwFeedbackBySlug((prev) => ({
          ...prev,
          [worldSlug]: 'Network error while linking openAW project.',
        }));
      } finally {
        setLinkingOpenAwBusy(false);
      }
    },
    [openAwSlugInput],
  );

  const handlePinWorldLocation = useCallback(
    async (worldSlug: string, lat: number, lng: number, label?: string) => {
      setPinningSlug(worldSlug);
      setError(null);
      try {
        const res = await fetch(`/api/aither-worlds/${encodeURIComponent(worldSlug)}/location`, {
          method: 'PATCH',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({
            lat: Number(lat.toFixed(6)),
            lng: Number(lng.toFixed(6)),
            location_label: label || `${lat.toFixed(4)}, ${lng.toFixed(4)}`,
          }),
        });
        if (!res.ok) {
          const errData = (await res.json().catch(() => ({}))) as Record<string, unknown>;
          setError(
            typeof errData.detail === 'string'
              ? errData.detail
              : `Could not pin world location (HTTP ${res.status}).`,
          );
          return;
        }
        emitAitherWorldsRefresh();
        void loadWorlds();
      } catch {
        setError('Network error while pinning world location.');
      } finally {
        setPinningSlug(null);
      }
    },
    [loadWorlds],
  );

  // Consume coordinates picked from the MapLibre Earth canvas
  useEffect(() => {
    if (!pickedCoords) return;
    if (pickedCoords.purpose === 'create') {
      setCreateLat(pickedCoords.lat.toFixed(5));
      setCreateLng(pickedCoords.lng.toFixed(5));
      setShowCreate(true);
      setShowPrivateDrop(false);
    } else if (pickedCoords.purpose === 'drop-private-twin') {
      setPrivateTwinLat(pickedCoords.lat.toFixed(5));
      setPrivateTwinLng(pickedCoords.lng.toFixed(5));
      setShowPrivateDrop(true);
      setShowCreate(false);
    } else if (pickedCoords.purpose === 'pin-world' && pickedCoords.slug) {
      void handlePinWorldLocation(pickedCoords.slug, pickedCoords.lat, pickedCoords.lng);
    }
    onClearPickedCoords?.();
  }, [pickedCoords, handlePinWorldLocation, onClearPickedCoords]);

  const handleDropPrivateTwinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanHandle = privateTwinHandle.trim().toLowerCase().replace(/^@+/, '');
    const lat = Number(privateTwinLat);
    const lng = Number(privateTwinLng);
    if (!cleanHandle || !Number.isFinite(lat) || !Number.isFinite(lng)) {
      setPrivateDropStatus('Enter a handle and pick valid Earth coordinates.');
      return;
    }
    setDroppingPrivateTwin(true);
    setPrivateDropStatus(null);
    try {
      const res = await fetch('/api/aither-worlds/private-twin/drop', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          handle: cleanHandle,
          lat: Number(lat.toFixed(6)),
          lng: Number(lng.toFixed(6)),
          label: privateTwinLabel.trim() || `${lat.toFixed(4)}, ${lng.toFixed(4)}`,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok) {
        setPrivateDropStatus(
          typeof data.detail === 'string'
            ? data.detail
            : `Private twin drop failed (HTTP ${res.status}).`,
        );
        return;
      }
      setPrivateDropStatus(`Pinned private twin @${cleanHandle} on your owner-only Earth layer.`);
      emitAitherWorldsRefresh();
      onFlyTo?.(lat, lng, 12);
    } catch {
      setPrivateDropStatus('Network error while dropping private twin.');
    } finally {
      setDroppingPrivateTwin(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    void loadWorlds();
  }, [open, loadWorlds]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onOpenChange(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onOpenChange]);

  const handleNameChange = (value: string) => {
    setName(value);
    if (!slugTouched) {
      setSlug(slugifyWorldName(value));
    }
  };

  const handleKindChange = (nextKind: AitherWorldKind) => {
    setCreateKind(nextKind);
    if (nextKind === 'family') {
      setVisibility('family');
      setPublicListing(false);
    } else if (visibility === 'family') {
      setVisibility('private');
    }
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = name.trim();
    const cleanSlug = (slug.trim() || slugifyWorldName(cleanName)).toLowerCase();
    if (!cleanName) {
      setCreateError('Enter a world name.');
      return;
    }
    if (!isValidWorldSlug(cleanSlug)) {
      setCreateError('Slug must be 2-63 lowercase letters, digits, or hyphens.');
      return;
    }

    setCreating(true);
    setCreateError(null);
    try {
      const parsedLat = createLat.trim() !== '' ? Number(createLat) : NaN;
      const parsedLng = createLng.trim() !== '' ? Number(createLng) : NaN;
      const hasGeo =
        Number.isFinite(parsedLat) &&
        Number.isFinite(parsedLng) &&
        parsedLat >= -90 &&
        parsedLat <= 90 &&
        parsedLng >= -180 &&
        parsedLng <= 180;
      const payload = {
        kind: createKind,
        name: cleanName,
        slug: cleanSlug,
        description: description.trim(),
        visibility: createKind === 'family' ? 'family' : visibility,
        public_listing: createKind === 'family' ? false : publicListing,
        ...(hasGeo
          ? {
              lat: Number(parsedLat.toFixed(6)),
              lng: Number(parsedLng.toFixed(6)),
              location_label:
                createLocLabel.trim() || `${parsedLat.toFixed(4)}, ${parsedLng.toFixed(4)}`,
            }
          : {}),
      };
      const res = await fetch('/api/aither-worlds/create', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (res.status === 401 || res.status === 403) {
        setUnauthenticated(true);
        setShowCreate(false);
        return;
      }
      if (!res.ok) {
        setCreateError(
          typeof data.detail === 'string' ? data.detail : `Creation failed (HTTP ${res.status}).`,
        );
        return;
      }
      const created = normalizeAitherWorldRecord(data.world ?? data);
      const invite = extractAitherWorldInvite(data.invite ?? data);
      if (created) {
        setWorlds((prev) => [
          created,
          ...prev.filter((w) => !(w.kind === created.kind && w.slug === created.slug)),
        ]);
        if (invite) {
          setInvitesBySlug((prev) => ({ ...prev, [created.slug]: invite }));
        }
      }
      setName('');
      setSlug('');
      setSlugTouched(false);
      setDescription('');
      setCreateLat('');
      setCreateLng('');
      setCreateLocLabel('');
      setShowCreate(false);
      emitAitherWorldsRefresh();
      void loadWorlds();
    } catch {
      setCreateError('Network error while provisioning world.');
    } finally {
      setCreating(false);
    }
  };

  const handleMintInvite = async (world: AitherWorldRecord) => {
    setMintingSlug(world.slug);
    setError(null);
    try {
      const res = await fetch(`/api/aither-worlds/${encodeURIComponent(world.slug)}/invite`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ role: 'member' }),
      });
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok) {
        setError(
          typeof data.detail === 'string'
            ? data.detail
            : `Could not mint invite (HTTP ${res.status}).`,
        );
        return;
      }
      const invite = extractAitherWorldInvite(data);
      if (invite) {
        setInvitesBySlug((prev) => ({ ...prev, [world.slug]: invite }));
      }
    } catch {
      setError('Could not mint invite link.');
    } finally {
      setMintingSlug(null);
    }
  };

  const handleCopyInvite = async (worldSlug: string, url: string) => {
    try {
      await navigator.clipboard?.writeText(url);
      setCopiedSlug(worldSlug);
      setTimeout(() => setCopiedSlug((cur) => (cur === worldSlug ? null : cur)), 2000);
    } catch {
      /* clipboard may be blocked in non-secure context */
    }
  };

  if (!open) return null;

  const familyWorlds = worlds.filter((w) => w.kind === 'family');
  const workspaceWorlds = worlds.filter((w) => w.kind === 'workspace');
  const loginHref =
    typeof window !== 'undefined'
      ? `${AITHER_IDP_LOGIN_URL}?next=${encodeURIComponent(window.location.href)}`
      : AITHER_IDP_LOGIN_URL;

  const renderWorldCard = (w: AitherWorldRecord) => {
    const invite = invitesBySlug[w.slug] || w.invite;
    const isFamily = w.kind === 'family';
    const accent = isFamily ? '#f59e0b' : '#22d3ee';
    const relayHref = `${AITHER_APP_ORIGIN}/relay?channel=${encodeURIComponent(w.relay_channel)}`;

    return (
      <div
        key={`${w.kind}:${w.slug}`}
        data-testid={`aither-world-card-${w.slug}`}
        className="rounded-md bg-[#0C0E13] border border-white/[0.09] p-2.5 space-y-2"
      >
        <div className="flex items-start gap-2">
          <span
            className="mt-0.5 p-1 rounded shrink-0"
            style={{ backgroundColor: `${accent}18`, border: `1px solid ${accent}44`, color: accent }}
          >
            {isFamily ? <Home size={12} /> : <Briefcase size={12} />}
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] font-bold text-zinc-100 truncate">{w.name}</span>
              <span
                className="px-1 py-[1px] rounded text-[8px] font-bold uppercase tracking-wider shrink-0 flex items-center gap-0.5"
                style={{
                  backgroundColor: isFamily ? 'rgba(245,158,11,0.14)' : 'rgba(255,255,255,0.06)',
                  border: `1px solid ${isFamily ? 'rgba(245,158,11,0.45)' : 'rgba(255,255,255,0.12)'}`,
                  color: isFamily ? '#fcd34d' : '#cbd5e1',
                }}
              >
                <Lock size={8} />
                {isFamily ? 'FAMILY PRIVATE' : w.visibility.replace('_', ' ')}
              </span>
            </div>
            <div className="text-[10px] text-zinc-500 truncate">
              /{w.slug} · {w.relay_channel}
            </div>
            {w.description && (
              <p className="text-[10px] text-zinc-400 font-sans mt-0.5 line-clamp-2">
                {w.description}
              </p>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <a
            href={w.space_url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#07080B] border border-white/[0.1] hover:border-cyan-500/60 text-[9.5px] text-zinc-200 hover:text-white transition-colors"
          >
            <span>Space</span>
            <ExternalLink size={9} />
          </a>
          <a
            href={relayHref}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#07080B] border border-white/[0.1] hover:border-emerald-500/60 text-[9.5px] text-zinc-200 hover:text-white transition-colors"
          >
            <MessageSquare size={9} className="text-emerald-400" />
            <span>Relay</span>
          </a>
          {w.lat !== null && w.lng !== null && onFlyTo && (
            <button
              type="button"
              onClick={() => {
                onFlyTo(w.lat!, w.lng!, 11);
                onOpenChange(false);
              }}
              className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#07080B] border border-white/[0.1] hover:border-violet-500/60 text-[9.5px] text-violet-200 transition-colors"
            >
              <MapPin size={9} />
              <span>Fly To</span>
            </button>
          )}
          {onRequestMapPick && (
            <button
              type="button"
              data-testid={`pin-world-map-${w.slug}`}
              disabled={pinningSlug === w.slug}
              onClick={() => onRequestMapPick('pin-world', w.slug)}
              title="Click Earth to pin or move this private/family world's coordinates"
              className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#07080B] border border-white/[0.1] hover:border-cyan-500/60 text-[9.5px] text-cyan-200 disabled:opacity-50 transition-colors cursor-pointer"
            >
              {pinningSlug === w.slug ? (
                <Loader2 size={9} className="animate-spin" />
              ) : (
                <Crosshair size={9} className="text-cyan-400" />
              )}
              <span>{w.lat !== null ? 'Move Pin' : 'Pin on Map'}</span>
            </button>
          )}
          {w.openaw_url && (
            <a
              href={w.openaw_url}
              target="_blank"
              rel="noopener noreferrer"
              data-testid={`world-openaw-link-${w.slug}`}
              className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#07080B] border border-cyan-500/40 hover:border-cyan-400 text-[9.5px] text-cyan-200 hover:text-white transition-colors"
            >
              <span>openAW</span>
              <ExternalLink size={9} />
            </a>
          )}
          <button
            type="button"
            data-testid={`link-openaw-toggle-${w.slug}`}
            onClick={() => {
              if (linkingOpenAwSlug === w.slug) {
                setLinkingOpenAwSlug(null);
              } else {
                setLinkingOpenAwSlug(w.slug);
                setOpenAwSlugInput(w.slug);
              }
            }}
            title="Link this Workspace or Family Space to an openaw.org project slug"
            className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#07080B] border border-white/[0.1] hover:border-indigo-400/60 text-[9.5px] text-indigo-200 transition-colors cursor-pointer"
          >
            <Link2 size={9} className="text-indigo-400" />
            <span>Link openAW</span>
          </button>
          <button
            type="button"
            disabled={mintingSlug === w.slug}
            onClick={() => void handleMintInvite(w)}
            className="ml-auto inline-flex items-center gap-1 px-2 py-1 rounded bg-[#07080B] border border-white/[0.1] hover:border-amber-500/60 text-[9.5px] text-zinc-200 disabled:opacity-50 transition-colors"
          >
            {mintingSlug === w.slug ? (
              <Loader2 size={9} className="animate-spin" />
            ) : (
              <UserPlus size={9} className="text-amber-400" />
            )}
            <span>Invite</span>
          </button>
        </div>

        {linkingOpenAwSlug === w.slug && (
          <form
            data-testid={`link-openaw-form-${w.slug}`}
            onSubmit={(ev) => void handleLinkOpenAwSubmit(ev, w.slug)}
            className="flex items-center gap-1.5 rounded bg-[#07080B] border border-indigo-500/35 px-2 py-1.5"
          >
            <input
              type="text"
              data-testid={`link-openaw-input-${w.slug}`}
              value={openAwSlugInput}
              onChange={(e) => setOpenAwSlugInput(e.target.value)}
              placeholder="openaw.org project slug"
              maxLength={64}
              disabled={linkingOpenAwBusy}
              className="flex-1 min-w-0 bg-transparent text-[10px] text-zinc-100 placeholder:text-zinc-500 focus:outline-none"
            />
            <button
              type="submit"
              data-testid={`link-openaw-submit-${w.slug}`}
              disabled={linkingOpenAwBusy}
              className="shrink-0 px-2 py-0.5 rounded bg-indigo-500/25 hover:bg-indigo-500/40 border border-indigo-400/60 text-[9px] font-bold uppercase tracking-wider text-indigo-100 disabled:opacity-50 cursor-pointer"
            >
              {linkingOpenAwBusy ? '…' : 'Link'}
            </button>
          </form>
        )}

        {openAwFeedbackBySlug[w.slug] && (
          <div
            data-testid={`link-openaw-feedback-${w.slug}`}
            className="text-[9px] text-indigo-200/90 px-0.5 truncate"
          >
            {openAwFeedbackBySlug[w.slug]}
          </div>
        )}

        {invite?.invite_url && (
          <div className="flex items-center gap-1.5 rounded bg-[#07080B] border border-amber-500/30 px-2 py-1 text-[9.5px]">
            <KeyRound size={10} className="text-amber-400 shrink-0" />
            <span className="truncate text-amber-200 flex-1">{invite.invite_url}</span>
            <button
              type="button"
              onClick={() => void handleCopyInvite(w.slug, invite.invite_url)}
              className="text-zinc-300 hover:text-white shrink-0 p-0.5"
              aria-label="Copy invite link"
            >
              {copiedSlug === w.slug ? (
                <Check size={11} className="text-emerald-400" />
              ) : (
                <Copy size={11} />
              )}
            </button>
          </div>
        )}
      </div>
    );
  };

  return (
    <div
      role="dialog"
      aria-label="My Worlds (Private & Family)"
      data-testid="aither-worlds-drawer"
      className="fixed top-[4.5rem] left-3 md:left-6 z-[8700] w-[min(390px,calc(100vw-1.5rem))] max-h-[calc(100vh-8rem)] flex flex-col rounded-lg overflow-hidden bg-[#07080B]/97 border border-white/[0.14] shadow-[0_24px_64px_rgba(0,0,0,0.9)] font-mono text-zinc-200 backdrop-blur-md"
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2 px-3 py-2.5 bg-[#0C0E13] border-b border-white/[0.08] shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <Globe size={13} className="text-violet-400 shrink-0" />
          <div className="min-w-0">
            <div className="text-[11px] font-bold tracking-[0.16em] text-zinc-100 truncate">
              MY WORLDS
            </div>
            <div className="text-[9px] text-zinc-500 tracking-wider uppercase">
              Private Workspaces & Family Spaces
            </div>
          </div>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {!unauthenticated && onTogglePrivateLayer && (
            <button
              type="button"
              data-testid="aither-worlds-map-toggle"
              onClick={onTogglePrivateLayer}
              title="Toggle your private & family worlds on ShadowBroker Earth (visible only to you)"
              className={`inline-flex items-center gap-1 px-1.5 py-1 rounded border text-[9px] font-bold tracking-wider uppercase transition-colors cursor-pointer ${
                showPrivateLayer
                  ? 'border-amber-400/70 bg-amber-950/50 text-amber-200'
                  : 'border-white/[0.12] bg-[#07080B] text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <MapPin size={9} />
              <span>{showPrivateLayer ? 'On Map' : 'Hidden'}</span>
            </button>
          )}
          {!unauthenticated && (
            <button
              type="button"
              data-testid="drop-private-twin-toggle"
              onClick={() => {
                setShowPrivateDrop((v) => !v);
                setShowCreate(false);
                setPrivateDropStatus(null);
              }}
              title="Drop a private/Hearth twin visible ONLY to you on ShadowBroker Earth"
              className={`inline-flex items-center gap-1 px-1.5 py-1 rounded border text-[9px] font-bold tracking-wider transition-colors cursor-pointer ${
                showPrivateDrop
                  ? 'border-fuchsia-400/80 bg-fuchsia-950/60 text-fuchsia-100'
                  : 'border-fuchsia-500/40 bg-fuchsia-950/30 hover:bg-fuchsia-900/40 text-fuchsia-200'
              }`}
            >
              <Sparkles size={9} />
              <span>Twin</span>
            </button>
          )}
          {!unauthenticated && (
            <button
              type="button"
              data-testid="aither-worlds-create-toggle"
              onClick={() => {
                setShowCreate((v) => !v);
                setShowPrivateDrop(false);
                setCreateError(null);
              }}
              className="inline-flex items-center gap-1 px-2 py-1 rounded border border-violet-500/60 bg-violet-950/50 hover:bg-violet-900/60 text-[9.5px] font-bold tracking-wider text-violet-200 transition-colors"
            >
              <Plus size={10} />
              <span>{showCreate ? 'List' : 'Create World'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void loadWorlds()}
            aria-label="Refresh worlds"
            className="p-1.5 rounded text-zinc-400 hover:text-white hover:bg-white/[0.06] transition-colors"
          >
            <RefreshCw size={12} className={loading ? 'animate-spin' : ''} />
          </button>
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            aria-label="Close My Worlds"
            className="p-1.5 rounded text-zinc-400 hover:text-white hover:bg-white/[0.06] transition-colors"
          >
            <X size={13} />
          </button>
        </div>
      </div>

      {/* Body */}
      <div className="p-3 overflow-y-auto styled-scrollbar space-y-3">
        {error && (
          <div className="rounded border border-rose-500/40 bg-rose-950/40 px-2.5 py-2 text-[10px] text-rose-200">
            {error}
          </div>
        )}

        {unauthenticated ? (
          <div
            data-testid="aither-worlds-unauth"
            className="rounded-md bg-[#0C0E13] border border-white/[0.1] p-3 space-y-2.5"
          >
            <div className="flex items-center gap-2 text-[11px] font-bold text-zinc-100">
              <ShieldCheck size={14} className="text-cyan-400 shrink-0" />
              <span>Sign in to access Private & Family Worlds</span>
            </div>
            <p className="text-[11px] font-sans leading-relaxed text-zinc-400">
              Public Constellation Twins & Spaces render live on Earth without signing in. Your
              Private Workspaces and Family Spaces stay isolated behind Aitherium Identity and never
              appear in public layers.
            </p>
            <a
              href={loginHref}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded border border-cyan-500/70 bg-cyan-950/50 hover:bg-cyan-900/60 text-[10px] font-bold tracking-[0.16em] uppercase text-cyan-100 transition-colors"
            >
              <Lock size={11} />
              <span>Sign in with Aitherium ID</span>
            </a>
          </div>
        ) : showPrivateDrop ? (
          <form
            onSubmit={(ev) => void handleDropPrivateTwinSubmit(ev)}
            data-testid="drop-private-twin-form"
            className="rounded-md bg-[#0C0E13] border border-fuchsia-500/35 p-3 space-y-2.5"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="text-[10px] font-bold tracking-[0.14em] uppercase text-fuchsia-300 flex items-center gap-1.5">
                <Lock size={10} />
                <span>Drop Private / Hearth Twin</span>
              </div>
              {onRequestMapPick && (
                <button
                  type="button"
                  data-testid="drop-private-twin-pick-map"
                  onClick={() => onRequestMapPick('drop-private-twin')}
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-cyan-500/20 hover:bg-cyan-500/35 border border-cyan-400/50 text-[9px] font-bold text-cyan-200 cursor-pointer"
                >
                  <Crosshair size={9} />
                  <span>Pick on Map</span>
                </button>
              )}
            </div>
            <p className="text-[10px] text-zinc-400 font-sans">
              Visible strictly on your authenticated owner-only map layer — never exposed publicly.
            </p>
            <label className="block space-y-1">
              <span className="text-[9px] uppercase tracking-wider text-zinc-400">Twin Handle</span>
              <input
                type="text"
                required
                maxLength={48}
                value={privateTwinHandle}
                onChange={(e) => setPrivateTwinHandle(e.target.value)}
                placeholder="hearth-scout"
                className="w-full rounded bg-[#07080B] border border-white/[0.12] px-2.5 py-1.5 text-[11px] text-white focus:border-fuchsia-400 focus:outline-none"
              />
            </label>
            <div className="grid grid-cols-2 gap-1.5">
              <input
                type="text"
                required
                value={privateTwinLat}
                onChange={(e) => setPrivateTwinLat(e.target.value)}
                placeholder="Lat"
                className="rounded bg-[#07080B] border border-white/[0.12] px-2 py-1 text-[10px] text-white focus:border-fuchsia-400 focus:outline-none"
              />
              <input
                type="text"
                required
                value={privateTwinLng}
                onChange={(e) => setPrivateTwinLng(e.target.value)}
                placeholder="Lng"
                className="rounded bg-[#07080B] border border-white/[0.12] px-2 py-1 text-[10px] text-white focus:border-fuchsia-400 focus:outline-none"
              />
            </div>
            <input
              type="text"
              maxLength={80}
              value={privateTwinLabel}
              onChange={(e) => setPrivateTwinLabel(e.target.value)}
              placeholder="Location label (optional)"
              className="w-full rounded bg-[#07080B] border border-white/[0.12] px-2 py-1 text-[10px] text-white focus:border-fuchsia-400 focus:outline-none"
            />
            {privateDropStatus && (
              <div
                data-testid="drop-private-twin-status"
                className="text-[10px] text-fuchsia-200 bg-fuchsia-950/35 border border-fuchsia-500/30 rounded px-2 py-1"
              >
                {privateDropStatus}
              </div>
            )}
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setShowPrivateDrop(false)}
                className="px-2.5 py-1.5 rounded border border-white/[0.1] text-[10px] text-zinc-400 hover:text-white cursor-pointer"
              >
                Back
              </button>
              <button
                type="submit"
                disabled={droppingPrivateTwin}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-fuchsia-400/70 bg-fuchsia-950/60 hover:bg-fuchsia-900/60 text-[10px] font-bold tracking-wider text-fuchsia-100 disabled:opacity-50 cursor-pointer"
              >
                {droppingPrivateTwin ? <Loader2 size={10} className="animate-spin" /> : <Lock size={10} />}
                <span>Drop Private Twin</span>
              </button>
            </div>
          </form>
        ) : showCreate ? (
          <form
            onSubmit={handleCreateSubmit}
            data-testid="aither-worlds-create-form"
            className="rounded-md bg-[#0C0E13] border border-violet-500/30 p-3 space-y-2.5"
          >
            <div className="text-[10px] font-bold tracking-[0.14em] uppercase text-violet-300">
              Provision New World
            </div>

            {/* Kind toggle */}
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => handleKindChange('workspace')}
                className={`flex items-center justify-center gap-1.5 py-1.5 rounded border text-[10px] font-bold tracking-wider transition-colors ${
                  createKind === 'workspace'
                    ? 'border-cyan-400/80 bg-cyan-950/50 text-cyan-100'
                    : 'border-white/[0.1] bg-[#07080B] text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <Briefcase size={11} />
                <span>Workspace</span>
              </button>
              <button
                type="button"
                onClick={() => handleKindChange('family')}
                className={`flex items-center justify-center gap-1.5 py-1.5 rounded border text-[10px] font-bold tracking-wider transition-colors ${
                  createKind === 'family'
                    ? 'border-amber-400/80 bg-amber-950/50 text-amber-100'
                    : 'border-white/[0.1] bg-[#07080B] text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <Home size={11} />
                <span>Family Space</span>
              </button>
            </div>

            <label className="block space-y-1">
              <span className="text-[9px] uppercase tracking-wider text-zinc-400">Name</span>
              <input
                type="text"
                required
                maxLength={80}
                value={name}
                onChange={(e) => handleNameChange(e.target.value)}
                placeholder={createKind === 'family' ? 'e.g. Hearth Home' : 'e.g. Aither Lab'}
                className="w-full rounded bg-[#07080B] border border-white/[0.12] px-2.5 py-1.5 text-[11px] text-white placeholder:text-zinc-600 focus:border-violet-400 focus:outline-none"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-[9px] uppercase tracking-wider text-zinc-400">Slug</span>
              <input
                type="text"
                required
                maxLength={63}
                value={slug}
                onChange={(e) => {
                  setSlugTouched(true);
                  setSlug(e.target.value.toLowerCase());
                }}
                placeholder="aither-lab"
                className="w-full rounded bg-[#07080B] border border-white/[0.12] px-2.5 py-1.5 text-[11px] text-white placeholder:text-zinc-600 focus:border-violet-400 focus:outline-none"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-[9px] uppercase tracking-wider text-zinc-400">
                Description (optional)
              </span>
              <input
                type="text"
                maxLength={240}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Short purpose or welcome note"
                className="w-full rounded bg-[#07080B] border border-white/[0.12] px-2.5 py-1.5 text-[11px] text-white placeholder:text-zinc-600 focus:border-violet-400 focus:outline-none"
              />
            </label>

            <div className="rounded bg-[#07080B] border border-white/[0.1] p-2 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[9px] uppercase tracking-wider text-zinc-400">
                  Earth Anchor (Owner-Only Map Pin)
                </span>
                {onRequestMapPick && (
                  <button
                    type="button"
                    data-testid="create-world-pick-map"
                    onClick={() => onRequestMapPick('create')}
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-cyan-500/20 hover:bg-cyan-500/35 border border-cyan-400/50 text-[9px] font-bold text-cyan-200 cursor-pointer"
                  >
                    <Crosshair size={9} />
                    <span>Pick on Map</span>
                  </button>
                )}
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <input
                  type="text"
                  value={createLat}
                  onChange={(e) => setCreateLat(e.target.value)}
                  placeholder="Lat (e.g. 37.7749)"
                  className="rounded bg-[#0C0E13] border border-white/[0.1] px-2 py-1 text-[10px] text-white placeholder:text-zinc-600 focus:border-cyan-400 focus:outline-none"
                />
                <input
                  type="text"
                  value={createLng}
                  onChange={(e) => setCreateLng(e.target.value)}
                  placeholder="Lng (e.g. -122.4194)"
                  className="rounded bg-[#0C0E13] border border-white/[0.1] px-2 py-1 text-[10px] text-white placeholder:text-zinc-600 focus:border-cyan-400 focus:outline-none"
                />
              </div>
              <input
                type="text"
                maxLength={80}
                value={createLocLabel}
                onChange={(e) => setCreateLocLabel(e.target.value)}
                placeholder="Location label (optional, e.g. Hearth SF)"
                className="w-full rounded bg-[#0C0E13] border border-white/[0.1] px-2 py-1 text-[10px] text-white placeholder:text-zinc-600 focus:border-cyan-400 focus:outline-none"
              />
            </div>

            {createKind === 'family' ? (
              <div className="flex items-center gap-1.5 rounded bg-amber-950/30 border border-amber-500/35 px-2.5 py-1.5 text-[9.5px] text-amber-200">
                <Lock size={11} className="shrink-0" />
                <span>Family Spaces are hard-locked Private & invite-only (never public).</span>
              </div>
            ) : (
              <div className="space-y-1.5">
                <label className="block space-y-1">
                  <span className="text-[9px] uppercase tracking-wider text-zinc-400">
                    Visibility
                  </span>
                  <select
                    value={visibility}
                    onChange={(e) => setVisibility(e.target.value as AitherWorldVisibility)}
                    className="w-full rounded bg-[#07080B] border border-white/[0.12] px-2 py-1.5 text-[11px] text-white focus:border-violet-400 focus:outline-none"
                  >
                    <option value="private">Private (owner & invited members)</option>
                    <option value="invite_only">Invite-Only</option>
                    <option value="public">Public Workspace</option>
                  </select>
                </label>
                {visibility === 'public' && (
                  <label className="flex items-center gap-2 text-[10px] text-zinc-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={publicListing}
                      onChange={(e) => setPublicListing(e.target.checked)}
                      className="accent-cyan-400"
                    />
                    <span>Opt-in to public Tagalong Town directory</span>
                  </label>
                )}
              </div>
            )}

            {createError && (
              <div className="text-[10px] text-rose-300 bg-rose-950/40 border border-rose-500/30 rounded px-2 py-1">
                {createError}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="px-2.5 py-1.5 rounded border border-white/[0.1] text-[10px] text-zinc-400 hover:text-white"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={creating}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-violet-400/80 bg-violet-950/70 hover:bg-violet-900/70 text-[10px] font-bold tracking-wider text-white disabled:opacity-50"
              >
                {creating && <Loader2 size={11} className="animate-spin" />}
                <span>Create {createKind === 'family' ? 'Family Space' : 'Workspace'}</span>
              </button>
            </div>
          </form>
        ) : (
          <>
            {/* Owner-only Aither Hearth 3D Spatial & Wi-Fi Interior card (strictly hidden for anon) */}
            {authenticated && !unauthenticated && (
              <div
                data-testid="drawer-hearth-spatial-card"
                className="rounded-md bg-[#0C0E13] border border-amber-500/35 p-2.5 space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-[10px] font-bold tracking-[0.14em] uppercase text-amber-300 min-w-0">
                    <Wifi size={11} className="shrink-0" />
                    <span className="truncate">
                      {hearthSummary?.homeName || 'Aither Hearth 3D'}
                    </span>
                  </div>
                  <span className="px-1.5 py-[1px] rounded bg-amber-500/15 border border-amber-400/45 text-[8px] font-bold uppercase tracking-wider text-amber-200 shrink-0">
                    🏡 Owner-Only
                  </span>
                </div>
                <div
                  data-testid="drawer-hearth-spatial-stats"
                  className="text-[10px] text-zinc-300 tabular-nums leading-snug"
                >
                  {hearthSummary ? (
                    <>
                      Rooms: <strong>{hearthSummary.roomCount}</strong> · Nest RTT APs:{' '}
                      <strong>{hearthSummary.rttAnchorCount}</strong> · Live Devices:{' '}
                      <strong>{hearthSummary.liveDeviceCount}</strong>
                      {hearthSummary.activeRoom ? (
                        <>
                          {' '}
                          · Active Room:{' '}
                          <strong className="text-emerald-300">{hearthSummary.activeRoom}</strong>
                        </>
                      ) : null}
                    </>
                  ) : (
                    <span className="text-zinc-400">
                      Private 3D home floorplan, Nest Wi-Fi 802.11mc RTT &amp; live room presence
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  <a
                    href={buildHearth3DUrl({
                      returnOrigin: typeof window !== 'undefined' ? window.location.origin : undefined,
                    })}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-testid="drawer-enter-hearth-3d-btn"
                    className="flex-1 inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/60 text-[9.5px] font-bold tracking-wider uppercase text-amber-100 transition-colors"
                  >
                    <span>🏠 Enter 3D Hearth</span>
                    <ExternalLink size={9} />
                  </a>
                  <button
                    type="button"
                    data-testid="drawer-open-hearth-3d-pip-btn"
                    onClick={() => {
                      if (onOpenHearthPip) {
                        onOpenHearthPip(hearthSummary);
                      } else {
                        emitOpenHearthPip(hearthSummary);
                      }
                      onOpenChange(false);
                    }}
                    title="Open docked 3D Hearth Interior PiP inside ShadowBroker Earth"
                    className="shrink-0 inline-flex items-center gap-1 px-2 py-1.5 rounded bg-[#07080B] hover:border-amber-400/70 border border-white/[0.16] text-[9.5px] font-bold tracking-wider uppercase text-zinc-200 hover:text-amber-100 transition-colors cursor-pointer"
                  >
                    <PictureInPicture2 size={10} />
                    <span>📺 3D Hearth PiP</span>
                  </button>
                </div>

                {/* Owner-only IoT VLAN Shield (NEVER rendered for anonymous visitors) */}
                <div
                  data-testid="drawer-hearth-iot-shield"
                  className="pt-2 border-t border-white/[0.08] space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div
                      data-testid="drawer-hearth-iot-stats"
                      className="inline-flex items-center gap-1 text-[9.5px] text-zinc-300 tabular-nums min-w-0 truncate"
                    >
                      <ShieldAlert size={10} className="text-cyan-400 shrink-0" />
                      <span className="truncate">
                        VLAN {iotInventory?.iotVlanId ?? 30} ·{' '}
                        <strong>{iotInventory?.quarantined ?? 0}</strong> Quarantined ·{' '}
                        <strong
                          className={
                            (iotInventory?.unisolated ?? 0) > 0 ? 'text-amber-300' : 'text-emerald-300'
                          }
                        >
                          {iotInventory?.unisolated ?? 0}
                        </strong>{' '}
                        Unisolated
                      </span>
                    </div>
                    <button
                      type="button"
                      data-testid="drawer-iot-scan-btn"
                      disabled={iotScanning}
                      onClick={() => void handleScanLanIot()}
                      className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded bg-cyan-500/15 hover:bg-cyan-500/30 border border-cyan-400/50 text-[9px] font-bold uppercase tracking-wider text-cyan-100 disabled:opacity-50 cursor-pointer"
                    >
                      {iotScanning && <Loader2 size={9} className="animate-spin" />}
                      <span>Scan LAN IoT</span>
                    </button>
                  </div>

                  {iotFeedback && (
                    <div
                      data-testid="drawer-iot-feedback"
                      className="text-[9px] text-cyan-200/90 truncate"
                    >
                      {iotFeedback}
                    </div>
                  )}

                  {iotInventory &&
                    iotInventory.devices
                      .filter((d) => d.status !== 'quarantined' && d.status !== 'trusted')
                      .slice(0, 4)
                      .map((dev) => (
                        <div
                          key={dev.device_id}
                          data-testid={`drawer-iot-device-${dev.device_id}`}
                          className="flex items-center justify-between gap-1.5 rounded bg-[#07080B] border border-amber-500/30 px-2 py-1 text-[9.5px]"
                        >
                          <div className="min-w-0">
                            <span className="text-zinc-100 font-semibold truncate block">
                              {dev.label}
                            </span>
                            <span className="text-[8.5px] text-zinc-400 truncate block">
                              {dev.vendor} · {dev.device_class}
                            </span>
                          </div>
                          <button
                            type="button"
                            data-testid={`drawer-iot-quarantine-${dev.device_id}`}
                            disabled={quarantiningId === dev.device_id}
                            onClick={() => void handleQuarantineDevice(dev.device_id)}
                            className="shrink-0 px-2 py-0.5 rounded bg-amber-500/20 hover:bg-amber-500/35 border border-amber-400/60 text-[8.5px] font-bold uppercase tracking-wider text-amber-100 disabled:opacity-50 cursor-pointer"
                          >
                            {quarantiningId === dev.device_id ? '…' : 'Quarantine'}
                          </button>
                        </div>
                      ))}
                </div>
              </div>
            )}

            {loading && worlds.length === 0 ? (
              <div className="flex items-center justify-center gap-2 py-8 text-[11px] text-zinc-400">
                <Loader2 size={14} className="animate-spin text-violet-400" />
                <span>Loading your worlds…</span>
              </div>
            ) : worlds.length === 0 ? (
              <div className="rounded-md bg-[#0C0E13] border border-white/[0.08] p-4 text-center space-y-2">
                <div className="text-[11px] font-bold text-zinc-200">No private worlds yet</div>
                <p className="text-[10.5px] font-sans text-zinc-400">
                  Spin up an isolated Workspace or private Family Space with its own Relay channel
                  and invite links.
                </p>
                <button
                  type="button"
                  onClick={() => setShowCreate(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-violet-500/70 bg-violet-950/60 text-[10px] font-bold tracking-wider text-violet-100 hover:bg-violet-900/60"
                >
                  <Plus size={11} />
                  <span>Create First World</span>
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                {familyWorlds.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-[9px] font-bold tracking-[0.18em] uppercase text-amber-400/90 flex items-center gap-1.5">
                      <Home size={10} />
                      <span>Family Spaces ({familyWorlds.length})</span>
                    </div>
                    {familyWorlds.map(renderWorldCard)}
                  </div>
                )}

                {workspaceWorlds.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-[9px] font-bold tracking-[0.18em] uppercase text-cyan-400/90 flex items-center gap-1.5">
                      <Briefcase size={10} />
                      <span>Workspaces ({workspaceWorlds.length})</span>
                    </div>
                    {workspaceWorlds.map(renderWorldCard)}
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
