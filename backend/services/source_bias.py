"""Source bias, factuality, geopolitical alignment, ownership, and Blindspot engine.

Provides Ground-News-style multi-perspective coverage analysis natively inside
ShadowBroker without relying on external scraping or proprietary APIs:

- Maps each news outlet (by feed name or article URL domain) to its 5-point
  political bias rating, 3-bucket partisan lens (left / center / right),
  factuality tier, ownership category (public / corporate / nonprofit /
  independent / state), and OSINT geopolitical alignment.
- Separates state-controlled media (``state_ru``, ``state_prc``, ``state_ir``)
  into a dedicated State-Aligned track so adversarial state wires never distort
  the independent Left / Center / Right partisan percentage bar.
- Flags coverage blindspots:
    * ``state_only`` — Carried exclusively by state-controlled media outlets
    * ``right`` — Left-dominated independent story (>=67% Left, 0% Right, >=2 rated)
    * ``left`` — Right-dominated independent story (>=67% Right, 0% Left, >=2 rated)
- Computes a deterministic cross-spectrum ``framing_diff`` (sentiment gap +
  distinct framing terms) when a cluster spans multiple lenses.
- Emits a one-click Ground News search URL for deeper cross-reference.
"""

from __future__ import annotations

import json
import logging
import re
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

_FACTUALITY_TIER = {
    "very_high": "high",
    "high": "high",
    "mostly_factual": "high",
    "mixed": "mixed",
    "low": "low",
}

_STATE_ALIGNMENTS = frozenset({"state_ru", "state_prc", "state_ir"})

_ALIGNMENT_LABELS = {
    "western": "WESTERN",
    "indo_pacific": "INDO-PAC",
    "mena": "MENA",
    "south_asia": "SOUTH ASIA",
    "latam": "LATAM",
    "africa": "AFRICA",
    "defense_osint": "DEFENSE/OSINT",
    "state_ru": "STATE-RU",
    "state_prc": "STATE-PRC",
    "state_ir": "STATE-IR",
    "hazard_official": "OFFICIAL",
    "independent": "INDEPENDENT",
}

_FRAMING_STOP_WORDS = frozenset({
    "a", "an", "the", "and", "or", "but", "in", "on", "at", "to", "for",
    "of", "with", "by", "from", "is", "are", "was", "were", "be", "been",
    "have", "has", "had", "will", "would", "could", "should", "may", "can",
    "this", "that", "these", "those", "it", "its", "not", "no", "as", "up",
    "out", "about", "into", "over", "after", "before", "between", "under",
    "more", "most", "new", "says", "said", "report", "reports", "amid",
    "near", "during", "while", "against", "their", "they", "his", "her",
})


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
            alignment = str(meta.get("alignment", "independent")).lower()
            is_state = alignment in _STATE_ALIGNMENTS
            ownership_cat = str(
                meta.get("ownership_category", "state" if is_state else "independent")
            ).lower()
            entry = {
                "canonical_name": name,
                "bias": bias,
                "bias_bucket": "state" if is_state else _BIAS_TO_BUCKET.get(bias, "unrated"),
                "factuality": str(meta.get("factuality", "unrated")).lower(),
                "alignment": alignment,
                "alignment_label": _ALIGNMENT_LABELS.get(alignment, "INDEPENDENT"),
                "ownership": str(meta.get("ownership", "")),
                "ownership_category": ownership_cat,
                "is_state_media": is_state,
            }
            by_name[name.lower().strip()] = entry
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
        "ownership_category": "independent",
        "is_state_media": False,
    }


def annotate_feeds(feeds: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Return a shallow copy of feed configs enriched with ``source_meta``."""
    annotated: list[dict[str, Any]] = []
    for feed in feeds:
        if not isinstance(feed, dict):
            continue
        item = dict(feed)
        item["source_meta"] = lookup_source_profile(
            str(feed.get("name", "")),
            str(feed.get("url", "")),
        )
        annotated.append(item)
    return annotated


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


def _headline_keywords(titles: list[str]) -> list[str]:
    words: list[str] = []
    seen: set[str] = set()
    for t in titles:
        for tok in re.findall(r"[a-z]{4,}", (t or "").lower()):
            if tok not in _FRAMING_STOP_WORDS and tok not in seen:
                seen.add(tok)
                words.append(tok)
    return words


def _compute_framing_diff(articles: list[dict[str, Any]]) -> dict[str, Any] | None:
    """Compare headline framing and sentiment across distinct editorial lenses."""
    groups: dict[str, list[dict[str, Any]]] = {
        "left": [],
        "center": [],
        "right": [],
        "state": [],
    }
    for art in articles:
        meta = art.get("source_meta") or {}
        bucket = meta.get("bias_bucket", "unrated")
        if bucket in groups:
            groups[bucket].append(art)

    # Prefer Independent vs. State comparison when state media is mixed with non-state,
    # otherwise Left vs. Right partisan framing comparison.
    side_a_label = ""
    side_b_label = ""
    side_a_arts: list[dict[str, Any]] = []
    side_b_arts: list[dict[str, Any]] = []

    indie_arts = groups["left"] + groups["center"] + groups["right"]
    if groups["state"] and indie_arts:
        side_a_label = "Independent"
        side_a_arts = indie_arts
        state_tags = sorted(
            {
                (a.get("source_meta") or {}).get("alignment_label", "STATE")
                for a in groups["state"]
            }
        )
        side_b_label = "/".join(state_tags)
        side_b_arts = groups["state"]
    elif groups["left"] and groups["right"]:
        side_a_label = "Left"
        side_a_arts = groups["left"]
        side_b_label = "Right"
        side_b_arts = groups["right"]
    else:
        return None

    kw_a = _headline_keywords([str(a.get("title", "")) for a in side_a_arts])
    kw_b = _headline_keywords([str(a.get("title", "")) for a in side_b_arts])
    set_a, set_b = set(kw_a), set(kw_b)
    uniq_a = [w for w in kw_a if w not in set_b][:3]
    uniq_b = [w for w in kw_b if w not in set_a][:3]

    # Sentiment delta if VADER scores were attached or compute lazily
    try:
        from services.oracle_service import compute_sentiment

        sent_a = sum(compute_sentiment(str(a.get("title", ""))) for a in side_a_arts) / len(
            side_a_arts
        )
        sent_b = sum(compute_sentiment(str(a.get("title", ""))) for a in side_b_arts) / len(
            side_b_arts
        )
    except Exception:
        sent_a, sent_b = 0.0, 0.0

    summary_parts: list[str] = []
    if uniq_a and uniq_b:
        summary_parts.append(
            f"{side_a_label} emphasizes {', '.join(uniq_a[:2])}; "
            f"{side_b_label} emphasizes {', '.join(uniq_b[:2])}"
        )
    delta = round(sent_a - sent_b, 2)
    if abs(delta) >= 0.15:
        summary_parts.append(
            f"tone gap {side_a_label} ({sent_a:+.2f}) vs {side_b_label} ({sent_b:+.2f})"
        )

    if not summary_parts:
        return None

    return {
        "side_a": side_a_label,
        "side_b": side_b_label,
        "side_a_terms": uniq_a,
        "side_b_terms": uniq_b,
        "side_a_sentiment": round(sent_a, 2),
        "side_b_sentiment": round(sent_b, 2),
        "summary": " · ".join(summary_parts),
    }


def compute_coverage_profile(
    articles: list[dict[str, Any]],
    headline: str = "",
    risk_score: int = 1,
) -> dict[str, Any]:
    """Compute Ground-News-style coverage spectrum, ownership, factuality, and Blindspot."""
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

    # Separate state-controlled media from independent L/C/R partisan percentages
    independent_profiles = [p for p in profiles if not p.get("is_state_media")]
    left_count = sum(1 for p in independent_profiles if p["bias_bucket"] == "left")
    center_count = sum(1 for p in independent_profiles if p["bias_bucket"] == "center")
    right_count = sum(1 for p in independent_profiles if p["bias_bucket"] == "right")
    rated_count = left_count + center_count + right_count
    left_pct, center_pct, right_pct = _round_percentages(
        (left_count, center_count, right_count)
    )

    bias_detail = {
        "left": sum(1 for p in independent_profiles if p.get("bias") == "left"),
        "lean_left": sum(1 for p in independent_profiles if p.get("bias") == "lean_left"),
        "center": sum(1 for p in independent_profiles if p.get("bias") == "center"),
        "lean_right": sum(1 for p in independent_profiles if p.get("bias") == "lean_right"),
        "right": sum(1 for p in independent_profiles if p.get("bias") == "right"),
    }

    alignment_counts: dict[str, int] = {}
    ownership_counts: dict[str, int] = {}
    factuality_counts: dict[str, int] = {"high": 0, "mixed": 0, "low": 0}
    for p in profiles:
        al = p.get("alignment", "independent")
        alignment_counts[al] = alignment_counts.get(al, 0) + 1
        oc = p.get("ownership_category", "independent")
        ownership_counts[oc] = ownership_counts.get(oc, 0) + 1
        ft = _FACTUALITY_TIER.get(p.get("factuality", ""))
        if ft:
            factuality_counts[ft] += 1

    state_media_count = sum(1 for p in profiles if p.get("is_state_media"))
    state_media_pct = round((state_media_count * 100) / source_count) if source_count else 0

    # Blindspot detection (state media never inflates L/R partisan blindspots)
    blindspot: dict[str, str] | None = None
    if source_count > 0 and state_media_count == source_count:
        state_tags = sorted(
            {p["alignment_label"] for p in profiles if p.get("is_state_media")}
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
                f"0% Right across {rated_count} independent rated sources)."
            ),
        }
    elif rated_count >= 2 and right_pct >= 67 and left_count == 0:
        blindspot = {
            "type": "left",
            "label": "BLINDSPOT: LEFT",
            "reason": (
                f"Disproportionately covered by Right-leaning outlets ({right_pct}% Right, "
                f"0% Left across {rated_count} independent rated sources)."
            ),
        }

    framing_diff = _compute_framing_diff(articles)

    return {
        "source_count": source_count,
        "rated_count": rated_count,
        "left_count": left_count,
        "center_count": center_count,
        "right_count": right_count,
        "left_pct": left_pct,
        "center_pct": center_pct,
        "right_pct": right_pct,
        "bias_detail": bias_detail,
        "factuality_summary": _summarize_factuality(profiles),
        "factuality_counts": factuality_counts,
        "ownership_counts": ownership_counts,
        "alignment_counts": alignment_counts,
        "state_media_count": state_media_count,
        "state_media_pct": state_media_pct,
        "uncorroborated": source_count == 1 and risk_score >= 7,
        "blindspot": blindspot,
        "framing_diff": framing_diff,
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
