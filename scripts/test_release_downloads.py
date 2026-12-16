"""Run with python scripts/test_release_downloads.py. No external requests."""
import unittest
from unittest.mock import patch

from bs4 import BeautifulSoup

import release_downloads as downloads


def release(tag, uid, count, name="patch.zip", **options):
    asset = {"state": "uploaded", "name": name, "id": uid, "download_count": count}
    return {"draft": False, "prerelease": False, "tag_name": tag, "assets": [asset], **options}


class DownloadTests(unittest.TestCase):
    def test_kuro_offset(self):
        current = [release("kuro-no-ken-v1.02F", 781686360, 382)]
        initial = downloads.collect([], {}, current)
        self.assertEqual(initial["81"]["total"], 4789)
        current[0]["assets"][0]["download_count"] += 4
        current.append(release("kuro-no-ken-v1.03", 111, 5))
        self.assertEqual(downloads.collect([], initial, current)["81"]["total"], 4798)

    def test_pending_zero_repeat_and_replacement(self):
        self.assertIsNone(downloads.collect([], {}, [])["126"]["total"])
        files = [release("kb2-v1.0f", 1, 0)]
        self.assertEqual(downloads.collect([], {}, files)["126"]["total"], 0)
        files[0]["assets"][0]["download_count"] = 7
        old = downloads.collect([], {}, files)
        self.assertEqual(downloads.collect([], old, files * 2), old)
        self.assertEqual(downloads.collect([], old, [])["126"]["total"], 7)
        files = [release("kb2-v1.0f", 2, 3), release("kb2-v1.1", 3, 4, "update.ZIP")]
        self.assertEqual(downloads.collect([], old, files)["126"]["total"], 14)

    def test_unrelated_assets(self):
        files = [release("kb20-v1", 1, 7), release("kb2-v2", 2, 88, draft=True),
                 release("kb2-v3", 3, 63, prerelease=True), release("kb2-v4", 4, 10, "movie.mp4")]
        self.assertIsNone(downloads.collect([], {}, files)["126"]["total"])

    def test_series_and_web_patcher(self):
        link = '<a href="https://github.com/calfstation/calfstation-patches/releases/download/demo-v1.0/game.zip">ZIP</a>'
        web = '<div class="calf-patch-auto" data-patch-url="game.ips"></div>'
        self.assertIsNone(downloads.detect_series(BeautifulSoup(web + link, "html.parser")))
        slug = downloads.detect_series(BeautifulSoup(link, "html.parser"))
        posts = [{"path": "/130", "releaseSeries": slug}]
        data = downloads.collect(posts, {}, [release("demo-v2", 5, 42)])
        self.assertEqual(data["130"]["total"], 42)

    def test_offline(self):
        old = downloads.collect([], {}, [release("kb2-v1", 1, 20)])
        with patch.object(downloads, "public_releases", side_effect=TimeoutError("offline")), patch("builtins.print"):
            self.assertEqual(downloads.snapshot([], {"releaseDownloads": old}), old)


if __name__ == "__main__":
    unittest.main()
