"""Run after npm run build with Python Playwright and its Chromium installed."""

import re
import unittest
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from urllib.parse import unquote, urlsplit

from playwright.sync_api import expect, sync_playwright

TEST_CONFIG = {
    "proactive": {"timezone": "UTC"},
    "context": {"strategy": "discard"},
    "group_context": {"interject_mode": "off"},
    "policy": {}, "memory": {}, "emotion": {},
    "web_search": {"provider": "tavily", "tavily": {}},
    "models": [], "providers": [], "personas": [],
    "help_menu_sections": [],
    "assistant_name": "ShiritaiBot",
}


class StaticFiles(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


class WorkspaceEntryTest(unittest.TestCase):
    def test_first_send_and_server_queue(self):
        dist = Path(__file__).resolve().parents[1] / "dist"
        with ThreadingHTTPServer(
            ("127.0.0.1", 0), partial(StaticFiles, directory=dist)
        ) as server, sync_playwright() as playwright:
            Thread(target=server.serve_forever, daemon=True).start()
            browser = playwright.chromium.launch()
            try:
                for edition in ("modern", "legacy"):
                    with self.subTest(edition=edition):
                        context = browser.new_context(viewport={"width": 1280, "height": 800})
                        context.add_init_script(
                            'sessionStorage.setItem("shiritaibot-token", "fixture");'
                            'localStorage.setItem("shiritaibot.onboarding.v1", JSON.stringify({status:"completed",version:1}));'
                            'sessionStorage.setItem("shiritaibot-chat-session", "web:owner");'
                            f'localStorage.setItem("shiritaibot-web-ui", "{edition}");'
                            'localStorage.setItem("shiritaibot.ui-language", "en");'
                        )
                        chats = [{"id": "web:owner", "title": "Existing", "pinned": True}]
                        messages, histories = [], []
                        turns, queue_attempts, cancellations = [], [], []
                        server_queue = {}
                        queue_text = "Run after this turn"

                        def respond(route):
                            path = unquote(urlsplit(route.request.url).path)
                            method = route.request.method
                            if method == "PUT" and re.fullmatch(r"/api/web-chats/[^/]+", path):
                                self.fail("New chat must be created by the first message")
                            queue_url = re.fullmatch(r"/api/web-chats/([^/]+)/queue(?:/([^/]+))?", path)
                            if queue_url:
                                session, key = queue_url.groups()
                                if method == "GET" and key is None:
                                    route.fulfill(json=[row for (owner, _), row in server_queue.items()
                                                        if owner == session])
                                elif method == "DELETE" and (session, key) in server_queue:
                                    del server_queue[session, key]
                                    cancellations.append((session, key))
                                    route.fulfill(json={"ok": True})
                                else:
                                    route.fulfill(status=409, json={"detail": "Not queued"})
                                return
                            if path == "/api/messages":
                                message = route.request.post_data_json
                                if message.get("enqueue_only"):
                                    queue_attempts.append(message)
                                    key = message["client_id"]
                                    server_queue[message["session"], key] = {
                                        "id": key, "text": message["text"], "attachments": [],
                                    }
                                    # The backend accepted the first attempt, but its acknowledgement was lost.
                                    if len(queue_attempts) == 1:
                                        route.fulfill(status=503, json={"detail": "Unavailable"})
                                    else:
                                        route.fulfill(json={"status": "pending", "client_id": key})
                                    return
                                if message["text"] == "/stop":
                                    for item in list(server_queue):
                                        if item[0] == message["session"]:
                                            del server_queue[item]
                                    route.fulfill(json={"status": "command"})
                                    return
                                if message["text"] == "Retry me":
                                    route.fulfill(status=503, json={"detail": "Unavailable"})
                                    return
                                messages.append(message)
                                if message["session"] not in {chat["id"] for chat in chats}:
                                    chats.append({"id": message["session"], "title": "Created"})
                            if path == "/api/history":
                                histories.append(route.request.url)
                            route.fulfill(json={
                                "/api/web-chats": chats,
                                "/api/messages": {"status": "queued"},
                                "/api/records/turn": turns,
                                "/api/health": {"version": "1", "instance_id": "test"},
                                "/api/config": TEST_CONFIG,
                            }.get(path, []))

                        context.route("**/api/**", respond)
                        page = context.new_page()
                        page.goto(f"http://127.0.0.1:{server.server_port}/")
                        heading = page.get_by_role("heading", level=1)
                        entry = page.locator("textarea:visible")
                        new_chat = page.get_by_role("button", name="New chat", exact=True)
                        expect(heading).to_have_text("New chat")
                        expect(entry).to_have_value("")
                        new_chat.click(click_count=2)
                        entry.fill("   ")
                        entry.press("Enter")
                        entry.fill("unsent")
                        new_chat.click()
                        expect(entry).to_have_value("")
                        self.assertEqual((len(chats), messages, histories), (1, [], []))
                        page.get_by_role("button", name="Existing", exact=True).first.click()
                        expect(heading).to_have_text("Existing")
                        new_chat.click()
                        expect(heading).to_have_text("New chat")
                        expect(entry).to_have_value("")
                        entry.fill("Retry me")
                        with page.expect_response(lambda response: response.status == 503):
                            entry.press("Enter")
                        expect(entry).to_be_editable()
                        expect(entry).to_have_value("Retry me")
                        expect(heading).to_have_text("New chat")
                        entry.fill("First message")
                        entry.press("Enter")
                        expect(heading).to_have_text("Created")
                        entry.fill("Follow-up")
                        entry.press("Enter")
                        expect(entry).to_have_value("")
                        page.wait_for_load_state("networkidle")
                        self.assertEqual(len(chats), 2)
                        self.assertEqual([m["text"] for m in messages], ["First message", "Follow-up"])
                        self.assertEqual({m["session"] for m in messages}, {chats[1]["id"]})
                        if edition == "modern":
                            page.reload()
                            expect(heading).to_have_text("Created")
                        session = chats[1]["id"]
                        turns.append({"id": "turn-1", "scope": session, "status": "running"})
                        expect(page.get_by_role("button", name="Stop the current task")).to_be_visible()
                        page.get_by_role("button", name="Send mode", exact=True).click()
                        option = "menuitemradio" if edition == "modern" else "option"
                        page.get_by_role(option, name=re.compile(r"^Queue\b")).click()
                        entry.fill(queue_text)
                        with page.expect_response(lambda response: response.status == 503):
                            entry.press("Enter")
                        expect(entry).to_have_value(queue_text)
                        expect(entry.locator("xpath=ancestor::form[1]")).not_to_have_attribute("inert", "")
                        entry.press("Enter")
                        expect(entry).to_have_value("")
                        remove_label = "Remove queued message: " + queue_text
                        expect(page.get_by_role("button", name=remove_label)).to_have_count(1)
                        self.assertEqual(len(queue_attempts), 2)
                        key = queue_attempts[0]["client_id"]
                        self.assertTrue(key)
                        for attempt in queue_attempts:
                            self.assertEqual((attempt["session"], attempt["client_id"]), (session, key))
                            self.assertIs(attempt["enqueue_only"], True)
                        self.assertEqual(list(server_queue), [(session, key)])
                        page.get_by_role("button", name="Existing", exact=True).first.click()
                        expect(heading).to_have_text("Existing")
                        expect(page.get_by_role("button", name=remove_label)).to_have_count(0)
                        idle_text = "Queue while idle"
                        entry.fill(idle_text)
                        entry.press("Enter")
                        idle_remove = page.get_by_role("button", name="Remove queued message: " + idle_text)
                        expect(idle_remove).to_be_visible()
                        self.assertEqual(queue_attempts[-1]["session"], "web:owner")
                        self.assertIs(queue_attempts[-1]["enqueue_only"], True)
                        entry.fill("/stop")
                        with page.expect_request(lambda req: urlsplit(req.url).path == "/api/messages") as stop:
                            entry.press("Enter")
                        self.assertFalse(stop.value.post_data_json.get("enqueue_only"))
                        self.assertEqual(stop.value.post_data_json["text"], "/stop")
                        expect(idle_remove).to_have_count(0)
                        page.close()
                        page = context.new_page()
                        page.goto(f"http://127.0.0.1:{server.server_port}/")
                        page.get_by_role("button", name=re.compile(r"^Created\b")).first.click()
                        remove = page.get_by_role("button", name=remove_label)
                        expect(remove).to_be_visible()
                        remove.click()
                        expect(remove).to_have_count(0)
                        self.assertEqual(cancellations, [(session, key)])
                        self.assertEqual(server_queue, {})
                        context.close()
            finally:
                browser.close()
                server.shutdown()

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
                                "/api/config": {**TEST_CONFIG, **saved},
                                "/api/web-chats": [{"id": "web:owner", "title": "Owner"}],
                                "/api/health": {"instance_id": "test", "version": "1"},
                                "/api/update/status": {"mode": "git", "available": False},
                            }.get(path, [])
                            route.fulfill(json=payload)

                        page.route("**/api/**", respond)
                        page.add_init_script(
                            'sessionStorage.setItem("shiritaibot-token","fixture");'
                            'localStorage.setItem("shiritaibot.onboarding.v1", JSON.stringify({status:"completed",version:1}));'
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
                            expect(sidebar).to_have_css("width", "52px")
                            page.locator(".studio-heading > button").click()
                        page.keyboard.press("Control+k")
                        page.get_by_role("dialog").get_by_role("combobox").fill("Owner")
                        page.get_by_role("option", name="Owner", exact=True).click()
                        page.locator(".thread-empty").wait_for()
                        self.assertIn("/api/history", requests)
                        self.assertIn("/api/task-plan", requests)
                        self.assertTrue(page.evaluate("document.documentElement.scrollWidth <= innerWidth"))
                        page.evaluate('location.hash = "/settings/persona"')
                        fields = page.locator(".settings-group:visible .settings-rows").first
                        rows = fields.locator(".setting-row")
                        rows.first.wait_for()
                        right_edges = rows.evaluate_all("""rows => rows.map(row =>
                            row.querySelector('input, select, textarea, [role=switch], [role=tablist]')
                                .getBoundingClientRect().right
                        )""")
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
