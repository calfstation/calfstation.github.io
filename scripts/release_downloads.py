"""Read public Release ZIP counters into the home feed. Never fetch a ZIP or write Firebase."""
from __future__ import annotations

import re
from time import monotonic
from urllib.parse import unquote, urlsplit

import requests

API = "https://api.github.com/repos/calfstation/calfstation-patches/releases"
TAG = re.compile(r"([a-z0-9][a-z0-9_-]*)-v[0-9][a-z0-9._-]*", re.I)
LINK = re.compile(r"/calfstation/calfstation-patches/releases/download/([^/]+)/[^/]+[.]zip", re.I)
KNOWN = {"81": "kuro-no-ken", "126": "kb2"}

# 2026-12-17 KST. The existing 4,789 estimate already covers these 1,822
# downloads. Freeze offsets by asset ID so a new file starts at its first download.
KURO_AT_SWITCH = {
    "664179046": 890, "680478905": 539, "680481021": 8,
    "781686360": 382, "781686447": 3,
}


def detect_series(soup):
    """Pick a unique project slug from a ZIP post, never from a web patcher."""
    if soup.select_one('.calf-patch-auto[data-patch-url]:not([data-patch-url=""]), iframe.calf-patcher-frame'):
        return None
    slugs = set()
    body = soup.select_one("#article-view, .tt_article_useless_p_margin, .entry-content") or soup
    for link in body.select('a[href*="/releases/download/"]'):
        try:
            url = urlsplit(link["href"].strip())
        except ValueError:
            continue
        if url.scheme != "https" or url.hostname != "github.com":
            continue
        path = LINK.fullmatch(unquote(url.path))
        tag = TAG.fullmatch(path[1]) if path else None
        if tag:
            slugs.add(tag[1].lower())
    return slugs.pop() if len(slugs) == 1 else None


def public_releases():
    # Unauthenticated, bounded, paginated read of the public distribution repo.
    deadline = monotonic() + 20
    for page in range(1, 21):
        if monotonic() > deadline:
            raise TimeoutError("release list time budget exceeded")
        response = requests.get(API, params={"per_page": 100, "page": page},
                                headers={"Accept": "application/vnd.github+json"}, timeout=(4, 8))
        response.raise_for_status()
        data = response.json()
        if not isinstance(data, list):
            raise ValueError("expected release list")
        yield from data
        if "next" not in response.links:
            return
    raise ValueError("too many release pages")


def collect(archive, previous, releases):
    """Use per-asset maxima for deleted, replaced, reordered or temporarily absent files."""
    series = dict(KNOWN)
    for key, row in previous.items():
        if key.isdigit() and isinstance(row, dict) and row.get("series"):
            series.setdefault(key, row["series"])
    for post in archive:
        slug = post.get("releaseSeries")
        key = post["path"].lstrip("/")
        if slug and key.isdigit() and slug not in series.values():
            series.setdefault(key, slug)

    projects = {slug: {} for slug in series.values()}
    for release in releases:
        if release["draft"] or release["prerelease"]:
            continue
        tag = TAG.fullmatch(release["tag_name"])
        if not tag or tag[1].lower() not in projects:
            continue
        assets = projects[tag[1].lower()]
        for asset in release["assets"]:
            if asset["state"] != "uploaded" or not asset["name"].lower().endswith(".zip"):
                continue
            uid, count = asset["id"], asset["download_count"]
            if type(uid) is not int or uid <= 0 or type(count) is not int or count < 0:
                raise ValueError("invalid release asset counter")
            assets[str(uid)] = max(assets.get(str(uid), 0), count)

    result = {}
    for key, slug in series.items():
        old = previous.get(key, {})
        peaks = dict(KURO_AT_SWITCH) if slug == "kuro-no-ken" else {}
        for source in (old.get("assets", {}), projects[slug]):
            for uid, count in source.items():
                peaks[uid] = max(peaks.get(uid, 0), count)
        total = sum(peaks.values()) if peaks else None  # pending vs. published with 0 downloads
        if slug == "kuro-no-ken":
            total = 4789 + total - sum(KURO_AT_SWITCH.values())
        result[key] = {"series": slug, "assets": peaks, "total": total}
    return result


def snapshot(archive, previous_feed):
    previous = previous_feed.get("releaseDownloads", {})
    try:
        result = collect(archive, previous, public_releases())
    except Exception as exc:
        print(f"::warning::ZIP download sync skipped, retaining last totals: {exc}")
        return previous
    print("Release ZIP totals:", {key: row["total"] for key, row in result.items()})
    return result
