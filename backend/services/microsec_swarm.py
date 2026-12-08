"""Zero-libc awzeal_microsec swarm integration for ShadowBroker.

Connects ShadowBroker's live OSINT/threat feeds and MapLibre globe directly to
the freestanding 14.8 KB zero-libc ``awzeal_microsec`` static ELF micro-agent
and Ed25519 ``awseal`` receipt verification pipeline:

  1. Inspects and executes the zero-libc ELF binary (verifying ELF64 headers
     have no PT_INTERP / PT_DYNAMIC sections — zero shared libraries).
  2. Triages live ShadowBroker OSINT records (malware C2, CISA KEV CVEs,
     cross-layer correlations, global internet outages, geolocated Telegram
     OSINT, curated news, GDELT) via the ELF stdin/stdout protocol, preserving
     FIPS-180-4 ``proof_sha256``, ``did:aither:microsec:*``, and chained
     ``mem_chain_sha256`` digests.
  3. Computes the unified SHA-256 Merkle root and signs the sweep receipt with
     ShadowBroker's persistent Ed25519 ``_AwsealSigner``.
  4. Cryptographically verifies incoming ``awseal.json`` Ed25519 signatures,
     ``tree_digest`` integrity, and optional ``spark_tier2_patches.json`` raw
     SHA-256 content hashes (fail-closed on any 1-byte mutation).
  5. Projects verified Tier-2 ``RED->PATCH->GREEN`` patches and high-signal
     triaged threats into ShadowBroker's canonical ``ai_pin_store`` layer
     ("Awzeal MicroSec Swarm") and RFC 7946 GeoJSON overlay
     (``aither.shadowbroker.microsec-swarm/v1``).
"""

from __future__ import annotations

import hashlib
import hmac
import json
import logging
import math
import os
import re
import struct
import subprocess
import threading
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from services.fetchers._store import get_latest_data_subset_refs

logger = logging.getLogger("services.microsec_swarm")

SCHEMA_VERSION = "aither.shadowbroker.microsec-swarm/v1"
PIN_LAYER_NAME = "Awzeal MicroSec Swarm"
PIN_LAYER_SOURCE = "awzeal_microsec"
PIN_LAYER_COLOR = "#ef4444"

_MAX_SWEEP_LIMIT = 200
_DEFAULT_SWEEP_LIMIT = 48
_MAX_RECEIPT_BUNDLES = 50
_MAX_PROSPECTORS = 64
_ELF_TIMEOUT_S = 2.0

PROSPECTOR_PROFILES = {"full_spectrum", "infra_compute", "threat_recon", "energy_grid"}

_PROSPECTOR_CLASS_COLORS: dict[str, str] = {
    "SOVEREIGN_COMPUTE_CORRIDOR": "#10b981",
    "ENERGY_POWERHOUSE_ZONE": "#22d3ee",
    "CONTESTED_INFRA_HOTSPOT": "#ef4444",
    "CYBER_THREAT_CLUSTER": "#f97316",
    "MARITIME_AIR_CHOKEPOINT": "#38bdf8",
    "SIGINT_SENSOR_HUB": "#a855f7",
    "FRONTIER_RECON_ZONE": "#06b6d4",
}

_SAFE_TOKEN_RE = re.compile(r"[^a-zA-Z0-9_.:-]")

_CYBER_NEWS_KEYWORDS = (
    "cyber", "ransom", "malware", "cve-", "exploit", "breach", "hack",
    "botnet", "ddos", "zero-day", "0day", "phishing", "espionage", "apt",
    "outage", "cable", "subsea", "scada", "infrastructure", "vuln",
    "backdoor", "trojan", "supply chain", "credential", "rce", "injection",
)

# Regional cyber-intel hub anchors used ONLY when an advisory/CVE carries no
# explicit IP/GeoIP coordinates (tagged geo_precision="advisory_hub").
_ADVISORY_HUBS: dict[str, tuple[float, float, str]] = {
    "mcp_agentic": (-122.4194, 37.7749, "US-West AI/MCP Hub"),
    "cloud_auth": (-77.4875, 39.0438, "US-East Cloud Hub"),
    "eu_infra": (8.6821, 50.1109, "EU-Central Infra Hub"),
    "apac_edge": (139.6917, 35.6895, "APAC Edge Hub"),
}

_SEVERITY_COLORS: dict[str, str] = {
    "CRITICAL": "#ef4444",
    "HIGH": "#f97316",
    "MEDIUM": "#eab308",
    "LOW": "#38bdf8",
}

_SEVERITY_RANK: dict[str, int] = {
    "CRITICAL": 4,
    "HIGH": 3,
    "MEDIUM": 2,
    "LOW": 1,
}

_state_lock = threading.RLock()
_persist_lock = threading.Lock()
_sweep_run_lock = threading.Lock()
_latest_sweep: dict[str, Any] | None = None
_ingested_receipts: list[dict[str, Any]] = []
_prospector_deployments: list[dict[str, Any]] = []
_loaded_from_disk = False
_binary_meta_cache: tuple[str, int, int, dict[str, Any]] | None = None
_pin_sync_meta: dict[str, Any] = {"layer_id": None, "pin_count": 0}
_sweeper_stop = threading.Event()
_sweeper_thread: threading.Thread | None = None


# ---------------------------------------------------------------------------
# Helpers & persistence paths
# ---------------------------------------------------------------------------

def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _data_dir() -> Path:
    configured = str(os.environ.get("AWZEAL_MICROSEC_DATA_DIR", "") or "").strip()
    if configured:
        p = Path(configured)
        p.mkdir(parents=True, exist_ok=True)
        return p
    app_data = Path("/app/data")
    if app_data.is_dir() and os.access(app_data, os.W_OK):
        return app_data
    local_data = Path(__file__).resolve().parent.parent / "data"
    local_data.mkdir(parents=True, exist_ok=True)
    return local_data


def _receipts_file() -> Path:
    return _data_dir() / "microsec_receipts.json"


def _latest_sweep_file() -> Path:
    return _data_dir() / "microsec_latest_sweep.json"


def _prospectors_file() -> Path:
    return _data_dir() / "microsec_prospectors.json"


def _atomic_write_json(path: Path, payload: Any) -> None:
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix(path.suffix + f".{os.getpid()}.tmp")
        tmp.write_text(json.dumps(payload, indent=2, ensure_ascii=False), encoding="utf-8")
        os.replace(tmp, path)
    except OSError as exc:
        logger.warning("Failed to persist %s: %s", path.name, exc)


def is_state_loaded() -> bool:
    return _loaded_from_disk


def ensure_microsec_loaded() -> None:
    _ensure_loaded()


def _snapshot_state_nonblocking() -> tuple[dict[str, Any] | None, list[dict[str, Any]], list[dict[str, Any]]]:
    """Read-safe non-blocking state snapshot matching ShadowBroker's health.py pattern.

    Never stalls the uvicorn asyncio event loop behind writers or disk persistence.
    """
    acquired = _state_lock.acquire(blocking=False)
    try:
        sweep = _latest_sweep
        receipts = list(_ingested_receipts)
        prospectors = list(_prospector_deployments)
        return sweep, receipts, prospectors
    finally:
        if acquired:
            _state_lock.release()


def _ensure_loaded() -> None:
    global _latest_sweep, _ingested_receipts, _prospector_deployments, _loaded_from_disk
    if _loaded_from_disk:
        return
    with _persist_lock:
        if _loaded_from_disk:
            return
        loaded_receipts: list[dict[str, Any]] = []
        loaded_sweep: dict[str, Any] | None = None
        loaded_prospectors: list[dict[str, Any]] = []
        rf = _receipts_file()
        if rf.is_file():
            try:
                loaded = json.loads(rf.read_text(encoding="utf-8"))
                if isinstance(loaded, list):
                    loaded_receipts = loaded[:_MAX_RECEIPT_BUNDLES]
            except (OSError, ValueError) as exc:
                logger.warning("Could not load %s: %s", rf.name, exc)
        sf = _latest_sweep_file()
        if sf.is_file():
            try:
                loaded = json.loads(sf.read_text(encoding="utf-8"))
                if isinstance(loaded, dict):
                    loaded_sweep = loaded
            except (OSError, ValueError) as exc:
                logger.warning("Could not load %s: %s", sf.name, exc)
        pf = _prospectors_file()
        if pf.is_file():
            try:
                loaded = json.loads(pf.read_text(encoding="utf-8"))
                if isinstance(loaded, list):
                    loaded_prospectors = loaded[:_MAX_PROSPECTORS]
            except (OSError, ValueError) as exc:
                logger.warning("Could not load %s: %s", pf.name, exc)
        with _state_lock:
            _ingested_receipts = loaded_receipts
            _latest_sweep = loaded_sweep
            _prospector_deployments = loaded_prospectors
            _loaded_from_disk = True


def reset_state_for_tests() -> None:
    """Reset in-memory caches (for unit tests with isolated data dirs)."""
    global _latest_sweep, _ingested_receipts, _prospector_deployments, _loaded_from_disk, _binary_meta_cache, _pin_sync_meta
    with _state_lock:
        _latest_sweep = None
        _ingested_receipts = []
        _prospector_deployments = []
        _loaded_from_disk = False
        _binary_meta_cache = None
        _pin_sync_meta = {"layer_id": None, "pin_count": 0}


def _sanitize_meta_token(value: str, fallback: str, max_len: int = 48) -> str:
    cleaned = _SAFE_TOKEN_RE.sub("", str(value or "").strip())[:max_len]
    return cleaned or fallback


def _get_shadowbroker_signer() -> Any:
    """Reuse ShadowBroker's canonical Ed25519 _AwsealSigner from routers.aither_comms."""
    try:
        from routers.aither_comms import _signer

        return _signer
    except Exception:
        return None


def _sign_shadowbroker_payload(payload: dict[str, Any]) -> dict[str, Any]:
    signer = _get_shadowbroker_signer()
    if signer is not None:
        return signer.sign_envelope(payload)
    canonical = json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    return {
        "alg": "sha256-unsigned",
        "scheme": "awseal-v1",
        "key_id": "unsigned",
        "public_key": None,
        "digest": hashlib.sha256(canonical).hexdigest(),
        "sig": "",
        "verified": False,
    }


# ---------------------------------------------------------------------------
# Zero-libc ELF binary discovery & mechanical ELF64 static verification
# ---------------------------------------------------------------------------

def resolve_microsec_binary() -> Path | None:
    candidates: list[Path] = []
    env_bin = str(os.environ.get("AWZEAL_MICROSEC_BIN", "") or "").strip()
    if env_bin:
        candidates.append(Path(env_bin))
    candidates.extend([
        Path("/app/bin/awzeal_microsec"),
        Path(__file__).resolve().parent.parent / "bin" / "awzeal_microsec",
        Path("/etc/aither/shadowbroker-patches/awzeal_microsec"),
    ])
    for cand in candidates:
        try:
            if cand.is_file() and os.access(cand, os.X_OK):
                return cand
        except OSError:
            continue
    return None


def _inspect_elf64_static(raw: bytes) -> dict[str, Any]:
    """Mechanically inspect ELF64 program headers to prove zero dynamic links."""
    if len(raw) < 64 or raw[:4] != b"\x7fELF":
        return {
            "is_elf": False,
            "is_elf64": False,
            "has_pt_interp": False,
            "has_pt_dynamic": False,
            "elf_static_zero_libc": False,
        }
    ei_class = raw[4]  # 2 == ELFCLASS64
    ei_data = raw[5]   # 1 == little-endian
    if ei_class != 2 or ei_data != 1:
        return {
            "is_elf": True,
            "is_elf64": False,
            "has_pt_interp": False,
            "has_pt_dynamic": False,
            "elf_static_zero_libc": False,
        }
    e_phoff = struct.unpack_from("<Q", raw, 32)[0]
    e_phentsize, e_phnum = struct.unpack_from("<HH", raw, 54)
    has_interp = False
    has_dynamic = False
    for idx in range(e_phnum):
        off = e_phoff + idx * e_phentsize
        if off + 4 > len(raw):
            break
        p_type = struct.unpack_from("<I", raw, off)[0]
        if p_type == 2:  # PT_DYNAMIC
            has_dynamic = True
        elif p_type == 3:  # PT_INTERP
            has_interp = True
    return {
        "is_elf": True,
        "is_elf64": True,
        "has_pt_interp": has_interp,
        "has_pt_dynamic": has_dynamic,
        "elf_static_zero_libc": (not has_interp and not has_dynamic and e_phnum > 0),
    }


def inspect_microsec_binary() -> dict[str, Any]:
    global _binary_meta_cache
    bin_path = resolve_microsec_binary()
    if bin_path is None:
        return {
            "available": False,
            "path": None,
            "binary_bytes": 0,
            "binary_sha256": None,
            "elf_static_zero_libc": False,
            "has_pt_interp": False,
            "has_pt_dynamic": False,
        }
    path_str = str(bin_path)
    try:
        st = bin_path.stat()
        cached = _binary_meta_cache
        if cached is not None and cached[0] == path_str and cached[1] == st.st_mtime_ns and cached[2] == st.st_size:
            return dict(cached[3])
    except OSError:
        st = None
    raw = bin_path.read_bytes()
    elf_info = _inspect_elf64_static(raw)
    meta = {
        "available": True,
        "path": path_str,
        "binary_bytes": len(raw),
        "binary_sha256": hashlib.sha256(raw).hexdigest(),
        **elf_info,
    }
    if st is not None:
        _binary_meta_cache = (path_str, st.st_mtime_ns, st.st_size, dict(meta))
    return meta


def invoke_microsec_binary(
    payload: dict[str, Any],
    *,
    agent_id: str,
    plane: str = "shadowbroker",
    prev_mem_hash: str = "genesis",
    timeout_s: float = _ELF_TIMEOUT_S,
) -> dict[str, Any]:
    """Execute the zero-libc awzeal_microsec ELF on a single JSON artifact."""
    bin_path = resolve_microsec_binary()
    if bin_path is None:
        raise RuntimeError("awzeal_microsec zero-libc binary not found or not executable")

    safe_agent = _sanitize_meta_token(agent_id, "sb-agent-0001", 48)
    safe_plane = _sanitize_meta_token(plane, "shadowbroker", 24)
    safe_prev = _sanitize_meta_token(prev_mem_hash, "genesis", 64)

    body_json = json.dumps(payload, separators=(",", ":"), ensure_ascii=False)
    stdin_bytes = f"#META {safe_agent} {safe_plane} {safe_prev}\n{body_json}\n".encode("utf-8")

    proc = subprocess.run(
        [str(bin_path)],
        input=stdin_bytes,
        capture_output=True,
        timeout=timeout_s,
        check=False,
    )
    if proc.returncode != 0:
        raise RuntimeError(
            f"awzeal_microsec exited with code {proc.returncode}: "
            f"{proc.stderr.decode('utf-8', 'replace')[:200]}"
        )
    stdout_txt = proc.stdout.decode("utf-8", "replace").strip()
    if not stdout_txt:
        raise RuntimeError("awzeal_microsec returned empty stdout")
    verdict = json.loads(stdout_txt)
    for req in ("agent_id", "did", "severity", "risk_score", "vector", "gate", "proof_sha256", "mem_chain_sha256"):
        if req not in verdict:
            raise RuntimeError(f"awzeal_microsec verdict missing required field {req!r}")
    return verdict


# ---------------------------------------------------------------------------
# Merkle root & real Ed25519 awseal verification
# ---------------------------------------------------------------------------

def compute_merkle_root(verdicts: list[dict[str, Any]]) -> str:
    """Compute unified SHA-256 Merkle root matching seal_and_publish.py."""
    ordered = sorted(verdicts, key=lambda v: str(v.get("agent_id", "")))
    joined = "\n".join(
        f"{v.get('agent_id', '')}:{v.get('proof_sha256', '')}:{v.get('mem_chain_sha256', '')}"
        for v in ordered
    )
    return hashlib.sha256(joined.encode("utf-8")).hexdigest()


def verify_awseal_document(
    seal_doc: dict[str, Any],
    *,
    expected_public_key: str | None = None,
    raw_files: dict[str, bytes] | None = None,
) -> dict[str, Any]:
    """Cryptographically verify an awseal v1 Ed25519 seal document.

    Implements the exact canonical rules from ``awseal/seal.py`` and
    ``awseal/digest.py``. Fails closed on ANY version, tree_digest, Ed25519
    signature, expected publisher key, or raw file SHA-256 mismatch.
    """
    errors: list[str] = []
    if not isinstance(seal_doc, dict):
        return {
            "ok": False,
            "signature_ok": False,
            "tree_digest_ok": False,
            "content_ok": False,
            "errors": ["awseal document must be a JSON object"],
        }

    version = seal_doc.get("version")
    if version != 1:
        errors.append(f"unsupported awseal version: {version!r} (expected 1)")

    files = seal_doc.get("files")
    if not isinstance(files, dict) or not files:
        errors.append("awseal missing non-empty files digest map")
        files = {}

    tree_digest_claimed = str(seal_doc.get("tree_digest") or "").strip().lower()
    pub_hex = str(seal_doc.get("public_key") or "").strip().lower()
    sig_hex = str(seal_doc.get("signature") or "").strip().lower()
    created = str(seal_doc.get("created") or "")
    subject = str(seal_doc.get("subject") or "")
    meta = seal_doc.get("meta") if isinstance(seal_doc.get("meta"), dict) else {}

    for field_name, val in (
        ("tree_digest", tree_digest_claimed),
        ("public_key", pub_hex),
        ("signature", sig_hex),
        ("created", created),
    ):
        if not val:
            errors.append(f"awseal missing required field {field_name!r}")

    # 1. Tree digest check (exact awseal/digest.py::tree_digest)
    tree_digest_ok = False
    recomputed_tree_digest = ""
    if files:
        files_canonical = json.dumps(files, sort_keys=True, separators=(",", ":")).encode("utf-8")
        recomputed_tree_digest = hashlib.sha256(files_canonical).hexdigest()
        if hmac.compare_digest(recomputed_tree_digest, tree_digest_claimed):
            tree_digest_ok = True
        else:
            errors.append(
                f"tree_digest mismatch: expected {recomputed_tree_digest}, got {tree_digest_claimed}"
            )

    # 2. Optional publisher key pinning
    if expected_public_key:
        exp_clean = str(expected_public_key).strip().lower()
        if not hmac.compare_digest(pub_hex, exp_clean):
            errors.append("public_key does not match expected_public_key")

    # 3. Ed25519 signature verification over exact awseal/seal.py::Seal.payload()
    signature_ok = False
    if pub_hex and sig_hex and not any("unsupported awseal version" in e for e in errors):
        payload = {
            "version": version,
            "tree_digest": tree_digest_claimed,
            "files": files,
            "created": created,
            "subject": subject,
            "meta": meta,
        }
        canonical_bytes = json.dumps(
            payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False
        ).encode("utf-8")
        try:
            pub_bytes = bytes.fromhex(pub_hex)
            sig_bytes = bytes.fromhex(sig_hex)
            if len(pub_bytes) != 32 or len(sig_bytes) != 64:
                errors.append("invalid Ed25519 public_key or signature byte length")
            else:
                verified_crypto = False
                try:
                    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey

                    Ed25519PublicKey.from_public_bytes(pub_bytes).verify(sig_bytes, canonical_bytes)
                    verified_crypto = True
                except ImportError:
                    from nacl.signing import VerifyKey  # type: ignore[import-untyped]

                    VerifyKey(pub_bytes).verify(canonical_bytes, sig_bytes)
                    verified_crypto = True
                signature_ok = verified_crypto
        except Exception as exc:
            errors.append(f"Ed25519 signature verification failed: {type(exc).__name__}")

    # 4. Optional raw file content hash verification against sealed files map
    content_ok = True
    checked_files: list[str] = []
    if raw_files:
        for fname, fbytes in raw_files.items():
            claimed_hash = str(files.get(fname) or "").strip().lower()
            actual_hash = hashlib.sha256(fbytes).hexdigest()
            if not claimed_hash:
                content_ok = False
                errors.append(f"file {fname!r} is not present in awseal files map")
            elif not hmac.compare_digest(actual_hash, claimed_hash):
                content_ok = False
                errors.append(
                    f"content SHA-256 mismatch for {fname!r}: expected {claimed_hash}, got {actual_hash}"
                )
            else:
                checked_files.append(fname)

    ok = signature_ok and tree_digest_ok and content_ok and len(errors) == 0
    return {
        "ok": ok,
        "signature_ok": signature_ok,
        "tree_digest_ok": tree_digest_ok,
        "content_ok": content_ok,
        "checked_files": checked_files,
        "recomputed_tree_digest": recomputed_tree_digest,
        "public_key": pub_hex,
        "subject": subject,
        "created": created,
        "meta": meta,
        "errors": errors,
    }


# ---------------------------------------------------------------------------
# Coordinate helpers & live ShadowBroker OSINT collection
# ---------------------------------------------------------------------------

def _valid_coord(lat: Any, lng: Any) -> tuple[float, float] | None:
    try:
        la = float(lat)
        lo = float(lng)
    except (TypeError, ValueError):
        return None
    if not (-90.0 <= la <= 90.0 and -180.0 <= lo <= 180.0):
        return None
    if la == 0.0 and lo == 0.0:
        return None
    return (round(la, 5), round(lo, 5))


def _advisory_hub_coords(key_id: str, text: str, vector: str = "") -> tuple[float, float, str]:
    text_l = f"{text} {vector}".lower()
    if "mcp" in text_l or "prompt" in text_l or "agent" in text_l:
        hub_key = "mcp_agentic"
    elif any(k in text_l for k in ("eu", "ripe", "siemens", "sap", "nginx", "openssl", "linux", "docker")):
        hub_key = "eu_infra"
    elif any(k in text_l for k in ("fortinet", "ivanti", "router", "firmware", "iot", "hikvision", "acronis")):
        hub_key = "apac_edge"
    else:
        hub_key = "cloud_auth"
    base_lng, base_lat, hub_label = _ADVISORY_HUBS[hub_key]
    digest = hashlib.sha256(key_id.encode("utf-8")).digest()
    d_lng = ((int.from_bytes(digest[0:2], "big") / 65535.0) - 0.5) * 0.90
    d_lat = ((int.from_bytes(digest[2:4], "big") / 65535.0) - 0.5) * 0.70
    lng = max(-179.5, min(179.5, round(base_lng + d_lng, 5)))
    lat = max(-85.0, min(85.0, round(base_lat + d_lat, 5)))
    return (lat, lng, hub_label)


def collect_live_osint_events(
    *,
    limit: int = _DEFAULT_SWEEP_LIMIT,
    sources: list[str] | None = None,
) -> list[dict[str, Any]]:
    """Collect live OSINT/threat records from ShadowBroker's active data store."""
    cap = max(1, min(_MAX_SWEEP_LIMIT, int(limit)))
    allowed = {s.strip().lower() for s in (sources or []) if s and s.strip()}

    def _want(name: str) -> bool:
        return (not allowed) or (name in allowed)

    snap = get_latest_data_subset_refs(
        "malware_threats",
        "cyber_threats",
        "correlations",
        "internet_outages",
        "telegram_osint",
        "news",
        "gdelt",
    )
    events: list[dict[str, Any]] = []

    # 1. Geolocated Malware C2 indicators (abuse.ch Feodo Tracker + URLhaus)
    if _want("malware_threats"):
        mw = snap.get("malware_threats")
        mw_list = mw.get("threats", []) if isinstance(mw, dict) else []
        for idx, t in enumerate(mw_list[:20]):
            if not isinstance(t, dict):
                continue
            coords = _valid_coord(t.get("lat"), t.get("lng"))
            if not coords:
                continue
            tid = str(t.get("id") or f"malware-{idx}")
            ip = str(t.get("ip") or "")
            malware = str(t.get("malware") or "malware")
            status = str(t.get("status") or "active")
            country = str(t.get("country") or "")
            ttype = str(t.get("threat_type") or "botnet_c2")
            sev = "high" if status.lower() in ("online", "active") else "medium"
            title = f"Malware C2: {malware} ({ip})"
            events.append({
                "source_layer": "malware_threats",
                "lat": coords[0],
                "lng": coords[1],
                "geo_precision": "exact",
                "geo_anchor": country or "Malware C2 GeoIP",
                "country": country,
                "title": title,
                "source_url": "https://feodotracker.abuse.ch/",
                "microsec_input": {
                    "id": tid,
                    "type": "indicator",
                    "severity": sev,
                    "title": title,
                    "description": (
                        f"ShadowBroker abuse.ch {ttype} malware C2 indicator "
                        f"malware={malware} ip={ip} port={t.get('port', 0)} "
                        f"country={country} status={status}"
                    ),
                    "confidence": 90 if sev == "high" else 75,
                },
            })

    # 2. CISA KEV active exploited vulnerabilities
    if _want("cyber_threats"):
        ct = snap.get("cyber_threats")
        ct_list = ct.get("threats", []) if isinstance(ct, dict) else []
        for idx, t in enumerate(ct_list[:15]):
            if not isinstance(t, dict):
                continue
            cve_id = str(t.get("id") or f"cisa-kev-{idx}")
            vendor = str(t.get("vendor") or "")
            product = str(t.get("product") or "")
            name = str(t.get("name") or cve_id)
            title = f"{cve_id}: {vendor} {product} — {name}".strip()
            lat, lng, hub_label = _advisory_hub_coords(cve_id, title)
            events.append({
                "source_layer": "cyber_threats",
                "lat": lat,
                "lng": lng,
                "geo_precision": "advisory_hub",
                "geo_anchor": hub_label,
                "country": "",
                "title": title[:200],
                "source_url": "https://www.cisa.gov/known-exploited-vulnerabilities-catalog",
                "microsec_input": {
                    "advisory_id": cve_id,
                    "type": "advisory",
                    "severity": str(t.get("severity") or "critical").lower(),
                    "title": title[:160],
                    "description": (
                        f"CISA KEV actively exploited vulnerability {cve_id} "
                        f"vendor={vendor} product={product} name={name} "
                        f"added={t.get('date', '')} due={t.get('due', '')} high_signal_exploit"
                    ),
                    "confidence": 95,
                },
            })

    # 3. Cross-layer infrastructure/threat correlations
    if _want("correlations"):
        corrs = snap.get("correlations") or []
        if isinstance(corrs, list):
            for idx, c in enumerate(corrs[:12]):
                if not isinstance(c, dict):
                    continue
                coords = _valid_coord(c.get("lat"), c.get("lng"))
                if not coords:
                    continue
                ctype = str(c.get("type") or "correlation")
                drivers = c.get("drivers") or []
                drivers_txt = "; ".join(str(d) for d in drivers[:4])
                score = int(c.get("score") or 60)
                sev = str(c.get("severity") or "medium").lower()
                cid = f"corr-{ctype}-{idx}"
                title = f"Correlation ({ctype}): {drivers_txt[:110]}" if drivers_txt else f"Correlation: {ctype}"
                events.append({
                    "source_layer": "correlations",
                    "lat": coords[0],
                    "lng": coords[1],
                    "geo_precision": "exact",
                    "geo_anchor": f"{coords[0]:.2f}, {coords[1]:.2f}",
                    "country": "",
                    "title": title[:200],
                    "source_url": "https://shadowbroker.aitherium.com/",
                    "microsec_input": {
                        "id": cid,
                        "type": "observed-data",
                        "severity": sev,
                        "title": title[:160],
                        "description": f"ShadowBroker cross-layer {ctype} score={score} drivers={drivers_txt}",
                        "confidence": max(50, min(100, score)),
                    },
                })

    # 4. Live global internet outages (RIPE Atlas / IODA / Cloudflare Radar)
    if _want("internet_outages"):
        outages = snap.get("internet_outages") or []
        if isinstance(outages, list):
            ranked_outages = sorted(
                [o for o in outages if isinstance(o, dict)],
                key=lambda o: float(o.get("severity") or 0),
                reverse=True,
            )
            for idx, o in enumerate(ranked_outages[:12]):
                coords = _valid_coord(o.get("lat"), o.get("lng"))
                if not coords:
                    continue
                rc = str(o.get("region_code") or f"outage-{idx}")
                rname = str(o.get("region_name") or rc)
                cc = str(o.get("country_code") or "")
                osev = int(o.get("severity") or 0)
                ds = str(o.get("datasource") or "ioda")
                sev_label = "high" if osev >= 60 else "medium" if osev >= 25 else "low"
                title = f"Internet Outage: {rname} (sev {osev})"
                events.append({
                    "source_layer": "internet_outages",
                    "lat": coords[0],
                    "lng": coords[1],
                    "geo_precision": "exact",
                    "geo_anchor": rname,
                    "country": cc,
                    "title": title[:200],
                    "source_url": "https://shadowbroker.aitherium.com/",
                    "microsec_input": {
                        "id": f"outage-{rc}",
                        "type": "observed-data",
                        "severity": sev_label,
                        "title": title[:160],
                        "description": (
                            f"ShadowBroker {ds} internet outage region={rname} country={cc} "
                            f"level={o.get('level', '')} severity={osev} probes={o.get('probe_count', 0)}"
                        ),
                        "confidence": min(95, max(60, 50 + osev // 2)),
                    },
                })

    # 5. Geolocated Telegram OSINT posts (prioritizing security/cyber/threat signals)
    if _want("telegram_osint"):
        tg = snap.get("telegram_osint")
        posts = tg.get("posts", []) if isinstance(tg, dict) else []
        geo_posts = [p for p in posts if isinstance(p, dict) and _valid_coord(p.get("lat"), p.get("lng"))]
        geo_posts.sort(
            key=lambda p: (
                1
                if any(
                    kw in f"{p.get('title', '')} {p.get('description', '')}".lower()
                    for kw in _CYBER_NEWS_KEYWORDS
                )
                else 0
            ),
            reverse=True,
        )
        for idx, p in enumerate(geo_posts[:12]):
            coords = _valid_coord(p.get("lat"), p.get("lng"))
            if not coords:
                continue
            pid = str(p.get("id") or f"tg-{idx}")
            title = str(p.get("title") or p.get("channel") or "Telegram OSINT")[:160]
            desc = str(p.get("description") or title)[:400]
            channel = str(p.get("channel") or "telegram")
            events.append({
                "source_layer": "telegram_osint",
                "lat": coords[0],
                "lng": coords[1],
                "geo_precision": "exact",
                "geo_anchor": str(p.get("location") or channel),
                "country": str(p.get("country") or ""),
                "title": f"[{channel}] {title}"[:200],
                "source_url": str(p.get("url") or p.get("link") or ""),
                "microsec_input": {
                    "id": f"tg-{pid}",
                    "type": "observed-data",
                    "severity": "medium",
                    "title": title,
                    "description": f"channel={channel} {desc}",
                    "confidence": 75,
                },
            })

    # 6. Curated OSINT News with coordinates (cyber/infra prioritized)
    if _want("news") and len(events) < cap:
        news_items = snap.get("news") or []
        if isinstance(news_items, list):
            geo_news = [
                n for n in news_items
                if isinstance(n, dict) and _valid_coord(n.get("lat"), n.get("lng"))
            ]
            geo_news.sort(
                key=lambda n: (
                    1
                    if any(
                        kw in f"{n.get('title', '')} {n.get('summary', '')}".lower()
                        for kw in _CYBER_NEWS_KEYWORDS
                    )
                    else 0,
                    int(n.get("risk_score") or 0),
                ),
                reverse=True,
            )
            for idx, n in enumerate(geo_news[: max(0, cap - len(events))]):
                coords = _valid_coord(n.get("lat"), n.get("lng"))
                if not coords:
                    continue
                title = str(n.get("title") or "OSINT News")[:160]
                summary = str(n.get("summary") or n.get("description") or title)[:400]
                nid = str(n.get("id") or hashlib.sha256(title.encode("utf-8")).hexdigest()[:12])
                tier = str(n.get("severity") or n.get("tier") or "medium").lower()
                sev = tier if tier in ("critical", "high", "medium", "low") else "medium"
                events.append({
                    "source_layer": "news",
                    "lat": coords[0],
                    "lng": coords[1],
                    "geo_precision": "exact",
                    "geo_anchor": str(n.get("source") or "OSINT News"),
                    "country": str(n.get("country") or ""),
                    "title": title[:200],
                    "source_url": str(n.get("link") or n.get("url") or ""),
                    "microsec_input": {
                        "id": f"news-{nid}",
                        "type": "observed-data",
                        "severity": sev,
                        "title": title,
                        "description": summary,
                        "confidence": 75,
                    },
                })

    # 7. GDELT geolocated conflict/OSINT fallback if remaining budget exists
    if _want("gdelt") and len(events) < cap:
        gdelt_items = snap.get("gdelt") or []
        if isinstance(gdelt_items, list):
            for idx, g in enumerate(gdelt_items):
                if len(events) >= cap:
                    break
                if not isinstance(g, dict):
                    continue
                coords = _valid_coord(g.get("lat"), g.get("lng") or g.get("lon"))
                if not coords:
                    continue
                title = str(g.get("title") or g.get("name") or "GDELT Event")[:160]
                gid = str(g.get("id") or f"gdelt-{idx}")
                events.append({
                    "source_layer": "gdelt",
                    "lat": coords[0],
                    "lng": coords[1],
                    "geo_precision": "exact",
                    "geo_anchor": str(g.get("location") or g.get("country") or "GDELT"),
                    "country": str(g.get("country") or ""),
                    "title": title[:200],
                    "source_url": str(g.get("url") or ""),
                    "microsec_input": {
                        "id": f"gdelt-{gid}",
                        "type": "observed-data",
                        "severity": "low",
                        "title": title,
                        "description": f"GDELT event {title}",
                        "confidence": 65,
                    },
                })

    return events[:cap]


# ---------------------------------------------------------------------------
# Core sweep, single triage, receipt ingestion & AI pin globe projection
# ---------------------------------------------------------------------------

def _sync_pins_locked(
    sweep: dict[str, Any] | None,
    receipts: list[dict[str, Any]],
    prospectors: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """Project Prospector-Class beacons, verified RED->PATCH->GREEN receipts & triaged OSINT onto ai_pin_store."""
    try:
        from services import ai_pin_store
    except Exception as exc:
        logger.warning("ai_pin_store unavailable for microsec pin sync: %s", exc)
        return {"synced": False, "pin_count": 0, "layer_id": None}

    layer_id = ""
    for layer in ai_pin_store.get_layers():
        if layer.get("source") == PIN_LAYER_SOURCE or layer.get("name") == PIN_LAYER_NAME:
            layer_id = str(layer["id"])
            break
    if not layer_id:
        created = ai_pin_store.create_layer(
            name=PIN_LAYER_NAME,
            description=(
                "Zero-libc awzeal_microsec (14.8 KB static ELF) Prospector-Class global deployments, "
                "live OSINT threat triage & Ed25519 awseal-verified RED->PATCH->GREEN remediation receipts"
            ),
            source=PIN_LAYER_SOURCE,
            color=PIN_LAYER_COLOR,
        )
        layer_id = str(created["id"])

    pins: list[dict[str, Any]] = []

    # 0. Project deployed Prospector-Class micro-agent beacons worldwide
    for dep in (prospectors if prospectors is not None else _prospector_deployments):
        inv = dep.get("inventory") or {}
        scores = dep.get("scores") or {}
        cls = str(dep.get("classification") or "FRONTIER_RECON_ZONE")
        lead = dep.get("lead_verdict") or {}
        pins.append({
            "lat": float(dep["lat"]),
            "lng": float(dep["lng"]),
            "label": (
                f"[PROSPECTOR: {cls}] {dep['name']} "
                f"(r={int(dep['radius_km'])}km | {inv.get('datacenters', 0)} DCs, "
                f"{round(float(inv.get('total_capacity_mw', 0)), 1)} MW)"
            )[:200],
            "category": "research",
            "color": _PROSPECTOR_CLASS_COLORS.get(cls, "#22d3ee"),
            "description": (
                f"Prospector-Class Zero-Libc Squad ({dep.get('agent_count', 1)} ELF agents, "
                f"{dep.get('wall_ms', 0)}ms) | Profile: {dep.get('mission_profile', 'full_spectrum')} | "
                f"DID: {lead.get('did', '')} | "
                f"Infra: {inv.get('datacenters', 0)} DCs, {inv.get('power_plants', 0)} plants "
                f"({round(float(inv.get('total_capacity_mw', 0)), 1)} MW), {inv.get('airports', 0)} airports, "
                f"{inv.get('military_bases', 0)} mil bases | "
                f"Live Signals: {inv.get('active_flights', 0)} flights, {inv.get('ships', 0)} ships, "
                f"{inv.get('sigint', 0)} SIGINT, {inv.get('cctv', 0)} CCTV, "
                f"{inv.get('osint_signals', 0)} threats/OSINT | "
                f"Indices: Compute={scores.get('compute_opportunity', 0)} "
                f"Energy={scores.get('energy_density', 0)} "
                f"Threat={scores.get('threat_exposure', 0)} "
                f"Signal={scores.get('signal_activity', 0)} | "
                f"Merkle: {str(dep.get('merkle_root', ''))[:16]}..."
            )[:2000],
            "source": PIN_LAYER_SOURCE,
            "source_url": "https://shadowbroker.aitherium.com/api/microsec/prospectors",
            "confidence": 1.0,
            "metadata": {
                "kind": "prospector_deployment",
                "agent_class": "prospector",
                "deployment_id": dep.get("deployment_id"),
                "name": dep.get("name"),
                "radius_km": dep.get("radius_km"),
                "mission_profile": dep.get("mission_profile"),
                "classification": cls,
                "agent_count": dep.get("agent_count"),
                "merkle_root": dep.get("merkle_root"),
                "inventory": inv,
                "scores": scores,
            },
        })

    # 1. Project verified Tier-2 RED->PATCH->GREEN patches first (emerald shields)
    for bundle in receipts:
        t2 = bundle.get("tier2_patches") or {}
        patches = t2.get("patches") if isinstance(t2, dict) else []
        awseal_info = bundle.get("awseal") or {}
        merkle = str((awseal_info.get("meta") or {}).get("merkle_root") or "")
        for patch in patches or []:
            if not isinstance(patch, dict):
                continue
            adv_id = str(patch.get("advisory_id") or "AITH-ADV")
            title = str(patch.get("title") or adv_id)
            vector = str(patch.get("vector") or "unknown")
            verified = bool(patch.get("verified"))
            proof = patch.get("live_exploit_proof") or {}
            pre_http = (proof.get("before_patch_exploit") or {}).get("http", "?")
            post_http = (proof.get("after_patch_exploit") or {}).get("http", "?")
            rot_http = (proof.get("after_patch_rotated_ip_exploit") or {}).get("http", "?")
            ben_http = (proof.get("after_patch_benign") or {}).get("http", "?")
            rule_sha = str(proof.get("rule_sha256") or "")[:16]
            lat, lng, hub = _advisory_hub_coords(adv_id, title, vector)
            pins.append({
                "lat": lat,
                "lng": lng,
                "label": f"[{'PATCHED GREEN' if verified else 'PENDING'}] {adv_id} ({vector})",
                "category": "threat",
                "color": "#10b981" if verified else "#ef4444",
                "description": (
                    f"{title} | DID: {patch.get('agent_did', '')} | "
                    f"RED->PATCH->GREEN: before={pre_http} -> after={post_http} | "
                    f"rotated_ip={rot_http} | benign={ben_http} | "
                    f"MTTP: {patch.get('elapsed_s', '?')}s @ {patch.get('single_tps', '?')} tok/s (B=1, $0.00) | "
                    f"rule_sha256: {rule_sha}... | awseal Merkle: {merkle[:16]}... | Anchor: {hub}"
                ),
                "source": PIN_LAYER_SOURCE,
                "source_url": str(bundle.get("source_url") or "https://swarm10k.agentvs.ai/"),
                "confidence": 1.0 if verified else 0.7,
                "metadata": {
                    "kind": "tier2_verified_patch",
                    "advisory_id": adv_id,
                    "agent_did": patch.get("agent_did", ""),
                    "vector": vector,
                    "verified": verified,
                    "elapsed_s": patch.get("elapsed_s"),
                    "single_tps": patch.get("single_tps"),
                    "rule_sha256": proof.get("rule_sha256", ""),
                    "merkle_root": merkle,
                    "awseal_public_key": awseal_info.get("public_key", ""),
                    "geo_precision": "advisory_hub",
                    "geo_anchor": hub,
                },
            })

    # 2. Project highest-risk triaged live OSINT items (up to 40 crisp map pins)
    verdicts = (sweep or {}).get("verdicts") or []
    ranked = sorted(
        verdicts,
        key=lambda v: (
            int(v.get("risk_score") or 0),
            _SEVERITY_RANK.get(str(v.get("severity") or "LOW"), 0),
        ),
        reverse=True,
    )
    for item in ranked[:40]:
        coords = _valid_coord(item.get("lat"), item.get("lng"))
        if not coords:
            continue
        sev = str(item.get("severity") or "LOW").upper()
        vec = str(item.get("vector") or "telemetry_correlation")
        src_layer = str(item.get("source_layer") or "osint")
        title = str(item.get("title") or item.get("artifact_id") or "OSINT Event")
        ioc_parts = []
        if item.get("cve"):
            ioc_parts.append(f"CVE={item['cve']}")
        if item.get("ioc_ip"):
            ioc_parts.append(f"IP={item['ioc_ip']}")
        if item.get("mitre"):
            ioc_parts.append(f"MITRE={item['mitre']}")
        ioc_txt = (" | " + ", ".join(ioc_parts)) if ioc_parts else ""
        pins.append({
            "lat": coords[0],
            "lng": coords[1],
            "label": f"[{sev} {item.get('risk_score', 0)}] {title[:120]}",
            "category": "threat" if sev in ("CRITICAL", "HIGH") else "anomaly",
            "color": _SEVERITY_COLORS.get(sev, "#38bdf8"),
            "description": (
                f"Zero-libc awzeal_microsec ({item.get('exec_us', 0)}us) | "
                f"DID: {item.get('did', '')} | Layer: {src_layer} | "
                f"Vector: {vec} | Gate: {item.get('gate', '')} | "
                f"Rule: {item.get('rule_engine', '')} -> {item.get('rule_action', '')}"
                f"{ioc_txt} | proof_sha256: {str(item.get('proof_sha256', ''))[:16]}..."
            ),
            "source": PIN_LAYER_SOURCE,
            "source_url": str(item.get("source_url") or "https://shadowbroker.aitherium.com/"),
            "confidence": round(min(1.0, max(0.25, float(item.get("risk_score") or 50) / 100.0)), 2),
            "metadata": {
                "kind": "microsec_osint_verdict",
                "agent_id": item.get("agent_id"),
                "did": item.get("did"),
                "source_layer": src_layer,
                "severity": sev,
                "risk_score": item.get("risk_score"),
                "vector": vec,
                "gate": item.get("gate"),
                "rule_engine": item.get("rule_engine"),
                "rule_action": item.get("rule_action"),
                "exec_us": item.get("exec_us"),
                "proof_sha256": item.get("proof_sha256"),
                "mem_chain_sha256": item.get("mem_chain_sha256"),
                "geo_precision": item.get("geo_precision", "exact"),
            },
        })

    count = ai_pin_store.replace_layer_pins(layer_id, pins)
    global _pin_sync_meta
    _pin_sync_meta = {"layer_id": layer_id, "pin_count": count}
    return {"synced": True, "pin_count": count, "layer_id": layer_id}


def run_live_osint_sweep(
    *,
    limit: int = _DEFAULT_SWEEP_LIMIT,
    sources: list[str] | None = None,
    sync_pins: bool = True,
    max_wall_s: float | None = None,
) -> dict[str, Any]:
    """Execute a live zero-libc awzeal_microsec sweep over ShadowBroker OSINT feeds."""
    _ensure_loaded()
    bin_info = inspect_microsec_binary()
    if not bin_info["available"]:
        raise RuntimeError("awzeal_microsec zero-libc binary is not installed in this runtime")

    t0 = time.perf_counter()
    candidates = collect_live_osint_events(limit=limit, sources=sources)
    sweep_id = f"sb-sweep-{uuid.uuid4().hex[:10]}"

    verdicts: list[dict[str, Any]] = []
    prev_mem = "genesis"
    sev_counts: dict[str, int] = {}
    vec_counts: dict[str, int] = {}
    gate_counts: dict[str, int] = {}
    src_counts: dict[str, int] = {}
    exec_us_list: list[int] = []

    # Run sequentially to preserve exact deterministic mem_chain_sha256 linking
    # (at ~1-2 ms/process, 48 events finish in ~80 ms total). Respect optional
    # max_wall_s so background sweeps never monopolize threads under host I/O pressure.
    for idx, ev in enumerate(candidates, start=1):
        if max_wall_s is not None and idx > 1 and (time.perf_counter() - t0) >= max_wall_s:
            logger.warning(
                "awzeal_microsec sweep %s hit %.1fs wall budget after %d/%d items; committing partial sweep",
                sweep_id,
                max_wall_s,
                len(verdicts),
                len(candidates),
            )
            break
        agent_id = f"sb-{idx:04d}"
        v = invoke_microsec_binary(
            ev["microsec_input"],
            agent_id=agent_id,
            plane="shadowbroker",
            prev_mem_hash=prev_mem,
        )
        prev_mem = str(v.get("mem_chain_sha256") or prev_mem)
        enriched = {
            **v,
            "source_layer": ev["source_layer"],
            "lat": ev["lat"],
            "lng": ev["lng"],
            "geo_precision": ev["geo_precision"],
            "geo_anchor": ev["geo_anchor"],
            "country": ev["country"],
            "title": ev["title"],
            "source_url": ev["source_url"],
        }
        verdicts.append(enriched)
        sev = str(v.get("severity") or "LOW")
        vec = str(v.get("vector") or "unknown")
        gate = str(v.get("gate") or "unknown")
        sl = ev["source_layer"]
        sev_counts[sev] = sev_counts.get(sev, 0) + 1
        vec_counts[vec] = vec_counts.get(vec, 0) + 1
        gate_counts[gate] = gate_counts.get(gate, 0) + 1
        src_counts[sl] = src_counts.get(sl, 0) + 1
        exec_us_list.append(int(v.get("exec_us") or 0))

    wall_ms = round((time.perf_counter() - t0) * 1000.0, 2)
    merkle_root = compute_merkle_root(verdicts)
    mean_exec_us = round(sum(exec_us_list) / len(exec_us_list), 2) if exec_us_list else 0.0
    swept_at = _utc_now_iso()

    signed_payload = {
        "schema": SCHEMA_VERSION,
        "sweep_id": sweep_id,
        "swept_at_utc": swept_at,
        "binary_sha256": bin_info["binary_sha256"],
        "binary_bytes": bin_info["binary_bytes"],
        "total_triaged": len(verdicts),
        "merkle_root": merkle_root,
        "final_mem_chain_sha256": prev_mem,
        "severity_counts": sev_counts,
        "source_counts": src_counts,
    }
    signature = _sign_shadowbroker_payload(signed_payload)

    sweep_record = {
        "schema": SCHEMA_VERSION,
        "sweep_id": sweep_id,
        "swept_at_utc": swept_at,
        "binary": bin_info,
        "total_triaged": len(verdicts),
        "wall_ms": wall_ms,
        "mean_exec_us": mean_exec_us,
        "merkle_root": merkle_root,
        "final_mem_chain_sha256": prev_mem,
        "severity_counts": sev_counts,
        "vector_counts": vec_counts,
        "gate_counts": gate_counts,
        "source_counts": src_counts,
        "signed_payload": signed_payload,
        "signature": signature,
        "verdicts": verdicts,
    }

    global _latest_sweep
    with _state_lock:
        _latest_sweep = sweep_record
        receipts_snap = list(_ingested_receipts)
        prospectors_snap = list(_prospector_deployments)

    with _persist_lock:
        _atomic_write_json(_latest_sweep_file(), sweep_record)
        pin_sync = _sync_pins_locked(sweep_record, receipts_snap, prospectors_snap) if sync_pins else {
            "synced": False,
            "pin_count": 0,
            "layer_id": None,
        }

    sweep_record["pin_sync"] = pin_sync
    return sweep_record


def triage_single_payload(
    payload: dict[str, Any],
    *,
    agent_id: str | None = None,
    plane: str = "shadowbroker",
) -> dict[str, Any]:
    """Run one threat/OSINT payload through the zero-libc ELF and Ed25519-sign the verdict."""
    bin_info = inspect_microsec_binary()
    if not bin_info["available"]:
        raise RuntimeError("awzeal_microsec zero-libc binary is not installed in this runtime")

    aid = _sanitize_meta_token(agent_id or f"sb-live-{uuid.uuid4().hex[:8]}", "sb-live-0001", 48)
    t0 = time.perf_counter()
    verdict = invoke_microsec_binary(payload, agent_id=aid, plane=plane)
    wall_ms = round((time.perf_counter() - t0) * 1000.0, 3)

    signed_payload = {
        "schema": SCHEMA_VERSION,
        "triaged_at_utc": _utc_now_iso(),
        "binary_sha256": bin_info["binary_sha256"],
        "verdict": verdict,
    }
    signature = _sign_shadowbroker_payload(signed_payload)
    return {
        "ok": True,
        "wall_ms": wall_ms,
        "binary": bin_info,
        "verdict": verdict,
        "signed_payload": signed_payload,
        "signature": signature,
    }


def ingest_signed_receipts(
    *,
    awseal: dict[str, Any],
    tier2_patches: dict[str, Any] | None = None,
    tier2_patches_raw: str | None = None,
    source: str = "external",
    source_url: str = "",
    expected_public_key: str | None = None,
    sync_pins: bool = True,
) -> dict[str, Any]:
    """Verify Ed25519 awseal receipt bundle (+ optional Tier-2 patches) and project onto globe."""
    _ensure_loaded()
    raw_files: dict[str, bytes] = {}
    parsed_patches = tier2_patches

    if tier2_patches_raw is not None:
        raw_bytes = tier2_patches_raw.encode("utf-8")
        raw_files["spark_tier2_patches.json"] = raw_bytes
        try:
            parsed_patches = json.loads(tier2_patches_raw)
        except ValueError as exc:
            raise ValueError(f"tier2_patches_raw is not valid JSON: {exc}") from exc

    verification = verify_awseal_document(
        awseal,
        expected_public_key=expected_public_key,
        raw_files=raw_files or None,
    )
    if not verification["ok"]:
        raise ValueError("awseal cryptographic verification failed: " + "; ".join(verification["errors"]))

    ingested_at = _utc_now_iso()
    subject = str(awseal.get("subject") or "awzeal-microsec")
    tree_digest = str(awseal.get("tree_digest") or "")

    # Summarize Tier-2 RED->PATCH->GREEN proof stats cleanly
    t2_summary: dict[str, Any] = {}
    if isinstance(parsed_patches, dict):
        patches_list = parsed_patches.get("patches") or []
        verified_count = sum(1 for p in patches_list if isinstance(p, dict) and p.get("verified"))
        t2_summary = {
            "model": parsed_patches.get("model"),
            "engine": parsed_patches.get("engine"),
            "gguf": parsed_patches.get("gguf"),
            "endpoint": parsed_patches.get("endpoint"),
            "cost_usd": parsed_patches.get("cost_usd"),
            "verification_mode": parsed_patches.get("verification_mode"),
            "patches_attempted": parsed_patches.get("patches_attempted", len(patches_list)),
            "patches_verified": parsed_patches.get("patches_verified", verified_count),
            "mean_patch_s": parsed_patches.get("mean_patch_s"),
            "mean_ttft_ms": parsed_patches.get("mean_ttft_ms"),
            "mean_single_tps": parsed_patches.get("mean_single_tps"),
        }

    bundle_entry = {
        "bundle_id": f"rcpt-{hashlib.sha256(f'{subject}:{tree_digest}'.encode('utf-8')).hexdigest()[:12]}",
        "ingested_at_utc": ingested_at,
        "source": str(source or "external")[:80],
        "source_url": str(source_url or "")[:300],
        "verification": verification,
        "awseal": awseal,
        "tier2_summary": t2_summary,
        "tier2_patches": parsed_patches,
    }

    with _state_lock:
        # Deduplicate by (subject, tree_digest)
        _ingested_receipts[:] = [
            r for r in _ingested_receipts
            if not (
                str((r.get("awseal") or {}).get("subject") or "") == subject
                and str((r.get("awseal") or {}).get("tree_digest") or "") == tree_digest
            )
        ]
        _ingested_receipts.insert(0, bundle_entry)
        del _ingested_receipts[_MAX_RECEIPT_BUNDLES:]
        sweep_snap = _latest_sweep
        receipts_snap = list(_ingested_receipts)
        prospectors_snap = list(_prospector_deployments)

    with _persist_lock:
        _atomic_write_json(_receipts_file(), receipts_snap)
        pin_sync = _sync_pins_locked(sweep_snap, receipts_snap, prospectors_snap) if sync_pins else {
            "synced": False,
            "pin_count": 0,
            "layer_id": None,
        }

    return {
        "ok": True,
        "bundle": bundle_entry,
        "pin_sync": pin_sync,
    }


# ---------------------------------------------------------------------------
# Prospector-Class Global Geo-Targeted Micro-Agents (deploy anywhere on Earth)
# ---------------------------------------------------------------------------

def _haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    r = 6371.0088
    p1 = math.radians(lat1)
    p2 = math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lng2 - lng1)
    a = math.sin(dp / 2.0) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2.0) ** 2
    return 2.0 * r * math.asin(min(1.0, math.sqrt(a)))


def _scan_points_in_radius(
    items: Any,
    lat: float,
    lng: float,
    radius_km: float,
    *,
    lat_key: str = "lat",
    lng_keys: tuple[str, ...] = ("lng", "lon"),
) -> list[tuple[float, dict[str, Any]]]:
    """Fast bounding-box + exact Haversine radius filter over ShadowBroker layers."""
    if not isinstance(items, list) or not items:
        return []
    deg_lat = radius_km / 110.574 + 0.1
    cos_lat = max(0.05, math.cos(math.radians(lat)))
    deg_lng = radius_km / (111.320 * cos_lat) + 0.1
    hits: list[tuple[float, dict[str, Any]]] = []
    for item in items:
        if not isinstance(item, dict):
            continue
        raw_la = item.get(lat_key)
        raw_lo = None
        for lk in lng_keys:
            if item.get(lk) is not None:
                raw_lo = item.get(lk)
                break
        if raw_la is None or raw_lo is None:
            continue
        try:
            la = float(raw_la)
            lo = float(raw_lo)
        except (TypeError, ValueError):
            continue
        if abs(la - lat) > deg_lat:
            continue
        d_lo = abs(lo - lng)
        if d_lo > 180.0:
            d_lo = 360.0 - d_lo
        if d_lo > deg_lng:
            continue
        dist = _haversine_km(lat, lng, la, lo)
        if dist <= radius_km:
            hits.append((dist, item))
    hits.sort(key=lambda pair: pair[0])
    return hits


def deploy_prospector(
    *,
    name: str,
    lat: float,
    lng: float,
    radius_km: float = 150.0,
    mission_profile: str = "full_spectrum",
    max_sub_agents: int = 8,
    sync_pins: bool = True,
) -> dict[str, Any]:
    """Deploy a Prospector-Class zero-libc micro-agent squad to any coordinate on Earth."""
    _ensure_loaded()
    bin_info = inspect_microsec_binary()
    if not bin_info["available"]:
        raise RuntimeError("awzeal_microsec zero-libc binary is not installed in this runtime")

    if not (-90.0 <= float(lat) <= 90.0 and -180.0 <= float(lng) <= 180.0):
        raise ValueError("lat must be in [-90, 90] and lng in [-180, 180]")
    r_km = max(5.0, min(2500.0, float(radius_km)))
    profile = str(mission_profile or "full_spectrum").strip().lower()
    if profile not in PROSPECTOR_PROFILES:
        raise ValueError(f"Unsupported mission_profile {profile!r}; expected one of {sorted(PROSPECTOR_PROFILES)}")
    sub_cap = max(0, min(32, int(max_sub_agents)))

    clean_name = str(name or f"Zone {lat:.2f},{lng:.2f}").strip()[:80]
    slug = _sanitize_meta_token(clean_name.lower().replace(" ", "-"), "zone", 22).strip("-") or "zone"
    deployment_id = f"prsp-{slug}-{hashlib.sha256(f'{slug}:{lat:.3f}:{lng:.3f}'.encode('utf-8')).hexdigest()[:8]}"

    t0 = time.perf_counter()

    # Pull live global ShadowBroker multi-layer snapshot
    snap = get_latest_data_subset_refs(
        "datacenters",
        "power_plants",
        "military_bases",
        "airports",
        "cctv",
        "sigint",
        "commercial_flights",
        "military_flights",
        "ships",
        "satellites",
        "liveuamap",
        "malware_threats",
        "internet_outages",
        "correlations",
        "telegram_osint",
        "news",
        "gdelt",
        "firms_fires",
    )

    dc_hits = _scan_points_in_radius(snap.get("datacenters"), lat, lng, r_km)
    pp_hits = _scan_points_in_radius(snap.get("power_plants"), lat, lng, r_km)
    mil_hits = _scan_points_in_radius(snap.get("military_bases"), lat, lng, r_km)
    air_hits = _scan_points_in_radius(snap.get("airports"), lat, lng, r_km)
    cctv_hits = _scan_points_in_radius(snap.get("cctv"), lat, lng, r_km)
    sig_hits = _scan_points_in_radius(snap.get("sigint"), lat, lng, r_km)
    fl_hits = _scan_points_in_radius(snap.get("commercial_flights"), lat, lng, r_km)
    mfl_hits = _scan_points_in_radius(snap.get("military_flights"), lat, lng, r_km)
    ship_hits = _scan_points_in_radius(snap.get("ships"), lat, lng, r_km)
    sat_hits = _scan_points_in_radius(snap.get("satellites"), lat, lng, r_km)
    liveua_hits = _scan_points_in_radius(snap.get("liveuamap"), lat, lng, r_km)
    outage_hits = _scan_points_in_radius(snap.get("internet_outages"), lat, lng, r_km)
    corr_hits = _scan_points_in_radius(snap.get("correlations"), lat, lng, r_km)
    fire_hits = _scan_points_in_radius(snap.get("firms_fires"), lat, lng, r_km)
    news_hits = _scan_points_in_radius(snap.get("news"), lat, lng, r_km)
    gdelt_hits = _scan_points_in_radius(snap.get("gdelt"), lat, lng, r_km)

    mw_raw = snap.get("malware_threats")
    mw_list = mw_raw.get("threats", []) if isinstance(mw_raw, dict) else []
    mw_hits = _scan_points_in_radius(mw_list, lat, lng, r_km)

    tg_raw = snap.get("telegram_osint")
    tg_list = tg_raw.get("posts", []) if isinstance(tg_raw, dict) else []
    tg_hits = _scan_points_in_radius(tg_list, lat, lng, r_km)

    # Aggregate real power capacity & fuel breakdown
    total_mw = 0.0
    fuel_mix_mw: dict[str, float] = {}
    plants_by_mw: list[tuple[float, float, dict[str, Any]]] = []
    for dist, p in pp_hits:
        try:
            mw = float(p.get("capacity_mw") or 0.0)
        except (TypeError, ValueError):
            mw = 0.0
        if mw > 0:
            total_mw += mw
            fuel = str(p.get("fuel_type") or "Other")
            fuel_mix_mw[fuel] = round(fuel_mix_mw.get(fuel, 0.0) + mw, 1)
        plants_by_mw.append((mw, dist, p))
    plants_by_mw.sort(key=lambda x: x[0], reverse=True)

    # Assemble live in-radius threat/signal payloads for Prospector Sub-Scouts
    sub_targets: list[dict[str, Any]] = []
    for dist, t in mw_hits:
        sub_targets.append({
            "source_layer": "malware_threats",
            "dist_km": round(dist, 1),
            "title": f"Malware C2 {t.get('malware', 'malware')} ({t.get('ip', '')})",
            "payload": {
                "id": str(t.get("id") or "mw"),
                "type": "indicator",
                "severity": "high",
                "title": f"Malware C2 {t.get('malware', '')} ip={t.get('ip', '')}",
                "description": f"Prospector {clean_name} malware C2 botnet ip={t.get('ip', '')} port={t.get('port', 0)}",
                "confidence": 90,
            },
        })
    for dist, o in outage_hits:
        sub_targets.append({
            "source_layer": "internet_outages",
            "dist_km": round(dist, 1),
            "title": f"Internet Outage {o.get('region_name', o.get('region_code', ''))}",
            "payload": {
                "id": f"outage-{o.get('region_code', 'zone')}",
                "type": "observed-data",
                "severity": "high" if int(o.get("severity") or 0) >= 50 else "medium",
                "title": f"Internet outage {o.get('region_name', '')}",
                "description": f"Prospector {clean_name} outage severity={o.get('severity', 0)} probes={o.get('probe_count', 0)}",
                "confidence": 85,
            },
        })
    for dist, c in corr_hits:
        drivers = "; ".join(str(d) for d in (c.get("drivers") or [])[:4])
        sub_targets.append({
            "source_layer": "correlations",
            "dist_km": round(dist, 1),
            "title": f"Correlation {c.get('type', '')}: {drivers[:90]}",
            "payload": {
                "id": f"corr-{c.get('type', 'zone')}",
                "type": "observed-data",
                "severity": str(c.get("severity") or "medium").lower(),
                "title": f"Correlation {c.get('type', '')}",
                "description": f"Prospector {clean_name} correlation {drivers}",
                "confidence": int(c.get("score") or 70),
            },
        })
    for dist, lu in liveua_hits[:4]:
        sub_targets.append({
            "source_layer": "liveuamap",
            "dist_km": round(dist, 1),
            "title": str(lu.get("title") or "LiveUAMap")[:140],
            "payload": {
                "id": f"liveua-{lu.get('id', 'evt')}",
                "type": "observed-data",
                "severity": "high",
                "title": str(lu.get("title") or "")[:140],
                "description": f"Prospector {clean_name} liveuamap {str(lu.get('title') or '')[:300]}",
                "confidence": 85,
            },
        })
    for dist, p in tg_hits[:4]:
        sub_targets.append({
            "source_layer": "telegram_osint",
            "dist_km": round(dist, 1),
            "title": str(p.get("title") or "Telegram OSINT")[:140],
            "payload": {
                "id": f"tg-{p.get('id', 'post')}",
                "type": "observed-data",
                "severity": "medium",
                "title": str(p.get("title") or "")[:140],
                "description": str(p.get("description") or p.get("title") or "")[:320],
                "confidence": 75,
            },
        })
    for dist, n in news_hits[:3]:
        sub_targets.append({
            "source_layer": "news",
            "dist_km": round(dist, 1),
            "title": str(n.get("title") or "OSINT News")[:140],
            "payload": {
                "id": f"news-{hashlib.sha256(str(n.get('title', '')).encode('utf-8')).hexdigest()[:10]}",
                "type": "observed-data",
                "severity": "medium",
                "title": str(n.get("title") or "")[:140],
                "description": str(n.get("summary") or n.get("title") or "")[:320],
                "confidence": 75,
            },
        })

    # Spawn Lead Prospector zero-libc ELF micro-agent over synthesized zone dossier
    threat_signals = len(mw_hits) + len(outage_hits) + len(corr_hits) + len(liveua_hits)
    zone_sev = "critical" if (len(mw_hits) >= 2 or len(liveua_hits) >= 3) else "high" if threat_signals >= 1 else "medium" if (len(mil_hits) >= 3 or len(mfl_hits) >= 2) else "low"
    lead_payload = {
        "advisory_id": deployment_id,
        "type": "observed-data",
        "severity": zone_sev,
        "title": f"Prospector {clean_name} ({profile}) r={int(r_km)}km",
        "description": (
            f"Prospector zone {clean_name} lat={lat:.4f} lng={lng:.4f} radius_km={int(r_km)} "
            f"datacenters={len(dc_hits)} power_plants={len(pp_hits)} total_mw={round(total_mw, 1)} "
            f"military_bases={len(mil_hits)} airports={len(air_hits)} flights={len(fl_hits)} "
            f"mil_flights={len(mfl_hits)} ships={len(ship_hits)} sigint={len(sig_hits)} "
            f"cctv={len(cctv_hits)} malware_c2={len(mw_hits)} outages={len(outage_hits)} "
            f"correlations={len(corr_hits)} liveuamap={len(liveua_hits)}"
        ),
        "confidence": 92,
    }

    squad_verdicts: list[dict[str, Any]] = []
    lead_verdict = invoke_microsec_binary(
        lead_payload,
        agent_id=f"prospector-{slug}-00",
        plane="prospector",
        prev_mem_hash="genesis",
    )
    prev_mem = str(lead_verdict.get("mem_chain_sha256") or "genesis")
    squad_verdicts.append({**lead_verdict, "role": "lead_prospector", "source_layer": "prospector_zone", "dist_km": 0.0})

    for idx, st in enumerate(sub_targets[:sub_cap], start=1):
        sv = invoke_microsec_binary(
            st["payload"],
            agent_id=f"prospector-{slug}-{idx:02d}",
            plane="prospector",
            prev_mem_hash=prev_mem,
        )
        prev_mem = str(sv.get("mem_chain_sha256") or prev_mem)
        squad_verdicts.append({
            **sv,
            "role": "sub_prospector",
            "source_layer": st["source_layer"],
            "dist_km": st["dist_km"],
            "title": st["title"],
        })

    wall_ms = round((time.perf_counter() - t0) * 1000.0, 2)
    merkle_root = compute_merkle_root(squad_verdicts)

    # Transparent, measured Prospector Intelligence Indices (0..100)
    compute_score = min(
        100,
        int(min(55, len(dc_hits) * 1.4) + min(30, total_mw / 400.0) + min(15, len(air_hits) * 2.5)),
    )
    energy_score = min(100, int(min(70, total_mw / 250.0) + min(30, len(pp_hits) * 0.4)))
    max_elf_risk = max((int(v.get("risk_score") or 0) for v in squad_verdicts), default=0)
    threat_score = min(
        100,
        int(
            min(40, len(mw_hits) * 18 + len(liveua_hits) * 12 + len(outage_hits) * 14 + len(corr_hits) * 12)
            + min(25, len(mil_hits) * 4 + len(mfl_hits) * 6 + len(fire_hits) * 0.5)
            + int(max_elf_risk * 0.35)
        ),
    )
    signal_score = min(
        100,
        int(
            min(35, len(fl_hits) * 0.3 + len(ship_hits) * 1.5)
            + min(30, len(sig_hits) * 0.15 + len(cctv_hits) * 0.08)
            + min(20, len(sat_hits) * 4)
            + min(15, (len(tg_hits) + len(news_hits) + len(gdelt_hits)) * 2)
        ),
    )

    if len(mw_hits) >= 1 or (threat_score >= 65 and (len(outage_hits) >= 1 or len(liveua_hits) >= 1)):
        classification = "CONTESTED_INFRA_HOTSPOT" if (len(dc_hits) >= 5 or total_mw >= 2000) else "CYBER_THREAT_CLUSTER"
    elif compute_score >= 60 and len(dc_hits) >= 10:
        classification = "SOVEREIGN_COMPUTE_CORRIDOR"
    elif energy_score >= 65 and total_mw >= 5000:
        classification = "ENERGY_POWERHOUSE_ZONE"
    elif len(ship_hits) >= 15 or len(fl_hits) >= 80:
        classification = "MARITIME_AIR_CHOKEPOINT"
    elif len(sig_hits) >= 40:
        classification = "SIGINT_SENSOR_HUB"
    else:
        classification = "FRONTIER_RECON_ZONE"

    inventory = {
        "datacenters": len(dc_hits),
        "power_plants": len(pp_hits),
        "total_capacity_mw": round(total_mw, 1),
        "fuel_mix_mw": dict(sorted(fuel_mix_mw.items(), key=lambda kv: kv[1], reverse=True)[:6]),
        "military_bases": len(mil_hits),
        "airports": len(air_hits),
        "cctv": len(cctv_hits),
        "sigint": len(sig_hits),
        "active_flights": len(fl_hits),
        "military_flights": len(mfl_hits),
        "ships": len(ship_hits),
        "satellites_overhead": len(sat_hits),
        "malware_c2": len(mw_hits),
        "internet_outages": len(outage_hits),
        "correlations": len(corr_hits),
        "liveuamap": len(liveua_hits),
        "firms_fires": len(fire_hits),
        "osint_signals": len(mw_hits) + len(outage_hits) + len(corr_hits) + len(liveua_hits) + len(tg_hits) + len(news_hits) + len(gdelt_hits),
    }
    highlights = {
        "top_datacenters": [
            {
                "name": str(d.get("name") or ""),
                "company": str(d.get("company") or ""),
                "city": str(d.get("city") or ""),
                "country": str(d.get("country") or ""),
                "dist_km": round(dist, 1),
            }
            for dist, d in dc_hits[:5]
        ],
        "top_power_plants": [
            {
                "name": str(p.get("name") or ""),
                "fuel_type": str(p.get("fuel_type") or ""),
                "capacity_mw": round(mw, 1),
                "country": str(p.get("country") or ""),
                "dist_km": round(dist, 1),
            }
            for mw, dist, p in plants_by_mw[:5]
        ],
        "nearest_military_bases": [
            {
                "name": str(m.get("name") or ""),
                "branch": str(m.get("branch") or ""),
                "country": str(m.get("country") or ""),
                "dist_km": round(dist, 1),
            }
            for dist, m in mil_hits[:3]
        ],
    }
    scores = {
        "compute_opportunity": compute_score,
        "energy_density": energy_score,
        "threat_exposure": threat_score,
        "signal_activity": signal_score,
    }

    deployed_at = _utc_now_iso()
    signed_payload = {
        "schema": SCHEMA_VERSION,
        "agent_class": "prospector",
        "deployment_id": deployment_id,
        "deployed_at_utc": deployed_at,
        "name": clean_name,
        "lat": round(float(lat), 5),
        "lng": round(float(lng), 5),
        "radius_km": r_km,
        "mission_profile": profile,
        "classification": classification,
        "agent_count": len(squad_verdicts),
        "binary_sha256": bin_info["binary_sha256"],
        "merkle_root": merkle_root,
        "final_mem_chain_sha256": prev_mem,
        "inventory": inventory,
        "scores": scores,
    }
    signature = _sign_shadowbroker_payload(signed_payload)

    deployment_record = {
        "deployment_id": deployment_id,
        "agent_class": "prospector",
        "deployed_at_utc": deployed_at,
        "name": clean_name,
        "lat": round(float(lat), 5),
        "lng": round(float(lng), 5),
        "radius_km": r_km,
        "mission_profile": profile,
        "classification": classification,
        "color": _PROSPECTOR_CLASS_COLORS.get(classification, "#22d3ee"),
        "agent_count": len(squad_verdicts),
        "wall_ms": wall_ms,
        "binary": bin_info,
        "merkle_root": merkle_root,
        "final_mem_chain_sha256": prev_mem,
        "inventory": inventory,
        "highlights": highlights,
        "scores": scores,
        "lead_verdict": lead_verdict,
        "squad_verdicts": squad_verdicts,
        "signed_payload": signed_payload,
        "signature": signature,
    }

    with _state_lock:
        _prospector_deployments[:] = [
            d for d in _prospector_deployments
            if d.get("deployment_id") != deployment_id and str(d.get("name") or "").lower() != clean_name.lower()
        ]
        _prospector_deployments.insert(0, deployment_record)
        del _prospector_deployments[_MAX_PROSPECTORS:]
        sweep_snap = _latest_sweep
        receipts_snap = list(_ingested_receipts)
        prospectors_snap = list(_prospector_deployments)

    with _persist_lock:
        _atomic_write_json(_prospectors_file(), prospectors_snap)
        pin_sync = _sync_pins_locked(sweep_snap, receipts_snap, prospectors_snap) if sync_pins else {
            "synced": False,
            "pin_count": 0,
            "layer_id": None,
        }

    return {"ok": True, "deployment": deployment_record, "pin_sync": pin_sync}


def deploy_prospector_batch(
    targets: list[dict[str, Any]],
    *,
    sync_pins: bool = True,
) -> dict[str, Any]:
    """Deploy a global multi-region constellation of Prospector-Class zero-libc micro-agents."""
    if not targets:
        raise ValueError("targets list must not be empty")
    if len(targets) > 24:
        raise ValueError("maximum 24 Prospector targets per constellation batch")

    t0 = time.perf_counter()
    deployed: list[dict[str, Any]] = []
    for target in targets:
        res = deploy_prospector(
            name=str(target.get("name") or "Zone"),
            lat=float(target["lat"]),
            lng=float(target["lng"]),
            radius_km=float(target.get("radius_km", 150.0)),
            mission_profile=str(target.get("mission_profile", "full_spectrum")),
            max_sub_agents=int(target.get("max_sub_agents", 6)),
            sync_pins=False,
        )
        deployed.append(res["deployment"])

    sweep_snap, receipts_snap, prospectors_snap = _snapshot_state_nonblocking()
    with _persist_lock:
        pin_sync = _sync_pins_locked(sweep_snap, receipts_snap, prospectors_snap) if sync_pins else {
            "synced": False,
            "pin_count": 0,
            "layer_id": None,
        }

    total_agents = sum(int(d.get("agent_count") or 0) for d in deployed)
    constellation_merkle = hashlib.sha256(
        "\n".join(f"{d['deployment_id']}:{d['merkle_root']}" for d in deployed).encode("utf-8")
    ).hexdigest()
    return {
        "ok": True,
        "agent_class": "prospector",
        "deployed_zones": len(deployed),
        "total_zero_libc_agents": total_agents,
        "wall_ms": round((time.perf_counter() - t0) * 1000.0, 2),
        "constellation_merkle_root": constellation_merkle,
        "deployments": deployed,
        "pin_sync": pin_sync,
    }


def get_prospector_deployments() -> dict[str, Any]:
    _ensure_loaded()
    _, _, deps = _snapshot_state_nonblocking()
    total_agents = sum(int(d.get("agent_count") or 0) for d in deps)
    return {
        "ok": True,
        "schema": SCHEMA_VERSION,
        "agent_class": "prospector",
        "count": len(deps),
        "total_zero_libc_agents": total_agents,
        "deployments": deps,
    }


def recall_prospector(deployment_id: str) -> dict[str, Any]:
    _ensure_loaded()
    with _state_lock:
        before = len(_prospector_deployments)
        _prospector_deployments[:] = [
            d for d in _prospector_deployments if d.get("deployment_id") != deployment_id
        ]
        removed = before - len(_prospector_deployments)
        sweep_snap = _latest_sweep
        receipts_snap = list(_ingested_receipts)
        prospectors_snap = list(_prospector_deployments)

    if removed:
        with _persist_lock:
            _atomic_write_json(_prospectors_file(), prospectors_snap)
            pin_sync = _sync_pins_locked(sweep_snap, receipts_snap, prospectors_snap)
    else:
        pin_sync = {"synced": False, "pin_count": 0, "layer_id": None}
    return {"ok": removed > 0, "removed": removed, "deployment_id": deployment_id, "pin_sync": pin_sync}


# ---------------------------------------------------------------------------
# Public read-safe views (status, feed, receipts, RFC 7946 GeoJSON)
# ---------------------------------------------------------------------------

def get_microsec_status() -> dict[str, Any]:
    _ensure_loaded()
    bin_info = inspect_microsec_binary()
    signer = _get_shadowbroker_signer()
    sweep, receipts, prospectors = _snapshot_state_nonblocking()

    total_verified_agents = sum(
        int(((r.get("awseal") or {}).get("meta") or {}).get("total_agents") or 0)
        for r in receipts
    )
    total_tier2_verified = sum(
        int((r.get("tier2_summary") or {}).get("patches_verified") or 0)
        for r in receipts
    )

    pin_meta = _pin_sync_meta
    pin_count = int(pin_meta.get("pin_count") or 0)
    layer_id = pin_meta.get("layer_id")
    if layer_id is None:
        try:
            from services import ai_pin_store

            lock = getattr(ai_pin_store, "_lock", None)
            acquired = lock.acquire(blocking=False) if lock is not None else False
            if lock is None or acquired:
                try:
                    layers_src = getattr(ai_pin_store, "_layers", None)
                    if isinstance(layers_src, list):
                        for layer in layers_src:
                            if layer.get("source") == PIN_LAYER_SOURCE or layer.get("name") == PIN_LAYER_NAME:
                                layer_id = layer.get("id")
                                pin_count = int(layer.get("pin_count") or 0)
                                break
                finally:
                    if acquired:
                        lock.release()
        except Exception:
            pass

    return {
        "ok": True,
        "schema": SCHEMA_VERSION,
        "timestamp_utc": _utc_now_iso(),
        "binary": bin_info,
        "signer": {
            "algorithm": signer.algorithm if signer else "unavailable",
            "key_id": signer.key_id if signer else None,
            "public_key_hex": signer.public_key_hex if signer else None,
        },
        "latest_sweep": (
            {
                "sweep_id": sweep["sweep_id"],
                "swept_at_utc": sweep["swept_at_utc"],
                "total_triaged": sweep["total_triaged"],
                "wall_ms": sweep["wall_ms"],
                "mean_exec_us": sweep["mean_exec_us"],
                "merkle_root": sweep["merkle_root"],
                "severity_counts": sweep["severity_counts"],
                "source_counts": sweep["source_counts"],
                "signature": sweep["signature"],
            }
            if sweep
            else None
        ),
        "receipts": {
            "verified_bundles": len(receipts),
            "total_verified_agents": total_verified_agents,
            "tier2_verified_patches": total_tier2_verified,
            "subjects": [str((r.get("awseal") or {}).get("subject") or "") for r in receipts[:10]],
        },
        "prospectors": {
            "active_deployments": len(prospectors),
            "total_zero_libc_agents": sum(int(d.get("agent_count") or 0) for d in prospectors),
            "zones": [
                {
                    "deployment_id": d["deployment_id"],
                    "name": d["name"],
                    "lat": d["lat"],
                    "lng": d["lng"],
                    "radius_km": d["radius_km"],
                    "classification": d["classification"],
                }
                for d in prospectors[:12]
            ],
            "prospectors_path": "/api/microsec/prospectors",
        },
        "globe_pins": {
            "layer_name": PIN_LAYER_NAME,
            "layer_id": layer_id,
            "pin_count": pin_count,
            "pins_geojson_path": "/api/ai/pins/geojson",
            "microsec_geojson_path": "/api/microsec/geojson",
        },
    }


def get_microsec_feed(
    *,
    severity: str = "",
    source_layer: str = "",
    limit: int = 100,
) -> dict[str, Any]:
    _ensure_loaded()
    sweep_ref, receipts, _ = _snapshot_state_nonblocking()
    sweep = dict(sweep_ref) if sweep_ref else None

    if sweep is None:
        return {
            "ok": True,
            "schema": SCHEMA_VERSION,
            "sweep_id": None,
            "swept_at_utc": None,
            "total_triaged": 0,
            "verdicts": [],
            "severity_counts": {},
            "vector_counts": {},
            "source_counts": {},
            "merkle_root": None,
            "signature": None,
            "verified_receipt_bundles": len(receipts),
        }

    verdicts = list(sweep.get("verdicts") or [])
    if severity:
        want_sev = severity.strip().upper()
        verdicts = [v for v in verdicts if str(v.get("severity") or "").upper() == want_sev]
    if source_layer:
        want_src = source_layer.strip().lower()
        verdicts = [v for v in verdicts if str(v.get("source_layer") or "").lower() == want_src]

    verdicts = verdicts[: max(1, min(500, int(limit)))]
    return {
        "ok": True,
        "schema": SCHEMA_VERSION,
        "sweep_id": sweep["sweep_id"],
        "swept_at_utc": sweep["swept_at_utc"],
        "binary": sweep["binary"],
        "total_triaged": sweep["total_triaged"],
        "returned": len(verdicts),
        "wall_ms": sweep["wall_ms"],
        "mean_exec_us": sweep["mean_exec_us"],
        "merkle_root": sweep["merkle_root"],
        "final_mem_chain_sha256": sweep["final_mem_chain_sha256"],
        "severity_counts": sweep["severity_counts"],
        "vector_counts": sweep["vector_counts"],
        "gate_counts": sweep["gate_counts"],
        "source_counts": sweep["source_counts"],
        "signed_payload": sweep["signed_payload"],
        "signature": sweep["signature"],
        "verified_receipt_bundles": len(receipts),
        "verdicts": verdicts,
    }


def get_ingested_receipts() -> dict[str, Any]:
    _ensure_loaded()
    _, receipts, _ = _snapshot_state_nonblocking()
    return {
        "ok": True,
        "schema": SCHEMA_VERSION,
        "count": len(receipts),
        "bundles": receipts,
    }


def build_microsec_geojson(
    *,
    min_score: int = 0,
    include_receipts: bool = True,
) -> dict[str, Any]:
    """Return RFC 7946 GeoJSON FeatureCollection for MapLibre / Swarm100K world map."""
    _ensure_loaded()
    sweep_ref, receipts, prospectors = _snapshot_state_nonblocking()
    sweep = dict(sweep_ref) if sweep_ref else None

    features: list[dict[str, Any]] = []

    for dep in prospectors:
        inv = dep.get("inventory") or {}
        scores = dep.get("scores") or {}
        lead = dep.get("lead_verdict") or {}
        features.append({
            "type": "Feature",
            "id": f"prospector-{dep['deployment_id']}",
            "geometry": {
                "type": "Point",
                "coordinates": [dep["lng"], dep["lat"]],
            },
            "properties": {
                "layer": "awzeal_microsec_prospectors",
                "kind": "prospector_deployment",
                "agent_class": "prospector",
                "deployment_id": dep["deployment_id"],
                "name": dep["name"],
                "radius_km": dep["radius_km"],
                "mission_profile": dep["mission_profile"],
                "classification": dep["classification"],
                "color": dep.get("color", "#22d3ee"),
                "agent_count": dep["agent_count"],
                "lead_did": lead.get("did", ""),
                "lead_proof_sha256": lead.get("proof_sha256", ""),
                "merkle_root": dep["merkle_root"],
                "wall_ms": dep["wall_ms"],
                "datacenters": inv.get("datacenters", 0),
                "power_plants": inv.get("power_plants", 0),
                "total_capacity_mw": inv.get("total_capacity_mw", 0.0),
                "military_bases": inv.get("military_bases", 0),
                "airports": inv.get("airports", 0),
                "active_flights": inv.get("active_flights", 0),
                "ships": inv.get("ships", 0),
                "sigint": inv.get("sigint", 0),
                "osint_signals": inv.get("osint_signals", 0),
                "compute_opportunity": scores.get("compute_opportunity", 0),
                "energy_density": scores.get("energy_density", 0),
                "threat_exposure": scores.get("threat_exposure", 0),
                "signal_activity": scores.get("signal_activity", 0),
                "geo_precision": "exact",
                "deployed_at_utc": dep["deployed_at_utc"],
            },
        })

    if sweep:
        for v in sweep.get("verdicts") or []:
            score = int(v.get("risk_score") or 0)
            if score < min_score:
                continue
            coords = _valid_coord(v.get("lat"), v.get("lng"))
            if not coords:
                continue
            sev = str(v.get("severity") or "LOW").upper()
            features.append({
                "type": "Feature",
                "id": f"microsec-{v.get('agent_id')}-{v.get('artifact_id')}",
                "geometry": {
                    "type": "Point",
                    "coordinates": [coords[1], coords[0]],
                },
                "properties": {
                    "layer": "awzeal_microsec_osint",
                    "kind": "osint_verdict",
                    "agent_id": v.get("agent_id"),
                    "did": v.get("did"),
                    "plane": v.get("plane", "shadowbroker"),
                    "source_layer": v.get("source_layer"),
                    "artifact_id": v.get("artifact_id"),
                    "artifact_type": v.get("artifact_type"),
                    "title": v.get("title"),
                    "risk_score": score,
                    "severity": sev,
                    "color": _SEVERITY_COLORS.get(sev, "#38bdf8"),
                    "vector": v.get("vector"),
                    "gate": v.get("gate"),
                    "mitre": v.get("mitre") or "",
                    "cve": v.get("cve") or "",
                    "owasp": v.get("owasp") or "",
                    "ioc_ip": v.get("ioc_ip") or "",
                    "rule_engine": v.get("rule_engine"),
                    "rule_action": v.get("rule_action"),
                    "exec_us": v.get("exec_us"),
                    "proof_sha256": v.get("proof_sha256"),
                    "mem_chain_sha256": v.get("mem_chain_sha256"),
                    "geo_precision": v.get("geo_precision", "exact"),
                    "geo_anchor": v.get("geo_anchor", ""),
                    "country": v.get("country", ""),
                    "source_url": v.get("source_url", ""),
                },
            })

    if include_receipts:
        for bundle in receipts:
            t2 = bundle.get("tier2_patches") or {}
            patches = t2.get("patches") if isinstance(t2, dict) else []
            awseal_doc = bundle.get("awseal") or {}
            merkle = str((awseal_doc.get("meta") or {}).get("merkle_root") or "")
            for patch in patches or []:
                if not isinstance(patch, dict):
                    continue
                adv_id = str(patch.get("advisory_id") or "AITH-ADV")
                title = str(patch.get("title") or adv_id)
                vector = str(patch.get("vector") or "unknown")
                verified = bool(patch.get("verified"))
                proof = patch.get("live_exploit_proof") or {}
                lat, lng, hub = _advisory_hub_coords(adv_id, title, vector)
                features.append({
                    "type": "Feature",
                    "id": f"receipt-patch-{adv_id}",
                    "geometry": {
                        "type": "Point",
                        "coordinates": [lng, lat],
                    },
                    "properties": {
                        "layer": "awzeal_microsec_patches",
                        "kind": "tier2_verified_patch",
                        "bundle_id": bundle.get("bundle_id"),
                        "subject": awseal_doc.get("subject"),
                        "advisory_id": adv_id,
                        "agent_did": patch.get("agent_did"),
                        "title": title,
                        "vector": vector,
                        "severity": "CRITICAL",
                        "verified_red_patch_green": verified,
                        "color": "#10b981" if verified else "#ef4444",
                        "model": patch.get("model"),
                        "elapsed_s": patch.get("elapsed_s"),
                        "ttft_ms": patch.get("ttft_ms"),
                        "single_tps": patch.get("single_tps"),
                        "before_patch_http": (proof.get("before_patch_exploit") or {}).get("http"),
                        "after_patch_http": (proof.get("after_patch_exploit") or {}).get("http"),
                        "rotated_ip_http": (proof.get("after_patch_rotated_ip_exploit") or {}).get("http"),
                        "benign_http": (proof.get("after_patch_benign") or {}).get("http"),
                        "rule_sha256": proof.get("rule_sha256"),
                        "awseal_merkle_root": merkle,
                        "awseal_public_key": awseal_doc.get("public_key"),
                        "awseal_signature_ok": bool((bundle.get("verification") or {}).get("signature_ok")),
                        "geo_precision": "advisory_hub",
                        "geo_anchor": hub,
                        "source_url": bundle.get("source_url", ""),
                    },
                })

    total_verified_agents = sum(
        int(((r.get("awseal") or {}).get("meta") or {}).get("total_agents") or 0)
        for r in receipts
    )
    total_tier2_verified = sum(
        int((r.get("tier2_summary") or {}).get("patches_verified") or 0)
        for r in receipts
    )

    return {
        "type": "FeatureCollection",
        "schema": SCHEMA_VERSION,
        "generated_at_utc": _utc_now_iso(),
        "binary": inspect_microsec_binary(),
        "sweep": (
            {
                "sweep_id": sweep["sweep_id"],
                "swept_at_utc": sweep["swept_at_utc"],
                "total_triaged": sweep["total_triaged"],
                "wall_ms": sweep["wall_ms"],
                "mean_exec_us": sweep["mean_exec_us"],
                "merkle_root": sweep["merkle_root"],
                "severity_counts": sweep["severity_counts"],
                "vector_counts": sweep["vector_counts"],
                "source_counts": sweep["source_counts"],
                "signature": sweep["signature"],
            }
            if sweep
            else None
        ),
        "receipts_summary": {
            "verified_bundles": len(receipts),
            "total_verified_agents": total_verified_agents,
            "tier2_verified_patches": total_tier2_verified,
        },
        "feature_count": len(features),
        "features": features,
    }


# ---------------------------------------------------------------------------
# Non-blocking background sweeper lifecycle
# ---------------------------------------------------------------------------

def start_microsec_background_sweeper() -> None:
    """Start a low-overhead daemon thread that periodically triages live OSINT."""
    global _sweeper_thread
    interval_s = float(os.environ.get("AWZEAL_MICROSEC_SWEEP_INTERVAL_S", "300") or 0)
    if interval_s <= 0:
        return
    if _sweeper_thread is not None and _sweeper_thread.is_alive():
        return
    _sweeper_stop.clear()

    def _loop() -> None:
        # Pre-warm persisted receipts/prospectors/sweep + binary metadata off the event loop
        try:
            _ensure_loaded()
            inspect_microsec_binary()
        except Exception as exc:
            logger.warning("awzeal_microsec pre-warm failed (non-fatal): %s", exc)
        # Wait briefly for seed_startup_caches() & initial fetchers to populate
        startup_delay = float(os.environ.get("AWZEAL_MICROSEC_STARTUP_DELAY_S", "10") or 0)
        if startup_delay > 0 and _sweeper_stop.wait(startup_delay):
            return
        max_wall_s = float(os.environ.get("AWZEAL_MICROSEC_BG_MAX_WALL_S", "25") or 25.0)
        while not _sweeper_stop.is_set():
            if _sweep_run_lock.acquire(blocking=False):
                try:
                    if resolve_microsec_binary() is not None:
                        res = run_live_osint_sweep(
                            limit=_DEFAULT_SWEEP_LIMIT,
                            sync_pins=True,
                            max_wall_s=max_wall_s,
                        )
                        logger.info(
                            "awzeal_microsec sweep=%s triaged=%d wall=%.1fms mean=%sus merkle=%s",
                            res["sweep_id"],
                            res["total_triaged"],
                            res["wall_ms"],
                            res["mean_exec_us"],
                            str(res["merkle_root"])[:16],
                        )
                except Exception as exc:
                    logger.warning("Background awzeal_microsec sweep failed (non-fatal): %s", exc)
                finally:
                    _sweep_run_lock.release()
            if _sweeper_stop.wait(interval_s):
                break

    _sweeper_thread = threading.Thread(target=_loop, name="awzeal-microsec-sweeper", daemon=True)
    _sweeper_thread.start()


def stop_microsec_background_sweeper() -> None:
    _sweeper_stop.set()
