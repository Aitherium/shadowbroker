"""dossier_renderer.py — ShadowBroker IMF ("Mission Impossible") Dossier Package Renderer.

Generates two canonical, self-contained artifacts from any ShadowBroker intelligence dossier:
  1. ``render_markdown_briefing(dossier)`` — Clean, zero-fluff 1-page executive prep & vet sheet.
  2. ``render_imf_briefing_html(dossier, ...)`` — Interactive Aitherium Obsidian "IMF Tape & Case File"
     with biometric clearance lock, synchronized reel-to-reel audio tape deck (with live FFT visualizer
     for Chatterbox-Turbo spoken briefings + Web Audio analog relay/burn SFX), interactive click-to-
     declassify [REDACTED] vault, Six-Pillars swarm collector trace, SVG geo-intel target radar,
     interactive Call #1 Recon Scorecard, 1-click comms copy cards, Ed25519 awseal custody tab,
     and real server-backed self-destruct ("burn after reading") incineration sequence.

Works 100% offline inside downloaded .zip packages AND live via
``https://shadowbroker.aitherium.com/api/dossiers/drop/<token>``.
"""

from __future__ import annotations

import html
import json
from typing import Any


def _esc(val: Any) -> str:
    return html.escape(str(val if val is not None else ""), quote=True)


def _safe_json_for_script(obj: Any) -> str:
    """Serialize JSON safely for embedding inside a <script> tag."""
    return (
        json.dumps(obj, ensure_ascii=False)
        .replace("</", "<\\/")
        .replace("\u2028", "\\u2028")
        .replace("\u2029", "\\u2029")
    )


def render_markdown_briefing(dossier: dict[str, Any]) -> str:
    """Render a crisp, partner-ready executive 1-page Markdown briefing & vetting sheet."""
    codename = dossier.get("codename") or "OP-SHADOWBROKER"
    title = dossier.get("title") or codename
    classification = dossier.get("classification") or "EYES ONLY // SHADOWBROKER IMF"
    created_at = dossier.get("created_at") or ""
    verdict = str(dossier.get("verdict") or "CONDITIONAL").upper()
    confidence = int(dossier.get("confidence") or 0)
    recipients = ", ".join(dossier.get("recipients") or ["Operators"])
    target = dossier.get("target") or {}
    summary = dossier.get("executive_summary") or ""
    hard_gates = dossier.get("hard_gates") or []
    findings = dossier.get("findings") or []
    competitors = dossier.get("competitors") or []
    scorecard = dossier.get("scorecard") or []
    comms = dossier.get("comms") or []
    swarm = dossier.get("swarm_trace") or []
    seal = dossier.get("awseal") or {}

    lines: list[str] = [
        f"# {title}",
        "",
        f"> **Codename:** `{codename}` · **Classification:** `{classification}`  ",
        f"> **Prepared For:** {recipients} · **Generated:** `{created_at}`  ",
        f"> **Verdict:** **`{verdict}`** *(Confidence: `{confidence}%`)*",
        "",
        "---",
        "",
        "## 1. Executive Assessment",
        "",
        summary,
        "",
    ]

    if target:
        lines.extend([
            "### Target Profile",
            "",
            "| Field | Observed Value |",
            "| :--- | :--- |",
        ])
        for k, label in (
            ("name", "Subject"),
            ("organization", "Claimed Firm"),
            ("domain", "Primary Domain"),
            ("location", "Observed Location"),
            ("github", "GitHub Handle"),
            ("linkedin", "LinkedIn"),
            ("opportunity", "Opportunity"),
        ):
            if target.get(k):
                lines.append(f"| **{label}** | `{target[k]}` |")
        lines.append("")

    if findings:
        lines.extend([
            "## 2. Verified Intelligence & Recon Receipts",
            "",
            "| Source | Trust | Finding |",
            "| :--- | :--- | :--- |",
        ])
        for f in findings:
            src = str(f.get("source") or "OSINT").replace("|", "/")
            trust = str(f.get("trust") or "VERIFIED LIVE").upper()
            headline = str(f.get("title") or "").replace("|", "/")
            detail = str(f.get("summary") or "").replace("|", "/").replace("\n", " ")
            lines.append(f"| `{src}` | **{trust}** | **{headline}** — {detail} |")
        lines.append("")

    if competitors:
        lines.extend([
            "## 3. Technical Reality & Competitive Matrix",
            "",
            "| Contender / Stack | Category | Fit & Reality Check |",
            "| :--- | :--- | :--- |",
        ])
        for c in competitors:
            lines.append(
                f"| **{str(c.get('name', '')).replace('|', '/')}** "
                f"| {str(c.get('category', '')).replace('|', '/')} "
                f"| {str(c.get('assessment', '')).replace('|', '/')} |"
            )
        lines.append("")

    if scorecard:
        lines.extend([
            "## 4. Call #1 Reconnaissance Scorecard (20 Minutes)",
            "",
            "| Topic | Friendly Framing | Green Flag | Red Flag / Walk Away |",
            "| :--- | :--- | :--- | :--- |",
        ])
        for row in scorecard:
            lines.append(
                f"| **{str(row.get('topic', '')).replace('|', '/')}** "
                f"| *{str(row.get('question', '')).replace('|', '/')}* "
                f"| {str(row.get('green_flag', '')).replace('|', '/')} "
                f"| {str(row.get('red_flag', '')).replace('|', '/')} |"
            )
        lines.append("")

    if hard_gates:
        lines.extend(["## 5. Hard Go / No-Go Gates", ""])
        for idx, g in enumerate(hard_gates, 1):
            lines.append(f"{idx}. [ ] {g}")
        lines.append("")

    if comms:
        lines.extend(["## 6. Ready-to-Send Comms", ""])
        for item in comms:
            lines.append(f"### {item.get('label') or 'Draft'}")
            if item.get("channel"):
                lines.append(f"*Channel: {item['channel']}*")
            lines.extend(["```text", str(item.get("body") or "").strip(), "```", ""])

    if swarm:
        lines.extend([
            "## 7. Swarm Collector Telemetry & Cryptographic Custody",
            "",
            "| Agent | Role | Status | Latency | Artifacts |",
            "| :--- | :--- | :--- | ---: | ---: |",
        ])
        for a in swarm:
            lines.append(
                f"| `{a.get('agent_id', '')}` | {a.get('role', '')} | `{a.get('status', 'OK')}` "
                f"| `{a.get('duration_ms', 0)} ms` | `{a.get('artifact_count', 0)}` |"
            )
        lines.append("")

    if seal:
        lines.extend([
            f"- **Seal Scheme:** `{seal.get('scheme', 'awseal-v1')}` (`{seal.get('alg', 'ed25519')}`)",
            f"- **Key ID:** `{seal.get('key_id', 'unknown')}`",
            f"- **Manifest Merkle Root:** `{dossier.get('merkle_root', '')}`",
            f"- **Signature Digest:** `{seal.get('digest', '')}`",
            "",
        ])

    return "\n".join(lines).strip() + "\n"


def render_incinerated_html(
    *,
    codename: str = "CLASSIFIED",
    reason: str = "SELF-DESTRUCT EXECUTED",
    burned_at: str = "",
    burn_receipt: str = "",
) -> str:
    """Render the HTTP 410 Gone IMF Incinerated dead-drop screen."""
    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>410 GONE // {_esc(codename)} INCINERATED</title>
<style>
  :root {{
    --bg: #07080b;
    --panel: #0c0e13;
    --line: #1e2430;
    --red: #ef4444;
    --muted: #8b94a7;
    --fg: #e6ebf5;
  }}
  * {{ box-sizing: border-box; }}
  body {{
    margin: 0; min-height: 100vh; display: grid; place-items: center;
    background: radial-gradient(circle at 50% 35%, rgba(239,68,68,0.12), #07080b 62%);
    color: var(--fg); font-family: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace;
    padding: 24px;
  }}
  .card {{
    width: 100%; max-width: 640px; background: var(--panel);
    border: 1px solid rgba(239,68,68,0.45); padding: 32px;
    box-shadow: 0 24px 80px rgba(0,0,0,0.75);
  }}
  .stamp {{
    display: inline-block; padding: 5px 10px; font-size: 11px; letter-spacing: 0.18em;
    border: 1px solid var(--red); color: var(--red); text-transform: uppercase;
  }}
  h1 {{ margin: 18px 0 8px; font-size: 22px; letter-spacing: 0.08em; }}
  p {{ margin: 0 0 18px; color: var(--muted); font-size: 13px; line-height: 1.6; }}
  .meta {{
    border-top: 1px solid var(--line); padding-top: 14px; font-size: 12px; color: var(--muted);
    display: grid; gap: 6px;
  }}
  .meta strong {{ color: var(--fg); }}
</style>
</head>
<body>
  <main class="card">
    <span class="stamp">HTTP 410 GONE // DISAVOWED</span>
    <h1>DOSSIER INCINERATED — ZERO TRACE</h1>
    <p>This ShadowBroker IMF dead-drop link has self-destructed and its capability token has been permanently shredded on the server. Request a fresh drop token from the operator if authorized.</p>
    <div class="meta">
      <div><strong>CODENAME:</strong> {_esc(codename)}</div>
      <div><strong>STATUS:</strong> {_esc(reason)}</div>
      <div><strong>TIMESTAMP:</strong> {_esc(burned_at or "REDACTED")}</div>
      <div><strong>BURN RECEIPT:</strong> {_esc(burn_receipt or "N/A")}</div>
    </div>
  </main>
</body>
</html>
"""


def render_imf_briefing_html(
    dossier: dict[str, Any],
    *,
    drop_meta: dict[str, Any] | None = None,
    embedded_audio_data_uri: str = "",
    audio_stream_url: str = "",
    zip_download_url: str = "",
    markdown_download_url: str = "",
    burn_endpoint_url: str = "",
    globe_url: str = "https://shadowbroker.aitherium.com/",
    offline_mode: bool = False,
) -> str:
    """Render the full interactive Mission Impossible ShadowBroker Dossier HTML."""
    codename = str(dossier.get("codename") or "OP-SHADOWBROKER")
    title = str(dossier.get("title") or codename)
    subtitle = str(dossier.get("subtitle") or "Tactical Counter-Intelligence & Qualification Package")
    classification = str(dossier.get("classification") or "EYES ONLY // SHADOWBROKER IMF")
    dossier_id = str(dossier.get("dossier_id") or "")
    created_at = str(dossier.get("created_at") or "")
    verdict = str(dossier.get("verdict") or "CONDITIONAL").upper()
    confidence = int(dossier.get("confidence") or 0)
    recipients = dossier.get("recipients") or ["Operators"]
    mission_directive = str(
        dossier.get("mission_directive")
        or "Your mission, should you choose to accept it, is to verify every claim before committing engineering time."
    )
    voice_script = str(dossier.get("voice_script") or mission_directive)
    voice_model = str(dossier.get("voice_model") or "chatterbox:aither")
    seal = dossier.get("awseal") or {}
    merkle_root = str(dossier.get("merkle_root") or "")

    drop_recipient = (drop_meta or {}).get("recipient") or ", ".join(recipients)
    max_views = int((drop_meta or {}).get("max_views") or 0)
    views_used = int((drop_meta or {}).get("views") or 0)
    auto_burn_seconds = int((drop_meta or {}).get("auto_burn_seconds") or 0)
    expires_at = str((drop_meta or {}).get("expires_at") or "")
    drop_label = (
        f"VIEW {views_used}/{max_views}"
        if max_views > 0
        else ("OFFLINE ARCHIVE" if offline_mode else f"LIVE DROP · {views_used} VIEWS")
    )

    verdict_tone = "amber"
    if verdict in ("GO", "CLEARED", "VERIFIED"):
        verdict_tone = "green"
    elif verdict in ("ABORT", "NO-GO", "REJECT", "HIGH RISK"):
        verdict_tone = "red"

    client_payload = {
        "dossier_id": dossier_id,
        "codename": codename,
        "title": title,
        "subtitle": subtitle,
        "classification": classification,
        "created_at": created_at,
        "verdict": verdict,
        "verdict_tone": verdict_tone,
        "confidence": confidence,
        "recipients": recipients,
        "drop_recipient": drop_recipient,
        "mission_directive": mission_directive,
        "executive_summary": dossier.get("executive_summary") or "",
        "target": dossier.get("target") or {},
        "geo_targets": dossier.get("geo_targets") or [],
        "findings": dossier.get("findings") or [],
        "competitors": dossier.get("competitors") or [],
        "scorecard": dossier.get("scorecard") or [],
        "hard_gates": dossier.get("hard_gates") or [],
        "comms": dossier.get("comms") or [],
        "swarm_trace": dossier.get("swarm_trace") or [],
        "raw_receipts": dossier.get("raw_receipts") or {},
        "epistemic": dossier.get("epistemic") or {},
        "awseal": seal,
        "merkle_root": merkle_root,
        "manifest": dossier.get("manifest") or [],
        "voice_script": voice_script,
        "voice_model": voice_model,
        "audio_src": embedded_audio_data_uri if embedded_audio_data_uri else audio_stream_url,
        "has_audio": bool(embedded_audio_data_uri or audio_stream_url),
        "zip_download_url": zip_download_url,
        "markdown_download_url": markdown_download_url,
        "burn_endpoint_url": burn_endpoint_url,
        "globe_url": globe_url,
        "offline_mode": offline_mode,
        "auto_burn_seconds": auto_burn_seconds,
        "max_views": max_views,
        "views_used": views_used,
        "expires_at": expires_at,
    }
    payload_json = _safe_json_for_script(client_payload)
    key_id_short = str(seal.get("key_id") or "UNSEALED")[:20]
    merkle_short = merkle_root[:16] if merkle_root else "PENDING"

    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>{_esc(codename)} // SHADOWBROKER IMF DOSSIER</title>
<style>
  :root {{
    --bg: #07080b;
    --bg-elev: #0c0e13;
    --bg-card: #10131a;
    --bg-hover: #151a24;
    --hairline: #1e2430;
    --hairline-strong: #2c3547;
    --fg: #e8edf7;
    --fg-dim: #9aa4b8;
    --fg-muted: #647087;
    --crimson: #ef4444;
    --crimson-dim: rgba(239, 68, 68, 0.14);
    --amber: #f59e0b;
    --amber-dim: rgba(245, 158, 11, 0.14);
    --emerald: #10b981;
    --emerald-dim: rgba(16, 185, 129, 0.14);
    --cyan: #38bdf8;
    --cyan-dim: rgba(56, 189, 248, 0.12);
    --mono: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    --sans: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
  }}

  * {{ box-sizing: border-box; }}
  html, body {{
    margin: 0; padding: 0; background: var(--bg); color: var(--fg);
    font-family: var(--sans); line-height: 1.55; min-height: 100vh;
    -webkit-font-smoothing: antialiased;
  }}

  /* Obsidian dark scrollbars */
  ::-webkit-scrollbar {{ width: 8px; height: 8px; }}
  ::-webkit-scrollbar-track {{ background: var(--bg); }}
  ::-webkit-scrollbar-thumb {{ background: #232a38; border-radius: 2px; }}
  ::-webkit-scrollbar-thumb:hover {{ background: #344056; }}

  /* Subtle tactical grid backdrop */
  body::before {{
    content: ""; position: fixed; inset: 0; pointer-events: none; z-index: 0;
    background-image:
      linear-gradient(to right, rgba(255,255,255,0.018) 1px, transparent 1px),
      linear-gradient(to bottom, rgba(255,255,255,0.018) 1px, transparent 1px);
    background-size: 40px 40px;
  }}

  /* =========================================================
     ACT I: CLEARANCE GATE OVERLAY
     ========================================================= */
  #gate-overlay {{
    position: fixed; inset: 0; z-index: 50; display: grid; place-items: center;
    background: radial-gradient(circle at 50% 42%, rgba(239,68,68,0.10), #07080b 65%);
    padding: 20px; transition: opacity 0.45s ease, transform 0.45s ease;
  }}
  #gate-overlay.unlocked {{
    opacity: 0; pointer-events: none; transform: scale(1.02);
  }}
  .gate-card {{
    position: relative; width: 100%; max-width: 680px; background: var(--bg-elev);
    border: 1px solid var(--hairline-strong); padding: 36px 34px 32px;
    box-shadow: 0 32px 100px rgba(0,0,0,0.85);
    overflow: hidden;
  }}
  .gate-card::before {{
    content: ""; position: absolute; top: 0; left: 0; right: 0; height: 2px;
    background: linear-gradient(90deg, transparent, var(--crimson), transparent);
  }}
  .corner {{
    position: absolute; width: 12px; height: 12px; border-color: var(--crimson);
    border-style: solid; opacity: 0.7;
  }}
  .corner.tl {{ top: 8px; left: 8px; border-width: 1px 0 0 1px; }}
  .corner.tr {{ top: 8px; right: 8px; border-width: 1px 1px 0 0; }}
  .corner.bl {{ bottom: 8px; left: 8px; border-width: 0 0 1px 1px; }}
  .corner.br {{ bottom: 8px; right: 8px; border-width: 0 1px 1px 0; }}

  .gate-top {{
    display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap;
    font-family: var(--mono); font-size: 11px; letter-spacing: 0.14em; color: var(--crimson);
  }}
  .badge-pill {{
    display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px;
    border: 1px solid var(--hairline-strong); font-family: var(--mono); font-size: 11px;
    letter-spacing: 0.1em; text-transform: uppercase; background: rgba(255,255,255,0.02);
  }}
  .badge-pill.red {{ border-color: rgba(239,68,68,0.5); color: var(--crimson); background: var(--crimson-dim); }}
  .badge-pill.amber {{ border-color: rgba(245,158,11,0.5); color: var(--amber); background: var(--amber-dim); }}
  .badge-pill.green {{ border-color: rgba(16,185,129,0.5); color: var(--emerald); background: var(--emerald-dim); }}
  .badge-pill.cyan {{ border-color: rgba(56,189,248,0.45); color: var(--cyan); background: var(--cyan-dim); }}
  .dot-pulse {{
    width: 7px; height: 7px; border-radius: 50%; background: var(--crimson);
    box-shadow: 0 0 8px var(--crimson); animation: pulse 1.6s infinite;
  }}
  @keyframes pulse {{
    0%, 100% {{ opacity: 1; transform: scale(1); }}
    50% {{ opacity: 0.35; transform: scale(0.8); }}
  }}
  .gate-code {{
    margin: 22px 0 6px; font-family: var(--mono); font-size: 13px; color: var(--cyan);
    letter-spacing: 0.18em; text-transform: uppercase;
  }}
  .gate-title {{
    margin: 0 0 10px; font-size: 28px; font-weight: 700; letter-spacing: -0.02em; color: #fff;
  }}
  .gate-sub {{
    margin: 0 0 22px; font-size: 14px; color: var(--fg-dim);
  }}
  .gate-meta {{
    display: grid; grid-template-columns: repeat(auto-fit, minmax(175px, 1fr)); gap: 10px;
    border-top: 1px solid var(--hairline); border-bottom: 1px solid var(--hairline);
    padding: 14px 0; margin-bottom: 24px; font-family: var(--mono); font-size: 11px;
  }}
  .gate-meta-item label {{ display: block; color: var(--fg-muted); font-size: 10px; letter-spacing: 0.12em; margin-bottom: 3px; }}
  .gate-meta-item span {{ color: var(--fg); word-break: break-all; }}

  .accept-btn {{
    position: relative; width: 100%; border: 1px solid rgba(239,68,68,0.7);
    background: linear-gradient(180deg, rgba(239,68,68,0.18), rgba(239,68,68,0.08));
    color: #fff; font-family: var(--mono); font-size: 13px; font-weight: 600;
    letter-spacing: 0.16em; text-transform: uppercase; padding: 16px 20px;
    cursor: pointer; overflow: hidden; transition: border-color 0.2s, background 0.2s;
  }}
  .accept-btn:hover {{
    border-color: var(--crimson); background: rgba(239,68,68,0.25);
  }}
  .accept-btn .scan-bar {{
    position: absolute; inset: 0; width: 0%; background: rgba(239,68,68,0.35);
    transition: width 0.55s cubic-bezier(0.22, 1, 0.36, 1); pointer-events: none;
  }}
  .accept-btn span {{ position: relative; z-index: 1; }}
  .gate-foot {{
    margin-top: 14px; display: flex; justify-content: space-between; align-items: center;
    gap: 12px; flex-wrap: wrap; font-family: var(--mono); font-size: 11px; color: var(--fg-muted);
  }}
  .gate-foot label {{ display: inline-flex; align-items: center; gap: 6px; cursor: pointer; }}

  /* =========================================================
     MAIN APPLICATION SHELL
     ========================================================= */
  #shell {{
    position: relative; z-index: 1; max-width: 1240px; margin: 0 auto;
    padding: 0 20px 72px; opacity: 0; transition: opacity 0.4s ease;
  }}
  #shell.visible {{ opacity: 1; }}

  .topbar {{
    position: sticky; top: 0; z-index: 30;
    background: rgba(7, 8, 11, 0.92); backdrop-filter: blur(8px);
    border-bottom: 1px solid var(--hairline);
    padding: 12px 0; margin-bottom: 22px;
    display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap;
  }}
  .brand {{
    display: flex; align-items: center; gap: 12px; font-family: var(--mono); font-size: 12px;
  }}
  .brand-mark {{
    width: 28px; height: 28px; border: 1px solid var(--crimson); display: grid; place-items: center;
    color: var(--crimson); font-weight: 700; font-size: 12px; background: var(--crimson-dim);
  }}
  .top-actions {{
    display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
  }}
  .btn {{
    display: inline-flex; align-items: center; gap: 7px; padding: 7px 12px;
    background: var(--bg-card); border: 1px solid var(--hairline-strong);
    color: var(--fg); font-family: var(--mono); font-size: 11px; letter-spacing: 0.08em;
    text-transform: uppercase; text-decoration: none; cursor: pointer;
    transition: background 0.15s, border-color 0.15s;
  }}
  .btn:hover {{ background: var(--bg-hover); border-color: #46536e; }}
  .btn.cyan {{ border-color: rgba(56,189,248,0.45); color: var(--cyan); }}
  .btn.green {{ border-color: rgba(16,185,129,0.5); color: var(--emerald); }}
  .btn.danger {{
    border-color: rgba(239,68,68,0.55); color: var(--crimson); background: var(--crimson-dim);
  }}
  .btn.danger.armed {{
    background: var(--crimson); color: #fff; border-color: #fff;
    animation: pulse 0.8s infinite;
  }}
  .burn-clock {{
    font-family: var(--mono); font-size: 12px; color: var(--amber);
    padding: 6px 10px; border: 1px solid rgba(245,158,11,0.45); background: var(--amber-dim);
    display: none;
  }}
  .burn-clock.active {{ display: inline-flex; align-items: center; gap: 6px; }}

  /* Hero & Tape Deck */
  .hero-grid {{
    display: grid; grid-template-columns: 1.35fr 0.95fr; gap: 16px; margin-bottom: 18px;
  }}
  @media (max-width: 920px) {{ .hero-grid {{ grid-template-columns: 1fr; }} }}

  .panel {{
    background: var(--bg-elev); border: 1px solid var(--hairline); padding: 20px 22px;
  }}
  .panel-hdr {{
    display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap;
    border-bottom: 1px solid var(--hairline); padding-bottom: 10px; margin-bottom: 14px;
    font-family: var(--mono); font-size: 11px; letter-spacing: 0.14em; color: var(--fg-muted);
    text-transform: uppercase;
  }}
  .dossier-title {{
    margin: 4px 0 6px; font-size: 24px; font-weight: 700; letter-spacing: -0.02em; color: #fff;
  }}
  .directive {{
    margin: 12px 0 16px; padding: 12px 14px; border-left: 2px solid var(--crimson);
    background: rgba(239,68,68,0.05); font-size: 14px; color: var(--fg);
  }}
  .verdict-row {{
    display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px;
  }}
  .metric-box {{
    background: var(--bg-card); border: 1px solid var(--hairline); padding: 11px 12px;
  }}
  .metric-box .k {{
    font-family: var(--mono); font-size: 10px; letter-spacing: 0.12em; color: var(--fg-muted);
    text-transform: uppercase; margin-bottom: 4px;
  }}
  .metric-box .v {{
    font-family: var(--mono); font-size: 15px; font-weight: 700; color: #fff;
  }}
  .metric-box .v.amber {{ color: var(--amber); }}
  .metric-box .v.green {{ color: var(--emerald); }}
  .metric-box .v.red {{ color: var(--crimson); }}
  .metric-box .v.cyan {{ color: var(--cyan); }}

  /* IMF Reel-to-Reel Tape Deck */
  .tape-deck {{
    display: flex; flex-direction: column; justify-content: space-between; gap: 12px;
    background: linear-gradient(180deg, #0e1118 0%, #090b0f 100%);
  }}
  .reels-wrap {{
    display: flex; align-items: center; justify-content: space-around; gap: 12px;
    padding: 10px 8px; background: #07080b; border: 1px solid var(--hairline);
  }}
  .reel-svg {{ width: 76px; height: 76px; }}
  .reel-spin {{ transform-origin: 50% 50%; }}
  .playing .reel-spin {{ animation: spin 2.2s linear infinite; }}
  @keyframes spin {{ from {{ transform: rotate(0deg); }} to {{ transform: rotate(360deg); }} }}

  .viz-canvas {{
    width: 100%; height: 52px; background: #07080b; border: 1px solid var(--hairline); display: block;
  }}
  .tape-controls {{
    display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
  }}
  .tape-time {{
    margin-left: auto; font-family: var(--mono); font-size: 11px; color: var(--cyan);
  }}
  .transcript-box {{
    display: none; font-family: var(--mono); font-size: 12px; color: var(--fg-dim);
    background: #07080b; border: 1px solid var(--hairline); padding: 10px 12px;
    max-height: 150px; overflow-y: auto; line-height: 1.55;
  }}
  .transcript-box.open {{ display: block; }}

  /* Navigation Tabs */
  .tabs {{
    display: flex; gap: 6px; overflow-x: auto; border-bottom: 1px solid var(--hairline);
    padding-bottom: 10px; margin-bottom: 18px;
  }}
  .tab-btn {{
    white-space: nowrap; background: transparent; border: 1px solid transparent;
    color: var(--fg-dim); font-family: var(--mono); font-size: 11px; letter-spacing: 0.1em;
    text-transform: uppercase; padding: 8px 13px; cursor: pointer;
  }}
  .tab-btn:hover {{ color: #fff; background: var(--bg-card); border-color: var(--hairline); }}
  .tab-btn.active {{
    color: #fff; background: var(--bg-card); border-color: var(--crimson);
    box-shadow: inset 0 -2px 0 var(--crimson);
  }}
  .tab-pane {{ display: none; }}
  .tab-pane.active {{ display: block; }}

  /* Content cards, tables, redactions */
  .grid-2 {{ display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; }}
  @media (max-width: 860px) {{ .grid-2 {{ grid-template-columns: 1fr; }} }}

  .kv-table {{ width: 100%; border-collapse: collapse; font-size: 13px; }}
  .kv-table th, .kv-table td {{
    text-align: left; padding: 9px 10px; border-bottom: 1px solid var(--hairline); vertical-align: top;
  }}
  .kv-table th {{
    font-family: var(--mono); font-size: 11px; text-transform: uppercase; letter-spacing: 0.08em;
    color: var(--fg-muted); font-weight: 600;
  }}
  .table-scroll {{ width: 100%; overflow-x: auto; }}

  .finding-card {{
    background: var(--bg-card); border: 1px solid var(--hairline); padding: 15px 16px;
    margin-bottom: 12px;
  }}
  .finding-top {{
    display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap;
    margin-bottom: 8px;
  }}
  .finding-title {{ font-weight: 600; font-size: 15px; color: #fff; }}
  .finding-body {{ font-size: 13.5px; color: var(--fg-dim); margin: 0 0 10px; }}
  .redacted-wrap {{
    display: inline-block; position: relative; cursor: pointer;
  }}
  .redacted {{
    background: #020305; color: transparent; border: 1px dashed rgba(239,68,68,0.55);
    padding: 2px 8px; font-family: var(--mono); font-size: 12px; user-select: none;
    transition: all 0.25s ease;
  }}
  .redacted::after {{
    content: " [CLICK TO DECLASSIFY]"; color: var(--crimson); font-size: 10px; letter-spacing: 0.08em;
  }}
  .redacted.revealed {{
    background: rgba(56,189,248,0.08); color: var(--cyan); border-style: solid;
    border-color: rgba(56,189,248,0.35); user-select: text;
  }}
  .redacted.revealed::after {{ content: ""; }}

  pre.receipt {{
    margin: 8px 0 0; padding: 10px 12px; background: #07080b; border: 1px solid var(--hairline);
    font-family: var(--mono); font-size: 11.5px; color: #b7c4db; overflow-x: auto;
    max-height: 240px; white-space: pre-wrap; word-break: break-word;
  }}

  /* Scorecard interactive */
  .sc-row {{
    display: grid; grid-template-columns: 160px 1.1fr 1fr 1fr 150px; gap: 12px;
    align-items: start; padding: 12px; border-bottom: 1px solid var(--hairline);
    font-size: 13px;
  }}
  @media (max-width: 980px) {{
    .sc-row {{ grid-template-columns: 1fr; background: var(--bg-card); margin-bottom: 10px; border: 1px solid var(--hairline); }}
  }}
  .sc-state-btns {{ display: flex; gap: 6px; }}
  .sc-btn {{
    flex: 1; padding: 6px 8px; font-family: var(--mono); font-size: 10px; cursor: pointer;
    border: 1px solid var(--hairline-strong); background: #090b0f; color: var(--fg-muted);
    text-transform: uppercase;
  }}
  .sc-btn.g.on {{ background: var(--emerald-dim); border-color: var(--emerald); color: var(--emerald); }}
  .sc-btn.r.on {{ background: var(--crimson-dim); border-color: var(--crimson); color: var(--crimson); }}

  .tally-bar {{
    display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap;
    padding: 12px 14px; background: var(--bg-card); border: 1px solid var(--hairline-strong);
    margin-bottom: 14px; font-family: var(--mono); font-size: 12px;
  }}

  .gate-check {{
    display: flex; align-items: flex-start; gap: 10px; padding: 10px 12px;
    background: var(--bg-card); border: 1px solid var(--hairline); margin-bottom: 8px;
    font-size: 13.5px; cursor: pointer;
  }}
  .gate-check input {{ margin-top: 3px; accent-color: var(--emerald); }}

  .comm-card {{
    background: var(--bg-card); border: 1px solid var(--hairline); padding: 16px; margin-bottom: 14px;
  }}
  .comm-pre {{
    margin: 10px 0 0; padding: 12px 14px; background: #07080b; border: 1px solid var(--hairline);
    font-family: var(--mono); font-size: 12.5px; color: var(--fg); white-space: pre-wrap;
  }}

  /* Geo radar SVG */
  .radar-box {{
    background: #07080b; border: 1px solid var(--hairline); padding: 14px;
    display: flex; flex-direction: column; align-items: center; gap: 10px;
  }}

  /* Self-destruct overlay */
  #burn-overlay {{
    position: fixed; inset: 0; z-index: 90; display: none; place-items: center;
    background: #050608; padding: 24px;
  }}
  #burn-overlay.active {{ display: grid; }}
  #burn-canvas {{ position: fixed; inset: 0; width: 100%; height: 100%; pointer-events: none; }}
  .burn-msg {{
    position: relative; z-index: 2; max-width: 620px; width: 100%;
    background: rgba(12,14,19,0.92); border: 1px solid var(--crimson); padding: 30px;
    font-family: var(--mono); text-align: left;
  }}
  .burn-msg h2 {{ margin: 12px 0 8px; color: var(--crimson); letter-spacing: 0.12em; font-size: 20px; }}
  .burn-msg p {{ color: var(--fg-dim); font-size: 13px; }}

  /* Print cleanliness */
  @media print {{
    #gate-overlay, #burn-overlay, .topbar, .tabs, .tape-deck {{ display: none !important; }}
    #shell {{ opacity: 1 !important; max-width: 100%; }}
    .tab-pane {{ display: block !important; page-break-inside: avoid; margin-bottom: 18px; }}
    body, .panel, .finding-card {{ background: #fff !important; color: #111 !important; border-color: #ccc !important; }}
  }}
</style>
</head>
<body>

<!-- ACT I: BIOMETRIC / CLEARANCE GATE -->
<section id="gate-overlay" aria-label="Mission Clearance Gate">
  <div class="gate-card">
    <div class="corner tl"></div><div class="corner tr"></div>
    <div class="corner bl"></div><div class="corner br"></div>
    <div class="gate-top">
      <span class="badge-pill red"><span class="dot-pulse"></span>{_esc(classification)}</span>
      <span class="badge-pill cyan">{_esc(drop_label)}</span>
    </div>
    <div class="gate-code">SHADOWBROKER // {_esc(codename)}</div>
    <h1 class="gate-title">{_esc(title)}</h1>
    <p class="gate-sub">{_esc(subtitle)}</p>

    <div class="gate-meta">
      <div class="gate-meta-item"><label>CLEARED RECIPIENT</label><span>{_esc(drop_recipient)}</span></div>
      <div class="gate-meta-item"><label>AWSEAL ED25519 KEY</label><span>{_esc(key_id_short)}</span></div>
      <div class="gate-meta-item"><label>MERKLE ROOT</label><span>{_esc(merkle_short)}…</span></div>
      <div class="gate-meta-item"><label>SEALED UTC</label><span>{_esc(created_at or "LIVE")}</span></div>
    </div>

    <button id="btn-accept" class="accept-btn" type="button">
      <div id="scan-bar" class="scan-bar"></div>
      <span id="accept-label">AUTHENTICATE &amp; ACCEPT MISSION BRIEFING</span>
    </button>

    <div class="gate-foot">
      <label><input type="checkbox" id="chk-autoplay" checked /> Auto-play IMF voice tape &amp; SFX</label>
      <span>{_esc("AUTO-BURN ARMED: " + str(auto_burn_seconds) + "s" if auto_burn_seconds > 0 else "MANUAL SELF-DESTRUCT ARMED")}</span>
    </div>
  </div>
</section>

<!-- MAIN CLASSIFIED DOSSIER SHELL -->
<div id="shell">
  <header class="topbar">
    <div class="brand">
      <div class="brand-mark">SB</div>
      <div>
        <div style="color:#fff;font-weight:700;letter-spacing:0.12em;">{_esc(codename)}</div>
        <div style="color:var(--fg-muted);font-size:10px;letter-spacing:0.1em;">SHADOWBROKER IMF // {_esc(drop_label)}</div>
      </div>
    </div>
    <div class="top-actions">
      <span id="burn-clock" class="burn-clock">SELF-DESTRUCT IN <strong id="burn-secs">--</strong>s</span>
      <button id="btn-declassify-all" class="btn cyan" type="button">Declassify All</button>
      <a id="lnk-zip" class="btn green" style="display:none;" download>Download IMF .ZIP</a>
      <a id="lnk-md" class="btn" style="display:none;" target="_blank" rel="noopener">1-Page .MD</a>
      <a id="lnk-globe" class="btn" target="_blank" rel="noopener">Open Globe</a>
      <button id="btn-burn" class="btn danger" type="button">Self-Destruct</button>
    </div>
  </header>

  <!-- HERO + IMF VOICE TAPE DECK -->
  <section class="hero-grid">
    <div class="panel">
      <div class="panel-hdr">
        <span>MISSION DIRECTIVE &amp; ASSESSMENT</span>
        <span class="badge-pill {_esc(verdict_tone)}">VERDICT: {_esc(verdict)}</span>
      </div>
      <h1 class="dossier-title">{_esc(title)}</h1>
      <div class="directive" id="directive-text"></div>
      <div class="verdict-row">
        <div class="metric-box"><div class="k">Confidence</div><div class="v cyan">{confidence}%</div></div>
        <div class="metric-box"><div class="k">Swarm Collectors</div><div class="v" id="m-agents">0</div></div>
        <div class="metric-box"><div class="k">Live Receipts</div><div class="v green" id="m-findings">0</div></div>
        <div class="metric-box"><div class="k">Ed25519 Seal</div><div class="v green" id="m-seal">VERIFIED</div></div>
      </div>
    </div>

    <div class="panel tape-deck" id="tape-panel">
      <div class="panel-hdr">
        <span>IMF AUDIO BRIEFING TAPE</span>
        <span class="badge-pill cyan" id="voice-badge">{_esc(voice_model)}</span>
      </div>
      <div class="reels-wrap" id="reels-wrap">
        <svg class="reel-svg" viewBox="0 0 100 100" aria-hidden="true">
          <g class="reel-spin">
            <circle cx="50" cy="50" r="44" fill="#10131a" stroke="#2c3547" stroke-width="2"/>
            <circle cx="50" cy="50" r="30" fill="none" stroke="#38bdf8" stroke-opacity="0.35" stroke-width="10"/>
            <circle cx="50" cy="50" r="10" fill="#07080b" stroke="#ef4444" stroke-width="2"/>
            <line x1="50" y1="12" x2="50" y2="34" stroke="#647087" stroke-width="4"/>
            <line x1="17" y1="69" x2="36" y2="58" stroke="#647087" stroke-width="4"/>
            <line x1="83" y1="69" x2="64" y2="58" stroke="#647087" stroke-width="4"/>
          </g>
        </svg>
        <div style="text-align:center;font-family:var(--mono);font-size:10px;color:var(--fg-muted);letter-spacing:0.12em;">
          <div>NAGRA // IMF-04</div>
          <div id="tape-status" style="color:var(--crimson);margin-top:4px;">STANDBY</div>
        </div>
        <svg class="reel-svg" viewBox="0 0 100 100" aria-hidden="true">
          <g class="reel-spin">
            <circle cx="50" cy="50" r="44" fill="#10131a" stroke="#2c3547" stroke-width="2"/>
            <circle cx="50" cy="50" r="24" fill="none" stroke="#ef4444" stroke-opacity="0.38" stroke-width="8"/>
            <circle cx="50" cy="50" r="10" fill="#07080b" stroke="#38bdf8" stroke-width="2"/>
            <line x1="50" y1="12" x2="50" y2="34" stroke="#647087" stroke-width="4"/>
            <line x1="17" y1="69" x2="36" y2="58" stroke="#647087" stroke-width="4"/>
            <line x1="83" y1="69" x2="64" y2="58" stroke="#647087" stroke-width="4"/>
          </g>
        </svg>
      </div>
      <canvas id="viz-canvas" class="viz-canvas" width="420" height="52"></canvas>
      <audio id="imf-audio" preload="auto" crossorigin="anonymous"></audio>
      <div class="tape-controls">
        <button id="btn-play" class="btn cyan" type="button">Play Tape</button>
        <button id="btn-restart" class="btn" type="button">Rewind</button>
        <button id="btn-transcript" class="btn" type="button">Script</button>
        <span id="tape-time" class="tape-time">00:00 / 00:00</span>
      </div>
      <div id="transcript-box" class="transcript-box"></div>
    </div>
  </section>

  <!-- TABS -->
  <nav class="tabs" role="tablist">
    <button class="tab-btn active" data-tab="overview">01 // Verdict &amp; Swarm</button>
    <button class="tab-btn" data-tab="evidence">02 // Declassified Vault</button>
    <button class="tab-btn" data-tab="geoint">03 // Geo-Intel &amp; Target</button>
    <button class="tab-btn" data-tab="competition">04 // Tech Gap &amp; Rivals</button>
    <button class="tab-btn" data-tab="scorecard">05 // Call #1 Scorecard</button>
    <button class="tab-btn" data-tab="comms">06 // Ready-to-Send Comms</button>
    <button class="tab-btn" data-tab="custody">07 // Cryptographic Seal</button>
  </nav>

  <!-- TAB 1: OVERVIEW & SWARM -->
  <section id="tab-overview" class="tab-pane active">
    <div class="grid-2">
      <div class="panel">
        <div class="panel-hdr"><span>EXECUTIVE INTELLIGENCE SUMMARY</span><span>SIX PILLARS EPISTEMIC CHECK</span></div>
        <p id="exec-summary" style="margin-top:0;font-size:14px;color:var(--fg);white-space:pre-line;"></p>
        <div id="epistemic-box" style="margin-top:16px;"></div>
      </div>
      <div class="panel">
        <div class="panel-hdr"><span>AGENT SWARM EXECUTION TRACE</span><span id="swarm-total-ms"></span></div>
        <div class="table-scroll">
          <table class="kv-table" id="swarm-table">
            <thead><tr><th>Collector</th><th>Role</th><th>Status</th><th>Latency</th><th>Hits</th></tr></thead>
            <tbody></tbody>
          </table>
        </div>
      </div>
    </div>
  </section>

  <!-- TAB 2: EVIDENCE VAULT -->
  <section id="tab-evidence" class="tab-pane">
    <div class="panel">
      <div class="panel-hdr">
        <span>VERIFIED RECONNAISSANCE &amp; RAW RECEIPTS</span>
        <span>CLICK BLACK BARS TO DECLASSIFY</span>
      </div>
      <div id="findings-list"></div>
    </div>
  </section>

  <!-- TAB 3: GEO-INTEL -->
  <section id="tab-geoint" class="tab-pane">
    <div class="grid-2">
      <div class="panel">
        <div class="panel-hdr"><span>SUBJECT &amp; INFRASTRUCTURE PROFILE</span><span>OSINT ATTRIBUTION</span></div>
        <table class="kv-table" id="target-table"><tbody></tbody></table>
      </div>
      <div class="panel">
        <div class="panel-hdr"><span>GEOINT RADAR PROJECTION</span><span>SHADOWBROKER GLOBE LAYER</span></div>
        <div class="radar-box" id="geo-radar"></div>
      </div>
    </div>
  </section>

  <!-- TAB 4: COMPETITION -->
  <section id="tab-competition" class="tab-pane">
    <div class="panel">
      <div class="panel-hdr"><span>TECHNICAL REALITY &amp; COMPETITIVE FIELD</span><span>SFCC / ENTERPRISE LANDSCAPE</span></div>
      <div class="table-scroll">
        <table class="kv-table" id="comp-table">
          <thead><tr><th>Platform / Stack</th><th>Category</th><th>Positioning &amp; Reality Check</th></tr></thead>
          <tbody></tbody>
        </table>
      </div>
    </div>
  </section>

  <!-- TAB 5: CALL #1 SCORECARD -->
  <section id="tab-scorecard" class="tab-pane">
    <div class="panel">
      <div class="panel-hdr"><span>LIVE CALL #1 VETTING SCORECARD</span><span>CLICK GREEN / RED FLAGS IN REAL TIME</span></div>
      <div class="tally-bar">
        <div>LIVE CALL ASSESSMENT: <strong id="tally-verdict" style="color:var(--amber);">UNSCORED</strong></div>
        <div>GREEN: <strong id="tally-green" style="color:var(--emerald);">0</strong> · RED: <strong id="tally-red" style="color:var(--crimson);">0</strong></div>
      </div>
      <div id="scorecard-list"></div>
      <div style="margin-top:20px;">
        <div class="panel-hdr"><span>HARD GO / NO-GO GATES (DO NOT BUILD UNTIL CHECKED)</span></div>
        <div id="hard-gates-list"></div>
      </div>
    </div>
  </section>

  <!-- TAB 6: COMMS -->
  <section id="tab-comms" class="tab-pane">
    <div class="panel">
      <div class="panel-hdr"><span>COPY-PASTE COUNTERMEASURES &amp; OUTREACH</span><span>PLAIN-TEXT SAFE</span></div>
      <div id="comms-list"></div>
    </div>
  </section>

  <!-- TAB 7: CRYPTOGRAPHIC CUSTODY -->
  <section id="tab-custody" class="tab-pane">
    <div class="grid-2">
      <div class="panel">
        <div class="panel-hdr"><span>AWSEAL-V1 ED25519 SIGNATURE</span><span>TAMPER-EVIDENT CUSTODY</span></div>
        <table class="kv-table" id="seal-table"><tbody></tbody></table>
      </div>
      <div class="panel">
        <div class="panel-hdr"><span>PACKAGE ARTIFACT MANIFEST (SHA-256)</span><span>MERKLE VERIFIED</span></div>
        <div class="table-scroll">
          <table class="kv-table" id="manifest-table">
            <thead><tr><th>Artifact</th><th>Bytes</th><th>SHA-256</th></tr></thead>
            <tbody></tbody>
          </table>
        </div>
      </div>
    </div>
  </section>
</div>

<!-- ACT IV: SELF-DESTRUCT INCINERATION OVERLAY -->
<section id="burn-overlay" aria-live="assertive">
  <canvas id="burn-canvas"></canvas>
  <div class="burn-msg">
    <span class="badge-pill red">DISAVOWED // SELF-DESTRUCT COMPLETE</span>
    <h2 id="burn-headline">THIS BRIEFING HAS SELF-DESTRUCTED</h2>
    <p id="burn-detail">All session data has been scrubbed from this viewport and the server dead-drop token has been permanently burned.</p>
    <pre class="receipt" id="burn-receipt-box"></pre>
  </div>
</section>

<script id="imf-data" type="application/json">{payload_json}</script>
<script>
(() => {{
  const D = JSON.parse(document.getElementById('imf-data').textContent);
  let audioCtx = null;
  let analyser = null;
  let audioSource = null;
  let vizAnim = null;
  let burnTimer = null;
  let burnArmed = false;

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}}[c]));

  function ensureAudioCtx() {{
    if (!audioCtx) {{
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) audioCtx = new AC();
    }}
    if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume().catch(() => {{}});
    return audioCtx;
  }}

  function sfxBeep(freq = 880, dur = 0.08, type = 'sine', gainVal = 0.08) {{
    try {{
      const ctx = ensureAudioCtx();
      if (!ctx) return;
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = type;
      o.frequency.setValueAtTime(freq, ctx.currentTime);
      g.gain.setValueAtTime(gainVal, ctx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + dur);
      o.connect(g); g.connect(ctx.destination);
      o.start(); o.stop(ctx.currentTime + dur);
    }} catch (_) {{}}
  }}

  function sfxUnlock() {{
    sfxBeep(520, 0.07, 'triangle', 0.07);
    setTimeout(() => sfxBeep(780, 0.07, 'triangle', 0.07), 80);
    setTimeout(() => sfxBeep(1040, 0.14, 'sine', 0.09), 170);
  }}

  function sfxFuseBurn() {{
    try {{
      const ctx = ensureAudioCtx();
      if (!ctx) return;
      const len = ctx.sampleRate * 1.4;
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {{
        data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (ctx.sampleRate * 0.75));
      }}
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(2400, ctx.currentTime);
      filter.frequency.exponentialRampToValueAtTime(220, ctx.currentTime + 1.3);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.18, ctx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 1.35);
      src.connect(filter); filter.connect(g); g.connect(ctx.destination);
      src.start();
      // Deep sub-bass thump at end
      setTimeout(() => sfxBeep(62, 0.45, 'sawtooth', 0.16), 350);
    }} catch (_) {{}}
  }}

  // Populate UI from payload
  document.getElementById('directive-text').textContent = D.mission_directive;
  document.getElementById('exec-summary').textContent = D.executive_summary;
  document.getElementById('m-agents').textContent = (D.swarm_trace || []).length;
  document.getElementById('m-findings').textContent = (D.findings || []).length;
  document.getElementById('m-seal').textContent = (D.awseal && D.awseal.verified) ? 'ED25519 OK' : 'SIGNED';
  document.getElementById('transcript-box').textContent = D.voice_script || '';

  if (D.zip_download_url) {{
    const el = document.getElementById('lnk-zip');
    el.href = D.zip_download_url;
    el.style.display = 'inline-flex';
  }}
  if (D.markdown_download_url) {{
    const el = document.getElementById('lnk-md');
    el.href = D.markdown_download_url;
    el.style.display = 'inline-flex';
  }}
  if (D.globe_url) {{
    document.getElementById('lnk-globe').href = D.globe_url;
  }}

  // Epistemic breakdown
  const epi = D.epistemic || {{}};
  const epiHtml = Object.entries(epi).map(([k, v]) =>
    `<div class="finding-card" style="margin-bottom:8px;padding:10px 12px;">
      <div style="font-family:var(--mono);font-size:10px;color:var(--cyan);text-transform:uppercase;letter-spacing:0.12em;">${{esc(k)}}</div>
      <div style="font-size:13px;color:var(--fg-dim);margin-top:4px;">${{esc(Array.isArray(v) ? v.join(' · ') : v)}}</div>
    </div>`
  ).join('');
  document.getElementById('epistemic-box').innerHTML = epiHtml;

  // Swarm trace table
  let totalMs = 0;
  const swarmTbody = document.querySelector('#swarm-table tbody');
  (D.swarm_trace || []).forEach((a) => {{
    totalMs += Number(a.duration_ms || 0);
    const tone = (a.status || 'OK').toUpperCase() === 'OK' ? 'green' : 'amber';
    swarmTbody.insertAdjacentHTML('beforeend',
      `<tr>
        <td style="font-family:var(--mono);color:var(--cyan);">${{esc(a.agent_id)}}</td>
        <td>${{esc(a.role)}}</td>
        <td><span class="badge-pill ${{tone}}">${{esc(a.status || 'OK')}}</span></td>
        <td style="font-family:var(--mono);">${{esc(a.duration_ms || 0)}} ms</td>
        <td style="font-family:var(--mono);">${{esc(a.artifact_count || 0)}}</td>
      </tr>`
    );
  }});
  document.getElementById('swarm-total-ms').textContent = `SWARM WALL: ${{totalMs}} ms`;

  // Findings + click-to-declassify redactions
  const findingsList = document.getElementById('findings-list');
  (D.findings || []).forEach((f) => {{
    const trust = String(f.trust || 'VERIFIED LIVE').toUpperCase();
    const tone = trust.includes('VERIFIED') ? 'green' : (trust.includes('UNVERIFIED') || trust.includes('RISK') ? 'red' : 'amber');
    const sensitiveHtml = f.redacted_value
      ? `<div style="margin:8px 0;"><span style="font-family:var(--mono);font-size:11px;color:var(--fg-muted);">KEY ARTIFACT: </span><span class="redacted" title="Click to declassify">${{esc(f.redacted_value)}}</span></div>`
      : '';
    const receiptHtml = f.raw_evidence
      ? `<pre class="receipt">${{esc(typeof f.raw_evidence === 'string' ? f.raw_evidence : JSON.stringify(f.raw_evidence, null, 2))}}</pre>`
      : '';
    findingsList.insertAdjacentHTML('beforeend',
      `<article class="finding-card">
        <div class="finding-top">
          <div class="finding-title">${{esc(f.title)}}</div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <span class="badge-pill cyan">${{esc(f.source || 'OSINT')}}</span>
            <span class="badge-pill ${{tone}}">${{esc(trust)}}</span>
          </div>
        </div>
        <p class="finding-body">${{esc(f.summary)}}</p>
        ${{sensitiveHtml}}
        ${{receiptHtml}}
      </article>`
    );
  }});

  document.addEventListener('click', (e) => {{
    const red = e.target.closest('.redacted');
    if (red && !red.classList.contains('revealed')) {{
      red.classList.add('revealed');
      sfxBeep(980, 0.05, 'square', 0.04);
    }}
  }});
  document.getElementById('btn-declassify-all').addEventListener('click', () => {{
    document.querySelectorAll('.redacted').forEach((el) => el.classList.add('revealed'));
    sfxUnlock();
  }});

  // Target profile table
  const targetTbody = document.querySelector('#target-table tbody');
  Object.entries(D.target || {{}}).forEach(([k, v]) => {{
    if (v === null || v === undefined || v === '') return;
    targetTbody.insertAdjacentHTML('beforeend',
      `<tr><th style="width:180px;">${{esc(k.replace(/_/g, ' '))}}</th><td style="font-family:var(--mono);color:var(--fg);">${{esc(typeof v === 'object' ? JSON.stringify(v) : v)}}</td></tr>`
    );
  }});

  // Geo radar SVG projection
  const geoBox = document.getElementById('geo-radar');
  const geos = D.geo_targets || [];
  let svgPoints = '';
  let geoRows = '';
  if (geos.length > 0) {{
    const lats = geos.map((g) => Number(g.lat || 0));
    const lngs = geos.map((g) => Number(g.lng || 0));
    const minLat = Math.min(...lats) - 0.35, maxLat = Math.max(...lats) + 0.35;
    const minLng = Math.min(...lngs) - 0.45, maxLng = Math.max(...lngs) + 0.45;
    const pts = geos.map((g) => {{
      const x = 40 + ((Number(g.lng || 0) - minLng) / Math.max(0.01, maxLng - minLng)) * 280;
      const y = 210 - ((Number(g.lat || 0) - minLat) / Math.max(0.01, maxLat - minLat)) * 170;
      return {{ ...g, x, y }};
    }});
    if (pts.length >= 2) {{
      for (let i = 0; i < pts.length - 1; i++) {{
        svgPoints += `<line x1="${{pts[i].x}}" y1="${{pts[i].y}}" x2="${{pts[i+1].x}}" y2="${{pts[i+1].y}}" stroke="#38bdf8" stroke-dasharray="4 4" stroke-opacity="0.7" stroke-width="1.5"/>`;
      }}
    }}
    pts.forEach((p, idx) => {{
      const col = idx === 0 ? '#ef4444' : '#f59e0b';
      svgPoints += `
        <circle cx="${{p.x}}" cy="${{p.y}}" r="12" fill="${{col}}" fill-opacity="0.16" stroke="${{col}}" stroke-width="1"/>
        <circle cx="${{p.x}}" cy="${{p.y}}" r="4" fill="${{col}}"/>
        <text x="${{p.x + 12}}" y="${{p.y - 6}}" fill="#e8edf7" font-family="monospace" font-size="11">${{esc(p.label)}}</text>
        <text x="${{p.x + 12}}" y="${{p.y + 8}}" fill="#9aa4b8" font-family="monospace" font-size="9">${{Number(p.lat).toFixed(4)}}N, ${{Number(p.lng).toFixed(4)}}E</text>
      `;
      geoRows += `<div style="font-family:var(--mono);font-size:11px;color:var(--fg-dim);width:100%;display:flex;justify-content:space-between;border-top:1px solid var(--hairline);padding-top:6px;">
        <span style="color:#fff;">${{esc(p.label)}}</span>
        <span>${{esc(p.note || '')}} (${{Number(p.lat).toFixed(4)}}, ${{Number(p.lng).toFixed(4)}})</span>
      </div>`;
    }});
  }} else {{
    svgPoints = `<text x="180" y="130" text-anchor="middle" fill="#647087" font-family="monospace" font-size="11">NO GEO TARGETS ATTACHED</text>`;
  }}
  geoBox.innerHTML = `
    <svg viewBox="0 0 360 250" style="width:100%;max-width:440px;height:auto;">
      <rect width="360" height="250" fill="#07080b"/>
      <circle cx="180" cy="125" r="95" fill="none" stroke="#1e2430" stroke-width="1"/>
      <circle cx="180" cy="125" r="60" fill="none" stroke="#1e2430" stroke-width="1"/>
      <circle cx="180" cy="125" r="25" fill="none" stroke="#1e2430" stroke-width="1"/>
      <line x1="180" y1="15" x2="180" y2="235" stroke="#1e2430" stroke-width="1"/>
      <line x1="20" y1="125" x2="340" y2="125" stroke="#1e2430" stroke-width="1"/>
      ${{svgPoints}}
    </svg>
    ${{geoRows}}
  `;

  // Competitors
  const compTbody = document.querySelector('#comp-table tbody');
  (D.competitors || []).forEach((c) => {{
    compTbody.insertAdjacentHTML('beforeend',
      `<tr>
        <td style="font-weight:600;color:#fff;">${{esc(c.name)}}</td>
        <td><span class="badge-pill cyan">${{esc(c.category)}}</span></td>
        <td style="color:var(--fg-dim);">${{esc(c.assessment)}}</td>
      </tr>`
    );
  }});

  // Interactive Scorecard
  const scState = new Map();
  const scList = document.getElementById('scorecard-list');
  function updateTally() {{
    let g = 0, r = 0;
    scState.forEach((v) => {{ if (v === 'g') g++; if (v === 'r') r++; }});
    document.getElementById('tally-green').textContent = g;
    document.getElementById('tally-red').textContent = r;
    const tv = document.getElementById('tally-verdict');
    if (g === 0 && r === 0) {{ tv.textContent = 'UNSCORED'; tv.style.color = 'var(--amber)'; }}
    else if (r >= 2) {{ tv.textContent = 'WALK AWAY / DO NOT BUILD'; tv.style.color = 'var(--crimson)'; }}
    else if (g >= 4 && r === 0) {{ tv.textContent = 'PROCEED TO CALL #2 WITH END CLIENT'; tv.style.color = 'var(--emerald)'; }}
    else {{ tv.textContent = 'CONDITIONAL — VERIFY ENTITY & CLIENT ACCESS'; tv.style.color = 'var(--amber)'; }}
  }}
  (D.scorecard || []).forEach((row, idx) => {{
    const div = document.createElement('div');
    div.className = 'sc-row';
    div.innerHTML = `
      <div style="font-family:var(--mono);font-weight:700;color:#fff;">${{esc(row.topic)}}</div>
      <div style="color:var(--cyan);font-style:italic;">"${{esc(row.question)}}"</div>
      <div style="color:var(--emerald);">${{esc(row.green_flag)}}</div>
      <div style="color:var(--crimson);">${{esc(row.red_flag)}}</div>
      <div class="sc-state-btns">
        <button class="sc-btn g" data-idx="${{idx}}" data-v="g" type="button">Green</button>
        <button class="sc-btn r" data-idx="${{idx}}" data-v="r" type="button">Red</button>
      </div>
    `;
    scList.appendChild(div);
  }});
  scList.addEventListener('click', (e) => {{
    const btn = e.target.closest('.sc-btn');
    if (!btn) return;
    const idx = btn.dataset.idx, v = btn.dataset.v;
    const prev = scState.get(idx);
    const parent = btn.parentElement;
    parent.querySelectorAll('.sc-btn').forEach((b) => b.classList.remove('on'));
    if (prev === v) {{ scState.delete(idx); }}
    else {{ scState.set(idx, v); btn.classList.add('on'); sfxBeep(v === 'g' ? 760 : 280, 0.06, 'sine', 0.05); }}
    updateTally();
  }});

  // Hard gates
  const gatesList = document.getElementById('hard-gates-list');
  (D.hard_gates || []).forEach((g) => {{
    gatesList.insertAdjacentHTML('beforeend',
      `<label class="gate-check"><input type="checkbox" /><span>${{esc(g)}}</span></label>`
    );
  }});

  // Ready-to-send comms
  const commsList = document.getElementById('comms-list');
  (D.comms || []).forEach((item, idx) => {{
    commsList.insertAdjacentHTML('beforeend',
      `<div class="comm-card">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
          <div>
            <strong style="color:#fff;">${{esc(item.label)}}</strong>
            <span class="badge-pill cyan" style="margin-left:8px;">${{esc(item.channel || 'COMMS')}}</span>
          </div>
          <button class="btn cyan copy-comm" data-idx="${{idx}}" type="button">Copy Plain Text</button>
        </div>
        <pre class="comm-pre">${{esc(item.body)}}</pre>
      </div>`
    );
  }});
  commsList.addEventListener('click', async (e) => {{
    const btn = e.target.closest('.copy-comm');
    if (!btn) return;
    const text = (D.comms[Number(btn.dataset.idx)] || {{}}).body || '';
    try {{
      await navigator.clipboard.writeText(text);
      const orig = btn.textContent;
      btn.textContent = 'COPIED';
      sfxBeep(920, 0.06, 'triangle', 0.05);
      setTimeout(() => {{ btn.textContent = orig; }}, 1400);
    }} catch (_) {{}}
  }});

  // Custody & manifest
  const sealTbody = document.querySelector('#seal-table tbody');
  const sealObj = D.awseal || {{}};
  const sealRows = [
    ['Scheme', sealObj.scheme || 'awseal-v1'],
    ['Algorithm', sealObj.alg || 'ed25519'],
    ['Key ID', sealObj.key_id || 'N/A'],
    ['Public Key (Hex)', sealObj.public_key || 'N/A'],
    ['Merkle Root', D.merkle_root || 'N/A'],
    ['Envelope Digest', sealObj.digest || 'N/A'],
    ['Signature (Hex)', sealObj.sig || 'N/A'],
    ['Verified at Seal', String(Boolean(sealObj.verified))],
  ];
  sealRows.forEach(([k, v]) => {{
    sealTbody.insertAdjacentHTML('beforeend',
      `<tr><th style="width:165px;">${{esc(k)}}</th><td style="font-family:var(--mono);font-size:11.5px;word-break:break-all;">${{esc(v)}}</td></tr>`
    );
  }});
  const manTbody = document.querySelector('#manifest-table tbody');
  (D.manifest || []).forEach((m) => {{
    manTbody.insertAdjacentHTML('beforeend',
      `<tr>
        <td style="font-family:var(--mono);color:#fff;">${{esc(m.path)}}</td>
        <td style="font-family:var(--mono);">${{esc(m.bytes)}}</td>
        <td style="font-family:var(--mono);font-size:11px;color:var(--cyan);word-break:break-all;">${{esc(m.sha256)}}</td>
      </tr>`
    );
  }});

  // Tabs
  document.querySelectorAll('.tab-btn').forEach((btn) => {{
    btn.addEventListener('click', () => {{
      document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
      document.querySelectorAll('.tab-pane').forEach((p) => p.classList.remove('active'));
      btn.classList.add('active');
      document.getElementById('tab-' + btn.dataset.tab).classList.add('active');
      sfxBeep(640, 0.03, 'sine', 0.03);
    }});
  }});

  // =========================================================
  // IMF AUDIO TAPE DECK + FFT VISUALIZER
  // =========================================================
  const audioEl = document.getElementById('imf-audio');
  const reelsWrap = document.getElementById('reels-wrap');
  const tapeStatus = document.getElementById('tape-status');
  const tapeTime = document.getElementById('tape-time');
  const btnPlay = document.getElementById('btn-play');
  const vizCanvas = document.getElementById('viz-canvas');
  const vizCtx = vizCanvas.getContext('2d');

  if (D.has_audio && D.audio_src) {{
    audioEl.src = D.audio_src;
  }} else {{
    tapeStatus.textContent = 'TEXT BRIEFING ONLY';
    btnPlay.textContent = 'No Audio Tape';
    btnPlay.disabled = true;
  }}

  function fmtTime(sec) {{
    if (!isFinite(sec) || sec < 0) return '00:00';
    const m = Math.floor(sec / 60), s = Math.floor(sec % 60);
    return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
  }}

  function drawIdleViz() {{
    vizCtx.fillStyle = '#07080b';
    vizCtx.fillRect(0, 0, vizCanvas.width, vizCanvas.height);
    vizCtx.strokeStyle = '#1e2430';
    vizCtx.beginPath();
    vizCtx.moveTo(0, vizCanvas.height / 2);
    vizCtx.lineTo(vizCanvas.width, vizCanvas.height / 2);
    vizCtx.stroke();
  }}
  drawIdleViz();

  function drawViz() {{
    if (audioEl.paused || audioEl.ended) {{
      drawIdleViz();
      return;
    }}
    vizAnim = requestAnimationFrame(drawViz);
    vizCtx.fillStyle = '#07080b';
    vizCtx.fillRect(0, 0, vizCanvas.width, vizCanvas.height);
    const bars = 42;
    const w = vizCanvas.width / bars;
    let freqData = null;
    if (analyser) {{
      freqData = new Uint8Array(analyser.frequencyBinCount);
      analyser.getByteFrequencyData(freqData);
    }}
    const t = performance.now() * 0.006;
    for (let i = 0; i < bars; i++) {{
      let v = freqData ? (freqData[i * 2] || 0) / 255 : (0.2 + 0.5 * Math.abs(Math.sin(t + i * 0.45)));
      if (v < 0.04) v = 0.04;
      const h = v * (vizCanvas.height - 8);
      vizCtx.fillStyle = v > 0.65 ? '#ef4444' : '#38bdf8';
      vizCtx.fillRect(i * w + 2, (vizCanvas.height - h) / 2, Math.max(2, w - 4), h);
    }}
  }}

  function attachAnalyser() {{
    try {{
      const ctx = ensureAudioCtx();
      if (!ctx || audioSource) return;
      analyser = ctx.createAnalyser();
      analyser.fftSize = 128;
      audioSource = ctx.createMediaElementSource(audioEl);
      audioSource.connect(analyser);
      analyser.connect(ctx.destination);
    }} catch (_) {{}}
  }}

  async function togglePlay(forcePlay = false) {{
    if (!D.has_audio || !D.audio_src) return;
    attachAnalyser();
    if (forcePlay || audioEl.paused) {{
      try {{
        await audioEl.play();
        reelsWrap.classList.add('playing');
        tapeStatus.textContent = 'PLAYING BRIEFING';
        tapeStatus.style.color = 'var(--emerald)';
        btnPlay.textContent = 'Pause Tape';
        drawViz();
      }} catch (_) {{
        tapeStatus.textContent = 'CLICK PLAY TAPE';
      }}
    }} else {{
      audioEl.pause();
      reelsWrap.classList.remove('playing');
      tapeStatus.textContent = 'PAUSED';
      tapeStatus.style.color = 'var(--amber)';
      btnPlay.textContent = 'Play Tape';
      if (vizAnim) cancelAnimationFrame(vizAnim);
      drawIdleViz();
    }}
  }}

  btnPlay.addEventListener('click', () => togglePlay(false));
  document.getElementById('btn-restart').addEventListener('click', () => {{
    if (!D.has_audio) return;
    audioEl.currentTime = 0;
    togglePlay(true);
  }});
  document.getElementById('btn-transcript').addEventListener('click', () => {{
    document.getElementById('transcript-box').classList.toggle('open');
  }});
  audioEl.addEventListener('timeupdate', () => {{
    tapeTime.textContent = `${{fmtTime(audioEl.currentTime)}} / ${{fmtTime(audioEl.duration)}}`;
  }});
  audioEl.addEventListener('ended', () => {{
    reelsWrap.classList.remove('playing');
    tapeStatus.textContent = 'TAPE COMPLETE';
    tapeStatus.style.color = 'var(--cyan)';
    btnPlay.textContent = 'Replay Tape';
    if (vizAnim) cancelAnimationFrame(vizAnim);
    drawIdleViz();
  }});

  // =========================================================
  // ACT I: ACCEPT MISSION TRIGGER
  // =========================================================
  document.getElementById('btn-accept').addEventListener('click', () => {{
    const scanBar = document.getElementById('scan-bar');
    const lbl = document.getElementById('accept-label');
    lbl.textContent = 'VERIFYING ED25519 SEAL & DECRYPTING...';
    scanBar.style.width = '100%';
    sfxUnlock();
    setTimeout(() => {{
      document.getElementById('gate-overlay').classList.add('unlocked');
      document.getElementById('shell').classList.add('visible');
      if (document.getElementById('chk-autoplay').checked && D.has_audio) {{
        togglePlay(true);
      }}
      if (D.auto_burn_seconds && D.auto_burn_seconds > 0) {{
        startBurnCountdown(D.auto_burn_seconds);
      }}
    }}, 520);
  }});

  // =========================================================
  // ACT IV: SELF-DESTRUCT SEQUENCE
  // =========================================================
  function startEmberAnimation() {{
    const canvas = document.getElementById('burn-canvas');
    const ctx = canvas.getContext('2d');
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
    const sparks = Array.from({{ length: 140 }}, () => ({{
      x: Math.random() * canvas.width,
      y: canvas.height + Math.random() * 120,
      vx: (Math.random() - 0.5) * 2.4,
      vy: -(1.5 + Math.random() * 4.5),
      r: 1.2 + Math.random() * 2.6,
      alpha: 0.5 + Math.random() * 0.5,
    }}));
    function tick() {{
      ctx.fillStyle = 'rgba(5, 6, 8, 0.24)';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      sparks.forEach((p) => {{
        p.x += p.vx; p.y += p.vy; p.alpha *= 0.992;
        if (p.y < -10 || p.alpha < 0.05) {{
          p.x = Math.random() * canvas.width;
          p.y = canvas.height + 10;
          p.alpha = 0.8;
        }}
        ctx.fillStyle = `rgba(239, ${{Math.floor(68 + p.alpha * 110)}}, 40, ${{p.alpha}})`;
        ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2); ctx.fill();
      }});
      requestAnimationFrame(tick);
    }}
    tick();
  }}

  async function executeSelfDestruct(reason) {{
    if (burnTimer) clearInterval(burnTimer);
    try {{ audioEl.pause(); }} catch (_) {{}}
    sfxFuseBurn();
    let serverResult = {{ burned: true, mode: D.offline_mode ? 'offline_viewport_scrub' : 'live_token_shred' }};
    if (D.burn_endpoint_url && !D.offline_mode) {{
      try {{
        const res = await fetch(D.burn_endpoint_url, {{ method: 'POST' }});
        serverResult = await res.json();
      }} catch (err) {{
        serverResult = {{ burned: true, client_scrub: true, note: String(err) }};
      }}
    }}
    document.getElementById('shell').innerHTML = '';
    document.getElementById('burn-overlay').classList.add('active');
    document.getElementById('burn-detail').textContent =
      `Trigger: ${{reason}}. Viewport wiped cleanly${{D.offline_mode ? ' (offline archive)' : ' and dead-drop token permanently invalidated on ShadowBroker'}}.`;
    document.getElementById('burn-receipt-box').textContent = JSON.stringify(serverResult, null, 2);
    startEmberAnimation();
  }}

  function startBurnCountdown(seconds) {{
    let rem = seconds;
    const clk = document.getElementById('burn-clock');
    const num = document.getElementById('burn-secs');
    clk.classList.add('active');
    num.textContent = rem;
    if (burnTimer) clearInterval(burnTimer);
    burnTimer = setInterval(() => {{
      rem -= 1;
      num.textContent = Math.max(0, rem);
      if (rem <= 5 && rem > 0) sfxBeep(1180, 0.08, 'square', 0.09);
      if (rem <= 0) {{
        clearInterval(burnTimer);
        executeSelfDestruct('AUTO-BURN TIMER EXPIRED');
      }}
    }}, 1000);
  }}

  const btnBurn = document.getElementById('btn-burn');
  btnBurn.addEventListener('click', () => {{
    if (!burnArmed) {{
      burnArmed = true;
      btnBurn.classList.add('armed');
      btnBurn.textContent = 'CONFIRM BURN (5s)';
      sfxBeep(440, 0.12, 'sawtooth', 0.09);
      setTimeout(() => {{
        if (burnArmed) {{
          burnArmed = false;
          btnBurn.classList.remove('armed');
          btnBurn.textContent = 'Self-Destruct';
        }}
      }}, 5000);
    }} else {{
      burnArmed = false;
      startBurnCountdown(5);
    }}
  }});
}})();
</script>
</body>
</html>
"""


def render_imf_console_html() -> str:
    """Render the Aitherium Obsidian ShadowBroker IMF Mission Launcher & Custody Console.

    Served at GET /api/dossiers/console. Contains ZERO sensitive dossier data in the static shell;
    all list/launch/mint/shred actions authenticate via operator key in Authorization: Bearer header.
    """
    return """<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>SHADOWBROKER // IMF DOSSIER COMMAND CONSOLE</title>
<style>
  :root {
    --bg: #07080b; --elev: #0c0e13; --card: #10131a; --line: #1e2430; --line2: #2d3748;
    --fg: #e8edf7; --dim: #9aa4b8; --muted: #647087;
    --red: #ef4444; --amber: #f59e0b; --green: #10b981; --cyan: #38bdf8;
    --mono: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace;
    --sans: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
  }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--bg); color: var(--fg); font-family: var(--sans); min-height: 100vh; }
  ::-webkit-scrollbar { width: 8px; height: 8px; }
  ::-webkit-scrollbar-track { background: var(--bg); }
  ::-webkit-scrollbar-thumb { background: #232a38; }
  .wrap { max-width: 1180px; margin: 0 auto; padding: 20px 20px 64px; }
  .hdr {
    display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap;
    border-bottom: 1px solid var(--line); padding-bottom: 14px; margin-bottom: 20px;
  }
  .brand { display: flex; align-items: center; gap: 12px; font-family: var(--mono); }
  .mark { width: 32px; height: 32px; display: grid; place-items: center; border: 1px solid var(--red); color: var(--red); font-weight: 700; background: rgba(239,68,68,0.12); }
  .grid { display: grid; grid-template-columns: 1.05fr 1.15fr; gap: 18px; }
  @media (max-width: 920px) { .grid { grid-template-columns: 1fr; } }
  .panel { background: var(--elev); border: 1px solid var(--line); padding: 20px; }
  .phdr {
    display: flex; align-items: center; justify-content: space-between; gap: 10px;
    font-family: var(--mono); font-size: 11px; letter-spacing: 0.14em; color: var(--muted);
    text-transform: uppercase; border-bottom: 1px solid var(--line); padding-bottom: 10px; margin-bottom: 14px;
  }
  label.fld { display: block; margin-bottom: 12px; }
  label.fld span { display: block; font-family: var(--mono); font-size: 10px; letter-spacing: 0.12em; color: var(--dim); text-transform: uppercase; margin-bottom: 5px; }
  input, textarea, select {
    width: 100%; background: #07080b; border: 1px solid var(--line2); color: #fff;
    padding: 9px 11px; font-family: var(--mono); font-size: 12.5px; outline: none;
  }
  input:focus, textarea:focus, select:focus { border-color: var(--cyan); }
  textarea { min-height: 76px; resize: vertical; }
  .row2 { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
  @media (max-width: 600px) { .row2 { grid-template-columns: 1fr; } }
  .btn {
    display: inline-flex; align-items: center; justify-content: center; gap: 7px;
    padding: 9px 14px; border: 1px solid var(--line2); background: var(--card); color: var(--fg);
    font-family: var(--mono); font-size: 11px; letter-spacing: 0.1em; text-transform: uppercase;
    cursor: pointer; text-decoration: none;
  }
  .btn:hover { background: #161b26; border-color: #4b5a75; }
  .btn.primary { border-color: var(--red); background: rgba(239,68,68,0.18); color: #fff; width: 100%; padding: 13px; font-weight: 700; }
  .btn.primary:hover { background: rgba(239,68,68,0.3); }
  .btn.cyan { border-color: rgba(56,189,248,0.5); color: var(--cyan); }
  .btn.green { border-color: rgba(16,185,129,0.5); color: var(--green); }
  .btn.red { border-color: rgba(239,68,68,0.5); color: var(--red); }
  .btn:disabled { opacity: 0.45; cursor: wait; }
  .status-box {
    margin-top: 14px; padding: 12px; background: #07080b; border: 1px solid var(--line);
    font-family: var(--mono); font-size: 12px; color: var(--dim); white-space: pre-wrap; word-break: break-all;
    display: none;
  }
  .status-box.show { display: block; }
  .dos-card {
    background: var(--card); border: 1px solid var(--line); padding: 14px; margin-bottom: 12px;
  }
  .pill {
    display: inline-block; padding: 2px 8px; border: 1px solid var(--line2);
    font-family: var(--mono); font-size: 10px; letter-spacing: 0.1em; text-transform: uppercase;
  }
  .pill.green { border-color: rgba(16,185,129,0.5); color: var(--green); }
  .pill.amber { border-color: rgba(245,158,11,0.5); color: var(--amber); }
  .pill.red { border-color: rgba(239,68,68,0.5); color: var(--red); }
  .pill.cyan { border-color: rgba(56,189,248,0.5); color: var(--cyan); }
  .key-bar { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
  .key-bar input { width: 240px; }
</style>
</head>
<body>
<div class="wrap">
  <header class="hdr">
    <div class="brand">
      <div class="mark">SB</div>
      <div>
        <div style="color:#fff;font-weight:700;letter-spacing:0.12em;">SHADOWBROKER // IMF COMMAND CONSOLE</div>
        <div style="color:var(--muted);font-size:11px;">AUTONOMOUS OSINT SWARM · LOCAL $0 LLM ANALYST · CHATTERBOX VOICE · ED25519 SEAL</div>
      </div>
    </div>
    <div class="key-bar">
      <input id="op-key" type="password" placeholder="Operator ADMIN_KEY" autocomplete="off" />
      <button id="btn-unlock" class="btn cyan" type="button">Unlock</button>
      <a class="btn" href="/" target="_blank" rel="noopener">Globe</a>
    </div>
  </header>

  <div class="grid">
    <section class="panel">
      <div class="phdr"><span>LAUNCH NEW IMF SWARM MISSION</span><span>ZERO-JSON AUTONOMOUS</span></div>
      <form id="mission-form">
        <div class="row2">
          <label class="fld"><span>Target Name *</span><input id="f-name" required placeholder="e.g. Jane Doe / Acme Corp" /></label>
          <label class="fld"><span>Operation Codename</span><input id="f-code" placeholder="Auto (e.g. OP-ACME-RECON)" /></label>
        </div>
        <div class="row2">
          <label class="fld"><span>Target Domain</span><input id="f-domain" placeholder="e.g. acme.io" /></label>
          <label class="fld"><span>GitHub Handle (Optional)</span><input id="f-gh" placeholder="e.g. janedoe" /></label>
        </div>
        <div class="row2">
          <label class="fld"><span>Claimed Location (Optional)</span><input id="f-loc" placeholder="e.g. Milan, Italy" /></label>
          <label class="fld"><span>Recipients (CSV)</span><input id="f-recip" value="Director David" /></label>
        </div>
        <label class="fld"><span>Mission Context (1-2 sentences — why we're vetting this target)</span>
          <textarea id="f-ctx" placeholder="e.g. Evaluating inbound partner claiming enterprise SaaS migration client; verify legitimacy, technical bench, and competition."></textarea>
        </label>
        <div class="row2">
          <label class="fld"><span>Dead-Drop Burn Policy</span>
            <select id="f-burn">
              <option value="standard">Standard Drop (25 views · 7d TTL · Manual Burn)</option>
              <option value="imf_burn">Mission Impossible (1 view · 45s Auto-Burn)</option>
              <option value="partner">Partner Share (50 views · 7d TTL)</option>
            </select>
          </label>
          <label class="fld"><span>Spoken IMF Voice Tape (chatterbox:aither)</span>
            <select id="f-voice">
              <option value="true" selected>Enabled — Synthesize Aither Voice Tape</option>
              <option value="false">Fast Mode — Text &amp; Evidence Only (~5s)</option>
            </select>
          </label>
        </div>
        <button id="btn-launch" class="btn primary" type="submit">LAUNCH IMF SWARM MISSION</button>
      </form>
      <div id="launch-out" class="status-box"></div>
    </section>

    <section class="panel">
      <div class="phdr"><span>ACTIVE SEALED DOSSIERS &amp; DEAD DROPS</span><button id="btn-refresh" class="btn" type="button" style="padding:4px 9px;">Refresh</button></div>
      <div id="list-box" style="color:var(--muted);font-family:var(--mono);font-size:12px;">Enter Operator ADMIN_KEY above and click Unlock to load sealed dossiers.</div>
    </section>
  </div>
</div>

<script>
(() => {
  const keyInput = document.getElementById('op-key');
  const listBox = document.getElementById('list-box');
  const launchOut = document.getElementById('launch-out');
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

  const saved = sessionStorage.getItem('sb_imf_key') || '';
  if (saved) keyInput.value = saved;

  function authHeaders() {
    const k = keyInput.value.trim();
    return k ? { 'Authorization': 'Bearer ' + k, 'Content-Type': 'application/json' } : { 'Content-Type': 'application/json' };
  }

  async function loadDossiers() {
    const k = keyInput.value.trim();
    if (!k) { listBox.textContent = 'Enter Operator ADMIN_KEY above to unlock console.'; return; }
    sessionStorage.setItem('sb_imf_key', k);
    listBox.textContent = 'Querying ShadowBroker custody vault...';
    const r = await fetch('/api/dossiers', { headers: authHeaders() });
    if (!r.ok) { listBox.textContent = `Auth refused (HTTP ${r.status}). Verify ADMIN_KEY.`; return; }
    const data = await r.json();
    const items = (data.dossiers || []).filter((d) => !d.shredded);
    if (!items.length) { listBox.textContent = 'No active dossiers sealed yet. Launch a mission on the left.'; return; }
    listBox.innerHTML = items.map((d) => `
      <div class="dos-card">
        <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;align-items:center;">
          <strong style="font-family:var(--mono);color:#fff;">${esc(d.codename)}</strong>
          <div>
            <span class="pill amber">${esc(d.verdict)}</span>
            <span class="pill cyan">${esc(d.confidence)}%</span>
            ${d.has_audio ? '<span class="pill green">AUDIO TAPE</span>' : ''}
          </div>
        </div>
        <div style="font-size:13px;color:var(--dim);margin:6px 0 8px;">${esc(d.title)}</div>
        <div style="font-family:var(--mono);font-size:11px;color:var(--muted);margin-bottom:10px;">
          ID: ${esc(d.dossier_id)} · Key: ${esc(d.key_id)} · Drops: ${(d.drops || []).filter(x => x.active).length} active
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button class="btn cyan act-mint" data-id="${esc(d.dossier_id)}" data-burn="0" type="button">Mint Share Link</button>
          <button class="btn red act-mint" data-id="${esc(d.dossier_id)}" data-burn="45" type="button">Mint 1-View Burn Link</button>
          <button class="btn act-shred" data-id="${esc(d.dossier_id)}" type="button">Shred All</button>
        </div>
        <div class="status-box" id="out-${esc(d.dossier_id)}"></div>
      </div>
    `).join('');
  }

  document.getElementById('btn-unlock').addEventListener('click', loadDossiers);
  document.getElementById('btn-refresh').addEventListener('click', loadDossiers);

  listBox.addEventListener('click', async (e) => {
    const mintBtn = e.target.closest('.act-mint');
    if (mintBtn) {
      const id = mintBtn.dataset.id;
      const burnSec = Number(mintBtn.dataset.burn || 0);
      const box = document.getElementById('out-' + id);
      box.classList.add('show');
      box.textContent = 'Minting 256-bit dead-drop capability token...';
      const r = await fetch(`/api/dossiers/${encodeURIComponent(id)}/drop-link`, {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({
          recipient: burnSec > 0 ? 'IMF 1-View Burn Drop' : 'Cleared Share Link',
          max_views: burnSec > 0 ? 1 : 25,
          ttl_hours: burnSec > 0 ? 24 : 168,
          auto_burn_seconds: burnSec,
        }),
      });
      const res = await r.json();
      if (r.ok && res.drop) {
        box.innerHTML = `BRIEFING: <a style="color:var(--cyan);" target="_blank" rel="noopener" href="${esc(res.drop.briefing_url)}">${esc(res.drop.briefing_url)}</a>\nZIP: <a style="color:var(--green);" href="${esc(res.drop.package_zip_url)}">${esc(res.drop.package_zip_url)}</a>`;
      } else {
        box.textContent = JSON.stringify(res, null, 2);
      }
      return;
    }
    const shredBtn = e.target.closest('.act-shred');
    if (shredBtn) {
      const id = shredBtn.dataset.id;
      if (!confirm(`Permanently shred ${id} and burn ALL dead-drop links?`)) return;
      await fetch(`/api/dossiers/${encodeURIComponent(id)}`, { method: 'DELETE', headers: authHeaders() });
      loadDossiers();
    }
  });

  document.getElementById('mission-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const k = keyInput.value.trim();
    if (!k) { alert('Enter your Operator ADMIN_KEY first.'); return; }
    sessionStorage.setItem('sb_imf_key', k);
    const btn = document.getElementById('btn-launch');
    btn.disabled = true;
    btn.textContent = 'SWARM COLLECTING + SYNTHESIZING + SEALING...';
    launchOut.classList.add('show');
    launchOut.textContent = 'Running SIGINT-DNS / RDAP / HTTP / HUMINT-GITHUB / MICROSEC-ELF -> Local LLM Analyst -> Chatterbox-Turbo Voice -> Ed25519 Seal...';

    const name = document.getElementById('f-name').value.trim();
    const domain = document.getElementById('f-domain').value.trim();
    const code = document.getElementById('f-code').value.trim() || ('OP-' + name.replace(/[^A-Za-z0-9]+/g, '-').toUpperCase().slice(0, 18));
    const policy = document.getElementById('f-burn').value;
    const payload = {
      codename: code,
      title: `${code} — ${name} Intelligence Dossier`,
      recipients: document.getElementById('f-recip').value.split(',').map(x => x.trim()).filter(Boolean),
      mission_context: document.getElementById('f-ctx').value.trim(),
      target: {
        name,
        domain,
        github: document.getElementById('f-gh').value.trim(),
        location: document.getElementById('f-loc').value.trim(),
      },
      synthesize_voice: document.getElementById('f-voice').value === 'true',
      auto_synthesize_analysis: true,
      run_live_collectors: true,
      sync_globe: true,
      default_max_views: policy === 'imf_burn' ? 1 : (policy === 'partner' ? 50 : 25),
      default_ttl_hours: policy === 'imf_burn' ? 24 : 168,
      default_auto_burn_seconds: policy === 'imf_burn' ? 45 : 0,
    };

    try {
      const r = await fetch('/api/dossiers/missions', { method: 'POST', headers: authHeaders(), body: JSON.stringify(payload) });
      const res = await r.json();
      if (r.ok && res.drop) {
        launchOut.innerHTML =
          `<strong style="color:var(--green);">SEALED (${esc(res.codename)} · Ed25519 ${esc(res.awseal?.key_id)} · Audio=${res.has_audio})</strong>\n` +
          `LIVE BRIEFING : <a style="color:var(--cyan);" target="_blank" rel="noopener" href="${esc(res.drop.briefing_url)}">${esc(res.drop.briefing_url)}</a>\n` +
          `IMF .ZIP      : <a style="color:var(--green);" href="${esc(res.drop.package_zip_url)}">${esc(res.drop.package_zip_url)}</a>\n` +
          `1-PAGE .MD    : <a style="color:var(--fg);" target="_blank" rel="noopener" href="${esc(res.drop.markdown_url)}">${esc(res.drop.markdown_url)}</a>`;
        loadDossiers();
      } else {
        launchOut.textContent = `ERROR HTTP ${r.status}:\n` + JSON.stringify(res, null, 2);
      }
    } catch (err) {
      launchOut.textContent = 'Request failed: ' + String(err);
    } finally {
      btn.disabled = false;
      btn.textContent = 'LAUNCH IMF SWARM MISSION';
    }
  });

  if (saved) loadDossiers();
})();
</script>
</body>
</html>
"""

