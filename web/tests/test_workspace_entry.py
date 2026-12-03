"""Run after npm run build with Python Playwright and its Chromium installed."""

from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
import unittest
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright


class StaticFiles(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


class WorkspaceEntryTest(unittest.TestCase):
    def test_thread_data_only_loads_in_chat(self):
        dist = Path(__file__).resolve().parents[1] / "dist"
        self.assertTrue((dist / "index.html").is_file(), "Run npm run build first")
        with ThreadingHTTPServer(
            ("127.0.0.1", 0), partial(StaticFiles, directory=dist)
        ) as server, sync_playwright() as playwright:
            Thread(target=server.serve_forever, daemon=True).start()
            try:
                browser = playwright.chromium.launch()
                for width in (390, 960, 1440):
                    with self.subTest(width=width):
                        page = browser.new_page(viewport={"width": width, "height": 844})
                        requests = []
                        errors = []
                        page.on("pageerror", lambda error: errors.append(str(error)))

                        def respond(route):
                            path = urlsplit(route.request.url).path
                            requests.append(path)
                            payload = {
                                "/api/config": {"proactive": {"timezone": "UTC"}},
                                "/api/web-chats": [{"id": "web:owner", "title": "Owner"}],
                                "/api/health": {"instance_id": "test", "version": "1"},
                                "/api/update/status": {"mode": "git", "available": False},
                            }.get(path, [])
                            route.fulfill(json=payload)

                        page.route("**/api/**", respond)
                        page.add_init_script(
                            'sessionStorage.setItem("shiritaibot-token","fixture");'
                            'localStorage.setItem("shiritaibot-web-ui","modern");'
                            'localStorage.setItem("shiritaibot.ui-language","en");'
                        )
                        page.goto(f"http://127.0.0.1:{server.server_port}/#/routine")
                        page.locator(".schedule-date").first.wait_for()
                        self.assertTrue(page.url.endswith("#/routines"))
                        self.assertNotIn("/api/history", requests)
                        self.assertNotIn("/api/task-plan", requests)
                        if width < 860:
                            page.locator(".studio-heading > button").click()
                            page.locator(".studio-drawer-close:focus").wait_for()
                            page.keyboard.press("Escape")
                            page.locator(".studio-drawer").wait_for(state="hidden")
                        page.keyboard.press("Control+k")
                        page.get_by_role("dialog").get_by_role("combobox").fill("Owner")
                        page.get_by_role("option", name="Owner").click()
                        page.locator(".thread-empty").wait_for()
                        self.assertIn("/api/history", requests)
                        self.assertIn("/api/task-plan", requests)
                        self.assertTrue(page.evaluate("document.documentElement.scrollWidth <= innerWidth"))
                        self.assertEqual(errors, [])
                        page.close()
                browser.close()
            finally:
                server.shutdown()


if __name__ == "__main__":
    unittest.main()
