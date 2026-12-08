"""awstack_service.py — ShadowBroker Sovereign 8-Brick aw* Integration Engine.

Wires all 8 genuine Aither World bricks directly into ShadowBroker (zero stubs, fail-closed):
  1. awiam     — Operator/analyst directory & instant-revocation session store
  2. awdit     — Append-only hash-chained audit ledger with anchor & integrity verification
  3. awseal    — Canonical Ed25519 directory signing & pure-directory verification
  4. awshare   — Content-addressed sealed verifiable bundle publication & fetch
  5. awrtifact — Byte-verified chunked release artifact staging, manifest validation & signing
  6. awnest    — Fail-closed human-presence gate with Ed25519 replay-protected attestations
  7. awnboard  — Named, passcode/human-gated, individually-revocable front gates for IMF Dossiers
  8. awtunnel  — Cloudflare Tunnel ingress validation, route simulation & safe ephemeral connector
"""

from __future__ import annotations

import hashlib
import hmac
import json
import logging
import os
import re
import secrets
import shutil
import threading
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import awdit
import awiam
import awnboard
import awnest
import awseal
import awshare
import awtunnel
from awrtifact import manifest as awrtifact_manifest
from awrtifact import sealing as awrtifact_sealing
from awrtifact import split as awrtifact_split
from awrtifact import verify as awrtifact_verify
from awtunnel import cli as awtunnel_cli

logger = logging.getLogger("services.awstack_service")

_LOCK = threading.RLock()
_AWNEST_AUDIENCE = "shadowbroker.aitherium.com"
_CHALLENGE_TTL_S = 600.0
_PENDING_CHALLENGES: dict[str, dict[str, Any]] = {}


def _utc_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def awstack_root() -> Path:
    env_dir = os.environ.get("SHADOWBROKER_AWSTACK_DIR", "").strip()
    if env_dir:
        root = Path(env_dir)
    else:
        base = Path(os.environ.get("SHADOWBROKER_DATA_DIR", "/app/data"))
        root = base / "awstack"
    root.mkdir(parents=True, exist_ok=True)
    return root


def _signing_secret() -> str:
    """Derive a stable persistent signing secret for awnboard/awnest (fail-closed)."""
    env_sec = (
        os.environ.get("SHADOWBROKER_AWSTACK_SECRET", "").strip()
        or os.environ.get("OPENCLAW_HMAC_SECRET", "").strip()
        or os.environ.get("ADMIN_KEY", "").strip()
    )
    if env_sec:
        return hashlib.sha256(f"shadowbroker:awstack:v1:{env_sec}".encode("utf-8")).hexdigest()
    key_file = awstack_root() / "awstack_hmac.key"
    if not key_file.is_file():
        key_file.write_text(secrets.token_hex(32), encoding="utf-8")
        try:
            os.chmod(key_file, 0o600)
        except OSError:
            pass
    return key_file.read_text(encoding="utf-8").strip()


# ---------------------------------------------------------------------------
# 1. AWDIT — Append-only hash-chained audit ledger
# ---------------------------------------------------------------------------

def awdit_log_path() -> Path:
    p = awstack_root() / "awdit.jsonl"
    p.parent.mkdir(parents=True, exist_ok=True)
    return p


def audit_record(event: str, **fields: Any) -> dict[str, Any]:
    """Append one tamper-evident hash-chained record to ShadowBroker's awdit ledger."""
    with _LOCK:
        clean_fields = {k: v for k, v in fields.items() if v is not None}
        rec = awdit.append(awdit_log_path(), event, **clean_fields)
        return dict(rec)


def audit_verify() -> dict[str, Any]:
    """Cryptographically verify the entire awdit hash chain and anchor."""
    with _LOCK:
        p = awdit_log_path()
        if not p.is_file():
            return {"ok": True, "count": 0, "head": awdit.GENESIS, "problems": [], "anchored": False}
        res = awdit.verify(p)
        anchor = awdit.read_anchor(p)
        return {
            "ok": bool(res.ok),
            "count": int(res.count),
            "head": str(res.head),
            "problems": list(res.problems),
            "anchored": bool(res.anchored),
            "anchor": anchor,
        }


def audit_tail(limit: int = 50) -> list[dict[str, Any]]:
    with _LOCK:
        p = awdit_log_path()
        if not p.is_file():
            return []
        rows = list(awdit.read(p))
        return rows[-max(1, min(int(limit), 500)) :][::-1]


# ---------------------------------------------------------------------------
# 2. AWIAM — Directory & instant-revocation sessions
# ---------------------------------------------------------------------------

_SESSIONS_CACHE: tuple[str, awiam.Directory, awiam.Sessions] | None = None


def _get_iam() -> tuple[awiam.Directory, awiam.Sessions]:
    global _SESSIONS_CACHE
    dir_path = awstack_root() / "awiam_directory.json"
    key = str(dir_path.resolve())
    if _SESSIONS_CACHE is not None and _SESSIONS_CACHE[0] == key:
        return _SESSIONS_CACHE[1], _SESSIONS_CACHE[2]
    directory = awiam.Directory(dir_path)
    if not dir_path.is_file():
        directory.put(
            awiam.Subject(
                id="david",
                display="Director David",
                email="david@aitherium.com",
                active=True,
                attrs={"role": "operator", "clearance": "TOP_SECRET"},
            )
        )
    sessions = awiam.Sessions(directory, ttl=43200)
    _SESSIONS_CACHE = (key, directory, sessions)
    return directory, sessions


def iam_list_subjects() -> list[dict[str, Any]]:
    with _LOCK:
        directory, _ = _get_iam()
        return [
            {
                "id": s.id,
                "display": s.display,
                "email": s.email,
                "active": bool(s.active),
                "attrs": dict(s.attrs or {}),
            }
            for s in directory.list()
        ]


def iam_put_subject(
    subject_id: str,
    *,
    display: str = "",
    email: str = "",
    role: str = "analyst",
    clearance: str = "SECRET",
    active: bool = True,
) -> dict[str, Any]:
    sid = subject_id.strip()
    if not sid:
        raise ValueError("subject_id is required")
    with _LOCK:
        directory, _ = _get_iam()
        subj = directory.put(
            awiam.Subject(
                id=sid,
                display=display.strip() or sid,
                email=email.strip(),
                active=bool(active),
                attrs={"role": role.strip() or "analyst", "clearance": clearance.strip() or "SECRET"},
            )
        )
        audit_record("awiam.subject_put", subject_id=subj.id, role=role, active=bool(active))
        return {
            "id": subj.id,
            "display": subj.display,
            "email": subj.email,
            "active": bool(subj.active),
            "attrs": dict(subj.attrs or {}),
        }


def iam_deactivate_subject(subject_id: str) -> dict[str, Any]:
    with _LOCK:
        directory, _ = _get_iam()
        changed = bool(directory.deactivate(subject_id.strip()))
        audit_record("awiam.subject_deactivated", subject_id=subject_id.strip(), changed=changed)
        return {"ok": True, "subject_id": subject_id.strip(), "deactivated": changed}


def iam_issue_session(subject_id: str) -> dict[str, Any]:
    with _LOCK:
        _, sessions = _get_iam()
        token = sessions.issue(subject_id.strip())
        if not token:
            audit_record("awiam.session_refused", subject_id=subject_id.strip(), reason="inactive_or_unknown")
            return {"ok": False, "error": f"Subject {subject_id!r} not found or inactive"}
        audit_record("awiam.session_issued", subject_id=subject_id.strip(), token_prefix=token[:10])
        return {"ok": True, "subject_id": subject_id.strip(), "token": token, "ttl_s": 43200}


def iam_revoke_session(token: str) -> dict[str, Any]:
    with _LOCK:
        _, sessions = _get_iam()
        revoked = bool(sessions.revoke(token.strip()))
        audit_record("awiam.session_revoked", token_prefix=token.strip()[:10], revoked=revoked)
        return {"ok": True, "revoked": revoked}


def iam_resolve_session(token: str) -> dict[str, Any]:
    """Resolve an awiam session token immediately; honors instant deactivation/revocation."""
    tok = (token or "").strip()
    if not tok:
        return {"ok": False, "subject_id": None, "reason": "missing_token"}
    with _LOCK:
        directory, sessions = _get_iam()
        res = sessions.resolve(tok)
        if not res.ok or not res.subject_id:
            return {"ok": False, "subject_id": None, "reason": str(res.reason)}
        subj = directory.get(res.subject_id)
        if subj is None or not subj.active:
            return {"ok": False, "subject_id": res.subject_id, "reason": "subject_inactive"}
        return {
            "ok": True,
            "subject_id": subj.id,
            "display": subj.display,
            "email": subj.email,
            "role": (subj.attrs or {}).get("role", "analyst"),
            "clearance": (subj.attrs or {}).get("clearance", "SECRET"),
            "reason": str(res.reason),
        }


# ---------------------------------------------------------------------------
# 3. AWSEAL — Canonical Ed25519 Directory Sealing (Pure-Dir Invariant)
# ---------------------------------------------------------------------------

def awseal_key_path() -> Path:
    kp = awstack_root() / "awseal.key"
    if not kp.is_file():
        awseal.keygen(kp)
        try:
            os.chmod(kp, 0o600)
        except OSError:
            pass
    return kp


def awseal_pubkey_hex() -> str:
    return str(awseal.public_key_hex(path=awseal_key_path()))


def awseal_sign_directory(sealed_dir: Path, *, subject: str, meta: dict[str, Any] | None = None) -> dict[str, Any]:
    """Sign a pure directory (containing ONLY immutable artifacts, zero runtime state) with real awseal."""
    kp = awseal_key_path()
    seal = awseal.sign(sealed_dir, key_path=kp, subject=subject, meta=meta or {})
    seal_path = awseal.write(seal, sealed_dir)
    verify_res = awseal.verify(sealed_dir, expect_key=seal.public_key)
    audit_record(
        "awseal.signed",
        subject=subject,
        tree_digest=seal.tree_digest,
        public_key=seal.public_key[:16],
        file_count=len(seal.files),
        verified=bool(verify_res.get("ok")),
    )
    return {
        "ok": bool(verify_res.get("ok")),
        "seal_path": str(seal_path),
        "version": seal.version,
        "subject": seal.subject,
        "tree_digest": seal.tree_digest,
        "public_key": seal.public_key,
        "signature": seal.signature,
        "created": seal.created,
        "files": dict(seal.files),
        "verify": verify_res,
    }


def awseal_verify_directory(sealed_dir: Path, *, expect_key: str | None = None) -> dict[str, Any]:
    key = expect_key or awseal_pubkey_hex()
    res = awseal.verify(sealed_dir, expect_key=key)
    audit_record(
        "awseal.verified",
        dir_name=sealed_dir.name,
        ok=bool(res.get("ok")),
        tree_digest=res.get("tree_digest", ""),
    )
    return dict(res)


# ---------------------------------------------------------------------------
# 4. AWSHARE — Content-Addressed Verifiable Sealed Bundles
# ---------------------------------------------------------------------------

def awshare_out_dir() -> Path:
    d = awstack_root() / "awshare"
    d.mkdir(parents=True, exist_ok=True)
    return d


def awshare_publish_directory(
    sealed_dir: Path,
    *,
    bundle_name: str,
    meta: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Publish a sealed dossier directory as an awshare verifiable content-addressed bundle."""
    out_dir = awshare_out_dir()
    kp = awseal_key_path()
    manifest = awshare.publish(
        sealed_dir,
        out_dir,
        name=bundle_name,
        seal=True,
        key_path=kp,
        meta=meta or {},
    )
    manifest_file = out_dir / f"{bundle_name}{awshare.MANIFEST_SUFFIX}"
    archive_file = out_dir / f"{bundle_name}{awshare.ARCHIVE_SUFFIX}"
    audit_record(
        "awshare.published",
        bundle_name=bundle_name,
        digest=manifest.digest,
        size=manifest.size,
        sealed=bool(manifest.sealed),
    )
    return {
        "ok": True,
        "name": manifest.name,
        "digest": manifest.digest,
        "size": manifest.size,
        "files": list(manifest.files),
        "sealed": bool(manifest.sealed),
        "created": manifest.created,
        "manifest_file": manifest_file.name,
        "archive_file": archive_file.name,
        "public_key": awseal_pubkey_hex(),
    }


def awshare_list_bundles() -> list[dict[str, Any]]:
    out_dir = awshare_out_dir()
    items: list[dict[str, Any]] = []
    for mf in sorted(out_dir.glob(f"*{awshare.MANIFEST_SUFFIX}"), reverse=True):
        try:
            m = awshare.load_manifest(mf)
            items.append({
                "name": m.name,
                "digest": m.digest,
                "size": m.size,
                "files": list(m.files),
                "sealed": bool(m.sealed),
                "created": m.created,
                "manifest_file": mf.name,
                "archive_file": f"{m.name}{awshare.ARCHIVE_SUFFIX}",
            })
        except Exception:
            continue
    return items


# ---------------------------------------------------------------------------
# 5. AWRTIFACT — Chunked Verifiable Release Staging & Signed Set Manifest
# ---------------------------------------------------------------------------

def awrtifact_stage_root() -> Path:
    d = awstack_root() / "awrtifact"
    d.mkdir(parents=True, exist_ok=True)
    return d


def awrtifact_stage_artifact(
    src_file: Path,
    *,
    release_tag: str,
    part_size: int = 1024 * 1024,
) -> dict[str, Any]:
    """Chunk an artifact with real awrtifact.split_file, validate & verify parts, and awseal-sign the set."""
    if not src_file.is_file():
        raise FileNotFoundError(f"Artifact not found: {src_file}")
    safe_tag = "".join(c if c.isalnum() or c in "._-" else "-" for c in release_tag.strip())[:64] or "stage"
    stage_dir = awrtifact_stage_root() / safe_tag
    if stage_dir.exists():
        shutil.rmtree(stage_dir, ignore_errors=True)
    stage_dir.mkdir(parents=True, exist_ok=True)

    manifest_dict = awrtifact_split.split_file(src_file, part_size=max(65536, int(part_size)), out_dir=stage_dir)
    awrtifact_manifest.validate(manifest_dict)
    manifest_path = stage_dir / f"{src_file.name}.awrtifact.json"
    awrtifact_manifest.write(manifest_dict, manifest_path)
    verify_res = awrtifact_verify.verify_manifest(manifest_dict, stage_dir)

    # Seal the entire staged chunk + manifest directory cleanly with awseal
    seal_res = awseal_sign_directory(
        stage_dir,
        subject=f"awrtifact:{safe_tag}",
        meta={"release_tag": safe_tag, "file_name": src_file.name, "sha256": manifest_dict.get("sha256", "")},
    )
    audit_record(
        "awrtifact.staged",
        release_tag=safe_tag,
        file_name=src_file.name,
        parts=len(manifest_dict.get("parts") or []),
        total_bytes=manifest_dict.get("total", manifest_dict.get("total_bytes")),
        verified=bool(verify_res.get("ok")),
        seal_verified=bool(seal_res.get("ok")),
    )
    return {
        "ok": bool(verify_res.get("ok") and seal_res.get("ok")),
        "release_tag": safe_tag,
        "stage_dir": str(stage_dir),
        "manifest_path": str(manifest_path),
        "seal_path": seal_res.get("seal_path", ""),
        "manifest": manifest_dict,
        "verify": verify_res,
        "seal_verify": seal_res.get("verify", {}),
    }


def awrtifact_list_staged() -> list[dict[str, Any]]:
    root = awrtifact_stage_root()
    out: list[dict[str, Any]] = []
    for d in sorted(root.iterdir(), reverse=True):
        if not d.is_dir():
            continue
        mfs = list(d.glob("*.awrtifact.json"))
        if not mfs:
            continue
        try:
            m = awrtifact_manifest.load(mfs[0])
            v = awrtifact_verify.verify_manifest(m, d)
            out.append({
                "release_tag": d.name,
                "name": m.get("name"),
                "total_bytes": m.get("total", m.get("total_bytes")),
                "parts": len(m.get("parts") or []),
                "sha256": m.get("sha256"),
                "verified": bool(v.get("ok")),
            })
        except Exception:
            continue
    return out


# ---------------------------------------------------------------------------
# 6. AWNEST — Fail-Closed Human-Presence Gate & Ed25519 Attestations
# ---------------------------------------------------------------------------

def _get_nest() -> tuple[awnest.Nest, awnest.Ed25519Key, awnest.FileSeen]:
    kp = awseal_key_path()
    # Derive a dedicated Ed25519 private key (32 raw bytes) for awnest from awseal key material
    seed = hashlib.sha256(b"awnest:ed25519:" + kp.read_bytes()).digest()
    ed_key = awnest.Ed25519Key(private=seed)
    seen_dir = awstack_root() / "awnest_seen"
    seen_dir.mkdir(parents=True, exist_ok=True)
    seen = awnest.FileSeen(seen_dir)
    policy = awnest.Policy(min_score=65, max_age_s=3600, min_signals=1, allow_agents=False)
    nest = awnest.Nest(audience=_AWNEST_AUDIENCE, policy=policy, key=ed_key, seen=seen)
    return nest, ed_key, seen


def awnest_create_challenge(subject: str = "visitor") -> dict[str, Any]:
    """Issue a real awnest.select() human-presence challenge set."""
    challenges = awnest.select(n=2)
    cid = f"nest_{secrets.token_hex(8)}"
    now = time.time()
    with _LOCK:
        # Prune stale challenges
        expired = [k for k, v in _PENDING_CHALLENGES.items() if now - v["issued_at"] > _CHALLENGE_TTL_S]
        for k in expired:
            _PENDING_CHALLENGES.pop(k, None)
        _PENDING_CHALLENGES[cid] = {
            "subject": subject.strip() or "visitor",
            "issued_at": now,
            "challenges": challenges,
        }
    return {
        "challenge_id": cid,
        "audience": _AWNEST_AUDIENCE,
        "expires_in_s": int(_CHALLENGE_TTL_S),
        "challenges": [
            {"id": c.id, "category": c.category, "prompt": c.prompt}
            for c in challenges
        ],
    }


def awnest_attest_answers(
    *,
    challenge_id: str,
    subject: str,
    answers: dict[str, str],
    declared_agent: bool = False,
    context: str = "",
) -> dict[str, Any]:
    """Evaluate human-presence answers fail-closed via real awnest.check_answers + Nest.issue."""
    subj = subject.strip() or "visitor"
    with _LOCK:
        rec = _PENDING_CHALLENGES.pop(challenge_id, None)
    if rec is None:
        audit_record("awnest.refused", subject=subj, reason="unknown_or_expired_challenge")
        return {"ok": False, "verdict": "uncertain", "reason": "Challenge not found or expired"}

    challenges = rec["challenges"]
    if declared_agent:
        assessment = awnest.assess([awnest.Evidence(kind=awnest.DECLARED_AGENT, source="caller")])
        audit_record("awnest.refused", subject=subj, verdict=assessment.verdict.value, reason="declared_agent")
        return {"ok": False, "verdict": assessment.verdict.value, "reasons": list(assessment.reasons)}

    try:
        awnest.check_answers(challenges, answers)
    except ValueError as exc:
        audit_record("awnest.refused", subject=subj, reason=str(exc))
        return {"ok": False, "verdict": "uncertain", "reason": str(exc)}

    # Score substantive natural-language depth fail-closed (minimum 2 thoughtful answers)
    non_trivial = [a.strip() for a in answers.values() if len(a.strip().split()) >= 4]
    if len(non_trivial) < len(challenges):
        audit_record("awnest.refused", subject=subj, reason="answers_too_short")
        return {
            "ok": False,
            "verdict": "uncertain",
            "reason": "Answers must be genuine multi-word human responses (at least 4 words per prompt).",
        }

    score = min(96, 72 + sum(min(12, len(a.split())) for a in non_trivial))
    evidence = [
        awnest.Evidence(
            kind="challenge",
            score=score,
            source="shadowbroker.awnest_gate",
            detail=f"passed {len(challenges)} awnest prompts",
        )
    ]
    nest, _, _ = _get_nest()
    assessment = nest.admit(evidence=evidence, subject=subj, context=context or None)
    if assessment.verdict != awnest.Verdict.HUMAN:
        audit_record("awnest.refused", subject=subj, verdict=assessment.verdict.value, score=assessment.score)
        return {
            "ok": False,
            "verdict": assessment.verdict.value,
            "score": assessment.score,
            "reasons": list(assessment.reasons),
        }

    # Mint BOTH Ed25519 attestation (for offline strangers) AND awnboard-compatible HMAC attestation
    ed_token = nest.issue(subj, assessment, ttl_s=3600.0, method="challenge", context=context or None)
    hmac_token = awnest.mint(
        awnest.HmacKey(_signing_secret()),
        sub=subj,
        aud=_AWNEST_AUDIENCE,
        verdict=assessment.verdict,
        score=assessment.score,
        ttl_s=3600.0,
        method="challenge",
        ctx=context or None,
    )
    audit_record(
        "awnest.attested",
        subject=subj,
        verdict=assessment.verdict.value,
        score=assessment.score,
        context=context or "",
    )
    return {
        "ok": True,
        "verdict": assessment.verdict.value,
        "score": assessment.score,
        "audience": _AWNEST_AUDIENCE,
        "token_ed25519": ed_token,
        "token_gate": hmac_token,
    }


def awnest_verify_token(token: str, *, subject: str | None = None, context: str | None = None) -> dict[str, Any]:
    _, ed_key, _ = _get_nest()
    for label, key in (("ed25519", ed_key), ("hmac", awnest.HmacKey(_signing_secret()))):
        try:
            att = awnest.verify(token.strip(), key, audience=_AWNEST_AUDIENCE, subject=subject, context=context)
            return {
                "ok": True,
                "alg": label,
                "sub": att.sub,
                "aud": att.aud,
                "verdict": att.verdict.value,
                "score": att.score,
                "method": att.method,
                "exp": att.exp,
            }
        except awnest.AttestationError:
            continue
    return {"ok": False, "error": "Invalid, expired, or audience-mismatched awnest attestation"}


# ---------------------------------------------------------------------------
# 7. AWNBOARD — Named, Passcode/Human-Gated, Individually-Revocable Front Gates
# ---------------------------------------------------------------------------

def _awnboard_gates_path() -> Path:
    return awstack_root() / "awnboard_gates.json"


def _awnboard_ledger() -> awnboard.GrantLedger:
    return awnboard.GrantLedger(awstack_root() / "awnboard_grants.jsonl")


def _awnboard_signer() -> awnboard.HmacSigner:
    return awnboard.HmacSigner(_signing_secret())


def _load_gates() -> dict[str, Any]:
    p = _awnboard_gates_path()
    if not p.is_file():
        return {}
    try:
        return json.loads(p.read_text(encoding="utf-8"))
    except Exception:
        return {}


def _save_gates(gates: dict[str, Any]) -> None:
    p = _awnboard_gates_path()
    tmp = p.with_suffix(f".tmp.{secrets.token_hex(4)}")
    tmp.write_text(json.dumps(gates, indent=2, ensure_ascii=False), encoding="utf-8")
    os.replace(tmp, p)


def awnboard_issue_invite(
    *,
    dossier_id: str,
    to: str,
    uses: int = 1,
    ttl_hours: int = 72,
    passcode: str = "",
    require_human: bool = False,
    auto_burn_seconds: int = 0,
    note: str = "",
    public_base_url: str = "https://shadowbroker.aitherium.com",
) -> dict[str, Any]:
    """Create/attach an awnboard front gate for a dossier and mint a named invitation."""
    recipient = to.strip()
    if not recipient:
        raise ValueError("Recipient 'to' is required for awnboard invitation")
    gate_id = f"gate_{dossier_id}"
    signer = _awnboard_signer()
    inv_token = awnboard.invite(
        signer,
        gate=gate_id,
        to=recipient,
        uses=max(1, int(uses)),
        ttl_s=max(300.0, float(ttl_hours) * 3600.0),
        note=note.strip(),
    )
    parsed = awnboard.read_invitation(inv_token, signer, gate=gate_id)

    passcode_salt = ""
    passcode_digest = ""
    if passcode.strip():
        passcode_salt = secrets.token_hex(12)
        passcode_digest = awnboard.hash_passcode(passcode.strip(), salt=passcode_salt)

    with _LOCK:
        gates = _load_gates()
        gate_cfg = gates.get(gate_id) or {
            "gate_id": gate_id,
            "dossier_id": dossier_id,
            "created_at": _utc_iso(),
            "invitations": {},
        }
        gate_cfg["invitations"][parsed.id] = {
            "invitation_id": parsed.id,
            "to": recipient,
            "uses": parsed.uses,
            "note": parsed.note,
            "created_at": _utc_iso(),
            "exp": parsed.exp,
            "require_passcode": bool(passcode_digest),
            "passcode_salt": passcode_salt,
            "passcode_digest": passcode_digest,
            "require_human": bool(require_human),
            "auto_burn_seconds": max(0, int(auto_burn_seconds)),
        }
        gates[gate_id] = gate_cfg
        _save_gates(gates)

    audit_record(
        "awnboard.invite_issued",
        gate_id=gate_id,
        dossier_id=dossier_id,
        invitation_id=parsed.id,
        to=recipient,
        uses=parsed.uses,
        require_passcode=bool(passcode_digest),
        require_human=bool(require_human),
    )
    base = public_base_url.rstrip("/")
    return {
        "ok": True,
        "gate_id": gate_id,
        "dossier_id": dossier_id,
        "invitation_id": parsed.id,
        "to": recipient,
        "uses": parsed.uses,
        "require_passcode": bool(passcode_digest),
        "require_human": bool(require_human),
        "auto_burn_seconds": max(0, int(auto_burn_seconds)),
        "invitation_token": inv_token,
        "gate_url": f"{base}/api/awstack/awnboard/gate/{gate_id}",
        "direct_gate_url": f"{base}/api/awstack/awnboard/gate/{gate_id}?inv={inv_token}",
    }


def awnboard_admit_visitor(
    *,
    gate_id: str,
    claimed_as: str,
    invitation_token: str,
    passcode: str = "",
    human_token: str = "",
    public_base_url: str = "https://shadowbroker.aitherium.com",
) -> dict[str, Any]:
    """Evaluate every awnboard requirement rung (Invited + optional Passcode + optional VerifiedHuman).

    If all rungs pass, mints a freshly scoped 1-use ShadowBroker dead-drop URL for the dossier!
    If ANY rung fails, fails closed and logs the refusal to awdit.
    """
    with _LOCK:
        gates = _load_gates()
        gate_cfg = gates.get(gate_id)
    if not gate_cfg:
        return {"ok": False, "admitted": False, "error": f"Gate {gate_id!r} not found"}

    signer = _awnboard_signer()
    ledger = _awnboard_ledger()

    # Inspect invitation metadata to build exact per-invitation requirement ladder
    inv_meta: dict[str, Any] = {}
    try:
        inv_obj = awnboard.read_invitation(invitation_token.strip(), signer, gate=gate_id)
        inv_meta = (gate_cfg.get("invitations") or {}).get(inv_obj.id) or {}
    except Exception:
        inv_meta = {}

    reqs: list[Any] = []
    if inv_meta.get("require_passcode") and inv_meta.get("passcode_digest"):
        reqs.append(awnboard.Passcode(inv_meta["passcode_digest"], salt=inv_meta["passcode_salt"]))
    if inv_meta.get("require_human"):
        reqs.append(awnboard.VerifiedHuman(audience=_AWNEST_AUDIENCE, secret=_signing_secret(), min_score=65))
    reqs.append(awnboard.Invited(gate=gate_id, signer=signer, ledger=ledger, match="casefold"))

    gate = awnboard.Gate(gate_id, target=gate_cfg["dossier_id"], requirements=reqs)
    presented = {
        "as": claimed_as.strip(),
        "subject": claimed_as.strip(),
        "invitation": invitation_token.strip(),
        "passcode": passcode.strip(),
        "attestation": human_token.strip(),
    }
    admission = gate.admit(presented)
    checks_out = [
        {"name": c.name, "met": bool(c.met), "why": c.why, "remedy": c.remedy, "detail": c.detail}
        for c in admission.checks
    ]

    if not admission.admitted:
        audit_record(
            "awnboard.refused",
            gate_id=gate_id,
            dossier_id=gate_cfg["dossier_id"],
            claimed_as=claimed_as.strip(),
            failed=[c["name"] for c in checks_out if not c["met"]],
        )
        return {
            "ok": False,
            "admitted": False,
            "gate_id": gate_id,
            "checks": checks_out,
        }

    # Admitted! Mint a scoped dead-drop token bound to this admitted visitor
    from services.dossier_service import mint_drop_link

    drop = mint_drop_link(
        dossier_id=gate_cfg["dossier_id"],
        recipient=f"{claimed_as.strip()} (awnboard verified)",
        max_views=2,
        ttl_hours=24,
        auto_burn_seconds=int(inv_meta.get("auto_burn_seconds") or 0),
        public_base_url=public_base_url,
    )
    audit_record(
        "awnboard.admitted",
        gate_id=gate_id,
        dossier_id=gate_cfg["dossier_id"],
        subject=claimed_as.strip(),
        invitation_id=inv_meta.get("invitation_id", ""),
    )
    return {
        "ok": True,
        "admitted": True,
        "gate_id": gate_id,
        "dossier_id": gate_cfg["dossier_id"],
        "subject": claimed_as.strip(),
        "checks": checks_out,
        "drop": drop,
    }


def awnboard_revoke_invitation(invitation_id: str, reason: str = "Revoked by operator") -> dict[str, Any]:
    inv_id = invitation_id.strip()
    if not inv_id:
        raise ValueError("invitation_id is required")
    ledger = _awnboard_ledger()
    ledger.revoke(inv_id, reason=reason)
    audit_record("awnboard.revoked", invitation_id=inv_id, reason=reason)
    return {"ok": True, "invitation_id": inv_id, "revoked": True, "reason": reason}


def awnboard_ledger_snapshot() -> dict[str, Any]:
    ledger = _awnboard_ledger()
    gates = _load_gates()
    invitations: list[dict[str, Any]] = []
    for gid, g in gates.items():
        for inv_id, meta in (g.get("invitations") or {}).items():
            invitations.append({
                "gate_id": gid,
                "dossier_id": g.get("dossier_id"),
                "invitation_id": inv_id,
                "to": meta.get("to"),
                "uses_allowed": meta.get("uses"),
                "uses_spent": ledger.uses(inv_id),
                "revoked": ledger.is_revoked(inv_id),
                "require_passcode": bool(meta.get("require_passcode")),
                "require_human": bool(meta.get("require_human")),
                "auto_burn_seconds": int(meta.get("auto_burn_seconds") or 0),
                "created_at": meta.get("created_at"),
            })
    return {
        "gate_count": len(gates),
        "invitation_count": len(invitations),
        "invitations": sorted(invitations, key=lambda x: str(x.get("created_at") or ""), reverse=True),
        "grant_events": ledger.all()[-40:][::-1],
    }


def get_gate_public_info(gate_id: str) -> dict[str, Any] | None:
    """Safe non-leaking public descriptor for the awnboard front-gate login form."""
    gates = _load_gates()
    g = gates.get(gate_id)
    if not g:
        return None
    invs = list((g.get("invitations") or {}).values())
    return {
        "gate_id": gate_id,
        "dossier_id": g.get("dossier_id"),
        "any_passcode": any(bool(i.get("require_passcode")) for i in invs),
        "any_human": any(bool(i.get("require_human")) for i in invs),
    }


# ---------------------------------------------------------------------------
# 8. AWTUNNEL — Ingress Rule Validation, Route Simulation & Safe Connector
# ---------------------------------------------------------------------------

# Ports that must NEVER be exposed through an unauthenticated quick tunnel
# (enforces the awtunnel operating doctrine fail-closed).
_AWTUNNEL_FORBIDDEN_FLEET_PORTS = frozenset({
    5432, 6379, 8001, 8084, 8098, 8124, 8125, 8126, 8150, 8182, 8205, 8240, 8362, 8768, 8786, 9000, 9001, 10000, 10001,
})
_ACTIVE_QUICK_TUNNEL: awtunnel.AitherTunnel | None = None
_ACTIVE_QUICK_META: dict[str, Any] = {}


def awtunnel_config_path() -> Path | None:
    env_p = os.environ.get("SHADOWBROKER_CLOUDFLARED_CONFIG", "").strip()
    candidates = [
        Path(env_p) if env_p else None,
        Path("/app/cloudflared-config.yml"),
        Path("/etc/cloudflared/config.yml"),
    ]
    for p in candidates:
        if p and p.is_file():
            return p
    return None


def _awtunnel_load_live_rules() -> tuple[list[dict[str, Any]], str]:
    cfg = awtunnel_config_path()
    if cfg is not None:
        rules = awtunnel_cli.load_rules(str(cfg), cloudflared=True)
        return rules, str(cfg)
    return [
        {
            "hostname": "shadowbroker.aitherium.com",
            "path": "^/",
            "origin": "http://aitheros-shadowbroker-frontend:3000",
        }
    ], "inline:default"


def _host_matches(pattern: str, hostname: str) -> tuple[bool, bool]:
    """Return (matched, is_wildcard) following Cloudflare Tunnel hostname rules."""
    p = pattern.strip().lower()
    h = hostname.strip().lower()
    if p == h:
        return True, False
    if p.startswith("*."):
        suffix = p[1:]
        if h.endswith(suffix) and len(h) > len(suffix):
            return True, True
    return False, False


def awtunnel_audit_ingress(*, resolve: bool = False) -> dict[str, Any]:
    """Validate the live fleet cloudflared ingress rules using real awtunnel.validate_rules()."""
    rules, source = _awtunnel_load_live_rules()
    res = awtunnel.validate_rules(rules, resolve=resolve)
    findings = [
        {
            "category": f.category,
            "message": f.message,
            "rule_index": f.rule_index,
            "conflicting_rule_index": f.conflicting_rule_index,
        }
        for f in res.findings
    ]
    sb_routes = [r for r in rules if "shadowbroker" in str(r.get("hostname", "")).lower()]
    return {
        "ok": bool(res.ok),
        "source": source,
        "rules_count": len(rules),
        "findings_count": len(findings),
        "findings": findings,
        "shadowbroker_routes": sb_routes,
        "cloudflared_available": bool(shutil.which("cloudflared")),
        "quick_tunnel": awtunnel_quick_status(),
    }


def awtunnel_check_route(hostname: str, path: str = "/") -> dict[str, Any]:
    """Evaluate which live cloudflared ingress rule serves (hostname, path), flagging wildcard fallthrough."""
    host = hostname.strip().lower()
    if not host:
        raise ValueError("hostname is required")
    req_path = path.strip() or "/"
    if not req_path.startswith("/"):
        req_path = "/" + req_path

    rules, source = _awtunnel_load_live_rules()
    for idx, r in enumerate(rules):
        matched_host, is_wildcard = _host_matches(str(r.get("hostname", "")), host)
        if not matched_host:
            continue
        pat = str(r.get("path") or "^/")
        try:
            path_ok = bool(re.search(pat, req_path))
        except re.error:
            path_ok = req_path.startswith(pat)
        if path_ok:
            return {
                "ok": True,
                "matched": True,
                "source": source,
                "hostname": host,
                "path": req_path,
                "rule_index": idx,
                "rule": r,
                "wildcard_fallback": is_wildcard,
                "warning": (
                    f"Unmapped hostname {host!r} fell through to wildcard rule {r.get('hostname')!r} -> {r.get('origin')!r}"
                    if is_wildcard
                    else ""
                ),
            }
    return {
        "ok": True,
        "matched": False,
        "source": source,
        "hostname": host,
        "path": req_path,
        "rule_index": None,
        "rule": None,
        "wildcard_fallback": False,
        "warning": f"No ingress rule matched {host}{req_path} (would hit catch-all 404)",
    }


def awtunnel_validate_custom(rules_data: list[dict[str, Any]], *, resolve: bool = False) -> dict[str, Any]:
    """Run real awtunnel.validate_rules() against caller-supplied candidate rules (fail-closed)."""
    if not isinstance(rules_data, list) or not rules_data:
        raise ValueError("rules must be a non-empty list of {hostname, path, origin} dicts")
    res = awtunnel.validate_rules(rules_data, resolve=resolve)
    findings = [
        {
            "category": f.category,
            "message": f.message,
            "rule_index": f.rule_index,
            "conflicting_rule_index": f.conflicting_rule_index,
        }
        for f in res.findings
    ]
    audit_record(
        "awtunnel.validated",
        rules_count=len(rules_data),
        ok=bool(res.ok),
        findings_count=len(findings),
        categories=",".join(sorted({f["category"] for f in findings})) if findings else "",
    )
    return {
        "ok": bool(res.ok),
        "rules_count": len(rules_data),
        "findings_count": len(findings),
        "findings": findings,
    }


def awtunnel_quick_status() -> dict[str, Any]:
    with _LOCK:
        active = bool(_ACTIVE_QUICK_TUNNEL and _ACTIVE_QUICK_TUNNEL.is_connected)
        return {
            "cloudflared_available": bool(shutil.which("cloudflared")),
            "running": active,
            "url": _ACTIVE_QUICK_TUNNEL.public_url if active and _ACTIVE_QUICK_TUNNEL else None,
            "meta": dict(_ACTIVE_QUICK_META) if active else {},
        }


async def awtunnel_quick_start(*, port: int = 8000, host: str = "127.0.0.1", protocol: str = "http") -> dict[str, Any]:
    """Start a guarded ephemeral Cloudflare Quick Tunnel via real awtunnel.AitherTunnel.

    Fail-closed guardrail: refuses any forbidden fleet port (8150, 8182, 8001, etc.).
    """
    global _ACTIVE_QUICK_TUNNEL, _ACTIVE_QUICK_META
    if int(port) in _AWTUNNEL_FORBIDDEN_FLEET_PORTS:
        audit_record("awtunnel.quick_refused", port=int(port), reason="forbidden_fleet_port")
        raise ValueError(f"Refused: port {port} is a protected fleet port and cannot be exposed via unauthenticated quick tunnel")
    if protocol not in ("http", "https"):
        raise ValueError("protocol must be 'http' or 'https'")
    if not shutil.which("cloudflared"):
        raise RuntimeError("cloudflared binary not available inside this container (fleet ingress runs in dedicated aitheros-cloudflared container)")
    with _LOCK:
        if _ACTIVE_QUICK_TUNNEL and _ACTIVE_QUICK_TUNNEL.is_connected:
            return {"ok": True, "already_running": True, **awtunnel_quick_status()}
    tun = awtunnel.AitherTunnel(local_port=int(port), local_host=host, protocol=protocol)
    url = await tun.start()
    with _LOCK:
        _ACTIVE_QUICK_TUNNEL = tun
        _ACTIVE_QUICK_META = {"port": int(port), "host": host, "protocol": protocol, "started_at": _utc_iso()}
    audit_record("awtunnel.quick_started", port=int(port), protocol=protocol, url=url)
    return {"ok": True, "running": True, "url": url, "meta": dict(_ACTIVE_QUICK_META)}


async def awtunnel_quick_stop() -> dict[str, Any]:
    global _ACTIVE_QUICK_TUNNEL, _ACTIVE_QUICK_META
    with _LOCK:
        tun = _ACTIVE_QUICK_TUNNEL
        _ACTIVE_QUICK_TUNNEL = None
        _ACTIVE_QUICK_META = {}
    if tun is None:
        return {"ok": True, "stopped": False, "detail": "No active quick tunnel"}
    await tun.stop()
    audit_record("awtunnel.quick_stopped")
    return {"ok": True, "stopped": True}


# ---------------------------------------------------------------------------
# Unified 8-Brick Sovereign Stack Status
# ---------------------------------------------------------------------------

def get_awstack_status() -> dict[str, Any]:
    audit_res = audit_verify()
    subjects = iam_list_subjects()
    bundles = awshare_list_bundles()
    staged = awrtifact_list_staged()
    board = awnboard_ledger_snapshot()
    tun = awtunnel_audit_ingress(resolve=False)
    sb_origin = tun["shadowbroker_routes"][0]["origin"] if tun["shadowbroker_routes"] else ""
    return {
        "ok": True,
        "bricks": {
            "awiam": {
                "active": True,
                "subjects_total": len(subjects),
                "subjects_active": sum(1 for s in subjects if s["active"]),
            },
            "awdit": {
                "active": True,
                "chain_ok": audit_res["ok"],
                "records": audit_res["count"],
                "anchored": audit_res["anchored"],
                "head": audit_res["head"][:16],
            },
            "awseal": {
                "active": True,
                "alg": "ed25519",
                "public_key": awseal_pubkey_hex(),
            },
            "awshare": {
                "active": True,
                "bundles": len(bundles),
            },
            "awrtifact": {
                "active": True,
                "staged_releases": len(staged),
                "all_verified": all(s["verified"] for s in staged) if staged else True,
            },
            "awnest": {
                "active": True,
                "audience": _AWNEST_AUDIENCE,
                "fail_closed": True,
            },
            "awnboard": {
                "active": True,
                "gates": board["gate_count"],
                "invitations": board["invitation_count"],
                "revoked": sum(1 for i in board["invitations"] if i["revoked"]),
            },
            "awtunnel": {
                "active": True,
                "rules_count": tun["rules_count"],
                "ingress_ok": tun["ok"],
                "findings_count": tun["findings_count"],
                "shadowbroker_origin": sb_origin,
                "cloudflared_available": tun["cloudflared_available"],
            },
        },
    }
