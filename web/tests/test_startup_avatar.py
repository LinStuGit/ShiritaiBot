import json
import unittest
from pathlib import Path
from urllib.parse import urlencode

from playwright.sync_api import expect, sync_playwright


class StartupAvatarTest(unittest.TestCase):
    def test_logo_entrance_and_random_gestures(self):
        root = Path(__file__).resolve().parents[2]
        assets = root / "web/dist"
        query = urlencode({
            "icon": (assets / "icon.png").as_uri(),
            "brand": (assets / "brand.css").as_uri(),
            "theme": "dark",
        })
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch()
            page = browser.new_page(reduced_motion="no-preference")
            page.add_init_script("""window.shiritaiDesktop = {
                platform: "win32", nativeCaption: true,
                onStartupProgress(callback) { callback("synchronizing", "test.local"); }
            }""")
            page.goto(f"{(root / 'desktop/startup.html').as_uri()}?{query}")
            logo = page.locator(".startup-avatar img")
            sprite = page.locator(".pixel-avatar")
            expect(logo).to_have_css("animation-name", "fade-logo")
            expect(sprite).to_be_hidden()
            logo.evaluate("el => el.getAnimations()[0].finish()")
            expect(sprite).to_be_visible()
            expect(sprite).to_have_css("animation-name", "avatar-appear")
            expect(logo).to_be_hidden()
            atlas = json.loads((assets / "avatar/avatar.json").read_text(encoding="utf-8"))
            choices = set(atlas["animations"]) - {"appear"}
            previous = "appear"
            for _ in range(2):
                sprite.evaluate("el => el.getAnimations()[0].finish()")
                expect(sprite).not_to_have_attribute("data-clip", previous)
                previous = sprite.get_attribute("data-clip")
                self.assertIn(previous, choices)
                expect(sprite).to_have_css("animation-name", f"avatar-{previous}")
            page.emulate_media(reduced_motion="reduce")
            expect(sprite).to_be_hidden()
            expect(logo).to_be_visible()
            expect(page.get_by_role("progressbar")).to_have_attribute("aria-valuenow", "58")
            browser.close()
