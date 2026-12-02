"""aither_comms.py — Sovereign AitherRelay, AitherFlux, and AitherMesh comms router.

Provides trust-tiered operator communications inside ShadowBroker:
  - GET  /api/aither-comms/status          (public read-safe telemetry summary)
  - GET  /api/aither-comms/relay/channels  (list operator relay rooms)
  - GET  /api/aither-comms/relay/messages  (chronological channel feed)
  - POST /api/aither-comms/relay/messages  (operator-gated, Ed25519 awseal signed)
  - POST /api/aither-comms/relay/pin       (operator-gated tactical map pin -> Relay + Flux)
  - GET  /api/aither-comms/mesh/peers      (Headscale 10.77.x.y / WireGuard peer roster)
  - GET  /api/aither-comms/mesh/messages   (AitherMesh P2P signed envelopes)
  - POST /api/aither-comms/mesh/send       (operator-gated, Ed25519 awseal signed P2P envelope)
  - GET  /api/aither-comms/flux/stream     (real SSE stream merging AitherFlux + local events)

Security invariants:
  - Every write (POST) route enforces ``require_local_operator`` and fails closed (403).
  - Operator authentication relies exclusively on loopback or verified ``X-Admin-Key``.
  - Never leaks ``ADMIN_KEY``, ``HEADSCALE_API_KEY``, internal tokens, or signing private keys.
"""

from __future__ import annotations

import asyncio
import hashlib
import hmac
import json
import logging
import os
import re
import secrets
import socket
import sqlite3
import threading
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, AsyncIterator

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from auth import require_local_operator

logger = logging.getLogger("routers.aither_comms")

router = APIRouter(prefix="/api/aither-comms", tags=["aither-comms"])

# ---------------------------------------------------------------------------
# Constants & defaults
# ---------------------------------------------------------------------------

DEFAULT_RELAY_CHANNELS: tuple[dict[str, Any], ...] = (
    {
        "id": "ops",
        "name": "#ops",
        "topic": "Live ShadowBroker operations & tasking",
        "private": True,
    },
    {
        "id": "threats",
        "name": "#threats",
        "topic": "Active alerts, intercept watch & threat triage",
        "private": True,
    },
    {
        "id": "decisions",
        "name": "#decisions",
        "topic": "Operator decisions, escalations & approvals",
        "private": True,
    },
    {
        "id": "osint-infonet",
        "name": "#osint-infonet",
        "topic": "Bridged OSINT & InfoNet gate intelligence",
        "private": True,
    },
)

_CHANNEL_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,47}$")
_MENTION_RE = re.compile(r"(?<!\w)@([a-zA-Z0-9_.-]{1,32})")
_OPERATOR_RE = re.compile(r"[^a-zA-Z0-9_.@-]")

_PROBE_CACHE_TTL_S = 5.0
_BRIDGE_PROBE_CACHE_TTL_S = 10.0

_BACKGROUND_TASKS: set[asyncio.Task[Any]] = set()


def _utc_iso(ts: float | None = None) -> str:
    dt = datetime.fromtimestamp(ts if ts is not None else time.time(), tz=timezone.utc)
    return dt.isoformat().replace("+00:00", "Z")


def _normalize_channel(raw: str | None) -> str:
    value = str(raw or "").strip().lstrip("#").lower()
    if not value:
        return "ops"
    if not _CHANNEL_RE.match(value):
        raise HTTPException(
            status_code=400,
            detail="Invalid channel name (use 1-48 lowercase letters, digits, '-' or '_')",
        )
    return value


def _sanitize_actor(raw: str | None, fallback: str = "operator") -> str:
    cleaned = _OPERATOR_RE.sub("", str(raw or "").strip())[:64]
    return cleaned or fallback


def _extract_mentions(text: str) -> list[str]:
    seen: set[str] = set()
    ordered: list[str] = []
    for match in _MENTION_RE.finditer(text or ""):
        handle = match.group(1).lower()
        if handle not in seen:
            seen.add(handle)
            ordered.append(handle)
    return ordered


def _default_data_dir() -> Path:
    app_data = Path("/app/data")
    if app_data.is_dir() and os.access(app_data, os.W_OK):
        return app_data
    local_data = Path(__file__).resolve().parent.parent / "data"
    local_data.mkdir(parents=True, exist_ok=True)
    return local_data


def _db_path() -> Path:
    configured = str(os.environ.get("AITHER_COMMS_DB_PATH", "") or "").strip()
    if configured:
        p = Path(configured)
        p.parent.mkdir(parents=True, exist_ok=True)
        return p
    return _default_data_dir() / "aither_comms.db"


def _key_path() -> Path:
    configured = str(os.environ.get("AITHER_COMMS_KEY_PATH", "") or "").strip()
    if configured:
        p = Path(configured)
        p.parent.mkdir(parents=True, exist_ok=True)
        return p
    return _db_path().parent / "aither_comms_ed25519.key"


def _env_str(name: str, default: str = "") -> str:
    return str(os.environ.get(name, default) or default).strip()


def _flux_url() -> str:
    return _env_str("AITHER_FLUX_URL", "http://aither-flux:8117").rstrip("/")


def _relay_url() -> str:
    return _env_str("AITHER_RELAY_URL", "http://aither-relay:8205").rstrip("/")


def _headscale_url() -> str:
    return _env_str("HEADSCALE_URL", "http://aitheros-headscale:8080").rstrip("/")


def _headscale_api_key() -> str:
    return _env_str("HEADSCALE_API_KEY", "")


def _relay_internal_key() -> str:
    return _env_str("AITHER_RELAY_INTERNAL_KEY", "") or _env_str("AITHER_INTERNAL_SECRET", "")


def _infonet_bridge_url() -> str:
    return _env_str("INFONET_BRIDGE_URL", "http://infonet-relay-bridge:8246").rstrip("/")


def _mesh_cidr() -> str:
    return _env_str("AITHER_MESH_CIDR", "10.77.0.0/16")


def _flux_tls_verify() -> bool:
    return _env_str("AITHER_FLUX_TLS_VERIFY", "false").lower() in {"1", "true", "yes", "on"}


def _keepalive_interval_s() -> float:
    raw = _env_str("AITHER_FLUX_KEEPALIVE_S", "15")
    try:
        val = float(raw)
        return max(0.05, min(val, 60.0))
    except ValueError:
        return 15.0


def _candidate_urls(base_url: str) -> list[str]:
    """Return primary URL plus HTTP fallback if HTTPS fails against an HTTP-only internal pod."""
    urls = [base_url]
    if base_url.startswith("https://"):
        urls.append("http://" + base_url[len("https://") :])
    return urls


def _track_task(coro: Any) -> asyncio.Task[Any]:
    task = asyncio.create_task(coro)
    _BACKGROUND_TASKS.add(task)
    task.add_done_callback(_BACKGROUND_TASKS.discard)
    return task


# ---------------------------------------------------------------------------
# Ed25519 awseal-compatible signer (with HMAC-SHA256 fallback)
# ---------------------------------------------------------------------------

class _AwsealSigner:
    """Persistent Ed25519 signer (falls back to HMAC-SHA256 only if crypto libs absent)."""

    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._loaded_path: str = ""
        self._alg: str = "ed25519"
        self._priv_obj: Any = None
        self._hmac_secret: bytes = b""
        self._pub_hex: str | None = None
        self._key_id: str = ""

    def _ensure_loaded(self) -> None:
        path = _key_path()
        path_str = str(path)
        with self._lock:
            if self._loaded_path == path_str and (self._priv_obj is not None or self._hmac_secret):
                return

            seed = self._load_or_create_seed(path)

            # 1. Prefer cryptography Ed25519
            try:
                from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
                from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat

                priv = Ed25519PrivateKey.from_private_bytes(seed)
                pub_bytes = priv.public_key().public_bytes(Encoding.Raw, PublicFormat.Raw)
                self._alg = "ed25519"
                self._priv_obj = ("cryptography", priv)
                self._hmac_secret = b""
                self._pub_hex = pub_bytes.hex()
                self._key_id = f"sb-{hashlib.sha256(pub_bytes).hexdigest()[:12]}"
                self._loaded_path = path_str
                return
            except Exception:
                pass

            # 2. Second preference: PyNaCl Ed25519
            try:
                from nacl.signing import SigningKey  # type: ignore[import-untyped]

                sk = SigningKey(seed)
                pub_bytes = bytes(sk.verify_key)
                self._alg = "ed25519"
                self._priv_obj = ("nacl", sk)
                self._hmac_secret = b""
                self._pub_hex = pub_bytes.hex()
                self._key_id = f"sb-{hashlib.sha256(pub_bytes).hexdigest()[:12]}"
                self._loaded_path = path_str
                return
            except Exception:
                pass

            # 3. Last-resort fallback: HMAC-SHA256 using persistent 32-byte key
            self._alg = "hmac-sha256"
            self._priv_obj = None
            self._hmac_secret = seed
            self._pub_hex = None
            self._key_id = f"sb-hmac-{hashlib.sha256(seed).hexdigest()[:10]}"
            self._loaded_path = path_str

    @staticmethod
    def _load_or_create_seed(path: Path) -> bytes:
        try:
            if path.exists():
                raw = path.read_bytes().strip()
                if len(raw) == 64:
                    try:
                        return bytes.fromhex(raw.decode("ascii"))
                    except Exception:
                        pass
                if len(raw) >= 32:
                    return raw[:32]
        except OSError as exc:
            logger.warning("Failed to read signing key path %s: %s", path.name, type(exc).__name__)

        seed = secrets.token_bytes(32)
        try:
            path.parent.mkdir(parents=True, exist_ok=True)
            fd = os.open(str(path), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
            try:
                os.write(fd, seed.hex().encode("ascii"))
            finally:
                os.close(fd)
        except OSError as exc:
            logger.warning("Could not persist signing key (%s); using ephemeral key", type(exc).__name__)
        return seed

    @property
    def algorithm(self) -> str:
        self._ensure_loaded()
        return self._alg

    @property
    def key_id(self) -> str:
        self._ensure_loaded()
        return self._key_id

    @property
    def public_key_hex(self) -> str | None:
        self._ensure_loaded()
        return self._pub_hex

    def sign_envelope(self, payload: dict[str, Any]) -> dict[str, Any]:
        self._ensure_loaded()
        canonical = json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
        digest = hashlib.sha256(canonical).hexdigest()
        with self._lock:
            if self._alg == "ed25519" and self._priv_obj is not None:
                backend, obj = self._priv_obj
                if backend == "cryptography":
                    sig_hex = obj.sign(canonical).hex()
                else:
                    sig_hex = bytes(obj.sign(canonical).signature).hex()
                return {
                    "alg": "ed25519",
                    "scheme": "awseal-v1",
                    "key_id": self._key_id,
                    "public_key": self._pub_hex,
                    "digest": digest,
                    "sig": sig_hex,
                    "verified": True,
                }
            sig_hex = hmac.new(self._hmac_secret, canonical, hashlib.sha256).hexdigest()
            return {
                "alg": "hmac-sha256",
                "scheme": "awseal-v1",
                "key_id": self._key_id,
                "public_key": None,
                "digest": digest,
                "sig": sig_hex,
                "verified": True,
            }

    def verify_envelope(self, payload: dict[str, Any], signature: dict[str, Any]) -> bool:
        self._ensure_loaded()
        canonical = json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
        expected_digest = hashlib.sha256(canonical).hexdigest()
        if not hmac.compare_digest(str(signature.get("digest") or ""), expected_digest):
            return False
        alg = str(signature.get("alg") or "")
        sig_hex = str(signature.get("sig") or "")
        if not sig_hex:
            return False
        try:
            sig_bytes = bytes.fromhex(sig_hex)
        except ValueError:
            return False

        if alg == "ed25519":
            pub_hex = str(signature.get("public_key") or "")
            if not pub_hex:
                return False
            try:
                pub_bytes = bytes.fromhex(pub_hex)
            except ValueError:
                return False
            try:
                from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey

                Ed25519PublicKey.from_public_bytes(pub_bytes).verify(sig_bytes, canonical)
                return True
            except ImportError:
                pass
            except Exception:
                return False
            try:
                from nacl.signing import VerifyKey  # type: ignore[import-untyped]

                VerifyKey(pub_bytes).verify(canonical, sig_bytes)
                return True
            except Exception:
                return False

        if alg == "hmac-sha256" and self._hmac_secret:
            expected = hmac.new(self._hmac_secret, canonical, hashlib.sha256).hexdigest()
            return hmac.compare_digest(sig_hex, expected)
        return False


_signer = _AwsealSigner()


# ---------------------------------------------------------------------------
# Durable local SQLite store
# ---------------------------------------------------------------------------

class _AitherCommsStore:
    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._initialized_path: str = ""

    def _connect(self) -> sqlite3.Connection:
        path = _db_path()
        conn = sqlite3.connect(str(path), timeout=5.0, check_same_thread=False)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA journal_mode=WAL")
        conn.execute("PRAGMA synchronous=NORMAL")
        return conn

    def _ensure_init(self) -> None:
        path_str = str(_db_path())
        with self._lock:
            if self._initialized_path == path_str and Path(path_str).exists():
                return
            conn = self._connect()
            try:
                conn.executescript(
                    """
                    CREATE TABLE IF NOT EXISTS relay_channels (
                        id TEXT PRIMARY KEY,
                        name TEXT NOT NULL,
                        topic TEXT NOT NULL,
                        private INTEGER NOT NULL DEFAULT 1,
                        created_at TEXT NOT NULL
                    );

                    CREATE TABLE IF NOT EXISTS relay_messages (
                        id TEXT PRIMARY KEY,
                        channel TEXT NOT NULL,
                        sender TEXT NOT NULL,
                        sender_role TEXT NOT NULL DEFAULT 'operator',
                        text TEXT NOT NULL,
                        kind TEXT NOT NULL DEFAULT 'message',
                        mentions_json TEXT NOT NULL DEFAULT '[]',
                        pin_json TEXT,
                        signature_json TEXT NOT NULL,
                        flux_published INTEGER NOT NULL DEFAULT 0,
                        upstream_synced INTEGER NOT NULL DEFAULT 0,
                        created_at TEXT NOT NULL,
                        ts REAL NOT NULL
                    );

                    CREATE INDEX IF NOT EXISTS idx_relay_messages_channel_ts
                        ON relay_messages (channel, ts DESC);

                    CREATE TABLE IF NOT EXISTS mesh_messages (
                        id TEXT PRIMARY KEY,
                        sender TEXT NOT NULL,
                        sender_node TEXT NOT NULL,
                        recipient TEXT NOT NULL,
                        text TEXT NOT NULL,
                        signature_json TEXT NOT NULL,
                        flux_published INTEGER NOT NULL DEFAULT 0,
                        created_at TEXT NOT NULL,
                        ts REAL NOT NULL
                    );

                    CREATE INDEX IF NOT EXISTS idx_mesh_messages_ts
                        ON mesh_messages (ts DESC);
                    """
                )
                now_iso = _utc_iso()
                for ch in DEFAULT_RELAY_CHANNELS:
                    conn.execute(
                        """
                        INSERT OR IGNORE INTO relay_channels (id, name, topic, private, created_at)
                        VALUES (?, ?, ?, ?, ?)
                        """,
                        (ch["id"], ch["name"], ch["topic"], 1 if ch["private"] else 0, now_iso),
                    )
                conn.commit()
                self._initialized_path = path_str
            finally:
                conn.close()

    def ensure_channel(self, channel_id: str, topic: str | None = None) -> None:
        self._ensure_init()
        with self._lock:
            conn = self._connect()
            try:
                conn.execute(
                    """
                    INSERT OR IGNORE INTO relay_channels (id, name, topic, private, created_at)
                    VALUES (?, ?, ?, 1, ?)
                    """,
                    (
                        channel_id,
                        f"#{channel_id}",
                        topic or f"Operator channel #{channel_id}",
                        _utc_iso(),
                    ),
                )
                conn.commit()
            finally:
                conn.close()

    def list_channels(self) -> list[dict[str, Any]]:
        self._ensure_init()
        with self._lock:
            conn = self._connect()
            try:
                rows = conn.execute(
                    """
                    SELECT
                        c.id,
                        c.name,
                        c.topic,
                        c.private,
                        COUNT(m.id) AS message_count,
                        MAX(m.created_at) AS last_message_at
                    FROM relay_channels c
                    LEFT JOIN relay_messages m ON m.channel = c.id
                    GROUP BY c.id
                    """
                ).fetchall()
            finally:
                conn.close()

        default_order = {ch["id"]: idx for idx, ch in enumerate(DEFAULT_RELAY_CHANNELS)}
        items = [
            {
                "id": row["id"],
                "name": row["name"],
                "topic": row["topic"],
                "message_count": int(row["message_count"] or 0),
                "last_message_at": row["last_message_at"],
                "private": bool(row["private"]),
            }
            for row in rows
        ]
        items.sort(key=lambda item: (default_order.get(item["id"], 999), item["id"]))
        return items

    def save_relay_message(self, msg: dict[str, Any]) -> None:
        self._ensure_init()
        self.ensure_channel(msg["channel"])
        with self._lock:
            conn = self._connect()
            try:
                conn.execute(
                    """
                    INSERT OR REPLACE INTO relay_messages (
                        id, channel, sender, sender_role, text, kind,
                        mentions_json, pin_json, signature_json,
                        flux_published, upstream_synced, created_at, ts
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        msg["id"],
                        msg["channel"],
                        msg["sender"],
                        msg["sender_role"],
                        msg["text"],
                        msg["kind"],
                        json.dumps(msg.get("mentions") or []),
                        json.dumps(msg["pin"]) if msg.get("pin") is not None else None,
                        json.dumps(msg["signature"]),
                        1 if msg.get("flux_published") else 0,
                        1 if msg.get("upstream_synced") else 0,
                        msg["created_at"],
                        float(msg["ts"]),
                    ),
                )
                conn.commit()
            finally:
                conn.close()

    def update_relay_delivery(
        self,
        msg_id: str,
        *,
        flux_published: bool | None = None,
        upstream_synced: bool | None = None,
    ) -> None:
        self._ensure_init()
        sets: list[str] = []
        params: list[Any] = []
        if flux_published is not None:
            sets.append("flux_published = ?")
            params.append(1 if flux_published else 0)
        if upstream_synced is not None:
            sets.append("upstream_synced = ?")
            params.append(1 if upstream_synced else 0)
        if not sets:
            return
        params.append(msg_id)
        with self._lock:
            conn = self._connect()
            try:
                conn.execute(f"UPDATE relay_messages SET {', '.join(sets)} WHERE id = ?", params)
                conn.commit()
            finally:
                conn.close()

    def get_relay_messages(self, channel: str, limit: int = 50) -> list[dict[str, Any]]:
        self._ensure_init()
        with self._lock:
            conn = self._connect()
            try:
                rows = conn.execute(
                    """
                    SELECT * FROM relay_messages
                    WHERE channel = ?
                    ORDER BY ts DESC
                    LIMIT ?
                    """,
                    (channel, limit),
                ).fetchall()
            finally:
                conn.close()

        messages: list[dict[str, Any]] = []
        for row in reversed(rows):
            messages.append(
                {
                    "id": row["id"],
                    "channel": row["channel"],
                    "sender": row["sender"],
                    "sender_role": row["sender_role"],
                    "text": row["text"],
                    "kind": row["kind"],
                    "mentions": json.loads(row["mentions_json"] or "[]"),
                    "pin": json.loads(row["pin_json"]) if row["pin_json"] else None,
                    "signature": json.loads(row["signature_json"]),
                    "flux_published": bool(row["flux_published"]),
                    "upstream_synced": bool(row["upstream_synced"]),
                    "created_at": row["created_at"],
                    "ts": float(row["ts"]),
                }
            )
        return messages

    def save_mesh_message(self, envelope: dict[str, Any]) -> None:
        self._ensure_init()
        with self._lock:
            conn = self._connect()
            try:
                conn.execute(
                    """
                    INSERT OR REPLACE INTO mesh_messages (
                        id, sender, sender_node, recipient, text,
                        signature_json, flux_published, created_at, ts
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        envelope["id"],
                        envelope["sender"],
                        envelope["sender_node"],
                        envelope["recipient"],
                        envelope["text"],
                        json.dumps(envelope["signature"]),
                        1 if envelope.get("flux_published") else 0,
                        envelope["created_at"],
                        float(envelope["ts"]),
                    ),
                )
                conn.commit()
            finally:
                conn.close()

    def update_mesh_flux_published(self, env_id: str, published: bool) -> None:
        self._ensure_init()
        with self._lock:
            conn = self._connect()
            try:
                conn.execute(
                    "UPDATE mesh_messages SET flux_published = ? WHERE id = ?",
                    (1 if published else 0, env_id),
                )
                conn.commit()
            finally:
                conn.close()

    def get_mesh_messages(self, peer: str | None = None, limit: int = 50) -> list[dict[str, Any]]:
        self._ensure_init()
        peer_clean = str(peer or "").strip()
        with self._lock:
            conn = self._connect()
            try:
                if not peer_clean or peer_clean.lower() in {"all", "@mesh-all", "*"}:
                    rows = conn.execute(
                        "SELECT * FROM mesh_messages ORDER BY ts DESC LIMIT ?",
                        (limit,),
                    ).fetchall()
                else:
                    rows = conn.execute(
                        """
                        SELECT * FROM mesh_messages
                        WHERE recipient = ? OR sender_node = ? OR recipient = '@mesh-all'
                        ORDER BY ts DESC
                        LIMIT ?
                        """,
                        (peer_clean, peer_clean, limit),
                    ).fetchall()
            finally:
                conn.close()

        return [
            {
                "id": row["id"],
                "sender": row["sender"],
                "sender_node": row["sender_node"],
                "recipient": row["recipient"],
                "text": row["text"],
                "signature": json.loads(row["signature_json"]),
                "flux_published": bool(row["flux_published"]),
                "created_at": row["created_at"],
                "ts": float(row["ts"]),
            }
            for row in reversed(rows)
        ]


_store = _AitherCommsStore()


# ---------------------------------------------------------------------------
# In-process SSE broadcast hub
# ---------------------------------------------------------------------------

class _FluxStreamHub:
    def __init__(self) -> None:
        self._subscribers: set[asyncio.Queue[tuple[str, dict[str, Any]]]] = set()

    @property
    def subscriber_count(self) -> int:
        return len(self._subscribers)

    def subscribe(self) -> asyncio.Queue[tuple[str, dict[str, Any]]]:
        q: asyncio.Queue[tuple[str, dict[str, Any]]] = asyncio.Queue(maxsize=256)
        self._subscribers.add(q)
        return q

    def unsubscribe(self, q: asyncio.Queue[tuple[str, dict[str, Any]]]) -> None:
        self._subscribers.discard(q)

    def publish(self, event_type: str, payload: dict[str, Any]) -> None:
        data = dict(payload)
        data.setdefault("type", event_type)
        data.setdefault("ts", time.time())
        for q in list(self._subscribers):
            try:
                q.put_nowait((event_type, data))
            except asyncio.QueueFull:
                try:
                    q.get_nowait()
                    q.put_nowait((event_type, data))
                except Exception:
                    pass


_stream_hub = _FluxStreamHub()


# ---------------------------------------------------------------------------
# Upstream probes & adapters (cached, non-blocking, fail-safe)
# ---------------------------------------------------------------------------

_probe_cache: dict[str, tuple[float, dict[str, Any]]] = {}


def _reset_probe_cache() -> None:
    _probe_cache.clear()


def _format_sse(event: str, payload: dict[str, Any]) -> str:
    encoded = json.dumps(payload, separators=(",", ":"), ensure_ascii=False)
    return f"event: {event}\ndata: {encoded}\n\n"


async def _probe_flux() -> dict[str, Any]:
    now = time.time()
    cached = _probe_cache.get("flux")
    if cached and (now - cached[0]) < _PROBE_CACHE_TTL_S:
        return dict(cached[1])

    base_url = _flux_url()
    result: dict[str, Any] = {
        "reachable": False,
        "sse_enabled": True,
        "stream_path": "/api/aither-comms/flux/stream",
        "subscribers": _stream_hub.subscriber_count,
        "transport": "local_sse",
        "_active_url": base_url,
    }
    verify = _flux_tls_verify()
    for candidate in _candidate_urls(base_url):
        try:
            async with httpx.AsyncClient(timeout=1.5, verify=verify) as client:
                resp = await client.get(f"{candidate}/health")
                if resp.status_code == 200:
                    body = resp.json() if resp.headers.get("content-type", "").startswith("application/json") else {}
                    ipc = body.get("ipc") if isinstance(body, dict) else {}
                    result["reachable"] = True
                    result["transport"] = str((ipc or {}).get("transport") or "http")
                    result["_active_url"] = candidate
                    break
        except Exception:
            continue

    _probe_cache["flux"] = (now, result)
    return dict(result)


async def _publish_to_flux(event_type: str, data: dict[str, Any], *, priority: bool = False) -> bool:
    base_url = _flux_url()
    verify = _flux_tls_verify()
    payload = {
        "event_type": event_type,
        "source": "shadowbroker",
        "data": data,
        "priority": bool(priority),
        "origin": "shadowbroker_comms",
    }
    for candidate in _candidate_urls(base_url):
        try:
            async with httpx.AsyncClient(timeout=2.0, verify=verify) as client:
                resp = await client.post(f"{candidate}/emit", json=payload)
                if 200 <= resp.status_code < 300:
                    return True
        except Exception:
            continue
    return False


async def _probe_relay() -> dict[str, Any]:
    now = time.time()
    cached = _probe_cache.get("relay")
    if cached and (now - cached[0]) < _PROBE_CACHE_TTL_S:
        return dict(cached[1])

    base_url = _relay_url()
    result: dict[str, Any] = {
        "reachable": False,
        "mode": "local_sqlite",
        "discord_mirror": False,
        "discord_mirror_hint": "Local-first SQLite relay (Discord bridge standby)",
        "_active_url": base_url,
    }
    headers: dict[str, str] = {}
    internal_key = _relay_internal_key()
    if internal_key:
        headers["X-Internal-Key"] = internal_key

    for candidate in _candidate_urls(base_url):
        try:
            async with httpx.AsyncClient(timeout=1.5, verify=False) as client:
                resp = await client.get(f"{candidate}/health", headers=headers)
                if resp.status_code == 200:
                    body = resp.json() if "json" in resp.headers.get("content-type", "") else {}
                    discord_active = bool(
                        isinstance(body, dict)
                        and (body.get("discord_bridge") or body.get("discord_mirror"))
                    )
                    result["reachable"] = True
                    result["mode"] = "upstream"
                    result["discord_mirror"] = discord_active
                    result["discord_mirror_hint"] = (
                        "Discord mirror active via AitherRelay"
                        if discord_active
                        else "AitherRelay online (Discord mirror optional)"
                    )
                    result["_active_url"] = candidate
                    break
        except Exception:
            continue

    _probe_cache["relay"] = (now, result)
    return dict(result)


async def _fetch_upstream_relay_channels(active_url: str) -> list[dict[str, Any]]:
    headers: dict[str, str] = {}
    internal_key = _relay_internal_key()
    if internal_key:
        headers["X-Internal-Key"] = internal_key
    try:
        async with httpx.AsyncClient(timeout=1.8, verify=False) as client:
            resp = await client.get(f"{active_url}/v1/channels", headers=headers)
            if resp.status_code != 200:
                return []
            body = resp.json()
            raw_channels = body.get("channels") if isinstance(body, dict) else body
            if not isinstance(raw_channels, list):
                return []
            parsed: list[dict[str, Any]] = []
            for entry in raw_channels:
                if isinstance(entry, str):
                    cid = entry.strip().lstrip("#").lower()
                    if _CHANNEL_RE.match(cid):
                        parsed.append(
                            {
                                "id": cid,
                                "name": f"#{cid}",
                                "topic": f"AitherRelay #{cid}",
                                "message_count": 0,
                                "last_message_at": None,
                                "private": True,
                            }
                        )
                elif isinstance(entry, dict):
                    raw_name = str(entry.get("name") or entry.get("id") or "").strip().lstrip("#").lower()
                    if raw_name and _CHANNEL_RE.match(raw_name):
                        parsed.append(
                            {
                                "id": raw_name,
                                "name": f"#{raw_name}",
                                "topic": str(entry.get("topic") or f"AitherRelay #{raw_name}"),
                                "message_count": int(entry.get("message_count") or 0),
                                "last_message_at": entry.get("last_message_at"),
                                "private": bool(entry.get("private", True)),
                            }
                        )
            return parsed
    except Exception:
        return []


async def _fetch_upstream_relay_messages(active_url: str, channel: str, limit: int) -> list[dict[str, Any]]:
    headers: dict[str, str] = {}
    internal_key = _relay_internal_key()
    if internal_key:
        headers["X-Internal-Key"] = internal_key
    try:
        async with httpx.AsyncClient(timeout=2.0, verify=False) as client:
            resp = await client.get(
                f"{active_url}/v1/channels/{channel}/messages",
                params={"limit": limit},
                headers=headers,
            )
            if resp.status_code != 200:
                return []
            body = resp.json()
            raw_msgs = body.get("messages") if isinstance(body, dict) else body
            if not isinstance(raw_msgs, list):
                return []
            out: list[dict[str, Any]] = []
            for item in raw_msgs:
                if not isinstance(item, dict):
                    continue
                msg_id = str(item.get("id") or item.get("message_id") or "")
                text = str(item.get("content") or item.get("text") or "").strip()
                if not msg_id or not text:
                    continue
                sender = _sanitize_actor(
                    item.get("nick") or item.get("sender") or item.get("author"),
                    fallback="relay",
                )
                created_at = str(item.get("timestamp") or item.get("created_at") or _utc_iso())
                try:
                    ts = float(item.get("ts") or datetime.fromisoformat(created_at.replace("Z", "+00:00")).timestamp())
                except Exception:
                    ts = time.time()
                out.append(
                    {
                        "id": msg_id,
                        "channel": channel,
                        "sender": sender,
                        "sender_role": str(item.get("sender_role") or ("agent" if item.get("is_agent") else "relay")),
                        "text": text,
                        "kind": str(item.get("kind") or "message"),
                        "mentions": _extract_mentions(text),
                        "pin": item.get("pin"),
                        "signature": item.get("signature")
                        or {
                            "alg": "upstream-relay",
                            "scheme": "aither-relay",
                            "key_id": "aither-relay",
                            "public_key": None,
                            "digest": hashlib.sha256(text.encode("utf-8")).hexdigest(),
                            "sig": "",
                            "verified": True,
                        },
                        "flux_published": True,
                        "upstream_synced": True,
                        "created_at": created_at,
                        "ts": ts,
                    }
                )
            return out
    except Exception:
        return []


async def _push_upstream_relay_message(active_url: str, channel: str, msg: dict[str, Any]) -> bool:
    headers: dict[str, str] = {}
    internal_key = _relay_internal_key()
    if internal_key:
        headers["X-Internal-Key"] = internal_key
    payload = {
        "nick": msg["sender"],
        "sender": msg["sender"],
        "content": msg["text"],
        "text": msg["text"],
        "metadata": {
            "source": "shadowbroker",
            "message_id": msg["id"],
            "kind": msg["kind"],
            "pin": msg.get("pin"),
            "signature": msg.get("signature"),
        },
    }
    try:
        async with httpx.AsyncClient(timeout=2.0, verify=False) as client:
            resp = await client.post(
                f"{active_url}/v1/channels/{channel}/messages",
                json=payload,
                headers=headers,
            )
            return 200 <= resp.status_code < 300
    except Exception:
        return False


async def _probe_infonet_bridge() -> dict[str, Any]:
    now = time.time()
    cached = _probe_cache.get("infonet_bridge")
    if cached and (now - cached[0]) < _BRIDGE_PROBE_CACHE_TTL_S:
        return dict(cached[1])

    base_url = _infonet_bridge_url()
    result = {
        "trust_tier": "unaudited_testnet",
        "label": "UNAUDITED TOR TESTNET",
        "bridge_reachable": False,
        "bridge_status": "offline",
    }
    try:
        async with httpx.AsyncClient(timeout=1.2, verify=False) as client:
            resp = await client.get(f"{base_url}/health")
            if resp.status_code == 200:
                result["bridge_reachable"] = True
                result["bridge_status"] = "online"
    except Exception:
        pass

    _probe_cache["infonet_bridge"] = (now, result)
    return dict(result)


def _local_mesh_peer() -> dict[str, Any]:
    hostname = _env_str("AITHER_MESH_LOCAL_HOSTNAME", "") or socket.gethostname() or "shadowbroker-node"
    local_ip = _env_str("AITHER_MESH_LOCAL_IP", "10.77.0.10")
    return {
        "id": _signer.key_id,
        "hostname": hostname,
        "ip": local_ip,
        "ips": [local_ip],
        "online": True,
        "last_seen": _utc_iso(),
        "user": "shadowbroker",
        "tags": ["local", "shadowbroker", "awseal"],
        "is_local": True,
    }


def _configured_fallback_peers() -> list[dict[str, Any]]:
    raw = _env_str("AITHER_MESH_PEERS", "")
    peers: list[dict[str, Any]] = [_local_mesh_peer()]
    if not raw:
        return peers

    # Support JSON list or comma-separated hostname=ip pairs
    if raw.startswith("["):
        try:
            parsed = json.loads(raw)
            if isinstance(parsed, list):
                for idx, item in enumerate(parsed):
                    if not isinstance(item, dict):
                        continue
                    hostname = str(item.get("hostname") or item.get("name") or f"peer-{idx + 1}").strip()
                    ip = str(item.get("ip") or "").strip()
                    if not hostname:
                        continue
                    peers.append(
                        {
                            "id": str(item.get("id") or f"mesh-{hostname}"),
                            "hostname": hostname,
                            "ip": ip or f"10.77.0.{20 + idx}",
                            "ips": [ip] if ip else [f"10.77.0.{20 + idx}"],
                            "online": bool(item.get("online", True)),
                            "last_seen": item.get("last_seen") or _utc_iso(),
                            "user": str(item.get("user") or "aither"),
                            "tags": list(item.get("tags") or ["configured"]),
                            "is_local": False,
                        }
                    )
                return peers
        except Exception:
            pass

    for idx, entry in enumerate(raw.split(",")):
        entry = entry.strip()
        if not entry:
            continue
        if "=" in entry:
            hostname, ip = [part.strip() for part in entry.split("=", 1)]
        else:
            hostname, ip = entry, f"10.77.0.{20 + idx}"
        peers.append(
            {
                "id": f"mesh-{hostname}",
                "hostname": hostname,
                "ip": ip,
                "ips": [ip],
                "online": True,
                "last_seen": _utc_iso(),
                "user": "aither",
                "tags": ["configured"],
                "is_local": False,
            }
        )
    return peers


async def _fetch_headscale_mesh() -> dict[str, Any]:
    now = time.time()
    cached = _probe_cache.get("mesh")
    if cached and (now - cached[0]) < _PROBE_CACHE_TTL_S:
        return dict(cached[1])

    hs_url = _headscale_url()
    hs_key = _headscale_api_key()
    reachable = False
    mode = "local_fallback"
    peers: list[dict[str, Any]] = []

    try:
        async with httpx.AsyncClient(timeout=1.8, verify=False) as client:
            health_resp = await client.get(f"{hs_url}/health")
            if health_resp.status_code == 200:
                reachable = True

            if reachable and hs_key:
                nodes_resp = await client.get(
                    f"{hs_url}/api/v1/node",
                    headers={"Authorization": f"Bearer {hs_key}"},
                )
                if nodes_resp.status_code == 200:
                    body = nodes_resp.json()
                    raw_nodes = body.get("nodes") if isinstance(body, dict) else []
                    if isinstance(raw_nodes, list):
                        for node in raw_nodes:
                            if not isinstance(node, dict):
                                continue
                            ips = [str(ip) for ip in (node.get("ipAddresses") or []) if ip]
                            ipv4 = next((ip for ip in ips if "." in ip), ips[0] if ips else "")
                            user_obj = node.get("user")
                            username = (
                                str(user_obj.get("name") or "")
                                if isinstance(user_obj, dict)
                                else str(user_obj or "")
                            )
                            tags = list(node.get("forcedTags") or node.get("validTags") or [])
                            peers.append(
                                {
                                    "id": str(node.get("id") or node.get("nodeKey") or ""),
                                    "hostname": str(node.get("givenName") or node.get("name") or "unknown"),
                                    "ip": ipv4,
                                    "ips": ips,
                                    "online": bool(node.get("online", False)),
                                    "last_seen": node.get("lastSeen"),
                                    "user": username or "aither",
                                    "tags": tags,
                                    "is_local": False,
                                }
                            )
                        mode = "headscale"
    except Exception:
        pass

    if not peers:
        peers = _configured_fallback_peers()
        mode = "headscale" if (reachable and hs_key) else "local_fallback"

    online_count = sum(1 for p in peers if p.get("online"))
    result = {
        "reachable": reachable,
        "mode": mode,
        "peers": peers,
        "peer_count": len(peers),
        "online_count": online_count,
    }
    _probe_cache["mesh"] = (now, result)
    return dict(result)


# ---------------------------------------------------------------------------
# Operator identity helper
# ---------------------------------------------------------------------------

def _is_operator_authenticated(request: Request) -> bool:
    try:
        require_local_operator(request)
        return True
    except HTTPException:
        return False


def _resolve_operator_name(request: Request, authenticated: bool, body_sender: str | None = None) -> str | None:
    if not authenticated:
        return None
    header_op = str(request.headers.get("X-Aither-Operator", "") or "").strip()
    if header_op:
        return _sanitize_actor(header_op, fallback="operator")
    if body_sender:
        return _sanitize_actor(body_sender, fallback="operator")
    return "operator"


# ---------------------------------------------------------------------------
# Request schemas
# ---------------------------------------------------------------------------

class RelayMessageCreate(BaseModel):
    channel: str = Field(default="ops", max_length=64)
    text: str = Field(..., min_length=1, max_length=4000)
    sender: str | None = Field(default=None, max_length=64)
    metadata: dict[str, Any] = Field(default_factory=dict)


class RelayPinCreate(BaseModel):
    lat: float = Field(..., ge=-90.0, le=90.0)
    lon: float = Field(..., ge=-180.0, le=180.0)
    label: str = Field(..., min_length=1, max_length=200)
    source: str = Field(default="viewport", max_length=64)
    channel: str = Field(default="ops", max_length=64)
    summary: str = Field(default="", max_length=1000)
    create_decision_card: bool = False
    sender: str | None = Field(default=None, max_length=64)


class MeshEnvelopeCreate(BaseModel):
    recipient: str | None = Field(default=None, max_length=128)
    peer: str | None = Field(default=None, max_length=128)
    text: str = Field(..., min_length=1, max_length=4000)
    sender: str | None = Field(default=None, max_length=64)


# ---------------------------------------------------------------------------
# Endpoints
# ---------------------------------------------------------------------------

@router.get("/status")
async def get_aither_comms_status(request: Request) -> dict[str, Any]:
    """Public read-safe status summary for AitherRelay, AitherFlux, AitherMesh, and external lanes."""
    op_auth = _is_operator_authenticated(request)
    operator_name = _resolve_operator_name(request, op_auth)

    flux_info, relay_info, mesh_info, infonet_info = await asyncio.gather(
        _probe_flux(),
        _probe_relay(),
        _fetch_headscale_mesh(),
        _probe_infonet_bridge(),
    )

    channels = _store.list_channels()
    channel_ids = [ch["id"] for ch in channels]

    return {
        "ok": True,
        "operator_authenticated": op_auth,
        "operator": operator_name,
        "aither_relay": {
            "reachable": bool(relay_info["reachable"]),
            "mode": relay_info["mode"],
            "active_rooms": len(channel_ids),
            "channels": channel_ids,
            "discord_mirror": bool(relay_info["discord_mirror"]),
            "discord_mirror_hint": relay_info["discord_mirror_hint"],
        },
        "aither_flux": {
            "reachable": bool(flux_info["reachable"]),
            "sse_enabled": True,
            "stream_path": "/api/aither-comms/flux/stream",
            "subscribers": _stream_hub.subscriber_count,
            "transport": flux_info["transport"],
        },
        "aither_mesh": {
            "reachable": bool(mesh_info["reachable"]),
            "mode": mesh_info["mode"],
            "peer_count": int(mesh_info["peer_count"]),
            "online_count": int(mesh_info["online_count"]),
            "overlay_cidr": _mesh_cidr(),
            "signing_algorithm": _signer.algorithm,
            "awseal_enabled": True,
            "node_id": _signer.key_id,
            "public_key_hex": _signer.public_key_hex,
        },
        "external_lanes": {
            "infonet": infonet_info,
            "meshtastic": {
                "trust_tier": "public_rf_unencrypted",
                "label": "PUBLIC RF · UNENCRYPTED",
            },
        },
        "timestamp": _utc_iso(),
    }


@router.get("/relay/channels")
async def list_relay_channels() -> dict[str, Any]:
    """List operator rooms, merging live AitherRelay channels with durable local SQLite rooms."""
    relay_info = await _probe_relay()
    local_channels = _store.list_channels()
    by_id: dict[str, dict[str, Any]] = {ch["id"]: ch for ch in local_channels}

    if relay_info["reachable"]:
        upstream_channels = await _fetch_upstream_relay_channels(relay_info["_active_url"])
        for ch in upstream_channels:
            if ch["id"] not in by_id:
                by_id[ch["id"]] = ch

    default_order = {ch["id"]: idx for idx, ch in enumerate(DEFAULT_RELAY_CHANNELS)}
    ordered = sorted(by_id.values(), key=lambda item: (default_order.get(item["id"], 999), item["id"]))
    return {
        "ok": True,
        "mode": relay_info["mode"],
        "channels": ordered,
    }


@router.get("/relay/messages")
async def get_relay_messages(
    channel: str = Query(default="ops"),
    limit: int = Query(default=50, ge=1, le=200),
) -> dict[str, Any]:
    """Return chronological messages for an AitherRelay room."""
    ch = _normalize_channel(channel)
    relay_info = await _probe_relay()
    local_msgs = _store.get_relay_messages(ch, limit=limit)

    merged: dict[str, dict[str, Any]] = {m["id"]: m for m in local_msgs}
    if relay_info["reachable"]:
        upstream_msgs = await _fetch_upstream_relay_messages(relay_info["_active_url"], ch, limit)
        for um in upstream_msgs:
            if um["id"] not in merged:
                merged[um["id"]] = um

    ordered = sorted(merged.values(), key=lambda m: (float(m.get("ts") or 0.0), m["id"]))[-limit:]
    return {
        "ok": True,
        "channel": ch,
        "channel_display": f"#{ch}",
        "mode": relay_info["mode"],
        "count": len(ordered),
        "messages": ordered,
    }


async def _dispatch_flux_nonblocking(
    event_type: str,
    flux_data: dict[str, Any],
    *,
    priority: bool = False,
    on_result: Any = None,
) -> bool:
    """Publish event to AitherFlux asynchronously without blocking the request path."""
    async def _run() -> bool:
        ok = await _publish_to_flux(event_type, flux_data, priority=priority)
        if on_result is not None:
            try:
                on_result(ok)
            except Exception:
                pass
        return ok

    task = _track_task(_run())
    try:
        return bool(await asyncio.wait_for(asyncio.shield(task), timeout=0.25))
    except asyncio.TimeoutError:
        return False
    except Exception:
        return False


@router.post("/relay/messages", dependencies=[Depends(require_local_operator)])
async def post_relay_message(request: Request, body: RelayMessageCreate) -> dict[str, Any]:
    """Post an Ed25519 awseal-signed message to an AitherRelay room and emit to AitherFlux."""
    ch = _normalize_channel(body.channel)
    text = body.text.strip()
    if not text:
        raise HTTPException(status_code=400, detail="Message text cannot be empty")

    sender = _resolve_operator_name(request, True, body.sender) or "operator"
    now = time.time()
    created_at = _utc_iso(now)
    msg_id = f"msg_{uuid.uuid4().hex[:16]}"
    mentions = _extract_mentions(text)

    sign_payload = {
        "kind": "relay.message",
        "id": msg_id,
        "channel": ch,
        "sender": sender,
        "text": text,
        "ts": round(now, 6),
    }
    signature = _signer.sign_envelope(sign_payload)

    message: dict[str, Any] = {
        "id": msg_id,
        "channel": ch,
        "sender": sender,
        "sender_role": "operator",
        "text": text,
        "kind": "message",
        "mentions": mentions,
        "pin": None,
        "signature": signature,
        "flux_published": False,
        "upstream_synced": False,
        "created_at": created_at,
        "ts": now,
    }

    _store.save_relay_message(message)

    # Immediately push to local SSE subscribers
    _stream_hub.publish(
        "shadowbroker.relay.message",
        {
            "type": "shadowbroker.relay.message",
            "channel": ch,
            "message": message,
            "ts": now,
        },
    )

    # Best-effort non-blocking Flux emit
    flux_ok = await _dispatch_flux_nonblocking(
        "shadowbroker.relay.message",
        {
            "id": msg_id,
            "channel": ch,
            "sender": sender,
            "text": text,
            "mentions": mentions,
            "signature": signature,
            "created_at": created_at,
        },
        on_result=lambda ok: _store.update_relay_delivery(msg_id, flux_published=ok),
    )
    message["flux_published"] = flux_ok

    # Best-effort upstream AitherRelay sync if reachable
    relay_info = await _probe_relay()
    if relay_info["reachable"]:
        async def _sync_upstream() -> None:
            synced = await _push_upstream_relay_message(relay_info["_active_url"], ch, message)
            if synced:
                _store.update_relay_delivery(msg_id, upstream_synced=True)

        _track_task(_sync_upstream())

    return {
        "ok": True,
        "message": message,
    }


@router.post("/relay/pin", dependencies=[Depends(require_local_operator)])
async def post_relay_pin(request: Request, body: RelayPinCreate) -> dict[str, Any]:
    """Pin a map viewport/target into an AitherRelay room and emit shadowbroker.intercept.pin on AitherFlux."""
    ch = _normalize_channel(body.channel)
    sender = _resolve_operator_name(request, True, body.sender) or "operator"
    now = time.time()
    created_at = _utc_iso(now)
    msg_id = f"pin_{uuid.uuid4().hex[:16]}"

    label = body.label.strip()
    summary = body.summary.strip()
    coord_str = f"{body.lat:.4f}, {body.lon:.4f}"
    text = f"[PIN] {label} ({coord_str})" + (f" — {summary}" if summary else "")
    if body.create_decision_card:
        text += " [DECISION CARD]"

    pin_obj = {
        "lat": round(float(body.lat), 6),
        "lon": round(float(body.lon), 6),
        "label": label,
        "source": _sanitize_actor(body.source, fallback="viewport"),
        "summary": summary,
        "create_decision_card": bool(body.create_decision_card),
    }

    sign_payload = {
        "kind": "relay.pin",
        "id": msg_id,
        "channel": ch,
        "sender": sender,
        "text": text,
        "pin": pin_obj,
        "ts": round(now, 6),
    }
    signature = _signer.sign_envelope(sign_payload)

    message: dict[str, Any] = {
        "id": msg_id,
        "channel": ch,
        "sender": sender,
        "sender_role": "operator",
        "text": text,
        "kind": "pin",
        "mentions": _extract_mentions(text),
        "pin": pin_obj,
        "signature": signature,
        "flux_published": False,
        "upstream_synced": False,
        "created_at": created_at,
        "ts": now,
    }

    _store.save_relay_message(message)

    _stream_hub.publish(
        "shadowbroker.intercept.pin",
        {
            "type": "shadowbroker.intercept.pin",
            "channel": ch,
            "message": message,
            "pin": pin_obj,
            "ts": now,
        },
    )

    flux_ok = await _dispatch_flux_nonblocking(
        "shadowbroker.intercept.pin",
        {
            "id": msg_id,
            "channel": ch,
            "sender": sender,
            "pin": pin_obj,
            "text": text,
            "signature": signature,
            "created_at": created_at,
        },
        priority=bool(body.create_decision_card),
        on_result=lambda ok: _store.update_relay_delivery(msg_id, flux_published=ok),
    )
    message["flux_published"] = flux_ok

    relay_info = await _probe_relay()
    if relay_info["reachable"]:
        async def _sync_pin() -> None:
            synced = await _push_upstream_relay_message(relay_info["_active_url"], ch, message)
            if synced:
                _store.update_relay_delivery(msg_id, upstream_synced=True)

        _track_task(_sync_pin())

    return {
        "ok": True,
        "message": message,
        "flux_event_type": "shadowbroker.intercept.pin",
        "flux_published": flux_ok,
    }


@router.get("/mesh/peers")
async def get_mesh_peers() -> dict[str, Any]:
    """Return live WireGuard/Headscale overlay peers (with graceful local fallback)."""
    mesh_info = await _fetch_headscale_mesh()
    return {
        "ok": True,
        "mode": mesh_info["mode"],
        "overlay_cidr": _mesh_cidr(),
        "local_node_id": _signer.key_id,
        "count": int(mesh_info["peer_count"]),
        "online_count": int(mesh_info["online_count"]),
        "peers": mesh_info["peers"],
    }


@router.get("/mesh/messages")
async def get_mesh_messages(
    peer: str | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
) -> dict[str, Any]:
    """Return signed AitherMesh P2P envelopes (filtered by peer or all)."""
    peer_label = str(peer or "").strip() or "all"
    messages = _store.get_mesh_messages(peer=peer, limit=limit)
    return {
        "ok": True,
        "peer": peer_label,
        "count": len(messages),
        "messages": messages,
    }


@router.post("/mesh/send", dependencies=[Depends(require_local_operator)])
async def send_mesh_envelope(request: Request, body: MeshEnvelopeCreate) -> dict[str, Any]:
    """Create and broadcast an Ed25519 awseal-signed P2P envelope onto AitherMesh + AitherFlux."""
    text = body.text.strip()
    if not text:
        raise HTTPException(status_code=400, detail="Envelope text cannot be empty")

    raw_recipient = (body.recipient or body.peer or "@mesh-all").strip()
    recipient = raw_recipient if raw_recipient == "@mesh-all" else _sanitize_actor(raw_recipient, fallback="@mesh-all")

    sender = _resolve_operator_name(request, True, body.sender) or "operator"
    now = time.time()
    created_at = _utc_iso(now)
    env_id = f"env_{uuid.uuid4().hex[:16]}"
    sender_node = _signer.key_id

    sign_payload = {
        "kind": "aithermesh.envelope",
        "id": env_id,
        "sender": sender,
        "sender_node": sender_node,
        "recipient": recipient,
        "text": text,
        "ts": round(now, 6),
    }
    signature = _signer.sign_envelope(sign_payload)

    envelope: dict[str, Any] = {
        "id": env_id,
        "sender": sender,
        "sender_node": sender_node,
        "recipient": recipient,
        "text": text,
        "signature": signature,
        "flux_published": False,
        "created_at": created_at,
        "ts": now,
    }

    _store.save_mesh_message(envelope)

    _stream_hub.publish(
        "aithermesh.envelope",
        {
            "type": "aithermesh.envelope",
            "recipient": recipient,
            "envelope": envelope,
            "ts": now,
        },
    )

    flux_ok = await _dispatch_flux_nonblocking(
        "aithermesh.envelope",
        {
            "id": env_id,
            "sender": sender,
            "sender_node": sender_node,
            "recipient": recipient,
            "text": text,
            "signature": signature,
            "created_at": created_at,
        },
        on_result=lambda ok: _store.update_mesh_flux_published(env_id, ok),
    )
    envelope["flux_published"] = flux_ok

    return {
        "ok": True,
        "envelope": envelope,
        "message": envelope,
    }


@router.get("/flux/stream")
async def stream_flux_events(
    request: Request,
    max_events: int | None = Query(default=None, ge=1, le=1000),
) -> StreamingResponse:
    """Real SSE stream merging live AitherFlux events with local Relay/Pin/Mesh events."""
    flux_info = await _probe_flux()
    keepalive_s = _keepalive_interval_s()
    upstream_stream_url = _env_str("AITHER_FLUX_STREAM_URL", "")

    async def _upstream_sse_relay(
        out_queue: asyncio.Queue[tuple[str, dict[str, Any]]],
        stop_event: asyncio.Event,
    ) -> None:
        if not upstream_stream_url:
            return
        verify = _flux_tls_verify()
        try:
            async with httpx.AsyncClient(timeout=None, verify=verify) as client:
                async with client.stream(
                    "GET",
                    upstream_stream_url,
                    headers={"Accept": "text/event-stream"},
                ) as resp:
                    if resp.status_code != 200:
                        return
                    current_event = "flux.upstream"
                    async for line in resp.aiter_lines():
                        if stop_event.is_set():
                            return
                        if line.startswith("event:"):
                            current_event = line[6:].strip() or "flux.upstream"
                        elif line.startswith("data:"):
                            raw_data = line[5:].strip()
                            if not raw_data:
                                continue
                            try:
                                parsed = json.loads(raw_data)
                                if not isinstance(parsed, dict):
                                    parsed = {"raw": parsed}
                            except Exception:
                                parsed = {"raw": raw_data}
                            parsed.setdefault("type", current_event)
                            parsed.setdefault("ts", time.time())
                            try:
                                out_queue.put_nowait((current_event, parsed))
                            except asyncio.QueueFull:
                                pass
        except Exception:
            return

    async def _event_generator() -> AsyncIterator[str]:
        q = _stream_hub.subscribe()
        stop_event = asyncio.Event()
        upstream_task: asyncio.Task[Any] | None = None
        if upstream_stream_url:
            upstream_task = asyncio.create_task(_upstream_sse_relay(q, stop_event))

        emitted = 0
        try:
            yield _format_sse(
                "connected",
                {
                    "type": "connected",
                    "flux_reachable": bool(flux_info["reachable"]),
                    "ts": time.time(),
                    "timestamp": _utc_iso(),
                },
            )
            emitted += 1
            if max_events is not None and emitted >= max_events:
                return

            while True:
                if await request.is_disconnected():
                    break
                try:
                    event_type, payload = await asyncio.wait_for(q.get(), timeout=keepalive_s)
                    yield _format_sse(event_type, payload)
                    emitted += 1
                    if max_events is not None and emitted >= max_events:
                        break
                except asyncio.TimeoutError:
                    if await request.is_disconnected():
                        break
                    yield ": ping\n\n"
        except asyncio.CancelledError:
            pass
        finally:
            stop_event.set()
            _stream_hub.unsubscribe(q)
            if upstream_task is not None:
                upstream_task.cancel()

    return StreamingResponse(
        _event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )
