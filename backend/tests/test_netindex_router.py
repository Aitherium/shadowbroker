"""Unit tests for backend/routers/netindex.py (index.aitherium.com integration)."""

from __future__ import annotations

import json
import sys
from pathlib import Path
from unittest.mock import patch

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from routers import netindex as ni  # noqa: E402


SAMPLE_INDEX = {
    "source_sha": "deadbeef1234567890",
    "records": [
        {
            "id": "gate_shadowbroker_infonet",
            "kind": "gate",
            "title": "ShadowBroker InfoNet gates (opt-in bridge)",
            "url": "https://shadowbroker.aitherium.com",
            "host": "shadowbroker.aitherium.com",
            "tags": ["shadowbroker", "infonet", "osint"],
            "names": ["infonet.aither"],
            "route": {"type": "relay-gate", "target": "aithernet://infonet"},
            "edges": [{"rel": "bridges", "to": "org_aitherium"}],
            "trust": "verified",
            "location": {"lat": 37.7749, "lng": -122.4194, "label": "San Francisco"},
            "evidence": {"domain_age_days": 420, "threat_level": "LOW", "sanctions_hits": 0},
        },
        {
            "id": "org_aitherium",
            "kind": "org",
            "title": "Aitherium",
            "url": "https://aitherium.com",
            "host": "aitherium.com",
            "tags": ["aither", "platform"],
            "names": ["aitherium.aither"],
            "route": {"type": "web", "target": "https://aitherium.com"},
            "edges": [],
            "trust": "verified",
        },
        {
            "id": "world_bad_coords",
            "kind": "world",
            "title": "Invalid Coord World",
            "url": "https://bad.example.com",
            "tags": ["test"],
            "names": [],
            "edges": [],
            "trust": "listed",
            "location": {"lat": 999.0, "lng": 0.0},
        },
    ],
}

SAMPLE_CATALOG = {
    "total": 2,
    "counts": {"launcher": 1, "tool": 1},
    "entries": [
        {
            "id": "launcher:awdk",
            "slug": "awdk",
            "title": "AWDK (Aither Agent Development Kit)",
            "kind": "launcher",
            "what": "Bootstrap the open-source adk CLI and local models.",
            "ps_cmd": "irm a30.run/awdk | iex",
            "sh_oneliner": "curl -fsSL a30.sh/awdk | sh",
            "a30_url": "https://a30.run/awdk",
            "a30_sh_url": "https://a30.sh/awdk",
            "index_url": "https://index.aitherium.com/catalog/#launcher:awdk",
            "aliases": ["adk"],
        },
        {
            "id": "tool:awstorage",
            "slug": "awstorage",
            "title": "awstorage",
            "kind": "tool",
            "what": "Local disk prospector.",
            "ps_cmd": "irm a30.run/awstorage | iex",
            "sh_oneliner": "curl -fsSL a30.sh/awstorage | sh",
            "a30_url": "https://a30.run/awstorage",
            "a30_sh_url": "https://a30.sh/awstorage",
            "index_url": "https://index.aitherium.com/catalog/#tool:awstorage",
            "aliases": ["prospect"],
        },
    ],
}


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("SHADOWBROKER_PUBLIC_READ_ROUTES", "true")
    monkeypatch.setenv("AITHER_NETINDEX_CACHE_PATH", str(tmp_path / "netindex-cache.json"))
    ni._store.reset_for_tests()

    def fake_fetch(url: str, etag: str | None):
        if "catalog.json" in url:
            return 200, SAMPLE_CATALOG, '"cat-etag-1"'
        return 200, SAMPLE_INDEX, '"idx-etag-1"'

    app = FastAPI()
    app.include_router(ni.router)
    with patch.object(ni._store, "_fetch_json", side_effect=fake_fetch):
        yield TestClient(app)


def test_status_records_geojson_and_resolve(client):
    st = client.get("/api/netindex/status")
    assert st.status_code == 200
    body = st.json()
    assert body["ok"] is True
    assert body["source_sha"] == "deadbeef1234567890"
    assert body["total_records"] == 3
    assert body["located_records"] == 1
    assert body["catalog_total"] == 2

    # GeoJSON strictly filters out NI010-invalid coordinates (lat=999)
    gj = client.get("/api/netindex/geojson").json()
    assert gj["type"] == "FeatureCollection"
    assert len(gj["features"]) == 1
    feat = gj["features"][0]
    assert feat["id"] == "gate_shadowbroker_infonet"
    assert feat["geometry"]["coordinates"] == [-122.4194, 37.7749]
    assert feat["properties"]["location_label"] == "San Francisco"

    # Keyword resolution works with or without .aither suffix
    res = client.get("/api/netindex/resolve/infonet")
    assert res.status_code == 200
    rbody = res.json()
    assert rbody["keyword"] == "infonet.aither"
    assert rbody["record"]["id"] == "gate_shadowbroker_infonet"
    assert rbody["edges_out"][0]["to"] == "org_aitherium"
    assert rbody["edges_out"][0]["title"] == "Aitherium"

    # Catalog search matches alias and returns a30.sh one-liner
    cat = client.get("/api/netindex/catalog", params={"q": "prospect"}).json()
    assert cat["total"] == 1
    assert cat["entries"][0]["slug"] == "awstorage"
    assert cat["entries"][0]["sh_oneliner"] == "curl -fsSL a30.sh/awstorage | sh"


def test_records_filters_and_domain_lookup(client):
    r = client.get("/api/netindex/records", params={"q": "infonet", "located": "true"}).json()
    assert r["total"] == 1
    assert r["records"][0]["id"] == "gate_shadowbroker_infonet"

    hits = ni.lookup_domain_in_netindex("https://shadowbroker.aitherium.com/foo")
    assert len(hits) == 2  # matches shadowbroker.aitherium.com + parent aitherium.com


def test_disk_cache_fallback_when_upstream_fails(tmp_path, monkeypatch):
    cache_file = tmp_path / "netindex-cache.json"
    cache_file.write_text(
        json.dumps({
            "source_sha": "cachedsha999",
            "fetched_at": "2026-12-08T00:00:00+00:00",
            "records": SAMPLE_INDEX["records"],
            "catalog_entries": SAMPLE_CATALOG["entries"],
            "catalog_counts": SAMPLE_CATALOG["counts"],
        }),
        encoding="utf-8",
    )
    monkeypatch.setenv("SHADOWBROKER_PUBLIC_READ_ROUTES", "true")
    monkeypatch.setenv("AITHER_NETINDEX_CACHE_PATH", str(cache_file))
    ni._store.reset_for_tests()

    app = FastAPI()
    app.include_router(ni.router)
    with patch.object(ni._store, "_fetch_json", side_effect=RuntimeError("offline")):
        tc = TestClient(app)
        resp = tc.get("/api/netindex/status")
        assert resp.status_code == 200
        d = resp.json()
        assert d["stale"] is True
        assert d["source_sha"] == "cachedsha999"
        assert d["total_records"] == 3
