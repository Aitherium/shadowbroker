"""Tests for native Ground-News-style coverage spectrum, Blindspot, and clustering."""

from services.fetchers.news import cluster_articles
from services.news_feed_config import DEFAULT_FEEDS
from services.oracle_service import enrich_news_items
from services.source_bias import (
    annotate_feeds,
    build_ground_news_url,
    compute_coverage_profile,
    lookup_source_profile,
)


class TestSourceRegistry:
    def test_all_default_feeds_have_known_ratings(self):
        for feed in DEFAULT_FEEDS:
            prof = lookup_source_profile(feed["name"], feed["url"])
            assert prof["bias_bucket"] in {"left", "center", "right", "state"}, (
                f"Default feed {feed['name']} missing bias rating"
            )
            assert prof["factuality"] != "unrated", (
                f"Default feed {feed['name']} missing factuality rating"
            )
            assert prof["ownership_category"] in {
                "public",
                "corporate",
                "nonprofit",
                "independent",
                "state",
            }

    def test_domain_fallback_lookup_for_custom_feed_name(self):
        prof = lookup_source_profile(
            "My Custom Reuters Feed",
            "https://www.reuters.com/world/europe/some-story/",
        )
        assert prof["canonical_name"] == "Reuters"
        assert prof["bias_bucket"] == "center"
        assert prof["factuality"] == "very_high"
        assert prof["ownership_category"] == "corporate"

    def test_subdomain_fallback_lookup(self):
        prof = lookup_source_profile(
            "Breaking Wire",
            "https://edition.cnn.com/2026/12/01/world/example/index.html",
        )
        assert prof["canonical_name"] == "CNN"
        assert prof["bias_bucket"] == "left"

    def test_annotate_feeds_attaches_source_meta(self):
        annotated = annotate_feeds(
            [
                {"name": "BBC", "url": "https://feeds.bbci.co.uk/news/world/rss.xml", "weight": 3},
                {"name": "TASS", "url": "https://tass.com/rss/v2.xml", "weight": 2},
            ]
        )
        assert annotated[0]["source_meta"]["bias_bucket"] == "center"
        assert annotated[1]["source_meta"]["bias_bucket"] == "state"
        assert annotated[1]["source_meta"]["is_state_media"] is True

    def test_unknown_source_returns_safe_unrated_profile(self):
        prof = lookup_source_profile("Random Blog", "https://example.invalid/post")
        assert prof["bias_bucket"] == "unrated"
        assert prof["is_state_media"] is False


class TestCoverageAndBlindspot:
    def test_balanced_multi_spectrum_story_has_no_blindspot(self):
        articles = [
            {"title": "G7 leaders agree on trade pact", "source": "NYT", "link": "https://nytimes.com/a"},
            {"title": "G7 nations finalize trade agreement", "source": "BBC", "link": "https://bbc.co.uk/b"},
            {"title": "G7 tariff deal faces business pushback", "source": "WSJ World", "link": "https://wsj.com/c"},
        ]
        cov = compute_coverage_profile(articles, headline="G7 leaders agree on trade pact")
        assert cov["source_count"] == 3
        assert cov["rated_count"] == 3
        assert cov["left_pct"] + cov["center_pct"] + cov["right_pct"] == 100
        assert cov["left_count"] == 1
        assert cov["center_count"] == 1
        assert cov["right_count"] == 1
        assert cov["blindspot"] is None
        assert cov["factuality_summary"] == "HIGH"
        assert cov["factuality_counts"]["high"] == 3
        assert cov["ownership_counts"]["corporate"] == 2
        assert cov["ownership_counts"]["public"] == 1
        assert cov["bias_detail"]["lean_left"] == 1
        assert cov["bias_detail"]["lean_right"] == 1
        assert cov["framing_diff"] is not None
        assert cov["framing_diff"]["side_a"] == "Left"
        assert cov["framing_diff"]["side_b"] == "Right"
        assert cov["ground_news_url"].startswith("https://ground.news/search?q=")

    def test_state_media_excluded_from_partisan_denominator_and_no_false_blindspot(self):
        # 1 Western Right outlet + 1 Russian state wire should NOT trigger BLINDSPOT: LEFT
        articles = [
            {
                "title": "Russia warns diplomats to flee Kyiv after daylight strike",
                "source": "Fox News World",
                "link": "https://foxnews.com/1",
            },
            {
                "title": "Moscow issues warning to foreign embassies in Kiev",
                "source": "TASS",
                "link": "https://tass.com/2",
            },
        ]
        cov = compute_coverage_profile(articles, headline="Russia warns diplomats to flee Kyiv")
        assert cov["source_count"] == 2
        assert cov["state_media_count"] == 1
        assert cov["rated_count"] == 1  # only Fox News counts in independent L/C/R
        assert cov["right_count"] == 1
        assert cov["blindspot"] is None  # not >=2 independent sources
        assert cov["framing_diff"] is not None
        assert cov["framing_diff"]["side_a"] == "Independent"
        assert "STATE-RU" in cov["framing_diff"]["side_b"]

    def test_deduplicates_multiple_articles_from_same_outlet(self):
        articles = [
            {"source": "Guardian", "link": "https://theguardian.com/1"},
            {"source": "Guardian", "link": "https://theguardian.com/2"},
            {"source": "WSJ World", "link": "https://wsj.com/1"},
        ]
        cov = compute_coverage_profile(articles, headline="Sanctions package announced")
        assert cov["source_count"] == 2
        assert cov["left_pct"] == 50
        assert cov["right_pct"] == 50
        assert cov["blindspot"] is None

    def test_detects_right_blindspot_when_left_dominated(self):
        articles = [
            {"source": "Guardian", "link": "https://theguardian.com/1"},
            {"source": "NPR", "link": "https://npr.org/2"},
            {"source": "NYT", "link": "https://nytimes.com/3"},
        ]
        cov = compute_coverage_profile(articles, headline="Climate summit funding gap")
        assert cov["left_pct"] == 100
        assert cov["right_pct"] == 0
        assert cov["blindspot"] is not None
        assert cov["blindspot"]["type"] == "right"
        assert cov["blindspot"]["label"] == "BLINDSPOT: RIGHT"

    def test_detects_left_blindspot_when_right_dominated(self):
        articles = [
            {"source": "Fox News World", "link": "https://foxnews.com/1"},
            {"source": "New York Post", "link": "https://nypost.com/2"},
            {"source": "National Review", "link": "https://nationalreview.com/3"},
        ]
        cov = compute_coverage_profile(articles, headline="Border patrol intercept surge")
        assert cov["right_pct"] == 100
        assert cov["left_pct"] == 0
        assert cov["blindspot"] is not None
        assert cov["blindspot"]["type"] == "left"
        assert cov["blindspot"]["label"] == "BLINDSPOT: LEFT"

    def test_detects_state_media_only_blindspot_with_zero_partisan_pct(self):
        articles = [
            {"source": "TASS", "link": "https://tass.com/defense/1"},
            {"source": "Global Times", "link": "https://globaltimes.cn/world/2"},
        ]
        cov = compute_coverage_profile(
            articles,
            headline="Joint naval patrol announced in Pacific",
            risk_score=7,
        )
        assert cov["state_media_count"] == 2
        assert cov["state_media_pct"] == 100
        assert cov["rated_count"] == 0
        assert cov["left_pct"] == 0 and cov["center_pct"] == 0 and cov["right_pct"] == 0
        assert cov["blindspot"] is not None
        assert cov["blindspot"]["type"] == "state_only"
        assert cov["blindspot"]["label"] == "STATE MEDIA ONLY"

    def test_ground_news_url_encoding(self):
        url = build_ground_news_url("Drone strike hits port in Odessa & Black Sea")
        assert url == "https://ground.news/search?q=Drone+strike+hits+port+in+Odessa+%26+Black+Sea"


class TestStoryClustering:
    def test_unrelated_same_country_stories_do_not_merge(self):
        raw = [
            {
                "title": "Taiwan semiconductor exports hit quarterly record in Taipei",
                "summary": "Chipmakers reported strong global demand for AI processors.",
                "link": "https://cna.example/1",
                "published": "",
                "source": "CNA",
                "risk_score": 1,
                "coords": [23.697, 120.960],
            },
            {
                "title": "Military warships conduct artillery drills near Taiwan strait",
                "summary": "Amphibious destroyers fired live rounds during maritime exercises.",
                "link": "https://twz.example/2",
                "published": "",
                "source": "The War Zone",
                "risk_score": 7,
                "coords": [24.0, 119.5],
            },
        ]
        clusters = cluster_articles(raw, {"CNA": 3, "The War Zone": 4})
        assert len(clusters) == 2

    def test_paraphrased_kyiv_strike_headlines_merge_via_tfidf_summary(self):
        raw = [
            {
                "title": "UK ambassador's residence in Kyiv damaged as Russia pounds Ukraine",
                "summary": "Daylight Russian missile strikes hit central Kyiv near diplomatic buildings.",
                "link": "https://pbs.org/1",
                "published": "",
                "source": "PBS NewsHour",
                "risk_score": 7,
                "coords": [50.450, 30.523],
            },
            {
                "title": "Russia warns diplomats to flee Kyiv as deadly daylight strike damages embassy",
                "summary": "Russian missiles damaged the UK diplomatic residence in central Kyiv.",
                "link": "https://foxnews.com/2",
                "published": "",
                "source": "Fox News World",
                "risk_score": 7,
                "coords": [50.450, 30.523],
            },
        ]
        clusters = cluster_articles(raw, {"PBS NewsHour": 4, "Fox News World": 3})
        assert len(clusters) == 1
        assert clusters[0]["cluster_count"] == 2
        enrich_news_items(clusters, {"PBS NewsHour": 4, "Fox News World": 3}, [])
        assert clusters[0]["coverage"]["left_pct"] == 50
        assert clusters[0]["coverage"]["right_pct"] == 50
        assert clusters[0]["coverage"]["blindspot"] is None

    def test_same_story_across_different_capitals_merges(self):
        raw = [
            {
                "title": "Ukraine drone attack damages refinery near Voronezh overnight",
                "summary": "Emergency crews contained a fire after unmanned aerial strikes in Voronezh.",
                "link": "https://bbc.co.uk/1",
                "published": "",
                "source": "BBC",
                "risk_score": 7,
                "coords": [49.487, 31.272],
            },
            {
                "title": "Voronezh refinery damaged after overnight Ukraine drone attack",
                "summary": "Regional officials confirmed damage to an oil depot in Voronezh.",
                "link": "https://tass.com/2",
                "published": "",
                "source": "TASS",
                "risk_score": 7,
                "coords": [61.524, 105.318],
            },
        ]
        clusters = cluster_articles(raw, {"BBC": 3, "TASS": 2})
        assert len(clusters) == 1
        assert clusters[0]["cluster_count"] == 2
        enrich_news_items(clusters, {"BBC": 3, "TASS": 2}, [])
        assert clusters[0]["coverage"]["source_count"] == 2
        assert clusters[0]["coverage"]["state_media_count"] == 1
        assert clusters[0]["coverage"]["rated_count"] == 1
        assert "MIXED:" in clusters[0]["machine_assessment"]
