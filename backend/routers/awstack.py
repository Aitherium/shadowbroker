"""awstack.py — ShadowBroker Sovereign 7-Brick aw* Integration Router.

Endpoints under /api/awstack:
  Public / Safe Read:
    - GET  /api/awstack/status                         7-brick live health & counters
    - GET  /api/awstack/seal/pubkey                    Canonical Ed25519 awseal public key
    - GET  /api/awstack/awnest/challenge               Issue fail-closed human-presence challenge
    - POST /api/awstack/awnest/attest                  Validate answers -> mint Ed25519 + gate attestation
    - POST /api/awstack/awnest/verify                  Verify an awnest attestation token
    - GET  /api/awstack/awnboard/gate/{gate_id}        Aitherium Obsidian Front-Gate HTML for invited recipients
    - POST /api/awstack/awnboard/admit                 Evaluate Invited (+ Passcode + VerifiedHuman) -> unlock drop

  Operator-Gated (require_dossier_operator — X-Admin-Key / Bearer / HMAC / active awiam session):
    - GET  /api/awstack/iam/subjects                   List awiam directory subjects
    - POST /api/awstack/iam/subjects                   Create/update awiam subject
    - POST /api/awstack/iam/subjects/{id}/deactivate   Immediately deactivate subject (kills active sessions)
    - POST /api/awstack/iam/sessions                   Issue awiam session token
    - POST /api/awstack/iam/sessions/revoke            Revoke one awiam session immediately
    - GET  /api/awstack/iam/whoami                     Resolve caller's awiam session
    - GET  /api/awstack/audit                          Read recent awdit hash-chained entries
    - GET  /api/awstack/audit/verify                   Cryptographically verify awdit hash chain & anchor
    - GET  /api/awstack/seal/verify/{dossier_id}       Run real awseal.verify() on dossier's pure sealed_payload/
    - GET  /api/awstack/share/bundles                  List published awshare sealed bundles
    - GET  /api/awstack/share/{bundle}/manifest        Download <bundle>.awshare.json
    - GET  /api/awstack/share/{bundle}/archive         Download <bundle>.awshare.tar.gz
    - POST /api/awstack/awrtifact/stage/{dossier_id}   Chunk, verify & sign dossier .zip with real awrtifact
    - GET  /api/awstack/awrtifact/staged               List staged awrtifact release manifests
    - POST /api/awstack/awnboard/invite                Mint named, passcode/human-gated, revocable invitation
    - POST /api/awstack/awnboard/revoke                Revoke ONE invitation without breaking others
    - GET  /api/awstack/awnboard/ledger                Inspect all awnboard gates, invitations & grant events
"""

from __future__ import annotations

import asyncio
import html
import logging
import shutil
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import HTMLResponse, Response
from pydantic import BaseModel, Field

from auth import require_public_read_or_local_operator
from limiter import limiter
from routers.dossiers import _IMF_HTML_CSP, _public_base_url, require_dossier_operator
from services import awstack_service as aw
from services.dossier_service import _data_root as dossier_data_root
from services.dossier_service import get_dossier_detail

logger = logging.getLogger("routers.awstack")

router = APIRouter(prefix="/api/awstack", tags=["aw-stack"])


# ---------------------------------------------------------------------------
# Request schemas
# ---------------------------------------------------------------------------

class IamSubjectRequest(BaseModel):
    subject_id: str = Field(..., min_length=1, max_length=80)
    display: str = Field(default="", max_length=120)
    email: str = Field(default="", max_length=160)
    role: str = Field(default="analyst", max_length=32)
    clearance: str = Field(default="SECRET", max_length=32)
    active: bool = Field(default=True)


class IamSessionIssueRequest(BaseModel):
    subject_id: str = Field(..., min_length=1, max_length=80)


class IamSessionRevokeRequest(BaseModel):
    token: str = Field(..., min_length=6, max_length=256)


class AwrtifactStageRequest(BaseModel):
    release_tag: str = Field(default="", max_length=64)
    part_size: int = Field(default=1024 * 1024, ge=65536, le=1900000000)


class AwnestAttestRequest(BaseModel):
    challenge_id: str = Field(..., min_length=4, max_length=64)
    subject: str = Field(default="visitor", max_length=120)
    answers: dict[str, str] = Field(default_factory=dict)
    declared_agent: bool = Field(default=False)
    context: str = Field(default="", max_length=120)


class AwnestVerifyRequest(BaseModel):
    token: str = Field(..., min_length=8, max_length=2048)
    subject: str | None = Field(default=None, max_length=120)
    context: str | None = Field(default=None, max_length=120)


class AwnboardInviteRequest(BaseModel):
    dossier_id: str = Field(..., min_length=4, max_length=80)
    to: str = Field(..., min_length=1, max_length=160)
    uses: int = Field(default=1, ge=1, le=50)
    ttl_hours: int = Field(default=72, ge=1, le=720)
    passcode: str = Field(default="", max_length=128)
    require_human: bool = Field(default=False)
    auto_burn_seconds: int = Field(default=0, ge=0, le=86400)
    note: str = Field(default="", max_length=240)


class AwnboardAdmitRequest(BaseModel):
    gate_id: str = Field(..., min_length=4, max_length=100)
    claimed_as: str = Field(..., min_length=1, max_length=160)
    invitation_token: str = Field(..., min_length=8, max_length=2048)
    passcode: str = Field(default="", max_length=128)
    human_token: str = Field(default="", max_length=2048)


class AwnboardRevokeRequest(BaseModel):
    invitation_id: str = Field(..., min_length=4, max_length=120)
    reason: str = Field(default="Revoked by operator", max_length=200)


class AwtunnelCheckRequest(BaseModel):
    hostname: str = Field(..., min_length=3, max_length=255)
    path: str = Field(default="/", max_length=512)


class AwtunnelValidateRequest(BaseModel):
    rules: list[dict[str, Any]] = Field(..., min_length=1, max_length=500)
    resolve: bool = Field(default=False)


class AwtunnelQuickStartRequest(BaseModel):
    port: int = Field(default=8000, ge=1024, le=65535)
    host: str = Field(default="127.0.0.1", max_length=120)
    protocol: str = Field(default="http", max_length=8)


# ---------------------------------------------------------------------------
# Public / Safe Read Endpoints
# ---------------------------------------------------------------------------

@router.get("/status", dependencies=[Depends(require_public_read_or_local_operator)])
@limiter.limit("60/minute")
async def awstack_status(request: Request) -> dict[str, Any]:
    return await asyncio.to_thread(aw.get_awstack_status)


@router.get("/seal/pubkey", dependencies=[Depends(require_public_read_or_local_operator)])
@limiter.limit("60/minute")
async def awstack_seal_pubkey(request: Request) -> dict[str, Any]:
    pub = await asyncio.to_thread(aw.awseal_pubkey_hex)
    return {"alg": "ed25519", "public_key": pub}


# ---------------------------------------------------------------------------
# AWIAM Endpoints
# ---------------------------------------------------------------------------

@router.get("/iam/subjects", dependencies=[Depends(require_dossier_operator)])
@limiter.limit("60/minute")
async def iam_subjects_list(request: Request) -> dict[str, Any]:
    subjects = await asyncio.to_thread(aw.iam_list_subjects)
    return {"ok": True, "count": len(subjects), "subjects": subjects}


@router.post("/iam/subjects", dependencies=[Depends(require_dossier_operator)])
@limiter.limit("30/minute")
async def iam_subjects_put(request: Request, body: IamSubjectRequest) -> dict[str, Any]:
    try:
        subj = await asyncio.to_thread(
            aw.iam_put_subject,
            body.subject_id,
            display=body.display,
            email=body.email,
            role=body.role,
            clearance=body.clearance,
            active=body.active,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"ok": True, "subject": subj}


@router.post("/iam/subjects/{subject_id}/deactivate", dependencies=[Depends(require_dossier_operator)])
@limiter.limit("30/minute")
async def iam_subject_deactivate(request: Request, subject_id: str) -> dict[str, Any]:
    return await asyncio.to_thread(aw.iam_deactivate_subject, subject_id)


@router.post("/iam/sessions", dependencies=[Depends(require_dossier_operator)])
@limiter.limit("30/minute")
async def iam_session_issue(request: Request, body: IamSessionIssueRequest) -> dict[str, Any]:
    res = await asyncio.to_thread(aw.iam_issue_session, body.subject_id)
    if not res.get("ok"):
        raise HTTPException(status_code=400, detail=res.get("error", "Cannot issue session"))
    return res


@router.post("/iam/sessions/revoke", dependencies=[Depends(require_dossier_operator)])
@limiter.limit("30/minute")
async def iam_session_revoke(request: Request, body: IamSessionRevokeRequest) -> dict[str, Any]:
    return await asyncio.to_thread(aw.iam_revoke_session, body.token)


@router.get("/iam/whoami")
@limiter.limit("60/minute")
async def iam_whoami(request: Request) -> dict[str, Any]:
    tok = (request.headers.get("x-awiam-session") or "").strip()
    if not tok:
        auth = (request.headers.get("authorization") or "").strip()
        if auth.lower().startswith("bearer awiam:"):
            tok = auth[13:].strip()
    return await asyncio.to_thread(aw.iam_resolve_session, tok)


# ---------------------------------------------------------------------------
# AWDIT Endpoints
# ---------------------------------------------------------------------------

@router.get("/audit", dependencies=[Depends(require_dossier_operator)])
@limiter.limit("60/minute")
async def awdit_entries(request: Request, limit: int = Query(default=50, ge=1, le=500)) -> dict[str, Any]:
    verify = await asyncio.to_thread(aw.audit_verify)
    entries = await asyncio.to_thread(aw.audit_tail, limit)
    return {"ok": True, "verify": verify, "entries": entries}


@router.get("/audit/verify", dependencies=[Depends(require_dossier_operator)])
@limiter.limit("60/minute")
async def awdit_verify_chain(request: Request) -> dict[str, Any]:
    return await asyncio.to_thread(aw.audit_verify)


# ---------------------------------------------------------------------------
# AWSEAL Endpoints
# ---------------------------------------------------------------------------

@router.get("/seal/verify/{dossier_id}", dependencies=[Depends(require_dossier_operator)])
@limiter.limit("60/minute")
async def awseal_verify_dossier(request: Request, dossier_id: str) -> dict[str, Any]:
    sealed_dir = dossier_data_root() / dossier_id / "sealed_payload"
    if not sealed_dir.is_dir():
        raise HTTPException(status_code=404, detail=f"No awseal sealed_payload directory for {dossier_id!r}")
    res = await asyncio.to_thread(aw.awseal_verify_directory, sealed_dir)
    return {"dossier_id": dossier_id, "public_key": aw.awseal_pubkey_hex(), **res}


@router.post("/seal/{dossier_id}", dependencies=[Depends(require_dossier_operator)])
@limiter.limit("20/minute")
async def awseal_seal_dossier(request: Request, dossier_id: str) -> dict[str, Any]:
    """Ensure a dossier has a pure sealed_payload/ signed by canonical awseal and published to awshare."""
    detail = await asyncio.to_thread(get_dossier_detail, dossier_id)
    if not detail or (detail.get("meta") or {}).get("shredded"):
        raise HTTPException(status_code=404, detail=f"Dossier {dossier_id!r} not found")
    meta = detail["meta"]
    dossier_dir = dossier_data_root() / dossier_id

    def _seal_sync() -> dict[str, Any]:
        sealed_dir = dossier_dir / "sealed_payload"
        if not sealed_dir.is_dir() or not (sealed_dir / ".awseal").is_file():
            if sealed_dir.exists():
                shutil.rmtree(sealed_dir, ignore_errors=True)
            sealed_dir.mkdir(parents=True, exist_ok=True)
            candidates = [
                ("briefing_offline.html", "briefing.html"),
                ("BRIEFING.md", "BRIEFING.md"),
                ("dossier_sealed_core.json", "dossier.json"),
                ("briefing_tape.mp3", "briefing_tape.mp3"),
                ("briefing_tape.wav", "briefing_tape.wav"),
            ]
            copied = 0
            for src_name, dst_name in candidates:
                sp = dossier_dir / src_name
                if sp.is_file():
                    shutil.copy2(sp, sealed_dir / dst_name)
                    copied += 1
            if copied == 0:
                raise HTTPException(status_code=404, detail="No immutable dossier artifacts found to seal")
        seal_res = aw.awseal_sign_directory(
            sealed_dir,
            subject=str(meta.get("codename") or dossier_id),
            meta={"dossier_id": dossier_id, "verdict": meta.get("verdict", "")},
        )
        bundle_slug = f"{str(meta.get('codename') or 'dossier').lower()}-{dossier_id[-8:]}"
        share_res = aw.awshare_publish_directory(
            sealed_dir,
            bundle_name=bundle_slug,
            meta={"dossier_id": dossier_id, "codename": meta.get("codename", ""), "verdict": meta.get("verdict", "")},
        )
        return {
            "ok": bool(seal_res.get("ok")),
            "dossier_id": dossier_id,
            "public_key": seal_res.get("public_key", aw.awseal_pubkey_hex()),
            "tree_digest": seal_res.get("tree_digest", ""),
            "verify": seal_res.get("verify", {}),
            "awshare": share_res,
        }

    return await asyncio.to_thread(_seal_sync)


# ---------------------------------------------------------------------------
# AWSHARE Endpoints
# ---------------------------------------------------------------------------

@router.get("/share/bundles", dependencies=[Depends(require_dossier_operator)])
@limiter.limit("60/minute")
async def awshare_bundles(request: Request) -> dict[str, Any]:
    items = await asyncio.to_thread(aw.awshare_list_bundles)
    return {"ok": True, "count": len(items), "public_key": aw.awseal_pubkey_hex(), "bundles": items}


@router.get("/share/{bundle_name}/manifest", dependencies=[Depends(require_dossier_operator)])
@limiter.limit("60/minute")
async def awshare_bundle_manifest(request: Request, bundle_name: str) -> Response:
    import awshare

    safe = Path(bundle_name).name
    p = aw.awshare_out_dir() / f"{safe}{awshare.MANIFEST_SUFFIX}"
    if not p.is_file():
        raise HTTPException(status_code=404, detail="awshare manifest not found")
    return Response(content=p.read_bytes(), media_type="application/json")


@router.get("/share/{bundle_name}/archive", dependencies=[Depends(require_dossier_operator)])
@limiter.limit("30/minute")
async def awshare_bundle_archive(request: Request, bundle_name: str) -> Response:
    import awshare

    safe = Path(bundle_name).name
    p = aw.awshare_out_dir() / f"{safe}{awshare.ARCHIVE_SUFFIX}"
    if not p.is_file():
        raise HTTPException(status_code=404, detail="awshare archive not found")
    return Response(
        content=p.read_bytes(),
        media_type="application/gzip",
        headers={"Content-Disposition": f'attachment; filename="{p.name}"'},
    )


# ---------------------------------------------------------------------------
# AWRTIFACT Endpoints
# ---------------------------------------------------------------------------

@router.post("/awrtifact/stage/{dossier_id}", dependencies=[Depends(require_dossier_operator)])
@limiter.limit("20/minute")
async def awrtifact_stage_dossier(
    request: Request,
    dossier_id: str,
    body: AwrtifactStageRequest = AwrtifactStageRequest(),
) -> dict[str, Any]:
    detail = await asyncio.to_thread(get_dossier_detail, dossier_id)
    if not detail:
        raise HTTPException(status_code=404, detail=f"Dossier {dossier_id!r} not found")
    meta = detail["meta"]
    zip_name = meta.get("zip_name") or f"{meta['codename']}-IMF-PACKAGE.zip"
    zip_path = dossier_data_root() / dossier_id / zip_name
    if not zip_path.is_file():
        raise HTTPException(status_code=404, detail="Dossier ZIP missing on disk")
    tag = body.release_tag.strip() or f"{meta['codename'].lower()}-{dossier_id[-8:]}"
    return await asyncio.to_thread(aw.awrtifact_stage_artifact, zip_path, release_tag=tag, part_size=body.part_size)


@router.get("/awrtifact/staged", dependencies=[Depends(require_dossier_operator)])
@limiter.limit("60/minute")
async def awrtifact_staged_list(request: Request) -> dict[str, Any]:
    items = await asyncio.to_thread(aw.awrtifact_list_staged)
    return {"ok": True, "count": len(items), "staged": items}


# ---------------------------------------------------------------------------
# AWNEST Endpoints (Human-Presence Gate)
# ---------------------------------------------------------------------------

@router.get("/awnest/challenge")
@limiter.limit("30/minute")
async def awnest_get_challenge(request: Request, subject: str = Query(default="visitor", max_length=120)) -> dict[str, Any]:
    return await asyncio.to_thread(aw.awnest_create_challenge, subject)


@router.post("/awnest/attest")
@limiter.limit("30/minute")
async def awnest_submit_attest(request: Request, body: AwnestAttestRequest) -> dict[str, Any]:
    return await asyncio.to_thread(
        aw.awnest_attest_answers,
        challenge_id=body.challenge_id,
        subject=body.subject,
        answers=body.answers,
        declared_agent=body.declared_agent,
        context=body.context,
    )


@router.post("/awnest/verify")
@limiter.limit("60/minute")
async def awnest_verify_endpoint(request: Request, body: AwnestVerifyRequest) -> dict[str, Any]:
    return await asyncio.to_thread(
        aw.awnest_verify_token,
        body.token,
        subject=body.subject,
        context=body.context,
    )


# ---------------------------------------------------------------------------
# AWNBOARD Endpoints (Named, Passcode/Human-Gated, Revocable Front Gates)
# ---------------------------------------------------------------------------

@router.post("/awnboard/invite", dependencies=[Depends(require_dossier_operator)])
@limiter.limit("30/minute")
async def awnboard_create_invite(request: Request, body: AwnboardInviteRequest) -> dict[str, Any]:
    detail = await asyncio.to_thread(get_dossier_detail, body.dossier_id)
    if not detail or (detail.get("meta") or {}).get("shredded"):
        raise HTTPException(status_code=404, detail=f"Dossier {body.dossier_id!r} not found")
    try:
        return await asyncio.to_thread(
            aw.awnboard_issue_invite,
            dossier_id=body.dossier_id,
            to=body.to,
            uses=body.uses,
            ttl_hours=body.ttl_hours,
            passcode=body.passcode,
            require_human=body.require_human,
            auto_burn_seconds=body.auto_burn_seconds,
            note=body.note,
            public_base_url=_public_base_url(request),
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/awnboard/revoke", dependencies=[Depends(require_dossier_operator)])
@limiter.limit("30/minute")
async def awnboard_revoke(request: Request, body: AwnboardRevokeRequest) -> dict[str, Any]:
    try:
        return await asyncio.to_thread(aw.awnboard_revoke_invitation, body.invitation_id, body.reason)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/awnboard/ledger", dependencies=[Depends(require_dossier_operator)])
@limiter.limit("60/minute")
async def awnboard_ledger(request: Request) -> dict[str, Any]:
    return await asyncio.to_thread(aw.awnboard_ledger_snapshot)


@router.post("/awnboard/admit")
@limiter.limit("30/minute")
async def awnboard_admit(request: Request, body: AwnboardAdmitRequest) -> dict[str, Any]:
    return await asyncio.to_thread(
        aw.awnboard_admit_visitor,
        gate_id=body.gate_id,
        claimed_as=body.claimed_as,
        invitation_token=body.invitation_token,
        passcode=body.passcode,
        human_token=body.human_token,
        public_base_url=_public_base_url(request),
    )


@router.get("/awnboard/gate/{gate_id}")
@limiter.limit("60/minute")
async def awnboard_gate_page(request: Request, gate_id: str) -> HTMLResponse:
    info = await asyncio.to_thread(aw.get_gate_public_info, gate_id)
    if info is None:
        raise HTTPException(status_code=404, detail="Front gate not found")
    safe_gid = html.escape(gate_id, quote=True)
    need_pass = "true" if info["any_passcode"] else "false"
    need_human = "true" if info["any_human"] else "false"
    page = f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>SHADOWBROKER // AWNBOARD CLEARANCE GATE</title>
<style>
  :root {{ --bg:#07080b; --panel:#0c0e13; --line:#1e2430; --line2:#2c3547; --fg:#e8edf7; --dim:#9aa4b8; --red:#ef4444; --cyan:#38bdf8; --green:#10b981; --mono:'JetBrains Mono',ui-monospace,monospace; }}
  * {{ box-sizing:border-box; }}
  body {{ margin:0; min-height:100vh; display:grid; place-items:center; background:radial-gradient(circle at 50% 35%, rgba(239,68,68,0.10), #07080b 65%); color:var(--fg); font-family:Inter,system-ui,sans-serif; padding:20px; }}
  .card {{ width:100%; max-width:560px; background:var(--panel); border:1px solid var(--line2); padding:30px; box-shadow:0 28px 90px rgba(0,0,0,0.85); }}
  .tag {{ display:inline-block; padding:4px 9px; border:1px solid rgba(239,68,68,0.55); color:var(--red); font-family:var(--mono); font-size:10px; letter-spacing:0.16em; text-transform:uppercase; }}
  h1 {{ margin:14px 0 6px; font-size:22px; }}
  p {{ margin:0 0 18px; color:var(--dim); font-size:13px; }}
  label {{ display:block; margin-bottom:12px; }}
  label span {{ display:block; font-family:var(--mono); font-size:10px; letter-spacing:0.12em; color:var(--dim); text-transform:uppercase; margin-bottom:5px; }}
  input, textarea {{ width:100%; background:#07080b; border:1px solid var(--line2); color:#fff; padding:9px 11px; font-family:var(--mono); font-size:12px; }}
  .btn {{ width:100%; padding:13px; border:1px solid var(--red); background:rgba(239,68,68,0.18); color:#fff; font-family:var(--mono); font-size:12px; font-weight:700; letter-spacing:0.15em; text-transform:uppercase; cursor:pointer; }}
  .btn:hover {{ background:rgba(239,68,68,0.3); }}
  .btn.sec {{ border-color:var(--cyan); background:rgba(56,189,248,0.12); color:var(--cyan); margin-bottom:12px; padding:9px; }}
  .out {{ margin-top:14px; padding:12px; background:#07080b; border:1px solid var(--line); font-family:var(--mono); font-size:11.5px; white-space:pre-wrap; display:none; }}
  .out.show {{ display:block; }}
</style>
</head>
<body>
<main class="card">
  <span class="tag">AWNBOARD + AWNEST // FRONT GATE</span>
  <h1>Named Clearance Verification</h1>
  <p>This ShadowBroker intelligence dossier is gated by an individually revocable <strong>awnboard</strong> invitation. Enter your exact invited identity and invitation code to unlock your scoped briefing.</p>
  <form id="gate-form">
    <label><span>Your Invited Name / Email *</span><input id="f-as" required placeholder="Exact addressee named on your invitation" /></label>
    <label><span>Invitation Code *</span><input id="f-inv" required placeholder="awb_..." /></label>
    <label id="pass-wrap" style="display:none;"><span>Shared Passcode</span><input id="f-pass" type="password" placeholder="Optional gate passcode" /></label>
    <div id="human-wrap" style="display:none;border:1px solid var(--line);padding:12px;margin-bottom:12px;background:#090b10;">
      <div style="font-family:var(--mono);font-size:10px;color:var(--cyan);letter-spacing:0.12em;margin-bottom:8px;">AWNEST HUMAN-PRESENCE CHECK REQUIRED</div>
      <div id="human-prompts"></div>
      <button id="btn-human" type="button" class="btn sec">Verify Human Attestation</button>
      <div id="human-status" style="font-family:var(--mono);font-size:11px;color:var(--dim);"></div>
    </div>
    <button type="submit" class="btn">VERIFY CLEARANCE &amp; ENTER DOSSIER</button>
  </form>
  <div id="gate-out" class="out"></div>
</main>
<script>
(() => {{
  const GATE_ID = "{safe_gid}";
  const NEED_PASS = {need_pass};
  const NEED_HUMAN = {need_human};
  const params = new URLSearchParams(window.location.search);
  if (params.get('inv')) document.getElementById('f-inv').value = params.get('inv');
  if (params.get('as')) document.getElementById('f-as').value = params.get('as');
  if (NEED_PASS) document.getElementById('pass-wrap').style.display = 'block';

  let challengeId = '';
  let humanToken = '';
  if (NEED_HUMAN) {{
    document.getElementById('human-wrap').style.display = 'block';
    fetch('/api/awstack/awnest/challenge').then(r => r.json()).then(d => {{
      challengeId = d.challenge_id;
      const box = document.getElementById('human-prompts');
      box.innerHTML = (d.challenges || []).map(c =>
        `<label><span>${{c.prompt}}</span><input data-cid="${{c.id}}" placeholder="Your concise human answer (4+ words)" /></label>`
      ).join('');
    }});
    document.getElementById('btn-human').addEventListener('click', async () => {{
      const answers = {{}};
      document.querySelectorAll('#human-prompts input').forEach(inp => {{ answers[inp.dataset.cid] = inp.value; }});
      const res = await fetch('/api/awstack/awnest/attest', {{
        method: 'POST', headers: {{ 'Content-Type': 'application/json' }},
        body: JSON.stringify({{ challenge_id: challengeId, subject: document.getElementById('f-as').value || 'visitor', answers }})
      }}).then(r => r.json());
      const st = document.getElementById('human-status');
      if (res.ok && res.token_gate) {{
        humanToken = res.token_gate;
        st.style.color = '#10b981';
        st.textContent = `HUMAN ATTESTED (score=${{res.score}})`;
      }} else {{
        st.style.color = '#ef4444';
        st.textContent = 'REFUSED: ' + (res.reason || JSON.stringify(res));
      }}
    }});
  }}

  document.getElementById('gate-form').addEventListener('submit', async (e) => {{
    e.preventDefault();
    const out = document.getElementById('gate-out');
    out.classList.add('show');
    out.textContent = 'Evaluating awnboard requirement ladder...';
    const res = await fetch('/api/awstack/awnboard/admit', {{
      method: 'POST', headers: {{ 'Content-Type': 'application/json' }},
      body: JSON.stringify({{
        gate_id: GATE_ID,
        claimed_as: document.getElementById('f-as').value,
        invitation_token: document.getElementById('f-inv').value,
        passcode: document.getElementById('f-pass').value,
        human_token: humanToken,
      }})
    }}).then(r => r.json());
    if (res.admitted && res.drop && res.drop.briefing_url) {{
      out.style.borderColor = '#10b981';
      out.textContent = 'CLEARANCE GRANTED — REDIRECTING TO SEALED IMF BRIEFING...';
      window.location.href = res.drop.briefing_url;
    }} else {{
      out.style.borderColor = '#ef4444';
      out.textContent = 'ACCESS DENIED:\\n' + JSON.stringify(res.checks || res, null, 2);
    }}
  }});
}})();
</script>
</body>
</html>"""
    return HTMLResponse(
        content=page,
        status_code=200,
        headers={"Cache-Control": "no-store, max-age=0", "Content-Security-Policy": _IMF_HTML_CSP},
    )


# ---------------------------------------------------------------------------
# AWTUNNEL Endpoints (Cloudflare Tunnel Ingress Validation & Route Simulator)
# ---------------------------------------------------------------------------

@router.get("/awtunnel/audit", dependencies=[Depends(require_dossier_operator)])
@limiter.limit("60/minute")
async def awtunnel_audit(request: Request, resolve: bool = Query(default=False)) -> dict[str, Any]:
    return await asyncio.to_thread(aw.awtunnel_audit_ingress, resolve=resolve)


@router.post("/awtunnel/check", dependencies=[Depends(require_dossier_operator)])
@limiter.limit("60/minute")
async def awtunnel_check(request: Request, body: AwtunnelCheckRequest) -> dict[str, Any]:
    try:
        return await asyncio.to_thread(aw.awtunnel_check_route, body.hostname, body.path)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/awtunnel/validate", dependencies=[Depends(require_dossier_operator)])
@limiter.limit("30/minute")
async def awtunnel_validate(request: Request, body: AwtunnelValidateRequest) -> dict[str, Any]:
    try:
        return await asyncio.to_thread(aw.awtunnel_validate_custom, body.rules, resolve=body.resolve)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/awtunnel/quick", dependencies=[Depends(require_dossier_operator)])
@limiter.limit("60/minute")
async def awtunnel_quick(request: Request) -> dict[str, Any]:
    return await asyncio.to_thread(aw.awtunnel_quick_status)


@router.post("/awtunnel/quick/start", dependencies=[Depends(require_dossier_operator)])
@limiter.limit("10/minute")
async def awtunnel_quick_up(request: Request, body: AwtunnelQuickStartRequest = AwtunnelQuickStartRequest()) -> dict[str, Any]:
    try:
        return await aw.awtunnel_quick_start(port=body.port, host=body.host, protocol=body.protocol)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.post("/awtunnel/quick/stop", dependencies=[Depends(require_dossier_operator)])
@limiter.limit("10/minute")
async def awtunnel_quick_down(request: Request) -> dict[str, Any]:
    return await aw.awtunnel_quick_stop()
