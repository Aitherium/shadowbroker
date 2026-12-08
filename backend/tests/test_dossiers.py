"""Tests for ShadowBroker IMF Intelligence Dossier Engine & Dead-Drop Package Forge."""

from __future__ import annotations

import base64
import io
import json
import sys
import zipfile
from pathlib import Path

import pytest

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from services import dossier_service as ds
from services.dossier_renderer import render_imf_briefing_html, render_incinerated_html


class _DummyEd25519Signer:
    """Real ephemeral Ed25519 signer matching routers.aither_comms._AwsealSigner."""

    def __init__(self) -> None:
        from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
        from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat

        self._priv = Ed25519PrivateKey.generate()
        self.public_key_hex = self._priv.public_key().public_bytes(Encoding.Raw, PublicFormat.Raw).hex()
        self.key_id = f"test-ed25519-{self.public_key_hex[:8]}"
        self.algorithm = "ed25519"

    def sign_envelope(self, payload: dict) -> dict:
        import hashlib

        canonical = json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
        return {
            "alg": "ed25519",
            "scheme": "awseal-v1",
            "key_id": self.key_id,
            "public_key": self.public_key_hex,
            "digest": hashlib.sha256(canonical).hexdigest(),
            "sig": self._priv.sign(canonical).hex(),
            "verified": True,
        }


def test_compile_seal_verify_and_tamper_detection(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("SHADOWBROKER_DOSSIERS_DIR", str(tmp_path))
    signer = _DummyEd25519Signer()
    monkeypatch.setattr(ds, "_get_signer", lambda: signer)

    fake_audio = base64.b64encode(b"ID3fake-imf-audio-tape-bytes").decode("ascii")
    res = ds.compile_and_seal_dossier(
        codename="OP-TEST-SILK",
        title="Operation Test Silk — Target Recon",
        recipients=["David", "Tom", "Chris"],
        verdict="CONDITIONAL",
        confidence=88,
        mission_directive="Verify target identity before building anything.",
        executive_summary="Solo broker footprint detected; zero web site.",
        target={"name": "Test Target", "domain": "example.invalid"},
        geo_targets=[{"label": "Milan", "lat": 45.4642, "lng": 9.19, "note": "Claimed city"}],
        findings=[{
            "source": "SIGINT-RDAP",
            "trust": "VERIFIED LIVE",
            "title": "Individual Registrant",
            "summary": "Registered as individual.",
            "redacted_value": "kind=individual | LC",
        }],
        scorecard=[{
            "topic": "Entity",
            "question": "What is your Partita IVA?",
            "green_flag": "Real S.r.l.",
            "red_flag": "Evades question",
        }],
        hard_gates=["Verify Partita IVA before NDA"],
        comms=[{"label": "Email Move", "channel": "Discord", "body": "Send your business email."}],
        audio_base64=fake_audio,
        audio_format="mp3",
        run_live_collectors=False,
        sync_globe=False,
        default_max_views=2,
    )

    assert res["ok"] is True
    assert res["codename"] == "OP-TEST-SILK"
    assert res["has_audio"] is True
    assert res["awseal"]["alg"] == "ed25519"
    assert res["awseal"]["verified"] is True

    zip_path = tmp_path / res["dossier_id"] / res["zip_name"]
    assert zip_path.is_file()
    zip_bytes = zip_path.read_bytes()

    # Cryptographic verification must pass cleanly
    v_ok = ds.verify_package_zip(zip_bytes)
    assert v_ok["ok"] is True
    assert v_ok["merkle_ok"] is True
    assert v_ok["ed25519_ok"] is True
    assert v_ok["files_verified"] == 3  # dossier.json, BRIEFING.md, briefing_tape.mp3

    # Flip 1 byte in BRIEFING.md -> tamper detection MUST fail closed
    tampered_buf = io.BytesIO()
    with zipfile.ZipFile(io.BytesIO(zip_bytes), "r") as zin, zipfile.ZipFile(tampered_buf, "w") as zout:
        for item in zin.infolist():
            data = zin.read(item.filename)
            if item.filename == "BRIEFING.md":
                data = data + b"\nTAMPERED"
            zout.writestr(item, data)
    v_bad = ds.verify_package_zip(tampered_buf.getvalue())
    assert v_bad["ok"] is False
    assert any("sha_mismatch:BRIEFING.md" in m for m in v_bad["mismatches"])


def test_dead_drop_view_quota_burn_and_shred(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("SHADOWBROKER_DOSSIERS_DIR", str(tmp_path))
    monkeypatch.setattr(ds, "_get_signer", lambda: _DummyEd25519Signer())

    res = ds.compile_and_seal_dossier(
        codename="OP-BURN-TEST",
        title="Burn After Reading Test",
        run_live_collectors=False,
        sync_globe=False,
        default_max_views=1,
        default_auto_burn_seconds=30,
    )
    tok = res["drop"]["token"]

    # 1st access succeeds and renders full IMF HTML
    first = ds.access_drop_briefing(tok, increment_view=True)
    assert first["status"] == "ok"
    assert first["drop"]["views"] == 1
    html_out = render_imf_briefing_html(first["dossier"], drop_meta=first["drop"], burn_endpoint_url=f"/api/dossiers/drop/{tok}/burn")
    assert "AUTHENTICATE &amp; ACCEPT MISSION BRIEFING" in html_out
    assert "NAGRA // IMF-04" in html_out
    assert "SELF-DESTRUCT" in html_out

    # 2nd access hits max_views=1 -> auto-burned (410)
    second = ds.access_drop_briefing(tok, increment_view=True)
    assert second["status"] == "burned"
    gone_html = render_incinerated_html(codename=second["codename"], reason=second["reason"])
    assert "410 GONE" in gone_html

    # Mint a second drop and burn manually
    drop2 = ds.mint_drop_link(dossier_id=res["dossier_id"], recipient="Chris Bedford", max_views=10)
    b = ds.burn_drop_token(drop2["token"])
    assert b["ok"] is True and b["burned"] is True
    assert ds.access_drop_briefing(drop2["token"])["status"] == "burned"

    # Full operator shred wipes disk folder
    sh = ds.shred_dossier(res["dossier_id"])
    assert sh["ok"] is True
    assert not (tmp_path / res["dossier_id"]).exists()


def test_zero_json_autonomous_synthesis_fallback(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """Calling compile_and_seal_dossier with ONLY codename/title/target auto-populates
    summary, verdict, scorecard, comms, hard_gates, geocoded pins, and voice script."""
    monkeypatch.setenv("SHADOWBROKER_DOSSIERS_DIR", str(tmp_path))
    monkeypatch.setenv("AITHER_MICROSCHEDULER_URL", "http://127.0.0.1:1")
    monkeypatch.setattr(ds, "_get_signer", lambda: _DummyEd25519Signer())

    res = ds.compile_and_seal_dossier(
        codename="OP-ZERO-JSON",
        title="Autonomous Zero-JSON Test",
        target={"name": "Acme Lead", "domain": "acme.invalid"},
        raw_receipts={"rdap": {"registrant": {"kind": "individual", "country": "IT", "region": "LC"}}},
        synthesize_voice=False,
        run_live_collectors=False,
        sync_globe=False,
    )
    assert res["ok"] is True
    detail = ds.get_dossier_detail(res["dossier_id"])
    assert detail is not None
    doc = detail["dossier"]
    assert doc["executive_summary"]
    assert doc["voice_script"].startswith("Good evening, Director")
    assert len(doc["scorecard"]) >= 3
    assert len(doc["comms"]) >= 1
    assert len(doc["geo_targets"]) == 1
    assert doc["geo_targets"][0]["lat"] == pytest.approx(45.8566)

