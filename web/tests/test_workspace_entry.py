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
                for width in (1340, 390, 960, 1440):
                    with self.subTest(width=width):
                        page = browser.new_page(viewport={"width": width, "height": 880 if width == 1340 else 844})
                        requests = []
                        errors = []
                        saved = {}
                        page.on("pageerror", lambda error: errors.append(str(error)))

                        def respond(route):
                            path = urlsplit(route.request.url).path
                            requests.append(path)
                            if path == "/api/config" and route.request.method == "PUT":
                                saved.update(route.request.post_data_json)
                                route.fulfill(json={"warnings": []})
                                return
                            payload = {
                                "/api/config": {
                                    "proactive": {"timezone": "UTC"},
                                    "context": {"strategy": "discard"},
                                    "group_context": {"interject_mode": "off"},
                                    "policy": {}, "memory": {}, "emotion": {},
                                    "web_search": {"provider": "tavily", "tavily": {}},
                                    "models": [], "providers": [], "personas": [],
                                    "help_menu_sections": [],
                                    "assistant_name": "ShiritaiBot",
                                    **saved,
                                },
                                "/api/web-chats": [{"id": "web:owner", "title": "Owner"}],
                                "/api/health": {"instance_id": "test", "version": "1"},
                                "/api/update/status": {"mode": "git", "available": False},
                            }.get(path, [])
                            route.fulfill(json=payload)

                        page.route("**/api/**", respond)
                        page.add_init_script(
                            'sessionStorage.setItem("shiritaibot-token","fixture");'
                            'localStorage.setItem("shiritaibot-web-ui","modern");'
                            'localStorage.setItem("shiritaibot-theme","dark");'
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
                            sidebar = page.locator(".studio-drawer .studio-sidebar")
                            self.assertTrue(sidebar.locator(".studio-pages button span").first.is_visible())
                            self.assertEqual(sidebar.bounding_box()["width"], 280)
                            page.keyboard.press("Escape")
                            page.locator(".studio-drawer").wait_for(state="hidden")
                        else:
                            sidebar = page.locator(".studio-docked .studio-sidebar")
                            rows = sidebar.locator(".studio-pages > button")
                            self.assertLessEqual(rows.nth(1).bounding_box()["y"] - rows.first.bounding_box()["y"], 36)
                            self.assertEqual(sidebar.bounding_box()["width"], 248)
                            self.assertLessEqual(
                                rows.first.locator("svg").bounding_box()["x"] - rows.first.bounding_box()["x"], 12
                            )
                            thread = sidebar.locator(".studio-thread > button").first
                            self.assertLessEqual(thread.locator("span").first.bounding_box()["x"] - thread.bounding_box()["x"], 12)
                            page.locator(".studio-heading > button").click()
                            self.assertEqual(sidebar.bounding_box()["width"], 52)
                            page.locator(".studio-heading > button").click()
                        page.keyboard.press("Control+k")
                        page.get_by_role("dialog").get_by_role("combobox").fill("Owner")
                        page.get_by_role("option", name="Owner").click()
                        page.locator(".thread-empty").wait_for()
                        self.assertIn("/api/history", requests)
                        self.assertIn("/api/task-plan", requests)
                        self.assertTrue(page.evaluate("document.documentElement.scrollWidth <= innerWidth"))
                        page.evaluate('location.hash = "/settings/persona"')
                        fields = page.locator(".settings-group:visible .settings-rows").first
                        rows = fields.locator(".setting-row")
                        rows.first.wait_for()
                        right_edges = []
                        for row in rows.all():
                            control = row.locator("input, select, textarea, [role=switch], [role=tablist]").first
                            rect = control.bounding_box()
                            self.assertIsNotNone(rect)
                            right_edges.append(rect["x"] + rect["width"])
                        self.assertGreaterEqual(len(right_edges), 6)
                        self.assertLess(max(right_edges) - min(right_edges), 2)
                        name_field = rows.first.get_by_role("textbox")
                        name_field.fill("Discarded")
                        tabs = page.locator(".settings-stack > .work-segmented").get_by_role("tab")
                        for index in (1, 2, 3, 0):
                            tabs.nth(index).click()
                        self.assertEqual(name_field.input_value(), "Discarded")
                        page.get_by_role("button", name="Discard", exact=True).click()
                        self.assertEqual(name_field.input_value(), "ShiritaiBot")
                        name_field.fill("Saved name")
                        page.keyboard.press("Control+s")
                        page.locator(".studio-save").wait_for(state="hidden")
                        self.assertEqual(saved["assistant_name"], "Saved name")
                        self.assertEqual(name_field.input_value(), "Saved name")
                        self.assertEqual(errors, [])
                        page.close()
                browser.close()
            finally:
                server.shutdown()


if __name__ == "__main__":
    unittest.main()
