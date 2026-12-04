"""Hyper-local Ground-Truth World Packet service for ShadowBroker.

Combines zero-latency spatial slices of ShadowBroker's live in-memory telemetry
store (`_store.latest_data`) + indexed `/app/data/cctv.db` spatial lookup with
cached, fail-soft external enrichers:
  - AWS Terrarium RGB DEM 3x3 elevation/slope/aspect sampler (zoom 14)
  - Nominatim zoom=18 street/neighborhood reverse geocode (offline fallback)
  - Open-Meteo global point weather + pure-math NOAA solar position

Every enricher is independently cached and fail-soft so `GET /api/ground-truth`
always responds cleanly even if any single upstream times out.
"""

from __future__ import annotations

import concurrent.futures
import io
import logging
import math
import os
import sqlite3
import threading
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.parse import quote, urlencode, urlparse

import requests
from cachetools import TTLCache

logger = logging.getLogger(__name__)

# ---------------------------------------------------------------------------
# Constants & Caches
# ---------------------------------------------------------------------------

EARTH_RADIUS_KM = 6371.0088
TERRARIUM_ZOOM = 14
TERRARIUM_URL_TMPL = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"
OPEN_METEO_URL = "https://api.open-meteo.com/v1/forecast"
NOMINATIM_REVERSE_URL = "https://nominatim.openstreetmap.org/reverse"
PHOTON_REVERSE_URL = "https://photon.komoot.io/reverse"
WIKI_GEOSEARCH_URL = "https://en.wikipedia.org/w/api.php"

_TERRARIUM_TILE_CACHE: TTLCache[tuple[int, int, int], Any] = TTLCache(maxsize=256, ttl=86400)
_GEOCODE_CACHE: TTLCache[str, dict[str, Any]] = TTLCache(maxsize=1000, ttl=3600)
_WEATHER_CACHE: TTLCache[str, dict[str, Any]] = TTLCache(maxsize=500, ttl=600)
_POI_CACHE: TTLCache[str, list[dict[str, Any]]] = TTLCache(maxsize=600, ttl=600)
_PACKET_CACHE: TTLCache[tuple[float, float, int, int], dict[str, Any]] = TTLCache(maxsize=512, ttl=15)

_CACHE_LOCK = threading.Lock()
_NOMINATIM_LOCK = threading.Lock()
_NOMINATIM_LAST_TS = 0.0
_CCTV_INDEX_LOCK = threading.Lock()
_CCTV_INDEX_READY_PATHS: set[str] = set()

_WMO_WEATHER_LABELS: dict[int, str] = {
    0: "Clear sky",
    1: "Mainly clear",
    2: "Partly cloudy",
    3: "Overcast",
    45: "Fog",
    48: "Rime fog",
    51: "Light drizzle",
    53: "Moderate drizzle",
    55: "Dense drizzle",
    56: "Freezing drizzle",
    57: "Dense freezing drizzle",
    61: "Slight rain",
    63: "Moderate rain",
    65: "Heavy rain",
    66: "Light freezing rain",
    67: "Heavy freezing rain",
    71: "Slight snowfall",
    73: "Moderate snowfall",
    75: "Heavy snowfall",
    77: "Snow grains",
    80: "Slight rain showers",
    81: "Moderate rain showers",
    82: "Violent rain showers",
    85: "Slight snow showers",
    86: "Heavy snow showers",
    95: "Thunderstorm",
    96: "Thunderstorm with slight hail",
    99: "Thunderstorm with heavy hail",
}

_CARDINALS = ("N", "NE", "E", "SE", "S", "SW", "W", "NW")


def clear_caches() -> None:
    """Clear process-local caches (used by unit tests)."""
    with _CACHE_LOCK:
        _TERRARIUM_TILE_CACHE.clear()
        _GEOCODE_CACHE.clear()
        _WEATHER_CACHE.clear()
        _POI_CACHE.clear()
        _PACKET_CACHE.clear()
    with _CCTV_INDEX_LOCK:
        _CCTV_INDEX_READY_PATHS.clear()


# ---------------------------------------------------------------------------
# Geospatial math helpers
# ---------------------------------------------------------------------------


def haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    r1, r2 = math.radians(lat1), math.radians(lat2)
    dlat = math.radians(lat2 - lat1)
    dlng = math.radians(lng2 - lng1)
    a = math.sin(dlat / 2.0) ** 2 + math.cos(r1) * math.cos(r2) * math.sin(dlng / 2.0) ** 2
    return 2.0 * EARTH_RADIUS_KM * math.asin(min(1.0, math.sqrt(max(0.0, a))))


def bearing_deg(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    r1, r2 = math.radians(lat1), math.radians(lat2)
    dlng = math.radians(lng2 - lng1)
    y = math.sin(dlng) * math.cos(r2)
    x = math.cos(r1) * math.sin(r2) - math.sin(r1) * math.cos(r2) * math.cos(dlng)
    return (math.degrees(math.atan2(y, x)) + 360.0) % 360.0


def compass_cardinal(deg: float) -> str:
    idx = int(((deg % 360.0) + 22.5) // 45.0) % 8
    return _CARDINALS[idx]


def _safe_float(val: Any) -> float | None:
    if val is None or isinstance(val, bool):
        return None
    try:
        num = float(val)
    except (TypeError, ValueError):
        return None
    return num if math.isfinite(num) else None


def _item_coords(item: dict[str, Any]) -> tuple[float, float] | None:
    lat = _safe_float(item.get("lat"))
    lng = _safe_float(item.get("lng"))
    if lng is None:
        lng = _safe_float(item.get("lon"))
    if lat is not None and lng is not None and -90.0 <= lat <= 90.0 and -180.0 <= lng <= 180.0:
        return lat, lng

    coords = item.get("coords")
    if isinstance(coords, (list, tuple)) and len(coords) >= 2:
        c0 = _safe_float(coords[0])
        c1 = _safe_float(coords[1])
        if c0 is not None and c1 is not None and -90.0 <= c0 <= 90.0 and -180.0 <= c1 <= 180.0:
            return c0, c1

    geom = item.get("geometry")
    if isinstance(geom, dict) and geom.get("type") == "Point":
        gcoords = geom.get("coordinates")
        if isinstance(gcoords, (list, tuple)) and len(gcoords) >= 2:
            glng = _safe_float(gcoords[0])
            glat = _safe_float(gcoords[1])
            if glat is not None and glng is not None and -90.0 <= glat <= 90.0 and -180.0 <= glng <= 180.0:
                return glat, glng

    return None


def _bbox_deltas(lat: float, radius_km: float) -> tuple[float, float]:
    dlat = radius_km / 111.32
    cos_lat = max(0.05, math.cos(math.radians(lat)))
    dlng = min(180.0, radius_km / (111.32 * cos_lat))
    return dlat, dlng


# ---------------------------------------------------------------------------
# 1. NOAA-style Solar Position (pure math, zero latency)
# ---------------------------------------------------------------------------


def compute_solar_position(lat: float, lng: float, utc_dt: datetime | None = None) -> dict[str, Any]:
    """Compute solar elevation, azimuth, local solar hour, and daylight phase."""
    now = utc_dt or datetime.now(timezone.utc)
    if now.tzinfo is None:
        now = now.replace(tzinfo=timezone.utc)

    doy = now.timetuple().tm_yday
    utc_hours = now.hour + now.minute / 60.0 + now.second / 3600.0
    gamma = 2.0 * math.pi / 365.0 * (doy - 1 + (utc_hours - 12.0) / 24.0)

    eqtime = 229.18 * (
        0.000075
        + 0.001868 * math.cos(gamma)
        - 0.032077 * math.sin(gamma)
        - 0.014615 * math.cos(2 * gamma)
        - 0.040849 * math.sin(2 * gamma)
    )
    decl = (
        0.006918
        - 0.399912 * math.cos(gamma)
        + 0.070257 * math.sin(gamma)
        - 0.006758 * math.cos(2 * gamma)
        + 0.000907 * math.sin(2 * gamma)
        - 0.002697 * math.cos(3 * gamma)
        + 0.00148 * math.sin(3 * gamma)
    )

    true_solar_min = (utc_hours * 60.0 + eqtime + 4.0 * lng) % 1440.0
    local_solar_hour = true_solar_min / 60.0
    hour_angle_deg = true_solar_min / 4.0 - 180.0
    ha_rad = math.radians(hour_angle_deg)
    lat_rad = math.radians(lat)

    cos_zenith = (
        math.sin(lat_rad) * math.sin(decl)
        + math.cos(lat_rad) * math.cos(decl) * math.cos(ha_rad)
    )
    cos_zenith = max(-1.0, min(1.0, cos_zenith))
    zenith = math.acos(cos_zenith)
    elevation_deg = 90.0 - math.degrees(zenith)

    denom = math.cos(lat_rad) * math.sin(zenith)
    if abs(denom) < 1e-6:
        azimuth_deg = 180.0 if lat >= 0 else 0.0
    else:
        cos_az = (math.sin(lat_rad) * cos_zenith - math.sin(decl)) / denom
        cos_az = max(-1.0, min(1.0, cos_az))
        az = math.degrees(math.acos(cos_az))
        azimuth_deg = (az + 180.0) % 360.0 if hour_angle_deg > 0 else (540.0 - az) % 360.0

    if elevation_deg < -6.0:
        phase = "night"
    elif elevation_deg < 0.0:
        phase = "dawn" if local_solar_hour < 12.0 else "dusk"
    elif elevation_deg < 10.0:
        phase = "golden_hour"
    else:
        phase = "day"

    return {
        "solar_elevation_deg": round(elevation_deg, 2),
        "solar_azimuth_deg": round(azimuth_deg, 1),
        "local_solar_hour": round(local_solar_hour, 2),
        "daylight_phase": phase,
        "is_daylight": elevation_deg >= 0.0,
        "utc_iso": now.isoformat(),
    }


# ---------------------------------------------------------------------------
# 2. AWS Terrarium RGB DEM 3x3 Elevation / Slope / Aspect Sampler
# ---------------------------------------------------------------------------


def latlng_to_terrarium_tile_pixel(lat: float, lng: float, zoom: int = TERRARIUM_ZOOM) -> tuple[int, int, int, int]:
    """Convert WGS84 (lat, lng) to Web Mercator tile (tx, ty) and pixel (px, py)."""
    lat_clamped = max(-85.05112878, min(85.05112878, lat))
    n = 1 << zoom
    xf = (lng + 180.0) / 360.0 * n
    lat_rad = math.radians(lat_clamped)
    yf = (1.0 - math.log(math.tan(lat_rad) + 1.0 / math.cos(lat_rad)) / math.pi) / 2.0 * n

    tx = int(math.floor(xf)) % n
    ty = max(0, min(n - 1, int(math.floor(yf))))
    px = max(0, min(255, int(math.floor((xf - math.floor(xf)) * 256.0))))
    py = max(0, min(255, int(math.floor((yf - math.floor(yf)) * 256.0))))
    return tx, ty, px, py


def decode_terrarium_rgb(r: int, g: int, b: int) -> float:
    """Decode AWS Terrarium RGB pixel into elevation in meters."""
    return (float(r) * 256.0 + float(g) + float(b) / 256.0) - 32768.0


def compute_slope_aspect_from_grid(grid_3x3: list[list[float]], meters_per_pixel: float) -> tuple[float, float]:
    """Compute Horn 3x3 terrain slope (deg) and downhill aspect (deg clockwise from N)."""
    mpp = max(0.5, float(meters_per_pixel))
    a, b, c = grid_3x3[0]
    d, _e, f = grid_3x3[1]
    g, h, i = grid_3x3[2]

    dz_dx = ((c + 2.0 * f + i) - (a + 2.0 * d + g)) / (8.0 * mpp)
    dz_dy = ((g + 2.0 * h + i) - (a + 2.0 * b + c)) / (8.0 * mpp)

    slope_deg = math.degrees(math.atan(math.hypot(dz_dx, dz_dy)))
    if abs(dz_dx) < 1e-6 and abs(dz_dy) < 1e-6:
        aspect_deg = 0.0
    else:
        # Downhill vector in screen coords: (-dz_dx east, -dz_dy south) -> north = +dz_dy
        aspect_deg = (math.degrees(math.atan2(-dz_dx, dz_dy)) + 360.0) % 360.0
    return round(slope_deg, 2), round(aspect_deg, 1)


def _classify_terrain(elevation_m: float, slope_deg: float) -> str:
    if elevation_m <= 0.2 and slope_deg < 0.35:
        return "water_or_sea_level"
    if slope_deg < 3.0:
        return "flat"
    if slope_deg < 10.0:
        return "gentle"
    if slope_deg < 20.0:
        return "moderate"
    if slope_deg < 35.0:
        return "steep"
    return "cliff"


def _fetch_terrarium_tile_rgb(zoom: int, tx: int, ty: int):
    key = (zoom, tx, ty)
    with _CACHE_LOCK:
        cached = _TERRARIUM_TILE_CACHE.get(key)
    if cached is not None:
        return cached

    from PIL import Image

    url = TERRARIUM_URL_TMPL.format(z=zoom, x=tx, y=ty)
    resp = requests.get(
        url,
        timeout=(3.0, 6.0),
        headers={"User-Agent": "AitherShadowBroker/1.0 (+https://shadowbroker.aitherium.com)"},
    )
    if resp.status_code != 200:
        raise RuntimeError(f"Terrarium HTTP {resp.status_code}")

    img = Image.open(io.BytesIO(resp.content)).convert("RGB")
    with _CACHE_LOCK:
        _TERRARIUM_TILE_CACHE[key] = img
    return img


def sample_terrarium_elevation(lat: float, lng: float, zoom: int = TERRARIUM_ZOOM) -> dict[str, Any]:
    """Sample exact elevation, slope, and aspect from AWS Terrarium RGB DEM."""
    tx, ty, px, py = latlng_to_terrarium_tile_pixel(lat, lng, zoom)
    try:
        img = _fetch_terrarium_tile_rgb(zoom, tx, ty)
        w, h = img.size
        grid: list[list[float]] = []
        for dy in (-1, 0, 1):
            row: list[float] = []
            sy = max(0, min(h - 1, py + dy))
            for dx in (-1, 0, 1):
                sx = max(0, min(w - 1, px + dx))
                r, g, b = img.getpixel((sx, sy))
                row.append(decode_terrarium_rgb(r, g, b))
            grid.append(row)

        center_elev = round(grid[1][1], 1)
        mpp = 156543.03392 * max(0.05, math.cos(math.radians(lat))) / (1 << zoom)
        slope_deg, aspect_deg = compute_slope_aspect_from_grid(grid, mpp)
        return {
            "available": True,
            "source": "aws-terrarium",
            "zoom": zoom,
            "tile": [zoom, tx, ty],
            "elevation_m": center_elev,
            "slope_deg": slope_deg,
            "aspect_deg": aspect_deg,
            "aspect_cardinal": compass_cardinal(aspect_deg),
            "terrain_class": _classify_terrain(center_elev, slope_deg),
        }
    except Exception as exc:
        logger.debug("Terrarium elevation sample failed for (%.4f, %.4f): %s", lat, lng, exc)
        return {
            "available": False,
            "source": "aws-terrarium",
            "zoom": zoom,
            "elevation_m": None,
            "slope_deg": None,
            "aspect_deg": None,
            "aspect_cardinal": None,
            "terrain_class": "unknown",
        }


# ---------------------------------------------------------------------------
# 3. Street-Level Reverse Geocode (Nominatim zoom=18 + offline fallback)
# ---------------------------------------------------------------------------


def _reverse_geocode_offline(lat: float, lng: float) -> dict[str, Any]:
    try:
        import reverse_geocoder as rg

        hit = rg.search((lat, lng), mode=1)[0]
        city = str(hit.get("name") or "").strip()
        state = str(hit.get("admin1") or "").strip()
        cc = str(hit.get("cc") or "").upper().strip()
        display = ", ".join(p for p in (city, state, cc) if p) or f"{lat:.4f}, {lng:.4f}"
        return {
            "display_name": display,
            "road": "",
            "neighbourhood": "",
            "suburb": "",
            "city": city,
            "state": state,
            "country": cc,
            "country_code": cc,
            "place_name": city or display,
            "source": "offline-rg",
        }
    except Exception:
        return {
            "display_name": f"{lat:.4f}, {lng:.4f}",
            "road": "",
            "neighbourhood": "",
            "suburb": "",
            "city": "",
            "state": "",
            "country": "",
            "country_code": "",
            "place_name": f"{lat:.4f}, {lng:.4f}",
            "source": "coords-fallback",
        }


def reverse_geocode_street(lat: float, lng: float) -> dict[str, Any]:
    """Street/neighborhood reverse geocode (zoom=18 Nominatim with offline fallback)."""
    global _NOMINATIM_LAST_TS
    cache_key = f"{round(lat, 3):.3f},{round(lng, 3):.3f}"
    with _CACHE_LOCK:
        cached = _GEOCODE_CACHE.get(cache_key)
    if cached is not None:
        return cached

    try:
        from services.network_utils import outbound_user_agent

        ua = outbound_user_agent("nominatim")
    except Exception:
        ua = "AitherShadowBroker/1.0 (+https://shadowbroker.aitherium.com)"

    params = urlencode(
        {
            "lat": f"{lat:.6f}",
            "lon": f"{lng:.6f}",
            "format": "jsonv2",
            "zoom": "18",
            "addressdetails": "1",
            "accept-language": "en",
        }
    )
    url = f"{NOMINATIM_REVERSE_URL}?{params}"

    result: dict[str, Any] | None = None
    with _NOMINATIM_LOCK:
        elapsed = time.time() - _NOMINATIM_LAST_TS
        if elapsed < 1.05:
            time.sleep(1.05 - elapsed)
        _NOMINATIM_LAST_TS = time.time()
        try:
            resp = requests.get(
                url,
                timeout=(2.0, 3.5),
                headers={"User-Agent": ua, "Accept-Language": "en"},
            )
            if resp.status_code == 200:
                data = resp.json() or {}
                addr = data.get("address") if isinstance(data.get("address"), dict) else {}
                road = str(
                    addr.get("road")
                    or addr.get("pedestrian")
                    or addr.get("footway")
                    or addr.get("path")
                    or ""
                ).strip()
                neighbourhood = str(
                    addr.get("neighbourhood")
                    or addr.get("quarter")
                    or addr.get("hamlet")
                    or ""
                ).strip()
                suburb = str(addr.get("suburb") or addr.get("city_district") or "").strip()
                city = str(
                    addr.get("city")
                    or addr.get("town")
                    or addr.get("village")
                    or addr.get("municipality")
                    or addr.get("county")
                    or ""
                ).strip()
                state = str(addr.get("state") or addr.get("region") or "").strip()
                country = str(addr.get("country") or "").strip()
                cc = str(addr.get("country_code") or "").upper().strip()
                place_name = str(data.get("name") or "").strip() or road or neighbourhood or city or state or country
                display = str(data.get("display_name") or "").strip() or ", ".join(
                    p for p in (place_name, city, state, country) if p
                )
                result = {
                    "display_name": display,
                    "road": road,
                    "neighbourhood": neighbourhood,
                    "suburb": suburb,
                    "city": city,
                    "state": state,
                    "country": country,
                    "country_code": cc,
                    "place_name": place_name,
                    "category": str(data.get("category") or ""),
                    "type": str(data.get("type") or ""),
                    "source": "nominatim-z18",
                }
        except Exception as exc:
            logger.debug("Nominatim z18 reverse geocode failed: %s", exc)

    if result is None:
        result = _reverse_geocode_offline(lat, lng)

    with _CACHE_LOCK:
        _GEOCODE_CACHE[cache_key] = result
    return result


# ---------------------------------------------------------------------------
# 4. Global Point Weather (Open-Meteo, cached 10 min, fail-soft)
# ---------------------------------------------------------------------------


def fetch_point_weather(lat: float, lng: float) -> dict[str, Any]:
    cache_key = f"{round(lat, 2):.2f},{round(lng, 2):.2f}"
    with _CACHE_LOCK:
        cached = _WEATHER_CACHE.get(cache_key)
    if cached is not None:
        return cached

    params = urlencode(
        {
            "latitude": f"{lat:.4f}",
            "longitude": f"{lng:.4f}",
            "current": (
                "temperature_2m,relative_humidity_2m,apparent_temperature,"
                "is_day,precipitation,rain,snowfall,weather_code,cloud_cover,"
                "wind_speed_10m,wind_direction_10m"
            ),
            "timezone": "UTC",
        }
    )
    try:
        resp = requests.get(
            f"{OPEN_METEO_URL}?{params}",
            timeout=(2.0, 3.5),
            headers={"User-Agent": "AitherShadowBroker/1.0 (+https://shadowbroker.aitherium.com)"},
        )
        if resp.status_code == 200:
            data = resp.json() or {}
            cur = data.get("current") if isinstance(data.get("current"), dict) else {}
            code = cur.get("weather_code")
            code_int = int(code) if isinstance(code, (int, float)) else None
            payload = {
                "available": True,
                "source": "open-meteo",
                "temperature_c": _safe_float(cur.get("temperature_2m")),
                "apparent_temperature_c": _safe_float(cur.get("apparent_temperature")),
                "humidity_pct": _safe_float(cur.get("relative_humidity_2m")),
                "precipitation_mm": _safe_float(cur.get("precipitation")),
                "rain_mm": _safe_float(cur.get("rain")),
                "snowfall_cm": _safe_float(cur.get("snowfall")),
                "cloud_cover_pct": _safe_float(cur.get("cloud_cover")),
                "wind_speed_kmh": _safe_float(cur.get("wind_speed_10m")),
                "wind_direction_deg": _safe_float(cur.get("wind_direction_10m")),
                "weather_code": code_int,
                "weather_label": _WMO_WEATHER_LABELS.get(code_int, "Unknown") if code_int is not None else "Unknown",
                "is_day": bool(cur.get("is_day")) if cur.get("is_day") is not None else None,
                "observed_at": cur.get("time"),
            }
            with _CACHE_LOCK:
                _WEATHER_CACHE[cache_key] = payload
            return payload
    except Exception as exc:
        logger.debug("Open-Meteo fetch failed for (%.3f, %.3f): %s", lat, lng, exc)

    return {
        "available": False,
        "source": "open-meteo",
        "temperature_c": None,
        "weather_label": "Unknown",
    }


# ---------------------------------------------------------------------------
# 5. Indexed Spatial Query on /app/data/cctv.db
# ---------------------------------------------------------------------------


def _ensure_cctv_spatial_index(db_path: Path) -> None:
    key = str(db_path)
    with _CCTV_INDEX_LOCK:
        if key in _CCTV_INDEX_READY_PATHS:
            return
    if not db_path.exists():
        return
    try:
        conn = sqlite3.connect(str(db_path), timeout=3.0)
        try:
            conn.execute("CREATE INDEX IF NOT EXISTS idx_cctv_lat_lon ON cameras(lat, lon)")
            conn.commit()
        finally:
            conn.close()
        with _CCTV_INDEX_LOCK:
            _CCTV_INDEX_READY_PATHS.add(key)
    except Exception as exc:
        logger.debug("Could not ensure idx_cctv_lat_lon on %s: %s", db_path, exc)


def _cctv_proxy_url(media_url: str) -> str | None:
    raw = str(media_url or "").strip()
    if not raw:
        return None
    parsed = urlparse(raw)
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        return None
    try:
        from routers.cctv import _cctv_host_allowed

        if not _cctv_host_allowed(parsed.hostname):
            return None
    except Exception:
        pass
    return f"/api/cctv/media?url={quote(raw, safe='')}"


def query_nearest_cctv(
    lat: float,
    lng: float,
    radius_km: float = 25.0,
    limit: int = 4,
    db_path: Path | None = None,
) -> list[dict[str, Any]]:
    """Query nearest live CCTV cameras using the `(lat, lon)` SQLite index."""
    if limit <= 0:
        return []
    if db_path is None:
        from services.cctv_pipeline import DB_PATH as _CCTV_DB_PATH

        db_path = _CCTV_DB_PATH
    if not db_path.exists():
        return []

    _ensure_cctv_spatial_index(db_path)
    dlat, dlng = _bbox_deltas(lat, radius_km)
    s_lat, n_lat = max(-90.0, lat - dlat), min(90.0, lat + dlat)
    w_lng, e_lng = lng - dlng, lng + dlng

    candidates: list[dict[str, Any]] = []
    try:
        conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True, timeout=2.0)
        conn.row_factory = sqlite3.Row
        try:
            if w_lng < -180.0 or e_lng > 180.0:
                sql = (
                    "SELECT id, source_agency, lat, lon, direction_facing, media_url, media_type "
                    "FROM cameras WHERE lat BETWEEN ? AND ? AND (lon >= ? OR lon <= ?) LIMIT 400"
                )
                params = (s_lat, n_lat, ((w_lng + 180.0) % 360.0) - 180.0, ((e_lng + 180.0) % 360.0) - 180.0)
            else:
                sql = (
                    "SELECT id, source_agency, lat, lon, direction_facing, media_url, media_type "
                    "FROM cameras WHERE lat BETWEEN ? AND ? AND lon BETWEEN ? AND ? LIMIT 400"
                )
                params = (s_lat, n_lat, w_lng, e_lng)

            for row in conn.execute(sql, params):
                clat = _safe_float(row["lat"])
                clon = _safe_float(row["lon"])
                if clat is None or clon is None:
                    continue
                dist = haversine_km(lat, lng, clat, clon)
                if dist > radius_km:
                    continue
                media_url = str(row["media_url"] or "").strip()
                brg = bearing_deg(lat, lng, clat, clon)
                candidates.append(
                    {
                        "id": str(row["id"] or ""),
                        "source_agency": str(row["source_agency"] or ""),
                        "lat": clat,
                        "lon": clon,
                        "direction_facing": str(row["direction_facing"] or ""),
                        "media_type": str(row["media_type"] or "image"),
                        "media_url": media_url,
                        "proxy_url": _cctv_proxy_url(media_url),
                        "distance_km": round(dist, 2),
                        "bearing_deg": round(brg, 1),
                        "bearing_cardinal": compass_cardinal(brg),
                    }
                )
        finally:
            conn.close()
    except Exception as exc:
        logger.debug("CCTV spatial query failed: %s", exc)
        return []

    candidates.sort(key=lambda c: c["distance_km"])
    return candidates[:limit]


# ---------------------------------------------------------------------------
# 6. Zero-Latency Spatial Slice of _store.latest_data
# ---------------------------------------------------------------------------


def _slice_point_layer(
    items: list[dict[str, Any]] | None,
    lat: float,
    lng: float,
    radius_km: float,
    max_items: int,
    transform,
) -> tuple[list[dict[str, Any]], int]:
    if not items:
        return [], 0
    dlat, dlng = _bbox_deltas(lat, radius_km)
    matches: list[tuple[float, dict[str, Any]]] = []
    for item in items:
        if not isinstance(item, dict):
            continue
        coords = _item_coords(item)
        if coords is None:
            continue
        ilat, ilng = coords
        if abs(ilat - lat) > dlat:
            continue
        dl = abs(ilng - lng)
        if dl > 180.0:
            dl = 360.0 - dl
        if dl > dlng:
            continue
        dist = haversine_km(lat, lng, ilat, ilng)
        if dist <= radius_km:
            brg = bearing_deg(lat, lng, ilat, ilng)
            matches.append((dist, transform(item, ilat, ilng, dist, brg)))

    matches.sort(key=lambda pair: pair[0])
    total = len(matches)
    return [row for _, row in matches[:max_items]], total


def _iter_geometry_coords(coords: Any):
    if not isinstance(coords, (list, tuple)):
        return
    if len(coords) >= 2 and isinstance(coords[0], (int, float)) and isinstance(coords[1], (int, float)):
        yield float(coords[1]), float(coords[0])
        return
    for child in coords:
        yield from _iter_geometry_coords(child)


def _match_weather_alerts(alerts: list[dict[str, Any]] | None, lat: float, lng: float, radius_km: float) -> list[dict[str, Any]]:
    if not alerts:
        return []
    dlat, dlng = _bbox_deltas(lat, radius_km)
    matched: list[dict[str, Any]] = []
    for alert in alerts:
        if not isinstance(alert, dict):
            continue
        geom = alert.get("geometry")
        if not isinstance(geom, dict):
            continue
        pts = list(_iter_geometry_coords(geom.get("coordinates")))
        if not pts:
            continue
        lats = [p[0] for p in pts]
        lngs = [p[1] for p in pts]
        if (min(lats) - dlat) <= lat <= (max(lats) + dlat) and (min(lngs) - dlng) <= lng <= (max(lngs) + dlng):
            matched.append(
                {
                    "id": str(alert.get("id") or ""),
                    "event": str(alert.get("event") or ""),
                    "severity": str(alert.get("severity") or ""),
                    "urgency": str(alert.get("urgency") or ""),
                    "headline": str(alert.get("headline") or ""),
                    "expires": str(alert.get("expires") or ""),
                }
            )
            if len(matched) >= 6:
                break
    return matched


def slice_live_sensors(
    lat: float,
    lng: float,
    radius_km: float = 25.0,
    store_snapshot: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Slice ShadowBroker's in-memory telemetry store spatially around (lat, lng)."""
    if store_snapshot is None:
        from services.fetchers._store import get_latest_data_subset_refs

        store_snapshot = get_latest_data_subset_refs(
            "commercial_flights",
            "military_flights",
            "private_flights",
            "private_jets",
            "tracked_flights",
            "uavs",
            "ships",
            "satellites",
            "trains",
            "earthquakes",
            "firms_fires",
            "liveuamap",
            "gdelt",
            "news",
            "weather_alerts",
            "airports",
            "power_plants",
            "datacenters",
            "military_bases",
            "volcanoes",
            "sigint",
            "threat_level",
            "last_updated",
        )

    # Flights (combine all 6 aircraft buckets with slant distance)
    flight_buckets = (
        ("commercial", store_snapshot.get("commercial_flights")),
        ("military", store_snapshot.get("military_flights")),
        ("private", store_snapshot.get("private_flights")),
        ("jet", store_snapshot.get("private_jets")),
        ("tracked", store_snapshot.get("tracked_flights")),
        ("uav", store_snapshot.get("uavs")),
    )
    flight_radius = max(radius_km, 50.0)
    dlat_f, dlng_f = _bbox_deltas(lat, flight_radius)
    flight_hits: list[tuple[float, dict[str, Any]]] = []
    for cat, bucket in flight_buckets:
        if not isinstance(bucket, list):
            continue
        for fl in bucket:
            if not isinstance(fl, dict):
                continue
            coords = _item_coords(fl)
            if coords is None:
                continue
            flat, flng = coords
            if abs(flat - lat) > dlat_f:
                continue
            dl = abs(flng - lng)
            if dl > 180.0:
                dl = 360.0 - dl
            if dl > dlng_f:
                continue
            dist = haversine_km(lat, lng, flat, flng)
            if dist > flight_radius:
                continue
            alt_ft = _safe_float(fl.get("alt")) or 0.0
            alt_km = max(0.0, alt_ft * 0.0003048)
            slant_km = math.hypot(dist, alt_km)
            brg = bearing_deg(lat, lng, flat, flng)
            flight_hits.append(
                (
                    dist,
                    {
                        "category": cat,
                        "callsign": str(fl.get("callsign") or fl.get("registration") or fl.get("icao24") or "").strip(),
                        "icao24": str(fl.get("icao24") or ""),
                        "model": str(fl.get("model") or fl.get("aircraft_model") or ""),
                        "country": str(fl.get("country") or ""),
                        "lat": flat,
                        "lng": flng,
                        "alt_ft": round(alt_ft),
                        "heading": _safe_float(fl.get("heading")),
                        "speed_knots": _safe_float(fl.get("speed_knots")),
                        "distance_km": round(dist, 2),
                        "slant_distance_km": round(slant_km, 2),
                        "bearing_deg": round(brg, 1),
                        "bearing_cardinal": compass_cardinal(brg),
                    },
                )
            )
    flight_hits.sort(key=lambda pair: pair[0])
    flights_total = len(flight_hits)
    flights = [row for _, row in flight_hits[:15]]

    ships, ships_total = _slice_point_layer(
        store_snapshot.get("ships"),
        lat,
        lng,
        max(radius_km, 50.0),
        10,
        lambda s, ilat, ilng, dist, brg: {
            "mmsi": s.get("mmsi"),
            "name": str(s.get("name") or ""),
            "type": str(s.get("type") or ""),
            "country": str(s.get("country") or ""),
            "lat": ilat,
            "lng": ilng,
            "sog": _safe_float(s.get("sog")),
            "heading": _safe_float(s.get("heading")),
            "distance_km": round(dist, 2),
            "bearing_deg": round(brg, 1),
        },
    )

    satellites, sats_total = _slice_point_layer(
        store_snapshot.get("satellites"),
        lat,
        lng,
        max(radius_km * 15.0, 600.0),
        8,
        lambda s, ilat, ilng, dist, brg: {
            "id": s.get("id"),
            "name": str(s.get("name") or ""),
            "mission": str(s.get("mission") or ""),
            "country": str(s.get("country") or ""),
            "alt_km": _safe_float(s.get("alt_km")),
            "lat": ilat,
            "lng": ilng,
            "distance_km": round(dist, 1),
            "bearing_deg": round(brg, 1),
        },
    )

    trains, trains_total = _slice_point_layer(
        store_snapshot.get("trains"),
        lat,
        lng,
        radius_km,
        8,
        lambda t, ilat, ilng, dist, brg: {
            "id": str(t.get("id") or ""),
            "name": str(t.get("name") or ""),
            "route": str(t.get("route") or ""),
            "speed_kmh": _safe_float(t.get("speed_kmh")),
            "lat": ilat,
            "lng": ilng,
            "distance_km": round(dist, 2),
            "bearing_deg": round(brg, 1),
        },
    )

    earthquakes, quakes_total = _slice_point_layer(
        store_snapshot.get("earthquakes"),
        lat,
        lng,
        max(radius_km * 4.0, 150.0),
        6,
        lambda q, ilat, ilng, dist, brg: {
            "id": str(q.get("id") or ""),
            "mag": _safe_float(q.get("mag")),
            "place": str(q.get("place") or q.get("title") or ""),
            "lat": ilat,
            "lng": ilng,
            "distance_km": round(dist, 1),
            "bearing_deg": round(brg, 1),
        },
    )

    firms_fires, fires_total = _slice_point_layer(
        store_snapshot.get("firms_fires"),
        lat,
        lng,
        radius_km,
        8,
        lambda f, ilat, ilng, dist, brg: {
            "frp": _safe_float(f.get("frp")),
            "brightness": _safe_float(f.get("brightness")),
            "confidence": str(f.get("confidence") or ""),
            "acq_date": str(f.get("acq_date") or ""),
            "lat": ilat,
            "lng": ilng,
            "distance_km": round(dist, 2),
            "bearing_deg": round(brg, 1),
        },
    )

    event_radius = max(radius_km * 2.0, 50.0)
    liveuamap, liveuamap_total = _slice_point_layer(
        store_snapshot.get("liveuamap"),
        lat,
        lng,
        event_radius,
        6,
        lambda e, ilat, ilng, dist, brg: {
            "id": str(e.get("id") or ""),
            "title": str(e.get("title") or ""),
            "category": str(e.get("category") or ""),
            "region": str(e.get("region") or ""),
            "lat": ilat,
            "lng": ilng,
            "distance_km": round(dist, 1),
            "bearing_deg": round(brg, 1),
        },
    )

    gdelt, gdelt_total = _slice_point_layer(
        store_snapshot.get("gdelt"),
        lat,
        lng,
        event_radius,
        6,
        lambda g, ilat, ilng, dist, brg: {
            "name": str((g.get("properties") or {}).get("name") or ""),
            "count": (g.get("properties") or {}).get("count"),
            "lat": ilat,
            "lng": ilng,
            "distance_km": round(dist, 1),
            "bearing_deg": round(brg, 1),
        },
    )

    news, news_total = _slice_point_layer(
        store_snapshot.get("news"),
        lat,
        lng,
        event_radius,
        6,
        lambda n, ilat, ilng, dist, brg: {
            "id": str(n.get("id") or ""),
            "title": str(n.get("title") or ""),
            "source": str(n.get("source") or ""),
            "risk_score": _safe_float(n.get("risk_score")),
            "lat": ilat,
            "lng": ilng,
            "distance_km": round(dist, 1),
            "bearing_deg": round(brg, 1),
        },
    )

    airports, airports_total = _slice_point_layer(
        store_snapshot.get("airports"),
        lat,
        lng,
        max(radius_km * 2.0, 60.0),
        5,
        lambda a, ilat, ilng, dist, brg: {
            "iata": str(a.get("iata") or ""),
            "name": str(a.get("name") or ""),
            "lat": ilat,
            "lng": ilng,
            "distance_km": round(dist, 1),
            "bearing_deg": round(brg, 1),
        },
    )

    power_plants, power_total = _slice_point_layer(
        store_snapshot.get("power_plants"),
        lat,
        lng,
        radius_km,
        5,
        lambda p, ilat, ilng, dist, brg: {
            "name": str(p.get("name") or ""),
            "fuel_type": str(p.get("fuel_type") or ""),
            "capacity_mw": _safe_float(p.get("capacity_mw")),
            "lat": ilat,
            "lng": ilng,
            "distance_km": round(dist, 2),
        },
    )

    datacenters, dc_total = _slice_point_layer(
        store_snapshot.get("datacenters"),
        lat,
        lng,
        radius_km,
        5,
        lambda d, ilat, ilng, dist, brg: {
            "name": str(d.get("name") or ""),
            "company": str(d.get("company") or ""),
            "city": str(d.get("city") or ""),
            "lat": ilat,
            "lng": ilng,
            "distance_km": round(dist, 2),
        },
    )

    military_bases, bases_total = _slice_point_layer(
        store_snapshot.get("military_bases"),
        lat,
        lng,
        radius_km,
        5,
        lambda b, ilat, ilng, dist, brg: {
            "name": str(b.get("name") or ""),
            "branch": str(b.get("branch") or ""),
            "operator": str(b.get("operator") or ""),
            "lat": ilat,
            "lng": ilng,
            "distance_km": round(dist, 2),
        },
    )

    volcanoes, volcanoes_total = _slice_point_layer(
        store_snapshot.get("volcanoes"),
        lat,
        lng,
        max(radius_km * 4.0, 120.0),
        4,
        lambda v, ilat, ilng, dist, brg: {
            "name": str(v.get("name") or ""),
            "type": str(v.get("type") or ""),
            "elevation_m": _safe_float(v.get("elevation")),
            "lat": ilat,
            "lng": ilng,
            "distance_km": round(dist, 1),
        },
    )

    sigint_hits, sigint_total = _slice_point_layer(
        store_snapshot.get("sigint"),
        lat,
        lng,
        radius_km,
        5,
        lambda s, ilat, ilng, dist, brg: {
            "callsign": str(s.get("callsign") or s.get("short_name") or s.get("long_name") or ""),
            "source": str(s.get("source") or ""),
            "lat": ilat,
            "lng": ilng,
            "distance_km": round(dist, 2),
        },
    )

    weather_alerts = _match_weather_alerts(store_snapshot.get("weather_alerts"), lat, lng, radius_km)

    return {
        "radius_km": radius_km,
        "last_updated": store_snapshot.get("last_updated"),
        "threat_level": store_snapshot.get("threat_level"),
        "counts": {
            "flights": flights_total,
            "ships": ships_total,
            "satellites": sats_total,
            "trains": trains_total,
            "earthquakes": quakes_total,
            "firms_fires": fires_total,
            "liveuamap": liveuamap_total,
            "gdelt": gdelt_total,
            "news": news_total,
            "weather_alerts": len(weather_alerts),
            "airports": airports_total,
            "power_plants": power_total,
            "datacenters": dc_total,
            "military_bases": bases_total,
            "volcanoes": volcanoes_total,
            "sigint": sigint_total,
        },
        "flights": flights,
        "ships": ships,
        "satellites": satellites,
        "trains": trains,
        "earthquakes": earthquakes,
        "firms_fires": firms_fires,
        "liveuamap": liveuamap,
        "gdelt": gdelt,
        "news": news,
        "weather_alerts": weather_alerts,
        "infrastructure": {
            "airports": airports,
            "power_plants": power_plants,
            "datacenters": datacenters,
            "military_bases": military_bases,
            "volcanoes": volcanoes,
        },
        "sigint": sigint_hits,
    }


# ---------------------------------------------------------------------------
# 6b. Nearby Named POIs & Landmarks (Photon OSM + Wikipedia GeoSearch, fail-soft)
# ---------------------------------------------------------------------------


def _fetch_photon_pois(lat: float, lng: float, radius_km: float = 1.5, limit: int = 8) -> list[dict[str, Any]]:
    params = urlencode(
        {
            "lat": f"{lat:.6f}",
            "lon": f"{lng:.6f}",
            "limit": str(limit),
            "radius": f"{max(0.2, min(5.0, radius_km)):.2f}",
        }
    )
    url = f"{PHOTON_REVERSE_URL}?{params}"
    headers = {"User-Agent": "AitherShadowBroker/1.0 (+https://shadowbroker.aitherium.com)"}
    try:
        resp = requests.get(url, timeout=(2.0, 3.0), headers=headers)
        if resp.status_code != 200:
            return []
        payload = resp.json() or {}
        features = payload.get("features") if isinstance(payload, dict) else None
        if not isinstance(features, list):
            return []
        out: list[dict[str, Any]] = []
        for feat in features:
            if not isinstance(feat, dict):
                continue
            props = feat.get("properties") if isinstance(feat.get("properties"), dict) else {}
            geom = feat.get("geometry") if isinstance(feat.get("geometry"), dict) else {}
            coords = geom.get("coordinates") if isinstance(geom.get("coordinates"), list) else None
            if not coords or len(coords) < 2:
                continue
            plng = _safe_float(coords[0])
            plat = _safe_float(coords[1])
            if plat is None or plng is None:
                continue
            name = str(props.get("name") or props.get("street") or "").strip()
            if not name:
                continue
            category = str(props.get("osm_value") or props.get("osm_key") or props.get("type") or "place").strip()
            dist_km = haversine_km(lat, lng, plat, plng)
            brg = bearing_deg(lat, lng, plat, plng)
            out.append(
                {
                    "name": name,
                    "category": category,
                    "street": str(props.get("street") or props.get("name") or "").strip() if props.get("type") == "street" else str(props.get("street") or "").strip(),
                    "district": str(props.get("district") or props.get("locality") or "").strip(),
                    "city": str(props.get("city") or "").strip(),
                    "lat": round(plat, 6),
                    "lng": round(plng, 6),
                    "distance_m": int(round(dist_km * 1000.0)),
                    "distance_km": round(dist_km, 3),
                    "bearing_cardinal": compass_cardinal(brg),
                    "source": "photon-osm",
                }
            )
        return out
    except Exception as exc:
        logger.debug("Photon reverse POI lookup failed: %s", exc)
        return []


def _fetch_wikipedia_landmarks(lat: float, lng: float, radius_m: int = 1500, limit: int = 6) -> list[dict[str, Any]]:
    params = urlencode(
        {
            "action": "query",
            "list": "geosearch",
            "gscoord": f"{lat:.6f}|{lng:.6f}",
            "gsradius": str(max(100, min(10000, int(radius_m)))),
            "gslimit": str(limit),
            "format": "json",
        }
    )
    url = f"{WIKI_GEOSEARCH_URL}?{params}"
    headers = {"User-Agent": "AitherShadowBroker/1.0 (+https://shadowbroker.aitherium.com)"}
    try:
        resp = requests.get(url, timeout=(2.0, 3.0), headers=headers)
        if resp.status_code != 200:
            return []
        payload = resp.json() or {}
        hits = ((payload.get("query") or {}).get("geosearch")) if isinstance(payload, dict) else None
        if not isinstance(hits, list):
            return []
        out: list[dict[str, Any]] = []
        for hit in hits:
            if not isinstance(hit, dict):
                continue
            title = str(hit.get("title") or "").strip()
            plat = _safe_float(hit.get("lat"))
            plng = _safe_float(hit.get("lon"))
            if not title or plat is None or plng is None:
                continue
            dist_m = _safe_float(hit.get("dist"))
            dist_km = (dist_m / 1000.0) if dist_m is not None else haversine_km(lat, lng, plat, plng)
            brg = bearing_deg(lat, lng, plat, plng)
            out.append(
                {
                    "name": title,
                    "category": "landmark",
                    "lat": round(plat, 6),
                    "lng": round(plng, 6),
                    "distance_m": int(round(dist_km * 1000.0)),
                    "distance_km": round(dist_km, 3),
                    "bearing_cardinal": compass_cardinal(brg),
                    "source": "wikipedia",
                }
            )
        return out
    except Exception as exc:
        logger.debug("Wikipedia geosearch failed: %s", exc)
        return []


def fetch_nearby_pois(
    lat: float,
    lng: float,
    radius_m: int = 1500,
    limit: int = 6,
) -> list[dict[str, Any]]:
    """Fetch nearby named streets, POIs, and Wikipedia landmarks (cached, Overpass-free)."""
    cache_key = f"{round(lat, 3):.3f},{round(lng, 3):.3f}:{radius_m}:{limit}"
    with _CACHE_LOCK:
        cached = _POI_CACHE.get(cache_key)
    if cached is not None:
        return cached

    wiki_items = _fetch_wikipedia_landmarks(lat, lng, radius_m=radius_m, limit=limit)
    photon_items = _fetch_photon_pois(lat, lng, radius_km=radius_m / 1000.0, limit=limit + 2)

    merged: list[dict[str, Any]] = []
    seen: set[str] = set()
    # Prefer Wikipedia iconic landmarks first, then OSM/Photon streets & POIs, sorted by distance
    for item in sorted([*wiki_items, *photon_items], key=lambda x: (x.get("distance_m", 999999), 0 if x.get("source") == "wikipedia" else 1)):
        key = str(item.get("name") or "").strip().lower()
        if not key or key in seen:
            continue
        seen.add(key)
        merged.append(item)
        if len(merged) >= limit:
            break

    if merged:
        with _CACHE_LOCK:
            _POI_CACHE[cache_key] = merged
    return merged


def get_maritime_status() -> dict[str, Any]:
    """Honest AIS/AISHub + keyless Digitraffic public AIS status (zero synthetic vessels)."""
    ais_configured = False
    ais_connected = False
    proxy_spawns = 0
    try:
        from services import ais_stream

        ais_configured = bool(getattr(ais_stream, "API_KEY", ""))
        st = ais_stream.ais_proxy_status() or {}
        ais_connected = bool(st.get("connected"))
        proxy_spawns = int(st.get("proxy_spawn_count") or 0)
    except Exception:
        pass
    aishub_configured = bool(os.environ.get("AISHUB_USERNAME", "").strip())

    public_ais_count = 0
    try:
        from services.fetchers.digitraffic_ais import digitraffic_status

        public_ais_count = int(digitraffic_status().get("vessel_count") or 0)
    except Exception:
        pass

    if ais_connected:
        source = "aisstream"
        note = "Live global AISStream maritime feed active"
    elif public_ais_count > 0:
        source = "digitraffic_public_ais"
        note = (
            f"Keyless Digitraffic public AIS active ({public_ais_count} live Baltic/Nordic vessels); "
            "set AIS_API_KEY for global AISStream coverage"
        )
    elif not ais_configured and not aishub_configured:
        source = "carriers_only"
        note = "AIS_API_KEY and AISHUB_USERNAME not configured; Digitraffic public AIS warming up"
    else:
        source = "carriers_only"
        note = "AIS configured but upstream stream currently disconnected"

    return {
        "source": source,
        "ais_stream_configured": ais_configured,
        "ais_configured": ais_configured,
        "aishub_configured": aishub_configured,
        "ais_connected": ais_connected,
        "public_ais_vessels": public_ais_count,
        "proxy_spawn_count": proxy_spawns,
        "note": note,
    }


# ---------------------------------------------------------------------------
# 7. Combined Ground-Truth Packet Builder
# ---------------------------------------------------------------------------


def build_ground_truth_packet(
    lat: float,
    lng: float,
    *,
    sensor_radius_km: float = 25.0,
    cctv_limit: int = 4,
) -> dict[str, Any]:
    """Build a complete, cached, fail-soft hyper-local Ground-Truth World Packet."""
    radius = max(1.0, min(150.0, float(sensor_radius_km)))
    limit = max(0, min(12, int(cctv_limit)))
    cache_key = (round(lat, 4), round(lng, 4), int(round(radius)), limit)
    with _CACHE_LOCK:
        cached = _PACKET_CACHE.get(cache_key)
    if cached is not None:
        return cached

    solar = compute_solar_position(lat, lng)
    sensors = slice_live_sensors(lat, lng, radius_km=radius)
    maritime_status = get_maritime_status()

    pool = concurrent.futures.ThreadPoolExecutor(max_workers=5, thread_name_prefix="gt_packet")
    try:
        elev_fut = pool.submit(sample_terrarium_elevation, lat, lng)
        geo_fut = pool.submit(reverse_geocode_street, lat, lng)
        wx_fut = pool.submit(fetch_point_weather, lat, lng)
        cctv_fut = pool.submit(query_nearest_cctv, lat, lng, radius, limit)
        poi_fut = pool.submit(fetch_nearby_pois, lat, lng, 1500, 6)

        try:
            terrain = elev_fut.result(timeout=6.5)
        except Exception:
            terrain = {"available": False, "source": "aws-terrarium", "elevation_m": None, "slope_deg": None, "aspect_deg": None, "terrain_class": "unknown"}

        try:
            place = geo_fut.result(timeout=4.5)
        except Exception:
            place = _reverse_geocode_offline(lat, lng)

        try:
            weather = wx_fut.result(timeout=4.5)
        except Exception:
            weather = {"available": False, "source": "open-meteo", "temperature_c": None, "weather_label": "Unknown"}

        try:
            cctv = cctv_fut.result(timeout=3.0)
        except Exception:
            cctv = []

        try:
            pois = poi_fut.result(timeout=3.5)
        except Exception:
            pois = []
    finally:
        pool.shutdown(wait=False, cancel_futures=True)

    # Enrich coarse offline reverse geocode with real Photon street/district when available
    if isinstance(place, dict) and place.get("source") == "offline-rg" and pois:
        photon_hit = next((p for p in pois if p.get("source") == "photon-osm"), None)
        if photon_hit:
            place = dict(place)
            if not place.get("road") and photon_hit.get("street"):
                place["road"] = photon_hit["street"]
            if not place.get("neighbourhood") and photon_hit.get("district"):
                place["neighbourhood"] = photon_hit["district"]
            if photon_hit.get("city"):
                place["city"] = photon_hit["city"]
            if photon_hit.get("name"):
                place["place_name"] = photon_hit["name"]
            place["source"] = "photon-osm"

    packet = {
        "ok": True,
        "coordinates": {"lat": round(lat, 6), "lng": round(lng, 6)},
        "place": place,
        "terrain": terrain,
        "elevation_m": terrain.get("elevation_m"),
        "slope_deg": terrain.get("slope_deg"),
        "aspect_deg": terrain.get("aspect_deg"),
        "solar": solar,
        "weather": weather,
        "cctv": cctv,
        "cctv_count": len(cctv),
        "pois": pois,
        "poi_count": len(pois),
        "maritime_status": maritime_status,
        "sensors": sensors,
        "generated_at": datetime.now(timezone.utc).isoformat(),
    }

    if terrain.get("available"):
        with _CACHE_LOCK:
            _PACKET_CACHE[cache_key] = packet
    return packet
