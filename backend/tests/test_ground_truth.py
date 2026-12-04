"""Unit tests for ShadowBroker hyper-local Ground-Truth World Packet service & router."""

from __future__ import annotations

import math
import sqlite3
from datetime import datetime, timezone
from pathlib import Path

import pytest
from PIL import Image

from services import ground_truth as gt


@pytest.fixture(autouse=True)
def _reset_gt_caches():
    gt.clear_caches()
    yield
    gt.clear_caches()


def test_terrarium_decode_and_slope_aspect():
    # Sea level = 32768 -> R=128, G=0, B=0
    assert gt.decode_terrarium_rgb(128, 0, 0) == pytest.approx(0.0, abs=1e-4)
    # +256m -> R=129, G=0, B=0
    assert gt.decode_terrarium_rgb(129, 0, 0) == pytest.approx(256.0, abs=1e-4)

    # Flat plane -> 0 deg slope
    flat = [[100.0] * 3 for _ in range(3)]
    slope, _aspect = gt.compute_slope_aspect_from_grid(flat, 10.0)
    assert slope == pytest.approx(0.0, abs=1e-3)

    # 45-degree slope descending toward East (higher in West column, lower in East column)
    east_down = [
        [20.0, 10.0, 0.0],
        [20.0, 10.0, 0.0],
        [20.0, 10.0, 0.0],
    ]
    slope, aspect = gt.compute_slope_aspect_from_grid(east_down, 10.0)
    assert slope == pytest.approx(45.0, abs=0.2)
    assert aspect == pytest.approx(90.0, abs=1.0)


def test_sample_terrarium_elevation_uses_tile_cache(monkeypatch):
    img = Image.new("RGB", (256, 256), (128, 100, 0))  # 100.0 m everywhere
    calls = {"count": 0}

    def fake_fetch(zoom, tx, ty):
        calls["count"] += 1
        return img

    monkeypatch.setattr(gt, "_fetch_terrarium_tile_rgb", fake_fetch)
    res = gt.sample_terrarium_elevation(37.7749, -122.4194)
    assert res["available"] is True
    assert res["elevation_m"] == pytest.approx(100.0, abs=0.1)
    assert res["slope_deg"] == pytest.approx(0.0, abs=0.1)
    assert res["terrain_class"] == "flat"
    assert calls["count"] == 1


def test_compute_solar_position_sf_noon_vs_midnight():
    # SF solar noon (~20:00 UTC in June) -> daylight high elevation
    noon = gt.compute_solar_position(37.7749, -122.4194, datetime(2026, 6, 21, 20, 0, tzinfo=timezone.utc))
    assert noon["is_daylight"] is True
    assert noon["solar_elevation_deg"] > 60.0
    assert noon["daylight_phase"] == "day"

    # SF solar midnight (~08:00 UTC in Dec) -> night
    midnight = gt.compute_solar_position(37.7749, -122.4194, datetime(2026, 12, 21, 8, 0, tzinfo=timezone.utc))
    assert midnight["is_daylight"] is False
    assert midnight["solar_elevation_deg"] < -20.0
    assert midnight["daylight_phase"] == "night"


def test_query_nearest_cctv_creates_index_and_sorts(tmp_path: Path):
    db = tmp_path / "cctv.db"
    conn = sqlite3.connect(str(db))
    conn.execute(
        """
        CREATE TABLE cameras (
            id TEXT PRIMARY KEY,
            source_agency TEXT,
            lat REAL,
            lon REAL,
            direction_facing TEXT,
            media_url TEXT,
            media_type TEXT,
            refresh_rate_seconds INTEGER
        )
        """
    )
    conn.executemany(
        "INSERT INTO cameras VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        [
            ("cal-1", "Caltrans", 37.7755, -122.4180, "N", "https://cwwp2.dot.ca.gov/data/d4/cctv/image/cam1.jpg", "image", 60),
            ("cal-2", "Caltrans", 37.8000, -122.4000, "E", "https://cwwp2.dot.ca.gov/data/d4/cctv/image/cam2.jpg", "image", 60),
            ("far-1", "NYC", 40.7128, -74.0060, "W", "https://webcams.nyctmc.org/cam3.jpg", "image", 60),
        ],
    )
    conn.commit()
    conn.close()

    cams = gt.query_nearest_cctv(37.7749, -122.4194, radius_km=15.0, limit=4, db_path=db)
    assert [c["id"] for c in cams] == ["cal-1", "cal-2"]
    assert cams[0]["distance_km"] < cams[1]["distance_km"]
    assert cams[0]["proxy_url"] and cams[0]["proxy_url"].startswith("/api/cctv/media?url=")

    # Verify index exists
    conn = sqlite3.connect(str(db))
    indexes = {row[1] for row in conn.execute("PRAGMA index_list(cameras)").fetchall()}
    conn.close()
    assert "idx_cctv_lat_lon" in indexes


def test_slice_live_sensors_filters_radius_and_computes_slant():
    snapshot = {
        "last_updated": "2026-12-04T11:00:00Z",
        "threat_level": {"level": "GUARDED", "score": 30},
        "commercial_flights": [
            {"callsign": "UAL101", "icao24": "a11111", "lat": 37.78, "lng": -122.42, "alt": 10000, "heading": 270, "speed_knots": 280},
            {"callsign": "FAR999", "icao24": "b99999", "lat": 51.50, "lng": -0.12, "alt": 35000, "heading": 90, "speed_knots": 450},
        ],
        "ships": [
            {"mmsi": 123456, "name": "SF BAY FERRY", "type": "passenger", "lat": 37.795, "lng": -122.393, "sog": 14.0, "heading": 45},
        ],
        "earthquakes": [
            {"id": "eq1", "mag": 3.4, "place": "10km E of Oakland", "lat": 37.80, "lng": -122.20},
        ],
        "airports": [
            {"iata": "SFO", "name": "San Francisco International", "lat": 37.6213, "lng": -122.3790},
        ],
        "weather_alerts": [
            {
                "id": "nws-1",
                "event": "Coastal Flood Advisory",
                "severity": "Minor",
                "urgency": "Expected",
                "headline": "SF Bay Coastal Advisory",
                "expires": "2026-12-05T00:00:00Z",
                "geometry": {
                    "type": "Polygon",
                    "coordinates": [[[-122.6, 37.6], [-122.2, 37.6], [-122.2, 37.9], [-122.6, 37.9], [-122.6, 37.6]]],
                },
            }
        ],
    }

    res = gt.slice_live_sensors(37.7749, -122.4194, radius_km=25.0, store_snapshot=snapshot)
    assert res["counts"]["flights"] == 1
    assert res["flights"][0]["callsign"] == "UAL101"
    assert res["flights"][0]["slant_distance_km"] > res["flights"][0]["distance_km"]
    assert res["counts"]["ships"] == 1
    assert res["counts"]["earthquakes"] == 1
    assert res["counts"]["airports"] == 1
    assert res["counts"]["weather_alerts"] == 1
    assert res["weather_alerts"][0]["event"] == "Coastal Flood Advisory"


def test_build_ground_truth_packet_fail_soft(monkeypatch):
    monkeypatch.setattr(gt, "sample_terrarium_elevation", lambda lat, lng: {"available": True, "elevation_m": 18.4, "slope_deg": 4.2, "aspect_deg": 120.0, "terrain_class": "gentle"})
    monkeypatch.setattr(gt, "reverse_geocode_street", lambda lat, lng: {"display_name": "Market St, San Francisco", "city": "San Francisco", "source": "nominatim-z18"})
    monkeypatch.setattr(gt, "fetch_point_weather", lambda lat, lng: (_ for _ in ()).throw(RuntimeError("upstream down")))
    monkeypatch.setattr(gt, "query_nearest_cctv", lambda lat, lng, r, l: [])
    monkeypatch.setattr(gt, "fetch_nearby_pois", lambda lat, lng, r=1500, l=6: [])
    monkeypatch.setattr(gt, "slice_live_sensors", lambda lat, lng, radius_km=25.0: {"counts": {"flights": 0}, "flights": []})

    packet = gt.build_ground_truth_packet(37.7749, -122.4194)
    assert packet["ok"] is True
    assert packet["elevation_m"] == 18.4
    assert packet["slope_deg"] == 4.2
    assert packet["place"]["city"] == "San Francisco"
    assert packet["weather"]["available"] is False
    assert packet["pois"] == []
    assert packet["poi_count"] == 0
    assert "ais_configured" in packet["maritime_status"]
    assert math.isfinite(packet["solar"]["solar_elevation_deg"])


def test_fetch_nearby_pois_merges_dedups_and_promotes_photon_street(monkeypatch):
    monkeypatch.setattr(
        gt,
        "_fetch_wikipedia_landmarks",
        lambda lat, lng, radius_m=1500, limit=6: [
            {"name": "Lindenhof", "category": "landmark", "lat": 47.373, "lng": 8.541, "distance_m": 420, "distance_km": 0.42, "bearing_cardinal": "S", "source": "wikipedia"},
            {"name": "Bahnhofquai", "category": "landmark", "lat": 47.377, "lng": 8.542, "distance_m": 80, "distance_km": 0.08, "bearing_cardinal": "E", "source": "wikipedia"},
        ],
    )
    monkeypatch.setattr(
        gt,
        "_fetch_photon_pois",
        lambda lat, lng, radius_km=1.5, limit=8: [
            {"name": "Bahnhofquai", "category": "tertiary", "street": "Bahnhofquai", "district": "Altstadt", "city": "Zürich", "lat": 47.377, "lng": 8.542, "distance_m": 80, "distance_km": 0.08, "bearing_cardinal": "E", "source": "photon-osm"},
            {"name": "Central", "category": "tram_stop", "street": "Central", "district": "Altstadt", "city": "Zürich", "lat": 47.377, "lng": 8.544, "distance_m": 160, "distance_km": 0.16, "bearing_cardinal": "E", "source": "photon-osm"},
        ],
    )

    pois = gt.fetch_nearby_pois(47.3769, 8.5417, radius_m=1500, limit=6)
    assert [p["name"] for p in pois] == ["Bahnhofquai", "Central", "Lindenhof"]
    assert pois[0]["source"] == "wikipedia"

    # Verify packet enriches coarse offline-rg place with Photon street/district
    monkeypatch.setattr(gt, "sample_terrarium_elevation", lambda lat, lng: {"available": True, "elevation_m": 410.5, "slope_deg": 2.1, "aspect_deg": 90.0, "terrain_class": "flat"})
    monkeypatch.setattr(gt, "reverse_geocode_street", lambda lat, lng: {"display_name": "Zuerich, CH", "road": "", "neighbourhood": "", "city": "Zuerich", "place_name": "Zuerich", "source": "offline-rg"})
    monkeypatch.setattr(gt, "fetch_point_weather", lambda lat, lng: {"available": True, "temperature_c": 6.0})
    monkeypatch.setattr(gt, "query_nearest_cctv", lambda lat, lng, r, l: [])
    monkeypatch.setattr(gt, "slice_live_sensors", lambda lat, lng, radius_km=25.0: {"counts": {"flights": 0}, "flights": []})

    packet = gt.build_ground_truth_packet(47.3769, 8.5417)
    assert packet["poi_count"] == 3
    assert packet["place"]["source"] == "photon-osm"
    assert packet["place"]["road"] == "Central"
    assert packet["place"]["neighbourhood"] == "Altstadt"


def test_digitraffic_ais_parsing_and_maritime_status():
    from services.fetchers import digitraffic_ais as dt

    dt.clear_digitraffic_cache()
    payload = {
        "type": "FeatureCollection",
        "features": [
            {
                "mmsi": 230981810,
                "type": "Feature",
                "geometry": {"type": "Point", "coordinates": [24.9384, 60.1699]},
                "properties": {"mmsi": 230981810, "sog": 12.4, "cog": 182.5, "heading": 511},
            },
            {
                "mmsi": 255915626,
                "type": "Feature",
                "geometry": {"type": "Point", "coordinates": [25.10, 60.20]},
                "properties": {"mmsi": 255915626, "sog": 102.3, "cog": 45.0, "heading": 48},
            },
            {
                "mmsi": 0,
                "type": "Feature",
                "geometry": {"type": "Point", "coordinates": [0.0, 0.0]},
                "properties": {"mmsi": 0, "sog": 0.0, "cog": 0.0, "heading": 0},
            },
        ],
    }
    meta = {
        230981810: {"mmsi": 230981810, "name": "BALTIC PRINCESS", "callSign": "OJ1234", "destination": "FI HEL", "imo": 9354284, "shipType": 60},
        255915626: {"mmsi": 255915626, "name": "SAAREMAA", "callSign": "CQ2084", "destination": "SE JAT", "imo": 9973274, "shipType": 70},
    }
    vessels = dt.parse_digitraffic_payload(payload, meta)
    assert len(vessels) == 2
    assert vessels[0]["name"] == "BALTIC PRINCESS"
    assert vessels[0]["type"] == "passenger"
    assert vessels[0]["heading"] == 182  # 511 falls back to cog
    assert vessels[0]["source"] == "digitraffic_public_ais"
    assert vessels[1]["type"] == "cargo"
    assert vessels[1]["sog"] == 0.0  # 102.3 sanitized to 0.0

    ms = gt.get_maritime_status()
    assert "source" in ms and "ais_stream_configured" in ms and "public_ais_vessels" in ms
