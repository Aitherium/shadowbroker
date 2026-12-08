"""dossiers.py — ShadowBroker IMF ("Mission Impossible") Intelligence Dossier & Dead-Drop Router.

Operator-gated endpoints (``require_dossier_operator``, fail-closed 403; accepts X-Admin-Key,
Authorization: Bearer <ADMIN_KEY>, or ShadowBroker agent HMAC-SHA256 X-SB-Signature):
  - POST   /api/dossiers/missions               Launch an autonomous multi-agent OSINT swarm dossier mission
  - GET    /api/dossiers                        List all sealed dossiers & drop custody status
  - GET    /api/dossiers/{dossier_id}           Inspect full operator dossier detail
  - POST   /api/dossiers/{dossier_id}/drop-link Mint a recipient-scoped 256-bit dead-drop link
  - DELETE /api/dossiers/{dossier_id}           Permanently shred dossier, files & all drop tokens

Public-read safe status & shell console:
  - GET    /api/dossiers/status                 Aggregate counts only (never leaks target names/tokens)
  - GET    /api/dossiers/console                Aitherium Obsidian IMF Mission Console UI (auth required in JS)

Recipient capability-token dead-drop endpoints (256-bit unguessable token, self-destructable):
  - GET    /api/dossiers/drop/{token}             Interactive Mission Impossible briefing HTML (or 410 Gone)
  - GET    /api/dossiers/drop/{token}/package.zip Complete cryptographically sealed offline IMF .zip package
  - GET    /api/dossiers/drop/{token}/markdown    Clean 1-page executive Markdown briefing sheet
  - GET    /api/dossiers/drop/{token}/seal        Raw Ed25519 awseal-v1 custody envelope JSON
  - GET    /api/dossiers/drop/{token}/audio       Spoken IMF voice tape (chatterbox:aither MP3/WAV)
  - POST   /api/dossiers/drop/{token}/burn        Real server-side self-destruct (invalidates token -> 410)
"""

from __future__ import annotations

import asyncio
import hashlib
import hmac
import logging
import os
import time
from typing import Any

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import HTMLResponse, JSONResponse, PlainTextResponse, Response
from pydantic import BaseModel, Field

from auth import _current_admin_key, require_local_operator, require_public_read_or_local_operator
from limiter import limiter
from services.dossier_renderer import (
    render_imf_briefing_html,
    render_imf_console_html,
    render_incinerated_html,
)
from services.dossier_service import (
    access_drop_briefing,
    burn_drop_token,
    compile_and_seal_dossier,
    get_dossier_detail,
    get_public_status,
    list_dossiers,
    mint_drop_link,
    shred_dossier,
)

logger = logging.getLogger("routers.dossiers")

router = APIRouter(prefix="/api/dossiers", tags=["imf-dossiers"])

_BG_TASKS: set[asyncio.Task[Any]] = set()

_IMF_HTML_CSP = (
    "default-src 'self'; "
    "script-src 'self' 'unsafe-inline'; "
    "style-src 'self' 'unsafe-inline'; "
    "img-src 'self' data: blob: https:; "
    "media-src 'self' data: blob:; "
    "font-src 'self' data:; "
    "connect-src 'self'; "
    "object-src 'none'; "
    "frame-ancestors 'self' https://aitherium.com https://*.aitherium.com; "
    "base-uri 'self'"
)


def _schedule_bg(coro: Any) -> None:
    task = asyncio.create_task(coro)
    _BG_TASKS.add(task)
    task.add_done_callback(_BG_TASKS.discard)


async def _emit_flux(event_type: str, payload: dict[str, Any]) -> None:
    flux_url = str(os.environ.get("AITHER_FLUX_URL", "http://aither-flux:8117") or "").strip().rstrip("/")
    if not flux_url:
        return
    try:
        async with httpx.AsyncClient(timeout=2.0) as client:
            await client.post(
                f"{flux_url}/emit",
                json={"source": "shadowbroker.imf_dossiers", "event_type": event_type, "payload": payload},
            )
    except Exception:
        pass


def _public_base_url(request: Request) -> str:
    env_base = os.environ.get("SHADOWBROKER_PUBLIC_URL", "").strip().rstrip("/")
    if env_base:
        return env_base
    fwd_host = (request.headers.get("x-forwarded-host") or "").split(",")[0].strip()
    fwd_proto = (request.headers.get("x-forwarded-proto") or "https").split(",")[0].strip()
    if fwd_host and "shadowbroker" in fwd_host:
        return f"{fwd_proto}://{fwd_host}"
    return "https://shadowbroker.aitherium.com"


async def require_dossier_operator(request: Request) -> None:
    """Fail-closed operator auth accepting:
      1. Authorization: Bearer <ADMIN_KEY> (used by browser console through Next.js proxy)
      2. Active AWIAM session (X-Awiam-Session or Authorization: Bearer awiam:<token>) — instant revocation
      3. ShadowBroker agent HMAC-SHA256 (X-SB-Timestamp, X-SB-Nonce, X-SB-Signature via OPENCLAW_HMAC_SECRET)
      4. Standard ShadowBroker require_local_operator (X-Admin-Key)
    """
    admin_key = (_current_admin_key() or os.environ.get("ADMIN_KEY", "") or "").strip()
    auth_hdr = (request.headers.get("authorization") or "").strip()
    if admin_key and auth_hdr.lower().startswith("bearer ") and not auth_hdr.lower().startswith("bearer awiam:"):
        presented = auth_hdr[7:].strip()
        if presented and hmac.compare_digest(presented.encode("utf-8"), admin_key.encode("utf-8")):
            return

    awiam_tok = (request.headers.get("x-awiam-session") or "").strip()
    if not awiam_tok and auth_hdr.lower().startswith("bearer awiam:"):
        awiam_tok = auth_hdr[13:].strip()
    if awiam_tok:
        try:
            from services.awstack_service import iam_resolve_session

            res = iam_resolve_session(awiam_tok)
            if res.get("ok") and str(res.get("role") or "").lower() in ("operator", "admin", "analyst"):
                return
        except Exception:
            pass

    hmac_secret = (os.environ.get("OPENCLAW_HMAC_SECRET", "") or os.environ.get("SHADOWBROKER_HMAC_SECRET", "")).strip()
    sb_ts = (request.headers.get("x-sb-timestamp") or "").strip()
    sb_nonce = (request.headers.get("x-sb-nonce") or "").strip()
    sb_sig = (request.headers.get("x-sb-signature") or "").strip()
    if hmac_secret and sb_ts and sb_nonce and sb_sig:
        try:
            ts_int = int(sb_ts)
            if abs(int(time.time()) - ts_int) <= 300:
                body_bytes = await request.body()
                body_sha = hashlib.sha256(body_bytes).hexdigest()
                canonical = f"{request.method.upper()}|{request.url.path}|{sb_ts}|{sb_nonce}|{body_sha}"
                expected = hmac.new(hmac_secret.encode("utf-8"), canonical.encode("utf-8"), hashlib.sha256).hexdigest()
                if hmac.compare_digest(sb_sig.lower(), expected.lower()):
                    return
        except Exception:
            pass

    require_local_operator(request)


class DossierMissionRequest(BaseModel):
    codename: str = Field(..., min_length=2, max_length=64)
    title: str = Field(..., min_length=2, max_length=180)
    subtitle: str = Field(default="Tactical Counter-Intelligence & Qualification Package", max_length=240)
    classification: str = Field(default="EYES ONLY // SHADOWBROKER IMF", max_length=100)
    recipients: list[str] = Field(default_factory=lambda: ["Operators"], max_length=24)
    verdict: str = Field(default="", max_length=60)
    confidence: int = Field(default=0, ge=0, le=100)
    mission_directive: str = Field(default="", max_length=2000)
    executive_summary: str = Field(default="", max_length=12000)
    mission_context: str = Field(default="", max_length=4000)
    target: dict[str, Any] = Field(default_factory=dict)
    geo_targets: list[dict[str, Any]] = Field(default_factory=list, max_length=24)
    findings: list[dict[str, Any]] = Field(default_factory=list, max_length=50)
    competitors: list[dict[str, Any]] = Field(default_factory=list, max_length=30)
    scorecard: list[dict[str, Any]] = Field(default_factory=list, max_length=30)
    hard_gates: list[str] = Field(default_factory=list, max_length=20)
    comms: list[dict[str, Any]] = Field(default_factory=list, max_length=12)
    epistemic: dict[str, Any] = Field(default_factory=dict)
    swarm_trace: list[dict[str, Any]] = Field(default_factory=list, max_length=30)
    raw_receipts: dict[str, Any] = Field(default_factory=dict)
    voice_script: str = Field(default="", max_length=4000)
    voice_model: str = Field(default="chatterbox:aither", max_length=64)
    audio_base64: str = Field(default="", max_length=12_000_000)
    audio_format: str = Field(default="mp3", max_length=12)
    synthesize_voice: bool = Field(default=True)
    auto_synthesize_analysis: bool = Field(default=True)
    run_live_collectors: bool = Field(default=True)
    sync_globe: bool = Field(default=True)
    default_drop_recipient: str = Field(default="", max_length=120)
    default_max_views: int = Field(default=0, ge=0, le=5000)
    default_ttl_hours: int = Field(default=168, ge=0, le=8760)
    default_auto_burn_seconds: int = Field(default=0, ge=0, le=86400)


class MintDropLinkRequest(BaseModel):
    recipient: str = Field(default="Cleared Operator", max_length=120)
    max_views: int = Field(default=0, ge=0, le=5000)
    ttl_hours: int = Field(default=168, ge=0, le=8760)
    auto_burn_seconds: int = Field(default=0, ge=0, le=86400)


@router.get("/status", dependencies=[Depends(require_public_read_or_local_operator)])
@limiter.limit("60/minute")
async def dossiers_status(request: Request) -> dict[str, Any]:
    return await asyncio.to_thread(get_public_status)


@router.get("/console")
@limiter.limit("60/minute")
async def dossiers_console(request: Request) -> HTMLResponse:
    return HTMLResponse(
        content=render_imf_console_html(),
        status_code=200,
        headers={
            "Cache-Control": "no-store, max-age=0",
            "Content-Security-Policy": _IMF_HTML_CSP,
        },
    )


@router.post("/missions", dependencies=[Depends(require_dossier_operator)])
@limiter.limit("20/minute")
async def launch_dossier_mission(request: Request, body: DossierMissionRequest) -> dict[str, Any]:
    base_url = _public_base_url(request)
    res = await asyncio.to_thread(
        compile_and_seal_dossier,
        codename=body.codename,
        title=body.title,
        subtitle=body.subtitle,
        classification=body.classification,
        recipients=body.recipients,
        verdict=body.verdict,
        confidence=body.confidence,
        mission_directive=body.mission_directive,
        executive_summary=body.executive_summary,
        mission_context=body.mission_context,
        target=body.target,
        geo_targets=body.geo_targets,
        findings=body.findings,
        competitors=body.competitors,
        scorecard=body.scorecard,
        hard_gates=body.hard_gates,
        comms=body.comms,
        epistemic=body.epistemic,
        swarm_trace=body.swarm_trace,
        raw_receipts=body.raw_receipts,
        voice_script=body.voice_script,
        voice_model=body.voice_model,
        audio_base64=body.audio_base64,
        audio_format=body.audio_format,
        synthesize_voice=body.synthesize_voice,
        auto_synthesize_analysis=body.auto_synthesize_analysis,
        run_live_collectors=body.run_live_collectors,
        sync_globe=body.sync_globe,
        public_base_url=base_url,
        default_drop_recipient=body.default_drop_recipient,
        default_max_views=body.default_max_views,
        default_ttl_hours=body.default_ttl_hours,
        default_auto_burn_seconds=body.default_auto_burn_seconds,
    )
    _schedule_bg(
        _emit_flux(
            "shadowbroker.dossier.sealed",
            {
                "dossier_id": res["dossier_id"],
                "codename": res["codename"],
                "verdict": res["verdict"],
                "confidence": res["confidence"],
                "merkle_root": res["merkle_root"],
                "has_audio": res["has_audio"],
                "swarm_collectors": res["swarm_collectors"],
            },
        )
    )
    return res


@router.get("", dependencies=[Depends(require_dossier_operator)])
@limiter.limit("60/minute")
async def operator_list_dossiers(request: Request) -> dict[str, Any]:
    return await asyncio.to_thread(list_dossiers)


@router.get("/{dossier_id}", dependencies=[Depends(require_dossier_operator)])
@limiter.limit("60/minute")
async def operator_get_dossier(request: Request, dossier_id: str) -> dict[str, Any]:
    detail = await asyncio.to_thread(get_dossier_detail, dossier_id)
    if detail is None:
        raise HTTPException(status_code=404, detail=f"Dossier {dossier_id!r} not found")
    return detail


@router.post("/{dossier_id}/drop-link", dependencies=[Depends(require_dossier_operator)])
@limiter.limit("30/minute")
async def operator_mint_drop_link(
    request: Request,
    dossier_id: str,
    body: MintDropLinkRequest = MintDropLinkRequest(),
) -> dict[str, Any]:
    base_url = _public_base_url(request)
    try:
        drop = await asyncio.to_thread(
            mint_drop_link,
            dossier_id=dossier_id,
            recipient=body.recipient,
            max_views=body.max_views,
            ttl_hours=body.ttl_hours,
            auto_burn_seconds=body.auto_burn_seconds,
            public_base_url=base_url,
        )
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    _schedule_bg(
        _emit_flux(
            "shadowbroker.dossier.drop_minted",
            {
                "dossier_id": dossier_id,
                "codename": drop["codename"],
                "recipient": drop["recipient"],
                "max_views": drop["max_views"],
                "auto_burn_seconds": drop["auto_burn_seconds"],
            },
        )
    )
    return {"ok": True, "drop": drop}


@router.delete("/{dossier_id}", dependencies=[Depends(require_dossier_operator)])
@limiter.limit("20/minute")
async def operator_shred_dossier(request: Request, dossier_id: str) -> dict[str, Any]:
    res = await asyncio.to_thread(shred_dossier, dossier_id)
    if not res.get("ok"):
        raise HTTPException(status_code=404, detail=f"Dossier {dossier_id!r} not found")
    _schedule_bg(_emit_flux("shadowbroker.dossier.shredded", {"dossier_id": dossier_id}))
    return res


def _gone_response(info: dict[str, Any]) -> HTMLResponse:
    page = render_incinerated_html(
        codename=info.get("codename", "CLASSIFIED"),
        reason=info.get("reason", "SELF-DESTRUCT EXECUTED"),
        burned_at=info.get("burned_at", ""),
        burn_receipt=info.get("burn_receipt", ""),
    )
    return HTMLResponse(
        content=page,
        status_code=410,
        headers={
            "Cache-Control": "no-store, max-age=0",
            "Content-Security-Policy": _IMF_HTML_CSP,
        },
    )


@router.get("/drop/{token}")
@limiter.limit("60/minute")
async def open_dead_drop_briefing(request: Request, token: str) -> Response:
    info = await asyncio.to_thread(access_drop_briefing, token, increment_view=True)
    if info["status"] == "not_found":
        raise HTTPException(status_code=404, detail="Dead-drop token invalid or unknown")
    if info["status"] == "burned":
        return _gone_response(info)

    dossier = info["dossier"]
    drop = info["drop"]
    base_api = f"/api/dossiers/drop/{token}"
    html_page = render_imf_briefing_html(
        dossier,
        drop_meta=drop,
        audio_stream_url=f"{base_api}/audio" if dossier.get("has_audio") else "",
        zip_download_url=f"{base_api}/package.zip",
        markdown_download_url=f"{base_api}/markdown",
        burn_endpoint_url=f"{base_api}/burn",
        globe_url=f"{_public_base_url(request)}/",
        offline_mode=False,
    )
    _schedule_bg(
        _emit_flux(
            "shadowbroker.dossier.opened",
            {
                "dossier_id": dossier.get("dossier_id"),
                "codename": dossier.get("codename"),
                "recipient": drop.get("recipient"),
                "views": drop.get("views"),
                "max_views": drop.get("max_views"),
            },
        )
    )
    return HTMLResponse(
        content=html_page,
        status_code=200,
        headers={
            "Cache-Control": "no-store, max-age=0",
            "Pragma": "no-cache",
            "Content-Security-Policy": _IMF_HTML_CSP,
            "X-ShadowBroker-Seal": str((dossier.get("awseal") or {}).get("key_id") or ""),
        },
    )


@router.get("/drop/{token}/package.zip")
@limiter.limit("30/minute")
async def download_dead_drop_zip(request: Request, token: str) -> Response:
    info = await asyncio.to_thread(access_drop_briefing, token, increment_view=False)
    if info["status"] == "not_found":
        raise HTTPException(status_code=404, detail="Dead-drop token invalid")
    if info["status"] == "burned":
        return JSONResponse({"ok": False, "detail": info.get("reason", "Burned")}, status_code=410)
    zip_name = info["meta"].get("zip_name") or f"{info['dossier']['codename']}-IMF-PACKAGE.zip"
    zip_path = info["dir"] / zip_name
    if not zip_path.is_file():
        raise HTTPException(status_code=404, detail="Package zip missing")
    return Response(
        content=zip_path.read_bytes(),
        media_type="application/zip",
        headers={
            "Content-Disposition": f'attachment; filename="{zip_name}"',
            "Cache-Control": "no-store, max-age=0",
        },
    )


@router.get("/drop/{token}/markdown")
@limiter.limit("60/minute")
async def download_dead_drop_markdown(request: Request, token: str) -> Response:
    info = await asyncio.to_thread(access_drop_briefing, token, increment_view=False)
    if info["status"] == "not_found":
        raise HTTPException(status_code=404, detail="Dead-drop token invalid")
    if info["status"] == "burned":
        return PlainTextResponse("410 GONE — DOSSIER INCINERATED\n", status_code=410)
    md_path = info["dir"] / "BRIEFING.md"
    if not md_path.is_file():
        raise HTTPException(status_code=404, detail="Markdown briefing missing")
    return PlainTextResponse(
        content=md_path.read_text(encoding="utf-8"),
        media_type="text/markdown; charset=utf-8",
        headers={
            "Content-Disposition": f'inline; filename="{info["dossier"]["codename"]}-BRIEFING.md"',
            "Cache-Control": "no-store, max-age=0",
        },
    )


@router.get("/drop/{token}/seal")
@limiter.limit("60/minute")
async def get_dead_drop_seal(request: Request, token: str) -> Response:
    info = await asyncio.to_thread(access_drop_briefing, token, increment_view=False)
    if info["status"] == "not_found":
        raise HTTPException(status_code=404, detail="Dead-drop token invalid")
    if info["status"] == "burned":
        return JSONResponse({"ok": False, "detail": info.get("reason", "Burned")}, status_code=410)
    seal_path = info["dir"] / "awseal.json"
    if not seal_path.is_file():
        raise HTTPException(status_code=404, detail="Seal missing")
    return Response(
        content=seal_path.read_bytes(),
        media_type="application/json",
        headers={"Cache-Control": "no-store, max-age=0"},
    )


@router.get("/drop/{token}/audio")
@limiter.limit("60/minute")
async def stream_dead_drop_audio(request: Request, token: str) -> Response:
    info = await asyncio.to_thread(access_drop_briefing, token, increment_view=False)
    if info["status"] == "not_found":
        raise HTTPException(status_code=404, detail="Dead-drop token invalid")
    if info["status"] == "burned":
        return JSONResponse({"ok": False, "detail": info.get("reason", "Burned")}, status_code=410)
    fmt = info["dossier"].get("audio_format") or "mp3"
    tape_path = info["dir"] / f"briefing_tape.{fmt}"
    if not tape_path.is_file():
        raise HTTPException(status_code=404, detail="No audio briefing attached")
    media = "audio/mpeg" if fmt == "mp3" else f"audio/{fmt}"
    return Response(
        content=tape_path.read_bytes(),
        media_type=media,
        headers={
            "Accept-Ranges": "bytes",
            "Cache-Control": "no-store, max-age=0",
        },
    )


@router.post("/drop/{token}/burn")
@limiter.limit("20/minute")
async def trigger_dead_drop_burn(request: Request, token: str) -> dict[str, Any]:
    res = await asyncio.to_thread(burn_drop_token, token, "RECIPIENT SELF-DESTRUCT EXECUTED")
    if not res.get("ok"):
        raise HTTPException(status_code=404, detail="Dead-drop token invalid")
    _schedule_bg(
        _emit_flux(
            "shadowbroker.dossier.burned",
            {
                "dossier_id": res.get("dossier_id"),
                "codename": res.get("codename"),
                "burn_receipt_sha256": res.get("burn_receipt_sha256"),
            },
        )
    )
    return res
