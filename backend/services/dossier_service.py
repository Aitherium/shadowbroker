"""dossier_service.py — ShadowBroker Multi-Agent Swarm Intelligence Dossier & IMF Package Forge.

Runs parallel OSINT swarm collectors (DNS-over-HTTPS, Verisign/Registrar RDAP, HTTP/TLS banner,
GitHub footprint, Geo-Intel Globe Pin projection, and optional zero-libc awzeal_microsec triage),
seals every package with ShadowBroker's canonical Ed25519 awseal-v1 key + SHA-256 Merkle root,
and manages recipient-scoped Mission Impossible dead-drop capability tokens (view caps, expiry TTL,
auto-burn timers, and real server-side self-destruct shredding).
"""

from __future__ import annotations

import base64
import hashlib
import io
import json
import logging
import os
import re
import secrets
import shutil
import socket
import threading
import time
import zipfile
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import httpx

from services.dossier_renderer import (
    render_imf_briefing_html,
    render_markdown_briefing,
)

logger = logging.getLogger("services.dossier_service")

_LOCK = threading.RLock()
_DOSSIERS_DIR_NAME = "dossiers"
_GLOBE_LAYER_NAME = "IMF Intelligence Dossiers"
_GLOBE_LAYER_COLOR = "#ef4444"
_SAFE_SLUG_RE = re.compile(r"[^A-Za-z0-9._-]+")
_MAX_DOSSIERS = 200


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def _utc_iso(dt: datetime | None = None) -> str:
    return (dt or _utc_now()).strftime("%Y-%m-%dT%H:%M:%SZ")


def _data_root() -> Path:
    env_dir = os.environ.get("SHADOWBROKER_DOSSIERS_DIR", "").strip()
    if env_dir:
        root = Path(env_dir)
    else:
        base = Path(os.environ.get("SHADOWBROKER_DATA_DIR", "/app/data"))
        root = base / _DOSSIERS_DIR_NAME
    root.mkdir(parents=True, exist_ok=True)
    return root


def _index_path() -> Path:
    return _data_root() / "index.json"


def _atomic_write_bytes(path: Path, data: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + f".tmp.{os.getpid()}.{secrets.token_hex(4)}")
    tmp.write_bytes(data)
    os.replace(tmp, path)


def _atomic_write_json(path: Path, obj: Any) -> None:
    raw = json.dumps(obj, indent=2, ensure_ascii=False).encode("utf-8")
    _atomic_write_bytes(path, raw)


def _load_index() -> dict[str, Any]:
    p = _index_path()
    if not p.is_file():
        return {"dossiers": {}, "drops": {}}
    try:
        data = json.loads(p.read_text(encoding="utf-8"))
        if isinstance(data, dict):
            data.setdefault("dossiers", {})
            data.setdefault("drops", {})
            return data
    except Exception as exc:
        logger.warning("Failed to load dossiers index: %s", exc)
    return {"dossiers": {}, "drops": {}}


def _save_index(idx: dict[str, Any]) -> None:
    _atomic_write_json(_index_path(), idx)


def _safe_codename(raw: str) -> str:
    cleaned = _SAFE_SLUG_RE.sub("-", str(raw or "").strip().upper()).strip("-")
    return cleaned[:48] or f"OP-{secrets.token_hex(3).upper()}"


def _sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _compute_merkle_root(hashes: list[str]) -> str:
    if not hashes:
        return hashlib.sha256(b"").hexdigest()
    layer = sorted(hashes)
    while len(layer) > 1:
        nxt: list[str] = []
        for i in range(0, len(layer), 2):
            left = layer[i]
            right = layer[i + 1] if i + 1 < len(layer) else left
            nxt.append(hashlib.sha256(f"{left}:{right}".encode("ascii")).hexdigest())
        layer = nxt
    return layer[0]


def _get_signer() -> Any:
    try:
        from routers.aither_comms import _signer
        return _signer
    except Exception:
        return None


def _sign_package(envelope_payload: dict[str, Any]) -> dict[str, Any]:
    signer = _get_signer()
    if signer is not None and hasattr(signer, "sign_envelope"):
        try:
            return dict(signer.sign_envelope(envelope_payload))
        except Exception as exc:
            logger.warning("ShadowBroker Ed25519 signer unavailable, falling back to sha256: %s", exc)
    canonical = json.dumps(envelope_payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    digest = hashlib.sha256(canonical).hexdigest()
    return {
        "alg": "sha256-unsigned",
        "scheme": "awseal-v1",
        "key_id": "local-fallback",
        "public_key": None,
        "digest": digest,
        "sig": "",
        "verified": False,
    }


# ---------------------------------------------------------------------------
# Multi-Agent Swarm OSINT Collectors (Run Concurrently)
# ---------------------------------------------------------------------------

def _collect_sigint_dns(domain: str) -> dict[str, Any]:
    t0 = time.perf_counter()
    records: dict[str, list[str]] = {}
    errors: list[str] = []
    qtypes = ("A", "AAAA", "MX", "TXT", "NS", "SOA")
    try:
        with httpx.Client(timeout=6.0, follow_redirects=True) as client:
            for qtype in qtypes:
                try:
                    r = client.get(
                        "https://cloudflare-dns.com/dns-query",
                        params={"name": domain, "type": qtype},
                        headers={"Accept": "application/dns-json"},
                    )
                    if r.status_code == 200:
                        ans = r.json().get("Answer") or []
                        vals = [str(a.get("data", "")).strip() for a in ans if a.get("data")]
                        if vals:
                            records[qtype] = vals
                except Exception as exc:
                    errors.append(f"{qtype}: {exc}")
            # Check DMARC
            try:
                r = client.get(
                    "https://cloudflare-dns.com/dns-query",
                    params={"name": f"_dmarc.{domain}", "type": "TXT"},
                    headers={"Accept": "application/dns-json"},
                )
                if r.status_code == 200:
                    ans = r.json().get("Answer") or []
                    vals = [str(a.get("data", "")).strip() for a in ans if a.get("data")]
                    if vals:
                        records["DMARC"] = vals
            except Exception:
                pass
    except Exception as exc:
        errors.append(str(exc))

    # PTR on first A record
    ptr = ""
    if records.get("A"):
        try:
            ptr = socket.gethostbyaddr(records["A"][0])[0]
        except Exception:
            ptr = ""

    dur_ms = int((time.perf_counter() - t0) * 1000)
    return {
        "agent_id": "SIGINT-DNS",
        "role": "Domain DNS / MX / SPF / DMARC / PTR Collector",
        "status": "OK" if records else ("PARTIAL" if errors else "EMPTY"),
        "duration_ms": dur_ms,
        "artifact_count": sum(len(v) for v in records.values()) + (1 if ptr else 0),
        "data": {"domain": domain, "records": records, "ptr": ptr, "errors": errors},
    }


def _collect_sigint_rdap(domain: str) -> dict[str, Any]:
    t0 = time.perf_counter()
    out: dict[str, Any] = {"domain": domain}
    errors: list[str] = []
    tld = domain.rsplit(".", 1)[-1].lower() if "." in domain else "com"
    rdap_base = (
        f"https://rdap.verisign.com/{tld}/v1/domain/{domain}"
        if tld in ("com", "net")
        else f"https://rdap.org/domain/{domain}"
    )
    try:
        with httpx.Client(timeout=8.0, follow_redirects=True) as client:
            r = client.get(rdap_base, headers={"Accept": "application/rdap+json, application/json"})
            if r.status_code == 200:
                d = r.json()
                out["ldhName"] = d.get("ldhName")
                out["status"] = d.get("status") or []
                out["events"] = {
                    ev.get("eventAction"): ev.get("eventDate")
                    for ev in (d.get("events") or [])
                    if ev.get("eventAction")
                }
                out["nameservers"] = [n.get("ldhName") for n in (d.get("nameservers") or []) if n.get("ldhName")]
                # Follow related registrar RDAP link for registrant kind/country/region
                related_href = ""
                for lk in d.get("links") or []:
                    if lk.get("rel") == "related" and lk.get("href"):
                        related_href = str(lk["href"])
                        break
                if related_href:
                    try:
                        r2 = client.get(related_href, headers={"Accept": "application/rdap+json, application/json"})
                        if r2.status_code == 200:
                            d2 = r2.json()
                            for ent in d2.get("entities") or []:
                                roles = ent.get("roles") or []
                                if "registrant" in roles:
                                    vc = (ent.get("vcardArray") or [None, []])[1]
                                    reg_info: dict[str, Any] = {}
                                    for item in vc:
                                        if not isinstance(item, list) or len(item) < 4:
                                            continue
                                        k, params, val = item[0], item[1], item[3]
                                        if k == "kind":
                                            reg_info["kind"] = val
                                        elif k == "adr":
                                            reg_info["country"] = (params or {}).get("cc") if isinstance(params, dict) else ""
                                            if isinstance(val, list):
                                                non_empty = [str(x).strip() for x in val if str(x).strip()]
                                                if non_empty:
                                                    reg_info["region"] = ", ".join(non_empty)
                                    out["registrant"] = reg_info
                    except Exception as exc:
                        errors.append(f"registrar_rdap: {exc}")
            else:
                errors.append(f"HTTP {r.status_code}")
    except Exception as exc:
        errors.append(str(exc))

    dur_ms = int((time.perf_counter() - t0) * 1000)
    out["errors"] = errors
    return {
        "agent_id": "SIGINT-RDAP",
        "role": "Registry & Registrar RDAP Attribution Collector",
        "status": "OK" if out.get("events") else "PARTIAL",
        "duration_ms": dur_ms,
        "artifact_count": len(out.get("events") or {}) + (1 if out.get("registrant") else 0),
        "data": out,
    }


def _collect_sigint_http(domain: str) -> dict[str, Any]:
    t0 = time.perf_counter()
    res: dict[str, Any] = {"domain": domain}
    with httpx.Client(timeout=7.0, follow_redirects=True, verify=True) as client:
        for scheme in ("http", "https"):
            url = f"{scheme}://{domain}/"
            try:
                r = client.get(url, headers={"User-Agent": "ShadowBroker-IMF-Collector/1.0"})
                raw_text = re.sub(r"<style.*?</style>|<script.*?</script>", "", r.text, flags=re.S | re.I)
                plain = re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", raw_text)).strip()
                res[scheme] = {
                    "status_code": r.status_code,
                    "final_url": str(r.url),
                    "server": r.headers.get("server", ""),
                    "content_type": r.headers.get("content-type", ""),
                    "content_length": len(r.content),
                    "text_excerpt": plain[:320],
                    "looks_parked": any(
                        m in plain.lower()
                        for m in ("questo dominio", "already taken", "domain is parked", "buy this domain", "aruba.it")
                    ),
                }
            except Exception as exc:
                res[scheme] = {"error": f"{type(exc).__name__}: {str(exc)[:180]}"}
    dur_ms = int((time.perf_counter() - t0) * 1000)
    ok_any = isinstance(res.get("http"), dict) and "status_code" in res["http"]
    return {
        "agent_id": "SIGINT-HTTP",
        "role": "Live HTTP/HTTPS Banner & Parking Detector",
        "status": "OK" if ok_any else "PARTIAL",
        "duration_ms": dur_ms,
        "artifact_count": sum(1 for s in ("http", "https") if s in res),
        "data": res,
    }


def _collect_humint_github(handle: str = "", org: str = "") -> dict[str, Any]:
    t0 = time.perf_counter()
    out: dict[str, Any] = {}
    headers = {"Accept": "application/vnd.github+json", "User-Agent": "ShadowBroker-IMF-Collector/1.0"}
    with httpx.Client(timeout=7.0, follow_redirects=True) as client:
        if handle:
            try:
                r = client.get(f"https://api.github.com/users/{handle}", headers=headers)
                if r.status_code == 200:
                    u = r.json()
                    out["user"] = {
                        "login": u.get("login"),
                        "html_url": u.get("html_url"),
                        "name": u.get("name"),
                        "company": u.get("company"),
                        "location": u.get("location"),
                        "public_repos": u.get("public_repos"),
                        "followers": u.get("followers"),
                        "following": u.get("following"),
                        "created_at": u.get("created_at"),
                        "updated_at": u.get("updated_at"),
                    }
                else:
                    out["user_status"] = r.status_code
                ev = client.get(f"https://api.github.com/users/{handle}/events/public", headers=headers)
                if ev.status_code == 200:
                    out["public_events_count"] = len(ev.json() or [])
            except Exception as exc:
                out["user_error"] = str(exc)
        if org:
            try:
                r = client.get(f"https://api.github.com/orgs/{org}/repos?per_page=15&sort=updated", headers=headers)
                if r.status_code == 200:
                    out["org_repos"] = [
                        {
                            "name": rp.get("name"),
                            "full_name": rp.get("full_name"),
                            "description": (rp.get("description") or "")[:140],
                            "stars": rp.get("stargazers_count", 0),
                            "updated_at": rp.get("updated_at"),
                        }
                        for rp in (r.json() or [])
                    ]
            except Exception as exc:
                out["org_error"] = str(exc)
    dur_ms = int((time.perf_counter() - t0) * 1000)
    return {
        "agent_id": "HUMINT-GITHUB",
        "role": "GitHub Identity, Repo & Engineering Footprint Collector",
        "status": "OK" if out else "SKIPPED",
        "duration_ms": dur_ms,
        "artifact_count": (1 if out.get("user") else 0) + len(out.get("org_repos") or []),
        "data": out,
    }


def _collect_microsec_proof(codename: str, target_summary: dict[str, Any]) -> dict[str, Any]:
    t0 = time.perf_counter()
    try:
        from services.microsec_swarm import triage_single_payload
        res = triage_single_payload(
            {
                "event_type": "imf_dossier_intel",
                "codename": codename,
                "target": target_summary,
            },
            agent_id="imf-dossier",
            plane="shadowbroker",
        )
        dur_ms = int((time.perf_counter() - t0) * 1000)
        return {
            "agent_id": "MICROSEC-ELF",
            "role": "Zero-Libc awzeal_microsec Triage & Proof Attestation",
            "status": "OK",
            "duration_ms": dur_ms,
            "artifact_count": 1,
            "data": {
                "score": res.get("score"),
                "severity": res.get("severity"),
                "proof_sha256": res.get("proof_sha256"),
                "exec_us": res.get("exec_us"),
            },
        }
    except Exception as exc:
        dur_ms = int((time.perf_counter() - t0) * 1000)
        return {
            "agent_id": "MICROSEC-ELF",
            "role": "Zero-Libc awzeal_microsec Triage & Proof Attestation",
            "status": "SKIPPED",
            "duration_ms": dur_ms,
            "artifact_count": 0,
            "data": {"note": str(exc)[:160]},
        }


def _sync_globe_pins(idx: dict[str, Any]) -> dict[str, Any]:
    """Project all active dossiers' geo_targets onto ShadowBroker's live AI Intel globe layer."""
    try:
        from services import ai_pin_store
        layers = ai_pin_store.get_layers()
        layer = next((l for l in layers if l.get("name") == _GLOBE_LAYER_NAME), None)
        if layer is None:
            layer = ai_pin_store.create_layer(
                name=_GLOBE_LAYER_NAME,
                description="ShadowBroker IMF Intelligence Dossier targets & attribution coordinates",
                source="shadowbroker.dossiers",
                color=_GLOBE_LAYER_COLOR,
            )
        layer_id = layer["id"]
        pins: list[dict[str, Any]] = []
        for did, meta in (idx.get("dossiers") or {}).items():
            if meta.get("shredded"):
                continue
            for gt in meta.get("geo_targets") or []:
                try:
                    lat = float(gt.get("lat"))
                    lng = float(gt.get("lng"))
                except (TypeError, ValueError):
                    continue
                pins.append({
                    "lat": lat,
                    "lng": lng,
                    "label": f"[{meta.get('codename', did)}] {gt.get('label', 'Target')}",
                    "category": "intel",
                    "color": str(gt.get("color") or _GLOBE_LAYER_COLOR),
                    "description": (
                        f"{meta.get('title', '')} | Verdict: {meta.get('verdict', 'CONDITIONAL')} "
                        f"({meta.get('confidence', 0)}%) — {gt.get('note', '')}"
                    )[:1800],
                    "source": "shadowbroker.imf_dossier",
                    "confidence": max(0.1, min(1.0, float(meta.get("confidence", 80)) / 100.0)),
                    "metadata": {
                        "dossier_id": did,
                        "codename": meta.get("codename"),
                        "verdict": meta.get("verdict"),
                        "classification": meta.get("classification"),
                    },
                })
        count = ai_pin_store.replace_layer_pins(layer_id, pins)
        return {"synced": True, "layer_id": layer_id, "pin_count": count}
    except Exception as exc:
        logger.warning("Globe pin sync skipped: %s", exc)
        return {"synced": False, "error": str(exc)}


# ---------------------------------------------------------------------------
# Dossier Compilation, Cryptographic Sealing, Package Zipping & Dead Drops
# ---------------------------------------------------------------------------

def compile_and_seal_dossier(
    *,
    codename: str,
    title: str,
    subtitle: str = "Tactical Counter-Intelligence & Qualification Package",
    classification: str = "EYES ONLY // SHADOWBROKER IMF",
    recipients: list[str] | None = None,
    verdict: str = "CONDITIONAL",
    confidence: int = 80,
    mission_directive: str = "",
    executive_summary: str = "",
    target: dict[str, Any] | None = None,
    geo_targets: list[dict[str, Any]] | None = None,
    findings: list[dict[str, Any]] | None = None,
    competitors: list[dict[str, Any]] | None = None,
    scorecard: list[dict[str, Any]] | None = None,
    hard_gates: list[str] | None = None,
    comms: list[dict[str, Any]] | None = None,
    epistemic: dict[str, Any] | None = None,
    swarm_trace: list[dict[str, Any]] | None = None,
    raw_receipts: dict[str, Any] | None = None,
    voice_script: str = "",
    voice_model: str = "chatterbox:aither",
    audio_base64: str = "",
    audio_format: str = "mp3",
    run_live_collectors: bool = True,
    sync_globe: bool = True,
    public_base_url: str = "https://shadowbroker.aitherium.com",
    default_drop_recipient: str = "",
    default_max_views: int = 0,
    default_ttl_hours: int = 168,
    default_auto_burn_seconds: int = 0,
) -> dict[str, Any]:
    """Run optional live OSINT swarm collectors, compile all IMF package artifacts,
    Ed25519-seal the manifest, sync ShadowBroker globe pins, and mint an initial dead-drop link."""
    t_start = time.perf_counter()
    safe_code = _safe_codename(codename)
    dossier_id = f"dos_{_utc_now().strftime('%Y%m%d_%H%M%S')}_{secrets.token_hex(4)}"
    created_at = _utc_iso()
    target_dict = dict(target or {})
    findings_list = list(findings or [])
    swarm_list = list(swarm_trace or [])
    receipts_dict = dict(raw_receipts or {})

    # Optional real concurrent OSINT swarm collection
    if run_live_collectors:
        domain = str(target_dict.get("domain") or "").strip().lower()
        gh_handle = str(target_dict.get("github") or "").strip().lstrip("@")
        gh_org = str(target_dict.get("github_org") or "").strip().lstrip("@")
        futures = {}
        with ThreadPoolExecutor(max_workers=5) as pool:
            if domain:
                futures[pool.submit(_collect_sigint_dns, domain)] = "dns"
                futures[pool.submit(_collect_sigint_rdap, domain)] = "rdap"
                futures[pool.submit(_collect_sigint_http, domain)] = "http"
            if gh_handle or gh_org:
                futures[pool.submit(_collect_humint_github, gh_handle, gh_org)] = "github"
            futures[pool.submit(_collect_microsec_proof, safe_code, target_dict)] = "microsec"

            for fut in as_completed(futures):
                key = futures[fut]
                try:
                    res = fut.result()
                except Exception as exc:
                    res = {
                        "agent_id": f"COLLECTOR-{key.upper()}",
                        "role": f"Live {key} collector",
                        "status": "ERROR",
                        "duration_ms": 0,
                        "artifact_count": 0,
                        "data": {"error": str(exc)},
                    }
                swarm_list.append({
                    "agent_id": res["agent_id"],
                    "role": res["role"],
                    "status": res["status"],
                    "duration_ms": res["duration_ms"],
                    "artifact_count": res["artifact_count"],
                })
                receipts_dict[key] = res.get("data")

        # Auto-generate findings if caller did not supply custom curated findings
        if not findings_list:
            if receipts_dict.get("rdap"):
                rd = receipts_dict["rdap"]
                ev = rd.get("events") or {}
                reg = rd.get("registrant") or {}
                findings_list.append({
                    "source": "SIGINT-RDAP",
                    "trust": "VERIFIED LIVE",
                    "title": f"RDAP Attribution for {domain}",
                    "summary": (
                        f"Registered {ev.get('registration', 'unknown')}, expires {ev.get('expiration', 'unknown')}. "
                        f"Registrant kind={reg.get('kind', 'unknown')}, country={reg.get('country', 'unknown')}, "
                        f"region={reg.get('region', 'unknown')}."
                    ),
                    "redacted_value": f"kind={reg.get('kind', 'N/A')} | cc={reg.get('country', 'N/A')} | region={reg.get('region', 'N/A')}",
                    "raw_evidence": rd,
                })
            if receipts_dict.get("dns"):
                dn = receipts_dict["dns"]
                recs = dn.get("records") or {}
                findings_list.append({
                    "source": "SIGINT-DNS",
                    "trust": "VERIFIED LIVE",
                    "title": f"DNS / Mail Posture for {domain}",
                    "summary": (
                        f"A={recs.get('A', [])}, MX={recs.get('MX', [])}, TXT={recs.get('TXT', [])}, "
                        f"PTR={dn.get('ptr') or 'none'}."
                    ),
                    "redacted_value": f"MX={','.join(recs.get('MX', [])) or 'NONE'} | PTR={dn.get('ptr') or 'NONE'}",
                    "raw_evidence": dn,
                })
            if receipts_dict.get("http"):
                ht = receipts_dict["http"]
                h_http = ht.get("http") or {}
                h_https = ht.get("https") or {}
                findings_list.append({
                    "source": "SIGINT-HTTP",
                    "trust": "VERIFIED LIVE",
                    "title": f"Web & TLS Presence for {domain}",
                    "summary": (
                        f"HTTP status={h_http.get('status_code', h_http.get('error'))}, "
                        f"parked={h_http.get('looks_parked')}; "
                        f"HTTPS={h_https.get('status_code', h_https.get('error'))}."
                    ),
                    "redacted_value": h_http.get("text_excerpt") or str(h_https.get("error") or ""),
                    "raw_evidence": ht,
                })
            if receipts_dict.get("github"):
                gh = receipts_dict["github"]
                u = gh.get("user") or {}
                findings_list.append({
                    "source": "HUMINT-GITHUB",
                    "trust": "VERIFIED LIVE",
                    "title": f"GitHub Footprint ({u.get('login') or gh_handle or gh_org})",
                    "summary": (
                        f"Public repos: {u.get('public_repos', 'N/A')}, followers: {u.get('followers', 'N/A')}, "
                        f"public events: {gh.get('public_events_count', 0)}, updated: {u.get('updated_at', 'N/A')}."
                    ),
                    "redacted_value": f"repos={u.get('public_repos', 'N/A')} | events={gh.get('public_events_count', 0)}",
                    "raw_evidence": gh,
                })

    # Add synthesis + voice swarm trace markers
    if audio_base64:
        swarm_list.append({
            "agent_id": "IMF-VOICE-TAPE",
            "role": f"Spoken Briefing Tape ({voice_model})",
            "status": "OK",
            "duration_ms": 0,
            "artifact_count": 1,
        })

    # Decode optional voice tape
    audio_bytes: bytes = b""
    audio_mime = "audio/mpeg" if audio_format.lower() == "mp3" else f"audio/{audio_format.lower()}"
    if audio_base64:
        try:
            raw_b64 = audio_base64.split(",", 1)[1] if "," in audio_base64 else audio_base64
            audio_bytes = base64.b64decode(raw_b64)
        except Exception as exc:
            logger.warning("Ignoring malformed audio_base64: %s", exc)
            audio_bytes = b""

    dossier_dir = _data_root() / dossier_id
    dossier_dir.mkdir(parents=True, exist_ok=True)

    dossier_doc: dict[str, Any] = {
        "dossier_id": dossier_id,
        "codename": safe_code,
        "title": title,
        "subtitle": subtitle,
        "classification": classification,
        "created_at": created_at,
        "recipients": list(recipients or ["Operators"]),
        "verdict": str(verdict or "CONDITIONAL").upper(),
        "confidence": max(0, min(100, int(confidence))),
        "mission_directive": mission_directive or executive_summary[:260],
        "executive_summary": executive_summary,
        "target": target_dict,
        "geo_targets": list(geo_targets or []),
        "findings": findings_list,
        "competitors": list(competitors or []),
        "scorecard": list(scorecard or []),
        "hard_gates": list(hard_gates or []),
        "comms": list(comms or []),
        "epistemic": dict(epistemic or {}),
        "swarm_trace": swarm_list,
        "raw_receipts": receipts_dict,
        "voice_script": voice_script or mission_directive,
        "voice_model": voice_model,
        "has_audio": bool(audio_bytes),
        "audio_format": audio_format.lower() if audio_bytes else "",
        "audio_bytes_len": len(audio_bytes),
        "wall_ms": int((time.perf_counter() - t_start) * 1000),
    }

    # Build core files first so we can hash & Ed25519-seal them deterministically
    md_bytes = render_markdown_briefing(dossier_doc).encode("utf-8")
    core_json_bytes = json.dumps(dossier_doc, indent=2, ensure_ascii=False).encode("utf-8")

    file_entries: list[tuple[str, bytes]] = [
        ("dossier.json", core_json_bytes),
        ("BRIEFING.md", md_bytes),
    ]
    if audio_bytes:
        tape_name = f"briefing_tape.{audio_format.lower()}"
        file_entries.append((tape_name, audio_bytes))

    manifest_list = [
        {"path": name, "bytes": len(content), "sha256": _sha256_bytes(content)}
        for name, content in file_entries
    ]
    merkle_root = _compute_merkle_root([m["sha256"] for m in manifest_list])
    seal_payload = {
        "dossier_id": dossier_id,
        "codename": safe_code,
        "created_at": created_at,
        "classification": classification,
        "merkle_root": merkle_root,
        "files": manifest_list,
    }
    awseal = _sign_package(seal_payload)

    dossier_doc["merkle_root"] = merkle_root
    dossier_doc["manifest"] = manifest_list
    dossier_doc["awseal"] = awseal

    # Re-render Markdown with final seal metadata included
    md_final_bytes = render_markdown_briefing(dossier_doc).encode("utf-8")
    awseal_doc = {"payload": seal_payload, "signature": awseal}
    awseal_bytes = json.dumps(awseal_doc, indent=2, ensure_ascii=False).encode("utf-8")
    manifest_txt = "".join(f"{m['sha256']}  {m['path']}\n" for m in manifest_list).encode("utf-8")
    verify_txt = (
        f"SHADOWBROKER IMF DOSSIER PACKAGE — CRYPTOGRAPHIC VERIFICATION\n"
        f"=============================================================\n"
        f"Codename      : {safe_code}\n"
        f"Dossier ID    : {dossier_id}\n"
        f"Sealed UTC    : {created_at}\n"
        f"Scheme / Alg  : {awseal.get('scheme')} / {awseal.get('alg')}\n"
        f"Key ID        : {awseal.get('key_id')}\n"
        f"Public Key    : {awseal.get('public_key')}\n"
        f"Merkle Root   : {merkle_root}\n"
        f"Signature Hex : {awseal.get('sig')}\n\n"
        f"Quick checksum check:\n"
        f"  sha256sum -c MANIFEST.sha256\n\n"
        f"Open offline Mission Impossible interactive dossier:\n"
        f"  Open briefing.html in any modern browser (100% self-contained, zero internet required).\n"
    ).encode("utf-8")

    embedded_data_uri = ""
    if audio_bytes:
        embedded_data_uri = f"data:{audio_mime};base64,{base64.b64encode(audio_bytes).decode('ascii')}"

    offline_html = render_imf_briefing_html(
        dossier_doc,
        drop_meta={"recipient": ", ".join(dossier_doc["recipients"]), "views": 0, "max_views": 0},
        embedded_audio_data_uri=embedded_data_uri,
        globe_url=f"{public_base_url.rstrip('/')}/",
        offline_mode=True,
    ).encode("utf-8")

    # Persist artifacts to disk
    _atomic_write_bytes(dossier_dir / "dossier.json", json.dumps(dossier_doc, indent=2, ensure_ascii=False).encode("utf-8"))
    _atomic_write_bytes(dossier_dir / "dossier_sealed_core.json", core_json_bytes)
    _atomic_write_bytes(dossier_dir / "BRIEFING.md", md_final_bytes)
    _atomic_write_bytes(dossier_dir / "BRIEFING_SEALED.md", md_bytes)
    _atomic_write_bytes(dossier_dir / "MANIFEST.sha256", manifest_txt)
    _atomic_write_bytes(dossier_dir / "awseal.json", awseal_bytes)
    _atomic_write_bytes(dossier_dir / "VERIFY.txt", verify_txt)
    _atomic_write_bytes(dossier_dir / "briefing_offline.html", offline_html)
    if audio_bytes:
        _atomic_write_bytes(dossier_dir / f"briefing_tape.{audio_format.lower()}", audio_bytes)

    # Assemble downloadable IMF .zip package
    zip_name = f"{safe_code}-IMF-PACKAGE.zip"
    zip_buf = io.BytesIO()
    with zipfile.ZipFile(zip_buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("briefing.html", offline_html)
        zf.writestr("BRIEFING.md", md_bytes)
        zf.writestr("dossier.json", core_json_bytes)
        zf.writestr("MANIFEST.sha256", manifest_txt)
        zf.writestr("awseal.json", awseal_bytes)
        zf.writestr("VERIFY.txt", verify_txt)
        if audio_bytes:
            zf.writestr(f"briefing_tape.{audio_format.lower()}", audio_bytes)
    zip_bytes = zip_buf.getvalue()
    _atomic_write_bytes(dossier_dir / zip_name, zip_bytes)

    # Register in index + sync globe pins + mint initial drop link
    with _LOCK:
        idx = _load_index()
        idx["dossiers"][dossier_id] = {
            "dossier_id": dossier_id,
            "codename": safe_code,
            "title": title,
            "classification": classification,
            "verdict": dossier_doc["verdict"],
            "confidence": dossier_doc["confidence"],
            "recipients": dossier_doc["recipients"],
            "created_at": created_at,
            "merkle_root": merkle_root,
            "key_id": awseal.get("key_id"),
            "has_audio": bool(audio_bytes),
            "audio_format": dossier_doc["audio_format"],
            "zip_name": zip_name,
            "zip_bytes": len(zip_bytes),
            "geo_targets": dossier_doc["geo_targets"],
            "shredded": False,
        }
        # Trim oldest if exceeding cap
        if len(idx["dossiers"]) > _MAX_DOSSIERS:
            oldest = sorted(idx["dossiers"].keys())[:-_MAX_DOSSIERS]
            for oid in oldest:
                idx["dossiers"].pop(oid, None)
        _save_index(idx)
        globe_sync = _sync_globe_pins(idx) if sync_globe else {"synced": False}

    initial_drop = mint_drop_link(
        dossier_id=dossier_id,
        recipient=default_drop_recipient or ", ".join(dossier_doc["recipients"]),
        max_views=default_max_views,
        ttl_hours=default_ttl_hours,
        auto_burn_seconds=default_auto_burn_seconds,
        public_base_url=public_base_url,
    )

    return {
        "ok": True,
        "dossier_id": dossier_id,
        "codename": safe_code,
        "title": title,
        "verdict": dossier_doc["verdict"],
        "confidence": dossier_doc["confidence"],
        "created_at": created_at,
        "merkle_root": merkle_root,
        "awseal": awseal,
        "has_audio": bool(audio_bytes),
        "zip_name": zip_name,
        "zip_bytes": len(zip_bytes),
        "swarm_collectors": len(swarm_list),
        "findings_count": len(findings_list),
        "globe_sync": globe_sync,
        "drop": initial_drop,
    }


def mint_drop_link(
    *,
    dossier_id: str,
    recipient: str = "Cleared Operator",
    max_views: int = 0,
    ttl_hours: int = 168,
    auto_burn_seconds: int = 0,
    public_base_url: str = "https://shadowbroker.aitherium.com",
) -> dict[str, Any]:
    """Mint a recipient-scoped 256-bit capability dead-drop token for a sealed dossier."""
    with _LOCK:
        idx = _load_index()
        meta = idx["dossiers"].get(dossier_id)
        if not meta or meta.get("shredded"):
            raise KeyError(f"Dossier {dossier_id!r} not found or shredded")
        token = secrets.token_urlsafe(32)
        now = _utc_now()
        expires_at = _utc_iso(now + timedelta(hours=max(1, int(ttl_hours)))) if ttl_hours > 0 else ""
        drop_rec = {
            "token": token,
            "dossier_id": dossier_id,
            "codename": meta["codename"],
            "recipient": recipient.strip() or "Cleared Operator",
            "created_at": _utc_iso(now),
            "expires_at": expires_at,
            "max_views": max(0, int(max_views)),
            "views": 0,
            "auto_burn_seconds": max(0, int(auto_burn_seconds)),
            "burned": False,
            "burned_at": "",
            "burn_reason": "",
            "burn_receipt_sha256": "",
        }
        idx["drops"][token] = drop_rec
        _save_index(idx)

    base = public_base_url.rstrip("/")
    return {
        "token": token,
        "dossier_id": dossier_id,
        "codename": meta["codename"],
        "recipient": drop_rec["recipient"],
        "max_views": drop_rec["max_views"],
        "ttl_hours": ttl_hours,
        "expires_at": expires_at,
        "auto_burn_seconds": drop_rec["auto_burn_seconds"],
        "briefing_url": f"{base}/api/dossiers/drop/{token}",
        "package_zip_url": f"{base}/api/dossiers/drop/{token}/package.zip",
        "markdown_url": f"{base}/api/dossiers/drop/{token}/markdown",
        "seal_url": f"{base}/api/dossiers/drop/{token}/seal",
        "audio_url": f"{base}/api/dossiers/drop/{token}/audio",
    }


def _check_drop_active(drop_rec: dict[str, Any]) -> tuple[bool, str]:
    if drop_rec.get("burned"):
        return False, drop_rec.get("burn_reason") or "SELF-DESTRUCT EXECUTED"
    exp = drop_rec.get("expires_at") or ""
    if exp:
        try:
            exp_dt = datetime.strptime(exp, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)
            if _utc_now() > exp_dt:
                return False, "DEAD-DROP TTL EXPIRED"
        except ValueError:
            pass
    max_v = int(drop_rec.get("max_views") or 0)
    if max_v > 0 and int(drop_rec.get("views") or 0) >= max_v:
        return False, "MAX VIEW QUOTA EXHAUSTED — AUTO-BURNED"
    return True, "ACTIVE"


def access_drop_briefing(token: str, *, increment_view: bool = True) -> dict[str, Any]:
    """Resolve a dead-drop capability token, enforcing view limits, expiry, and burn state."""
    with _LOCK:
        idx = _load_index()
        drop_rec = idx["drops"].get(token)
        if not drop_rec:
            return {"status": "not_found"}
        did = drop_rec["dossier_id"]
        meta = idx["dossiers"].get(did)
        if not meta or meta.get("shredded"):
            return {
                "status": "burned",
                "codename": drop_rec.get("codename", "CLASSIFIED"),
                "reason": "DOSSIER SHREDDED BY OPERATOR",
                "burned_at": drop_rec.get("burned_at") or _utc_iso(),
                "burn_receipt": drop_rec.get("burn_receipt_sha256") or "",
            }
        active, reason = _check_drop_active(drop_rec)
        if not active:
            if not drop_rec.get("burned"):
                drop_rec["burned"] = True
                drop_rec["burned_at"] = _utc_iso()
                drop_rec["burn_reason"] = reason
                drop_rec["burn_receipt_sha256"] = _sha256_bytes(f"burn:{token}:{reason}:{drop_rec['burned_at']}".encode())
                _save_index(idx)
            return {
                "status": "burned",
                "codename": drop_rec.get("codename", "CLASSIFIED"),
                "reason": reason,
                "burned_at": drop_rec.get("burned_at") or "",
                "burn_receipt": drop_rec.get("burn_receipt_sha256") or "",
            }
        if increment_view:
            drop_rec["views"] = int(drop_rec.get("views") or 0) + 1
            _save_index(idx)
        drop_snapshot = dict(drop_rec)
        meta_snapshot = dict(meta)

    dossier_dir = _data_root() / did
    doc_path = dossier_dir / "dossier.json"
    if not doc_path.is_file():
        return {"status": "not_found"}
    dossier_doc = json.loads(doc_path.read_text(encoding="utf-8"))
    return {
        "status": "ok",
        "dossier": dossier_doc,
        "meta": meta_snapshot,
        "drop": drop_snapshot,
        "dir": dossier_dir,
    }


def burn_drop_token(token: str, reason: str = "RECIPIENT SELF-DESTRUCT EXECUTED") -> dict[str, Any]:
    """Permanently shred a single dead-drop token on the server."""
    with _LOCK:
        idx = _load_index()
        drop_rec = idx["drops"].get(token)
        if not drop_rec:
            return {"ok": False, "error": "drop_not_found"}
        now_iso = _utc_iso()
        receipt = _sha256_bytes(f"burn:{token}:{reason}:{now_iso}".encode())
        drop_rec["burned"] = True
        drop_rec["burned_at"] = now_iso
        drop_rec["burn_reason"] = reason
        drop_rec["burn_receipt_sha256"] = receipt
        _save_index(idx)
        return {
            "ok": True,
            "burned": True,
            "codename": drop_rec.get("codename"),
            "dossier_id": drop_rec.get("dossier_id"),
            "burned_at": now_iso,
            "reason": reason,
            "burn_receipt_sha256": receipt,
        }


def shred_dossier(dossier_id: str) -> dict[str, Any]:
    """Operator permanent shred of a dossier, its artifacts on disk, and all drop tokens."""
    with _LOCK:
        idx = _load_index()
        meta = idx["dossiers"].get(dossier_id)
        if not meta:
            return {"ok": False, "error": "not_found"}
        now_iso = _utc_iso()
        meta["shredded"] = True
        meta["shredded_at"] = now_iso
        for tok, drop in idx["drops"].items():
            if drop.get("dossier_id") == dossier_id:
                drop["burned"] = True
                drop["burned_at"] = now_iso
                drop["burn_reason"] = "OPERATOR FULL SHRED"
                drop["burn_receipt_sha256"] = _sha256_bytes(f"shred:{dossier_id}:{tok}:{now_iso}".encode())
        _save_index(idx)
        globe_sync = _sync_globe_pins(idx)

    dossier_dir = _data_root() / dossier_id
    if dossier_dir.exists():
        shutil.rmtree(dossier_dir, ignore_errors=True)
    return {"ok": True, "shredded": True, "dossier_id": dossier_id, "globe_sync": globe_sync}


def list_dossiers() -> dict[str, Any]:
    with _LOCK:
        idx = _load_index()
        items: list[dict[str, Any]] = []
        drops_by_dossier: dict[str, list[dict[str, Any]]] = {}
        for tok, d in (idx.get("drops") or {}).items():
            did = d.get("dossier_id", "")
            active, reason = _check_drop_active(d)
            drops_by_dossier.setdefault(did, []).append({
                "token_prefix": tok[:10] + "…",
                "recipient": d.get("recipient"),
                "views": d.get("views", 0),
                "max_views": d.get("max_views", 0),
                "auto_burn_seconds": d.get("auto_burn_seconds", 0),
                "active": active,
                "state": "ACTIVE" if active else reason,
                "created_at": d.get("created_at"),
                "expires_at": d.get("expires_at"),
            })
        for did, meta in sorted((idx.get("dossiers") or {}).items(), reverse=True):
            items.append({
                **meta,
                "drops": drops_by_dossier.get(did, []),
            })
        return {"count": len(items), "dossiers": items}


def get_dossier_detail(dossier_id: str) -> dict[str, Any] | None:
    with _LOCK:
        idx = _load_index()
        meta = idx["dossiers"].get(dossier_id)
        if not meta:
            return None
        drops = [
            {k: v for k, v in d.items() if k != "token"} | {"token_prefix": tok[:10] + "…"}
            for tok, d in idx["drops"].items()
            if d.get("dossier_id") == dossier_id
        ]
    doc_path = _data_root() / dossier_id / "dossier.json"
    doc = json.loads(doc_path.read_text(encoding="utf-8")) if doc_path.is_file() else {}
    return {"meta": meta, "drops": drops, "dossier": doc}


def get_public_status() -> dict[str, Any]:
    """Safe aggregate summary for public status routes (never leaks target names or tokens)."""
    with _LOCK:
        idx = _load_index()
        dossiers = list((idx.get("dossiers") or {}).values())
        drops = list((idx.get("drops") or {}).values())
        active_dossiers = sum(1 for d in dossiers if not d.get("shredded"))
        burned_drops = sum(1 for d in drops if d.get("burned"))
        active_drops = sum(1 for d in drops if _check_drop_active(d)[0])
        total_pins = sum(len(d.get("geo_targets") or []) for d in dossiers if not d.get("shredded"))
    signer = _get_signer()
    return {
        "subsystem": "shadowbroker.imf_dossiers",
        "active_dossiers": active_dossiers,
        "total_dossiers": len(dossiers),
        "active_dead_drops": active_drops,
        "burned_dead_drops": burned_drops,
        "globe_target_pins": total_pins,
        "signer_alg": getattr(signer, "algorithm", "ed25519") if signer else "ed25519",
        "signer_key_id": getattr(signer, "key_id", None) if signer else None,
    }


def verify_package_zip(zip_bytes: bytes) -> dict[str, Any]:
    """Verify an IMF .zip package's SHA-256 manifest, Merkle root, and Ed25519 awseal signature."""
    with zipfile.ZipFile(io.BytesIO(zip_bytes), "r") as zf:
        names = set(zf.namelist())
        if "awseal.json" not in names or "MANIFEST.sha256" not in names:
            return {"ok": False, "error": "Missing awseal.json or MANIFEST.sha256"}
        awseal_doc = json.loads(zf.read("awseal.json").decode("utf-8"))
        payload = awseal_doc.get("payload") or {}
        sig = awseal_doc.get("signature") or {}
        files = payload.get("files") or []
        mismatches: list[str] = []
        verified_hashes: list[str] = []
        for entry in files:
            path = entry.get("path", "")
            expected_sha = entry.get("sha256", "")
            if path not in names:
                mismatches.append(f"missing:{path}")
                continue
            actual_sha = _sha256_bytes(zf.read(path))
            if actual_sha != expected_sha:
                mismatches.append(f"sha_mismatch:{path}")
            else:
                verified_hashes.append(actual_sha)
        recomputed_merkle = _compute_merkle_root(verified_hashes)
        merkle_ok = (not mismatches) and (recomputed_merkle == payload.get("merkle_root"))

        # Ed25519 cryptographic signature check
        sig_ok = False
        alg = sig.get("alg")
        if alg == "ed25519" and sig.get("public_key") and sig.get("sig"):
            try:
                from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey
                canonical = json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
                pub = Ed25519PublicKey.from_public_bytes(bytes.fromhex(sig["public_key"]))
                pub.verify(bytes.fromhex(sig["sig"]), canonical)
                sig_ok = True
            except Exception as exc:
                mismatches.append(f"ed25519_verify_failed:{type(exc).__name__}")
        return {
            "ok": bool(merkle_ok and sig_ok and not mismatches),
            "codename": payload.get("codename"),
            "dossier_id": payload.get("dossier_id"),
            "merkle_ok": merkle_ok,
            "ed25519_ok": sig_ok,
            "files_verified": len(verified_hashes),
            "mismatches": mismatches,
            "key_id": sig.get("key_id"),
            "public_key": sig.get("public_key"),
            "merkle_root": recomputed_merkle,
        }
