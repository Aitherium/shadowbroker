'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  Crosshair,
  ExternalLink,
  FileLock2,
  Flame,
  KeyRound,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';

interface DossierDropMeta {
  token_prefix: string;
  recipient: string;
  views: number;
  max_views: number;
  auto_burn_seconds: number;
  active: boolean;
  state: string;
  created_at?: string;
  expires_at?: string;
}

interface GeoTarget {
  label: string;
  lat: number;
  lng: number;
  note?: string;
  color?: string;
}

interface DossierItem {
  dossier_id: string;
  codename: string;
  title: string;
  classification: string;
  verdict: string;
  confidence: number;
  recipients: string[];
  created_at: string;
  merkle_root: string;
  key_id?: string;
  has_audio: boolean;
  zip_name?: string;
  zip_bytes?: number;
  geo_targets?: GeoTarget[];
  shredded?: boolean;
  drops?: DossierDropMeta[];
}

interface MintedDrop {
  token: string;
  briefing_url: string;
  package_zip_url: string;
  markdown_url: string;
  audio_url?: string;
  recipient?: string;
  auto_burn_seconds?: number;
  max_views?: number;
}

export function ImfDossiersButton({
  open,
  onClick,
  compact = false,
}: {
  open: boolean;
  onClick: () => void;
  compact?: boolean;
}) {
  const [activeCount, setActiveCount] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    const poll = async () => {
      try {
        const res = await fetch('/api/dossiers/status', { cache: 'no-store' });
        if (res.ok && !cancelled) {
          const data = await res.json();
          if (typeof data?.active_dossiers === 'number') {
            setActiveCount(data.active_dossiers);
          }
        }
      } catch {
        // non-fatal
      }
    };
    poll();
    const id = window.setInterval(poll, 45_000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, []);

  return (
    <button
      type="button"
      data-testid="imf-dossiers-button"
      onClick={onClick}
      title="Open ShadowBroker IMF Intelligence Dossiers (launch swarm missions, sealed packages, self-destruct drops)"
      className={`pointer-events-auto inline-flex items-center gap-1.5 rounded border font-mono text-[10px] font-bold tracking-[0.15em] uppercase transition-colors cursor-pointer ${
        compact ? 'px-2 py-1' : 'px-2.5 py-1'
      } ${
        open
          ? 'bg-red-500/20 border-red-400/75 text-red-200 shadow-[0_0_14px_rgba(239,68,68,0.28)]'
          : 'bg-[#07080B]/88 border-red-500/35 text-red-200/90 hover:border-red-400/75 hover:bg-red-500/12 hover:text-white'
      }`}
    >
      <FileLock2 className="w-3 h-3 text-red-400" />
      <span>DOSSIERS</span>
      {activeCount !== null && activeCount > 0 && (
        <span className="ml-0.5 px-1.5 py-0.2 rounded-sm bg-red-500/25 border border-red-400/50 text-[9px] text-red-200">
          {activeCount}
        </span>
      )}
    </button>
  );
}

export function ImfDossiersWorkspace({
  onFlyTo,
  onClose,
  standalone = false,
}: {
  onFlyTo?: (lat: number, lng: number, zoom?: number) => void;
  onClose?: () => void;
  standalone?: boolean;
}) {
  const [tab, setTab] = useState<'vault' | 'launch'>('vault');
  const [dossiers, setDossiers] = useState<DossierItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [needsKey, setNeedsKey] = useState(false);
  const [adminKey, setAdminKey] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [mintedMap, setMintedMap] = useState<Record<string, MintedDrop>>({});
  const [copiedKey, setCopiedKey] = useState('');

  // Launch form state
  const [targetName, setTargetName] = useState('');
  const [codename, setCodename] = useState('');
  const [targetDomain, setTargetDomain] = useState('');
  const [targetGithub, setTargetGithub] = useState('');
  const [targetLocation, setTargetLocation] = useState('');
  const [recipients, setRecipients] = useState('Director David');
  const [missionContext, setMissionContext] = useState('');
  const [burnPolicy, setBurnPolicy] = useState<'standard' | 'imf_burn' | 'partner'>('standard');
  const [synthesizeVoice, setSynthesizeVoice] = useState(true);
  const [launching, setLaunching] = useState(false);
  const [launchResult, setLaunchResult] = useState<{
    codename: string;
    verdict: string;
    confidence: number;
    has_audio: boolean;
    key_id?: string;
    drop: MintedDrop;
  } | null>(null);

  useEffect(() => {
    try {
      const saved = sessionStorage.getItem('sb_imf_key') || '';
      if (saved) setAdminKey(saved);
    } catch {
      // ignore storage errors
    }
  }, []);

  const buildHeaders = useCallback(
    (overrideKey?: string): Record<string, string> => {
      const k = (overrideKey !== undefined ? overrideKey : adminKey).trim();
      const hdrs: Record<string, string> = { 'Content-Type': 'application/json' };
      if (k) hdrs.Authorization = `Bearer ${k}`;
      return hdrs;
    },
    [adminKey],
  );

  const loadDossiers = useCallback(
    async (overrideKey?: string) => {
      setLoading(true);
      setErrorMsg('');
      try {
        const res = await fetch('/api/dossiers', {
          headers: buildHeaders(overrideKey),
          cache: 'no-store',
        });
        if (res.status === 401 || res.status === 403) {
          setNeedsKey(true);
          setDossiers([]);
          return;
        }
        if (!res.ok) {
          setErrorMsg(`Failed to load dossiers (HTTP ${res.status})`);
          return;
        }
        const data = await res.json();
        const active = ((data?.dossiers || []) as DossierItem[]).filter((d) => !d.shredded);
        setDossiers(active);
        setNeedsKey(false);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Network error');
      } finally {
        setLoading(false);
      }
    },
    [buildHeaders],
  );

  useEffect(() => {
    loadDossiers();
  }, [loadDossiers]);

  const handleUnlock = (e: React.FormEvent) => {
    e.preventDefault();
    const k = adminKey.trim();
    if (!k) return;
    try {
      sessionStorage.setItem('sb_imf_key', k);
    } catch {
      // ignore
    }
    loadDossiers(k);
  };

  const copyText = async (tag: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(tag);
      window.setTimeout(() => setCopiedKey(''), 1600);
    } catch {
      // ignore
    }
  };

  const handleMintDrop = async (dossierId: string, burnMode: boolean) => {
    setErrorMsg('');
    try {
      const res = await fetch(`/api/dossiers/${encodeURIComponent(dossierId)}/drop-link`, {
        method: 'POST',
        headers: buildHeaders(),
        body: JSON.stringify({
          recipient: burnMode ? 'IMF 1-View Burn Drop' : 'Cleared Share Link',
          max_views: burnMode ? 1 : 25,
          ttl_hours: burnMode ? 24 : 168,
          auto_burn_seconds: burnMode ? 45 : 0,
        }),
      });
      if (res.status === 401 || res.status === 403) {
        setNeedsKey(true);
        return;
      }
      const data = await res.json();
      if (res.ok && data?.drop) {
        setMintedMap((prev) => ({ ...prev, [dossierId]: data.drop as MintedDrop }));
        await copyText(`${dossierId}-url`, data.drop.briefing_url);
        loadDossiers();
      } else {
        setErrorMsg(data?.detail || `Mint failed (HTTP ${res.status})`);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Mint failed');
    }
  };

  const handleShred = async (dossierId: string, code: string) => {
    if (!window.confirm(`Permanently shred ${code} and burn ALL dead-drop links?`)) return;
    setErrorMsg('');
    try {
      const res = await fetch(`/api/dossiers/${encodeURIComponent(dossierId)}`, {
        method: 'DELETE',
        headers: buildHeaders(),
      });
      if (res.ok) {
        setMintedMap((prev) => {
          const next = { ...prev };
          delete next[dossierId];
          return next;
        });
        loadDossiers();
      } else {
        setErrorMsg(`Shred failed (HTTP ${res.status})`);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Shred failed');
    }
  };

  const handleLaunch = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = targetName.trim();
    if (!cleanName) return;
    setLaunching(true);
    setErrorMsg('');
    setLaunchResult(null);

    const code =
      codename.trim() ||
      `OP-${cleanName.replace(/[^A-Za-z0-9]+/g, '-').toUpperCase().replace(/^-|-$/g, '').slice(0, 18) || 'RECON'}`;

    const payload = {
      codename: code,
      title: `${code} — ${cleanName} Intelligence Dossier`,
      recipients: recipients
        .split(',')
        .map((r) => r.trim())
        .filter(Boolean),
      mission_context: missionContext.trim(),
      target: {
        name: cleanName,
        ...(targetDomain.trim() ? { domain: targetDomain.trim() } : {}),
        ...(targetGithub.trim() ? { github: targetGithub.trim() } : {}),
        ...(targetLocation.trim() ? { location: targetLocation.trim() } : {}),
      },
      synthesize_voice: synthesizeVoice,
      auto_synthesize_analysis: true,
      run_live_collectors: true,
      sync_globe: true,
      default_max_views: burnPolicy === 'imf_burn' ? 1 : burnPolicy === 'partner' ? 50 : 25,
      default_ttl_hours: burnPolicy === 'imf_burn' ? 24 : 168,
      default_auto_burn_seconds: burnPolicy === 'imf_burn' ? 45 : 0,
    };

    try {
      const res = await fetch('/api/dossiers/missions', {
        method: 'POST',
        headers: buildHeaders(),
        body: JSON.stringify(payload),
      });
      if (res.status === 401 || res.status === 403) {
        setNeedsKey(true);
        return;
      }
      const data = await res.json();
      if (res.ok && data?.drop) {
        setLaunchResult({
          codename: data.codename,
          verdict: data.verdict,
          confidence: data.confidence,
          has_audio: Boolean(data.has_audio),
          key_id: data.awseal?.key_id,
          drop: data.drop as MintedDrop,
        });
        setMintedMap((prev) => ({ ...prev, [data.dossier_id]: data.drop as MintedDrop }));
        loadDossiers();
      } else {
        setErrorMsg(data?.detail || `Mission failed (HTTP ${res.status})`);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Mission request failed');
    } finally {
      setLaunching(false);
    }
  };

  const verdictBadgeClass = (v: string) => {
    const up = (v || '').toUpperCase();
    if (up.includes('GO') && !up.includes('NO-GO')) return 'border-emerald-500/50 text-emerald-300 bg-emerald-500/12';
    if (up.includes('ABORT') || up.includes('HIGH RISK') || up.includes('NO-GO')) {
      return 'border-red-500/50 text-red-300 bg-red-500/12';
    }
    return 'border-amber-500/50 text-amber-300 bg-amber-500/12';
  };

  return (
    <div
      className={`flex flex-col bg-[#07080B] text-zinc-100 ${
        standalone ? 'min-h-screen max-w-6xl mx-auto px-5 py-6' : 'h-full'
      }`}
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-3 border-b border-white/[0.09] px-5 py-3.5 bg-[#0C0E13]">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-7 h-7 grid place-items-center border border-red-500/60 bg-red-500/12 text-red-400 font-mono text-xs font-bold shrink-0">
            SB
          </div>
          <div className="min-w-0">
            <div className="font-mono text-xs font-bold tracking-[0.16em] text-white truncate">
              SHADOWBROKER // IMF DOSSIERS
            </div>
            <div className="font-mono text-[10px] tracking-[0.1em] text-zinc-400 truncate">
              SWARM OSINT · LOCAL $0 LLM · CHATTERBOX VOICE · ED25519 SEAL
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {standalone ? (
            <a
              href="/"
              className="inline-flex items-center gap-1.5 px-2.5 py-1 border border-white/15 bg-[#10131A] hover:border-cyan-400/50 text-zinc-200 font-mono text-[10px] tracking-[0.12em] uppercase"
            >
              <Crosshair className="w-3 h-3 text-cyan-400" />
              Globe
            </a>
          ) : (
            <a
              href="/dossiers"
              target="_blank"
              rel="noopener noreferrer"
              title="Open full-page /dossiers workspace"
              className="inline-flex items-center gap-1 px-2 py-1 border border-white/15 bg-[#10131A] hover:border-cyan-400/50 text-zinc-300 font-mono text-[10px] tracking-[0.1em] uppercase"
            >
              <ExternalLink className="w-3 h-3" />
              Full Page
            </a>
          )}
          <button
            type="button"
            onClick={() => loadDossiers()}
            title="Refresh custody vault"
            className="p-1.5 border border-white/15 bg-[#10131A] hover:border-cyan-400/50 text-zinc-300 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin text-cyan-400' : ''}`} />
          </button>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close IMF Dossiers"
              className="p-1.5 border border-white/15 bg-[#10131A] hover:border-red-400/60 text-zinc-300 hover:text-red-300 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Mode Tabs */}
      <div className="flex items-center gap-2 px-5 py-2.5 border-b border-white/[0.08] bg-[#0A0C10]">
        <button
          type="button"
          onClick={() => setTab('vault')}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 border font-mono text-[10px] tracking-[0.14em] uppercase cursor-pointer ${
            tab === 'vault'
              ? 'border-red-500/70 bg-red-500/15 text-white'
              : 'border-white/10 bg-[#0E1117] text-zinc-400 hover:text-zinc-200'
          }`}
        >
          <ShieldCheck className="w-3 h-3 text-emerald-400" />
          Sealed Vault ({dossiers.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('launch')}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 border font-mono text-[10px] tracking-[0.14em] uppercase cursor-pointer ${
            tab === 'launch'
              ? 'border-red-500/70 bg-red-500/15 text-white'
              : 'border-white/10 bg-[#0E1117] text-zinc-400 hover:text-zinc-200'
          }`}
        >
          <Plus className="w-3 h-3 text-red-400" />
          Launch Swarm Mission
        </button>
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
        {needsKey && (
          <form
            onSubmit={handleUnlock}
            className="border border-amber-500/45 bg-amber-500/[0.07] p-4 space-y-2.5"
          >
            <div className="flex items-center gap-2 font-mono text-[11px] tracking-[0.12em] text-amber-300 uppercase">
              <KeyRound className="w-3.5 h-3.5" />
              Operator Clearance Required
            </div>
            <p className="text-xs text-zinc-300">
              Sign into ShadowBroker Settings (or Aitherium SSO) for automatic unlock, or paste your
              ShadowBroker <code className="font-mono text-cyan-300">ADMIN_KEY</code> once for this
              browser session.
            </p>
            <div className="flex gap-2">
              <input
                type="password"
                value={adminKey}
                onChange={(e) => setAdminKey(e.target.value)}
                placeholder="ShadowBroker ADMIN_KEY"
                className="flex-1 bg-[#07080B] border border-white/20 px-3 py-1.5 font-mono text-xs text-white focus:border-cyan-400 outline-none"
              />
              <button
                type="submit"
                className="px-3.5 py-1.5 border border-cyan-400/60 bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-200 font-mono text-[10px] tracking-[0.14em] uppercase cursor-pointer"
              >
                Unlock
              </button>
            </div>
          </form>
        )}

        {errorMsg && (
          <div className="border border-red-500/50 bg-red-500/10 px-3.5 py-2.5 font-mono text-xs text-red-300">
            {errorMsg}
          </div>
        )}

        {/* TAB: SEALED VAULT */}
        {tab === 'vault' && (
          <div className="space-y-3">
            {dossiers.length === 0 && !loading && !needsKey && (
              <div className="border border-white/10 bg-[#0C0E13] p-6 text-center space-y-3">
                <div className="font-mono text-xs text-zinc-400">
                  No sealed intelligence dossiers in custody yet.
                </div>
                <button
                  type="button"
                  onClick={() => setTab('launch')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-red-500/60 bg-red-500/15 text-red-200 font-mono text-[10px] tracking-[0.14em] uppercase cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Launch First Swarm Mission
                </button>
              </div>
            )}

            {dossiers.map((d) => {
              const minted = mintedMap[d.dossier_id];
              const activeDrops = (d.drops || []).filter((x) => x.active).length;
              const primaryGeo = (d.geo_targets || [])[0];
              return (
                <div
                  key={d.dossier_id}
                  className="border border-white/[0.1] bg-[#0C0E13] p-4 space-y-3"
                >
                  <div className="flex items-start justify-between gap-2 flex-wrap">
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono text-xs font-bold tracking-[0.12em] text-white">
                          {d.codename}
                        </span>
                        <span
                          className={`px-2 py-0.5 border font-mono text-[9px] tracking-[0.12em] uppercase ${verdictBadgeClass(
                            d.verdict,
                          )}`}
                        >
                          {d.verdict}
                        </span>
                        <span className="px-1.5 py-0.5 border border-cyan-500/40 bg-cyan-500/10 font-mono text-[9px] text-cyan-300">
                          {d.confidence}%
                        </span>
                        {d.has_audio && (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 border border-emerald-500/40 bg-emerald-500/10 font-mono text-[9px] text-emerald-300">
                            <Volume2 className="w-2.5 h-2.5" />
                            TAPE
                          </span>
                        )}
                      </div>
                      <div className="text-sm text-zinc-200 mt-1">{d.title}</div>
                      <div className="font-mono text-[10px] text-zinc-500 mt-1">
                        {d.created_at} · Ed25519 {d.key_id || 'sealed'} · {activeDrops} active drop
                        {activeDrops === 1 ? '' : 's'}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 flex-wrap">
                    <button
                      type="button"
                      onClick={() => handleMintDrop(d.dossier_id, false)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 border border-cyan-400/50 bg-cyan-500/12 hover:bg-cyan-500/22 text-cyan-200 font-mono text-[10px] tracking-[0.1em] uppercase cursor-pointer"
                    >
                      <ExternalLink className="w-3 h-3" />
                      {copiedKey === `${d.dossier_id}-url` ? 'Link Copied!' : 'Open / Share Drop'}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleMintDrop(d.dossier_id, true)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 border border-red-500/55 bg-red-500/15 hover:bg-red-500/25 text-red-200 font-mono text-[10px] tracking-[0.1em] uppercase cursor-pointer"
                    >
                      <Flame className="w-3 h-3" />
                      1-View 45s Burn Drop
                    </button>
                    {primaryGeo && onFlyTo && (
                      <button
                        type="button"
                        onClick={() => {
                          onFlyTo(primaryGeo.lat, primaryGeo.lng, 9);
                          if (onClose) onClose();
                        }}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 border border-white/15 bg-[#10131A] hover:border-amber-400/50 text-amber-200 font-mono text-[10px] tracking-[0.1em] uppercase cursor-pointer"
                      >
                        <Crosshair className="w-3 h-3" />
                        Fly to Target
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handleShred(d.dossier_id, d.codename)}
                      className="ml-auto inline-flex items-center gap-1 px-2 py-1.5 border border-white/10 hover:border-red-500/60 text-zinc-400 hover:text-red-300 font-mono text-[10px] uppercase cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                      Shred
                    </button>
                  </div>

                  {minted && (
                    <div className="border border-cyan-500/35 bg-[#07080B] p-3 font-mono text-[11px] space-y-1.5">
                      <div className="text-emerald-300">
                        LIVE DEAD-DROP MINTED ({minted.auto_burn_seconds ? `1-VIEW · ${minted.auto_burn_seconds}s BURN` : 'SHAREABLE'})
                      </div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <a
                          href={minted.briefing_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-cyan-300 underline break-all"
                        >
                          Open IMF Briefing
                        </a>
                        <span className="text-zinc-600">·</span>
                        <a href={minted.package_zip_url} className="text-emerald-300 underline">
                          Download .ZIP
                        </a>
                        <span className="text-zinc-600">·</span>
                        <a
                          href={minted.markdown_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-zinc-300 underline"
                        >
                          1-Page .MD
                        </a>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* TAB: LAUNCH MISSION */}
        {tab === 'launch' && (
          <form onSubmit={handleLaunch} className="border border-white/[0.1] bg-[#0C0E13] p-4 space-y-3.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block">
                <span className="block font-mono text-[10px] tracking-[0.12em] text-zinc-400 uppercase mb-1">
                  Target Name *
                </span>
                <input
                  required
                  value={targetName}
                  onChange={(e) => setTargetName(e.target.value)}
                  placeholder="e.g. Jane Doe / Acme Corp"
                  className="w-full bg-[#07080B] border border-white/15 px-3 py-2 font-mono text-xs text-white focus:border-cyan-400 outline-none"
                />
              </label>
              <label className="block">
                <span className="block font-mono text-[10px] tracking-[0.12em] text-zinc-400 uppercase mb-1">
                  Operation Codename
                </span>
                <input
                  value={codename}
                  onChange={(e) => setCodename(e.target.value)}
                  placeholder="Auto (e.g. OP-ACME)"
                  className="w-full bg-[#07080B] border border-white/15 px-3 py-2 font-mono text-xs text-white focus:border-cyan-400 outline-none"
                />
              </label>
              <label className="block">
                <span className="block font-mono text-[10px] tracking-[0.12em] text-zinc-400 uppercase mb-1">
                  Target Domain
                </span>
                <input
                  value={targetDomain}
                  onChange={(e) => setTargetDomain(e.target.value)}
                  placeholder="e.g. acme.io"
                  className="w-full bg-[#07080B] border border-white/15 px-3 py-2 font-mono text-xs text-white focus:border-cyan-400 outline-none"
                />
              </label>
              <label className="block">
                <span className="block font-mono text-[10px] tracking-[0.12em] text-zinc-400 uppercase mb-1">
                  GitHub Handle (Optional)
                </span>
                <input
                  value={targetGithub}
                  onChange={(e) => setTargetGithub(e.target.value)}
                  placeholder="e.g. janedoe"
                  className="w-full bg-[#07080B] border border-white/15 px-3 py-2 font-mono text-xs text-white focus:border-cyan-400 outline-none"
                />
              </label>
              <label className="block">
                <span className="block font-mono text-[10px] tracking-[0.12em] text-zinc-400 uppercase mb-1">
                  Claimed Location (Optional)
                </span>
                <input
                  value={targetLocation}
                  onChange={(e) => setTargetLocation(e.target.value)}
                  placeholder="e.g. Milan, Italy"
                  className="w-full bg-[#07080B] border border-white/15 px-3 py-2 font-mono text-xs text-white focus:border-cyan-400 outline-none"
                />
              </label>
              <label className="block">
                <span className="block font-mono text-[10px] tracking-[0.12em] text-zinc-400 uppercase mb-1">
                  Cleared Recipients (CSV)
                </span>
                <input
                  value={recipients}
                  onChange={(e) => setRecipients(e.target.value)}
                  className="w-full bg-[#07080B] border border-white/15 px-3 py-2 font-mono text-xs text-white focus:border-cyan-400 outline-none"
                />
              </label>
            </div>

            <label className="block">
              <span className="block font-mono text-[10px] tracking-[0.12em] text-zinc-400 uppercase mb-1">
                Mission Context (Why we are vetting this target)
              </span>
              <textarea
                rows={3}
                value={missionContext}
                onChange={(e) => setMissionContext(e.target.value)}
                placeholder="e.g. Evaluating inbound partner claiming enterprise SaaS migration client; verify entity, technical bench, and competition."
                className="w-full bg-[#07080B] border border-white/15 px-3 py-2 font-mono text-xs text-white focus:border-cyan-400 outline-none"
              />
            </label>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block">
                <span className="block font-mono text-[10px] tracking-[0.12em] text-zinc-400 uppercase mb-1">
                  Dead-Drop Policy
                </span>
                <select
                  value={burnPolicy}
                  onChange={(e) => setBurnPolicy(e.target.value as 'standard' | 'imf_burn' | 'partner')}
                  className="w-full bg-[#07080B] border border-white/15 px-3 py-2 font-mono text-xs text-white outline-none"
                >
                  <option value="standard">Standard (25 views · 7d TTL · Manual Burn)</option>
                  <option value="imf_burn">Mission Impossible (1 view · 45s Auto-Burn)</option>
                  <option value="partner">Partner Share (50 views · 7d TTL)</option>
                </select>
              </label>
              <label className="block">
                <span className="block font-mono text-[10px] tracking-[0.12em] text-zinc-400 uppercase mb-1">
                  Spoken IMF Voice Tape (chatterbox:aither)
                </span>
                <select
                  value={synthesizeVoice ? 'true' : 'false'}
                  onChange={(e) => setSynthesizeVoice(e.target.value === 'true')}
                  className="w-full bg-[#07080B] border border-white/15 px-3 py-2 font-mono text-xs text-white outline-none"
                >
                  <option value="true">Enabled — Synthesize Aither Voice Tape</option>
                  <option value="false">Fast Mode — Evidence &amp; Text Only (~5s)</option>
                </select>
              </label>
            </div>

            <button
              type="submit"
              disabled={launching}
              className="w-full py-3 border border-red-500/80 bg-red-500/20 hover:bg-red-500/30 disabled:opacity-50 text-white font-mono text-xs font-bold tracking-[0.16em] uppercase cursor-pointer"
            >
              {launching
                ? 'SWARM COLLECTING + SYNTHESIZING + SEALING...'
                : 'LAUNCH IMF SWARM MISSION'}
            </button>

            {launchResult && (
              <div className="border border-emerald-500/50 bg-emerald-500/[0.07] p-3.5 font-mono text-xs space-y-2">
                <div className="text-emerald-300 font-bold">
                  SEALED: {launchResult.codename} · {launchResult.verdict} ({launchResult.confidence}%) ·
                  Ed25519 {launchResult.key_id}
                </div>
                <div className="flex items-center gap-3 flex-wrap">
                  <a
                    href={launchResult.drop.briefing_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-3 py-1.5 border border-cyan-400/60 bg-cyan-500/15 text-cyan-200 uppercase text-[10px] tracking-[0.12em]"
                  >
                    Open Live IMF Briefing
                  </a>
                  <a
                    href={launchResult.drop.package_zip_url}
                    className="px-3 py-1.5 border border-emerald-400/60 bg-emerald-500/15 text-emerald-200 uppercase text-[10px] tracking-[0.12em]"
                  >
                    Download Sealed .ZIP
                  </a>
                  <a
                    href={launchResult.drop.markdown_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-3 py-1.5 border border-white/20 text-zinc-200 uppercase text-[10px] tracking-[0.12em]"
                  >
                    1-Page .MD
                  </a>
                </div>
              </div>
            )}
          </form>
        )}
      </div>
    </div>
  );
}

export default function ImfDossiersDrawer({
  open,
  onOpenChange,
  onFlyTo,
}: {
  open: boolean;
  onOpenChange: (next: boolean) => void;
  onFlyTo?: (lat: number, lng: number, zoom?: number) => void;
}) {
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-[9600] flex justify-end bg-black/55 backdrop-blur-[2px]"
      onClick={() => onOpenChange(false)}
    >
      <div
        className="w-full max-w-[620px] h-full border-l border-white/[0.12] bg-[#07080B] shadow-[0_0_60px_rgba(0,0,0,0.85)]"
        onClick={(e) => e.stopPropagation()}
      >
        <ImfDossiersWorkspace onFlyTo={onFlyTo} onClose={() => onOpenChange(false)} />
      </div>
    </div>
  );
}
