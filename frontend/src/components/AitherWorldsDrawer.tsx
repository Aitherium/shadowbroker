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
  ExternalLink,
  Globe,
  Home,
  KeyRound,
  Loader2,
  Lock,
  MapPin,
  MessageSquare,
  Plus,
  RefreshCw,
  ShieldCheck,
  UserPlus,
  X,
} from 'lucide-react';
import { AITHER_APP_ORIGIN } from '@/lib/aitherGeoPins';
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

export interface AitherWorldsDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onFlyTo?: (lat: number, lng: number, zoom?: number) => void;
  showPrivateLayer?: boolean;
  onTogglePrivateLayer?: () => void;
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
}: AitherWorldsDrawerProps) {
  const [worlds, setWorlds] = useState<AitherWorldRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [unauthenticated, setUnauthenticated] = useState(false);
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
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  // Per-world invite mint & copy state
  const [mintingSlug, setMintingSlug] = useState<string | null>(null);
  const [invitesBySlug, setInvitesBySlug] = useState<Record<string, AitherWorldInvite>>({});
  const [copiedSlug, setCopiedSlug] = useState<string | null>(null);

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
        setUnauthenticated(true);
        setWorlds([]);
        return;
      }
      if (!res.ok) {
        setError(`Could not load your worlds (HTTP ${res.status}).`);
        return;
      }
      setUnauthenticated(false);
      const data: unknown = await res.json().catch(() => ({}));
      setWorlds(extractAitherWorldList(data));
    } catch {
      setError('Could not reach Aitherium World Provisioning.');
    } finally {
      setLoading(false);
    }
  }, []);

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
      const payload = {
        kind: createKind,
        name: cleanName,
        slug: cleanSlug,
        description: description.trim(),
        visibility: createKind === 'family' ? 'family' : visibility,
        public_listing: createKind === 'family' ? false : publicListing,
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
              data-testid="aither-worlds-create-toggle"
              onClick={() => {
                setShowCreate((v) => !v);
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
