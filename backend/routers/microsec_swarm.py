"""microsec_swarm.py — Zero-libc awzeal_microsec swarm & signed receipt router.

Exposes ShadowBroker's canonical zero-libc micro-agent integration:
  - GET    /api/microsec/status              (public read-safe binary + signer + sweep + prospector summary)
  - GET    /api/microsec/feed                (public read-safe live triaged OSINT verdicts + Merkle envelope)
  - GET    /api/microsec/geojson             (public read-safe RFC 7946 GeoJSON overlay for MapLibre / Swarm100K)
  - GET    /api/microsec/receipts            (public read-safe Ed25519 awseal verified receipt bundles)
  - GET    /api/microsec/prospectors         (public read-safe global Prospector-Class micro-agent deployments)
  - POST   /api/microsec/sweep               (operator-gated live zero-libc OSINT sweep + AI pin projection)
  - POST   /api/microsec/triage              (operator-gated single-payload zero-libc ELF triage)
  - POST   /api/microsec/ingest-receipts     (operator-gated fail-closed Ed25519 awseal receipt ingestion)
  - POST   /api/microsec/prospect            (operator-gated global Prospector-Class deployment to any lat/lng)
  - DELETE /api/microsec/prospectors/{id}    (operator-gated recall of a deployed Prospector squad)

Security invariants:
  - Every mutating/execution (POST) route enforces ``require_local_operator`` and fails closed (403).
  - ``POST /api/microsec/ingest-receipts`` cryptographically verifies Ed25519 signature,
    ``tree_digest``, and optional ``tier2_patches_raw`` SHA-256 hash; any mismatch fails closed (400).
  - All ELF subprocess executions run in worker threads via ``asyncio.to_thread`` so uvicorn never stalls.
"""

from __future__ import annotations

import asyncio
import logging
import os
from typing import Any

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, Field

from auth import require_local_operator, require_public_read_or_local_operator
from limiter import limiter
from services.microsec_swarm import (
    build_microsec_geojson,
    deploy_prospector,
    deploy_prospector_batch,
    ensure_microsec_loaded,
    get_ingested_receipts,
    get_microsec_feed,
    get_microsec_status,
    get_prospector_deployments,
    ingest_signed_receipts,
    is_state_loaded,
    recall_prospector,
    run_live_osint_sweep,
    triage_single_payload,
)

logger = logging.getLogger("routers.microsec_swarm")

router = APIRouter(prefix="/api/microsec", tags=["awzeal-microsec"])

_BG_TASKS: set[asyncio.Task[Any]] = set()


def _schedule_bg(coro: Any) -> None:
    task = asyncio.create_task(coro)
    _BG_TASKS.add(task)
    task.add_done_callback(_BG_TASKS.discard)


async def _emit_flux_telemetry(event_type: str, summary: dict[str, Any]) -> None:
    """Best-effort non-blocking telemetry emit to AitherFlux if configured & reachable."""
    flux_url = str(os.environ.get("AITHER_FLUX_URL", "http://aither-flux:8117") or "").strip().rstrip("/")
    if not flux_url:
        return
    try:
        async with httpx.AsyncClient(timeout=2.0) as client:
            await client.post(
                f"{flux_url}/emit",
                json={
                    "source": "shadowbroker.microsec_swarm",
                    "event_type": event_type,
                    "payload": summary,
                },
            )
    except Exception:
        pass


# ---------------------------------------------------------------------------
# Request models
# ---------------------------------------------------------------------------

class MicrosecSweepRequest(BaseModel):
    limit: int = Field(default=48, ge=1, le=200)
    sync_pins: bool = Field(default=True)
    sources: list[str] | None = Field(default=None)


class MicrosecTriageRequest(BaseModel):
    payload: dict[str, Any] = Field(..., description="JSON threat/OSINT artifact for zero-libc ELF triage")
    agent_id: str | None = Field(default=None, max_length=48)
    plane: str = Field(default="shadowbroker", max_length=24)


class MicrosecIngestReceiptsRequest(BaseModel):
    awseal: dict[str, Any] = Field(..., description="awseal v1 Ed25519 seal document")
    tier2_patches: dict[str, Any] | None = Field(default=None, description="Parsed Tier-2 RED->PATCH->GREEN patch summary")
    tier2_patches_raw: str | None = Field(
        default=None,
        description="Optional exact raw JSON text of spark_tier2_patches.json for end-to-end SHA-256 content verification",
    )
    source: str = Field(default="swarm10k", max_length=80)
    source_url: str = Field(default="https://swarm10k.agentvs.ai/", max_length=300)
    expected_public_key: str | None = Field(default=None, max_length=128)
    sync_pins: bool = Field(default=True)


class ProspectorTarget(BaseModel):
    name: str = Field(..., min_length=1, max_length=80)
    lat: float = Field(..., ge=-90.0, le=90.0)
    lng: float = Field(..., ge=-180.0, le=180.0)
    radius_km: float = Field(default=150.0, ge=5.0, le=2500.0)
    mission_profile: str = Field(default="full_spectrum", max_length=32)
    max_sub_agents: int = Field(default=8, ge=0, le=32)


class MicrosecProspectRequest(BaseModel):
    # Single deployment fields OR multi-region constellation targets list
    name: str | None = Field(default=None, max_length=80)
    lat: float | None = Field(default=None, ge=-90.0, le=90.0)
    lng: float | None = Field(default=None, ge=-180.0, le=180.0)
    radius_km: float = Field(default=150.0, ge=5.0, le=2500.0)
    mission_profile: str = Field(default="full_spectrum", max_length=32)
    max_sub_agents: int = Field(default=8, ge=0, le=32)
    targets: list[ProspectorTarget] | None = Field(default=None, max_length=24)
    sync_pins: bool = Field(default=True)


# ---------------------------------------------------------------------------
# Public read-safe endpoints (SHADOWBROKER_PUBLIC_READ_ROUTES)
# ---------------------------------------------------------------------------

async def _ensure_loaded_async() -> None:
    if not is_state_loaded():
        await asyncio.to_thread(ensure_microsec_loaded)


@router.get("/status", dependencies=[Depends(require_public_read_or_local_operator)])
@limiter.limit("60/minute")
async def microsec_status(request: Request) -> dict[str, Any]:
    await _ensure_loaded_async()
    return get_microsec_status()


@router.get("/feed", dependencies=[Depends(require_public_read_or_local_operator)])
@limiter.limit("60/minute")
async def microsec_feed(
    request: Request,
    severity: str = Query(default="", max_length=16),
    source_layer: str = Query(default="", max_length=32),
    limit: int = Query(default=100, ge=1, le=500),
) -> dict[str, Any]:
    await _ensure_loaded_async()
    return get_microsec_feed(severity=severity, source_layer=source_layer, limit=limit)


@router.get("/geojson", dependencies=[Depends(require_public_read_or_local_operator)])
@limiter.limit("60/minute")
async def microsec_geojson(
    request: Request,
    min_score: int = Query(default=0, ge=0, le=100),
    include_receipts: bool = Query(default=True),
) -> dict[str, Any]:
    await _ensure_loaded_async()
    return build_microsec_geojson(min_score=min_score, include_receipts=include_receipts)


@router.get("/receipts", dependencies=[Depends(require_public_read_or_local_operator)])
@limiter.limit("60/minute")
async def microsec_receipts(request: Request) -> dict[str, Any]:
    await _ensure_loaded_async()
    return get_ingested_receipts()


@router.get("/prospectors", dependencies=[Depends(require_public_read_or_local_operator)])
@limiter.limit("60/minute")
async def microsec_prospectors(request: Request) -> dict[str, Any]:
    await _ensure_loaded_async()
    return get_prospector_deployments()


# ---------------------------------------------------------------------------
# Operator-gated execution & ingestion endpoints (fail closed 403)
# ---------------------------------------------------------------------------

@router.post("/sweep", dependencies=[Depends(require_local_operator)])
@limiter.limit("12/minute")
async def microsec_sweep(request: Request, body: MicrosecSweepRequest = MicrosecSweepRequest()) -> dict[str, Any]:
    try:
        result = await asyncio.to_thread(
            run_live_osint_sweep,
            limit=body.limit,
            sources=body.sources,
            sync_pins=body.sync_pins,
        )
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc

    _schedule_bg(
        _emit_flux_telemetry(
            "microsec.sweep.completed",
            {
                "sweep_id": result["sweep_id"],
                "total_triaged": result["total_triaged"],
                "merkle_root": result["merkle_root"],
                "severity_counts": result["severity_counts"],
                "wall_ms": result["wall_ms"],
            },
        )
    )
    return {"ok": True, **result}


@router.post("/triage", dependencies=[Depends(require_local_operator)])
@limiter.limit("60/minute")
async def microsec_triage(request: Request, body: MicrosecTriageRequest) -> dict[str, Any]:
    try:
        return await asyncio.to_thread(
            triage_single_payload,
            body.payload,
            agent_id=body.agent_id,
            plane=body.plane,
        )
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.post("/ingest-receipts", dependencies=[Depends(require_local_operator)])
@limiter.limit("20/minute")
async def microsec_ingest_receipts(
    request: Request,
    body: MicrosecIngestReceiptsRequest,
) -> dict[str, Any]:
    try:
        result = await asyncio.to_thread(
            ingest_signed_receipts,
            awseal=body.awseal,
            tier2_patches=body.tier2_patches,
            tier2_patches_raw=body.tier2_patches_raw,
            source=body.source,
            source_url=body.source_url,
            expected_public_key=body.expected_public_key,
            sync_pins=body.sync_pins,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    bundle = result["bundle"]
    _schedule_bg(
        _emit_flux_telemetry(
            "microsec.receipts.ingested",
            {
                "bundle_id": bundle["bundle_id"],
                "subject": (bundle.get("awseal") or {}).get("subject"),
                "merkle_root": ((bundle.get("awseal") or {}).get("meta") or {}).get("merkle_root"),
                "tier2_verified": (bundle.get("tier2_summary") or {}).get("patches_verified", 0),
                "pin_count": (result.get("pin_sync") or {}).get("pin_count", 0),
            },
        )
    )
    return result


@router.post("/prospect", dependencies=[Depends(require_local_operator)])
@limiter.limit("20/minute")
async def microsec_prospect(
    request: Request,
    body: MicrosecProspectRequest,
) -> dict[str, Any]:
    """Deploy Prospector-Class zero-libc micro-agent(s) to any coordinate(s) on Earth."""
    try:
        if body.targets:
            result = await asyncio.to_thread(
                deploy_prospector_batch,
                [t.model_dump() for t in body.targets],
                sync_pins=body.sync_pins,
            )
            _schedule_bg(
                _emit_flux_telemetry(
                    "microsec.prospectors.constellation_deployed",
                    {
                        "deployed_zones": result["deployed_zones"],
                        "total_zero_libc_agents": result["total_zero_libc_agents"],
                        "constellation_merkle_root": result["constellation_merkle_root"],
                        "wall_ms": result["wall_ms"],
                    },
                )
            )
            return result

        if body.lat is None or body.lng is None:
            raise HTTPException(
                status_code=400,
                detail="Provide either (lat, lng) for a single Prospector drop or targets[] for a global constellation",
            )
        result = await asyncio.to_thread(
            deploy_prospector,
            name=body.name or f"Zone {body.lat:.2f},{body.lng:.2f}",
            lat=body.lat,
            lng=body.lng,
            radius_km=body.radius_km,
            mission_profile=body.mission_profile,
            max_sub_agents=body.max_sub_agents,
            sync_pins=body.sync_pins,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc

    dep = result["deployment"]
    _schedule_bg(
        _emit_flux_telemetry(
            "microsec.prospector.deployed",
            {
                "deployment_id": dep["deployment_id"],
                "name": dep["name"],
                "lat": dep["lat"],
                "lng": dep["lng"],
                "classification": dep["classification"],
                "agent_count": dep["agent_count"],
                "merkle_root": dep["merkle_root"],
            },
        )
    )
    return result


@router.delete("/prospectors/{deployment_id}", dependencies=[Depends(require_local_operator)])
@limiter.limit("30/minute")
async def microsec_recall_prospector(request: Request, deployment_id: str) -> dict[str, Any]:
    res = await asyncio.to_thread(recall_prospector, deployment_id)
    if not res["ok"]:
        raise HTTPException(status_code=404, detail=f"Prospector deployment {deployment_id!r} not found")
    return res
