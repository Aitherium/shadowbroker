"""Keyless public AIS maritime vessel ingestor via Finland Digitraffic Marine API.

Used cleanly when neither `AIS_API_KEY` (aisstream.io) nor `AISHUB_USERNAME`
(AISHub) is configured — supplying real live Baltic/Nordic AIS positions and
static vessel metadata (name, callsign, destination, IMO, shipType) with zero
API key and zero synthetic vessels.
"""

from __future__ import annotations

import logging
import threading
import time
from typing import Any

import requests

logger = logging.getLogger(__name__)

DIGITRAFFIC_LOCATIONS_URL = "https://meri.digitraffic.fi/api/ais/v1/locations"
DIGITRAFFIC_VESSELS_URL = "https://meri.digitraffic.fi/api/ais/v1/vessels"
DIGITRAFFIC_HEADERS = {
    "Accept": "application/json",
    "Accept-Encoding": "gzip",
    "Digitraffic-User": "AitherShadowBroker/1.0 (+https://shadowbroker.aitherium.com)",
}

LOCATIONS_TTL_S = 60.0
METADATA_TTL_S = 600.0
MAX_VESSELS = 1200

_lock = threading.Lock()
_meta_by_mmsi: dict[int, dict[str, Any]] = {}
_meta_fetched_at: float = 0.0
_cached_vessels: list[dict[str, Any]] = []
_cached_at: float = 0.0
_last_error: str | None = None


def clear_digitraffic_cache() -> None:
    """Reset in-memory Digitraffic AIS caches (for tests)."""
    global _meta_fetched_at, _cached_at, _last_error
    with _lock:
        _meta_by_mmsi.clear()
        _meta_fetched_at = 0.0
        _cached_vessels.clear()
        _cached_at = 0.0
        _last_error = None


def digitraffic_status() -> dict[str, Any]:
    """Return honest status telemetry for the Digitraffic public AIS fallback."""
    with _lock:
        count = len(_cached_vessels)
        age = int(time.time() - _cached_at) if _cached_at > 0 else None
        err = _last_error
    return {
        "source": "digitraffic_public_ais",
        "vessel_count": count,
        "cache_age_seconds": age,
        "last_error": err,
    }


def parse_digitraffic_payload(
    locations_payload: Any,
    vessels_meta: dict[int, dict[str, Any]] | None = None,
) -> list[dict[str, Any]]:
    """Transform Digitraffic GeoJSON `/locations` + `/vessels` metadata into ShadowBroker ships."""
    from services.ais_stream import classify_vessel, get_country_from_mmsi

    if not isinstance(locations_payload, dict):
        return []
    features = locations_payload.get("features")
    if not isinstance(features, list):
        return []

    meta_map = vessels_meta or {}
    out: list[dict[str, Any]] = []
    seen: set[int] = set()

    for feat in features:
        if not isinstance(feat, dict):
            continue
        geom = feat.get("geometry")
        props = feat.get("properties")
        if not isinstance(geom, dict) or not isinstance(props, dict):
            continue
        coords = geom.get("coordinates")
        if not isinstance(coords, (list, tuple)) or len(coords) < 2:
            continue
        try:
            lng = float(coords[0])
            lat = float(coords[1])
            mmsi = int(props.get("mmsi") or feat.get("mmsi") or 0)
        except (TypeError, ValueError):
            continue
        if mmsi <= 0 or mmsi in seen:
            continue
        if not (-90.0 <= lat <= 90.0 and -180.0 <= lng <= 180.0) or (lat == 0.0 and lng == 0.0):
            continue

        seen.add(mmsi)
        meta = meta_map.get(mmsi) or {}

        try:
            sog = float(props.get("sog") or 0.0)
        except (TypeError, ValueError):
            sog = 0.0
        if sog >= 102.2 or sog < 0:
            sog = 0.0

        try:
            cog = float(props.get("cog") or 0.0)
        except (TypeError, ValueError):
            cog = 0.0
        if cog >= 360.0 or cog < 0:
            cog = 0.0

        raw_heading = props.get("heading")
        try:
            heading = int(raw_heading) if raw_heading is not None else 511
        except (TypeError, ValueError):
            heading = 511
        if heading < 0 or heading >= 360:
            heading = int(round(cog)) % 360

        try:
            ship_type = int(meta.get("shipType") or 0)
        except (TypeError, ValueError):
            ship_type = 0

        try:
            imo = int(meta.get("imo") or 0)
        except (TypeError, ValueError):
            imo = 0

        name = str(meta.get("name") or "").strip() or f"MMSI {mmsi}"
        callsign = str(meta.get("callSign") or "").strip()
        destination = str(meta.get("destination") or "").strip() or "UNKNOWN"

        out.append(
            {
                "mmsi": mmsi,
                "name": name,
                "type": classify_vessel(ship_type, mmsi),
                "lat": round(lat, 5),
                "lng": round(lng, 5),
                "heading": heading,
                "sog": round(sog, 1),
                "cog": round(cog, 1),
                "callsign": callsign,
                "destination": destination,
                "imo": imo,
                "country": get_country_from_mmsi(mmsi),
                "source": "digitraffic_public_ais",
            }
        )
        if len(out) >= MAX_VESSELS:
            break

    return out


def _refresh_metadata_if_stale(now: float) -> dict[int, dict[str, Any]]:
    global _meta_fetched_at
    with _lock:
        if _meta_by_mmsi and (now - _meta_fetched_at) < METADATA_TTL_S:
            return dict(_meta_by_mmsi)

    try:
        resp = requests.get(
            DIGITRAFFIC_VESSELS_URL,
            timeout=(3.0, 6.0),
            headers=DIGITRAFFIC_HEADERS,
        )
        if resp.status_code == 200:
            rows = resp.json()
            if isinstance(rows, list):
                fresh: dict[int, dict[str, Any]] = {}
                for row in rows:
                    if not isinstance(row, dict):
                        continue
                    try:
                        mmsi = int(row.get("mmsi") or 0)
                    except (TypeError, ValueError):
                        continue
                    if mmsi > 0:
                        fresh[mmsi] = row
                with _lock:
                    _meta_by_mmsi.clear()
                    _meta_by_mmsi.update(fresh)
                    _meta_fetched_at = now
                return fresh
    except Exception as exc:
        logger.debug("Digitraffic vessel metadata fetch failed (non-fatal): %s", exc)

    with _lock:
        return dict(_meta_by_mmsi)


def fetch_digitraffic_ais_vessels(force: bool = False) -> list[dict[str, Any]]:
    """Fetch live keyless public AIS vessels from Finland Digitraffic (60s cache, fail-soft)."""
    global _cached_at, _last_error
    now = time.time()
    with _lock:
        if not force and _cached_vessels and (now - _cached_at) < LOCATIONS_TTL_S:
            return list(_cached_vessels)

    try:
        resp = requests.get(
            DIGITRAFFIC_LOCATIONS_URL,
            timeout=(3.0, 6.0),
            headers=DIGITRAFFIC_HEADERS,
        )
        if resp.status_code != 200:
            with _lock:
                _last_error = f"HTTP {resp.status_code}"
                return list(_cached_vessels)
        loc_payload = resp.json()
        meta = _refresh_metadata_if_stale(now)
        vessels = parse_digitraffic_payload(loc_payload, meta)
        with _lock:
            _cached_vessels.clear()
            _cached_vessels.extend(vessels)
            _cached_at = now
            _last_error = None
        logger.info("Digitraffic keyless public AIS: fetched %d live vessels", len(vessels))
        return vessels
    except Exception as exc:
        logger.warning("Digitraffic keyless public AIS fetch failed (non-fatal): %s", exc)
        with _lock:
            _last_error = str(exc)
            return list(_cached_vessels)
