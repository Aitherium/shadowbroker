"""netindex.py — Direct cached integration with AitherNet Index (https://index.aitherium.com).

Serves ShadowBroker's map, omnibox, InfoNet terminal, and OSINT entity graph with:
  - GET  /api/netindex/status              Live index + catalog health, counts, and SHA
  - GET  /api/netindex/records             Search & filter curated AitherNet Index records
  - GET  /api/netindex/resolve/{keyword}   Resolve `.aither` keywords (e.g. infonet.aither)
  - GET  /api/netindex/geojson             GeoJSON FeatureCollection of located places (NI010)
  - GET  /api/netindex/catalog             Search 338+ a30.sh / a30.run one-liner catalog entries
  - POST /api/netindex/refresh             Operator-gated force refresh from index.aitherium.com

Security & reliability invariants:
  - Public read routes require ``require_public_read_or_local_operator`` (read-only GET/HEAD
    allowed when ``SHADOWBROKER_PUBLIC_READ_ROUTES=true``; write refresh requires local operator).
  - Upstream fetches honor ``ETag`` / ``If-None-Match`` on a 10-minute TTL and persist a
    last-known-good snapshot under ``/app/data/netindex-cache.json`` for offline resilience.
  - Strict NI010 coordinate validation: never fabricates or clamps coordinates; only finite
    numeric ``lat`` in [-90, 90] and ``lng`` in [-180, 180] are emitted into GeoJSON.
"""

from __future__ import annotations

import json
import logging
import math
import os
import threading
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query, Request

from auth import require_local_operator, require_public_read_or_local_operator

logger = logging.getLogger("routers.netindex")

router = APIRouter(prefix="/api/netindex", tags=["netindex"])

# ---------------------------------------------------------------------------
# Configuration & Constants
# ---------------------------------------------------------------------------

DEFAULT_INDEX_URL = "https://index.aitherium.com/index.json"
DEFAULT_CATALOG_URL = "https://index.aitherium.com/catalog.json"
DEFAULT_TTL_S = 600.0
UPSTREAM_TIMEOUT_S = 10.0
MAX_RESPONSE_BYTES = 10 * 1024 * 1024  # 10 MiB safety ceiling

_TRUST_RANK: dict[str, int] = {
    "verified": 4,
    "vouched": 3,
    "checked": 2,
    "listed": 1,
    "unverified": 0,
}


def _index_url() -> str:
    raw = (os.environ.get("AITHER_NETINDEX_URL") or DEFAULT_INDEX_URL).strip()
    return raw if raw.startswith(("https://", "http://")) else DEFAULT_INDEX_URL


def _catalog_url() -> str:
    raw = (os.environ.get("AITHER_NETINDEX_CATALOG_URL") or DEFAULT_CATALOG_URL).strip()
    return raw if raw.startswith(("https://", "http://")) else DEFAULT_CATALOG_URL


def _ttl_seconds() -> float:
    try:
        val = float(os.environ.get("AITHER_NETINDEX_TTL_S", str(DEFAULT_TTL_S)))
        return max(30.0, min(val, 86400.0))
    except ValueError:
        return DEFAULT_TTL_S


def _cache_path() -> Path:
    explicit = (os.environ.get("AITHER_NETINDEX_CACHE_PATH") or "").strip()
    if explicit:
        return Path(explicit)
    data_dir = Path(os.environ.get("SHADOWBROKER_DATA_DIR") or "/app/data")
    if data_dir.exists() and os.access(data_dir, os.W_OK):
        return data_dir / "netindex-cache.json"
    return Path("/tmp/shadowbroker-netindex-cache.json")


# ---------------------------------------------------------------------------
# NI010 coordinate & record helpers
# ---------------------------------------------------------------------------


def _valid_coord(val: Any, limit: float) -> bool:
    if isinstance(val, bool) or not isinstance(val, (int, float)):
        return False
    return math.isfinite(float(val)) and -limit <= float(val) <= limit


def valid_location(raw: Any) -> dict[str, Any] | None:
    """Return sanitized ``{lat, lng, label?}`` if NI010-valid, else None."""
    if not isinstance(raw, dict):
        return None
    lat = raw.get("lat")
    lng = raw.get("lng")
    if not (_valid_coord(lat, 90.0) and _valid_coord(lng, 180.0)):
        return None
    out: dict[str, Any] = {"lat": float(lat), "lng": float(lng)}
    label = raw.get("label")
    if isinstance(label, str) and label.strip():
        out["label"] = label.strip()[:80]
    return out


def _record_host(rec: dict[str, Any]) -> str:
    host = rec.get("host")
    if isinstance(host, str) and host.strip():
        return host.strip().lower()
    url = rec.get("url")
    if isinstance(url, str) and url.strip():
        try:
            return (urlsplit(url).hostname or "").lower()
        except ValueError:
            return ""
    return ""


def _record_matches(rec: dict[str, Any], q_lower: str) -> int:
    """Return relevance score (>0 if matched, 0 if no match)."""
    if not q_lower:
        return 1
    rid = str(rec.get("id") or "").lower()
    title = str(rec.get("title") or "").lower()
    url = str(rec.get("url") or "").lower()
    host = _record_host(rec)
    kind = str(rec.get("kind") or "").lower()
    names = [str(n).lower() for n in (rec.get("names") or []) if n]
    tags = [str(t).lower() for t in (rec.get("tags") or []) if t]
    loc = valid_location(rec.get("location"))
    loc_label = str(loc.get("label") or "").lower() if loc else ""

    if q_lower in names or f"{q_lower}.aither" in names or q_lower == rid:
        return 100
    if any(n.startswith(q_lower) for n in names) or title.startswith(q_lower):
        return 60
    if q_lower in title or q_lower == host or q_lower in tags:
        return 40
    if q_lower in rid or q_lower in host or q_lower in url or q_lower in kind or q_lower in loc_label:
        return 20
    if any(q_lower in t for t in tags) or any(q_lower in n for n in names):
        return 15
    return 0


def _catalog_matches(entry: dict[str, Any], q_lower: str) -> int:
    if not q_lower:
        return 1
    slug = str(entry.get("slug") or "").lower()
    title = str(entry.get("title") or "").lower()
    what = str(entry.get("what") or "").lower()
    kind = str(entry.get("kind") or "").lower()
    aliases = [str(a).lower() for a in (entry.get("aliases") or []) if a]
    if q_lower == slug or q_lower in aliases:
        return 100
    if slug.startswith(q_lower) or title.startswith(q_lower):
        return 60
    if q_lower in slug or q_lower in title:
        return 40
    if q_lower in what or q_lower in kind or any(q_lower in a for a in aliases):
        return 20
    return 0


# ---------------------------------------------------------------------------
# Thread-safe TTL + disk cache
# ---------------------------------------------------------------------------


class _NetIndexStore:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._loaded_disk = False
        self._fetched_monotonic: float = 0.0
        self._fetched_at: str | None = None
        self._index_etag: str | None = None
        self._catalog_etag: str | None = None
        self._source_sha: str = ""
        self._records: list[dict[str, Any]] = []
        self._catalog_entries: list[dict[str, Any]] = []
        self._catalog_counts: dict[str, int] = {}
        self._last_error: str | None = None

    def _load_disk_locked(self) -> None:
        if self._loaded_disk:
            return
        self._loaded_disk = True
        p = _cache_path()
        if not p.is_file():
            return
        try:
            raw = json.loads(p.read_text(encoding="utf-8"))
            if isinstance(raw, dict) and isinstance(raw.get("records"), list):
                self._source_sha = str(raw.get("source_sha") or "")
                self._records = raw.get("records") or []
                self._catalog_entries = raw.get("catalog_entries") or []
                self._catalog_counts = raw.get("catalog_counts") or {}
                self._fetched_at = raw.get("fetched_at")
                self._index_etag = raw.get("index_etag")
                self._catalog_etag = raw.get("catalog_etag")
        except Exception as exc:
            logger.warning("netindex disk cache load skipped: %s", exc)

    def _save_disk_locked(self) -> None:
        p = _cache_path()
        payload = {
            "source_sha": self._source_sha,
            "fetched_at": self._fetched_at,
            "index_etag": self._index_etag,
            "catalog_etag": self._catalog_etag,
            "records": self._records,
            "catalog_entries": self._catalog_entries,
            "catalog_counts": self._catalog_counts,
        }
        try:
            p.parent.mkdir(parents=True, exist_ok=True)
            tmp = p.with_suffix(".json.tmp")
            tmp.write_text(json.dumps(payload, separators=(",", ":")), encoding="utf-8")
            tmp.replace(p)
        except Exception as exc:
            logger.warning("netindex disk cache write skipped: %s", exc)

    def _fetch_json(self, url: str, etag: str | None) -> tuple[int, dict[str, Any] | None, str | None]:
        headers = {
            "Accept": "application/json",
            "User-Agent": "ShadowBroker-NetIndex/1.0",
        }
        if etag:
            headers["If-None-Match"] = etag
        with httpx.Client(timeout=UPSTREAM_TIMEOUT_S, follow_redirects=True) as client:
            resp = client.get(url, headers=headers)
        if resp.status_code == 304:
            return 304, None, etag
        resp.raise_for_status()
        if len(resp.content) > MAX_RESPONSE_BYTES:
            raise ValueError(f"upstream response exceeded {MAX_RESPONSE_BYTES} bytes")
        data = resp.json()
        if not isinstance(data, dict):
            raise ValueError("upstream payload is not a JSON object")
        return resp.status_code, data, resp.headers.get("etag") or etag

    def ensure_fresh(self, *, force: bool = False) -> dict[str, Any]:
        with self._lock:
            self._load_disk_locked()
            now_mono = time.monotonic()
            ttl = _ttl_seconds()
            is_fresh = (
                not force
                and self._fetched_monotonic > 0
                and (now_mono - self._fetched_monotonic) < ttl
                and bool(self._records)
            )
            if is_fresh:
                return self._snapshot_locked(stale=False)

            idx_url = _index_url()
            cat_url = _catalog_url()
            idx_etag = None if force else self._index_etag
            cat_etag = None if force else self._catalog_etag

        # Perform network I/O outside lock so concurrent readers are never blocked
        new_index: dict[str, Any] | None = None
        new_idx_etag = idx_etag
        new_catalog: dict[str, Any] | None = None
        new_cat_etag = cat_etag
        fetch_err: str | None = None
        any_ok = False

        try:
            st, data, et = self._fetch_json(idx_url, idx_etag)
            if st == 200 and data is not None:
                new_index = data
                new_idx_etag = et
            any_ok = True
        except Exception as exc:
            fetch_err = f"index fetch failed: {type(exc).__name__}"
            logger.warning("netindex index.json fetch failed (%s): %s", idx_url, exc)

        try:
            st_c, data_c, et_c = self._fetch_json(cat_url, cat_etag)
            if st_c == 200 and data_c is not None:
                new_catalog = data_c
                new_cat_etag = et_c
            any_ok = True
        except Exception as exc:
            if not fetch_err:
                fetch_err = f"catalog fetch failed: {type(exc).__name__}"
            logger.warning("netindex catalog.json fetch failed (%s): %s", cat_url, exc)

        with self._lock:
            if new_index is not None:
                recs = new_index.get("records")
                if isinstance(recs, list):
                    self._records = [r for r in recs if isinstance(r, dict)]
                self._source_sha = str(new_index.get("source_sha") or self._source_sha)
                self._index_etag = new_idx_etag
            if new_catalog is not None:
                entries = new_catalog.get("entries")
                if isinstance(entries, list):
                    self._catalog_entries = [e for e in entries if isinstance(e, dict)]
                counts = new_catalog.get("counts")
                if isinstance(counts, dict):
                    self._catalog_counts = {str(k): int(v) for k, v in counts.items()}
                self._catalog_etag = new_cat_etag
            if any_ok:
                self._fetched_monotonic = time.monotonic()
                self._fetched_at = datetime.now(timezone.utc).isoformat(timespec="seconds")
                self._last_error = fetch_err
                self._save_disk_locked()
            else:
                self._last_error = fetch_err or "upstream unreachable"
            return self._snapshot_locked(stale=not any_ok)

    def _snapshot_locked(self, *, stale: bool) -> dict[str, Any]:
        age_s = (
            round(max(0.0, time.monotonic() - self._fetched_monotonic), 1)
            if self._fetched_monotonic > 0
            else None
        )
        return {
            "source_url": _index_url(),
            "catalog_url": _catalog_url(),
            "source_sha": self._source_sha,
            "fetched_at": self._fetched_at,
            "cache_age_s": age_s,
            "stale": stale,
            "last_error": self._last_error,
            "records": list(self._records),
            "catalog_entries": list(self._catalog_entries),
            "catalog_counts": dict(self._catalog_counts),
        }

    def reset_for_tests(self) -> None:
        with self._lock:
            self._loaded_disk = False
            self._fetched_monotonic = 0.0
            self._fetched_at = None
            self._index_etag = None
            self._catalog_etag = None
            self._source_sha = ""
            self._records = []
            self._catalog_entries = []
            self._catalog_counts = {}
            self._last_error = None


_store = _NetIndexStore()


# ---------------------------------------------------------------------------
# In-process helper for ShadowBroker OSINT / Entity Graph / AI Agents
# ---------------------------------------------------------------------------


def lookup_domain_in_netindex(domain_or_url: str) -> list[dict[str, Any]]:
    """Cross-reference a domain/URL against the cached AitherNet Index."""
    raw = (domain_or_url or "").strip().lower()
    if not raw:
        return []
    host = urlsplit(raw).hostname if "://" in raw else raw.split("/")[0]
    host = (host or "").strip().lower().lstrip(".")
    if not host:
        return []
    snap = _store.ensure_fresh()
    hits: list[dict[str, Any]] = []
    for rec in snap["records"]:
        rh = _record_host(rec)
        if not rh:
            continue
        if rh == host or rh.endswith("." + host) or host.endswith("." + rh):
            hits.append(rec)
    return hits


# ---------------------------------------------------------------------------
# HTTP Routes
# ---------------------------------------------------------------------------


@router.get("/status", dependencies=[Depends(require_public_read_or_local_operator)])
async def netindex_status(request: Request) -> dict[str, Any]:
    snap = _store.ensure_fresh()
    records = snap["records"]
    kinds: dict[str, int] = {}
    trust_counts: dict[str, int] = {}
    located = 0
    for rec in records:
        k = str(rec.get("kind") or "unknown")
        kinds[k] = kinds.get(k, 0) + 1
        t = str(rec.get("trust") or "unverified")
        trust_counts[t] = trust_counts.get(t, 0) + 1
        if valid_location(rec.get("location")) is not None:
            located += 1
    return {
        "ok": bool(records) or not snap["stale"],
        "source_url": snap["source_url"],
        "catalog_url": snap["catalog_url"],
        "source_sha": snap["source_sha"],
        "total_records": len(records),
        "located_records": located,
        "catalog_total": len(snap["catalog_entries"]),
        "catalog_counts": snap["catalog_counts"],
        "kinds": kinds,
        "trust_counts": trust_counts,
        "fetched_at": snap["fetched_at"],
        "cache_age_s": snap["cache_age_s"],
        "stale": snap["stale"],
        "last_error": snap["last_error"],
    }


@router.get("/records", dependencies=[Depends(require_public_read_or_local_operator)])
async def netindex_records(
    request: Request,
    q: str = Query(default="", max_length=120),
    kind: str = Query(default="", max_length=32),
    trust: str = Query(default="", max_length=32),
    tag: str = Query(default="", max_length=64),
    located: bool | None = Query(default=None),
    limit: int = Query(default=200, ge=1, le=500),
) -> dict[str, Any]:
    snap = _store.ensure_fresh()
    q_lower = q.strip().lower()
    kind_lower = kind.strip().lower()
    trust_lower = trust.strip().lower()
    tag_lower = tag.strip().lower()

    scored: list[tuple[int, int, str, dict[str, Any]]] = []
    for rec in snap["records"]:
        if kind_lower and str(rec.get("kind") or "").lower() != kind_lower:
            continue
        if trust_lower and str(rec.get("trust") or "").lower() != trust_lower:
            continue
        if tag_lower:
            tags = [str(t).lower() for t in (rec.get("tags") or [])]
            if tag_lower not in tags:
                continue
        loc = valid_location(rec.get("location"))
        if located is True and loc is None:
            continue
        if located is False and loc is not None:
            continue
        score = _record_matches(rec, q_lower)
        if score <= 0:
            continue
        t_rank = _TRUST_RANK.get(str(rec.get("trust") or "").lower(), 0)
        scored.append((score, t_rank, str(rec.get("title") or "").lower(), rec))

    scored.sort(key=lambda row: (-row[0], -row[1], row[2]))
    items = [row[3] for row in scored[:limit]]
    return {
        "source_sha": snap["source_sha"],
        "fetched_at": snap["fetched_at"],
        "stale": snap["stale"],
        "total": len(scored),
        "records": items,
    }


@router.get("/resolve/{keyword:path}", dependencies=[Depends(require_public_read_or_local_operator)])
async def netindex_resolve(request: Request, keyword: str) -> dict[str, Any]:
    clean = keyword.strip().lower().strip("/")
    if not clean:
        raise HTTPException(status_code=400, detail="keyword required")
    candidates = {clean}
    if not clean.endswith(".aither"):
        candidates.add(f"{clean}.aither")
    else:
        candidates.add(clean[: -len(".aither")])

    snap = _store.ensure_fresh()
    by_id = {str(r.get("id") or ""): r for r in snap["records"]}
    matched: dict[str, Any] | None = None
    matched_name: str | None = None

    for rec in snap["records"]:
        for name in rec.get("names") or []:
            nl = str(name).lower()
            if nl in candidates:
                matched = rec
                matched_name = nl
                break
        if matched is not None:
            break
        if str(rec.get("id") or "").lower() in candidates:
            matched = rec
            matched_name = str(rec.get("id") or "").lower()
            break

    if matched is None:
        raise HTTPException(status_code=404, detail=f"Unknown AitherNet keyword: {clean}")

    # Attach inbound + outbound edge titles for quick graph navigation
    mid = str(matched.get("id") or "")
    outbound = []
    for edge in matched.get("edges") or []:
        target = by_id.get(str(edge.get("to") or ""))
        outbound.append({
            "rel": edge.get("rel"),
            "to": edge.get("to"),
            "title": target.get("title") if target else None,
            "url": target.get("url") if target else None,
        })
    inbound = []
    for rec in snap["records"]:
        for edge in rec.get("edges") or []:
            if str(edge.get("to") or "") == mid:
                inbound.append({
                    "rel": edge.get("rel"),
                    "from": rec.get("id"),
                    "title": rec.get("title"),
                    "url": rec.get("url"),
                })

    return {
        "keyword": matched_name,
        "source_sha": snap["source_sha"],
        "record": matched,
        "route": matched.get("route") or ({"type": "web", "target": matched.get("url")} if matched.get("url") else {}),
        "location": valid_location(matched.get("location")),
        "edges_out": outbound,
        "edges_in": inbound,
    }


@router.get("/geojson", dependencies=[Depends(require_public_read_or_local_operator)])
async def netindex_geojson(request: Request) -> dict[str, Any]:
    snap = _store.ensure_fresh()
    features: list[dict[str, Any]] = []
    for rec in snap["records"]:
        loc = valid_location(rec.get("location"))
        if loc is None:
            continue
        ev = rec.get("evidence") or {}
        features.append({
            "type": "Feature",
            "id": rec.get("id"),
            "geometry": {
                "type": "Point",
                "coordinates": [loc["lng"], loc["lat"]],
            },
            "properties": {
                "id": rec.get("id"),
                "kind": rec.get("kind") or "world",
                "title": rec.get("title") or rec.get("id"),
                "url": rec.get("url") or "",
                "trust": rec.get("trust") or "unverified",
                "names": rec.get("names") or [],
                "tags": rec.get("tags") or [],
                "route": rec.get("route") or {},
                "edges": rec.get("edges") or [],
                "location_label": loc.get("label") or "",
                "threat_level": ev.get("threat_level") if isinstance(ev, dict) else None,
                "domain_age_days": ev.get("domain_age_days") if isinstance(ev, dict) else None,
                "sanctions_hits": ev.get("sanctions_hits") if isinstance(ev, dict) else None,
            },
        })
    return {
        "type": "FeatureCollection",
        "source_sha": snap["source_sha"],
        "fetched_at": snap["fetched_at"],
        "stale": snap["stale"],
        "features": features,
    }


@router.get("/catalog", dependencies=[Depends(require_public_read_or_local_operator)])
async def netindex_catalog(
    request: Request,
    q: str = Query(default="", max_length=120),
    kind: str = Query(default="", max_length=32),
    limit: int = Query(default=100, ge=1, le=400),
) -> dict[str, Any]:
    snap = _store.ensure_fresh()
    q_lower = q.strip().lower()
    kind_lower = kind.strip().lower()

    scored: list[tuple[int, str, dict[str, Any]]] = []
    for entry in snap["catalog_entries"]:
        if kind_lower and str(entry.get("kind") or "").lower() != kind_lower:
            continue
        score = _catalog_matches(entry, q_lower)
        if score <= 0:
            continue
        scored.append((score, str(entry.get("title") or "").lower(), entry))

    scored.sort(key=lambda row: (-row[0], row[1]))
    return {
        "fetched_at": snap["fetched_at"],
        "stale": snap["stale"],
        "counts": snap["catalog_counts"],
        "total": len(scored),
        "entries": [row[2] for row in scored[:limit]],
    }


@router.post("/refresh", dependencies=[Depends(require_local_operator)])
async def netindex_refresh(request: Request) -> dict[str, Any]:
    snap = _store.ensure_fresh(force=True)
    return {
        "ok": not snap["stale"],
        "source_sha": snap["source_sha"],
        "total_records": len(snap["records"]),
        "catalog_total": len(snap["catalog_entries"]),
        "fetched_at": snap["fetched_at"],
        "last_error": snap["last_error"],
    }
