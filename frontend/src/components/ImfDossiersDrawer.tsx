'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  Ban,
  Check,
  Copy,
  Crosshair,
  Download,
  ExternalLink,
  FileCheck2,
  FileLock2,
  Flame,
  KeyRound,
  Layers,
  Lock,
  Package,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Users,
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
  awseal_tree_digest?: string;
  awshare_bundle?: string;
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

interface AwStackStatus {
  ok: boolean;
  bricks: {
    awiam: { active: boolean; subjects_total: number; subjects_active: number };
    awdit: { active: boolean; chain_ok: boolean; records: number; anchored: boolean; head: string };
    awseal: { active: boolean; alg: string; public_key: string };
    awshare: { active: boolean; bundles: number };
    awrtifact: { active: boolean; staged_releases: number; all_verified: boolean };
    awnest: { active: boolean; audience: string; fail_closed: boolean };
    awnboard: { active: boolean; gates: number; invitations: number; revoked: number };
    awtunnel: {
      active: boolean;
      rules_count: number;
      ingress_ok: boolean;
      findings_count: number;
      shadowbroker_origin: string;
      cloudflared_available: boolean;
    };
  };
}

interface AwTunnelCheckResult {
  matched: boolean;
  hostname: string;
  path: string;
  rule_index: number | null;
  rule: { hostname: string; path: string; origin: string } | null;
  wildcard_fallback: boolean;
  warning: string;
}

interface AwIamSubject {
  id: string;
  display: string;
  email: string;
  active: boolean;
  attrs: Record<string, string>;
}

interface AwditEntry {
  ts?: string;
  event?: string;
  hash?: string;
  [key: string]: unknown;
}

interface AwditSnapshot {
  verify: { ok: boolean; count: number; head: string; anchored: boolean; problems: string[] };
  entries: AwditEntry[];
}

interface AwShareBundle {
  name: string;
  digest: string;
  size: number;
  files: string[];
  sealed: boolean;
  created: string;
  manifest_file: string;
  archive_file: string;
}

interface AwRtifactStaged {
  release_tag: string;
  name: string;
  total_bytes: number;
  parts: number;
  sha256: string;
  verified: boolean;
}

interface AwnboardInviteRow {
  gate_id: string;
  dossier_id: string;
  invitation_id: string;
  to: string;
  uses_allowed: number;
  uses_spent: number;
  revoked: boolean;
  require_passcode: boolean;
  require_human: boolean;
  auto_burn_seconds: number;
  created_at: string;
}

interface AwnboardLedger {
  gate_count: number;
  invitation_count: number;
  invitations: AwnboardInviteRow[];
  grant_events: Record<string, unknown>[];
}

interface MintedInvite {
  gate_id: string;
  dossier_id: string;
  invitation_id: string;
  to: string;
  uses: number;
  require_passcode: boolean;
  require_human: boolean;
  auto_burn_seconds: number;
  invitation_token: string;
  gate_url: string;
  direct_gate_url: string;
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
      title="Open ShadowBroker IMF Intelligence Dossiers & 7-Brick aw* Sovereign Stack"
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
  const [tab, setTab] = useState<'vault' | 'launch' | 'awstack'>('vault');
  const [dossiers, setDossiers] = useState<DossierItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [needsKey, setNeedsKey] = useState(false);
  const [adminKey, setAdminKey] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [mintedMap, setMintedMap] = useState<Record<string, MintedDrop>>({});
  const [sealMap, setSealMap] = useState<
    Record<string, { ok: boolean; tree_digest?: string; public_key?: string; note?: string }>
  >({});
  const [stageMap, setStageMap] = useState<
    Record<string, { ok: boolean; release_tag: string; parts: number; verified: boolean }>
  >({});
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

  // 7-brick aw* stack state
  const [awLoading, setAwLoading] = useState(false);
  const [awStatus, setAwStatus] = useState<AwStackStatus | null>(null);
  const [awSubjects, setAwSubjects] = useState<AwIamSubject[]>([]);
  const [awAudit, setAwAudit] = useState<AwditSnapshot | null>(null);
  const [awBundles, setAwBundles] = useState<AwShareBundle[]>([]);
  const [awStaged, setAwStaged] = useState<AwRtifactStaged[]>([]);
  const [awBoard, setAwBoard] = useState<AwnboardLedger | null>(null);

  // awnboard invite form
  const [invDossierId, setInvDossierId] = useState('');
  const [invTo, setInvTo] = useState('');
  const [invPasscode, setInvPasscode] = useState('');
  const [invUses, setInvUses] = useState(1);
  const [invTtlHours, setInvTtlHours] = useState(72);
  const [invRequireHuman, setInvRequireHuman] = useState(true);
  const [invAutoBurn, setInvAutoBurn] = useState(false);
  const [invBusy, setInvBusy] = useState(false);
  const [mintedInvite, setMintedInvite] = useState<MintedInvite | null>(null);

  // awiam subject form
  const [iamId, setIamId] = useState('');
  const [iamDisplay, setIamDisplay] = useState('');
  const [iamEmail, setIamEmail] = useState('');
  const [iamRole, setIamRole] = useState<'analyst' | 'operator'>('analyst');
  const [issuedSession, setIssuedSession] = useState<{
    subject_id: string;
    token: string;
    ttl_s: number;
  } | null>(null);

  // awtunnel route check form
  const [tunHost, setTunHost] = useState('shadowbroker.aitherium.com');
  const [tunPath, setTunPath] = useState('/api/awstack/status');
  const [tunCheckRes, setTunCheckRes] = useState<AwTunnelCheckResult | null>(null);
  const [tunBusy, setTunBusy] = useState(false);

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

  const loadAwStack = useCallback(
    async (overrideKey?: string) => {
      setAwLoading(true);
      try {
        const hdrs = buildHeaders(overrideKey);
        const statusRes = await fetch('/api/awstack/status', { cache: 'no-store' });
        if (statusRes.ok) {
          setAwStatus((await statusRes.json()) as AwStackStatus);
        }
        const [iamRes, auditRes, shareRes, artRes, boardRes] = await Promise.all([
          fetch('/api/awstack/iam/subjects', { headers: hdrs, cache: 'no-store' }),
          fetch('/api/awstack/audit?limit=40', { headers: hdrs, cache: 'no-store' }),
          fetch('/api/awstack/share/bundles', { headers: hdrs, cache: 'no-store' }),
          fetch('/api/awstack/awrtifact/staged', { headers: hdrs, cache: 'no-store' }),
          fetch('/api/awstack/awnboard/ledger', { headers: hdrs, cache: 'no-store' }),
        ]);
        if (iamRes.status === 401 || iamRes.status === 403) {
          setNeedsKey(true);
          return;
        }
        if (iamRes.ok) {
          const d = await iamRes.json();
          setAwSubjects((d?.subjects || []) as AwIamSubject[]);
        }
        if (auditRes.ok) {
          const d = await auditRes.json();
          setAwAudit({ verify: d.verify, entries: d.entries || [] });
        }
        if (shareRes.ok) {
          const d = await shareRes.json();
          setAwBundles((d?.bundles || []) as AwShareBundle[]);
        }
        if (artRes.ok) {
          const d = await artRes.json();
          setAwStaged((d?.staged || []) as AwRtifactStaged[]);
        }
        if (boardRes.ok) {
          const d = await boardRes.json();
          setAwBoard(d as AwnboardLedger);
        }
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Failed loading aw* stack');
      } finally {
        setAwLoading(false);
      }
    },
    [buildHeaders],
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
        setInvDossierId((prev) => prev || active[0]?.dossier_id || '');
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
    loadAwStack();
  }, [loadDossiers, loadAwStack]);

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
    loadAwStack(k);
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

  const downloadAuthed = async (url: string, filename: string) => {
    setErrorMsg('');
    try {
      const hdrs = buildHeaders();
      delete hdrs['Content-Type'];
      const res = await fetch(url, { headers: hdrs, cache: 'no-store' });
      if (!res.ok) {
        setErrorMsg(`Download failed (HTTP ${res.status})`);
        return;
      }
      const blob = await res.blob();
      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objUrl;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(objUrl), 4000);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Download failed');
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

  const handleVerifyAwseal = async (dossierId: string) => {
    setErrorMsg('');
    try {
      let res = await fetch(`/api/awstack/seal/verify/${encodeURIComponent(dossierId)}`, {
        headers: buildHeaders(),
        cache: 'no-store',
      });
      if (res.status === 404) {
        // Legacy pre-awstack dossier: cleanly seal immutable payload + publish awshare bundle
        res = await fetch(`/api/awstack/seal/${encodeURIComponent(dossierId)}`, {
          method: 'POST',
          headers: buildHeaders(),
        });
      }
      if (res.status === 401 || res.status === 403) {
        setNeedsKey(true);
        return;
      }
      const data = await res.json();
      if (res.ok) {
        setSealMap((prev) => ({
          ...prev,
          [dossierId]: {
            ok: Boolean(data.ok),
            tree_digest: data.tree_digest || data.verify?.tree_digest || '',
            public_key: data.public_key || '',
            note: data.awshare?.name ? `awshare:${data.awshare.name}` : 'pure sealed_payload/',
          },
        }));
        loadAwStack();
      } else {
        setErrorMsg(data?.detail || `awseal check failed (HTTP ${res.status})`);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'awseal verify failed');
    }
  };

  const handleStageAwrtifact = async (dossierId: string) => {
    setErrorMsg('');
    try {
      const res = await fetch(`/api/awstack/awrtifact/stage/${encodeURIComponent(dossierId)}`, {
        method: 'POST',
        headers: buildHeaders(),
        body: JSON.stringify({}),
      });
      if (res.status === 401 || res.status === 403) {
        setNeedsKey(true);
        return;
      }
      const data = await res.json();
      if (res.ok) {
        setStageMap((prev) => ({
          ...prev,
          [dossierId]: {
            ok: Boolean(data.ok),
            release_tag: data.release_tag || dossierId,
            parts: (data.manifest?.parts || []).length,
            verified: Boolean(data.verify?.ok && data.seal_verify?.ok),
          },
        }));
        loadAwStack();
      } else {
        setErrorMsg(data?.detail || `awrtifact stage failed (HTTP ${res.status})`);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'awrtifact stage failed');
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
        loadAwStack();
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
        loadAwStack();
      } else {
        setErrorMsg(data?.detail || `Mission failed (HTTP ${res.status})`);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Mission request failed');
    } finally {
      setLaunching(false);
    }
  };

  const handleMintAwnboardInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!invDossierId || !invTo.trim()) return;
    setInvBusy(true);
    setErrorMsg('');
    setMintedInvite(null);
    try {
      const res = await fetch('/api/awstack/awnboard/invite', {
        method: 'POST',
        headers: buildHeaders(),
        body: JSON.stringify({
          dossier_id: invDossierId,
          to: invTo.trim(),
          uses: invUses,
          ttl_hours: invTtlHours,
          passcode: invPasscode.trim(),
          require_human: invRequireHuman,
          auto_burn_seconds: invAutoBurn ? 45 : 0,
        }),
      });
      if (res.status === 401 || res.status === 403) {
        setNeedsKey(true);
        return;
      }
      const data = await res.json();
      if (res.ok && data?.direct_gate_url) {
        setMintedInvite(data as MintedInvite);
        await copyText('awnboard-direct', data.direct_gate_url);
        setInvTo('');
        setInvPasscode('');
        loadAwStack();
      } else {
        setErrorMsg(data?.detail || `awnboard invite failed (HTTP ${res.status})`);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'awnboard invite failed');
    } finally {
      setInvBusy(false);
    }
  };

  const handleRevokeInvite = async (invitationId: string) => {
    setErrorMsg('');
    try {
      const res = await fetch('/api/awstack/awnboard/revoke', {
        method: 'POST',
        headers: buildHeaders(),
        body: JSON.stringify({ invitation_id: invitationId, reason: 'Revoked via ShadowBroker console' }),
      });
      if (res.ok) {
        loadAwStack();
      } else {
        setErrorMsg(`Revoke failed (HTTP ${res.status})`);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Revoke failed');
    }
  };

  const handleAddIamSubject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!iamId.trim()) return;
    setErrorMsg('');
    try {
      const res = await fetch('/api/awstack/iam/subjects', {
        method: 'POST',
        headers: buildHeaders(),
        body: JSON.stringify({
          subject_id: iamId.trim(),
          display: iamDisplay.trim() || iamId.trim(),
          email: iamEmail.trim(),
          role: iamRole,
          clearance: iamRole === 'operator' ? 'TOP_SECRET' : 'SECRET',
          active: true,
        }),
      });
      const data = await res.json();
      if (res.ok) {
        setIamId('');
        setIamDisplay('');
        setIamEmail('');
        loadAwStack();
      } else {
        setErrorMsg(data?.detail || `IAM subject create failed (HTTP ${res.status})`);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'IAM error');
    }
  };

  const handleIssueIamSession = async (subjectId: string) => {
    setErrorMsg('');
    try {
      const res = await fetch('/api/awstack/iam/sessions', {
        method: 'POST',
        headers: buildHeaders(),
        body: JSON.stringify({ subject_id: subjectId }),
      });
      const data = await res.json();
      if (res.ok && data?.token) {
        setIssuedSession({ subject_id: subjectId, token: data.token, ttl_s: data.ttl_s || 43200 });
        await copyText(`iam-${subjectId}`, data.token);
        loadAwStack();
      } else {
        setErrorMsg(data?.detail || data?.error || `Session issue failed (HTTP ${res.status})`);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Session issue failed');
    }
  };

  const handleDeactivateIamSubject = async (subjectId: string) => {
    if (!window.confirm(`Immediately deactivate awiam subject "${subjectId}" and invalidate ALL active sessions?`)) {
      return;
    }
    setErrorMsg('');
    try {
      const res = await fetch(`/api/awstack/iam/subjects/${encodeURIComponent(subjectId)}/deactivate`, {
        method: 'POST',
        headers: buildHeaders(),
      });
      if (res.ok) {
        loadAwStack();
      } else {
        setErrorMsg(`Deactivate failed (HTTP ${res.status})`);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Deactivate failed');
    }
  };

  const handleCheckTunnelRoute = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tunHost.trim()) return;
    setTunBusy(true);
    setErrorMsg('');
    try {
      const res = await fetch('/api/awstack/awtunnel/check', {
        method: 'POST',
        headers: buildHeaders(),
        body: JSON.stringify({ hostname: tunHost.trim(), path: tunPath.trim() || '/' }),
      });
      if (res.status === 401 || res.status === 403) {
        setNeedsKey(true);
        return;
      }
      const data = await res.json();
      if (res.ok) {
        setTunCheckRes(data as AwTunnelCheckResult);
      } else {
        setErrorMsg(data?.detail || `awtunnel check failed (HTTP ${res.status})`);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'awtunnel check failed');
    } finally {
      setTunBusy(false);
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

  const bricks = awStatus?.bricks;
  const activeBrickCount = bricks
    ? Object.values(bricks).filter((b) => b && b.active).length
    : 8;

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
              SWARM OSINT · LOCAL $0 LLM · CHATTERBOX VOICE · 8-BRICK AW* STACK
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
            onClick={() => {
              loadDossiers();
              loadAwStack();
            }}
            title="Refresh custody vault and 7-brick aw* stack"
            className="p-1.5 border border-white/15 bg-[#10131A] hover:border-cyan-400/50 text-zinc-300 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading || awLoading ? 'animate-spin text-cyan-400' : ''}`} />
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
      <div className="flex items-center gap-2 px-5 py-2.5 border-b border-white/[0.08] bg-[#0A0C10] overflow-x-auto">
        <button
          type="button"
          onClick={() => setTab('vault')}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 border font-mono text-[10px] tracking-[0.14em] uppercase cursor-pointer shrink-0 ${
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
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 border font-mono text-[10px] tracking-[0.14em] uppercase cursor-pointer shrink-0 ${
            tab === 'launch'
              ? 'border-red-500/70 bg-red-500/15 text-white'
              : 'border-white/10 bg-[#0E1117] text-zinc-400 hover:text-zinc-200'
          }`}
        >
          <Plus className="w-3 h-3 text-red-400" />
          Launch Swarm Mission
        </button>
        <button
          type="button"
          data-testid="awstack-tab-button"
          onClick={() => {
            setTab('awstack');
            loadAwStack();
          }}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 border font-mono text-[10px] tracking-[0.14em] uppercase cursor-pointer shrink-0 ${
            tab === 'awstack'
              ? 'border-cyan-400/70 bg-cyan-500/15 text-white'
              : 'border-white/10 bg-[#0E1117] text-zinc-400 hover:text-zinc-200'
          }`}
        >
          <Layers className="w-3 h-3 text-cyan-400" />
          AW* STACK ({activeBrickCount}/8)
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
              ShadowBroker <code className="font-mono text-cyan-300">ADMIN_KEY</code> (or{' '}
              <code className="font-mono text-cyan-300">awiam:&lt;session&gt;</code>) once for this
              browser session.
            </p>
            <div className="flex gap-2">
              <input
                type="password"
                value={adminKey}
                onChange={(e) => setAdminKey(e.target.value)}
                placeholder="ShadowBroker ADMIN_KEY or awiam:<session>"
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
              const sealCheck = sealMap[d.dossier_id];
              const stageCheck = stageMap[d.dossier_id];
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
                    <button
                      type="button"
                      onClick={() => {
                        setInvDossierId(d.dossier_id);
                        setTab('awstack');
                        loadAwStack();
                      }}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 border border-purple-400/45 bg-purple-500/10 hover:bg-purple-500/20 text-purple-200 font-mono text-[10px] tracking-[0.1em] uppercase cursor-pointer"
                    >
                      <Lock className="w-3 h-3" />
                      awnboard Gate
                    </button>
                    <button
                      type="button"
                      onClick={() => handleVerifyAwseal(d.dossier_id)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 border border-emerald-500/45 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-200 font-mono text-[10px] tracking-[0.1em] uppercase cursor-pointer"
                    >
                      <FileCheck2 className="w-3 h-3" />
                      Verify awseal
                    </button>
                    <button
                      type="button"
                      onClick={() => handleStageAwrtifact(d.dossier_id)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 border border-white/15 bg-[#10131A] hover:border-cyan-400/50 text-zinc-200 font-mono text-[10px] tracking-[0.1em] uppercase cursor-pointer"
                    >
                      <Package className="w-3 h-3 text-cyan-400" />
                      Stage awrtifact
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

                  {sealCheck && (
                    <div
                      className={`border px-3 py-2 font-mono text-[10.5px] ${
                        sealCheck.ok
                          ? 'border-emerald-500/45 bg-emerald-500/[0.08] text-emerald-200'
                          : 'border-red-500/45 bg-red-500/[0.08] text-red-200'
                      }`}
                    >
                      AWSEAL {sealCheck.ok ? 'VERIFIED OK' : 'FAILED'} · tree{' '}
                      {(sealCheck.tree_digest || '').slice(0, 18)}… · {sealCheck.note}
                    </div>
                  )}

                  {stageCheck && (
                    <div className="border border-cyan-500/40 bg-cyan-500/[0.08] px-3 py-2 font-mono text-[10.5px] text-cyan-200">
                      AWRTIFACT STAGED: {stageCheck.release_tag} · {stageCheck.parts} chunk
                      {stageCheck.parts === 1 ? '' : 's'} ·{' '}
                      {stageCheck.verified ? 'BYTE + AWSEAL VERIFIED' : 'CHECK REQUIRED'}
                    </div>
                  )}

                  {minted && (
                    <div className="border border-cyan-500/35 bg-[#07080B] p-3 font-mono text-[11px] space-y-1.5">
                      <div className="text-emerald-300">
                        LIVE DEAD-DROP MINTED (
                        {minted.auto_burn_seconds
                          ? `1-VIEW · ${minted.auto_burn_seconds}s BURN`
                          : 'SHAREABLE'}
                        )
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

        {/* TAB: AW* STACK (7 SOVEREIGN BRICKS) */}
        {tab === 'awstack' && (
          <div className="space-y-4">
            {/* 7-Brick Health Strip */}
            <div className="border border-white/[0.1] bg-[#0C0E13] p-4 space-y-3">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="font-mono text-[11px] font-bold tracking-[0.14em] text-cyan-300 uppercase">
                  SOVEREIGN 8-BRICK AW* TELEMETRY
                </div>
                {bricks?.awseal?.public_key && (
                  <button
                    type="button"
                    onClick={() => copyText('pubkey', bricks.awseal.public_key)}
                    className="inline-flex items-center gap-1 px-2 py-0.5 border border-white/15 bg-[#07080B] font-mono text-[10px] text-zinc-300 hover:border-cyan-400/50 cursor-pointer"
                  >
                    {copiedKey === 'pubkey' ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                    Ed25519 {bricks.awseal.public_key.slice(0, 12)}…
                  </button>
                )}
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {[
                  {
                    name: 'AWIAM',
                    ok: bricks?.awiam.active,
                    meta: bricks ? `${bricks.awiam.subjects_active}/${bricks.awiam.subjects_total} active` : '...',
                  },
                  {
                    name: 'AWDIT',
                    ok: bricks?.awdit.active && bricks?.awdit.chain_ok,
                    meta: bricks
                      ? `${bricks.awdit.records} recs · ${bricks.awdit.chain_ok ? 'CHAIN OK' : 'BROKEN'}`
                      : '...',
                  },
                  {
                    name: 'AWSEAL',
                    ok: bricks?.awseal.active,
                    meta: bricks ? `Ed25519 pure-dir` : '...',
                  },
                  {
                    name: 'AWSHARE',
                    ok: bricks?.awshare.active,
                    meta: bricks ? `${bricks.awshare.bundles} sealed bundles` : '...',
                  },
                  {
                    name: 'AWRTIFACT',
                    ok: bricks?.awrtifact.active && bricks?.awrtifact.all_verified,
                    meta: bricks ? `${bricks.awrtifact.staged_releases} staged` : '...',
                  },
                  {
                    name: 'AWNEST',
                    ok: bricks?.awnest.active,
                    meta: bricks?.awnest.fail_closed ? 'Fail-closed human' : '...',
                  },
                  {
                    name: 'AWNBOARD',
                    ok: bricks?.awnboard.active,
                    meta: bricks
                      ? `${bricks.awnboard.invitations} inv · ${bricks.awnboard.revoked} rev`
                      : '...',
                  },
                  {
                    name: 'AWTUNNEL',
                    ok: bricks?.awtunnel?.active && bricks?.awtunnel?.ingress_ok,
                    meta: bricks?.awtunnel
                      ? `${bricks.awtunnel.rules_count} rules · ${bricks.awtunnel.findings_count} err`
                      : '...',
                  },
                ].map((b) => (
                  <div
                    key={b.name}
                    className={`border p-2.5 bg-[#07080B] ${
                      b.ok ? 'border-emerald-500/35' : 'border-amber-500/40'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-[10px] font-bold tracking-[0.12em] text-white">
                        {b.name}
                      </span>
                      <span
                        className={`w-2 h-2 rounded-full ${
                          b.ok ? 'bg-emerald-400' : 'bg-amber-400'
                        }`}
                      />
                    </div>
                    <div className="font-mono text-[9.5px] text-zinc-400 mt-1 truncate">{b.meta}</div>
                  </div>
                ))}
              </div>
            </div>

            {/* AWNBOARD + AWNEST Named Front-Gate Invitation Minter */}
            <form
              onSubmit={handleMintAwnboardInvite}
              className="border border-white/[0.1] bg-[#0C0E13] p-4 space-y-3"
            >
              <div className="flex items-center gap-2 font-mono text-[11px] font-bold tracking-[0.14em] text-purple-300 uppercase">
                <Lock className="w-3.5 h-3.5" />
                AWNBOARD + AWNEST // Named Front-Gate Invitation
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <label className="block">
                  <span className="block font-mono text-[10px] text-zinc-400 uppercase mb-1">
                    Target Dossier
                  </span>
                  <select
                    value={invDossierId}
                    onChange={(e) => setInvDossierId(e.target.value)}
                    className="w-full bg-[#07080B] border border-white/15 px-2.5 py-1.5 font-mono text-xs text-white outline-none"
                  >
                    {dossiers.map((d) => (
                      <option key={d.dossier_id} value={d.dossier_id}>
                        {d.codename} ({d.dossier_id.slice(-8)})
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block">
                  <span className="block font-mono text-[10px] text-zinc-400 uppercase mb-1">
                    Exact Recipient Name / Email *
                  </span>
                  <input
                    required
                    value={invTo}
                    onChange={(e) => setInvTo(e.target.value)}
                    placeholder="e.g. chris@partner.io"
                    className="w-full bg-[#07080B] border border-white/15 px-2.5 py-1.5 font-mono text-xs text-white focus:border-purple-400 outline-none"
                  />
                </label>
                <label className="block">
                  <span className="block font-mono text-[10px] text-zinc-400 uppercase mb-1">
                    Optional Shared Passcode
                  </span>
                  <input
                    value={invPasscode}
                    onChange={(e) => setInvPasscode(e.target.value)}
                    placeholder="Leave blank if invite-only"
                    className="w-full bg-[#07080B] border border-white/15 px-2.5 py-1.5 font-mono text-xs text-white focus:border-purple-400 outline-none"
                  />
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <label className="block">
                    <span className="block font-mono text-[10px] text-zinc-400 uppercase mb-1">
                      Uses
                    </span>
                    <input
                      type="number"
                      min={1}
                      max={50}
                      value={invUses}
                      onChange={(e) => setInvUses(Math.max(1, Number(e.target.value) || 1))}
                      className="w-full bg-[#07080B] border border-white/15 px-2.5 py-1.5 font-mono text-xs text-white outline-none"
                    />
                  </label>
                  <label className="block">
                    <span className="block font-mono text-[10px] text-zinc-400 uppercase mb-1">
                      TTL (h)
                    </span>
                    <input
                      type="number"
                      min={1}
                      max={720}
                      value={invTtlHours}
                      onChange={(e) => setInvTtlHours(Math.max(1, Number(e.target.value) || 72))}
                      className="w-full bg-[#07080B] border border-white/15 px-2.5 py-1.5 font-mono text-xs text-white outline-none"
                    />
                  </label>
                </div>
              </div>
              <div className="flex items-center gap-4 flex-wrap font-mono text-[11px] text-zinc-300">
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={invRequireHuman}
                    onChange={(e) => setInvRequireHuman(e.target.checked)}
                    className="accent-cyan-400"
                  />
                  Require Human Presence (awnest)
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={invAutoBurn}
                    onChange={(e) => setInvAutoBurn(e.target.checked)}
                    className="accent-red-500"
                  />
                  45s Auto-Burn on Unlock
                </label>
              </div>
              <button
                type="submit"
                disabled={invBusy || !invDossierId}
                className="w-full py-2 border border-purple-400/70 bg-purple-500/20 hover:bg-purple-500/30 disabled:opacity-50 text-white font-mono text-[11px] font-bold tracking-[0.14em] uppercase cursor-pointer"
              >
                {invBusy ? 'MINTING NAMED FRONT-GATE...' : 'MINT REVOCABLE AWNBOARD INVITATION'}
              </button>

              {mintedInvite && (
                <div className="border border-emerald-500/45 bg-[#07080B] p-3 font-mono text-[11px] space-y-1.5">
                  <div className="text-emerald-300 font-bold">
                    FRONT-GATE MINTED FOR {mintedInvite.to} ({mintedInvite.invitation_id})
                  </div>
                  <div className="text-zinc-400 break-all text-[10px]">
                    {mintedInvite.direct_gate_url}
                  </div>
                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => copyText('awnboard-direct', mintedInvite.direct_gate_url)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 border border-cyan-400/50 bg-cyan-500/12 text-cyan-200 text-[10px] uppercase cursor-pointer"
                    >
                      <Copy className="w-3 h-3" />
                      {copiedKey === 'awnboard-direct' ? 'Copied!' : 'Copy Gate URL'}
                    </button>
                    <a
                      href={mintedInvite.direct_gate_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 px-2.5 py-1 border border-white/20 text-zinc-200 text-[10px] uppercase"
                    >
                      <ExternalLink className="w-3 h-3" />
                      Open Front Gate
                    </a>
                  </div>
                </div>
              )}

              {/* Active / Revoked Invitations Ledger */}
              {awBoard && awBoard.invitations.length > 0 && (
                <div className="overflow-x-auto border border-white/[0.08] bg-[#07080B]">
                  <table className="w-full text-left font-mono text-[10.5px]">
                    <thead className="border-b border-white/[0.08] text-zinc-400 uppercase text-[9.5px]">
                      <tr>
                        <th className="px-2.5 py-1.5">Addressee</th>
                        <th className="px-2.5 py-1.5">Rungs</th>
                        <th className="px-2.5 py-1.5">Uses</th>
                        <th className="px-2.5 py-1.5">State</th>
                        <th className="px-2.5 py-1.5 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.06]">
                      {awBoard.invitations.map((inv) => (
                        <tr key={inv.invitation_id}>
                          <td className="px-2.5 py-1.5 text-zinc-200">
                            <div>{inv.to}</div>
                            <div className="text-[9px] text-zinc-500">{inv.invitation_id}</div>
                          </td>
                          <td className="px-2.5 py-1.5 text-zinc-400">
                            INV{inv.require_passcode ? '+PASS' : ''}
                            {inv.require_human ? '+HUMAN' : ''}
                          </td>
                          <td className="px-2.5 py-1.5 text-zinc-300">
                            {inv.uses_spent}/{inv.uses_allowed}
                          </td>
                          <td className="px-2.5 py-1.5">
                            <span
                              className={`px-1.5 py-0.5 border text-[9px] uppercase ${
                                inv.revoked
                                  ? 'border-red-500/50 text-red-300 bg-red-500/10'
                                  : 'border-emerald-500/50 text-emerald-300 bg-emerald-500/10'
                              }`}
                            >
                              {inv.revoked ? 'REVOKED' : 'ACTIVE'}
                            </span>
                          </td>
                          <td className="px-2.5 py-1.5 text-right">
                            {!inv.revoked && (
                              <button
                                type="button"
                                onClick={() => handleRevokeInvite(inv.invitation_id)}
                                className="inline-flex items-center gap-1 px-2 py-0.5 border border-red-500/45 text-red-300 hover:bg-red-500/15 text-[9.5px] uppercase cursor-pointer"
                              >
                                <Ban className="w-2.5 h-2.5" />
                                Revoke
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </form>

            {/* AWIAM Analyst Directory & Instant-Revocation Sessions */}
            <div className="border border-white/[0.1] bg-[#0C0E13] p-4 space-y-3">
              <div className="flex items-center gap-2 font-mono text-[11px] font-bold tracking-[0.14em] text-cyan-300 uppercase">
                <Users className="w-3.5 h-3.5" />
                AWIAM // Operator &amp; Analyst Directory
              </div>
              <form onSubmit={handleAddIamSubject} className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                <input
                  required
                  value={iamId}
                  onChange={(e) => setIamId(e.target.value)}
                  placeholder="subject_id"
                  className="bg-[#07080B] border border-white/15 px-2.5 py-1.5 font-mono text-xs text-white outline-none"
                />
                <input
                  value={iamDisplay}
                  onChange={(e) => setIamDisplay(e.target.value)}
                  placeholder="Display Name"
                  className="bg-[#07080B] border border-white/15 px-2.5 py-1.5 font-mono text-xs text-white outline-none"
                />
                <select
                  value={iamRole}
                  onChange={(e) => setIamRole(e.target.value as 'analyst' | 'operator')}
                  className="bg-[#07080B] border border-white/15 px-2.5 py-1.5 font-mono text-xs text-white outline-none"
                >
                  <option value="analyst">analyst (SECRET)</option>
                  <option value="operator">operator (TOP_SECRET)</option>
                </select>
                <button
                  type="submit"
                  className="px-3 py-1.5 border border-cyan-400/60 bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-200 font-mono text-[10px] uppercase cursor-pointer"
                >
                  Add Subject
                </button>
              </form>

              {issuedSession && (
                <div className="border border-cyan-500/45 bg-[#07080B] p-2.5 font-mono text-[10.5px] space-y-1">
                  <div className="text-emerald-300">
                    AWIAM SESSION ISSUED FOR {issuedSession.subject_id} (TTL {issuedSession.ttl_s}s)
                  </div>
                  <div className="text-zinc-300 break-all">
                    X-Awiam-Session: {issuedSession.token}
                  </div>
                </div>
              )}

              <div className="overflow-x-auto border border-white/[0.08] bg-[#07080B]">
                <table className="w-full text-left font-mono text-[10.5px]">
                  <thead className="border-b border-white/[0.08] text-zinc-400 uppercase text-[9.5px]">
                    <tr>
                      <th className="px-2.5 py-1.5">Subject</th>
                      <th className="px-2.5 py-1.5">Role</th>
                      <th className="px-2.5 py-1.5">State</th>
                      <th className="px-2.5 py-1.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.06]">
                    {awSubjects.map((s) => (
                      <tr key={s.id}>
                        <td className="px-2.5 py-1.5 text-zinc-200">
                          {s.id} <span className="text-zinc-500">({s.display})</span>
                        </td>
                        <td className="px-2.5 py-1.5 text-zinc-400">{s.attrs?.role || 'analyst'}</td>
                        <td className="px-2.5 py-1.5">
                          <span
                            className={`px-1.5 py-0.5 border text-[9px] uppercase ${
                              s.active
                                ? 'border-emerald-500/50 text-emerald-300 bg-emerald-500/10'
                                : 'border-red-500/50 text-red-300 bg-red-500/10'
                            }`}
                          >
                            {s.active ? 'ACTIVE' : 'DEACTIVATED'}
                          </span>
                        </td>
                        <td className="px-2.5 py-1.5 text-right space-x-1.5">
                          {s.active && (
                            <>
                              <button
                                type="button"
                                onClick={() => handleIssueIamSession(s.id)}
                                className="px-2 py-0.5 border border-cyan-400/45 text-cyan-200 hover:bg-cyan-500/15 text-[9.5px] uppercase cursor-pointer"
                              >
                                {copiedKey === `iam-${s.id}` ? 'Copied' : 'Issue Session'}
                              </button>
                              {s.id !== 'david' && (
                                <button
                                  type="button"
                                  onClick={() => handleDeactivateIamSubject(s.id)}
                                  className="px-2 py-0.5 border border-red-500/45 text-red-300 hover:bg-red-500/15 text-[9.5px] uppercase cursor-pointer"
                                >
                                  Deactivate
                                </button>
                              )}
                            </>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* AWSHARE Bundles & AWRTIFACT Staged Releases */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="border border-white/[0.1] bg-[#0C0E13] p-4 space-y-2.5">
                <div className="font-mono text-[11px] font-bold tracking-[0.14em] text-emerald-300 uppercase">
                  AWSHARE // Sealed Bundles ({awBundles.length})
                </div>
                {awBundles.length === 0 ? (
                  <div className="font-mono text-[10.5px] text-zinc-500">
                    No awshare bundles yet. Click &ldquo;Verify awseal&rdquo; on any dossier or launch a mission.
                  </div>
                ) : (
                  <div className="space-y-2 max-h-56 overflow-y-auto">
                    {awBundles.map((b) => (
                      <div key={b.name} className="border border-white/[0.08] bg-[#07080B] p-2.5 font-mono text-[10.5px]">
                        <div className="text-zinc-100 font-bold truncate">{b.name}</div>
                        <div className="text-[9.5px] text-zinc-500 truncate">
                          sha256 {b.digest.slice(0, 18)}… · {(b.size / 1024).toFixed(1)} KB
                        </div>
                        <div className="flex items-center gap-2 mt-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              downloadAuthed(
                                `/api/awstack/share/${encodeURIComponent(b.name)}/manifest`,
                                b.manifest_file,
                              )
                            }
                            className="inline-flex items-center gap-1 px-2 py-0.5 border border-white/15 text-zinc-300 hover:border-cyan-400/50 text-[9.5px] cursor-pointer"
                          >
                            <Download className="w-2.5 h-2.5" />
                            .awshare.json
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              downloadAuthed(
                                `/api/awstack/share/${encodeURIComponent(b.name)}/archive`,
                                b.archive_file,
                              )
                            }
                            className="inline-flex items-center gap-1 px-2 py-0.5 border border-emerald-500/45 text-emerald-300 hover:bg-emerald-500/15 text-[9.5px] cursor-pointer"
                          >
                            <Download className="w-2.5 h-2.5" />
                            .tar.gz
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="border border-white/[0.1] bg-[#0C0E13] p-4 space-y-2.5">
                <div className="font-mono text-[11px] font-bold tracking-[0.14em] text-cyan-300 uppercase">
                  AWRTIFACT // Staged Releases ({awStaged.length})
                </div>
                {awStaged.length === 0 ? (
                  <div className="font-mono text-[10.5px] text-zinc-500">
                    No staged releases yet. Click &ldquo;Stage awrtifact&rdquo; on any dossier in Sealed Vault.
                  </div>
                ) : (
                  <div className="space-y-2 max-h-56 overflow-y-auto">
                    {awStaged.map((s) => (
                      <div key={s.release_tag} className="border border-white/[0.08] bg-[#07080B] p-2.5 font-mono text-[10.5px]">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-zinc-100 font-bold truncate">{s.release_tag}</span>
                          <span
                            className={`px-1.5 py-0.5 border text-[9px] uppercase ${
                              s.verified
                                ? 'border-emerald-500/50 text-emerald-300'
                                : 'border-red-500/50 text-red-300'
                            }`}
                          >
                            {s.verified ? 'VERIFIED' : 'DRIFT'}
                          </span>
                        </div>
                        <div className="text-[9.5px] text-zinc-400 truncate mt-0.5">
                          {s.name} · {s.parts} part{s.parts === 1 ? '' : 's'} ·{' '}
                          {(s.total_bytes / 1024).toFixed(1)} KB
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* AWTUNNEL Ingress Validator & Route Simulator */}
            <form
              onSubmit={handleCheckTunnelRoute}
              className="border border-white/[0.1] bg-[#0C0E13] p-4 space-y-2.5"
            >
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="font-mono text-[11px] font-bold tracking-[0.14em] text-cyan-300 uppercase">
                  AWTUNNEL // Fleet Ingress Guard &amp; Route Simulator
                </div>
                {bricks?.awtunnel && (
                  <span
                    className={`px-2 py-0.5 border font-mono text-[9.5px] uppercase ${
                      bricks.awtunnel.ingress_ok
                        ? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-300'
                        : 'border-red-500/50 bg-red-500/10 text-red-300'
                    }`}
                  >
                    {bricks.awtunnel.rules_count} RULES · {bricks.awtunnel.findings_count} FINDINGS
                  </span>
                )}
              </div>
              {bricks?.awtunnel?.shadowbroker_origin && (
                <div className="font-mono text-[10px] text-zinc-400">
                  shadowbroker.aitherium.com →{' '}
                  <span className="text-emerald-300">{bricks.awtunnel.shadowbroker_origin}</span>
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-5 gap-2">
                <input
                  required
                  value={tunHost}
                  onChange={(e) => setTunHost(e.target.value)}
                  placeholder="hostname (e.g. shadowbroker.aitherium.com)"
                  className="sm:col-span-2 bg-[#07080B] border border-white/15 px-2.5 py-1.5 font-mono text-xs text-white outline-none"
                />
                <input
                  value={tunPath}
                  onChange={(e) => setTunPath(e.target.value)}
                  placeholder="path (e.g. /api/awstack/status)"
                  className="sm:col-span-2 bg-[#07080B] border border-white/15 px-2.5 py-1.5 font-mono text-xs text-white outline-none"
                />
                <button
                  type="submit"
                  disabled={tunBusy}
                  className="px-3 py-1.5 border border-cyan-400/60 bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-200 font-mono text-[10px] uppercase cursor-pointer"
                >
                  {tunBusy ? 'Checking…' : 'Check Route'}
                </button>
              </div>
              {tunCheckRes && (
                <div
                  className={`border px-3 py-2 font-mono text-[10.5px] ${
                    !tunCheckRes.matched
                      ? 'border-red-500/50 bg-red-500/[0.08] text-red-200'
                      : tunCheckRes.wildcard_fallback
                        ? 'border-amber-500/50 bg-amber-500/[0.08] text-amber-200'
                        : 'border-emerald-500/45 bg-emerald-500/[0.08] text-emerald-200'
                  }`}
                >
                  {tunCheckRes.matched && tunCheckRes.rule ? (
                    <>
                      RULE #{tunCheckRes.rule_index}: {tunCheckRes.rule.hostname}{' '}
                      {tunCheckRes.rule.path} → {tunCheckRes.rule.origin}
                      {tunCheckRes.warning ? ` · ⚠ ${tunCheckRes.warning}` : ' · EXACT MATCH'}
                    </>
                  ) : (
                    tunCheckRes.warning
                  )}
                </div>
              )}
            </form>

            {/* AWDIT Hash-Chained Audit Ledger */}
            <div className="border border-white/[0.1] bg-[#0C0E13] p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="font-mono text-[11px] font-bold tracking-[0.14em] text-amber-300 uppercase">
                  AWDIT // Hash-Chained Audit Ledger
                </div>
                {awAudit && (
                  <span
                    className={`px-2 py-0.5 border font-mono text-[9.5px] uppercase ${
                      awAudit.verify.ok
                        ? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-300'
                        : 'border-red-500/50 bg-red-500/10 text-red-300'
                    }`}
                  >
                    {awAudit.verify.ok ? 'CHAIN VERIFIED' : 'CHAIN TAMPERED'} · {awAudit.verify.count} RECS · HEAD{' '}
                    {awAudit.verify.head.slice(0, 12)}
                  </span>
                )}
              </div>
              <div className="max-h-56 overflow-y-auto border border-white/[0.08] bg-[#07080B] divide-y divide-white/[0.06] font-mono text-[10px]">
                {!awAudit || awAudit.entries.length === 0 ? (
                  <div className="p-3 text-zinc-500">No audit records yet.</div>
                ) : (
                  awAudit.entries.map((e, idx) => (
                    <div key={`${e.hash || idx}`} className="px-3 py-1.5 flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <span className="text-cyan-300 font-bold">{String(e.event || 'event')}</span>{' '}
                        <span className="text-zinc-400 break-all">
                          {Object.entries(e)
                            .filter(([k]) => !['ts', 'event', 'hash', 'prev', 'seq'].includes(k))
                            .map(([k, v]) => `${k}=${String(v)}`)
                            .join(' · ')}
                        </span>
                      </div>
                      <span className="text-zinc-500 shrink-0 text-[9px]">
                        {String(e.ts || '').slice(11, 19)}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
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
        className="w-full max-w-[680px] h-full border-l border-white/[0.12] bg-[#07080B] shadow-[0_0_60px_rgba(0,0,0,0.85)]"
        onClick={(e) => e.stopPropagation()}
      >
        <ImfDossiersWorkspace onFlyTo={onFlyTo} onClose={() => onOpenChange(false)} />
      </div>
    </div>
  );
}
