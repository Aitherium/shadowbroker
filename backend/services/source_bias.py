"""Source bias, factuality, geopolitical alignment, and Blindspot engine.

Provides Ground-News-style multi-perspective coverage analysis natively inside
ShadowBroker without relying on external scraping or proprietary APIs:

- Maps each news outlet (by feed name or article URL domain) to its political
  bias bucket (left / center / right), factuality tier, ownership label, and
  OSINT geopolitical alignment (western, state_ru, state_prc, mena,
  indo_pacific, defense_osint, etc.).
- Computes per-story coverage splits deduplicated by outlet.
- Flags coverage blindspots:
    * ``right`` — Left-dominated story (≥67% Left, 0% Right, ≥2 rated sources)
    * ``left`` — Right-dominated story (≥67% Right, 0% Left, ≥2 rated sources)
    * ``state_only`` — Carried exclusively by state-controlled media outlets
- Emits a one-click Ground News search URL for deeper cross-reference.
"""

from __future__ import annotations

import json
import logging
from functools import lru_cache
from pathlib import Path
from typing import Any
from urllib.parse import quote_plus, urlparse

logger = logging.getLogger(__name__)

RATINGS_PATH = Path(__file__).parent.parent / "config" / "source_ratings.json"

_BIAS_TO_BUCKET = {
    "left": "left",
    "lean_left": "left",
    "center": "center",
    "lean_right": "right",
    "right": "right",
}

_FACTUALITY_RANK = {
    "very_high": 5,
    "high": 4,
    "mostly_factual": 3,
    "mixed": 2,
    "low": 1,
}

_STATE_ALIGNMENTS = frozenset({"state_ru", "state_prc", "state_ir"})

_ALIGNMENT_LABELS = {
    "western": "WESTERN",
    "indo_pacific": "INDO-PAC",
    "mena": "MENA",
    "south_asia": "SOUTH ASIA",
    "latam": "LATAM",
    "defense_osint": "DEFENSE/OSINT",
    "state_ru": "STATE-RU",
    "state_prc": "STATE-PRC",
    "state_ir": "STATE-IR",
    "hazard_official": "OFFICIAL",
    "independent": "INDEPENDENT",
}


def _extract_host(url: str) -> str:
    if not url:
        return ""
    try:
        host = (urlparse(url).hostname or "").lower().strip()
        if host.startswith("www."):
            host = host[4:]
        return host
    except ValueError:
        return ""


@lru_cache(maxsize=1)
def _load_registry() -> tuple[dict[str, dict[str, Any]], dict[str, dict[str, Any]]]:
    """Load source ratings indexed by lowercase name and by domain."""
    by_name: dict[str, dict[str, Any]] = {}
    by_domain: dict[str, dict[str, Any]] = {}
    try:
        raw = json.loads(RATINGS_PATH.read_text(encoding="utf-8"))
        sources = raw.get("sources", {})
        if not isinstance(sources, dict):
            return by_name, by_domain
        for name, meta in sources.items():
            if not isinstance(meta, dict):
                continue
            bias = str(meta.get("bias", "unrated")).lower()
            entry = {
                "canonical_name": name,
                "bias": bias,
                "bias_bucket": _BIAS_TO_BUCKET.get(bias, "unrated"),
                "factuality": str(meta.get("factuality", "unrated")).lower(),
                "alignment": str(meta.get("alignment", "independent")).lower(),
                "alignment_label": _ALIGNMENT_LABELS.get(
                    str(meta.get("alignment", "independent")).lower(),
                    "INDEPENDENT",
                ),
                "ownership": str(meta.get("ownership", "")),
                "is_state_media": str(meta.get("alignment", "")).lower() in _STATE_ALIGNMENTS,
            }
            by_name[name.lower().strip()] = entry
            # Also allow compact alphanumeric key (e.g. "al jazeera" -> "aljazeera")
            compact = "".join(ch for ch in name.lower() if ch.isalnum())
            if compact:
                by_name.setdefault(compact, entry)
            for dom in meta.get("domains", []) or []:
                dom_clean = str(dom).lower().strip()
                if dom_clean.startswith("www."):
                    dom_clean = dom_clean[4:]
                if dom_clean:
                    by_domain[dom_clean] = entry
    except (OSError, json.JSONDecodeError, ValueError) as exc:
        logger.warning("Failed to load source_ratings.json: %s", exc)
    return by_name, by_domain


def lookup_source_profile(source_name: str, link: str = "") -> dict[str, Any]:
    """Resolve bias, factuality, ownership, and alignment for a source/URL."""
    by_name, by_domain = _load_registry()

    name_clean = (source_name or "").strip()
    name_lower = name_clean.lower()
    if name_lower in by_name:
        return dict(by_name[name_lower])

    compact = "".join(ch for ch in name_lower if ch.isalnum())
    if compact and compact in by_name:
        return dict(by_name[compact])

    host = _extract_host(link)
    if host:
        if host in by_domain:
            return dict(by_domain[host])
        # Subdomain match (e.g. "edition.cnn.com" -> "cnn.com")
        parts = host.split(".")
        for i in range(1, len(parts) - 1):
            suffix = ".".join(parts[i:])
            if suffix in by_domain:
                return dict(by_domain[suffix])

    return {
        "canonical_name": name_clean or "Unknown",
        "bias": "unrated",
        "bias_bucket": "unrated",
        "factuality": "unrated",
        "alignment": "independent",
        "alignment_label": "INDEPENDENT",
        "ownership": "",
        "is_state_media": False,
    }


def build_ground_news_url(headline: str) -> str:
    """Build a direct Ground News search URL for a headline."""
    q = " ".join((headline or "").split())[:140]
    return f"https://ground.news/search?q={quote_plus(q)}" if q else "https://ground.news/"


def _round_percentages(counts: tuple[int, int, int]) -> tuple[int, int, int]:
    """Convert (left, center, right) counts into integer percentages summing to 100."""
    total = sum(counts)
    if total <= 0:
        return (0, 0, 0)
    raw = [(c * 100.0) / total for c in counts]
    floors = [int(v) for v in raw]
    remainder = 100 - sum(floors)
    # Largest-remainder allocation so percentages always sum cleanly to 100
    order = sorted(range(3), key=lambda idx: raw[idx] - floors[idx], reverse=True)
    for idx in order[:remainder]:
        floors[idx] += 1
    return (floors[0], floors[1], floors[2])


def _summarize_factuality(profiles: list[dict[str, Any]]) -> str:
    ranks = [
        _FACTUALITY_RANK[p["factuality"]]
        for p in profiles
        if p.get("factuality") in _FACTUALITY_RANK
    ]
    if not ranks:
        return "UNRATED"
    avg = sum(ranks) / len(ranks)
    if avg >= 4.5:
        return "VERY HIGH"
    if avg >= 3.5:
        return "HIGH"
    if avg >= 2.5:
        return "MOSTLY FACTUAL"
    if avg >= 1.5:
        return "MIXED"
    return "LOW"


def compute_coverage_profile(
    articles: list[dict[str, Any]],
    headline: str = "",
    risk_score: int = 1,
) -> dict[str, Any]:
    """Compute Ground-News-style coverage spectrum and Blindspot flags for a cluster."""
    # Deduplicate by canonical outlet name so one outlet publishing 2 updates
    # doesn't inflate its weight in the spectrum bar.
    unique_profiles: dict[str, dict[str, Any]] = {}
    for art in articles:
        src = str(art.get("source", "")).strip()
        link = str(art.get("link", "")).strip()
        prof = lookup_source_profile(src, link)
        art["source_meta"] = prof
        key = prof["canonical_name"].lower() if prof["canonical_name"] else src.lower()
        if key and key not in unique_profiles:
            unique_profiles[key] = prof

    profiles = list(unique_profiles.values())
    source_count = len(profiles)

    left_count = sum(1 for p in profiles if p["bias_bucket"] == "left")
    center_count = sum(1 for p in profiles if p["bias_bucket"] == "center")
    right_count = sum(1 for p in profiles if p["bias_bucket"] == "right")
    rated_count = left_count + center_count + right_count
    left_pct, center_pct, right_pct = _round_percentages(
        (left_count, center_count, right_count)
    )

    alignment_counts: dict[str, int] = {}
    for p in profiles:
        al = p.get("alignment", "independent")
        alignment_counts[al] = alignment_counts.get(al, 0) + 1

    state_media_count = sum(1 for p in profiles if p.get("is_state_media"))
    state_media_pct = round((state_media_count * 100) / source_count) if source_count else 0

    # Blindspot detection (ordered by OSINT salience)
    blindspot: dict[str, str] | None = None
    if source_count > 0 and state_media_count == source_count:
        state_tags = sorted(
            {
                p["alignment_label"]
                for p in profiles
                if p.get("is_state_media")
            }
        )
        blindspot = {
            "type": "state_only",
            "label": "STATE MEDIA ONLY",
            "reason": (
                f"Reported only by state-controlled media ({', '.join(state_tags)}); "
                "no independent corroboration yet."
            ),
        }
    elif rated_count >= 2 and left_pct >= 67 and right_count == 0:
        blindspot = {
            "type": "right",
            "label": "BLINDSPOT: RIGHT",
            "reason": (
                f"Disproportionately covered by Left-leaning outlets ({left_pct}% Left, "
                f"0% Right across {rated_count} rated sources)."
            ),
        }
    elif rated_count >= 2 and right_pct >= 67 and left_count == 0:
        blindspot = {
            "type": "left",
            "label": "BLINDSPOT: LEFT",
            "reason": (
                f"Disproportionately covered by Right-leaning outlets ({right_pct}% Right, "
                f"0% Left across {rated_count} rated sources)."
            ),
        }

    return {
        "source_count": source_count,
        "rated_count": rated_count,
        "left_count": left_count,
        "center_count": center_count,
        "right_count": right_count,
        "left_pct": left_pct,
        "center_pct": center_pct,
        "right_pct": right_pct,
        "factuality_summary": _summarize_factuality(profiles),
        "alignment_counts": alignment_counts,
        "state_media_count": state_media_count,
        "state_media_pct": state_media_pct,
        "uncorroborated": source_count == 1 and risk_score >= 7,
        "blindspot": blindspot,
        "ground_news_url": build_ground_news_url(headline),
    }


def enrich_item_coverage(item: dict[str, Any]) -> dict[str, Any]:
    """Attach ``source_meta`` and ``coverage`` to a news cluster item in-place."""
    articles = item.get("articles")
    if not isinstance(articles, list) or not articles:
        articles = [
            {
                "title": item.get("title", ""),
                "link": item.get("link", ""),
                "published": item.get("published", ""),
                "source": item.get("source", ""),
                "risk_score": item.get("risk_score", 1),
                "coords": item.get("coords"),
            }
        ]

    coverage = compute_coverage_profile(
        articles,
        headline=str(item.get("title", "")),
        risk_score=int(item.get("risk_score", 1) or 1),
    )
    lead_meta = lookup_source_profile(
        str(item.get("source", "")),
        str(item.get("link", "")),
    )
    item["source_meta"] = lead_meta
    item["coverage"] = coverage
    return item
