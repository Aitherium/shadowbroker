"""Tests for /api/aither-comms/* (AitherRelay, AitherFlux, AitherMesh)."""

from __future__ import annotations

import asyncio
import json
import os
import stat
from pathlib import Path
from typing import Any
from unittest.mock import AsyncMock, patch

import pytest
from httpx import ASGITransport, AsyncClient

import routers.aither_comms as aither_comms
from services.config import get_settings


STRONG_ADMIN_KEY = "test-shadowbroker-admin-key-0123456789abcdef"
FAKE_HEADSCALE_KEY = "hs-secret-bearer-token-never-leak-999999"
FAKE_RELAY_KEY = "relay-internal-secret-never-leak-888888"


@pytest.fixture(autouse=True)
def _isolated_aither_comms_env(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    """Isolate SQLite DB, Ed25519 key, probe cache, and admin key per test."""
    db_file = tmp_path / "aither_comms.db"
    key_file = tmp_path / "aither_comms_ed25519.key"
    monkeypatch.setenv("AITHER_COMMS_DB_PATH", str(db_file))
    monkeypatch.setenv("AITHER_COMMS_KEY_PATH", str(key_file))
    monkeypatch.setenv("ADMIN_KEY", STRONG_ADMIN_KEY)
    monkeypatch.setenv("MESH_DEBUG_MODE", "false")
    monkeypatch.setenv("ALLOW_INSECURE_ADMIN", "false")
    monkeypatch.setenv("AITHER_FLUX_URL", "http://aither-flux.test:8117")
    monkeypatch.setenv("AITHER_RELAY_URL", "http://aither-relay.test:8205")
    monkeypatch.setenv("HEADSCALE_URL", "http://headscale.test:8080")
    monkeypatch.setenv("INFONET_BRIDGE_URL", "http://infonet-bridge.test:8246")
    monkeypatch.delenv("HEADSCALE_API_KEY", raising=False)
    monkeypatch.delenv("AITHER_MESH_PEERS", raising=False)
    monkeypatch.delenv("AITHER_FLUX_STREAM_URL", raising=False)
    try:
        get_settings.cache_clear()
    except Exception:
        pass
    aither_comms._reset_probe_cache()
    aither_comms._signer._loaded_path = ""
    aither_comms._store._initialized_path = ""
    yield
    aither_comms._reset_probe_cache()
    try:
        get_settings.cache_clear()
    except Exception:
        pass


class _StubResponse:
    def __init__(self, status_code: int = 200, payload: Any = None):
        self.status_code = status_code
        self._payload = payload if payload is not None else {}
        self.headers = {"content-type": "application/json"}

    def json(self) -> Any:
        return self._payload


def _patch_probes(
    *,
    flux_ok: bool = True,
    relay_ok: bool = False,
    headscale_nodes: list[dict[str, Any]] | None = None,
    infonet_ok: bool = False,
):
    flux_val = {
        "reachable": flux_ok,
        "sse_enabled": True,
        "stream_path": "/api/aither-comms/flux/stream",
        "subscribers": 0,
        "transport": "http_fallback" if flux_ok else "local_sse",
        "_active_url": "http://aither-flux.test:8117",
    }
    relay_val = {
        "reachable": relay_ok,
        "mode": "upstream" if relay_ok else "local_sqlite",
        "discord_mirror": False,
        "discord_mirror_hint": "AitherRelay online" if relay_ok else "Local-first SQLite relay",
        "_active_url": "http://aither-relay.test:8205",
    }
    peers = headscale_nodes if headscale_nodes is not None else aither_comms._configured_fallback_peers()
    mesh_val = {
        "reachable": headscale_nodes is not None,
        "mode": "headscale" if headscale_nodes is not None else "local_fallback",
        "peers": peers,
        "peer_count": len(peers),
        "online_count": sum(1 for p in peers if p.get("online")),
    }
    infonet_val = {
        "trust_tier": "unaudited_testnet",
        "label": "UNAUDITED TOR TESTNET",
        "bridge_reachable": infonet_ok,
        "bridge_status": "online" if infonet_ok else "offline",
    }
    return (
        patch.object(aither_comms, "_probe_flux", AsyncMock(return_value=flux_val)),
        patch.object(aither_comms, "_probe_relay", AsyncMock(return_value=relay_val)),
        patch.object(aither_comms, "_fetch_headscale_mesh", AsyncMock(return_value=mesh_val)),
        patch.object(aither_comms, "_probe_infonet_bridge", AsyncMock(return_value=infonet_val)),
    )


# ---------------------------------------------------------------------------
# 1. Status endpoint & secret hygiene
# ---------------------------------------------------------------------------

def test_status_public_read_safe_and_no_secret_leak(remote_client, monkeypatch):
    monkeypatch.setenv("HEADSCALE_API_KEY", FAKE_HEADSCALE_KEY)
    monkeypatch.setenv("AITHER_RELAY_INTERNAL_KEY", FAKE_RELAY_KEY)

    p1, p2, p3, p4 = _patch_probes(flux_ok=True, relay_ok=False, infonet_ok=True)
    with p1, p2, p3, p4:
        # Anonymous remote caller spoofing X-Aither-Operator must NOT appear authenticated
        resp = remote_client.get(
            "/api/aither-comms/status",
            headers={"X-Aither-Operator": "spoofed-admin"},
        )

    assert resp.status_code == 200
    body_text = resp.text
    assert STRONG_ADMIN_KEY not in body_text
    assert FAKE_HEADSCALE_KEY not in body_text
    assert FAKE_RELAY_KEY not in body_text

    data = resp.json()
    assert data["ok"] is True
    assert data["operator_authenticated"] is False
    assert data["operator"] is None
    assert data["aither_flux"]["reachable"] is True
    assert data["aither_flux"]["stream_path"] == "/api/aither-comms/flux/stream"
    assert data["aither_relay"]["active_rooms"] == 4
    assert set(data["aither_relay"]["channels"]) >= {"ops", "threats", "decisions", "osint-infonet"}
    assert data["aither_mesh"]["overlay_cidr"] == "10.77.0.0/16"
    assert data["aither_mesh"]["awseal_enabled"] is True
    assert data["aither_mesh"]["signing_algorithm"] == "ed25519"
    assert data["external_lanes"]["infonet"]["trust_tier"] == "unaudited_testnet"
    assert data["external_lanes"]["infonet"]["bridge_reachable"] is True
    assert data["external_lanes"]["meshtastic"]["trust_tier"] == "public_rf_unencrypted"


def test_status_authenticated_operator_via_admin_key(remote_client):
    p1, p2, p3, p4 = _patch_probes(flux_ok=True, relay_ok=True)
    with p1, p2, p3, p4:
        resp = remote_client.get(
            "/api/aither-comms/status",
            headers={
                "X-Admin-Key": STRONG_ADMIN_KEY,
                "X-Aither-Operator": "david",
            },
        )
    assert resp.status_code == 200
    data = resp.json()
    assert data["operator_authenticated"] is True
    assert data["operator"] == "david"


# ---------------------------------------------------------------------------
# 2. Relay channels, messages, Ed25519 signing, and fail-closed auth
# ---------------------------------------------------------------------------

def test_relay_post_fails_closed_for_unauthenticated_remote_caller(remote_client):
    r1 = remote_client.post("/api/aither-comms/relay/messages", json={"channel": "ops", "text": "unauth"})
    assert r1.status_code == 403

    r2 = remote_client.post(
        "/api/aither-comms/relay/messages",
        json={"channel": "ops", "text": "bad key"},
        headers={"X-Admin-Key": "wrong-key"},
    )
    assert r2.status_code == 403

    r3 = remote_client.post(
        "/api/aither-comms/relay/pin",
        json={"lat": 37.77, "lon": -122.41, "label": "SF"},
    )
    assert r3.status_code == 403

    r4 = remote_client.post(
        "/api/aither-comms/mesh/send",
        json={"recipient": "@mesh-all", "text": "unauth"},
    )
    assert r4.status_code == 403


def test_relay_send_persists_signs_ed25519_and_publishes_flux(remote_client):
    flux_mock = AsyncMock(return_value=True)
    p1, p2, p3, p4 = _patch_probes(flux_ok=True, relay_ok=False)
    with p1, p2, p3, p4, patch.object(aither_comms, "_publish_to_flux", flux_mock):
        post_resp = remote_client.post(
            "/api/aither-comms/relay/messages",
            json={"channel": "#ops", "text": "@aither inspect vessel cluster near Hormuz"},
            headers={
                "X-Admin-Key": STRONG_ADMIN_KEY,
                "X-Aither-Operator": "david",
            },
        )
        assert post_resp.status_code == 200
        payload = post_resp.json()
        assert payload["ok"] is True
        msg = payload["message"]
        assert msg["channel"] == "ops"
        assert msg["sender"] == "david"
        assert msg["mentions"] == ["aither"]
        assert msg["flux_published"] is True

        # Verify real Ed25519 awseal cryptographic signature
        sig = msg["signature"]
        assert sig["alg"] == "ed25519"
        assert sig["scheme"] == "awseal-v1"
        assert sig["verified"] is True
        assert len(sig["public_key"]) == 64
        assert len(sig["sig"]) == 128

        canonical_payload = {
            "kind": "relay.message",
            "id": msg["id"],
            "channel": msg["channel"],
            "sender": msg["sender"],
            "text": msg["text"],
            "ts": round(msg["ts"], 6),
        }
        assert aither_comms._signer.verify_envelope(canonical_payload, sig) is True
        tampered = dict(canonical_payload, text="tampered")
        assert aither_comms._signer.verify_envelope(tampered, sig) is False

        # Verify Flux emit was invoked with shadowbroker.relay.message
        flux_mock.assert_awaited()
        assert flux_mock.await_args.args[0] == "shadowbroker.relay.message"

        # Verify SQLite persistence via GET
        get_resp = remote_client.get("/api/aither-comms/relay/messages?channel=ops&limit=20")
        assert get_resp.status_code == 200
        listed = get_resp.json()
        assert listed["count"] == 1
        assert listed["messages"][0]["id"] == msg["id"]

        # Channels endpoint reflects updated message count
        ch_resp = remote_client.get("/api/aither-comms/relay/channels")
        assert ch_resp.status_code == 200
        ops_ch = next(c for c in ch_resp.json()["channels"] if c["id"] == "ops")
        assert ops_ch["message_count"] == 1


def test_relay_invalid_channel_rejected(remote_client):
    resp = remote_client.get("/api/aither-comms/relay/messages?channel=../../etc/passwd")
    assert resp.status_code == 400


# ---------------------------------------------------------------------------
# 3. Tactical map pin -> Relay + Flux
# ---------------------------------------------------------------------------

def test_relay_pin_creates_structured_pin_and_emits_flux_event(remote_client):
    flux_mock = AsyncMock(return_value=True)
    p1, p2, p3, p4 = _patch_probes(flux_ok=True, relay_ok=False)
    with p1, p2, p3, p4, patch.object(aither_comms, "_publish_to_flux", flux_mock):
        resp = remote_client.post(
            "/api/aither-comms/relay/pin",
            json={
                "lat": 26.5667,
                "lon": 56.25,
                "label": "Strait of Hormuz Chokepoint",
                "source": "viewport",
                "channel": "threats",
                "summary": "AIS spoofing cluster detected",
                "create_decision_card": True,
            },
            headers={
                "X-Admin-Key": STRONG_ADMIN_KEY,
                "X-Aither-Operator": "david",
            },
        )
    assert resp.status_code == 200
    data = resp.json()
    assert data["ok"] is True
    assert data["flux_event_type"] == "shadowbroker.intercept.pin"
    assert data["flux_published"] is True
    msg = data["message"]
    assert msg["kind"] == "pin"
    assert msg["channel"] == "threats"
    assert msg["pin"]["lat"] == pytest.approx(26.5667)
    assert msg["pin"]["lon"] == pytest.approx(56.25)
    assert msg["pin"]["create_decision_card"] is True
    assert "[DECISION CARD]" in msg["text"]
    assert msg["signature"]["alg"] == "ed25519"
    flux_mock.assert_awaited()
    assert flux_mock.await_args.args[0] == "shadowbroker.intercept.pin"


# ---------------------------------------------------------------------------
# 4. AitherMesh peers (Headscale live + fallback) & signed P2P envelopes
# ---------------------------------------------------------------------------

def test_mesh_peers_headscale_api_parsing_and_no_key_leak(remote_client, monkeypatch):
    monkeypatch.setenv("HEADSCALE_API_KEY", FAKE_HEADSCALE_KEY)
    aither_comms._reset_probe_cache()

    fake_nodes = {
        "nodes": [
            {
                "id": "1",
                "name": "aither-core",
                "givenName": "aither-core",
                "ipAddresses": ["10.77.0.1", "fd7a:115c:a1e0::1"],
                "online": True,
                "lastSeen": "2026-12-02T15:30:00Z",
                "user": {"name": "aither"},
                "forcedTags": ["tag:core"],
            },
            {
                "id": "2",
                "name": "dgx-spark",
                "givenName": "dgx-spark",
                "ipAddresses": ["10.77.0.2"],
                "online": False,
                "lastSeen": "2026-12-02T14:00:00Z",
                "user": {"name": "aither"},
                "forcedTags": ["tag:gpu"],
            },
        ]
    }

    async def _mock_get(self, url, **kwargs):
        if url.endswith("/health"):
            return _StubResponse(200, {"status": "pass"})
        if url.endswith("/api/v1/node"):
            assert kwargs.get("headers", {}).get("Authorization") == f"Bearer {FAKE_HEADSCALE_KEY}"
            return _StubResponse(200, fake_nodes)
        return _StubResponse(404)

    with patch.object(aither_comms.httpx.AsyncClient, "get", _mock_get):
        resp = remote_client.get("/api/aither-comms/mesh/peers")

    assert resp.status_code == 200
    assert FAKE_HEADSCALE_KEY not in resp.text
    data = resp.json()
    assert data["mode"] == "headscale"
    assert data["overlay_cidr"] == "10.77.0.0/16"
    assert data["count"] == 2
    assert data["online_count"] == 1
    assert data["peers"][0]["hostname"] == "aither-core"
    assert data["peers"][0]["ip"] == "10.77.0.1"
    assert data["peers"][0]["online"] is True
    assert data["peers"][1]["hostname"] == "dgx-spark"
    assert data["peers"][1]["online"] is False


def test_mesh_send_and_filter_envelopes(remote_client):
    flux_mock = AsyncMock(return_value=True)
    with patch.object(aither_comms, "_publish_to_flux", flux_mock):
        r_all = remote_client.post(
            "/api/aither-comms/mesh/send",
            json={"recipient": "@mesh-all", "text": "Fleet readiness check"},
            headers={"X-Admin-Key": STRONG_ADMIN_KEY, "X-Aither-Operator": "david"},
        )
        assert r_all.status_code == 200
        env_all = r_all.json()["envelope"]
        assert env_all["recipient"] == "@mesh-all"
        assert env_all["signature"]["alg"] == "ed25519"
        assert env_all["flux_published"] is True
        flux_mock.assert_awaited()
        assert flux_mock.await_args.args[0] == "aithermesh.envelope"

        r_peer = remote_client.post(
            "/api/aither-comms/mesh/send",
            json={"peer": "dgx-spark", "text": "Pin GPU inference lane"},
            headers={"X-Admin-Key": STRONG_ADMIN_KEY, "X-Aither-Operator": "david"},
        )
        assert r_peer.status_code == 200
        assert r_peer.json()["envelope"]["recipient"] == "dgx-spark"

    # Filter for dgx-spark includes direct + @mesh-all
    res_spark = remote_client.get("/api/aither-comms/mesh/messages?peer=dgx-spark")
    assert res_spark.status_code == 200
    assert res_spark.json()["count"] == 2

    # Filter for another peer includes only @mesh-all
    res_other = remote_client.get("/api/aither-comms/mesh/messages?peer=node-other")
    assert res_other.status_code == 200
    assert res_other.json()["count"] == 1
    assert res_other.json()["messages"][0]["recipient"] == "@mesh-all"


# ---------------------------------------------------------------------------
# 5. Live SSE stream (/api/aither-comms/flux/stream)
# ---------------------------------------------------------------------------

def test_flux_sse_stream_emits_connected_and_live_relay_event(monkeypatch):
    from main import app

    monkeypatch.setenv("AITHER_FLUX_KEEPALIVE_S", "0.05")

    async def _run() -> tuple[int, str, str, list[str]]:
        p1, p2, p3, p4 = _patch_probes(flux_ok=True, relay_ok=False)
        chunks: list[str] = []
        with p1, p2, p3, p4, patch.object(aither_comms, "_publish_to_flux", AsyncMock(return_value=True)):
            transport = ASGITransport(app=app, client=("1.2.3.4", 55555))
            async with AsyncClient(transport=transport, base_url="http://1.2.3.4:8000") as ac:
                async def _trigger_post():
                    # Wait until subscriber attaches and at least one keepalive fires
                    for _ in range(40):
                        if aither_comms._stream_hub.subscriber_count > 0:
                            break
                        await asyncio.sleep(0.01)
                    await asyncio.sleep(0.08)
                    await ac.post(
                        "/api/aither-comms/relay/messages",
                        json={"channel": "ops", "text": "SSE live probe"},
                        headers={"X-Admin-Key": STRONG_ADMIN_KEY, "X-Aither-Operator": "david"},
                    )

                # Start poster before ac.stream because httpx.ASGITransport collects
                # the ASGI response body before returning from stream().
                poster = asyncio.create_task(_trigger_post())
                async with ac.stream("GET", "/api/aither-comms/flux/stream?max_events=2") as resp:
                    status_code = resp.status_code
                    content_type = resp.headers.get("content-type", "")
                    cache_control = resp.headers.get("cache-control", "")
                    async for line in resp.aiter_lines():
                        if line:
                            chunks.append(line)
                await poster
        return status_code, content_type, cache_control, chunks

    status_code, content_type, cache_control, chunks = asyncio.run(_run())
    assert status_code == 200
    assert "text/event-stream" in content_type
    assert "no-cache" in cache_control

    joined = "\n".join(chunks)
    assert "event: connected" in joined
    assert ": ping" in joined
    assert "event: shadowbroker.relay.message" in joined
    assert "SSE live probe" in joined


# ---------------------------------------------------------------------------
# 6. Persistent Ed25519 key file permissions & security hygiene
# ---------------------------------------------------------------------------

def test_signing_key_persists_with_0600_and_no_forbidden_patterns(tmp_path: Path):
    key_file = Path(os.environ["AITHER_COMMS_KEY_PATH"])
    first_id = aither_comms._signer.key_id
    first_pub = aither_comms._signer.public_key_hex
    assert key_file.exists()
    mode = stat.S_IMODE(key_file.stat().st_mode)
    assert mode == 0o600

    # Force reload from disk -> must produce identical Ed25519 identity
    aither_comms._signer._loaded_path = ""
    aither_comms._signer._priv_obj = None
    assert aither_comms._signer.key_id == first_id
    assert aither_comms._signer.public_key_hex == first_pub

    # Static hygiene check on router source
    router_src = Path(aither_comms.__file__).read_text(encoding="utf-8")
    assert ("Ae" + "ther") not in router_src
    assert ("TRUST_" + "DOCKER_BRIDGE") not in router_src
