#!/usr/bin/env python3
"""
CALF STATION home-feed.json generator
=====================================

이 스크립트는 GitHub Actions에서 실행됩니다.
방문자 브라우저가 무거운 Tistory 페이지 여러 장을 읽지 않도록,
서버 측에서 미리 HOME 데이터만 아주 작은 JSON으로 압축합니다.

출력:
- 오늘의 꽃송아지 2
- 게시물 댓글 + 방명록 원글 최신 2
- 한글화 3
- NEXT 전체 + 분석/한글화/검수/평균 진행률
- 프로젝트 히스토리 3

방문자 HOME은 이 JSON 1개만 읽습니다.
"""

from __future__ import annotations

import json
import os
import re
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import urljoin, urlparse

import requests
from bs4 import BeautifulSoup

import release_downloads

BASE = "https://calfstation.tistory.com"
OUT = Path(__file__).resolve().parents[1] / "home-feed.json"

URLS = {
    "home": BASE + "/",
    "patch": BASE + "/category/%ED%95%9C%EA%B8%80%ED%99%94",
    "next": BASE + "/category/NEXT",
    "history": BASE + "/category/%ED%94%84%EB%A1%9C%EC%A0%9D%ED%8A%B8%20%ED%9E%88%EC%8A%A4%ED%86%A0%EB%A6%AC",
    "daily": BASE + "/category/%EC%98%A4%EB%8A%98%EC%9D%98%20%EA%BD%83%EC%86%A1%EC%95%84%EC%A7%80",
    "guestbook": BASE + "/guestbook",
}

OWNER_NAMES = {"꽃송아지", "CALF STATION"}

LEGACY_PATCH_SHORT = {
    "/6": "열혈피구 한글패치",
    "/8": "더블 드래곤 2 한글패치",
    "/17": "열혈하키 한글패치",
    "/20": "열혈축구2 한글패치",
}

SESSION = requests.Session()
SESSION.headers.update({
    "User-Agent": "CALF-STATION-HomeFeed/1.0 (+https://calfstation.tistory.com/)",
    "Accept-Language": "ko-KR,ko;q=0.9,en;q=0.5",
})

KST = timezone(timedelta(hours=9))


def clean(value: str | None) -> str:
    return re.sub(r"\s+", " ", value or "").strip()


def fetch_soup(url: str) -> BeautifulSoup:
    response = SESSION.get(url, timeout=25)
    response.raise_for_status()
    return BeautifulSoup(response.text, "html.parser")


def path_from_href(href: str) -> str:
    parsed = urlparse(urljoin(BASE, href or ""))
    return parsed.path.rstrip("/") or "/"


def parse_post_list(soup: BeautifulSoup, limit: int) -> list[dict]:
    posts = []
    for link in soup.select(".list-card .post-list > .post-item > a[href]"):
        href = link.get("href", "")
        path = path_from_href(href)
        strong = link.select_one(".post-text strong")
        em = link.select_one(".post-text em")
        title = clean(
            link.get("data-tiara-copy")
            or link.get("data-tiara-name")
            or (strong.get_text(" ", strip=True) if strong else "")
        )
        if not path or not title:
            continue
        posts.append({
            "url": path,
            "path": path,
            "title": title,
            "date": clean(em.get_text(" ", strip=True) if em else ""),
        })
        if len(posts) >= limit:
            break
    return posts


def parse_paginated_post_list(
    url: str,
    limit: int,
    max_pages: int = 10,
) -> list[dict]:
    """
    Tistory category pagination collector.

    /category/NEXT is paged, so fetching only the first document silently
    truncates the project feed. Read successive ?page=N documents, dedupe by
    post path, and stop when Tistory returns no new posts (including the case
    where it repeats the last page).
    """
    posts: list[dict] = []
    seen: set[str] = set()

    for page in range(1, max_pages + 1):
        separator = "&" if "?" in url else "?"
        soup = fetch_soup(f"{url}{separator}page={page}")
        page_posts = parse_post_list(soup, limit)

        if not page_posts:
            break

        added = 0

        for post in page_posts:
            path = post.get("path", "")
            if not path or path in seen:
                continue

            seen.add(path)
            posts.append(post)
            added += 1

            if len(posts) >= limit:
                return posts

        if added == 0:
            break

    return posts


PLATFORM_META = {
    "fc": ("패미컴", "FC"),
    "sfc": ("슈퍼 패미컴", "SFC"),
    "md": ("메가 드라이브", "MD"),
    "sms": ("세가 마스터 시스템", "SMS"),
    "pce": ("PC 엔진", "PCE"),
    "gg": ("게임 기어", "GG"),
    "gb": ("게임보이", "GB"),
    "gbc": ("게임보이 컬러", "GBC"),
    "gba": ("게임보이 어드밴스", "GBA"),
    "nds": ("닌텐도 DS", "NDS"),
    "3ds": ("닌텐도 3DS", "3DS"),
    "n64": ("닌텐도 64", "N64"),
    "gc": ("게임큐브", "GC"),
    "wii": ("Wii", "Wii"),
    "ps1": ("플레이스테이션", "PS1"),
    "ps2": ("플레이스테이션 2", "PS2"),
    "psp": ("PSP", "PSP"),
    "sat": ("세가 새턴", "SAT"),
    "dc": ("드림캐스트", "DC"),
    "ng": ("네오지오", "NG"),
    "ngp": ("네오지오 포켓", "NGP"),
    "ngpc": ("네오지오 포켓 컬러", "NGPC"),
    "ws": ("원더스완", "WS"),
    "wsc": ("원더스완 컬러", "WSC"),
}

PLATFORM_ALIASES = {
    "famicom": "fc",
    "familycomputer": "fc",
    "superfamicom": "sfc",
    "snes": "sfc",
    "megadrive": "md",
    "genesis": "md",
    "mastersystem": "sms",
    "pcengine": "pce",
    "gamegear": "gg",
    "gameboy": "gb",
    "gameboycolor": "gbc",
    "gameboyadvance": "gba",
    "ds": "nds",
    "nintendods": "nds",
    "nintendo3ds": "3ds",
    "nintendo64": "n64",
    "gamecube": "gc",
    "playstation": "ps1",
    "psx": "ps1",
    "playstation2": "ps2",
    "segasaturn": "sat",
    "saturn": "sat",
    "dreamcast": "dc",
    "neogeo": "ng",
    "neogeopocket": "ngp",
    "neogeopocketcolor": "ngpc",
    "wonderswan": "ws",
    "wonderswancolor": "wsc",
}


def platform_meta_from_raw(value: str | None) -> dict:
    raw = clean(value)
    if not raw:
        return {
            "code": "fc",
            "label": PLATFORM_META["fc"][0],
            "short": PLATFORM_META["fc"][1],
            "raw": "",
        }

    parts = [clean(v) for v in raw.split("/", 1)]
    head = parts[0]
    label_hint = parts[1] if len(parts) > 1 else ""

    compact = re.sub(r"[^a-z0-9]+", "", head.lower())
    code = PLATFORM_ALIASES.get(compact, compact)

    whole = re.sub(r"[^a-z0-9]+", "", raw.lower())
    if not re.fullmatch(r"[a-z0-9]{2,8}", code or ""):
        code = PLATFORM_ALIASES.get(whole, "")

    known_text = raw.lower()
    if not code:
        checks = [
            ("게임보이 컬러", "gbc"),
            ("게임보이 어드밴스", "gba"),
            ("게임보이", "gb"),
            ("슈퍼 패미컴", "sfc"),
            ("슈퍼패미컴", "sfc"),
            ("패미컴", "fc"),
            ("메가 드라이브", "md"),
            ("메가드라이브", "md"),
            ("세가 마스터 시스템", "sms"),
            ("pc 엔진", "pce"),
            ("pc엔진", "pce"),
            ("게임 기어", "gg"),
            ("게임기어", "gg"),
            ("닌텐도 ds", "nds"),
            ("닌텐도 3ds", "3ds"),
            ("닌텐도 64", "n64"),
            ("게임큐브", "gc"),
            ("플레이스테이션 2", "ps2"),
            ("플레이스테이션", "ps1"),
            ("세가 새턴", "sat"),
            ("드림캐스트", "dc"),
        ]
        for needle, candidate in checks:
            if needle in known_text:
                code = candidate
                break

    if not code or not re.fullmatch(r"[a-z0-9]{2,8}", code):
        code = "other"

    if code in PLATFORM_META:
        known_label, known_short = PLATFORM_META[code]
    else:
        known_label, known_short = code.upper(), code.upper()

    return {
        "code": code,
        "label": label_hint or known_label,
        "short": head if re.fullmatch(r"[A-Za-z0-9]{2,8}", head) else known_short,
        "raw": raw,
    }


def enrich_patch_archive(post: dict) -> dict:
    result = dict(post)

    try:
        soup = fetch_soup(urljoin(BASE, post["url"]))

        block = soup.select_one(".calf-patch-auto")
        series = release_downloads.detect_series(soup)
        if series:
            result["releaseSeries"] = series
        declared = clean(
            (
                block.get("data-platform-code")
                or block.get("data-platform")
                or ""
            )
            if block
            else ""
        )

        platform = platform_meta_from_raw(declared or "FC / 패미컴")

        # 배포글 생성기가 이미 명시한 대표 커버를 가장 우선합니다.
        # og:image는 티스토리 대표이미지/비공개 상태에 따라 다른 이미지가 잡힐 수 있어
        # 아카이브 카드용으로는 data-cover-image가 더 정확합니다.
        cover_image = clean(block.get("data-cover-image", "")) if block else ""
        thumbnail = clean(block.get("data-thumbnail", "")) if block else ""
        image_node = soup.select_one('meta[property="og:image"]')
        og_image = clean(image_node.get("content", "")) if image_node else ""
        image = cover_image or thumbnail or og_image

        saved = clean(block.get("data-home-card-title", "")) if block else ""
        result.update({
            "image": image,
            "platform": declared,
            "platformCode": platform["code"],
            "platformLabel": platform["label"],
            "platformShort": platform["short"],
            "displayTitle": saved or post["title"],
        })
        return result

    except Exception as exc:
        print(f"[patch-archive] detail failed {post['url']}: {exc}", file=sys.stderr)
        platform = platform_meta_from_raw("FC / 패미컴")
        result.update({
            "image": "",
            "platform": "",
            "platformCode": platform["code"],
            "platformLabel": platform["label"],
            "platformShort": platform["short"],
            "displayTitle": post["title"],
        })
        return result


def patch_fallback_title(post: dict) -> str:
    return LEGACY_PATCH_SHORT.get(post["path"], post["title"])


def enrich_patch(post: dict) -> dict:
    result = dict(post)
    result["subtitle"] = post["title"]

    legacy = LEGACY_PATCH_SHORT.get(post["path"])
    if legacy:
        result["displayTitle"] = legacy
        return result

    try:
        soup = fetch_soup(urljoin(BASE, post["url"]))
        node = soup.select_one(
            ".calf-patch-auto[data-home-card-title], "
            ".calf-patch-auto[data-seo-source]"
        )
        saved = clean(node.get("data-home-card-title", "")) if node else ""
        raw = clean(node.get("data-seo-aliases", "")) if node else ""
        first = ""
        if raw:
            first = next(
                (clean(v) for v in re.split(r"[|,，\n]+", raw) if clean(v)),
                "",
            )
        auto = (
            first
            if re.search(r"한글\s*패치", first, re.I)
            else (first + " 한글패치" if first else post["title"])
        )
        result["displayTitle"] = saved or auto
    except Exception as exc:
        print(f"[patch] detail failed {post['url']}: {exc}", file=sys.stderr)
        result["displayTitle"] = patch_fallback_title(post)

    return result


def history_base(title: str) -> str:
    text = clean(title)
    if re.search(r"다운타운\s*열혈물어|열혈물어", text):
        return "열혈물어 한글화 작업기"
    if re.search(r"열혈시대극|다운타운\s*스페셜", text):
        return "열혈시대극 한글화 작업기"
    if re.search(r"열혈축구리그|열혈축구2|열혈사커리그", text):
        return "열혈축구2 한글화 작업기"
    if re.search(r"열혈하키|열혈하키부", text):
        return "열혈하키 한글화 작업기"
    if re.search(r"캡틴\s*츠바사\s*(?:V|5)", text, re.I):
        return "캡틴 츠바사 V 한글화 작업기"

    cleaned = re.sub(r"\s*히스토리\s*", " ", text, flags=re.I)
    cleaned = re.sub(r"\s*-?\s*PAGE\s*\d+.*$", "", cleaned, flags=re.I)
    cleaned = re.sub(r"\s*\(END\)\s*", " ", cleaned, flags=re.I)
    cleaned = clean(cleaned)
    return (cleaned or "프로젝트") + " 한글화 작업기"


def enrich_history(post: dict) -> dict:
    title = clean(post["title"])
    match = re.search(r"PAGE\s*(\d+)", title, re.I)
    page = int(match.group(1)) if match else 0
    subtitle = history_base(title)
    if page > 0:
        subtitle += f" {page}"

    result = dict(post)
    result["displayTitle"] = title
    result["subtitle"] = subtitle
    return result


def clamp(value) -> int:
    try:
        n = float(value)
    except Exception:
        return 0
    return max(0, min(100, round(n)))


def is_next_complete(value: str | None) -> bool:
    state = re.sub(r"\s+", "", clean(value)).lower()
    return state in {
        "complete",
        "completed",
        "done",
        "완료",
        "테스트완료",
    }


def permanent_next_image(post: dict) -> str:
    """Keep one original thumbnail per post, independently of CDN signatures."""
    path = post.get("path") or post.get("url", "")
    if not re.fullmatch(r"/[0-9]+", path):
        return ""
    folder = OUT.parent / "screenshots"
    stem = "next-" + path[1:]
    base = "https://calfstation.github.io/screenshots/"
    formats = {"JPEG": "jpg", "PNG": "png", "WEBP": "webp", "GIF": "gif"}
    for suffix in formats.values():
        target = folder / f"{stem}.{suffix}"
        if target.is_file() and target.stat().st_size:
            return base + target.name

    url = post.get("image") or ""
    if url.startswith(base) and "?" not in url:
        return url
    parsed = urlparse(url)
    if parsed.scheme != "https" or parsed.hostname not in {
        "img1.daumcdn.net", "img2.daumcdn.net", "blog.kakaocdn.net",
        "t1.daumcdn.net", "t1.kakaocdn.net",
    }:
        return ""
    try:
        from io import BytesIO
        from PIL import Image
        with SESSION.get(url, timeout=(4, 12), stream=True, allow_redirects=False) as response:
            if response.status_code != 200:
                raise ValueError(f"HTTP {response.status_code}")
            data = bytearray()
            for chunk in response.iter_content(65536):
                data.extend(chunk)
                if len(data) > 8 * 1024 * 1024:
                    raise ValueError("oversized thumbnail")
        with Image.open(BytesIO(data)) as image:
            suffix = formats[image.format]
            if image.width * image.height > 16000000:
                raise ValueError("oversized dimensions")
            image.load()
        folder.mkdir(exist_ok=True)
        target = folder / f"{stem}.{suffix}"
        temp = folder / f".{stem}.tmp"
        temp.write_bytes(data)
        temp.replace(target)
        return base + target.name
    except (OSError, ValueError, KeyError, Image.DecompressionBombError) as exc:
        print(f"[next] retry thumbnail {path} on next run ({type(exc).__name__})", file=sys.stderr)
        return ""


def enrich_next(post: dict) -> dict | None:
    try:
        soup = fetch_soup(urljoin(BASE, post["url"]))
        block = soup.select_one(".calf-next-project")
        if not block:
            return None

        analysis = clamp(block.get("data-analysis", 0))
        translation = clamp(block.get("data-translation", 0))
        review = clamp(
            block.get("data-review")
            or block.get("data-verification")
            or 0
        )
        average = round((analysis + translation + review) / 3)
        title = clean(block.get("data-project-title") or post["title"])

        result = dict(post)
        image_node = soup.select_one('meta[property="og:image"]')
        image = clean(image_node.get("content", "")) if image_node else ""

        result.update({
            "title": title,
            "analysis": analysis,
            "translation": translation,
            "review": review,
            "average": average,
            "platform": clean(block.get("data-platform") or ""),
            "test": clean(block.get("data-test") or ""),
            "image": image,
        })
        return result
    except Exception as exc:
        print(f"[next] detail failed {post['url']}: {exc}", file=sys.stderr)
        return None


TIME_FIELDS = ("time", "timeSource", "timePrecision", "timeEstimated", "timeRaw")


def parse_time(text: str, *, now: datetime | None = None) -> float:
    """Backward-compatible numeric sorting value; see parse_time_info for provenance."""
    return parse_time_info(text, now=now)["time"]


def parse_time_info(text: str, *, now: datetime | None = None) -> dict:
    """Separate source-supplied timestamps from inferred dates and day boundaries.

    `time` remains a Unix sorting value for schema-1 consumers. A date-only
    midnight is NOT a claimed creation time. Minute precision does not prove
    that the original seconds were zero.
    """
    text = clean(text)
    now = now or datetime.now(KST)
    if now.tzinfo is None:
        raise ValueError("now must be timezone-aware")
    now = now.astimezone(KST)

    def result(ts=0, source="unknown", precision="unknown", estimated=True):
        if not ts:
            source, precision, estimated = "unknown", "unknown", True
        return {"time": ts, "timeSource": source, "timePrecision": precision,
                "timeEstimated": estimated, "timeRaw": text}

    if not text:
        return result()

    # Do not let the legacy date regex silently truncate ISO time/offset/seconds.
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?", text):
        try:
            dt = datetime.fromisoformat(text.replace("Z", "+00:00"))
            dt = dt if dt.tzinfo else dt.replace(tzinfo=KST)
            precision = "second" if re.search(r"[T ]\d{2}:\d{2}:\d{2}", text) else "minute"
            return result(dt.timestamp(), "absolute", precision, False)
        except ValueError:
            return result()

    if re.search(r"방금|지금", text):
        return result(now.timestamp(), "relative", "second")

    m = re.search(r"(\d+)\s*(초|분|시간|일|주)\s*전", text)
    if m:
        amount = int(m.group(1))
        unit = m.group(2)
        seconds = {
            "초": 1,
            "분": 60,
            "시간": 3600,
            "일": 86400,
            "주": 604800,
        }[unit]
        return result((now - timedelta(seconds=amount * seconds)).timestamp(),
                      "relative", {"초": "second", "분": "minute", "시간": "hour",
                                   "일": "day", "주": "week"}[unit])

    def make_dt(
        year: int,
        month: int,
        day: int,
        hour: int = 0,
        minute: int = 0,
        ampm: str = "",
    ) -> float:
        if ampm and not 1 <= hour <= 12:
            return 0
        if ampm == "오후" and hour < 12:
            hour += 12
        elif ampm == "오전" and hour == 12:
            hour = 0

        try:
            return datetime(
                year,
                month,
                day,
                hour,
                minute,
                tzinfo=KST,
            ).timestamp()
        except ValueError:
            return 0

    # Full matches prevent invalid time suffixes being accepted as date-only.
    m = re.fullmatch(
        r"(\d{4})\s*[.\-/]\s*(\d{1,2})\s*[.\-/]\s*(\d{1,2})\.?"
        r"(?:\s*(오전|오후)?\s*(\d{1,2}):(\d{2}))?",
        text,
    )
    if m:
        ts = make_dt(int(m[1]), int(m[2]), int(m[3]),
                     int(m[5] or 0), int(m[6] or 0), m[4] or "")
        return result(ts, "absolute" if m[5] else "date_only",
                      "minute" if m[5] else "day", not bool(m[5]))

    m = re.fullmatch(
        r"(\d{1,2})\s*[.\-/]\s*(\d{1,2})\.?"
        r"(?:\s*(오전|오후)?\s*(\d{1,2}):(\d{2}))?",
        text,
    )
    if m:
        month, day = int(m[1]), int(m[2])
        hour, minute, ampm = int(m[4] or 0), int(m[5] or 0), m[3] or ""
        ts = make_dt(now.year, month, day, hour, minute, ampm)
        if ts and ts > (now + timedelta(days=1)).timestamp():
            ts = make_dt(now.year - 1, month, day, hour, minute, ampm)
        return result(ts, "inferred_year" if m[4] else "date_only",
                      "minute" if m[4] else "day")

    m = re.fullmatch(r"(오전|오후)?\s*(\d{1,2}):(\d{2})", text)
    if m:
        hour, minute, ampm = int(m[2]), int(m[3]), m[1] or ""
        ts = make_dt(now.year, now.month, now.day, hour, minute, ampm)
        if ts and ts > (now + timedelta(minutes=5)).timestamp():
            yesterday = now - timedelta(days=1)
            ts = make_dt(yesterday.year, yesterday.month, yesterday.day,
                         hour, minute, ampm)
        return result(ts, "inferred_day", "minute")

    return result()


def parse_recent_comments(home: BeautifulSoup) -> list[dict]:
    items = []
    for index, item in enumerate(
        home.select("#calf-recent-comments-source .calf-recent-comment-source-item")
    ):
        name = clean(
            item.select_one("[data-rctrp-name]").get_text(" ", strip=True)
            if item.select_one("[data-rctrp-name]")
            else ""
        )
        text = clean(
            item.select_one("[data-rctrp-desc]").get_text(" ", strip=True)
            if item.select_one("[data-rctrp-desc]")
            else ""
        )
        time_text = clean(
            item.select_one("[data-rctrp-time]").get_text(" ", strip=True)
            if item.select_one("[data-rctrp-time]")
            else ""
        )
        link_node = item.select_one("[data-rctrp-link]")
        href = link_node.get("href", "") if link_node else ""
        path = path_from_href(href) if href else ""
        comment_match = re.search(r"#(comment\d+)", href, re.I)

        if not name or not text or name in OWNER_NAMES:
            continue

        items.append({
            "name": name,
            "text": text,
            "link": path,
            "commentId": comment_match.group(1) if comment_match else "",
            "kind": "comment",
            **parse_time_info(time_text),
            "_index": index,
        })
    return items


def parse_guestbook_hidden(guest: BeautifulSoup) -> list[dict]:
    items = []
    source = guest.select_one("#calf-guestbook-feed-source")
    if not source:
        return items

    for index, item in enumerate(source.select(".calf-guestbook-feed-source-item")):
        name_node = item.select_one("[data-guestbook-name]")
        desc_node = item.select_one("[data-guestbook-desc]")
        time_node = item.select_one("[data-guestbook-time]")

        name = clean(name_node.get_text(" ", strip=True) if name_node else "")
        text = clean(desc_node.get_text(" ", strip=True) if desc_node else "")
        time_text = clean(time_node.get_text(" ", strip=True) if time_node else "")
        cls = clean(item.get("data-guestbook-class", ""))

        if (
            not name
            or not text
            or name in OWNER_NAMES
            or re.search(r"secret|protected|private", cls, re.I)
            or re.search(r"비밀글|비밀 댓글|secret", text, re.I)
        ):
            continue

        items.append({
            "name": name,
            "text": text,
            "link": "/guestbook",
            "commentId": "",
            "kind": "guestbook",
            **parse_time_info(time_text),
            "_index": index,
        })

    return items


def parse_guestbook_fallback(guest: BeautifulSoup) -> list[dict]:
    root = guest.select_one(".guestbook-wrap")
    if not root:
        return []

    top = None
    for ul in root.select("ul.tt-list-reply"):
        if ul.find_parent("li", class_="tt-item-reply"):
            continue
        if ul.select(":scope > li.tt-item-reply"):
            top = ul
            break

    if not top:
        return []

    items = []
    for index, item in enumerate(top.select(":scope > li.tt-item-reply")):
        name_node = item.select_one(".tt-link-user")
        desc_node = item.select_one(".tt_desc")
        time_node = item.select_one(".tt_date, time")
        name = clean(name_node.get_text(" ", strip=True) if name_node else "")
        text = clean(desc_node.get_text(" ", strip=True) if desc_node else "")
        time_text = clean(time_node.get_text(" ", strip=True) if time_node else "")

        if (
            not name
            or not text
            or name in OWNER_NAMES
            or re.search(r"비밀글|비밀 댓글|secret", text, re.I)
        ):
            continue

        items.append({
            "name": name,
            "text": text,
            "link": "/guestbook",
            "commentId": "",
            "kind": "guestbook",
            **parse_time_info(time_text),
            "_index": index,
        })

    return items


def merge_friends(comments: list[dict], guestbook: list[dict]) -> list[dict]:
    merged = comments + guestbook
    merged.sort(
        key=lambda item: (
            item.get("time", 0),
            -item.get("_index", 0),
        ),
        reverse=True,
    )

    output = []
    seen = set()
    for item in merged:
        key = (
            item.get("kind"),
            item.get("name"),
            item.get("text"),
            item.get("commentId"),
        )
        if key in seen:
            continue
        seen.add(key)

        clean_item = {
            k: v
            for k, v in item.items()
            if not k.startswith("_")
        }
        output.append(clean_item)
        if len(output) >= 2:
            break
    return output



def comment_key(row: dict) -> tuple:
    return (("id", row["commentId"]) if row["commentId"] else
            ("text", row["name"], row["text"], row["link"]))


def time_quality(row: dict) -> tuple[int, int]:
    # An existing numeric cache has unknown provenance, not verified precision.
    # Keep it stable against new estimates; explicit dates+times can correct it.
    source = row.get("timeSource", "legacy_unknown")
    rank = {"unknown": 0, "date_only": 1, "relative": 2,
            "inferred_day": 3, "inferred_year": 4,
            "legacy_unknown": 5, "absolute": 6}.get(source, 0)
    precision = {"unknown": 0, "week": 1, "day": 2, "hour": 3,
                 "minute": 4, "second": 5}.get(row.get("timePrecision"), 0)
    return rank, precision


def preserve_last_known_comments(
    observed: list[dict],
    previous: list[dict],
    limit: int = 10,
    *,
    now: datetime | None = None,
) -> list[dict]:
    """Reconcile each identity before freshness selection, sorting and TTL.

    Coarser estimates cannot erase an existing time. Equal-quality estimates
    stay anchored; full absolute timestamps may correct even to an earlier time.
    Missing-source fallback and the seven-day retention policy are preserved.
    """
    if limit <= 0:
        return []
    clock = now or datetime.now(KST)
    if clock.tzinfo is None:
        raise ValueError("now must be timezone-aware")
    now_ts = clock.timestamp()
    max_age = 7 * 24 * 60 * 60

    def valid(rows: list[dict]) -> list[dict]:
        items = []
        for row in rows:
            if not isinstance(row, dict) or row.get("kind", "comment") != "comment":
                continue
            name = clean(row.get("name"))
            body = clean(row.get("text"))
            try:
                ts = float(row.get("time") or 0)
            except (TypeError, ValueError):
                continue
            if not name or not body or name in OWNER_NAMES:
                continue
            if not (0 < ts <= now_ts + 3600):
                continue
            source = row.get("timeSource", "legacy_unknown")
            if source not in {"absolute", "date_only", "relative", "inferred_day",
                              "inferred_year", "legacy_unknown", "unknown"}:
                source = "legacy_unknown"
            items.append({
                "name": name, "text": body, "link": clean(row.get("link")),
                "commentId": clean(row.get("commentId")), "kind": "comment",
                "time": int(ts), "timeSource": source,
                "timePrecision": row.get("timePrecision", "unknown"),
                "timeEstimated": source != "absolute",
                "timeRaw": clean(row.get("timeRaw")),
            })
        return items

    def by_identity(rows):
        result = {}
        for row in rows:
            key = comment_key(row)
            if key not in result or time_quality(row) > time_quality(result[key]):
                result[key] = row
        return result

    cached_by_key = by_identity(valid(previous))
    live_by_key = by_identity(valid(observed))
    for key, item in live_by_key.items():
        old = cached_by_key.get(key)
        if old is None:
            continue
        new_quality, old_quality = time_quality(item), time_quality(old)
        if (new_quality < old_quality or
                (new_quality == old_quality and item["timeSource"] != "absolute")):
            # Preserve only time evidence; retain the current body/name/link.
            item.update({field: old[field] for field in TIME_FIELDS})

    def fresh(rows):
        return [row for row in rows if now_ts - row["time"] <= max_age]

    live = fresh(live_by_key.values())
    cached = fresh(cached_by_key.values())
    latest_live = max((item["time"] for item in live), default=0)
    latest_cached = max((item["time"] for item in cached), default=0)
    candidates = live
    if latest_live < latest_cached:
        # Never reinsert the superseded timestamp of a reconciled identity.
        candidates += [row for row in cached if comment_key(row) not in live_by_key]
    return sorted(candidates, key=lambda row: row["time"], reverse=True)[:limit]


def main() -> None:
    print("Fetching CALF STATION Tistory pages...")

    home = fetch_soup(URLS["home"])
    patch_soup = fetch_soup(URLS["patch"])
    history_soup = fetch_soup(URLS["history"])
    daily_soup = fetch_soup(URLS["daily"])
    guest_soup = fetch_soup(URLS["guestbook"])

    # HOME용 최신 3개는 기존 계약 그대로 유지.
    patch_posts = [
        enrich_patch(post)
        for post in parse_post_list(patch_soup, 3)
    ]

    # 한글화 아카이브용 전체 목록은 GitHub Actions에서 미리 완성합니다.
    patch_archive_source = parse_paginated_post_list(
        URLS["patch"],
        limit=100,
        max_pages=20,
    )

    patch_archive = [
        enrich_patch_archive(post)
        for post in patch_archive_source
    ]

    patch_counts: dict[str, int] = {}
    patch_platform_info: dict[str, dict] = {}

    for item in patch_archive:
        code = clean(item.get("platformCode") or "other")
        patch_counts[code] = patch_counts.get(code, 0) + 1
        patch_platform_info.setdefault(
            code,
            {
                "code": code,
                "label": clean(item.get("platformLabel") or code.upper()),
                "short": clean(item.get("platformShort") or code.upper()),
            },
        )

    patch_summary = {
        "total": len(patch_archive),
        "byPlatform": patch_counts,
        "platforms": [
            {
                **patch_platform_info[code],
                "count": patch_counts[code],
            }
            for code in patch_counts
        ],
    }

    next_source_posts = parse_paginated_post_list(
        URLS["next"],
        limit=30,
        max_pages=10,
    )

    next_posts = [
        item
        for item in (
            enrich_next(post)
            for post in next_source_posts
        )
        if item
    ]

    for item in next_posts:
        item["image"] = permanent_next_image(item)

    next_active_posts = [
        item
        for item in next_posts
        if not is_next_complete(item.get("test"))
    ]

    next_completed_posts = [
        item
        for item in next_posts
        if is_next_complete(item.get("test"))
    ]

    next_summary = {
        "active": len(next_active_posts),
        "complete": len(next_completed_posts),
        "total": len(next_posts),
    }

    history_posts = [
        enrich_history(post)
        for post in parse_post_list(history_soup, 3)
    ]

    daily_posts = parse_post_list(daily_soup, 2)

    comments = parse_recent_comments(home)
    # Reuse already-fetched public pages if HOME temporarily omits this tag.
    # This adds no network calls and leaves the original source priority intact.
    if not comments:
        for alternate_page in (patch_soup, guest_soup, history_soup):
            comments = parse_recent_comments(alternate_page)
            if comments:
                break
    # Tistory may transiently omit <s_rctrp_rep> in the public HTML.
    # Do not replace newer cached comments with older guestbook entries.
    try:
        previous_feed = json.loads(OUT.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        previous_feed = {}
    previous_comments = previous_feed.get("recentCommentBackup")
    if not isinstance(previous_comments, list):
        previous_comments = [
            item for item in previous_feed.get("friends", [])
            if isinstance(item, dict) and item.get("kind") == "comment"
        ]
    recent_comments = preserve_last_known_comments(comments, previous_comments)
    guestbook = parse_guestbook_hidden(guest_soup)
    if not guestbook:
        guestbook = parse_guestbook_fallback(guest_soup)

    feed = {
        "schema": 1,
        "generatedAt": datetime.now(KST).isoformat(timespec="seconds"),
        "source": "CALF-STATION-GITHUB-ACTIONS",
        "daily": daily_posts,
        "friends": merge_friends(recent_comments, guestbook),
        "recentCommentBackup": recent_comments,
        "patch": patch_posts,

        # 한글화 카테고리 전체 즉시 렌더용.
        "patchArchive": patch_archive,
        "patchSummary": patch_summary,
        "releaseDownloads": release_downloads.snapshot(patch_archive, previous_feed),

        # NEXT 첫 진입에서 사용하는 진행 중 프로젝트만.
        "next": next_active_posts,

        # "완료된 프로젝트" 버튼을 눌렀을 때만 사용하는 별도 배열.
        "nextCompleted": next_completed_posts,

        "nextSummary": next_summary,
        "history": history_posts,
    }

    OUT.write_text(
        json.dumps(
            feed,
            ensure_ascii=False,
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )

    print(json.dumps({
        "daily": len(feed["daily"]),
        "friends": len(feed["friends"]),
        "liveComments": len(comments),
        "preservedRecentComments": len(recent_comments),
        "patch": len(feed["patch"]),
        "patchArchive": len(feed["patchArchive"]),
        "patchPlatforms": feed["patchSummary"]["byPlatform"],
        "next": len(feed["next"]),
        "nextCompleted": len(feed["nextCompleted"]),
        "nextActive": feed["nextSummary"]["active"],
        "nextComplete": feed["nextSummary"]["complete"],
        "history": len(feed["history"]),
        "output": str(OUT),
    }, ensure_ascii=False))


if __name__ == "__main__":
    main()
