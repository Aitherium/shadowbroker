"""Tests for ShadowBroker <-> zero-libc awzeal_microsec swarm integration."""

from __future__ import annotations

import hashlib
import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from unittest.mock import patch

import pytest
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey, Ed25519PublicKey
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat
from fastapi import FastAPI
from fastapi.testclient import TestClient

from routers.microsec_swarm import router as microsec_router
from services import ai_pin_store, microsec_swarm
from services.fetchers import cyber_status
from services.fetchers._store import _data_lock, latest_data


def _make_signed_awseal(
    files_bytes: dict[str, bytes],
    *,
    subject: str = "awzeal-microsec-test",
    meta: dict[str, Any] | None = None,
) -> tuple[dict[str, Any], str]:
    priv = Ed25519PrivateKey.generate()
    pub_hex = priv.public_key().public_bytes(Encoding.Raw, PublicFormat.Raw).hex()
    files_map = {k: hashlib.sha256(v).hexdigest() for k, v in files_bytes.items()}
    td = hashlib.sha256(json.dumps(files_map, sort_keys=True, separators=(",", ":")).encode("utf-8")).hexdigest()
    payload = {
        "version": 1,
        "tree_digest": td,
        "files": files_map,
        "created": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "subject": subject,
        "meta": meta or {"total_agents": 11068, "merkle_root": "0" * 64},
    }
    canonical = json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    sig_hex = priv.sign(canonical).hex()
    doc = {**payload, "public_key": pub_hex, "signature": sig_hex}
    return doc, pub_hex


def _find_test_binary() -> Path | None:
    for p in (
        Path("/app/bin/awzeal_microsec"),
        Path("/etc/aither/shadowbroker-patches/awzeal_microsec"),
        Path("/root/.gemini/antigravity/scratch/awzeal-microsec/awzeal_microsec"),
    ):
        try:
            if p.is_file():
                return p
        except OSError:
            continue
    return None


@pytest.fixture()
def isolated_env(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("AWZEAL_MICROSEC_DATA_DIR", str(tmp_path))
    monkeypatch.setenv("AITHER_COMMS_KEY_PATH", str(tmp_path / "ed25519.key"))
    monkeypatch.setenv("SHADOWBROKER_PUBLIC_READ_ROUTES", "true")
    monkeypatch.setenv("ADMIN_KEY", "test-operator-secret-key")
    bin_path = _find_test_binary()
    if bin_path is not None:
        monkeypatch.setenv("AWZEAL_MICROSEC_BIN", str(bin_path))
    microsec_swarm.reset_state_for_tests()
    monkeypatch.setattr(ai_pin_store, "_PERSIST_DIR", str(tmp_path))
    monkeypatch.setattr(ai_pin_store, "_PERSIST_FILE", str(tmp_path / "pin_layers.json"))
    ai_pin_store._layers.clear()
    ai_pin_store._pins.clear()
    yield tmp_path
    microsec_swarm.reset_state_for_tests()


def _make_client() -> TestClient:
    app = FastAPI()
    app.include_router(microsec_router)
    return TestClient(app)


def test_verify_awseal_passes_and_fails_on_single_byte_tamper():
    raw_patches = json.dumps({"model": "qwen4-35b-q4-dgx", "patches_verified": 3, "patches": []}).encode("utf-8")
    seal_doc, pub_hex = _make_signed_awseal({"spark_tier2_patches.json": raw_patches})

    res_ok = microsec_swarm.verify_awseal_document(
        seal_doc,
        expected_public_key=pub_hex,
        raw_files={"spark_tier2_patches.json": raw_patches},
    )
    assert res_ok["ok"] is True
    assert res_ok["signature_ok"] is True
    assert res_ok["tree_digest_ok"] is True
    assert res_ok["content_ok"] is True

    # 1-byte tamper in signature must FAIL
    tampered_sig = dict(seal_doc)
    first_hex = "0" if seal_doc["signature"][0] != "0" else "1"
    tampered_sig["signature"] = first_hex + seal_doc["signature"][1:]
    res_bad_sig = microsec_swarm.verify_awseal_document(tampered_sig)
    assert res_bad_sig["ok"] is False
    assert res_bad_sig["signature_ok"] is False

    # 1-byte tamper in raw patch content must FAIL
    res_bad_content = microsec_swarm.verify_awseal_document(
        seal_doc,
        raw_files={"spark_tier2_patches.json": raw_patches + b" "},
    )
    assert res_bad_content["ok"] is False
    assert res_bad_content["content_ok"] is False

    # 1-byte tamper in tree_digest must FAIL
    tampered_td = dict(seal_doc)
    tampered_td["tree_digest"] = ("a" if seal_doc["tree_digest"][0] != "a" else "b") + seal_doc["tree_digest"][1:]
    res_bad_td = microsec_swarm.verify_awseal_document(tampered_td)
    assert res_bad_td["ok"] is False
    assert res_bad_td["tree_digest_ok"] is False


def test_live_zero_libc_elf_sweep_signing_and_pin_dedupe(isolated_env: Path):
    if _find_test_binary() is None:
        pytest.skip("awzeal_microsec static ELF not present on this test host")

    bin_info = microsec_swarm.inspect_microsec_binary()
    assert bin_info["available"] is True
    assert bin_info["is_elf64"] is True
    assert bin_info["has_pt_interp"] is False
    assert bin_info["has_pt_dynamic"] is False
    assert bin_info["elf_static_zero_libc"] is True
    assert bin_info["binary_bytes"] < 32768

    with _data_lock:
        latest_data["malware_threats"] = {
            "threats": [
                {
                    "id": "feodo-test-1",
                    "lat": 34.0,
                    "lng": -101.0,
                    "ip": "162.243.103.246",
                    "port": 443,
                    "malware": "Emotet",
                    "status": "online",
                    "country": "US",
                    "threat_type": "botnet_c2",
                }
            ]
        }
        latest_data["cyber_threats"] = {
            "threats": [
                {
                    "id": "CVE-2026-145693",
                    "name": "Remote Code Execution Vulnerability",
                    "vendor": "Microsoft",
                    "product": "Exchange",
                    "severity": "CRITICAL",
                    "date": "2026-12-07",
                    "due": "2026-12-28",
                    "source": "CISA KEV",
                }
            ],
            "stats": {"cisa_total": 1815, "active_cves": 1, "threat_level": "ELEVATED"},
        }

    sweep1 = microsec_swarm.run_live_osint_sweep(limit=10, sources=["malware_threats", "cyber_threats"])
    assert sweep1["total_triaged"] == 2
    assert len(sweep1["merkle_root"]) == 64
    assert sweep1["pin_sync"]["synced"] is True
    assert sweep1["pin_sync"]["pin_count"] == 2

    # Independently verify ShadowBroker's Ed25519 sweep signature
    sig = sweep1["signature"]
    assert sig["alg"] == "ed25519"
    canonical = json.dumps(
        sweep1["signed_payload"], sort_keys=True, separators=(",", ":"), ensure_ascii=False
    ).encode("utf-8")
    Ed25519PublicKey.from_public_bytes(bytes.fromhex(sig["public_key"])).verify(
        bytes.fromhex(sig["sig"]), canonical
    )

    # Second sweep must replace pins cleanly (no duplicate accumulation)
    sweep2 = microsec_swarm.run_live_osint_sweep(limit=10, sources=["malware_threats", "cyber_threats"])
    assert sweep2["pin_sync"]["pin_count"] == 2
    assert len(ai_pin_store.get_pins(source=microsec_swarm.PIN_LAYER_SOURCE)) == 2


def test_router_rbac_fail_closed_and_receipt_ingestion(isolated_env: Path):
    client = _make_client()

    # Public read routes return 200
    assert client.get("/api/microsec/status").status_code == 200
    assert client.get("/api/microsec/feed").status_code == 200
    assert client.get("/api/microsec/geojson").status_code == 200
    assert client.get("/api/microsec/receipts").status_code == 200

    # External unauthenticated POST fails closed (403)
    with patch("auth._is_trusted_local_runtime_host", return_value=False):
        assert client.post("/api/microsec/sweep", json={}).status_code == 403
        assert client.post("/api/microsec/triage", json={"payload": {"id": "x"}}).status_code == 403
        assert client.post("/api/microsec/ingest-receipts", json={"awseal": {}}).status_code == 403

    # Authenticated operator ingest with valid Ed25519 awseal + RED->PATCH->GREEN passes
    patches_obj = {
        "model": "qwen4-35b-q4-dgx",
        "engine": "awzeal-qwen4-v2",
        "patches_attempted": 1,
        "patches_verified": 1,
        "mean_patch_s": 10.04,
        "mean_single_tps": 42.5,
        "patches": [
            {
                "advisory_id": "AITH-ADV-2026-0001",
                "agent_did": "did:aither:microsec:agent-09976",
                "title": "MCP Agent Gateway Indirect Prompt Injection",
                "vector": "mcp_prompt_injection",
                "elapsed_s": 10.07,
                "single_tps": 42.5,
                "verified": True,
                "live_exploit_proof": {
                    "before_patch_exploit": {"http": 200},
                    "after_patch_exploit": {"http": 403},
                    "after_patch_rotated_ip_exploit": {"http": 403},
                    "after_patch_benign": {"http": 200},
                    "rule_sha256": "b592299db103f6778f0dcd5833d4eb5b666ca9328c10b9af7af6542a41deade9",
                },
            }
        ],
    }
    raw_patches = json.dumps(patches_obj)
    seal_doc, pub_hex = _make_signed_awseal(
        {"spark_tier2_patches.json": raw_patches.encode("utf-8")},
        subject="awzeal-microsec-11068-swarm",
    )

    headers = {"X-Admin-Key": "test-operator-secret-key"}
    with patch("auth._is_trusted_local_runtime_host", return_value=False):
        r_ok = client.post(
            "/api/microsec/ingest-receipts",
            headers=headers,
            json={
                "awseal": seal_doc,
                "tier2_patches_raw": raw_patches,
                "expected_public_key": pub_hex,
                "source": "swarm10k",
            },
        )
        assert r_ok.status_code == 200, r_ok.text
        assert r_ok.json()["bundle"]["verification"]["ok"] is True

        # Tampered raw content fails closed with 400
        r_bad = client.post(
            "/api/microsec/ingest-receipts",
            headers=headers,
            json={
                "awseal": seal_doc,
                "tier2_patches_raw": raw_patches + " ",
                "source": "swarm10k",
            },
        )
        assert r_bad.status_code == 400

    gj = client.get("/api/microsec/geojson").json()
    assert gj["type"] == "FeatureCollection"
    assert gj["schema"] == microsec_swarm.SCHEMA_VERSION
    assert any(f["properties"].get("advisory_id") == "AITH-ADV-2026-0001" for f in gj["features"])


def test_cyber_status_handles_naive_cisa_dates(monkeypatch: pytest.MonkeyPatch):
    class _Resp:
        status_code = 200

        def json(self):
            today = datetime.now(timezone.utc).strftime("%Y-%m-%d")
            return {
                "vulnerabilities": [
                    {
                        "cveID": "CVE-2026-145693",
                        "vulnerabilityName": "Test Active KEV",
                        "vendorProject": "Microsoft",
                        "product": "Windows",
                        "dateAdded": today,
                        "dueDate": today,
                    }
                ]
            }

    monkeypatch.setattr(cyber_status, "is_any_active", lambda _k: True)
    monkeypatch.setattr(cyber_status, "fetch_with_curl", lambda *_a, **_k: _Resp())
    res = cyber_status.fetch_cyber_threats()
    assert res["stats"]["cisa_total"] == 1
    assert res["stats"]["active_cves"] == 1
    assert res["threats"][0]["id"] == "CVE-2026-145693"


def test_prospector_class_global_deployment_and_recall(isolated_env: Path):
    if _find_test_binary() is None:
        pytest.skip("awzeal_microsec static ELF not present on this test host")

    with _data_lock:
        latest_data["datacenters"] = [
            {"name": f"Ashburn DC-{i}", "company": "Equinix", "city": "Ashburn", "country": "US", "lat": 39.04 + i * 0.01, "lng": -77.48}
            for i in range(12)
        ]
        latest_data["power_plants"] = [
            {"name": "North Anna Nuclear", "country": "US", "fuel_type": "Nuclear", "capacity_mw": 1950.0, "lat": 38.06, "lng": -77.79},
            {"name": "Tokyo Remote Plant", "country": "JP", "fuel_type": "Gas", "capacity_mw": 9000.0, "lat": 35.68, "lng": 139.76},
        ]
        latest_data["airports"] = [
            {"id": "KIAD", "name": "Dulles Intl", "iata": "IAD", "lat": 38.9445, "lng": -77.4558}
        ]
        latest_data["malware_threats"] = {
            "threats": [
                {"id": "feodo-va", "lat": 39.02, "lng": -77.50, "ip": "50.16.16.211", "port": 443, "malware": "Emotet", "status": "online", "country": "US"}
            ]
        }

    client = _make_client()

    # Unauthenticated external POST /api/microsec/prospect fails closed (403)
    with patch("auth._is_trusted_local_runtime_host", return_value=False):
        assert client.post("/api/microsec/prospect", json={"name": "Ashburn", "lat": 39.04, "lng": -77.48}).status_code == 403

    headers = {"X-Admin-Key": "test-operator-secret-key"}
    with patch("auth._is_trusted_local_runtime_host", return_value=False):
        r = client.post(
            "/api/microsec/prospect",
            headers=headers,
            json={
                "name": "Ashburn Compute Corridor",
                "lat": 39.0438,
                "lng": -77.4875,
                "radius_km": 150,
                "mission_profile": "full_spectrum",
            },
        )
        assert r.status_code == 200, r.text
        dep = r.json()["deployment"]
        assert dep["agent_class"] == "prospector"
        assert dep["inventory"]["datacenters"] == 12
        # Tokyo plant (10,800km away) MUST be excluded by Haversine radius!
        assert dep["inventory"]["power_plants"] == 1
        assert dep["inventory"]["total_capacity_mw"] == 1950.0
        assert dep["inventory"]["malware_c2"] == 1
        assert dep["agent_count"] == 2  # Lead prospector + 1 in-radius malware C2 sub-prospector
        assert dep["signature"]["alg"] == "ed25519"
        # Independently verify Ed25519 signature on Prospector Mission Receipt
        canonical = json.dumps(dep["signed_payload"], sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
        Ed25519PublicKey.from_public_bytes(bytes.fromhex(dep["signature"]["public_key"])).verify(
            bytes.fromhex(dep["signature"]["sig"]), canonical
        )

        # Public read GET /api/microsec/prospectors & /api/microsec/geojson return the deployed Prospector
        lp = client.get("/api/microsec/prospectors").json()
        assert lp["count"] == 1
        gj = client.get("/api/microsec/geojson").json()
        assert any(f["properties"].get("layer") == "awzeal_microsec_prospectors" for f in gj["features"])

        # Recall removes it cleanly
        rd = client.delete(f"/api/microsec/prospectors/{dep['deployment_id']}", headers=headers)
        assert rd.status_code == 200
        assert client.get("/api/microsec/prospectors").json()["count"] == 0


def test_nonblocking_reads_binary_cache_and_wall_budget(isolated_env: Path, monkeypatch: pytest.MonkeyPatch):
    if _find_test_binary() is None:
        pytest.skip("awzeal_microsec static ELF not present on this test host")

    # 1. inspect_microsec_binary() caches by (path, mtime_ns, size) — zero redundant disk reads
    first = microsec_swarm.inspect_microsec_binary()
    assert first["available"] is True
    assert first["elf_static_zero_libc"] is True
    with patch.object(Path, "read_bytes", side_effect=AssertionError("binary re-read despite unchanged mtime/size")):
        second = microsec_swarm.inspect_microsec_binary()
    assert second["binary_sha256"] == first["binary_sha256"]

    # 2. Seed multiple events and verify max_wall_s cleanly caps sweep runtime
    with _data_lock:
        latest_data["cyber_threats"] = {
            "threats": [
                {"id": f"CVE-2026-99{i:02d}", "title": f"Test CVE {i}", "severity": "critical", "lat": 37.35, "lng": -121.95}
                for i in range(6)
            ]
        }
    res = microsec_swarm.run_live_osint_sweep(limit=6, sync_pins=True, max_wall_s=0.00001)
    assert res["total_triaged"] == 1
    assert res["signature"]["alg"] == "ed25519"

    # 3. All 5 public read helpers stay completely non-blocking even while _persist_lock is held
    microsec_swarm.ensure_microsec_loaded()
    with microsec_swarm._persist_lock:
        assert microsec_swarm.get_microsec_status()["ok"] is True
        assert microsec_swarm.get_microsec_feed()["ok"] is True
        assert microsec_swarm.get_ingested_receipts()["ok"] is True
        assert microsec_swarm.get_prospector_deployments()["ok"] is True
        assert microsec_swarm.build_microsec_geojson()["type"] == "FeatureCollection"
