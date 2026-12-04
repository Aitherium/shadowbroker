"""Hyper-local Ground-Truth World Packet API router (`GET /api/ground-truth`)."""

from __future__ import annotations

from fastapi import APIRouter, Query, Request, Response
from fastapi.responses import JSONResponse

from limiter import limiter
from services.ground_truth import build_ground_truth_packet

router = APIRouter()


@router.get("/api/ground-truth")
@limiter.limit("60/minute")
def api_ground_truth(
    request: Request,
    response: Response,
    lat: float = Query(..., ge=-90.0, le=90.0, description="WGS84 latitude"),
    lng: float = Query(..., ge=-180.0, le=180.0, description="WGS84 longitude"),
    sensor_radius_km: float = Query(
        25.0,
        ge=1.0,
        le=150.0,
        description="Spatial radius in km for local ShadowBroker feeds and CCTV cameras",
    ),
    cctv_limit: int = Query(
        4,
        ge=0,
        le=12,
        description="Maximum nearest indexed CCTV cameras to return",
    ),
):
    """Sync def so FastAPI runs in a threadpool without blocking the uvicorn event loop."""
    packet = build_ground_truth_packet(
        lat,
        lng,
        sensor_radius_km=sensor_radius_km,
        cctv_limit=cctv_limit,
    )
    return JSONResponse(
        content=packet,
        headers={"Cache-Control": "public, max-age=15"},
    )
