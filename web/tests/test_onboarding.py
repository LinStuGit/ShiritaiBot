from functools import partial
from http.server import ThreadingHTTPServer
from pathlib import Path
from threading import Thread
import unittest
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

from test_workspace_entry import StaticFiles, TEST_CONFIG


class OnboardingTest(unittest.TestCase):
    def test_force_replay_and_provider_merge(self):
        dist = Path(__file__).resolve().parents[1] / "dist"
        with ThreadingHTTPServer(("127.0.0.1", 0), partial(StaticFiles, directory=dist)) as server, sync_playwright() as pw:
            Thread(target=server.serve_forever, daemon=True).start()
            browser = pw.chromium.launch()
            try:
                page = browser.new_page(viewport={"width": 390, "height": 844}, reduced_motion="reduce")
                errors = []
                page.on("pageerror", lambda e: errors.append(str(e)))
                page.add_init_script("""
                    sessionStorage.setItem("shiritaibot-token", "fixture");
                    localStorage.setItem("shiritaibot.ui-language", "en");
                """)
                old_provider = {"id": "deepseek", "enabled": True, "protocol": "chat_completions",
                                "base_url": "http://localhost/v1", "api_key": "env:TEST_API_KEY"}
                cfg = {**TEST_CONFIG, "providers": [old_provider], "owner_name": "Ada",
                       "models": [{"id": "old", "provider": "deepseek", "model": "old", "enabled": True, "kind": "text"}],
                       "routes": {"chat": ["old"], "memory": ["old"]}, "adapters": []}
                force = False
                revision = 1
                messages, routines, tests = [], [], []
                def handle(route):
                    nonlocal cfg, revision
                    path = urlsplit(route.request.url).path
                    if path == "/api/config":
                        if route.request.method == "PUT":
                            self.assertEqual(route.request.headers["x-config-revision"], str(revision))
                            cfg = route.request.post_data_json
                            revision += 1
                            route.fulfill(json={"warnings": []})
                        else:
                            route.fulfill(json=cfg, headers={"X-Force-Onboarding": str(force).lower(),
                                                           "X-Config-Revision": str(revision)})
                    elif path == "/api/providers/discover":
                        route.fulfill(status=400, json={"detail": "Discovery unavailable"})
                    elif path == "/api/models/test":
                        tests.append(route.request.post_data_json["model"]["id"])
                        route.fulfill(json={"text": "OK", "usage": {}})
                    elif path == "/api/messages":
                        msg = route.request.post_data_json
                        self.assertTrue(msg["stream_reply"])
                        self.assertEqual(msg["session"], "web:owner")
                        messages.extend([{"role":"user","content":msg["text"],"_client_ids":[msg["client_id"]]},
                                         {"role":"assistant","content":"Routine created."}])
                        routines.append({"id":"new","title":"Explore ShiritaiBot","kind":"todo","scope":"web:owner"})
                        route.fulfill(json={"status":"queued"})
                    else:
                        route.fulfill(json={"/api/health":{"version":"1","instance_id":"test"},
                                            "/api/routines":routines,"/api/history":messages}.get(path, []))
                page.route("**/api/**", handle)
                page.goto(f"http://127.0.0.1:{server.server_port}/")
                key = "shiritaibot.onboarding.v1"
                page.wait_for_function(f'JSON.parse(localStorage.getItem("{key}"))?.status === "dismissed"')
                dialog = page.get_by_role("dialog")
                expect(dialog).not_to_be_visible()
                force = True
                page.reload()
                dialog.get_by_role("button", name="Get started").click()
                dialog.get_by_label("Bot name").fill("Nova")
                dialog.get_by_role("button", name="Continue").click()
                self.assertEqual(errors, [])
                expect(dialog.get_by_label("Provider ID")).to_have_value("deepseek-2")
                dialog.get_by_role("button", name="Fetch models").click()
                expect(dialog.get_by_role("alert")).to_contain_text("Discovery unavailable")
                dialog.get_by_label("Enter a model ID manually").fill("new-chat")
                dialog.get_by_role("button", name="Add", exact=True).click()
                dialog.get_by_role("button", name="Next: assign models").click()
                dialog.get_by_role("button", name="By role").click()
                dialog.get_by_label("Light · Triage and summaries").select_option("old")
                dialog.get_by_role("button", name="Back").click()
                dialog.get_by_role("button", name="Next: assign models").click()
                expect(dialog.get_by_label("Light · Triage and summaries")).to_have_value("old")
                dialog.get_by_role("button", name="Single model").click()
                dialog.get_by_role("button", name="Test connections").click()
                expect(dialog.get_by_text("Connected ·", exact=False)).to_be_visible()
                self.assertEqual(tests, ["new-chat"])
                dialog.get_by_role("button", name="Save & start first chat").click()
                dialog.get_by_role("button", name="Send", exact=True).click()
                expect(dialog.get_by_text("Added to your routines")).to_be_visible()
                self.assertEqual(cfg["assistant_name"], "Nova")
                self.assertEqual(cfg["providers"][0], old_provider)
                self.assertEqual(cfg["routes"]["memory"], ["old"])
                for role in ("agent", "agent_chat", "chat", "light"):
                    self.assertEqual(cfg["routes"][role][0], "new-chat")
                dialog.get_by_role("button", name="Continue").click()
                dialog.get_by_role("button", name="Connect QQ", exact=False).click()
                dialog.get_by_role("button", name="Open Channels").click()
                expect(page).to_have_url(f"http://127.0.0.1:{server.server_port}/#/settings/channels")
                self.assertEqual(page.evaluate(f'JSON.parse(localStorage.getItem("{key}")).status'), "completed")
                page.reload()
                expect(dialog.get_by_role("button", name="Get started")).to_be_visible()
                page.keyboard.press("Escape")
                expect(dialog).not_to_be_visible()
                self.assertEqual(revision, 2)
                force = False
                page.goto(f"http://127.0.0.1:{server.server_port}/#/settings/general")
                page.reload()
                page.get_by_role("button", name="Open setup wizard").click()
                expect(dialog.get_by_role("button", name="Get started")).to_be_visible()
                page.keyboard.press("Escape")
                cfg["providers"] = []
                page.evaluate(f'localStorage.removeItem("{key}")')
                page.reload()
                expect(dialog.get_by_role("button", name="Get started")).to_be_visible()
            finally:
                browser.close()
                server.shutdown()
