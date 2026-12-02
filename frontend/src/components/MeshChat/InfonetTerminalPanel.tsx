'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, ExternalLink, Lock, Shield } from 'lucide-react';
import { beginInfonetTerminalSession } from '@/lib/infonetTerminalSession';
import { requestInfonetLeave } from '@/lib/infonetLeaveNotice';
import InfonetShell from '@/components/InfonetTerminal/InfonetShell';
import { friendlyInfonetError } from '@/mesh/friendlyError';
import { AIONYN_SIGN_IN_URL, type AitherCommsStatus } from './types';

/** Seconds since `running` became true, ticking once a second; 0 when idle. */
function useElapsedSeconds(running: boolean): number {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    if (!running) {
      setElapsed(0);
      return;
    }
    const started = Date.now();
    const timer = setInterval(() => setElapsed(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [running]);
  return elapsed;
}

function formatElapsed(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

function isLocalAdminKeyError(message: string): boolean {
  const lower = message.toLowerCase();
  return (
    lower.includes('admin key') ||
    lower.includes('operator access') ||
    lower.includes('401') ||
    lower.includes('403') ||
    lower.includes('forbidden')
  );
}

type Props = {
  active: boolean;
  expanded: boolean;
  wormholeBusy: boolean;
  launchGate?: string;
  operatorAuthenticated?: boolean;
  commsStatus?: AitherCommsStatus | null;
  onExpandedChange: (expanded: boolean) => void;
  onEnterWormhole: () => Promise<void>;
  onTeardown: () => void;
  onLaunchGateConsumed?: () => void;
  onOpenDeadDrop?: (peerId: string, options?: { showSas?: boolean }) => void;
};

function InfonetTrustStrip({
  bridgeReachable,
  bridgeStatus,
}: {
  bridgeReachable: boolean;
  bridgeStatus: string;
}) {
  return (
    <div className="flex items-center justify-between gap-2 px-3 py-1.5 bg-[#0C0E13] border-b border-amber-500/25 shrink-0">
      <div className="flex items-center gap-1.5 min-w-0">
        <AlertTriangle size={11} className="text-amber-400 shrink-0" />
        <span className="text-[10px] font-mono tracking-[0.14em] text-amber-300 uppercase truncate">
          UNAUDITED TOR TESTNET
        </span>
      </div>
      <span
        data-testid="infonet-bridge-status"
        className={`inline-flex items-center gap-1 px-1.5 py-0.5 text-[9px] font-mono tracking-[0.12em] border shrink-0 uppercase ${
          bridgeReachable
            ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
            : 'border-amber-500/35 bg-amber-500/10 text-amber-300'
        }`}
      >
        <span
          className={`w-1.5 h-1.5 rounded-full ${
            bridgeReachable ? 'bg-emerald-400' : 'bg-amber-400'
          }`}
        />
        relay-bridge: {bridgeStatus}
      </span>
    </div>
  );
}

function InfonetIntro({
  busy,
  status,
  error,
  operatorAuthenticated,
  bridgeReachable,
  bridgeStatus,
  onEnter,
}: {
  busy: boolean;
  status: string;
  error: string;
  operatorAuthenticated: boolean;
  bridgeReachable: boolean;
  bridgeStatus: string;
  onEnter: () => void;
}) {
  const hideAdminWarning = operatorAuthenticated && isLocalAdminKeyError(error);
  const displayError = hideAdminWarning ? '' : error;

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-[#07080B]">
      <InfonetTrustStrip bridgeReachable={bridgeReachable} bridgeStatus={bridgeStatus} />
      <div className="flex-1 min-h-0 flex flex-col items-center justify-center px-3 py-4 text-center">
        <div className="w-full max-w-sm border border-white/[0.08] bg-[#0C0E13] px-4 py-4">
          <div className="flex items-center justify-between gap-2 mb-2">
            <div className="text-xs font-mono tracking-[0.2em] text-amber-300">INFONET TERMINAL</div>
            <span className="px-1.5 py-0.5 text-[9px] font-mono tracking-wider border border-amber-500/40 bg-amber-500/10 text-amber-300">
              EXTERNAL LANE
            </span>
          </div>
          <p className="text-[11px] font-mono text-slate-400 leading-[1.6] text-left">
            External unaudited Tor testnet rooms via Wormhole &amp; infonet-relay-bridge. For sovereign AitherOS ops, use AITHER RELAY or AITHERMESH.
          </p>
          {status && !displayError && (
            <div className="mt-3 text-left text-[11px] font-mono text-cyan-300/85 leading-relaxed border border-cyan-900/35 bg-cyan-950/15 px-3 py-2">
              {status}
            </div>
          )}
          {displayError && (
            <div className="mt-3 text-left text-[11px] font-mono text-amber-300/90 leading-relaxed border border-amber-900/35 bg-amber-950/15 px-3 py-2">
              {displayError}
            </div>
          )}

          {operatorAuthenticated ? (
            <button
              type="button"
              onClick={onEnter}
              disabled={busy}
              className="mt-3 w-full px-4 py-2 text-xs font-mono tracking-[0.18em] text-amber-200 border border-amber-500/45 bg-amber-950/25 hover:bg-amber-950/45 hover:border-amber-400/60 disabled:opacity-60 transition-colors"
            >
              {busy ? 'OPENING…' : 'ENTER WORMHOLE'}
            </button>
          ) : (
            <div className="mt-3 space-y-2 text-left">
              <div className="border border-white/[0.08] bg-[#07080B] px-3 py-2 text-[11px] font-mono text-slate-300 flex items-start gap-2">
                <Lock size={12} className="text-cyan-400 shrink-0 mt-0.5" />
                <span>Sign in with Aionyn to activate Wormhole operator controls on this node.</span>
              </div>
              <a
                href={AIONYN_SIGN_IN_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-mono tracking-[0.16em] uppercase text-cyan-200 border border-cyan-500/50 bg-cyan-500/15 hover:bg-cyan-500/25 transition-colors"
              >
                Sign in with Aionyn
                <ExternalLink size={11} />
              </a>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export default function InfonetTerminalPanel({
  active,
  expanded,
  wormholeBusy,
  launchGate,
  operatorAuthenticated = false,
  commsStatus,
  onExpandedChange,
  onEnterWormhole,
  onTeardown,
  onLaunchGateConsumed,
  onOpenDeadDrop,
}: Props) {
  const [sessionActive, setSessionActive] = useState(false);
  const [laneBusy, setLaneBusy] = useState(false);
  const [laneError, setLaneError] = useState('');
  const [laneStatus, setLaneStatus] = useState('');
  const prepStartedRef = useRef(false);

  const shellOpen = active && sessionActive;
  const laneElapsed = useElapsedSeconds(laneBusy);

  const bridgeReachable = Boolean(commsStatus?.external_lanes?.infonet?.bridge_reachable);
  const bridgeStatus =
    commsStatus?.external_lanes?.infonet?.bridge_status || (bridgeReachable ? 'online' : 'offline');

  const resetSession = useCallback(() => {
    setSessionActive(false);
    setLaneBusy(false);
    setLaneError('');
    setLaneStatus('');
    prepStartedRef.current = false;
  }, []);

  useEffect(() => {
    if (active) return;
    resetSession();
    onTeardown();
  }, [active, onTeardown, resetSession]);

  useEffect(() => {
    if (!shellOpen) return;
    let cancelled = false;

    const connectParticipantNode = async () => {
      try {
        if (cancelled) return;
        await beginInfonetTerminalSession();
      } catch {
        // Remote viewers may not have local-operator rights.
      }
    };

    void connectParticipantNode();
    return () => {
      cancelled = true;
    };
  }, [shellOpen]);

  const startWormholeLane = useCallback(async () => {
    if (prepStartedRef.current) return;
    prepStartedRef.current = true;
    setLaneError('');
    setLaneStatus('Connecting privately over Tor… the first start can take up to a minute.');
    setLaneBusy(true);
    try {
      await onEnterWormhole();
      setLaneStatus('');
    } catch (err) {
      prepStartedRef.current = false;
      setSessionActive(false);
      setLaneError(friendlyInfonetError(err, 'Could not start the private connection. Try again.'));
      setLaneStatus('');
    } finally {
      setLaneBusy(false);
    }
  }, [onEnterWormhole]);

  const handleEnter = useCallback(() => {
    setLaneError('');
    setLaneStatus('');
    setSessionActive(true);
    onExpandedChange(true);
    void startWormholeLane();
  }, [onExpandedChange, startWormholeLane]);

  const handleShellClose = useCallback(() => {
    requestInfonetLeave(() => {
      resetSession();
      onTeardown();
    });
  }, [onTeardown, resetSession]);

  if (!active) {
    return (
      <div className="flex-1 min-h-0 flex flex-col items-center justify-center px-4 py-6 text-center bg-[#07080B]">
        <Shield size={16} className="text-amber-400 mb-2" />
        <div className="text-sm font-mono tracking-[0.2em] text-amber-300">INFONET TERMINAL</div>
        <div className="mt-2 text-[12px] font-mono text-slate-400 leading-relaxed">
          Expand Aither Comms to open the Wormhole testnet terminal.
        </div>
      </div>
    );
  }

  if (!sessionActive) {
    return (
      <InfonetIntro
        busy={laneBusy || wormholeBusy}
        status={laneStatus}
        error={laneError}
        operatorAuthenticated={operatorAuthenticated}
        bridgeReachable={bridgeReachable}
        bridgeStatus={bridgeStatus}
        onEnter={handleEnter}
      />
    );
  }

  const suppressAdminError = operatorAuthenticated && isLocalAdminKeyError(laneError);

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-[#07080B]">
      <InfonetTrustStrip bridgeReachable={bridgeReachable} bridgeStatus={bridgeStatus} />
      <div className="flex items-center justify-between gap-2 border-b border-white/[0.08] bg-[#0A0C11] px-2 py-1.5 shrink-0">
        <div className="min-w-0 text-[11px] font-mono tracking-[0.14em] text-amber-300/90 truncate">
          {laneBusy
            ? `connecting over tor · ${formatElapsed(laneElapsed)}${laneElapsed >= 90 ? ' · still working' : ''}`
            : 'infonet terminal'}
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {!expanded ? (
            <button
              type="button"
              onClick={() => onExpandedChange(true)}
              className="px-2 py-0.5 text-[10px] font-mono tracking-[0.12em] text-cyan-300 border border-cyan-800/40 hover:bg-cyan-950/30"
            >
              EXPAND
            </button>
          ) : (
            <button
              type="button"
              onClick={() => onExpandedChange(false)}
              className="px-2 py-0.5 text-[10px] font-mono tracking-[0.12em] text-cyan-300 border border-cyan-800/40 hover:bg-cyan-950/30"
            >
              SNAP
            </button>
          )}
          <button
            type="button"
            onClick={handleShellClose}
            className="px-2 py-0.5 text-[10px] font-mono tracking-[0.12em] text-slate-400 border border-slate-700/40 hover:bg-white/5"
          >
            LEAVE
          </button>
        </div>
      </div>

      {laneError && !suppressAdminError && (
        <div className="px-2 py-1 text-[11px] font-mono text-amber-300/90 border-b border-amber-900/30 bg-amber-950/15 shrink-0 flex items-center justify-between gap-2">
          <span>{laneError}</span>
          {!operatorAuthenticated && isLocalAdminKeyError(laneError) && (
            <a
              href={AIONYN_SIGN_IN_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="text-cyan-300 underline underline-offset-2 whitespace-nowrap shrink-0"
            >
              Sign in with Aionyn
            </a>
          )}
        </div>
      )}

      <div className="flex-1 min-h-0 min-w-0 overflow-hidden infonet-font">
        <InfonetShell
          isOpen={shellOpen}
          embedded
          launchGate={launchGate}
          onLaunchGateConsumed={onLaunchGateConsumed}
          onClose={handleShellClose}
          onOpenDeadDrop={onOpenDeadDrop}
        />
      </div>
    </div>
  );
}
